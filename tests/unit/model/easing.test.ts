import { describe, expect, it } from "vitest";
import { EASING_IDS, cameraCurve, ease, readCurve, softEase, unease } from "../../../src/model/easing";
import { zoomAlong } from "../../../src/model/camera";
import { defaultLeg } from "../../../src/model/modes";
import { FORMAT, readProject } from "../../../src/model/project";
import { easedProgress, uneasedProgress } from "../../../src/model/geo";

// The curves the app had before they moved into one module, copied here as the reference.
const OLD: Record<string, (x: number) => number> = {
  ease: (x) => x * x * (3 - 2 * x),
  linear: (x) => x,
  "ease-in": (x) => x * x,
  "ease-out": (x) => 1 - (1 - x) * (1 - x),
};
const GRID = Array.from({ length: 101 }, (_, i) => i / 100);

describe("easing curves", () => {
  it("the four old curves are bit-identical to before", () => {
    for (const [id, old] of Object.entries(OLD)) for (const x of GRID) expect(ease(id, x)).toBe(old(x));
  });

  it("every curve starts at 0, ends at 1 and only rises", () => {
    for (const id of EASING_IDS) {
      expect(ease(id, 0)).toBe(0);
      expect(ease(id, 1)).toBeCloseTo(1, 12);
      for (let i = 1; i < GRID.length; i += 1) expect(ease(id, GRID[i])).toBeGreaterThanOrEqual(ease(id, GRID[i - 1]));
    }
  });

  it("a circle's soft ends: the calm curves stay, the steep ones pick up speed over 0.3 s", () => {
    for (const id of EASING_IDS) {
      const soft = GRID.map((x) => softEase(id, x, 3));
      if (["linear", "ease-in", "ease-out"].includes(id)) {
        expect([soft[0], soft[100]]).toEqual([0, 1]);
        for (const from of [0, 99]) expect(soft[from + 1] - soft[from]).toBeLessThan(0.004);
        for (let i = 1; i < 101; i += 1) expect(soft[i]).toBeGreaterThan(soft[i - 1]);
      } else expect(soft).toEqual(GRID.map((x) => ease(id, x)));
    }
  });

  it("clamps progress and falls back to Smooth for an unknown name", () => {
    expect(ease("linear", -1)).toBe(0);
    expect(ease("linear", 2)).toBe(1);
    expect(ease("nonsense", 0.3)).toBe(ease("ease", 0.3));
  });

  it("unease inverts ease", () => {
    for (const id of EASING_IDS) for (const x of [0.1, 0.35, 0.5, 0.8]) expect(unease(id, ease(id, x))).toBeCloseTo(x, 6);
  });

  it("geo's easedProgress and uneasedProgress use the same curves", () => {
    for (const id of EASING_IDS) for (const x of GRID) expect(easedProgress(x, id)).toBe(ease(id, x));
    expect(uneasedProgress(0.5, "snappy")).toBe(unease("snappy", 0.5));
  });

  it("Gentle is softer than Smooth at the start, Snappy is more abrupt in the middle", () => {
    expect(ease("gentle", 0.1)).toBeLessThan(ease("ease", 0.1) + 0.02);
    expect(ease("snappy", 0.5)).toBe(0.5);
    expect(ease("snappy", 0.3)).toBeLessThan(ease("ease", 0.3));
  });

  it("readCurve keeps known names and falls back otherwise", () => {
    expect(readCurve("gentle", "ease")).toBe("gentle");
    expect(readCurve("zigzag", "linear")).toBe("linear");
    expect(readCurve(undefined, "ease-in")).toBe("ease-in");
  });
});

describe("camera motion curve", () => {
  it("a leg's own curve wins over the video's, which wins over Smooth", () => {
    expect(cameraCurve({ curve: "gentle" }, { curve: "snappy" })).toBe("gentle");
    expect(cameraCurve({ curve: null }, { curve: "snappy" })).toBe("snappy");
    expect(cameraCurve(undefined, undefined)).toBe("ease");
  });

  it("shapes a camera move's zoom: Steady is halfway at half, Smooth the same by symmetry, Slow start lags", () => {
    const leg = { ...defaultLeg("walk"), keys: [{ at: 0.5, zoom: 10, angle: null, look: null }] };
    expect(zoomAlong(leg, 0.25, 6, "linear")).toBeCloseTo(8, 9);
    expect(zoomAlong(leg, 0.25, 6)).toBeCloseTo(6 + 4 * ease("ease", 0.5), 9);
    expect(zoomAlong(leg, 0.25, 6, "ease-in")).toBeLessThan(zoomAlong(leg, 0.25, 6, "linear"));
    expect(zoomAlong(leg, 0.25, 6, "snappy")).toBeCloseTo(6 + 4 * ease("snappy", 0.5), 9);
  });

  it("files read the curves and old files get Smooth and no leg curve", () => {
    const stop = (id: string, lng: number) => ({ id, name: id, lat: 48, lng, showMarker: true });
    const file = (leg: object, camera: object = {}) => ({ format: FORMAT, version: 3, stops: [stop("a", 10), stop("b", 11)], teams: [{ id: "t", name: "T", stopIds: ["a", "b"], legs: [leg] }], video: { camera } });
    const old = readProject(file({ mode: "rail", duration: 4 }));
    expect(old.video.camera.curve).toBe("ease");
    expect(old.teams[0].legs[0].curve).toBeNull();
    const own = readProject(file({ mode: "rail", duration: 4, curve: "gentle" }, { curve: "snappy", blendCurve: "linear" }));
    expect(own.teams[0].legs[0].curve).toBe("gentle");
    expect(own.video.camera).toMatchObject({ curve: "snappy", blendCurve: "linear" });
    const bad = readProject(file({ mode: "rail", duration: 4, curve: "wobble" }, { curve: 5 }));
    expect(bad.teams[0].legs[0].curve).toBe("ease");
    expect(bad.video.camera.curve).toBe("ease");
  });
});
