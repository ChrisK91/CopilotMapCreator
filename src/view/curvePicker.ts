import { EASING_IDS, ease } from "../model/easing";
import type { Easing } from "../model/types";
import { h } from "./dom";
import { showMenu, type MenuItem } from "./popover";

// The curve chip: a small button showing the shape of a motion curve and its name. It opens a
// menu of the six curves, each with its shape, a one-line description and a dot that runs along
// it while hovered or focused. Used wherever the app lets you choose how something speeds up
// and slows down (the video's camera motion, a leg's own camera motion, a leg's marker motion).

export const CURVE_INFO: Record<Easing, { label: string; detail: string }> = {
  ease: { label: "Smooth", detail: "Speeds up and settles, evenly." },
  gentle: { label: "Gentle", detail: "Soft start and stop. Calm, for long flights." },
  snappy: { label: "Snappy", detail: "Sets off at once, glides in to settle." },
  linear: { label: "Steady", detail: "One even speed, no easing." },
  "ease-in": { label: "Slow start", detail: "Builds up speed, arrives at full speed." },
  "ease-out": { label: "Slow end", detail: "Leaves at full speed, settles slowly." },
};

const NS = "http://www.w3.org/2000/svg";
const svg = (tag: string, attrs: Record<string, string>) => {
  const node = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  return node;
};

/** The curve drawn from the real function, so the picture is exact. */
export function curveThumb(curve: Easing, width = 24, height = 16, dot = false): SVGSVGElement {
  const pad = 2;
  const x = (t: number) => pad + t * (width - 2 * pad);
  const y = (v: number) => height - pad - v * (height - 2 * pad);
  const points = Array.from({ length: 33 }, (_, i) => `${i ? "L" : "M"}${x(i / 32).toFixed(2)} ${y(ease(curve, i / 32)).toFixed(2)}`).join("");
  const root = svg("svg", { viewBox: `0 0 ${width} ${height}`, width: String(width), height: String(height), class: "curve-thumb", "aria-hidden": "true", focusable: "false" }) as SVGSVGElement;
  root.append(svg("path", { d: points, fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round" }));
  if (dot) root.append(svg("circle", { class: "curve-dot", r: "2.4", cx: String(x(0)), cy: String(y(0)), fill: "var(--accent)" }));
  root.dataset.curve = curve;
  return root;
}

/** Runs the dot along the curve while the item is hovered or focused (not with reduced motion). */
function animateDot(item: HTMLElement, thumb: SVGSVGElement) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const dot = thumb.querySelector<SVGCircleElement>(".curve-dot");
  if (!dot) return;
  const curve = thumb.dataset.curve as Easing;
  const [width, height] = [thumb.viewBox.baseVal.width, thumb.viewBox.baseVal.height];
  const pad = 2;
  let frame = 0;
  const stop = () => { cancelAnimationFrame(frame); frame = 0; dot.setAttribute("cx", String(pad)); dot.setAttribute("cy", String(height - pad)); };
  const start = () => {
    if (frame) return;
    const begin = performance.now();
    const step = (now: number) => {
      const t = ((now - begin) % 1800) / 1500;
      const x = Math.min(1, t);
      dot.setAttribute("cx", String(pad + x * (width - 2 * pad)));
      dot.setAttribute("cy", String(height - pad - ease(curve, x) * (height - 2 * pad)));
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };
  item.addEventListener("pointerenter", start);
  item.addEventListener("focus", start);
  item.addEventListener("pointerleave", stop);
  item.addEventListener("blur", stop);
}

export interface CurveChipOptions {
  /** The curve now; null = inherited (only with `inherit`). */
  get: () => Easing | null;
  set: (curve: Easing | null) => void;
  /** A first menu item that gives the choice back, e.g. "Video (Smooth)" (its curve gives the picture). */
  inherit?: () => { label: string; curve: Easing; detail?: string };
  /** The control's accessible name: "Camera motion". */
  label: string;
  title?: string;
}

/** The chip. Call `sync()` when the value changed elsewhere (undo, loading a file). */
export function curveChip(options: CurveChipOptions) {
  const button = h("button", { type: "button", class: "button button-light button-small curve-chip", "aria-haspopup": "menu" });
  let drawn = "";
  const sync = () => {
    const current = options.get();
    const shown: Easing = current ?? options.inherit?.().curve ?? "ease";
    const name = current ? CURVE_INFO[current].label : options.inherit ? options.inherit().label : CURVE_INFO[shown].label;
    // Unchanged: left alone. A press on the chip takes the focus from a number field, whose change draws the card anew;
    // with new contents under the pointer the press would be no click.
    if (drawn === `${current}|${shown}|${name}`) return;
    drawn = `${current}|${shown}|${name}`;
    button.replaceChildren(curveThumb(shown), h("span", { class: "curve-name" }, name), h("span", { class: "curve-caret", "aria-hidden": "true" }, "▾"));
    button.setAttribute("aria-label", `${options.label}: ${name}${current ? `, ${CURVE_INFO[current].detail}` : ""}`);
    button.title = options.title ?? `${options.label}: ${name}`;
    button.classList.toggle("is-own", current !== null && !!options.inherit);
  };
  const items = (): MenuItem[] => {
    const current = options.get();
    const list: MenuItem[] = [];
    if (options.inherit) {
      const inherited = options.inherit();
      list.push({ label: inherited.label, detail: inherited.detail ?? "Follows the video's setting.", icon: curveThumb(inherited.curve, 40, 28, true), checked: current === null, action: () => { options.set(null); sync(); } });
    }
    for (const id of EASING_IDS) list.push({ label: CURVE_INFO[id].label, detail: CURVE_INFO[id].detail, icon: curveThumb(id, 40, 28, true), checked: current === id, action: () => { options.set(id); sync(); } });
    return list;
  };
  button.addEventListener("click", () => {
    showMenu(button, items(), options.label, { className: "curve-menu" });
    const menu = document.querySelector<HTMLElement>(".popover.curve-menu");
    menu?.querySelectorAll<HTMLElement>(".popover-item").forEach((item) => {
      const thumb = item.querySelector<SVGSVGElement>(".curve-thumb");
      if (thumb) animateDot(item, thumb);
      if (document.activeElement === item) item.dispatchEvent(new Event("focus"));
    });
  });
  sync();
  return Object.assign(button, { sync });
}

/**
 * The video's "Camera motion" in the Video tab: a chip in place of two hidden inputs bound to the
 * project (`video.camera.curve`, and `blendCurve` for the move on to the next leg), so undo,
 * loading and the form's change handling work as for any other field.
 */
export function mountCameraMotion(root: ParentNode) {
  const curve = root.querySelector<HTMLInputElement>('input[data-bind="video.camera.curve"]');
  const blend = root.querySelector<HTMLInputElement>('input[data-bind="video.camera.blendCurve"]');
  const mount = root.querySelector<HTMLElement>("#camera-motion");
  if (!curve || !blend || !mount) return;
  const chip = curveChip({
    label: "Camera motion",
    title: "How the camera speeds up and slows down: moves, detours, camera steps and moving on to the next leg",
    get: () => (curve.value || "ease") as Easing,
    set: (picked) => {
      for (const input of [curve, blend]) { input.value = picked ?? "ease"; input.dispatchEvent(new Event("change", { bubbles: true })); }
    },
  });
  // Files from before "Camera motion" can have another curve for moving on to the next leg: say so.
  const note = h("p", { class: "hint hint-note", role: "status", hidden: true });
  const syncAll = () => {
    chip.sync();
    const differs = (curve.value || "ease") !== (blend.value || "ease");
    note.hidden = !differs;
    if (differs) note.textContent = `Moving on to the next leg still uses ${CURVE_INFO[(blend.value || "ease") as Easing].label} (from an older file). Pick a curve to set both.`;
  };
  curve.addEventListener("bindsync", syncAll);
  blend.addEventListener("bindsync", syncAll);
  mount.replaceChildren(chip);
  mount.closest(".field")?.after(note);
}
