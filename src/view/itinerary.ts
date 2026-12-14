import { MODES, MODE_ORDER } from "../model/modes";
import type { Leg, LegMode, Project, Stop } from "../model/types";
import { h } from "./dom";

export interface ItineraryActions {
  stopChanged(index: number, redraw: boolean): void;
  moveStop(index: number, step: -1 | 1): void;
  removeStop(index: number): void;
  setMode(legIndex: number, mode: LegMode): void;
  /** `route` = the path must be recalculated, otherwise only the look changed. */
  legChanged(legIndex: number, route: boolean): void;
  loadGpx(legIndex: number, file: File): void;
  findPlace(query: string): Promise<{ name: string; lat: number; lng: number }>;
}

/** Leg details stay open across re-renders. */
const openLegs = new Set<number>();

const formatTime = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;

/** A labelled control in the leg details. */
const field = (label: string, control: HTMLElement, wide = false) =>
  h("label", { class: wide ? "field field-wide" : "field" }, h("span", { class: "field-label" }, label), control);

function stopItem(stop: Stop, index: number, count: number, number: number, actions: ItineraryActions) {
  const name = h("input", {
    class: "stop-name", value: stop.name, maxLength: 200, "aria-label": `Stop ${index + 1} name`,
    on: { change: () => { stop.name = name.value.trim() || stop.name; name.value = stop.name; actions.stopChanged(index, false); } },
  });
  const label = h("input", {
    class: "stop-label", value: stop.label, maxLength: 40, placeholder: "Add a label", "aria-label": `Label for ${stop.name}`,
    on: { change: () => { stop.label = label.value.trim(); actions.stopChanged(index, false); } },
  });
  const iconButton = (text: string, title: string, onClick: () => void, disabled = false, pressed?: boolean) =>
    h("button", { type: "button", class: "icon-button", title, "aria-label": `${title}: ${stop.name}`, disabled, "aria-pressed": pressed === undefined ? undefined : String(pressed), on: { click: onClick } }, text);
  return h("li", { class: stop.showMarker ? "stop" : "stop stop-hidden" },
    h("span", { class: "stop-badge", "aria-hidden": "true" }, stop.showMarker ? String(number) : ""),
    h("div", { class: "stop-text" }, name, label),
    h("div", { class: "stop-tools" },
      iconButton(stop.showMarker ? "◉" : "○", "Show marker", () => { stop.showMarker = !stop.showMarker; actions.stopChanged(index, true); }, false, stop.showMarker),
      iconButton("↑", "Move up", () => actions.moveStop(index, -1), index === 0),
      iconButton("↓", "Move down", () => actions.moveStop(index, 1), index === count - 1),
      iconButton("×", "Remove", () => actions.removeStop(index)),
    ),
  );
}

function legDetails(leg: Leg, index: number, actions: ItineraryActions) {
  const look = () => actions.legChanged(index, false);
  const number = (key: "duration" | "hold" | "width" | "zoom", min: number, max: number, step = 1) => {
    const input = h("input", {
      type: "number", min, max, step, value: leg[key],
      on: { change: () => { leg[key] = Math.max(min, Math.min(max, Number(input.value) || min)); input.value = String(leg[key]); look(); } },
    });
    return input;
  };
  const select = <K extends "line" | "easing" | "camera">(key: K, options: [Leg[K], string][], after?: () => void) => {
    const element = h("select", { on: { change: () => { (leg as any)[key] = element.value; after?.(); look(); } } },
      ...options.map(([value, text]) => h("option", { value, selected: leg[key] === value }, text)));
    return element;
  };

  const placeInput = h("input", { type: "search", placeholder: "Place to look at", value: leg.fixed?.name ?? "", maxLength: 100 });
  const placeStatus = h("span", { class: "hint", role: "status" }, leg.fixed ? "" : "Empty: middle of the leg.");
  const placeForm = h("form", {
    class: "inline-form field-wide", hidden: leg.camera !== "fixed",
    on: {
      submit: async (event: Event) => {
        event.preventDefault();
        const query = placeInput.value.trim();
        if (!query) { leg.fixed = null; placeStatus.textContent = "Empty: middle of the leg."; look(); return; }
        placeStatus.textContent = "Searching…";
        try {
          leg.fixed = await actions.findPlace(query);
          placeInput.value = leg.fixed.name;
          placeStatus.textContent = "";
          look();
        } catch (error) {
          placeStatus.textContent = (error as Error).message;
        }
      },
    },
  }, placeInput, h("button", { type: "submit", class: "button button-small" }, "Set"), placeStatus);

  const gpxInput = h("input", { type: "file", accept: ".gpx,application/gpx+xml,application/xml,text/xml", class: "sr-only",
    on: { change: () => { const file = gpxInput.files?.[0]; if (file) actions.loadGpx(index, file); } } });
  const gpx = leg.mode === "gpx" && h("label", { class: "file-button field-wide" }, gpxInput,
    leg.track ? `GPX loaded (${leg.track.length} points) · replace` : "Load GPX track for this leg");

  const icon = h("input", { value: leg.icon, maxLength: 8, class: "emoji-input",
    on: { change: () => { leg.icon = icon.value.trim() || MODES[leg.mode].icon; icon.value = leg.icon; look(); } } });
  const color = h("input", { type: "color", value: leg.color, on: { input: () => { leg.color = color.value; look(); } } });

  return h("div", { class: "leg-details" },
    gpx,
    field("Marker", icon),
    field("Color", color),
    field("Line", select("line", [["solid", "Solid"], ["dashed", "Dashed"], ["dotted", "Dotted"]])),
    field("Width", number("width", 1, 12)),
    field("Camera", select("camera", [["follow", "Follow marker"], ["overview", "Show whole leg"], ["fixed", "Fixed place"]],
      () => { placeForm.hidden = leg.camera !== "fixed"; })),
    field("Zoom", number("zoom", 1, 16, 0.5)),
    placeForm,
    field("Pause at end (s)", number("hold", 0, 30)),
    field("Motion", select("easing", [["ease", "Smooth"], ["linear", "Steady"], ["ease-in", "Speed up"], ["ease-out", "Slow down"]])),
  );
}

/** Routing state of each leg, shown as the note under its mode picker. */
export interface LegStates {
  pending: Set<number>;
  failed: Set<number>;
}

function legNote(leg: Leg, index: number, states: LegStates): [text: string, kind: string] {
  if (states.pending.has(index)) return ["Waiting for the routing server…", "hint hint-busy"];
  if (states.failed.has(index)) return ["Routing failed, drawn as a straight line. Try again later or pick another mode.", "hint hint-warn"];
  if (leg.mode === "gpx" && !leg.track) return ["Load a GPX track below.", "hint"];
  return [MODES[leg.mode].hint, "hint"];
}

function legItem(leg: Leg, index: number, states: LegStates, actions: ItineraryActions) {
  const modes = h("div", { class: "modes", role: "radiogroup", "aria-label": `Travel mode for leg ${index + 1}` },
    ...MODE_ORDER.map((mode) => h("button", {
      type: "button", role: "radio", class: "mode", title: MODES[mode].label,
      "aria-checked": String(leg.mode === mode), "aria-label": MODES[mode].label,
      on: { click: () => actions.setMode(index, mode) },
    }, MODES[mode].icon)));
  const duration = h("input", {
    type: "number", min: 1, max: 60, value: leg.duration, class: "leg-duration", "aria-label": `Duration of leg ${index + 1} in seconds`,
    on: { change: () => { leg.duration = Math.max(1, Math.min(60, Number(duration.value) || 1)); duration.value = String(leg.duration); actions.legChanged(index, false); } },
  });
  const details = h("details", {
    class: "leg-more", open: openLegs.has(index),
    on: { toggle: () => (details.open ? openLegs.add(index) : openLegs.delete(index)) },
  }, h("summary", {}, "Style, camera & timing"), legDetails(leg, index, actions));
  const [note, noteClass] = legNote(leg, index, states);
  return h("li", { class: "leg", style: `--leg-color: ${leg.color}` },
    h("span", { class: `leg-line leg-line-${leg.line}`, "aria-hidden": "true" }),
    h("div", { class: "leg-body" },
      modes,
      h("div", { class: "leg-info" },
        h("p", { class: noteClass, "data-leg-note": index, role: "status" }, note),
        h("label", { class: "leg-time" }, duration, "s")),
      details,
    ),
  );
}

export function renderItinerary(list: HTMLElement, summary: HTMLElement, project: Project, states: LegStates, actions: ItineraryActions) {
  const { stops, legs } = project;
  let number = 0;
  const items: HTMLElement[] = [];
  stops.forEach((stop, i) => {
    if (stop.showMarker) number += 1;
    items.push(stopItem(stop, i, stops.length, number, actions));
    if (legs[i]) items.push(legItem(legs[i], i, states, actions));
  });
  for (const index of [...openLegs]) if (index >= legs.length) openLegs.delete(index);
  list.replaceChildren(...items);
  renderSummary(summary, project);
}

/** Updates only the leg notes, so typing in the list isn't interrupted while routes come in. */
export function updateLegNotes(list: HTMLElement, legs: Leg[], states: LegStates) {
  list.querySelectorAll<HTMLElement>("[data-leg-note]").forEach((element) => {
    const index = Number(element.dataset.legNote);
    if (!legs[index]) return;
    const [text, kind] = legNote(legs[index], index, states);
    element.textContent = text;
    element.className = kind;
  });
}

/** "3 stops · 0:24" above the list. */
export function renderSummary(summary: HTMLElement, { stops, legs }: Project) {
  const total = legs.reduce((sum, leg) => sum + leg.duration + leg.hold, 0);
  summary.textContent = stops.length
    ? `${stops.length} stop${stops.length === 1 ? "" : "s"} · ${formatTime(total)}`
    : "No stops yet";
}

export { formatTime };
