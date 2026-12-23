import { describe, expect, it } from "vitest";
import { project, projectRaised, type Camera, type FrameSize } from "../../../src/model/camera";
import { globeView, lineOnGlobe, raisedOnGlobe } from "../../../src/model/globe";
import type { LatLng } from "../../../src/model/types";

const frame: FrameSize = { width: 960, height: 540, insetTop: 0, pitch: 0, bearing: 0 };
const at = (lat: number, lng: number, zoom: number, pitch = 0, bearing = 0): Camera => ({ center: [lat, lng], zoom, pitch, bearing });
const gap = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

describe("the globe on screen", () => {
  it("is MapLibre's: heights, the date line, and its change into the flat map (its matrices, read in a browser)", () => {
    const seen: [Camera, LatLng, number, [number, number]][] = [
      [at(20, 175, 2, 45, 30), [20, 175], 500_000, [0, -19.72]],
      [at(20, 175, 2, 45, 30), [45, -160], 0, [10.37, -76.89]],
      [at(20, 175, 2, 45, 30), [10, -170], 900_000, [123.32, -18.51]],
      [at(-50, -178, 4.5, 60, -100), [-48, 175], 0, [103.85, -79.23]],
      [at(-50, -178, 4.5, 60, -100), [-52, 177], 300_000, [-72.52, -180.43]],
      [at(47, 8, 11.6, 65, 200), [46.8, 7.9], 0, [-10.59, -227.94]],
      [at(47, 8, 11.6, 65, 200), [46.9, 8.05], 4000, [-290.93, -295.61]],
      [at(47, 8, 12.5, 65, 200), [46.95, 7.97], 1500, [15.67, -257.35]],
    ];
    for (const [camera, point, height, [x, y]] of seen) expect(gap(globeView(camera, frame)(point, height)!, { x, y })).toBeLessThan(0.02);
  });

  it("a camera that rises with a plane keeps it where the place under it was, over the date line and a pole, at any zoom", () => {
    for (const camera of [at(35, 179.5, 3, 45), at(-20, 10, 1.5, 0, 40), at(60, -30, 5, 30, 120), at(84, 100, 3, 40, 10)]) {
      for (const height of [1000, 100_000, 900_000]) {
        const { zoom, pitch, elevation } = raisedOnGlobe({ ...camera, elevation: height }, frame, height);
        expect(elevation).toBeUndefined();
        expect(zoom).toBeLessThan(camera.zoom);
        expect(pitch).toBeGreaterThanOrEqual(camera.pitch - 1e-6);
        const [low, high] = [globeView(camera, frame), globeView(raisedOnGlobe(camera, frame, height), frame)];
        for (const [north, east] of [[0, 0], [3, 2], [-4, 5]]) {
          const place: LatLng = [camera.center[0] + north, camera.center[1] + east];
          expect(gap(high(place, height)!, low(place)!)).toBeLessThan(1e-4); // px; Node versions round differently
        }
      }
    }
  });

  it("rises without a jump while the globe turns into the flat map, where it is the flat map's own rise", () => {
    let last: { x: number; y: number } | null = null;
    for (let zoom = 10.9; zoom < 12.6; zoom += 0.01) {
      const camera = at(47, 8, zoom, 60, 30);
      const place = globeView(raisedOnGlobe(camera, frame, 6000), frame)([47.02, 8.03], 6000)!;
      if (last) expect(gap(place, last)).toBeLessThan(3);
      const flat = projectRaised(camera, [47.02, 8.03], frame, 0)!;
      expect(gap(place, { x: flat[0], y: flat[1] })).toBeLessThan(1);
      last = place;
    }
  });

  it("very high, it tilts less instead of looking past the planet, and the plane stays in the middle", () => {
    let last = 0;
    for (let height = 0; height <= 5_000_000; height += 50_000) {
      const camera = raisedOnGlobe(at(20, 30, 4, 70), frame, height);
      expect(camera.pitch).toBeLessThanOrEqual(70.001);
      expect(gap(globeView(camera, frame)([20, 30], height)!, { x: 0, y: 0 })).toBeLessThan(1e-6);
      if (last) expect(Math.abs(camera.zoom - last)).toBeLessThan(0.3);
      last = camera.zoom;
    }
  });

  it("draws nothing through the planet: an arc is cut where it goes behind the edge, and its flown share stays", () => {
    const camera = at(0, 0, 2);
    const view = globeView(camera, frame);
    expect(view([0, 70])!.clear).toBe(0);
    expect(view([0, 80])!.clear).toBeLessThan(0);
    expect(view([0, 80], 1_000_000)!.clear).toBe(0);
    // From in front to the far side and back in front, 5 % high.
    const points = Array.from({ length: 65 }, (_, i): LatLng => [0, i * 5.625]);
    const heights = points.map((_, i) => 600_000 * Math.sin((Math.PI * i) / 64));
    const { points: line, split } = lineOnGlobe(view, points, heights, 4.5);
    const drawn = line.filter((point) => point !== null);
    expect(line.length).toBeGreaterThan(drawn.length);
    expect(split).toBeCloseTo(4.5);
    // It is cut at the planet's edge, to the pixel: the last point is where its line of sight touches the globe.
    const cut = line[line.indexOf(null) - 1]!;
    const limb = (512 * 4) / (2 * Math.PI) * 810 / Math.sqrt((810 + 326) ** 2 - 326 ** 2);
    expect(Math.abs(cut[0] - limb)).toBeLessThan(1);
    // The flat sums put it beside the globe.
    expect(Math.abs(project(camera, [0, 80], frame)![0])).toBeGreaterThan(limb * 1.4);
    // A plane on the far side: nothing is drawn at its end of the flown part.
    const hidden = lineOnGlobe(view, points, heights, 32.5);
    expect(hidden.points[Math.floor(hidden.split)]).toBeNull();
  });
});
