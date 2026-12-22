import { describe, expect, it } from "vitest";
import { autoZoom, type Camera, type FrameSize, mix, speedLimit, steadyLevel, turnBetween, wholeZoom } from "../../../src/model/camera";
import { Route } from "../../../src/model/Route";

const frame: FrameSize = { width: 1280, height: 720, insetTop: 0, pitch: 0, bearing: 0 };
const cam = (lat: number, lng: number, zoom: number, bearing = 0, pitch = 0): Camera => ({ center: [lat, lng], zoom, pitch, bearing });

describe("turnBetween", () => {
  it("takes the short way round, from -180 to 180", () => {
    expect(turnBetween(350, 10)).toBe(20);
    expect(turnBetween(10, 350)).toBe(-20);
    expect(turnBetween(0, 90)).toBe(90);
    expect(turnBetween(90, 0)).toBe(-90);
    expect(turnBetween(-170, 170)).toBe(-20);
    expect(turnBetween(45, 45)).toBe(0);
  });
});

describe("mix (the blend between two cameras)", () => {
  const a = cam(47, 11, 10);
  const b = cam(47.4, 11.3, 9, 30, 40);

  it("returns the cameras themselves at the ends", () => {
    expect(mix(a, b, 0, frame)).toBe(a);
    expect(mix(a, b, -1, frame)).toBe(a);
    expect(mix(a, b, 1, frame)).toBe(b);
    expect(mix(a, b, 2, frame)).toBe(b);
  });

  it("pitch and bearing blend linearly, the bearing the short way", () => {
    const half = mix(a, b, 0.5, frame);
    expect(half.pitch).toBeCloseTo(20, 9);
    expect(half.bearing).toBeCloseTo(15, 9);
    expect(mix(cam(47, 11, 10, 350), cam(47, 11, 10, 10), 0.5, frame).bearing).toBeCloseTo(360, 9);
  });

  it("a far flight zooms out on the way and comes back in (van Wijk path), centres move steadily", () => {
    const from = cam(47, 11, 12);
    const to = cam(49, 14, 12);
    const zooms = Array.from({ length: 21 }, (_, i) => mix(from, to, i / 20, frame).zoom);
    expect(Math.min(...zooms)).toBeLessThan(11);
    expect(zooms[0]).toBeCloseTo(12, 6);
    expect(zooms[20]).toBeCloseTo(12, 6);
    const lats = Array.from({ length: 21 }, (_, i) => mix(from, to, i / 20, frame).center[0]);
    for (let i = 1; i < lats.length; i += 1) expect(lats[i]).toBeGreaterThanOrEqual(lats[i - 1]);
  });

  it("the same centre is a plain zoom", () => {
    const m = mix(cam(47, 11, 10), cam(47, 11, 12), 0.5, frame);
    expect(m.zoom).toBeCloseTo(11, 6);
    expect(m.center[0]).toBeCloseTo(47, 9);
  });

  // Guard: "A half-circle blend keeps its way round". A heading that wobbles around the opposite direction during a
  // blend flipped the way round, and the whole map spun in one frame.
  it("a half-circle blend keeps the way it began, even when the target heading wobbles across 180°", () => {
    const from = cam(47, 11, 10, 0);
    const steps = 40;
    const turnAtStart = turnBetween(0, 178); // the blend began turning clockwise
    const bearings = (keep: boolean) =>
      Array.from({ length: steps + 1 }, (_, i) => {
        const wobble = i % 2 ? 182 : 178; // seen from "from": +178° and -178°
        return mix(from, cam(47.2, 11.1, 10, wobble), i / steps, frame, keep ? turnAtStart : undefined).bearing;
      });
    const biggestStep = (list: number[]) => Math.max(...list.slice(1).map((value, i) => Math.abs(turnBetween(list[i], value))));
    const kept = bearings(true);
    expect(biggestStep(kept)).toBeLessThan(25);
    expect(kept.at(-1)).toBeGreaterThan(170); // turned the long way round to the end
    // Without the remembered turn the way round flips from one frame to the next.
    const flipping = bearings(false);
    expect(Math.max(...flipping.slice(1).map((v, i) => Math.abs(v - flipping[i])))).toBeGreaterThan(100);
  });
});

describe("steadyLevel (tile levels never hover)", () => {
  it("a zoom just below a whole number stays on it", () => {
    expect(steadyLevel(8.9, 12)).toBe(9);
    expect(steadyLevel(8.81, 12)).toBe(9);
    expect(steadyLevel(9, 12)).toBe(9);
  });
  it("a zoom well below a whole number is kept", () => {
    expect(steadyLevel(8.3, 12)).toBe(8.3);
    expect(steadyLevel(8.4, 12)).toBeCloseTo(8.4, 9);
  });
  it("never raises the zoom above what was wanted", () => {
    expect(steadyLevel(8.9, 8.9)).toBe(8.9);
    expect(steadyLevel(8.95, 8.95)).toBe(8.95);
  });
  it("is continuous and never goes below the input or above the next whole number", () => {
    let last = steadyLevel(7, 12);
    for (let z = 7; z <= 11; z += 0.001) {
      const out = steadyLevel(z, 12);
      expect(out).toBeGreaterThanOrEqual(z - 1e-9);
      expect(out).toBeLessThanOrEqual(Math.ceil(z) + 1e-9);
      expect(Math.abs(out - last)).toBeLessThan(0.01); // 0.001 in, at most 10 times that out: no jumps
      last = out;
    }
  });
  // Guard: "A fast leg's zoom wavering across a tile level". A speed limit that wavered around 9 (9.02, 8.98, 9.02 …)
  // switched tile levels back and forth every few seconds.
  it("a zoom wavering around a whole number never crosses it", () => {
    const outputs = Array.from({ length: 200 }, (_, i) => steadyLevel(9 + (i % 2 ? -0.02 : 0.02) + Math.sin(i) * 0.01, 12));
    expect(Math.min(...outputs)).toBeGreaterThanOrEqual(9);
    // The levels (the whole zoom the map draws) never change back and forth.
    const levels = outputs.map(Math.floor);
    expect(new Set(levels).size).toBe(1);
  });
});

describe("wholeZoom", () => {
  it("rounding noise counts as the whole number", () => {
    expect(wholeZoom(5.99999)).toBe(6);
    expect(wholeZoom(6.0004)).toBe(6);
    expect(wholeZoom(6.01)).toBe(6.01);
  });
});

describe("speedLimit", () => {
  const route = new Route([[[0, 0], [0, 20]]]); // 20° along the equator
  it("does nothing without a limit or without movement", () => {
    expect(speedLimit(14, route, 0.5, 0.05, 0)).toBe(14);
    expect(speedLimit(14, route, 0.5, 0, 480)).toBe(14);
    expect(speedLimit(14, new Route([]), 0.5, 0.05, 480)).toBe(14);
  });
  it("keeps a zoom that is slow enough and never zooms in", () => {
    expect(speedLimit(4, route, 0.5, 0.01, 480)).toBe(4);
    for (const zoom of [6, 9, 12, 15]) expect(speedLimit(zoom, route, 0.5, 0.05, 480)).toBeLessThanOrEqual(zoom);
  });
  it("zooms out on a fast leg, so the map scrolls no faster than the limit", () => {
    const zoom = speedLimit(15, route, 0.5, 0.05, 480);
    expect(zoom).toBeLessThan(15);
    const speed = 0.05 / route.progressPerPixel(0.5, zoom); // screen pixels per second at the limited zoom
    expect(speed).toBeLessThan(480 * 1.2); // steadyLevel may hold up to ~15 % faster
  });
  it("a faster marker needs a lower zoom", () => {
    expect(speedLimit(15, route, 0.5, 0.1, 480)).toBeLessThan(speedLimit(15, route, 0.5, 0.05, 480));
  });
});

describe("automatic zoom", () => {
  const zoomFor = (...path: [number, number][]) => autoZoom(new Route([path]), 0, 1);
  it("is close for a walk, far for a flight, and stays within 3 and 14", () => {
    const walk = zoomFor([48.8606, 2.3376], [48.8584, 2.2945]);
    const train = zoomFor([48.8566, 2.3522], [45.764, 4.8357]);
    expect(walk).toBeGreaterThanOrEqual(12);
    expect(train).toBeGreaterThan(5.5);
    expect(train).toBeLessThan(8);
    expect(zoomFor([51.5, -0.1], [-33.9, 151.2])).toBe(3);
    expect(zoomFor([48, 2], [48, 2.00001])).toBe(14);
    // Across the date line it is as short as anywhere else.
    expect(zoomFor([0, 179.9], [0, -179.9])).toBe(zoomFor([0, 10], [0, 10.2]));
  });
  it("follows the length travelled, so a round trip is close too", () => {
    expect(zoomFor([48, 2], [48, 2.02], [48, 2])).toBe(zoomFor([48, 2], [48, 2.04]));
  });
});
