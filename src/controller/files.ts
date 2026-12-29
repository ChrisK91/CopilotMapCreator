import { allPictures, lostLooks, readProject, serializeProject } from "../model/project";
import { tripPrint } from "../model/sameTrip";
import { notify, store } from "../model/store";
import type { Project } from "../model/types";
import { $, download, h, setStatus } from "../view/dom";
import { settle } from "./history";
import { compress, decompress } from "./links";
import { hasVersion, refreshVersions, saveVersion } from "./versions";

const MAX_PROJECT_BYTES = 50 * 1024 * 1024;
/** A link's trip, unpacked: nobody makes bigger ones (`MAX_LINK_LENGTH`), so this only stops hostile links. */
const MAX_LINK_TRIP = 5 * 1024 * 1024;
/** Longer links get cut off by some messengers; bigger projects (long GPX tracks) are shared as a file. */
const MAX_LINK_LENGTH = 30000;
const LINK_PREFIX = "#trip=";

function projectJson() {
  return JSON.stringify(serializeProject(store.project));
}

function projectFile(type = "application/json") {
  return new File([projectJson()], `waypoint-project-${new Date().toISOString().slice(0, 10)}.json`, { type });
}

// ---- Links: the whole project, compressed into the part after "#" ----------
// The part after "#" never reaches a server, so a shared trip stays between the people who have the link.

/** The link, or null when the trip is too big for one. Pictures don't get smaller by compressing: with more than fits, it isn't even tried (sharing the file must follow the tap at once). */
async function shareLink(): Promise<string | null> {
  if (allPictures(store.project).reduce((sum, picture) => sum + picture.length, 0) > MAX_LINK_LENGTH) return null;
  const url = `${location.origin}${location.pathname}${LINK_PREFIX}${await compress(projectJson())}`;
  return url.length <= MAX_LINK_LENGTH ? url : null;
}

/** A warning for a file this app would refuse to open again, "" for any other. */
const tooBig = (file: File) => (file.size > MAX_PROJECT_BYTES ? ` But at ${Math.ceil(file.size / 1024 / 1024)} MB it is too big to open here again (50 MB at most): take out some photos and save it once more.` : "");

/** Reads a project without opening it, and what of it is missing, for the message ("" for nothing). Throws if it isn't one. */
function read(json: string): { project: Project; missing: string } {
  const data = JSON.parse(json);
  const project = readProject(data);
  const lost = lostLooks(data, project);
  return { project, missing: lost ? ` ${lost === 1 ? "One map look is" : `${lost} map looks are`} missing in it: the video's look shows there.` : "" };
}

function open(project: Project) {
  store.project = project;
  store.activeTeam = 0;
  notify("load");
}

/** The trip of the last shared link opened here (`tripPrint`): as long as nobody edits it, the link still has it. */
const SHARED_KEY = "waypoint-slop:shared-trip";
const isShared = (print: string) => { try { return localStorage.getItem(SHARED_KEY) === print; } catch { return false; } };

/** "Before the shared trip: Berlin – Vienna" */
function versionName({ stops, teams }: Project): string {
  const own = teams[0].stopIds.map((id) => stops.find((stop) => stop.id === id)).filter((stop) => stop?.showMarker) as Project["stops"];
  const ends = own.length ? own : stops;
  return `Before the shared trip: ${[...new Set([ends[0].name, ends.at(-1)!.name])].map((name) => name.slice(0, 40)).join(" – ")}`;
}

/**
 * Makes sure the trip as it is now isn't lost when another one opens, and says where it is. When this ends well,
 * nothing changed since. Throws if it can't be kept.
 */
async function keepTrip(): Promise<string> {
  let saved: number | undefined;
  for (;;) {
    settle(); // the last tweak is an undo step of its own
    const json = projectJson();
    const print = tripPrint(store.project);
    if (saved === undefined && isShared(print)) return "";
    if (saved !== undefined || !(await hasVersion(print))) {
      saved = await saveVersion(versionName(store.project), json, { auto: true, print, replaces: saved });
    }
    if (projectJson() === json) return " Your trip is under History & versions.";
  }
}

/** The browser can't keep the current trip: true to open the shared one all the same. */
function askToReplace(): Promise<boolean> {
  return new Promise((resolve) => {
    let replace = false;
    const saved = h("p", { class: "hint", role: "status" });
    const answer = h("button", { type: "button", class: "button button-ghost", on: { click: () => { replace = true; dialog.close(); } } }, "Open the shared trip anyway");
    const saveFile = () => {
      const file = projectFile();
      download(file, file.name);
      // It stays open: only the person can see whether the file arrived.
      saved.textContent = `Saved as ${file.name}.${tooBig(file) || " Check that the file is there before you go on."}`;
      answer.textContent = "Open the shared trip";
    };
    const dialog = h("dialog", { class: "shortcuts", id: "link-dialog", "aria-labelledby": "link-title", on: { close: () => { dialog.remove(); resolve(replace); } } },
      h("div", { class: "dialog-head" }, h("h2", { id: "link-title" }, "Replace your trip?")),
      h("p", {}, "The shared trip would take the place of yours, and this browser can't keep yours as a version."),
      saved,
      h("div", { class: "plan-footer" },
        answer,
        h("button", { type: "button", class: "button button-ghost", on: { click: saveFile } }, "Save my trip as a file"),
        h("button", { type: "button", class: "button button-primary", autofocus: true, on: { click: () => dialog.close() } }, "Keep my trip")));
    document.body.append(dialog);
    dialog.showModal();
  });
}

/** What was lost of the last trip as it was restored: the message about the link must not hide it. */
let lost = "";
function say(message: string) {
  setStatus([message, lost].filter(Boolean).join(" "));
  lost = "";
}

/** Opens the trip of a shared link. The current one stays until the new one is read and the old one is kept. */
async function openShared(hash: string) {
  let shared: ReturnType<typeof read>;
  try {
    shared = read(await decompress(hash.slice(LINK_PREFIX.length), MAX_LINK_TRIP));
  } catch {
    return say("This link doesn't contain a valid trip. It may have been cut off when it was sent.");
  }
  const { project, missing } = shared;
  let kept = "";
  if (store.project.stops.length) {
    if (tripPrint(store.project) === tripPrint(project)) return say("The shared trip is the one that is open.");
    setStatus("Opening the shared trip…");
    try {
      kept = await keepTrip();
    } catch {
      if (!(await askToReplace())) return say("Your trip stays open.");
    }
  }
  open(project);
  try { localStorage.setItem(SHARED_KEY, tripPrint(project)); } catch { /* it is kept as a version when the next one opens */ }
  refreshVersions();
  say(`Opened the shared trip.${kept}${missing}`);
}

/** Opens the trip in the address, if there is one, and takes it out of there; one after another. */
let opening = false;
async function openFromLink() {
  if (opening) return; // the one under way looks again when it is done
  opening = true;
  try {
    while (location.hash.startsWith(LINK_PREFIX)) {
      const { hash } = location;
      await openShared(hash);
      if (location.hash === hash) history.replaceState(null, "", location.pathname + location.search);
    }
  } finally {
    opening = false;
  }
}

/** From here on shared links open. Only once the last trip is open and its history is set up: a link must never take its place unseen. `lostBefore`: what to say about photos the last trip lost. */
export function openFromLinks(lostBefore = "") {
  if (location.hash.startsWith(LINK_PREFIX)) lost = lostBefore;
  window.addEventListener("hashchange", openFromLink);
  void openFromLink();
}

/** Shares a link to the trip; falls back to a file for big projects, and to copying or saving where sharing is missing. */
async function share() {
  try {
    const url = await shareLink();
    if (url) {
      if (navigator.share) return await navigator.share({ title: "Waypoint trip", url });
      await navigator.clipboard.writeText(url);
      return setStatus("Link copied. Anyone with the link can open this trip.");
    }
    // Many share targets accept only plain text files, not JSON.
    const file = projectFile("text/plain");
    if (navigator.canShare?.({ files: [file] })) return await navigator.share({ files: [file], title: "Waypoint trip" });
    download(projectFile(), file.name);
    setStatus(`This trip is too big for a link, so it was saved as a file. Send that file instead.${tooBig(file)}`);
  } catch (error) {
    if ((error as Error).name === "AbortError") return;
    download(projectFile(), projectFile().name);
    setStatus("Sharing didn't work here, so the trip was saved as a file instead.");
  }
}

/** Save, open and share projects. Old files from the first version still open. */
export function setupFiles() {
  const input = $<HTMLInputElement>("#project-file");
  $("#save-project").addEventListener("click", () => {
    const file = projectFile();
    download(file, file.name);
    setStatus(tooBig(file) ? `Project saved as JSON.${tooBig(file)}` : "Project saved as JSON. Open it again any time.");
  });
  $("#open-project").addEventListener("click", () => input.click());
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    try {
      if (file.size > MAX_PROJECT_BYTES) throw new Error("Project files can be up to 50 MB.");
      const { project, missing } = read(await file.text());
      open(project);
      setStatus(`Opened ${file.name}.${missing}`);
    } catch (error) {
      setStatus(error instanceof SyntaxError ? "This file is not valid JSON." : (error as Error).message);
    }
  });

  $("#share-project").addEventListener("click", share);
  $("#share-item").addEventListener("click", share);
}
