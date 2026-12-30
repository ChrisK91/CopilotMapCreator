import { readProject, serializeProject } from "../model/project";
import { tripPrint } from "../model/sameTrip";
import { store } from "../model/store";
import { $, h } from "../view/dom";
import { icon } from "../view/icons";
import { historySteps, undoSteps } from "./history";

// "History & versions" (⋯ menu): the undo steps as a list to jump back through, and named
// versions of the trip kept in this browser (IndexedDB, which has room for trips with photos).

const DB = "waypoint-slop";
const STORE = "versions";
/** Of the versions the person saved, only the newest are kept. Those the app saved hold edits that may be nowhere else: only the person deletes them. */
const MAX_VERSIONS = 30;
/** A database that hasn't opened after this long counts as missing. */
const TIMEOUT_MS = 6000;
/** And a transaction that has done nothing for this long as failed (big trips take a while on a phone). */
const QUIET_MS = 15000;

/** What the list needs of a version. `auto`: the app saved it, before another trip took the place of this one. */
interface VersionEntry { id: number; name: string; at: number; auto: boolean }
interface Version { id?: number; name: string; at: number; json: string; auto?: boolean; print?: string }

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const late = setTimeout(() => reject(new Error("The browser's storage doesn't answer.")), TIMEOUT_MS);
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id", autoIncrement: true });
    request.onsuccess = () => { clearTimeout(late); resolve(request.result); };
    request.onerror = () => { clearTimeout(late); reject(request.error ?? new Error("This browser can't keep versions.")); };
  });
}

/** Runs `work` in one transaction; resolves with what the function it returns says once everything is on disk. `alive`: it is getting on. */
async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore, alive: () => void) => () => T): Promise<T> {
  const db = await openDb();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<T>((resolve, reject) => {
      // Only "complete" means kept: a request can succeed and its transaction still fail (no room).
      const transaction = db.transaction(STORE, mode, { durability: "strict" });
      transaction.oncomplete = () => { try { resolve(result()); } catch (error) { reject(error as Error); } };
      transaction.onabort = () => reject(new Error(transaction.error?.message || "The browser couldn't store that. It may be out of room."));
      const alive = () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          reject(new Error("The browser's storage doesn't answer."));
          try { transaction.abort(); } catch { /* it ended just now */ }
        }, QUIET_MS);
      };
      alive();
      const result = work(transaction.objectStore(STORE), alive);
    });
  } finally {
    clearTimeout(timer);
    db.close();
  }
}

/** Goes through all versions one at a time (their trips can be big) until `each` returns true. */
function eachVersion(store: IDBObjectStore, alive: () => void, each: (version: Version) => boolean | void, done = () => {}) {
  const request = store.openCursor();
  request.onsuccess = () => {
    const cursor = request.result;
    alive();
    if (!cursor) return done();
    if (!each(cursor.value as Version)) cursor.continue();
  };
}

const entryOf = ({ id, name, at, auto }: Version): VersionEntry => ({ id: id!, name, at, auto: auto === true });
/** Newest first. */
const newest = (a: VersionEntry, b: VersionEntry) => b.at - a.at || b.id - a.id;

export const listVersions = () => run<VersionEntry[]>("readonly", (store, alive) => {
  const list: VersionEntry[] = [];
  eachVersion(store, alive, (version) => { list.push(entryOf(version)); });
  return () => list.sort(newest);
});

/** Whether this trip (`tripPrint`) is kept as a version already. */
export const hasVersion = (print: string) => run<boolean>("readonly", (store, alive) => {
  let found = false;
  eachVersion(store, alive, ({ print: known, json }) => {
    // Versions from before have no print; a damaged one is like no other.
    try { found = (known ?? tripPrint(readProject(JSON.parse(json)))) === print; } catch { /* go on */ }
    return found;
  });
  return () => found;
});

/** Keeps a whole trip (`json`, with its pictures) and returns its id once it is on disk; rejects if it can't be. `replaces`: takes the place of that version. */
export const saveVersion = (name: string, json: string, { auto = false, print, replaces }: { auto?: boolean; print?: string; replaces?: number } = {}) => run<number>("readwrite", (store) => {
  const version: Version = { name, at: Date.now(), json, ...(auto ? { auto } : {}), ...(print ? { print } : {}), ...(replaces === undefined ? {} : { id: replaces }) };
  const request = store.put(version);
  return () => request.result as number;
});

/** Removes the oldest of the versions the person saved, above the limit. */
export const tidyVersions = () => run<void>("readwrite", (store, alive) => {
  const own: VersionEntry[] = [];
  eachVersion(store, alive, (version) => { if (!version.auto) own.push(entryOf(version)); }, () => {
    for (const old of own.sort(newest).slice(MAX_VERSIONS)) store.delete(old.id);
  });
  return () => {};
});

const deleteVersion = (id: number) => run<void>("readwrite", (store) => { store.delete(id); return () => {}; });

/** The trip of a version, as a file's text. */
const readVersion = (id: number) => run<string>("readonly", (store) => {
  const request = store.get(id) as IDBRequest<Version | undefined>;
  return () => {
    if (!request.result) throw new Error("This version isn't there any more.");
    return request.result.json;
  };
});

const ago = (at: number) => {
  const minutes = Math.round((Date.now() - at) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours} h ago` : new Date(at).toLocaleDateString();
};

let redraw = () => {};
/** The trip or its versions changed from outside: the dialog shows it, if it is open. */
export const refreshVersions = () => redraw();

/** `open`: opens a version (`openVersion` in `controller/files.ts`, which needs this module itself). */
export function setupVersions(open: (name: string, json: string, ready: () => void) => Promise<void>) {
  const dialog = $<HTMLDialogElement>("#history-panel");

  let drawing = 0;
  async function draw(message = "", typed = "") {
    const turn = drawing += 1;
    const { now, past, future } = historySteps();
    let versions: VersionEntry[] = [];
    let problem = "";
    try {
      versions = await listVersions();
    } catch (error) {
      problem = (error as Error).message;
    }
    if (turn !== drawing) return; // drawn again in the meantime
    const name = h("input", { type: "text", maxLength: 60, placeholder: "e.g. Before the new route", "aria-label": "Name of the version", value: typed });
    const save = async (event: Event) => {
      event.preventDefault();
      try {
        const label = name.value.trim() || `Version of ${new Date().toLocaleString()}`;
        await saveVersion(label, JSON.stringify(serializeProject(store.project)), { print: tripPrint(store.project) });
        await tidyVersions();
        draw(`Saved “${label}”.`);
      } catch (error) {
        draw((error as Error).message);
      }
    };
    const parts: (Node | null)[] = [
      h("div", { class: "dialog-head" }, h("h2", { id: "history-title" }, "History & versions"),
        h("button", { type: "button", class: "icon-button", "data-close": "", "aria-label": "Close" }, icon("close", 18))),
      h("h3", {}, "Undo history"),
      h("ol", { class: "history-list" },
        h("li", { class: "history-now" }, h("b", {}, "Now"), ` · ${now.label}`, future ? h("span", { class: "hint" }, ` (${future} step${future === 1 ? "" : "s"} to redo)`) : null),
        ...past.slice(0, 25).map((step, k) => h("li", {},
          h("button", {
            type: "button", class: "history-step", title: "Go back to before this change",
            on: { click: () => { undoSteps(k + 1); draw(); } },
          }, h("span", {}, `↶ ${k === 0 ? now.label : past[k - 1].label}`), h("span", { class: "hint" }, ago(k === 0 ? now.at : past[k - 1].at)))))),
      past.length ? null : h("p", { class: "hint" }, "Nothing to undo yet."),
      h("h3", {}, "Saved versions"),
      h("form", { class: "inline-form", on: { submit: save } }, name, h("button", { type: "submit", class: "button button-small button-primary" }, "Save this version")),
      message ? h("p", { class: "status", role: "status" }, message) : null,
      problem ? h("p", { class: "hint" }, problem) : null,
      h("ul", { class: "version-list" }, ...versions.map((version) => h("li", {},
        h("span", { class: "version-name" }, h("b", {}, version.name), h("span", { class: "hint" }, ago(version.at))),
        h("button", {
          type: "button", class: "button button-small",
          on: { click: async () => {
            try {
              await open(version.name, await readVersion(version.id), () => dialog.close());
            } catch (error) {
              draw((error as Error).message);
            }
          } },
        }, "Open"),
        h("button", {
          type: "button", class: "button button-small button-ghost", "aria-label": `Delete ${version.name}`,
          on: { click: async () => {
            try { await deleteVersion(version.id); draw(); } catch (error) { draw((error as Error).message); }
          } },
        }, "Delete")))),
      h("p", { class: "hint" }, "Versions are kept in this browser only. To keep a trip safe or move it, save it as a file."),
    ];
    dialog.replaceChildren(...parts.filter((part): part is Node => part !== null));
  }

  redraw = () => { if (dialog.open) void draw("", dialog.querySelector("input")?.value); };

  $("#history-item").addEventListener("click", () => {
    draw();
    if (!dialog.open) dialog.showModal();
  });
  dialog.addEventListener("close", () => {
    // Its menu item is hidden again, so the browser has nowhere to put the focus: the menu's button.
    const at = document.activeElement;
    if (!at || at === document.body || dialog.contains(at)) $("#menu summary").focus();
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog || (event.target as HTMLElement).closest("[data-close]")) dialog.close();
  });
}
