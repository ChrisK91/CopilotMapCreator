import { readProject, serializeProject } from "../model/project";
import { notify, store } from "../model/store";
import { $, h, setStatus } from "../view/dom";
import { icon } from "../view/icons";
import { historySteps, undoSteps } from "./history";

// "History & versions" (⋯ menu): the undo steps as a list to jump back through, and named
// versions of the trip kept in this browser (IndexedDB, which has room for trips with photos).

const DB = "waypoint-slop";
const STORE = "versions";
/** Only the newest are kept: of those the person saved, and of those the app saved by itself, which never push out the others. */
const MAX_VERSIONS = 30;
const MAX_AUTO = 10;
/** A database that hasn't opened after this long counts as missing. */
const TIMEOUT_MS = 6000;

/** What the list needs of a version. `auto`: the app saved it, before a shared trip took the place of this one. */
interface VersionEntry { id: number; name: string; at: number; auto: boolean }
interface Version { id?: number; name: string; at: number; json: string; auto?: boolean }

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const late = setTimeout(() => reject(new Error("The browser's storage doesn't answer.")), TIMEOUT_MS);
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id", autoIncrement: true });
    request.onsuccess = () => { clearTimeout(late); resolve(request.result); };
    request.onerror = () => { clearTimeout(late); reject(request.error ?? new Error("This browser can't keep versions.")); };
  });
}

/** Runs `work` in one transaction; resolves with what the function it returns says once everything is on disk. */
async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => () => T): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      // Only "complete" means kept: a request can succeed and its transaction still fail (no room).
      const transaction = db.transaction(STORE, mode, { durability: "strict" });
      transaction.oncomplete = () => { try { resolve(result()); } catch (error) { reject(error as Error); } };
      transaction.onabort = () => reject(new Error(transaction.error?.message || "The browser couldn't store that. It may be out of room."));
      const result = work(transaction.objectStore(STORE));
    });
  } finally {
    db.close();
  }
}

/** Goes through all versions one at a time (their trips can be big), then hands over what the list needs. */
function eachVersion(store: IDBObjectStore, done: (all: VersionEntry[]) => void) {
  const all: VersionEntry[] = [];
  const request = store.openCursor();
  request.onsuccess = () => {
    const cursor = request.result;
    if (!cursor) return done(all);
    const { id, name, at, auto } = cursor.value as Version;
    all.push({ id: id!, name, at, auto: auto === true });
    cursor.continue();
  };
}

/** Newest first. */
const newest = (a: VersionEntry, b: VersionEntry) => b.at - a.at || b.id - a.id;

export const listVersions = () => run<VersionEntry[]>("readonly", (store) => {
  let list: VersionEntry[] = [];
  eachVersion(store, (all) => { list = all.sort(newest); });
  return () => list;
});

/** Keeps a whole trip (`json`, with its pictures) and returns its id once it is on disk; rejects if it can't be. `replaces`: takes the place of that version. */
export const saveVersion = (name: string, json: string, { auto = false, replaces }: { auto?: boolean; replaces?: number } = {}) => run<number>("readwrite", (store) => {
  const version: Version = { name, at: Date.now(), json, ...(auto ? { auto } : {}), ...(replaces === undefined ? {} : { id: replaces }) };
  const request = store.put(version);
  return () => request.result as number;
});

/** Removes the oldest versions above the limits. */
export const tidyVersions = () => run<void>("readwrite", (store) => {
  eachVersion(store, (all) => {
    all.sort(newest);
    for (const old of [...all.filter(({ auto }) => !auto).slice(MAX_VERSIONS), ...all.filter(({ auto }) => auto).slice(MAX_AUTO)]) store.delete(old.id);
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

export function setupVersions() {
  const dialog = $<HTMLDialogElement>("#history-panel");

  async function draw(message = "") {
    const { now, past, future } = historySteps();
    let versions: VersionEntry[] = [];
    let problem = "";
    try {
      versions = await listVersions();
    } catch (error) {
      problem = (error as Error).message;
    }
    const name = h("input", { type: "text", maxLength: 60, placeholder: "e.g. Before the new route", "aria-label": "Name of the version" });
    const save = async (event: Event) => {
      event.preventDefault();
      try {
        const label = name.value.trim() || `Version of ${new Date().toLocaleString()}`;
        await saveVersion(label, JSON.stringify(serializeProject(store.project)));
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
              store.project = readProject(JSON.parse(await readVersion(version.id)));
              dialog.close();
              notify("load");
              setStatus(`Opened “${version.name}”.`, true);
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
