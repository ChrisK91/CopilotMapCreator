import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drawOverlay, type OverlayInfo, type ScreenMarker } from "../../../src/view/overlay";
import { iconGeometry, iconSize } from "../../../src/view/images";
import { SHAPES, styleKey } from "../../../src/view/markerShape";
import { MARKER_FINE } from "../../../src/model/project";
import type { MarkerShape } from "../../../src/model/types";

// A marker that changes its shape between two legs: each look keeps its own size while they cross over.

interface Drawn { icon: string; left: number; top: number; size: number; alpha: number }
/** A canvas that notes the icons drawn on it, also through a canvas in between. */
function board() {
  const drawn: Drawn[] = [];
  const stack: unknown[] = [];
  const context = {
    globalAlpha: 1, globalCompositeOperation: "source-over", drawn,
    save: () => stack.push(context.globalAlpha), restore: () => { context.globalAlpha = stack.pop() as number; },
    beginPath() {}, fill() {}, stroke() {}, arc() {}, ellipse: (_x: number, y: number, rx: number) => { shadows.push([y, rx]); }, fillRect() {}, fillText() {}, strokeText() {}, roundRect() {}, measureText: () => ({ width: 0 }),
    drawImage: (image: any, x: number, y: number, w?: number) => {
      if (image.name) drawn.push({ icon: image.name, left: x, top: y, size: w!, alpha: context.globalAlpha });
      else for (const part of image.context.drawn) drawn.push({ ...part, left: part.left + x, top: part.top + y, alpha: part.alpha * context.globalAlpha });
    },
  };
  return context;
}
let shadows: [number, number][] = [];
beforeEach(() => {
  vi.stubGlobal("document", { createElement: () => {
    const canvas = { context: board(), height: 0, getContext: () => canvas.context, set width(_: number) { canvas.context.drawn.length = 0; } };
    return canvas;
  } });
});
afterEach(() => vi.unstubAllGlobals());

const nameOf = (shape: MarkerShape) => `traveler|A|#ff0000||${styleKey({ shape, ring: "edge", crop: { zoom: 1, x: 0, y: 0 }, fine: MARKER_FINE, heading: 60 })}`;
const lookOf = (shape: MarkerShape) => ({ icon: { name: shape } as unknown as HTMLCanvasElement, size: iconSize(nameOf(shape)), ...iconGeometry(nameOf(shape)) });
const draw = (marker: Partial<ScreenMarker>) => {
  const context = board();
  shadows = [];
  drawOverlay(context as unknown as CanvasRenderingContext2D, 960, 540, 2, { headline: "", subtitle: "", attribution: "" } as OverlayInfo, [{ x: 100.3, y: 80.7, opacity: 1, badge: "", shadow: { tilt: 45, opacity: 0.3 }, ...marker } as ScreenMarker]);
  return { icons: Object.fromEntries(context.drawn.map((icon) => [icon.icon, icon])), shadow: shadows[0] };
};

describe("a marker that changes its shape", () => {
  it("keeps each shape's own size and place while one dissolves into the other, for every pair", () => {
    for (const before of SHAPES) for (const after of SHAPES) {
      if (before === after) continue;
      const [alone, next] = [draw(lookOf(before)), draw(lookOf(after))];
      for (const fade of [0, 0.03, 0.5, 0.97]) {
        const { icons, shadow } = draw({ ...lookOf(after), from: lookOf(before), fade });
        for (const [shape, still, share] of [[before, alone, 1 - fade], [after, next, fade]] as const) {
          const [icon, own] = [icons[shape], still.icons[shape]];
          expect(icon.size, `${before} → ${after}: ${shape}`).toBe(own.size);
          expect(icon.left).toBeCloseTo(own.left);
          expect(icon.top).toBeCloseTo(own.top);
          expect(icon.alpha).toBeCloseTo(share);
        }
        // The shadow goes from one's place to the other's, too.
        for (const k of [0, 1]) expect(shadow[k]).toBeCloseTo(alone.shadow[k] + (next.shadow[k] - alone.shadow[k]) * fade);
      }
    }
  });
});
