import { readProject } from "../model/project";
import type { Project } from "../model/types";
import { claimBlobs, fillIn, idsIn, isDurable, load, onBlobsLost, persist, references, unpack } from "../services/blobStore";
import { download, h, setStatus } from "../view/dom";

// The trip as it is now, kept in this browser (localStorage) and opened again on the next visit.
// Pictures and GPX tracks are only referred to there, once IndexedDB has them for sure (`services/blobStore.ts`);
// a save without references is an ordinary project file, as before.

const KEY = "waypoint-slop:autosave";
/** A save with references has a key of its own: an older version of the app, which can't read them, must never find it. */
const KEY_WITH_REFERENCES = "waypoint-slop:autosave2";
/** A save that couldn't be read, as it was. */
const RESCUE_KEY = "waypoint-slop:rescue";

/** Browsers keep about 5 MB per site; warn well before that, while the trip is still kept. */
const WARN_LENGTH = 3_000_000;
let warnedBig = false;
let warnedFull = false;

/** Writes `text` under `key` and removes `other`, which it replaces. Throws, with both as they were, if it doesn't fit. */
function replaceSave(key: string, text: string, other: string) {
  try {
    localStorage.setItem(key, text);
  } catch (error) {
    // Both don't fit next to each other: the old one makes room first.
    const old = localStorage.getItem(other);
    if (old === null) throw error;
    localStorage.removeItem(other);
    try {
      localStorage.setItem(key, text);
    } catch (still) {
      localStorage.setItem(other, old);
      throw still;
    }
  }
  localStorage.removeItem(other);
}

/** How the last save went: `whole` with a value in it that should be a reference, `kept` at all, and its length. */
let last = { whole: false, kept: true, length: 0 };
/** What the last save left in storage (what was there before, if it failed), and the trip it was for. */
let left: (string | null)[] = [];
let latestTrip: (() => string) | null = null;

/** Saves again without an edit, but never over what another tab saved since (or the user cleared). */
function saveAgain() {
  if (latestTrip && stored().every((text, i) => text === left[i])) save(latestTrip);
}
// The save refers to pictures that aren't there any more: this tab still has them.
onBlobsLost(saveAgain);

/** Keeps the trip: `latest` gives its packed snapshot, now and again once its pictures and tracks are stored. */
export function save(latest: () => string) {
  const packed = latest();
  let text = packed;
  let waiting: string[] = [];
  let kept = true;
  try {
    const data = JSON.parse(packed);
    const all = [...references(data)];
    waiting = all.filter((id) => !isDurable(id));
    if (waiting.length) text = JSON.stringify(unpack(data, (id) => !isDurable(id)).data);
    if (waiting.length < all.length) replaceSave(KEY_WITH_REFERENCES, text, KEY);
    else replaceSave(KEY, text, KEY_WITH_REFERENCES);
  } catch {
    // Storage full (many pictures) or blocked (private mode): the save before stays, and the trip still works.
    kept = false;
  }
  last = { whole: waiting.length > 0, kept, length: text.length };
  left = stored();
  latestTrip = latest;
  if (!waiting.length) return warn();
  void persist(waiting).then((stored) => {
    if (stored && (last.whole || !last.kept)) saveAgain();
    else if (!stored) warn();
  });
}

function warn() {
  if (!last.kept) {
    if (!warnedFull) setStatus("This trip is too big to keep in the browser. Use Save to keep it as a file; deleting old versions (⋯ menu → History & versions) can free room.");
    warnedFull = true;
  } else if (last.length > WARN_LENGTH && !warnedBig) {
    warnedBig = true;
    setStatus(`This trip is getting big (${(last.length / 1e6).toFixed(1)} MB, mostly photos and pictures); soon the browser can't keep it. Save it as a file (⋯ menu) to be safe.`);
  }
}

// ---- The last visit's trip -----------------------------------------------------

const read = (key: string) => { try { return localStorage.getItem(key); } catch { return null; } };
/** Both saves as they are in storage. */
const stored = () => [KEY, KEY_WITH_REFERENCES].map(read);

/** The values the saves refer to, or null when there is no save, or one that can't be read. */
function needed(): Set<string> | null {
  const saves = stored().filter((text) => text !== null);
  if (!saves.length) return null;
  try {
    const ids = new Set(saves.flatMap((text) => [...references(JSON.parse(text))]));
    for (const id of idsIn(read(RESCUE_KEY) ?? "")) ids.add(id);
    return ids;
  } catch {
    return null;
  }
}

/** The trip to go on with, if any, what to say about it, and a sentence on what of it is gone ("" for nothing). */
export interface LastTrip { project: Project | null; lost: string; say(): void }

const nothing: LastTrip = { project: null, lost: "", say() {} };

/** A damaged save of this visit, in case the browser had no room for the copy. */
let damaged: string | null = null;

/** Puts a save that can't be opened aside, before the next save takes its place; `offerRescue` tells about it. */
function rescue(key: string, text: string): LastTrip {
  damaged = text;
  try {
    replaceSave(RESCUE_KEY, text, key);
  } catch { /* the browser refuses everything: `damaged` still has it */ }
  return nothing;
}

/** Offers a damaged trip as a file, on every visit until it is saved or deleted: it takes room that later trips need. */
export function offerRescue() {
  const text = damaged ?? read(RESCUE_KEY);
  if (text === null) return;
  const done = () => {
    damaged = null;
    try { if (read(RESCUE_KEY) === text) localStorage.removeItem(RESCUE_KEY); } catch { /* asks again next time */ }
  };
  const saveFile = async () => {
    dialog.close();
    let unread = false;
    try { await load(idsIn(text)); } catch { unread = true; }
    const { text: full, lost } = fillIn(text);
    download(new File([full], "waypoint-damaged-trip.json", { type: "application/json" }), "waypoint-damaged-trip.json");
    // Its photos may be readable another time: then it is offered again.
    if (!lost || !unread) done();
    setStatus(!lost ? "Saved the damaged trip as a file." : unread
      ? "Saved the damaged trip as a file, but its photos and GPX tracks can't be read right now and aren't in it. You can save it again on your next visit."
      : `Saved the damaged trip as a file, without ${lost} of its photos and GPX tracks: they are gone from this browser.`);
  };
  const dialog = h("dialog", { class: "shortcuts", id: "rescue-dialog", "aria-labelledby": "rescue-title", on: { close: () => dialog.remove() } },
    h("div", { class: "dialog-head" }, h("h2", { id: "rescue-title" }, "A trip couldn't be opened")),
    h("p", {}, "What this browser kept of an earlier trip is damaged. You can save what is left of it as a file, with its photos."),
    h("p", { class: "hint" }, "Until you save or delete it, it takes up some of the room for your trips."),
    h("div", { class: "plan-footer" },
      h("button", { type: "button", class: "button button-ghost", on: { click: () => { done(); dialog.close(); } } }, "Delete it"),
      h("button", { type: "button", class: "button button-ghost", on: { click: () => dialog.close() } }, "Not now"),
      h("button", { type: "button", class: "button button-primary", autofocus: true, on: { click: () => void saveFile() } }, "Save as file")));
  document.body.append(dialog);
  dialog.showModal();
}

const count = (n: number, one: string, many: string) => (n ? [`${n} ${n === 1 ? one : many}`] : []);

function opened(project: Project, photos = 0, tracks = 0): LastTrip {
  if (!project.stops.length) return nothing;
  const lost = [...count(photos, "photo", "photos"), ...count(tracks, "GPX track", "GPX tracks")].join(" and ");
  return {
    project,
    lost: lost && `Your last trip was restored, but ${lost} ${photos + tracks === 1 ? "is" : "are"} gone from this browser.`,
    say: () => setStatus(lost
      ? `Welcome back! Your last trip is restored, but ${lost} ${photos + tracks === 1 ? "is" : "are"} gone from this browser. Add ${photos + tracks === 1 ? "it" : "them"} again.`
      : "Welcome back! Your last trip is restored. Start over from the ⋯ menu."),
  };
}

/** Asks what to do while pictures and tracks can't be read: true to try again, false to go on without them. No other way out: the next save would drop them. */
function askAgain(): Promise<boolean> {
  return new Promise((resolve) => {
    let answered = false;
    const answer = (again: boolean) => { answered = true; dialog.close(); dialog.remove(); resolve(again); };
    const dialog = h("dialog", { class: "shortcuts", id: "restore-dialog", "aria-labelledby": "restore-title", on: {
      cancel: (event: Event) => event.preventDefault(),
      close: () => { if (!answered) dialog.showModal(); },
    } },
    h("div", { class: "dialog-head" }, h("h2", { id: "restore-title" }, "Your photos and tracks can't be read")),
    h("p", {}, "Your last trip is still here, but the browser doesn't hand over its photos and GPX tracks right now. Trying again, or reloading the page, often helps."),
    h("p", { class: "hint" }, "Opened without them, the trip loses them in this browser."),
    h("div", { class: "plan-footer" },
      h("button", { type: "button", class: "button button-ghost", on: { click: () => answer(false) } }, "Open without them"),
      h("button", { type: "button", class: "button button-primary", autofocus: true, on: { click: () => answer(true) } }, "Try again")));
    document.body.append(dialog);
    dialog.showModal();
  });
}

/**
 * The trip from the last visit. At once when its save has everything in it, as a promise when pictures or tracks have
 * to be read first: nothing may be saved until then, or the save would lose them.
 */
export function lastTrip(): LastTrip | Promise<LastTrip> {
  for (const key of [KEY, KEY_WITH_REFERENCES]) {
    const text = read(key);
    if (text === null) continue;
    try {
      const data = JSON.parse(text);
      // Both saves are there: an older version of the app wrote the old one last. If its trip is empty, it only started.
      if (key === KEY && !data.stops?.length && read(KEY_WITH_REFERENCES) !== null) continue;
      const wanted = references(data);
      if (!wanted.size) return opened(readProject(data));
      return withBlobs(key, text, data, wanted);
    } catch {
      rescue(key, text);
    }
  }
  return nothing;
}

async function withBlobs(key: string, text: string, data: unknown, wanted: Set<string>): Promise<LastTrip> {
  for (;;) {
    // Nothing on the page works until then: say why, if it takes long enough to notice.
    const slow = setTimeout(() => setStatus("Opening your last trip…"), 500);
    try {
      await load(wanted);
      break;
    } catch {
      if (!(await askAgain())) break;
    } finally {
      clearTimeout(slow);
    }
  }
  try {
    const { data: full, photos, tracks } = unpack(data);
    return opened(readProject(full), photos, tracks);
  } catch {
    return rescue(key, text);
  }
}

/** Takes this tab's share of the stored pictures and tracks and, if it is the only one, removes those no save needs. Before `lastTrip`. */
export const claimSaves = () => claimBlobs(needed);
