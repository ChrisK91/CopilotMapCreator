import { describe, expect, it } from "vitest";
import { boxToReveal, closestWithin, crossesSeam, easedProgress, greatCirclePath, normalizeLongitude, pathKm, sampleCoordinates, splitAtWaypoints, uneasedProgress, validPoint, wrappedLongitudeDelta } from "../../../src/model/geo";
import type { LatLng } from "../../../src/model/types";

describe("geo", () => {
  it("validPoint rejects NaN, infinity and out-of-range coordinates", () => {
    expect(validPoint(52.5, 13.4)).toBe(true);
    for (const [lat, lng] of [[91, 0], [-91, 0], [0, 181], [0, -181], [NaN, 0], [0, Infinity]]) expect(validPoint(lat, lng)).toBe(false);
  });

  it("longitudes wrap the short way across the date line", () => {
    expect(wrappedLongitudeDelta(170, -170)).toBe(20);
    expect(wrappedLongitudeDelta(-170, 170)).toBe(-20);
    expect(normalizeLongitude(190)).toBe(-170);
    expect(normalizeLongitude(-190)).toBe(170);
  });

  it("a flight's arc has its gap only where it comes back in on the other side of the view", () => {
    expect(crossesSeam(13, -168, -166)).toBe(true);
    expect(crossesSeam(-166, 13, 15)).toBe(true);
    expect(crossesSeam(180, 179, -179)).toBe(false);
    expect(crossesSeam(13, 179, -179)).toBe(false);
  });

  it("pathKm measures Berlin to Prague at about 280 km", () => {
    expect(pathKm([[52.52, 13.405], [50.075, 14.437]])).toBeGreaterThan(270);
    expect(pathKm([[52.52, 13.405], [50.075, 14.437]])).toBeLessThan(290);
    expect(pathKm([[1, 1]])).toBe(0);
  });

  it("a great circle starts and ends on its points and stays close to the straight line for short hops", () => {
    const path = greatCirclePath([[50, 8], [51, 9]]);
    expect(path[0]).toEqual([50, 8]);
    expect(path.at(-1)![0]).toBeCloseTo(51, 6);
    expect(path.at(-1)![1]).toBeCloseTo(9, 6);
    expect(greatCirclePath([[1, 2]])).toEqual([[1, 2]]);
  });

  it("a great circle over the pole route bends north of the straight line (Frankfurt to Los Angeles)", () => {
    const path = greatCirclePath([[50, 8.5], [34, -118]]);
    expect(Math.max(...path.map(([lat]) => lat))).toBeGreaterThan(60);
  });

  it("sampleCoordinates keeps both ends and the limit", () => {
    const line: LatLng[] = Array.from({ length: 101 }, (_, i) => [i, 0]);
    const kept = sampleCoordinates(line, 11);
    expect(kept).toHaveLength(11);
    expect(kept[0]).toEqual([0, 0]);
    expect(kept[10]).toEqual([100, 0]);
    expect(sampleCoordinates(line, 500)).toBe(line);
  });

  it("easing curves start at 0, end at 1 and uneasedProgress inverts them", () => {
    for (const easing of ["ease", "linear", "ease-in", "ease-out"]) {
      expect(easedProgress(0, easing)).toBe(0);
      expect(easedProgress(1, easing)).toBe(1);
      for (const t of [0.1, 0.4, 0.8]) expect(uneasedProgress(easedProgress(t, easing), easing)).toBeCloseTo(t, 4);
    }
    expect(easedProgress(-1)).toBe(0);
    expect(easedProgress(2)).toBe(1);
  });

  it("splitAtWaypoints cuts at the points nearest to the cuts, sharing the cut point", () => {
    const path: LatLng[] = [[0, 0], [0, 1], [0, 2], [0, 3], [0, 4]];
    const parts = splitAtWaypoints(path, [[0, 2.1]]);
    expect(parts).toEqual([[[0, 0], [0, 1], [0, 2]], [[0, 2], [0, 3], [0, 4]]]);
  });

  it("closestWithin finds the nearest point or -1 beyond the distance", () => {
    const points: LatLng[] = [[50, 8], [50.5, 8], [51, 8]];
    expect(closestWithin(points, [50.49, 8], 5)).toBe(1);
    expect(closestWithin(points, [60, 8], 5)).toBe(-1);
  });

  it("boxToReveal is the short way round over the date line, and null for points in view", () => {
    const europe = { west: 0, south: 40, east: 20, north: 55 };
    expect(boxToReveal([[48, 2], [52, 13]], europe)).toBeNull();
    expect(boxToReveal([[48, 2], [41, 29]], europe)).toEqual({ west: 2, south: 41, east: 29, north: 48 });
    const box = boxToReveal([[34, 135], [38, -122]], europe)!;
    expect([box.west, box.east]).toEqual([135, 238]);
    // A map over the date line counts on past 180, or starts below it.
    for (const pacific of [{ west: 130, south: 0, east: 240, north: 60 }, { west: -230, south: 0, east: -120, north: 60 }]) expect(boxToReveal([[34, 135], [38, -122]], pacific)).toBeNull();
  });
});
