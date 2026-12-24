import { describe, expect, it } from "vitest";
import { zoomAlong, lookAt } from "../../../src/model/camera";
import { flow, pace, track, unwrapTurns } from "../../../src/model/cameraTracks";
import { ease } from "../../../src/model/easing";
import { defaultLeg } from "../../../src/model/modes";
import type { CameraKey } from "../../../src/model/types";

const key = (at: number, zoom: number | null, extra: Partial<CameraKey> = {}): CameraKey => ({ at, zoom, angle: null, look: null, ...extra });
const leg = (keys: CameraKey[], easing: "linear" | "ease" = "linear") => ({ ...defaultLeg("walk"), easing, keys });
const timed = (raw: number, seconds = 10) => ({ curve: "linear", flowing: false, raw, seconds });

describe("camera move tracks", () => {
  it("without lengths a move takes the stretch since the one before, as always", () => {
    const l = leg([key(0.4, 10), key(0.8, 6)], "ease");
    expect(zoomAlong(l, 0.2, 6)).toBeCloseTo(6 + 4 * ease("ease", 0.5), 12);
    expect(zoomAlong(l, 0.6, 6)).toBeCloseTo(10 - 4 * ease("ease", 0.5), 12);
    expect(zoomAlong(l, 0.95, 6)).toBe(6);
  });

  it("a move with a length takes that many seconds, ending at its point by default", () => {
    const l = leg([key(0.5, 10, { seconds: 2 })]);
    expect(zoomAlong(l, 0, 6, timed(0.29))).toBe(6);
    expect(zoomAlong(l, 0, 6, timed(0.4))).toBeCloseTo(8, 6);
    expect(zoomAlong(l, 0, 6, timed(0.5))).toBe(10);
    expect(zoomAlong(l, 0, 6, timed(0.9))).toBe(10);
  });

  it("anchors: centred around the point, or starting at it", () => {
    const centred = leg([key(0.5, 10, { seconds: 2, anchor: "centre" })]);
    expect(zoomAlong(centred, 0, 6, timed(0.4))).toBeCloseTo(6, 6);
    expect(zoomAlong(centred, 0, 6, timed(0.5))).toBeCloseTo(8, 6);
    expect(zoomAlong(centred, 0, 6, timed(0.6))).toBe(10);
    const start = leg([key(0.5, 10, { seconds: 2, anchor: "start" })]);
    expect(zoomAlong(start, 0, 6, timed(0.5))).toBeCloseTo(6, 6);
    expect(zoomAlong(start, 0, 6, timed(0.6))).toBeCloseTo(8, 6);
    expect(zoomAlong(start, 0, 6, timed(0.7))).toBe(10);
  });

  it("a move's point is its share of the eased motion, so the length doesn't depend on the marker's curve", () => {
    const l = { ...leg([key(0.5, 10, { seconds: 1 })], "ease") };
    // Smooth reaches half the way at half the time: the point is still at 5 s of 10.
    expect(zoomAlong(l, 0, 6, timed(0.5))).toBe(10);
    expect(zoomAlong(l, 0, 6, timed(0.44))).toBeLessThan(10);
  });

  it("lengths that overlap don't run into the move before", () => {
    const l = leg([key(0.4, 10, { seconds: 4 }), key(0.5, 6, { seconds: 4 })]);
    const points = track(l, { curve: "linear", flowing: false, raw: 0.45, seconds: 10 }, 6, l.keys.map((k) => ({ key: k, value: k.zoom! })));
    expect(points[2].from).toBeGreaterThanOrEqual(points[1].to);
    expect(points[2].to).toBeGreaterThanOrEqual(points[2].from);
  });

  it("a move that runs on past the next one's point makes room for it, flowing or not", () => {
    const next: CameraKey[] = [key(0.6, 6), key(0.6, 6, { seconds: 2, anchor: "end" }), key(0.6, 6, { seconds: 2, anchor: "centre" }), key(0.6, 6, { seconds: 2, anchor: "start" })];
    for (const after of next) for (const flowing of [false, true]) {
      const l = leg([key(0.5, 10, { seconds: 4, anchor: "start" }), after]);
      const zooms = Array.from({ length: 601 }, (_, i) => zoomAlong(l, i / 600, 6, { ...timed(i / 600), curve: "ease", flowing }));
      const said = `${after.anchor ?? "no length"}${flowing ? ", flowing" : ""}`;
      // Both play: in to 10, and back out to 6, without a cut.
      expect(Math.max(...zooms), said).toBeGreaterThan(9.8);
      expect(zooms[600], said).toBe(6);
      expect(Math.max(...zooms.slice(1).map((zoom, i) => Math.abs(zoom - zooms[i]))), said).toBeLessThan(0.25);
    }
  });

  it("a move that ends before the next one's point keeps its whole length", () => {
    const l = leg([key(0.4, 10, { seconds: 2.7, anchor: "start" }), key(0.7, 6)]);
    const points = track(l, { curve: "linear", flowing: false, raw: 0, seconds: 10 }, 6, l.keys.map((k) => ({ key: k, value: k.zoom! })));
    expect(points[1].to).toBeCloseTo(0.67, 9);
  });

  it("looking at a place uses the same lengths", () => {
    const l = leg([key(0.5, null, { seconds: 2, look: { name: "x", lat: 1, lng: 2 } })]);
    const half = lookAt(l, 0, timed(0.4))!;
    expect(half.b).toEqual([1, 2]);
    expect(half.s).toBeCloseTo(0.5, 6);
    expect(lookAt(l, 0, timed(0.2))).toBeNull();
  });

  it("flowing glides through the moves without stopping, and never overshoots", () => {
    const l = leg([key(0.3, 8), key(0.6, 10), key(0.9, 12)]);
    const flowing = (t: number) => zoomAlong(l, t, 6, { curve: "linear", flowing: true });
    const settling = (t: number) => zoomAlong(l, t, 6, "ease");
    expect(flowing(0.3)).toBeCloseTo(8, 6);
    expect(flowing(0.6)).toBeCloseTo(10, 9);
    // Through the middle move it still moves; eased move by move it stands still there.
    expect(flowing(0.61) - flowing(0.59)).toBeGreaterThan(0.03);
    expect(flowing(0.61) - flowing(0.59)).toBeGreaterThan(2 * (settling(0.61) - settling(0.59)));
    let last = -Infinity;
    for (let t = 0; t <= 1; t += 0.01) { const v = flowing(t); expect(v).toBeGreaterThanOrEqual(last - 1e-12); expect(v).toBeLessThanOrEqual(12 + 1e-9); last = v; }
  });

  it("flowing keeps the length of a move that has one: it rests until the move begins", () => {
    const l = leg([key(0.3, 8), key(1, 12, { seconds: 3, anchor: "end" })]);
    const flowing = (raw: number) => zoomAlong(l, raw, 6, { ...timed(raw), flowing: true });
    expect([0.3, 0.5, 0.7].map(flowing)).toEqual([8, 8, 8]);
    expect(flowing(0.85)).toBeCloseTo(10, 6);
    expect(flowing(1)).toBe(12);
  });

  it("flowing turns the short way round and settles at the ends", () => {
    const points = unwrapTurns([
      { at: 0, value: { pitch: 0, bearing: 170 }, from: 0, to: 0, settles: false },
      { at: 0.5, value: { pitch: 0, bearing: -170 }, from: 0, to: 0.5, settles: false },
    ]);
    expect(points[1].value).toBe(190);
    expect(flow(points, 0.25)).toBeGreaterThan(170);
    expect(flow(points, 0.25)).toBeLessThan(190);
    expect(flow(points, 0.001) - 170).toBeLessThan(0.01);
  });

  it("pace resolves the leg's own flowing and curve, else the video's", () => {
    expect(pace({ curve: null, flowing: null }, { curve: "gentle", flowing: true })).toMatchObject({ curve: "gentle", flowing: true });
    expect(pace({ curve: "snappy", flowing: false }, { curve: "gentle", flowing: true })).toMatchObject({ curve: "snappy", flowing: false });
    expect(pace({ curve: null, flowing: null }, undefined)).toMatchObject({ curve: "ease", flowing: false });
  });

  it("no jumps frame by frame, with lengths, anchors, curves and flowing", () => {
    const l = leg([key(0.2, 9, { seconds: 1, anchor: "start" }), key(0.5, 5), key(0.55, 11, { seconds: 3, anchor: "centre" }), key(0.9, 7)], "ease");
    for (const how of [{ curve: "ease", flowing: false }, { curve: "snappy", flowing: false }, { curve: "ease", flowing: true }]) {
      let last = zoomAlong(l, 0, 6, { ...how, raw: 0, seconds: 20 });
      for (let frame = 1; frame <= 20 * 60; frame += 1) {
        const raw = frame / (20 * 60);
        const now = zoomAlong(l, 0, 6, { ...how, raw, seconds: 20 });
        // A real jump is a level or more; the steepest glide here (6 levels in a second, peak 1.5x) is a few tenths a frame at most.
        expect(Math.abs(now - last), `${how.curve}${how.flowing ? " flowing" : ""} at ${raw}`).toBeLessThan(0.5);
        last = now;
      }
    }
  });
});
