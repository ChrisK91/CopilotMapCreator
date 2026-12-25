import { describe, expect, it } from "vitest";
import { namesAtEdges, type NameView } from "../../../src/view/edgeNames";

/** A flat view in which a place [x, y] is that point on screen. */
const view: NameView = { width: 960, height: 540, project: ([x, y]) => ({ x, y }), unproject: (x, y) => [x, y], scale: () => 1 };
const stops = (...at: [number, number][]): GeoJSON.FeatureCollection => ({
  type: "FeatureCollection",
  features: at.map((coordinates) => ({ type: "Feature", geometry: { type: "Point", coordinates }, properties: { title: "London Heathrow" } })),
});

describe("names of stops just outside the frame", () => {
  it("hang on a point inside it, offset back to where they were", () => {
    const [own, stand] = namesAtEdges(stops([-60, 100]), view, "right", 0).features as any[];
    expect(own.properties).toEqual({});
    expect(stand.geometry.coordinates).toEqual([24, 100]);
    // 84 px to the left of the stand-in point, plus the usual 0.9 ems to the right of the stop.
    expect(stand.properties).toEqual({ title: "London Heathrow", edge: true, anchor: "left", offset: [0.9 - 84 / 14, 0] });
  });

  it("stay as they are inside the frame, far outside it and where the map hides them", () => {
    // Right of the frame, or far left of it, a name right of its spot can't be seen.
    const data = stops([480, 270], [-2000, 100], [990, 100], [-260, 100]);
    expect(namesAtEdges(data, view, "right", 0)).toBe(data);
    const behind = stops([-60, 100]);
    expect(namesAtEdges(behind, { ...view, project: () => null }, "right", 0)).toBe(behind);
  });
});
