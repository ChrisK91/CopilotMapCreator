import { ease } from "../model/easing";
import { h } from "./dom";

const NS = "http://www.w3.org/2000/svg";
const node = (tag: string, attrs: Record<string, string>) => {
  const element = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
  return element;
};

export interface MoveStripData {
  /** The move's span and point, and every move's point: shares of the run's travel time. */
  span: { from: number; to: number; at: number; points: number[] };
  curve: string;
  /** Words under the strip: "2 s, ends here". */
  words: string;
}

/** A strip of the run's time with its moves and the one being edited shaded along its curve. */
export function moveStrip(data: () => MoveStripData) {
  const svg = node("svg", { viewBox: "0 0 100 24", class: "move-strip-svg", role: "img", preserveAspectRatio: "none" });
  const words = h("p", { class: "range-text move-strip-words" });
  const root = h("div", { class: "move-strip" }, svg as unknown as HTMLElement, words);
  const draw = () => {
    const { span, curve, words: text } = data();
    const base = 19;
    const height = 14;
    const x = (share: number) => 2 + Math.max(0, Math.min(1, share)) * 96;
    const steps = 24;
    const area = Array.from({ length: steps + 1 }, (_, i) => {
      const t = i / steps;
      return `${i ? "L" : "M"}${(x(span.from) + (x(span.to) - x(span.from)) * t).toFixed(2)} ${(base - height * ease(curve, t)).toFixed(2)}`;
    }).join("");
    svg.replaceChildren(
      node("line", { x1: "2", y1: String(base), x2: "98", y2: String(base), stroke: "currentColor", "stroke-opacity": "0.5", "stroke-width": "1", "vector-effect": "non-scaling-stroke" }),
      node("path", { d: `${area}L${x(span.to).toFixed(2)} ${base}L${x(span.from).toFixed(2)} ${base}Z`, fill: "var(--accent)", "fill-opacity": "0.35", stroke: "var(--accent)", "stroke-width": "1.5", "vector-effect": "non-scaling-stroke" }),
      ...span.points.map((point) => node("rect", { x: String(x(point) - 0.8), y: String(base - 3), width: "1.6", height: "6", fill: Math.abs(point - span.at) < 1e-9 ? "var(--accent)" : "currentColor" })));
    svg.setAttribute("aria-label", text);
    words.textContent = text;
  };
  draw();
  return Object.assign(root, { draw });
}
