import { readProject, serializeProject } from "../model/project";
import { notify, store } from "../model/store";
import { $, h, setStatus } from "../view/dom";
import { icon } from "../view/icons";
import { historySteps, undoSteps } from "./history";

// "History & versions" (⋯ menu): the undo steps as a list to jump back through, and named
// versions of the trip kept in this browser (IndexedDB, which has room for trips with photos).

const DB = "waypoint-slop";
const STORE = "versions";
const MAX_VERSIONS = 30;

interface Version { id?: number; name: string; at: number; json: string }

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id", autoIncrement: true });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("This browser can't keep versions."));
  });
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = work(db.transaction(STORE, mode).objectStore(STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("That didn't work."));
  });
}

const listVersions = () => run<Version[]>("readonly", (s) => s.getAll() as IDBRequest<Version[]>);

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
    let versions: Version[] = [];
    let problem = "";
    try {
      versions = (await listVersions()).sort((a, b) => b.at - a.at);
    } catch (error) {
      problem = (error as Error).message;
    }
    const name = h("input", { type: "text", maxLength: 60, placeholder: "e.g. Before the new route", "aria-label": "Name of the version" });
    const save = async (event: Event) => {
      event.preventDefault();
      try {
        const label = name.value.trim() || `Version of ${new Date().toLocaleString()}`;
        await run("readwrite", (s) => s.add({ name: label, at: Date.now(), json: JSON.stringify(serializeProject(store.project)) }));
        const all = (await listVersions()).sort((a, b) => a.at - b.at);
        // Only the newest ones are kept.
        for (const old of all.slice(0, Math.max(0, all.length - MAX_VERSIONS))) await run("readwrite", (s) => s.delete(old.id!));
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
          on: { click: () => {
            try {
              store.project = readProject(JSON.parse(version.json));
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
          on: { click: async () => { await run("readwrite", (s) => s.delete(version.id!)); draw(); } },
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
