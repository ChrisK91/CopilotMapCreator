import { describe, expect, it } from "vitest";
import { Route } from "../../../src/model/Route";
import type { LatLng } from "../../../src/model/types";

const leg1: LatLng[] = [[0, 0], [0, 1]];
const leg2: LatLng[] = [[0, 1], [0, 4]];

describe("Route", () => {
  it("addresses the trip by progress and knows where each leg starts", () => {
    const route = new Route([leg1, leg2]);
    expect(route.legStarts).toEqual([0, 0.25, 1]);
    expect(route.pointAt(0)).toEqual([0, 0]);
    expect(route.pointAt(0.25)[1]).toBeCloseTo(1, 9);
    expect(route.pointAt(0.5)[1]).toBeCloseTo(2, 9);
    expect(route.pointAt(1)[1]).toBeCloseTo(4, 9);
    expect(route.pointAt(2)[1]).toBeCloseTo(4, 9);
    expect(route.pointAt(-1)).toEqual([0, 0]);
  });

  it("an empty route is empty and has no pixel scale", () => {
    const route = new Route([]);
    expect(route.isEmpty).toBe(true);
    expect(route.progressPerPixel(0.5, 10)).toBe(0);
    expect(route.pointAt(0.5)).toEqual([0, 0]);
  });

  it("progress per pixel halves with every zoom level and shrinks towards the poles (Mercator stretch)", () => {
    const equator = new Route([[[0, 0], [0, 10]]]);
    const north = new Route([[[60, 0], [60, 10]]]);
    expect(equator.progressPerPixel(0.5, 11) / equator.progressPerPixel(0.5, 10)).toBeCloseTo(0.5, 9);
    // The same screen distance covers half the ground at 60° N, and the route there is half as long on the ground.
    expect(north.progressPerPixel(0.5, 10) * north.lengthDegrees).toBeCloseTo(equator.progressPerPixel(0.5, 10) * equator.lengthDegrees * Math.cos((60 * Math.PI) / 180), 9);
  });

  it("goes the short way across the date line", () => {
    const route = new Route([[[0, 179], [0, -179]]]);
    expect(route.lengthDegrees).toBeCloseTo(2, 9);
    expect(Math.abs(route.pointAt(0.5)[1])).toBeCloseTo(180, 6);
  });

  it("between gives exact end points and the points in between", () => {
    const route = new Route([[[0, 0], [0, 1], [0, 2], [0, 3], [0, 4]]]);
    const part = route.between(0.1, 0.9);
    expect(part[0][1]).toBeCloseTo(0.4, 9);
    expect(part.at(-1)![1]).toBeCloseTo(3.6, 9);
    expect(part).toHaveLength(5);
    expect(route.between(0.5, 0.5)).toEqual([]);
  });

  it("the smoothed camera point starts and ends exactly on the route", () => {
    const route = new Route([[[0, 0], [1, 1], [0, 2], [1, 3], [0, 4]]]);
    expect(route.smoothedPointAt(0, 10)).toEqual(route.pointAt(0));
    expect(route.smoothedPointAt(1, 10)).toEqual(route.pointAt(1));
  });
});
