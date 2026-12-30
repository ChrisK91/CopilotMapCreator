import { zoomName } from "../model/cameraPresets";
import { icon, type IconName } from "./icons";
/** Finds an element that must exist in index.html. */
export function $<T extends HTMLElement = HTMLElement>(selector: string, root: ParentNode = document): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Missing element ${selector} in index.html`);
  return element;
}

/** Whether this element (or what it is in) takes typed text: pasting and dropping there is the field's own. */
export const takesText = (target: EventTarget | null) => Boolean((target as Element | null)?.closest?.(
  "input:not([type=checkbox], [type=radio], [type=range], [type=color], [type=file], [type=button], [type=submit]), textarea, [contenteditable]"));

type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown> & { class?: string; on?: Record<string, (event: any) => void> };

/**
 * Small helper to build elements: h("button", { class: "x", on: { click } }, "Text").
 * Props become properties when the element has them (value, checked, ...), otherwise attributes.
 */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "on") {
      for (const [event, handler] of Object.entries(value as Record<string, EventListener>)) element.addEventListener(event, handler);
    } else if (key === "class") {
      element.className = String(value);
    } else if (key in element && !key.includes("-")) {
      (element as any)[key] = value;
    } else {
      element.setAttribute(key, value === true ? "" : String(value));
    }
  }
  element.append(...children.filter((child): child is Node | string => Boolean(child)));
  return element;
}

/**
 * A number field with − and + buttons, easier to use on phones than typing.
 * `onChange` gets the clamped value after every step or edit.
 */
export function stepper(options: { value: number; min: number | (() => number); max: number | (() => number); step?: number; label: string; unit?: string; onChange(value: number): void; describe?: (value: number) => string;
  /** Zero means "nothing": stepping or typing onto it goes on to the next value on the other side (±step). */
  skipZero?: boolean;
  /** Shown instead of "0 s" when the value is zero (e.g. "auto"). */
  zeroLabel?: string;
  /** What is typed is rounded to this instead of to a step. */
  grid?: number }) {
  const { step = 1, grid = options.step ?? 1, label, unit, onChange, describe, skipZero, zeroLabel } = options;
  const minOf = () => (typeof options.min === "function" ? options.min() : options.min);
  const maxOf = () => (typeof options.max === "function" ? options.max() : options.max);
  const max = maxOf();
  // A word for the value next to it (e.g. a zoom's "City").
  const words = describe ? h("output", { class: "stepper-words", "aria-hidden": "true" }, describe(options.value)) : null;
  const decimals = step < 1 ? 1 : 0;
  const clamp = (value: number) => Math.max(minOf(), Math.min(maxOf(), Math.round(value / grid) * grid));
  const input = h("input", { type: "number", inputMode: "decimal", min: minOf(), max, step, value: options.value, "aria-label": label, class: "stepper-input" });
  /** The last value the stepper gave out: the side of zero that a skipped zero goes on to. */
  let previous = options.value;
  /** Shows a value that was set from outside (e.g. a stored value that followed another setting), and a new minimum. */
  const setValue = (value: number, min?: number) => {
    previous = value;
    if (min !== undefined) input.min = String(min);
    input.value = value.toFixed(decimals).replace(/\.0$/, "");
    if (zeroLabel) {
      // "auto" in place of "0 s".
      input.placeholder = zeroLabel;
      if (value === 0) input.value = "";
      field.classList.toggle("is-zero", value === 0);
    }
    if (words) words.value = describe!(value);
    fit();
  };
  const set = (value: number) => {
    let next = clamp(value);
    if (skipZero && next === 0) next = previous > 0 ? -step : step;
    input.min = String(minOf());
    input.max = String(maxOf());
    setValue(next);
    onChange(next);
  };
  input.addEventListener("change", () => set(skipZero ? (input.value === "" || !Number.isFinite(Number(input.value)) ? previous : Number(input.value)) : input.value === "" || !Number.isFinite(Number(input.value)) ? minOf() : Number(input.value)));
  // Limits can depend on other settings: the browser's own arrow keys need them as they are now.
  input.addEventListener("focus", () => { input.min = String(minOf()); input.max = String(maxOf()); });
  // − and + are drawn, not typed: font glyphs sit low in the box (Archivo's by about 1.4 px).
  const button = (glyph: IconName, delta: number, name: string) => h("button", {
    type: "button", class: "stepper-button", "aria-label": `${name} ${label}`,
    on: { click: () => set((Number(input.value) || 0) + delta) },
  }, icon(glyph, 20));
  // The unit sits inside the number's box ("80 s"), so value and unit read as one. The box is as
  // wide as the longest value (mono digits: 1ch each), so − and + never move; the number is only as
  // wide as what it shows and sits right against its unit, the pair centred in the box.
  const field = h("span", { class: "sfield", on: { click: (event: MouseEvent) => { if (event.target !== input) input.focus(); } } }, input, unit ? h("span", { class: "stepper-unit" }, unit) : null);
  let fit = () => {};
  if (unit) {
    const longest = Math.min(5, Math.max(String(minOf()).length, String(max).length, String(options.value).length) + (decimals ? 2 : 0));
    // With the zero word ("auto") shown, the unit is hidden and the word needs the room.
    field.style.width = `calc(${Math.max(longest + unit.length, zeroLabel?.length ?? 0)}ch + 20px)`;
    fit = () => { input.style.width = `${Math.max(1, Math.min(Math.max(longest, zeroLabel?.length ?? 0), input.value.length || (zeroLabel?.length ?? 1)))}ch`; };
    input.addEventListener("input", fit);
    fit();
  }
  // The box is sized after the zero word is set: sized before, it was 1ch wide and showed "a".
  if (zeroLabel && options.value === 0) { input.value = ""; input.placeholder = zeroLabel; field.classList.add("is-zero"); fit(); }
  const control = h("span", { class: "stepper" }, button("remove", -step, "Less"), field, button("add", step, "More"));
  return Object.assign(words ? h("span", { class: "stepper-with-words" }, control, words) : control, { setValue });
}

/** After a drag on the map the browser still sends a click, to whatever is around both ends: the map would take it as one on empty map and close the leg. */
export function dropNextClick() {
  const drop = (event: Event) => { event.stopPropagation(); event.preventDefault(); };
  window.addEventListener("click", drop, true);
  const up = () => {
    for (const type of ["pointerup", "pointercancel"]) window.removeEventListener(type, up, true);
    setTimeout(() => window.removeEventListener("click", drop, true));
  };
  for (const type of ["pointerup", "pointercancel"]) window.addEventListener(type, up, true);
}

let segmentedGroups = 0;
/**
 * A few short choices side by side (radio buttons drawn as one pill). `inherited`: the choice that takes the
 * video's value; while it is on, the control reads muted, and any other choice marks it as the leg's own (`is-own`).
 */
export function segmented<T extends string>(options: { value: T; label: string; choices: { value: T; text: string; title?: string }[]; inherited?: T; onChange(value: T): void }) {
  const name = `segmented-${(segmentedGroups += 1)}`;
  const radios = options.choices.map((choice) => h("input", { type: "radio", name, value: choice.value,
    on: { change: () => { mark(); options.onChange(choice.value); } } }));
  const root = h("div", { class: "segmented segmented-small segmented-fit", role: "radiogroup", "aria-label": options.label },
    ...options.choices.map((choice, i) => h("label", { title: choice.title }, radios[i], h("span", {}, choice.text))));
  const value = () => radios.find((radio) => radio.checked)?.value as T;
  const mark = () => {
    if (options.inherited === undefined) return;
    root.classList.toggle("is-inherited", value() === options.inherited);
    root.classList.toggle("is-own", value() !== options.inherited);
  };
  /** Shows a choice that was made elsewhere. */
  const setValue = (next: T) => { radios.forEach((radio) => { radio.checked = radio.value === next; }); mark(); };
  setValue(options.value);
  return Object.assign(root, { setValue, get: value });
}

/** Takes an item out of its list; nothing when it isn't there (`splice(-1, 1)` would take the last). */
export function drop<T>(list: T[], item: T) {
  const at = list.indexOf(item);
  if (at >= 0) list.splice(at, 1);
}

/** A phone or small tablet (touch, small screen): export defaults to 720p there. */
export const isPhone = () => navigator.maxTouchPoints > 0 && Math.min(window.screen.width, window.screen.height) < 820;

/** Where the preview covers the editor: phones, also on their side (styles.css has the same two). */
export const COVERING = "(max-width: 760px), (max-height: 500px)";
export const previewCovers = () => matchMedia(COVERING).matches;

/**
 * Items that are one tab stop together: ← → Home End go between them (`items`, in the order they are gone through),
 * and the one gone to is where Tab comes back to.
 */
export function roving(root: HTMLElement, items: () => HTMLElement[]) {
  root.addEventListener("keydown", (event) => {
    const step = { ArrowRight: 1, ArrowLeft: -1, Home: -Infinity, End: Infinity }[event.key];
    if (step === undefined || event.altKey || event.shiftKey || event.ctrlKey || event.metaKey) return;
    const all = items();
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    event.preventDefault();
    const next = all[Math.max(0, Math.min(all.length - 1, at + step))];
    tabStop(all, next);
    next.focus();
  });
}
export const tabStop = (items: HTMLElement[], stop: HTMLElement | undefined) => items.forEach((item) => { item.tabIndex = item === stop ? 0 : -1; });

let undoHandler: (() => void) | null = null;
/** Set once by the history controller, so status messages can offer "Undo". */
export const setUndoHandler = (handler: () => void) => { undoHandler = handler; };

/** Whether the message was said by what the person has just done (the change it made is still being worked through). */
let justSaid = false;

/** Shows a status message; with `undoable`, an Undo button follows it. */
export function setStatus(message: string, undoable = false, action?: { label: string; run(): void }) {
  const status = $("#status");
  status.replaceChildren(...(message ? [h("span", { class: "status-text" }, message)] : []));
  delete status.dataset.old;
  justSaid = true;
  // (Two steps: what the change itself says comes with a timeout of its own, set off in the same moment.)
  window.setTimeout(() => window.setTimeout(() => { justSaid = false; }));
  // The full text, in case the line is cut short on a small sheet.
  status.title = message;
  // The Route tab's first hint gives way to the first message.
  document.getElementById("start-hint")?.remove();
  if (action) status.append(" ", h("button", { type: "button", class: "link-button", on: { click: () => action.run() } }, action.label));
  if (undoable && undoHandler) {
    const run = undoHandler;
    status.append(" ", h("button", { type: "button", class: "link-button", on: { click: () => run() } }, "Undo"));
  }
}

/** Says what a change brought along once it is through, after what was just said about the change itself ("Removed Summit."). */
export function addStatus(message: string, undoable = false) {
  window.setTimeout(() => {
    const status = $("#status");
    const said = justSaid ? status.querySelector(".status-text")?.textContent ?? "" : "";
    setStatus([said, message].filter(Boolean).join(" "), undoable || (said !== "" && status.querySelector("button") !== null));
  });
}

/** A stop got its real name: what was just said about it, here and in the preview's card, uses that too. */
export function renameSaid(from: string, to: string) {
  // ("Point 1" isn't the beginning of "Point 12".)
  const name = new RegExp(`${from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\d)`, "g");
  const status = $("#status");
  status.title = status.title.replace(name, () => to);
  for (const root of [status, document.getElementById("phone-card")]) {
    if (!root) continue;
    const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) { const node = texts.currentNode as Text; if (name.test(node.data)) node.data = node.data.replace(name, () => to); name.lastIndex = 0; }
  }
}

/**
 * The small "working…" chip over the map. Each kind of background work (routing, search)
 * sets its own label; the chip shows while any label is set.
 */
const busyLabels = new Map<string, string>();
const waiting = new Set<string>();
/**
 * `<html data-pending>` counts the background work the page still has to do (routing, searches, a debounce
 * before it records an undo step): browser tests wait for 0 instead of sleeping.
 */
function showPending() {
  document.documentElement.dataset.pending = String(new Set([...busyLabels.keys(), ...waiting]).size);
}
/** Marks work that has been scheduled but has not started (a debounce); `markPending(kind, false)` when it has. */
export function markPending(kind: string, on: boolean) {
  if (on) waiting.add(kind);
  else waiting.delete(kind);
  showPending();
}
const busyCancels = new Map<string, () => void>();
/** `cancel`: gives the chip a Cancel button for work the person can stop (a list being looked up). */
export function setBusy(kind: string, label: string, cancel?: () => void) {
  if (label) busyLabels.set(kind, label);
  else busyLabels.delete(kind);
  if (label && cancel) busyCancels.set(kind, cancel);
  else busyCancels.delete(kind);
  showPending();
  const chip = $("#map-busy");
  chip.hidden = !busyLabels.size;
  $("#map-busy-text").textContent = [...busyLabels.values()].join(" · ");
  const button = $<HTMLButtonElement>("#map-busy-cancel");
  button.hidden = !busyCancels.size;
  button.onclick = () => { for (const stop of [...busyCancels.values()]) stop(); };
}

export function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  h("a", { href: url, download: filename }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

// --- Form binding ----------------------------------------------------------
// Inputs in index.html carry data-bind="video.headline" (a path into the project).
// `bindForms` keeps them and the project in sync in both directions.

const getPath = (target: any, path: string[]) => path.reduce((value, key) => value?.[key], target);

function setPath(target: any, path: string[], value: unknown) {
  const last = path[path.length - 1];
  getPath(target, path.slice(0, -1))[last] = value;
}

function readInput(input: HTMLInputElement | HTMLSelectElement): unknown {
  if (input instanceof HTMLInputElement && input.type === "checkbox") return input.checked;
  // A number box that may be left empty for "automatic".
  if (input.dataset.empty === "auto" && input.value === "") return null;
  // A slider whose far end means "no limit".
  if (input.dataset.end === "none" && input.value === (input as HTMLInputElement).max) return null;
  if (input.type === "range" || input.type === "number" || input.dataset.type === "number") {
    // Stored as it is shown (`refresh`).
    return input.dataset.decimals ? Number(Number(input.value).toFixed(Number(input.dataset.decimals))) : Number(input.value);
  }
  return input.value;
}

/**
 * A slider's value in words, in the `<output>` right after it (`data-readout`): sliders without
 * a number left people guessing what "a bit to the left" meant.
 */
function showReadout(input: HTMLInputElement | HTMLSelectElement) {
  const kind = input.dataset.readout;
  // Next to the input, or (a stepper) after the stepper.
  const output = input.nextElementSibling instanceof HTMLOutputElement ? input.nextElementSibling : input.closest(".stepper")?.nextElementSibling;
  if (!kind || !(output instanceof HTMLOutputElement)) return;
  const value = Number(input.value);
  if (kind === "zoom") { output.value = input.value === "" && input.dataset.empty === "auto" ? "Fits each leg" : zoomName(value); return; }
  const share = Math.round(Math.abs(value) * 100);
  output.value = kind === "times" ? `${value.toFixed(1)}×`
    : kind === "percent" ? `${share} %`
    : !share ? "middle"
    : kind === "side" ? `${share} % ${value < 0 ? "left" : "right"}`
    : `${share} % ${value < 0 ? "up" : "down"}`;
}

export function bindForms(root: ParentNode, getTarget: () => object, onChange: (path: string) => void) {
  const inputs = () => Array.from(root.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-bind]"));
  const update = (event: Event) => {
    const input = event.target as HTMLInputElement | HTMLSelectElement;
    if (!input.dataset.bind) return;
    if (input instanceof HTMLInputElement && input.type === "radio" && !input.checked) return;
    setPath(getTarget(), input.dataset.bind.split("."), readInput(input));
    showReadout(input);
    onChange(input.dataset.bind);
  };
  root.addEventListener("input", update);
  root.addEventListener("change", update);
  /** Writes the project values into the inputs, e.g. after loading a file. */
  return function refresh() {
    for (const input of inputs()) {
      const value = getPath(getTarget(), input.dataset.bind!.split("."));
      if (input instanceof HTMLInputElement && input.type === "checkbox") input.checked = Boolean(value);
      else if (input instanceof HTMLInputElement && input.type === "radio") input.checked = String(value) === input.value;
      else if (value === null && input.dataset.end === "none") input.value = (input as HTMLInputElement).max;
      // A number worked out by the app (a fitted video length) is stored more exactly than it is shown.
      else input.value = typeof value === "number" && input.dataset.decimals ? String(Number(value.toFixed(Number(input.dataset.decimals)))) : String(value ?? "");
      showReadout(input);
      // Custom controls (the curve chip) show the new value.
      input.dispatchEvent(new Event("bindsync"));
    }
  };
}

/** Puts the icon named by `data-icon` in front of each element's words (buttons written in index.html). */
export function fillIcons(root: ParentNode = document) {
  root.querySelectorAll<HTMLElement>("[data-icon]").forEach((element) => {
    if (element.querySelector(":scope > svg.icon")) return;
    element.prepend(icon(element.dataset.icon as IconName, Number(element.dataset.iconSize) || 18));
  });
}

/** A trash-can button that deletes something; `label` says what ("Remove camera detour 1"). */
export function removeButton(label: string, onClick: () => void, extra = "") {
  return h("button", { type: "button", class: `icon-button remove-button${extra ? ` ${extra}` : ""}`, "aria-label": label, title: label, on: { click: onClick } }, icon("delete", 18));
}
