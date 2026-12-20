import { describe, expect, it } from "vitest";
import { type Camera, type FrameSize, fitPoints, keepInView, perspectiveScale, project, turnAbout, zoomAbout } from "../../../src/model/camera";
import type { LatLng } from "../../../src/model/types";

const flat: FrameSize = { width: 1280, height: 720, insetTop: 0, pitch: 0, bearing: 0 };
const tilted: FrameSize = { ...flat, pitch: 55 };
const at = (lat: number, lng: number, zoom: number, bearing = 0, pitch = 0): Camera => ({ center: [lat, lng], zoom, pitch, bearing });
const near = (a: [number, number] | null, b: [number, number], digits = 1) => {
  expect(a).not.toBeNull();
  expect(a![0]).toBeCloseTo(b[0], digits);
  expect(a![1]).toBeCloseTo(b[1], digits);
};

describe("projecting onto the frame", () => {
  it("the centre is the middle of the frame; east is right and north is up", () => {
    const camera = at(50, 8, 10);
    near(project(camera, [50, 8], flat), [0, 0]);
    expect(project(camera, [50, 8.01], flat)![0]).toBeGreaterThan(0);
    expect(project(camera, [50.01, 8], flat)![1]).toBeLessThan(0); // y grows downwards
  });
  it("one zoom level doubles every distance", () => {
    const a = project(at(50, 8, 10), [50, 8.01], flat)![0];
    const b = project(at(50, 8, 11), [50, 8.01], flat)![0];
    expect(b / a).toBeCloseTo(2, 6);
  });
  it("turning the map by 90° puts east at the top", () => {
    const p = project(at(50, 8, 10, 90), [50, 8.01], flat)!;
    expect(Math.abs(p[0])).toBeLessThan(1e-6);
    expect(p[1]).toBeLessThan(0);
  });
  it("under tilt a point behind the camera is not on screen, and near points look larger than far ones", () => {
    const camera = at(50, 8, 10, 0, 70);
    expect(project(camera, [40, 8], tilted)).toBeNull();
    expect(perspectiveScale(at(50, 8, 10, 0, 55), [49.99, 8], tilted)).toBeGreaterThan(perspectiveScale(at(50, 8, 10, 0, 55), [50.01, 8], tilted));
    expect(perspectiveScale(at(50, 8, 10), [50.01, 8], flat)).toBe(1);
  });
});

describe("fitPoints", () => {
  const points: LatLng[] = [[48, 9], [52, 14], [50, 11]];
  it("shows every point inside the frame, flat and tilted", () => {
    for (const frame of [flat, tilted, { ...flat, bearing: 40 }, { ...flat, width: 720, height: 1280 }]) {
      const camera = fitPoints(points, frame);
      for (const point of points) {
        const p = project(camera, point, frame)!;
        expect(Math.abs(p[0])).toBeLessThanOrEqual(frame.width / 2);
        expect(Math.abs(p[1])).toBeLessThanOrEqual(frame.height / 2);
      }
    }
  });
  it("a single point (or none) is capped at the highest zoom, and no points show the world", () => {
    expect(fitPoints([[50, 8]], flat, 14).zoom).toBe(14);
    expect(fitPoints([[50, 8]], flat, 9).zoom).toBe(9);
    expect(fitPoints([], flat).zoom).toBe(1.5);
  });
  it("a route across the date line stays together", () => {
    const camera = fitPoints([[0, 179], [0, -179]], flat);
    expect(camera.zoom).toBeGreaterThan(5);
    expect(Math.abs(Math.abs(camera.center[1]) - 180)).toBeLessThan(0.5);
  });
});

describe("zoom and turn about a point", () => {
  const camera = at(50, 8, 10, 25);
  const marker: LatLng = [50.02, 8.05];
  it("zooming about a point keeps it where it is on screen", () => {
    const before = project(camera, marker, flat)!;
    const zoomed = zoomAbout(camera, marker, 2, flat);
    expect(zoomed.zoom).toBe(12);
    near(project(zoomed, marker, flat), before, 1);
    expect(zoomAbout(camera, marker, 0, flat)).toBe(camera);
  });
  it("turning about a point keeps it where it is on screen and adds the turn", () => {
    const before = project(camera, marker, flat)!;
    const turned = turnAbout(camera, marker, 90, flat);
    expect(turned.bearing).toBe(115);
    near(project(turned, marker, flat), before, 1);
  });
  it("a half turn and a full one go the way they were asked, not the short way", () => {
    expect(turnAbout(camera, marker, 180, flat).bearing).toBe(205);
    expect(turnAbout(camera, marker, -360, flat).bearing).toBe(-335);
  });
});

describe("keepInView (look-at-place moves must not lose the marker)", () => {
  it("changes nothing while the points are comfortably in view", () => {
    const camera = at(50, 8, 10);
    expect(keepInView(camera, [[50.01, 8.01]], flat)).toBe(camera);
  });
  it("zooms out just enough to bring a far point inside the frame, clear of the edge", () => {
    const camera = at(50, 8, 12);
    const far: LatLng[] = [[50, 8], [50.3, 8.4]];
    expect(project(camera, far[1], flat)![0]).toBeGreaterThan(flat.width / 2);
    const fitted = keepInView(camera, far, flat);
    expect(fitted.zoom).toBeLessThan(12);
    const p = project(fitted, far[1], flat)!;
    expect(Math.abs(p[0])).toBeLessThanOrEqual(flat.width / 2 - 64 + 0.5);
    expect(Math.abs(p[1])).toBeLessThanOrEqual(flat.height / 2 + 0.5);
    expect(fitted.center).toEqual(camera.center);
  });
  it("works under tilt too", () => {
    const camera = at(50, 8, 12, 0, 55);
    const far: LatLng[] = [[50.2, 8.3]];
    const fitted = keepInView(camera, far, tilted);
    const p = project(fitted, far[0], tilted);
    expect(p).not.toBeNull();
    expect(Math.abs(p![0])).toBeLessThanOrEqual(tilted.width / 2 - 64 + 0.5);
  });
  it("a camera shot shows what was chosen: the marker may leave the frame", () => {
    const shot = { ...at(50, 8, 12), shot: true };
    expect(keepInView(shot, [[52, 12]], flat)).toBe(shot);
  });
});
