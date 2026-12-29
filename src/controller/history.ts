import { readProject, serializeProject } from "../model/project";
import { playhead } from "../model/playhead";
import { notify, onChange, store } from "../model/store";
import { pack, unpack } from "../services/blobStore";
import { $, markPending, setStatus, setUndoHandler } from "../view/dom";
import { save } from "./autosave";

// Undo/redo. The steps are snapshots of the whole project (as saved to a file, but with references for the
// pictures and GPX tracks, which are in memory once), taken shortly after each edit. The latest one is autosaved.

const MAX_STEPS = 80;

/** A snapshot with what changed to get there and when, for the history list. */
interface Step { json: string; label: string; at: number }
const undoStack: Step[] = [];
const redoStack: Step[] = [];
let current = "";
let currentLabel = "Start";
let currentAt = Date.now();
let timer = 0;

const snapshot = () => JSON.stringify(serializeProject(pack(store.project)));
/** The autosave writes the latest snapshot, again once its pictures and tracks are stored. */
const keep = () => save(() => current);

/** What changed between two snapshots, in a few words, for the history list. */
export function describeChange(before: string, after: string): string {
  try {
    const a = JSON.parse(before);
    const b = JSON.parse(after);
    const same = (key: string) => JSON.stringify(a[key]) === JSON.stringify(b[key]);
    const stops = (p: any) => p.teams.reduce((sum: number, team: any) => sum + team.stopIds.length, 0);
    if (a.teams.length !== b.teams.length) return b.teams.length > a.teams.length ? "Added a team" : "Removed a team";
    if (stops(b) > stops(a)) return stops(b) - stops(a) > 1 ? `Added ${stops(b) - stops(a)} stops` : "Added a stop";
    if (stops(b) < stops(a)) return "Removed a stop";
    const order = (p: any) => JSON.stringify(p.teams.map((team: any) => team.stopIds.map((id: string) => p.stops.find((stop: any) => stop.id === id)?.name)));
    if (order(a) !== order(b)) return "Changed stops";
    if (!same("stops")) return "Edited a stop";
    if (!same("teams")) {
      const legs = (p: any) => JSON.stringify(p.teams.map((team: any) => team.legs));
      return legs(a) !== legs(b) ? "Changed a leg" : "Changed a team";
    }
    if (!same("pictures")) return "Changed pictures";
    if (!same("theme")) return "Map style";
    if (!same("looks")) return "Map look";
    if (!same("timing")) return "Timing";
    if (!same("video")) {
      // Only the sections changed: a few words on which way.
      const sections = (p: any) => Object.keys(p.video.sections ?? {}).filter((key) => key !== "start" && p.video.cuts.includes(key));
      const names = (p: any) => JSON.stringify(Object.values(p.video.sections ?? {}).map((section: any) => section.name));
      const rest = (p: any) => JSON.stringify({ ...p.video, cuts: 0, sections: 0 });
      if (rest(a) === rest(b)) {
        const before = sections(a).length;
        const after = sections(b).length;
        if (after !== before) return after > before ? "Added a section" : "Joined sections";
        const titles = (p: any) => JSON.stringify(Object.values(p.video.sections ?? {}).map((section: any) => section.title === true));
        if (titles(a) !== titles(b)) return "Changed a section title";
        return names(a) !== names(b) ? "Renamed a section" : "Changed the parts";
      }
      const looks = (p: any) => JSON.stringify({ ...p.video, lookMoments: 0, night: 0, endLook: 0, lookChange: 0 });
      if (looks(a) === looks(b)) return "Map look";
      return "Video settings";
    }
  } catch { /* unreadable: a generic label */ }
  return "Change";
}

/** What the next structural edit is called in the history list, where its snapshots alone don't tell. */
let stepName = "";
export function nameStep(label: string) { stepName = label; }

function record(label?: string) {
  const next = snapshot();
  if (next === current) return;
  if (current) {
    undoStack.push({ json: current, label: currentLabel, at: currentAt });
    if (undoStack.length > MAX_STEPS) undoStack.shift();
    currentLabel = label ?? describeChange(current, next);
  }
  currentAt = Date.now();
  redoStack.length = 0;
  current = next;
  keep();
  updateButtons();
}

/** Makes the edit that waits for more tweaks its own undo step now: what comes next is another one. */
export function settle() {
  if (!timer) return;
  clearTimeout(timer);
  timer = 0;
  markPending("history", false);
  record();
}

/** What was edited just now goes on with the last edit (the next digit of a time): it joins its undo step. */
export function joinStep() {
  clearTimeout(timer);
  timer = 0;
  markPending("history", false);
  absorb();
}

function restore(step: Step) {
  store.project = readProject(unpack(JSON.parse(step.json)).data);
  // Opening gives stops new ids, so the restored trip is the snapshot of what is now live,
  // not the stored text: comparing with the stored text made every later undo a "new" edit.
  current = snapshot();
  currentLabel = step.label;
  currentAt = step.at;
  keep();
  notify("history");
  updateButtons();
}

/**
 * Takes in a change the app made by itself after an edit (automatic seconds once routes
 * arrive) without making it an undo step: otherwise every undo would bring the routed
 * durations back as a "new" edit, and Undo could never get past it.
 */
export function absorb() {
  if (timer || !current) return; // a pending step will include it
  const next = snapshot();
  if (next === current) return;
  current = next;
  keep();
  updateButtons();
}

export function undo() {
  clearTimeout(timer);
  timer = 0;
  record(); // keep an edit that hasn't been recorded yet
  const previous = undoStack.pop();
  if (!previous) return;
  redoStack.push({ json: current, label: currentLabel, at: currentAt });
  restore(previous);
  setStatus("Undone.");
}

/** The steps that can be undone, newest first, and the current state. */
export function historySteps() {
  return {
    now: { label: currentLabel, at: currentAt },
    past: undoStack.map((step) => ({ label: step.label, at: step.at })).reverse(),
    future: redoStack.length,
  };
}

/** Goes back `count` steps at once (from the history list). */
export function undoSteps(count: number) {
  for (let i = 0; i < count; i += 1) undo();
  setStatus(count > 1 ? `Went back ${count} steps.` : "Undone.");
}

export function redo() {
  const next = redoStack.pop();
  if (!next) return;
  undoStack.push({ json: current, label: currentLabel, at: currentAt });
  restore(next);
  setStatus("Redone.");
}

function updateButtons() {
  $<HTMLButtonElement>("#undo-button").disabled = !undoStack.length && snapshot() === current;
  $<HTMLButtonElement>("#redo-button").disabled = !redoStack.length;
}

export function setupHistory() {
  onChange((change) => {
    if (change === "geometry" || change === "notes" || change === "history" || change === "team") return;
    clearTimeout(timer);
    // Cleared for real: `absorb` would take it for an edit still waiting, and Undo would first take back the automatic seconds.
    timer = 0;
    markPending("history", false);
    // Structural edits (stops, teams, loading) are one undo step each. Quick style tweaks,
    // like dragging a color or typing a title, are grouped into one step.
    if (change === "look") { markPending("history", true); timer = window.setTimeout(() => { timer = 0; markPending("history", false); record(); }, 500); }
    else {
      record(stepName || (change === "load" ? "Opened a trip" : undefined));
      stepName = "";
    }
    $<HTMLButtonElement>("#undo-button").disabled = false;
  });
  setUndoHandler(undo);
  $("#undo-button").addEventListener("click", undo);
  $("#redo-button").addEventListener("click", redo);
  document.addEventListener("keydown", (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    // Text fields keep their own undo.
    const target = event.target as HTMLElement;
    // A dialog over the editor works on the trip as it is: nothing changes behind it.
    if (document.querySelector("dialog[open]") || playhead.rendering) return;
    if (target.matches("input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]), textarea, select")) return;
    const key = event.key.toLowerCase();
    if (key === "z" && !event.shiftKey) { event.preventDefault(); undo(); }
    else if ((key === "z" && event.shiftKey) || key === "y") { event.preventDefault(); redo(); }
  });
  updateButtons();
}
