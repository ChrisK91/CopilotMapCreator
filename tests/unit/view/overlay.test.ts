import { describe, expect, it } from "vitest";
import { drawOverlay, type OverlayInfo } from "../../../src/view/overlay";

/** A canvas context that only notes the boxes and texts (letters 0.55 em wide). */
function recorder() {
  const boxes: { x: number; y: number; w: number; h: number; fill: string; alpha: number }[] = [];
  const texts: { text: string; y: number; squeezed: boolean }[] = [];
  const saved: object[] = [];
  let pending: [number, number, number, number] = [0, 0, 0, 0];
  const state = { font: "", fillStyle: "", globalAlpha: 1, textAlign: "left", textBaseline: "top" };
  const width = (text: string) => text.length * 0.55 * Number(/([\d.]+)px/.exec(state.font)?.[1] ?? 0);
  const context = Object.assign(state, {
    save: () => { saved.push({ font: state.font, fillStyle: state.fillStyle, globalAlpha: state.globalAlpha }); },
    restore: () => { Object.assign(state, saved.pop()); },
    beginPath() {}, arc() {},
    roundRect: (x: number, y: number, w: number, h: number) => { pending = [x, y, w, h]; },
    fill: () => { const [x, y, w, h] = pending; boxes.push({ x, y, w, h, fill: state.fillStyle, alpha: state.globalAlpha }); },
    fillRect() {},
    measureText: (text: string) => ({ width: width(text) }),
    fillText: (text: string, _x: number, y: number, max = Infinity) => { texts.push({ text, y, squeezed: width(text) > max }); },
  });
  return { context: context as unknown as CanvasRenderingContext2D, boxes, texts };
}

const info = (over: Partial<OverlayInfo>): OverlayInfo => ({
  headline: "", subtitle: "", progress: null, caption: null, legend: null, clock: "20:06", toast: null, stats: null, leaderboard: null, event: null, photo: null, attribution: "", ...over,
} as OverlayInfo);
const CARD = "rgba(17, 17, 17, 0.86)", NOTE = "rgba(228, 87, 46, 0.95)";
const title = { kicker: "Section 2 of 2", name: "Over the mountains to Lake Lucerne, slow", route: "Bern → Lucerne", opacity: 1 };
const touch = (a: { x: number; y: number; w: number; h: number }, b: typeof a) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe("a section's title card", () => {
  for (const [format, w, h] of [["1:1", 540, 540], ["9:16", 540, 960], ["16:9", 960, 540]] as const) {
    it(`has a long name in two lines and the meet-up note clear of it (${format})`, () => {
      const { context, boxes, texts } = recorder();
      drawOverlay(context, w, h, 1, info({ title, toast: { icon: "🤝", text: "The Blue team meets the Yellow team · Lucerne", opacity: 1 } }));
      const card = boxes.find((box) => box.fill === CARD)!, note = boxes.find((box) => box.fill === NOTE)!;
      expect(touch(card, note)).toBe(false);
      expect(note.alpha).toBe(1);
      expect(note.x).toBeGreaterThanOrEqual(0);
      expect(note.x + note.w).toBeLessThanOrEqual(w);
      const name = texts.filter(({ text }) => title.name.includes(text));
      expect(name.map(({ text }) => text).join(" ")).toBe(title.name);
      expect(name).toHaveLength(2);
      expect(texts.some(({ squeezed }) => squeezed)).toBe(false);
      expect(texts.find(({ text }) => text === title.route)!.y).toBeLessThan(card.y + card.h);
    });
  }

  it("slides the note as it fades in; without a card the note keeps its place under the clock", () => {
    const at = (opacity: number) => {
      const { context, boxes } = recorder();
      drawOverlay(context, 540, 540, 1, info({ title: { ...title, opacity }, toast: { icon: "🤝", text: "Blue meets Yellow · Lucerne", opacity: 1 } }));
      return boxes.find((box) => box.fill === NOTE)!.y;
    };
    expect(at(0)).toBe(66);
    expect(at(0.05) - at(0)).toBeLessThan(10);
    expect(at(0.5)).toBeGreaterThan(at(0.05));
    expect(at(1)).toBeGreaterThan(at(0.5));
  });
});
