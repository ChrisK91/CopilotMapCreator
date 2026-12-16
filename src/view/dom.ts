import { zoomName } from "../model/cameraPresets";
/** Finds an element that must exist in index.html. */
export function $<T extends HTMLElement = HTMLElement>(selector: string, root: ParentNode = document): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Missing element ${selector} in index.html`);
  return element;
}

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
export function stepper(options: { value: number; min: number; max: number; step?: number; label: string; unit?: string; onChange(value: number): void; describe?: (value: number) => string }) {
  const { min, max, step = 1, label, unit, onChange, describe } = options;
  // A word for the value next to it (e.g. a zoom's "City").
  const words = describe ? h("output", { class: "stepper-words", "aria-hidden": "true" }, describe(options.value)) : null;
  const decimals = step < 1 ? 1 : 0;
  const clamp = (value: number) => Math.max(min, Math.min(max, Math.round(value / step) * step));
  const input = h("input", { type: "number", inputMode: "decimal", min, max, step, value: options.value, "aria-label": label, class: "stepper-input" });
  const set = (value: number) => {
    const next = clamp(value);
    input.value = next.toFixed(decimals).replace(/\.0$/, "");
    if (words) words.value = describe!(next);
    onChange(next);
  };
  input.addEventListener("change", () => set(Number(input.value) || min));
  const button = (text: string, delta: number, name: string) => h("button", {
    type: "button", class: "stepper-button", "aria-label": `${name} ${label}`,
    on: { click: () => set((Number(input.value) || 0) + delta) },
  }, text);
  const control = h("span", { class: "stepper" }, button("−", -step, "Less"), input, unit ? h("span", { class: "stepper-unit" }, unit) : null, button("+", step, "More"));
  return words ? h("span", { class: "stepper-with-words" }, control, words) : control;
}

/** A phone or small tablet (touch, small screen): export defaults to 720p there. */
export const isPhone = () => navigator.maxTouchPoints > 0 && Math.min(window.screen.width, window.screen.height) < 820;

let undoHandler: (() => void) | null = null;
/** Set once by the history controller, so status messages can offer "Undo". */
export const setUndoHandler = (handler: () => void) => { undoHandler = handler; };

/** Shows a status message; with `undoable`, an Undo button follows it. */
export function setStatus(message: string, undoable = false) {
  const status = $("#status");
  status.replaceChildren(message);
  if (undoable && undoHandler) {
    const run = undoHandler;
    status.append(" ", h("button", { type: "button", class: "link-button", on: { click: () => run() } }, "Undo"));
  }
}

/**
 * The small "working…" chip over the map. Each kind of background work (routing, search)
 * sets its own label; the chip shows while any label is set.
 */
const busyLabels = new Map<string, string>();
export function setBusy(kind: string, label: string) {
  if (label) busyLabels.set(kind, label);
  else busyLabels.delete(kind);
  const chip = $("#map-busy");
  chip.hidden = !busyLabels.size;
  $("#map-busy-text").textContent = [...busyLabels.values()].join(" · ");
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
  if (input.type === "range" || input.type === "number" || input.dataset.type === "number") return Number(input.value);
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
  if (kind === "zoom") { output.value = zoomName(value); return; }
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
      else input.value = String(value ?? "");
      showReadout(input);
    }
  };
}
