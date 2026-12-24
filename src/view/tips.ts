import { daySectionPlan } from "../model/sections";
import type { Project } from "../model/types";
import { h } from "./dom";
import { icon } from "./icons";

// Short hints that show once, at the moment they help, instead of a paragraph of tips that is
// always there. A dismissed hint stays away (remembered in this browser).

const KEY = "waypoint-slop:tips";

interface Tip {
  id: string;
  /** When the hint is useful. */
  when(project: Project): boolean;
  text: string;
  /** A button that does what the hint suggests (the editor gives what it does, by name). */
  action?: { label: string; run: "daySections" };
}

const TIPS: Tip[] = [
  { id: "day-sections", when: (p) => daySectionPlan(p).starts.length > 0, text: "Your stops have day labels. Make sections of them, to export the trip day by day?", action: { label: "Make sections", run: "daySections" } },
  { id: "second-stop", when: (p) => p.teams[0].stopIds.length === 1, text: "Add a second place: the marker travels from stop to stop. “Berlin; Prague; Vienna” adds several at once." },
  { id: "open-leg", when: (p) => p.teams.some((team) => team.legs.length > 0), text: "Tap a leg (the row between two stops) to pick train, flight, ferry… and how long it takes." },
  { id: "map-menu", when: (p) => p.teams.some((team) => team.legs.length > 1), text: "Right-click the map (long-press on phones) to put a stop right there, or to shape a leg." },
  { id: "preview", when: (p) => p.teams.some((team) => team.legs.length > 1), text: "Press ▶ Preview to watch the video. Export the MP4 from there." },
  { id: "shortcuts", when: (p) => p.teams.some((team) => team.legs.length > 2) && matchMedia("(hover: hover)").matches, text: "Press ? for keyboard shortcuts." },
];

function dismissed(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(KEY) ?? "[]"));
  } catch {
    return new Set();
  }
}

/** Marks a hint as seen, e.g. once the person did what it suggests. */
export function markTip(id: string) {
  const seen = dismissed();
  if (seen.has(id)) return;
  seen.add(id);
  try { localStorage.setItem(KEY, JSON.stringify([...seen])); } catch { /* shows again next visit */ }
}

const said = new Set<string>();
/** True the first time only (remembered in this browser): for something that is said once, at the moment it matters. */
export function firstTime(id: string) {
  if (said.has(id) || dismissed().has(id)) return false;
  said.add(id);
  markTip(id);
  return true;
}

/** Shows the first useful hint that hasn't been dismissed, or nothing. */
export function renderTip(root: HTMLElement, project: Project, actions: Partial<Record<"daySections", () => void>> = {}) {
  const seen = dismissed();
  const tip = TIPS.find((candidate) => !seen.has(candidate.id) && candidate.when(project));
  if (!tip) {
    root.replaceChildren();
    root.hidden = true;
    return;
  }
  const action = tip.action && actions[tip.action.run];
  fillTip(root, tip.text, action ? { label: tip.action!.label, run: () => { markTip(tip.id); action(); } } : null, () => { markTip(tip.id); renderTip(root, project); });
}

function fillTip(root: HTMLElement, text: string, action: { label: string; run(): void } | null, close: () => void) {
  root.hidden = false;
  root.replaceChildren(
    h("span", { class: "tip-icon", "aria-hidden": "true" }, "💡"),
    h("p", {}, text),
    ...(action ? [h("button", { type: "button", class: "button button-small", on: { click: action.run } }, action.label)] : []),
    h("button", {
      type: "button", class: "icon-button", title: "Got it", "aria-label": "Dismiss hint",
      on: { click: close },
    }, icon("close", 18)));
}

/** Phones: what a larger screen has. Shown once with a way to take the trip there; afterwards the timeline's key keeps the line. */
export const LARGER_SCREEN = "On a larger screen you can drag items and see a leg close up.";
const LARGER = "larger-screen";
let largerShown = false;
export const largerScreenSeen = () => largerShown || dismissed().has(LARGER);
/** Shows that hint in `root`, unless it was shown before. */
export function largerScreenTip(root: HTMLElement, save: () => void): boolean {
  if (largerScreenSeen()) return false;
  largerShown = true;
  markTip(LARGER);
  const close = () => { root.hidden = true; };
  // A trip lives only in this browser: the file is how it gets there.
  fillTip(root, `${LARGER_SCREEN} Take the trip along as a file.`, { label: "Save as file", run: () => { save(); close(); } }, close);
  return true;
}
