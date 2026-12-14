import { readProject, serializeProject } from "../model/project";
import { notify, onChange, store } from "../model/store";
import { $, setStatus, setUndoHandler } from "../view/dom";

// Undo/redo and autosave. Both work with snapshots of the whole project (as saved to a file),
// taken shortly after each edit. Autosave keeps the latest snapshot in this browser only.

const STORAGE_KEY = "waypoint-slop:autosave";
const MAX_STEPS = 80;

const undoStack: string[] = [];
const redoStack: string[] = [];
let current = "";
let timer = 0;
let warnedFull = false;

const snapshot = () => JSON.stringify(serializeProject(store.project));

function save(json: string) {
  try {
    localStorage.setItem(STORAGE_KEY, json);
  } catch {
    // Storage full (many pictures) or blocked (private mode): the trip still works, it just isn't kept.
    if (!warnedFull) setStatus("This trip is too big to keep in the browser. Use Save to keep it as a file.");
    warnedFull = true;
  }
}

function record() {
  const next = snapshot();
  if (next === current) return;
  if (current) {
    undoStack.push(current);
    if (undoStack.length > MAX_STEPS) undoStack.shift();
  }
  redoStack.length = 0;
  current = next;
  save(next);
  updateButtons();
}

function restore(json: string) {
  store.project = readProject(JSON.parse(json));
  current = json;
  save(json);
  notify("history");
  updateButtons();
}

export function undo() {
  clearTimeout(timer);
  record(); // keep an edit that hasn't been recorded yet
  const previous = undoStack.pop();
  if (!previous) return;
  redoStack.push(current);
  restore(previous);
  setStatus("Undone.");
}

export function redo() {
  const next = redoStack.pop();
  if (!next) return;
  undoStack.push(current);
  restore(next);
  setStatus("Redone.");
}

function updateButtons() {
  $<HTMLButtonElement>("#undo-button").disabled = !undoStack.length && snapshot() === current;
  $<HTMLButtonElement>("#redo-button").disabled = !redoStack.length;
}

/** The trip from the last visit, if there is one. */
export function savedProject() {
  try {
    const json = localStorage.getItem(STORAGE_KEY);
    return json ? readProject(JSON.parse(json)) : null;
  } catch {
    return null;
  }
}

export function setupHistory() {
  onChange((change) => {
    if (change === "geometry" || change === "notes" || change === "history" || change === "team") return;
    clearTimeout(timer);
    // Structural edits (stops, teams, loading) are one undo step each. Quick style tweaks,
    // like dragging a color or typing a title, are grouped into one step.
    if (change === "look") timer = window.setTimeout(record, 500);
    else record();
    $<HTMLButtonElement>("#undo-button").disabled = false;
  });
  setUndoHandler(undo);
  $("#undo-button").addEventListener("click", undo);
  $("#redo-button").addEventListener("click", redo);
  document.addEventListener("keydown", (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    // Text fields keep their own undo.
    const target = event.target as HTMLElement;
    if (target.matches("input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]), textarea, select")) return;
    const key = event.key.toLowerCase();
    if (key === "z" && !event.shiftKey) { event.preventDefault(); undo(); }
    else if ((key === "z" && event.shiftKey) || key === "y") { event.preventDefault(); redo(); }
  });
  updateButtons();
}
