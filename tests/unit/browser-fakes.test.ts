import { describe, expect, it } from "vitest";
import { demTile } from "../browser/fakes/dem";
import { tile } from "../browser/fakes/world";

// The fake map servers behind the browser tests.
describe("fake servers", () => {
  it("the made-up world has tiles over central Europe and none over the open Pacific", () => {
    // z6 tile over Prague (x 34, y 21), and one over the Pacific.
    expect(tile(6, 34, 21).length).toBeGreaterThan(50);
    expect(tile(6, 5, 30).length).toBe(0);
  });
  it("elevation tiles are 256 px PNGs", () => {
    const png = demTile(6, 34, 21);
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    expect(png.readUInt32BE(16)).toBe(256);
  });
});
