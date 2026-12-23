import { describe, expect, it } from "vitest";
import { holdFixture } from "../../fixtures/marks";
import { straightTrip } from "../../fixtures/trip";
import { fromWorld, project, toWorld, type Camera } from "../../../src/model/camera";
import { setPlaceView } from "../../../src/model/cameraStops";
import { timingCopy } from "../../../src/model/timelineEdit";
import { areaOf, flatSurface, frameCorners, inBox, movedView, nearestCopy, pulledZoom, reachOf, steppedZoom } from "../../../src/model/viewFrame";

// The frame of a detour's view on the editor map, checked against where the video's own camera (`project`) puts its corners.

const FRAMES = [[960, 540], [540, 960], [540, 540], [540, 675]].map(([width, height]) => ({ width, height, insetTop: 0, pitch: 0, bearing: 0 }));
const cam = (lat: number, lng: number, zoom: number, pitch = 0, bearing = 0): Camera => ({ center: [lat, lng], zoom, pitch, bearing });
const VIEWS = [cam(48, 11, 8), cam(69.6, 18.9, 11), cam(-54.8, -68.3, 10, 45, 30), cam(-17.5, 179.98, 9), cam(65, -179.99, 7, 60, -120), cam(78, 15, 6)];

describe("a view as a frame on the map", () => {
  it("is the ground the video shows, for every shape of video, up north and across the date line", () => {
    for (const frame of FRAMES) for (const view of VIEWS) {
      const corners = frameCorners(view, frame);
      const signs = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      corners.forEach((corner, i) => {
        const [x, y] = project(view, fromWorld(corner), frame)!;
        expect(x).toBeCloseTo((signs[i][0] * frame.width) / 2, 3);
        expect(y).toBeCloseTo((signs[i][1] * frame.height) / 2, 3);
      });
      // In one piece, also where the longitude jumps.
      expect(Math.max(...corners.map(([x]) => x)) - Math.min(...corners.map(([x]) => x))).toBeLessThan(0.2);
    }
  });

  it("goes to the screen and back on a map with its own tilt and turn", () => {
    for (const map of VIEWS) {
      const surface = flatSurface(map, { width: 1000, height: 700 });
      for (const point of [{ x: 0, y: 0 }, { x: -400, y: 300 }, { x: 480, y: -200 }]) {
        const seen = surface.onScreen(surface.ground(point))!;
        expect(seen.x).toBeCloseTo(point.x, 4);
        expect(seen.y).toBeCloseTo(point.y, 4);
      }
    }
  });

  it("moved and pulled, it is the frame of the new view", () => {
    for (const frame of FRAMES) for (const view of VIEWS) {
      const corners = frameCorners(view, frame);
      // By half its width to the east, over the date line where there is one.
      const [from, to] = [corners[2], [corners[2][0] + (corners[2][0] - corners[3][0]) / 2, corners[2][1] - 0.003]] as const;
      const moved = { ...view, center: movedView(view, from, [...to]) };
      const [there] = nearestCopy([frameCorners(moved, frame)[2]], toWorld(moved.center)[0], to[0]);
      expect(there[0]).toBeCloseTo(to[0], 7);
      expect(there[1]).toBeCloseTo(to[1], 7);
      expect(Math.abs(moved.center[1])).toBeLessThanOrEqual(180);
      // Each corner taken to where the frame of another zoom has it gives that zoom.
      for (const zoom of [view.zoom + 1.5, view.zoom - 2]) {
        const goal = frameCorners({ ...view, zoom }, frame);
        corners.forEach((corner, i) => expect(pulledZoom(view, corner, corner, goal[i])).toBe(zoom));
      }
    }
  });

  it("zooms in the card's steps and limits, and comes back to an odd zoom", () => {
    const view = cam(48, 11, 9.37);
    const [corner] = frameCorners(view, FRAMES[0]);
    const at = (zoom: number) => frameCorners({ ...view, zoom }, FRAMES[0])[0];
    expect(pulledZoom(view, corner, corner, at(10.1))).toBe(10);
    expect(pulledZoom(view, corner, corner, at(10.13), true)).toBe(10.1);
    expect(pulledZoom(view, corner, corner, at(9.36))).toBe(9.37);
    // Past the middle, and far out.
    expect(pulledZoom(view, corner, corner, frameCorners(view, FRAMES[0])[2])).toBe(18);
    expect(pulledZoom(view, corner, corner, at(-1))).toBe(1);
    expect([steppedZoom(view, 1), steppedZoom(view, -1), steppedZoom(view, 1, true), steppedZoom(cam(48, 11, 18), 1)]).toEqual([10, 9, 9.5, 18]);
    // The middle stops at the edge of the map.
    expect(movedView(view, [0, 0], [0, -5])[0]).toBe(85);
  });

  it("is cut off behind a tilted map's camera, and the line to it ends at its edge", () => {
    const surface = flatSurface(cam(48, 11, 9, 60), { width: 1000, height: 700 });
    const around = frameCorners(cam(48, 11, 5), FRAMES[0]);
    // Its near corners are behind the camera.
    expect(surface.onScreen(around[2])).toBeNull();
    const shape = surface.shape(around);
    expect(shape.every(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))).toBe(true);
    const screen = { left: -500, right: 500, top: -350, bottom: 350 };
    expect(areaOf(inBox(shape, screen))).toBeCloseTo(700_000, 0);
    const box = [{ x: 100, y: -50 }, { x: 300, y: -50 }, { x: 300, y: 50 }, { x: 100, y: 50 }];
    expect(areaOf(inBox(box, { ...screen, right: 200 }))).toBeCloseTo(10_000);
    expect(inBox(box, { ...screen, right: 0 })).toEqual([]);
    expect(reachOf(box, { x: 0, y: 0 }, { x: 200, y: 0 })).toEqual({ x: 100, y: 0 });
    expect(reachOf(box, { x: 150, y: 10 }, { x: 200, y: 0 })).toBeNull();
  });
});

it("a new view goes to every part of the run and leaves the project behind a copy alone", () => {
  const { project: trip, team } = straightTrip([4, 6, 2]);
  trip.stops[2].showMarker = false;
  for (const leg of team.legs.slice(1)) leg.cameraStops = [holdFixture(0.5)];
  const before = structuredClone(team.legs[1].cameraStops);
  const item = { team: 0, leg: 1, index: 0 };
  const copy = timingCopy(trip);
  expect(setPlaceView(copy, item, { zoom: 12 })).toBe(true);
  expect(team.legs[1].cameraStops).toEqual(before);
  expect(setPlaceView(trip, item, { center: [50, 10] })).toBe(true);
  expect(team.legs[2].cameraStops).toEqual(team.legs[1].cameraStops);
  expect(team.legs[1].cameraStops[0].view).toEqual({ ...before[0].view, center: [50, 10], name: "Your view" });
  expect(setPlaceView(trip, item, { center: [50, 10] })).toBe(false);
});
