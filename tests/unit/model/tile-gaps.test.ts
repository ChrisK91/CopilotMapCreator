import { describe, expect, it } from "vitest";
import { themeFromPreset } from "../../../src/model/themes";
import { demName, TileGaps, type FailedTile } from "../../../src/model/tileGaps";

const tile = (x: number, source = "omt"): FailedTile => ({ source, tile: { z: 5, x, y: 1 } });
const clock = (seconds: number) => `0:${String(Math.round(seconds)).padStart(2, "0")}`;

describe("asking again for tiles that failed", () => {
  it("asks for a tile twice more, waiting longer the second time", () => {
    const gaps = new TileGaps();
    expect(gaps.retry([tile(1)])).toEqual({ tiles: [tile(1)], delay: 1000 });
    expect(gaps.retry([tile(1)])).toEqual({ tiles: [tile(1)], delay: 3000 });
    expect(gaps.retry([tile(1)]).tiles).toEqual([]);
    expect(gaps.waited).toBe(4000);
  });

  it("leaves a source alone once it keeps failing, but not one that recovers, nor the others", () => {
    const gaps = new TileGaps();
    expect([1, 1, 1, 2, 2].map((x) => gaps.retry([tile(x)]).tiles.length)).toEqual([1, 1, 0, 1, 0]);
    expect(gaps.retry([tile(3)]).tiles).toEqual([]);
    expect(gaps.retry([tile(3), tile(3, "dem")]).tiles).toEqual([tile(3, "dem")]);
    const flaky = new TileGaps();
    for (let x = 0; x < 20; x += 1) expect(flaky.retry([tile(x)]).tiles).toHaveLength(1); // the one before came back
  });
});

describe("naming the gaps", () => {
  it("joins neighbouring frames, and tells sources, files and stills apart", () => {
    const gaps = new TileGaps();
    expect(gaps.text(clock)).toBe("");
    for (const at of [3, 3.04, 3.5, 5, 9]) gaps.note(["omt", "omt"], at);
    expect(gaps.text(clock)).toBe("map (0:03–0:04; 0:05; 0:09)");
    gaps.clip = "part 2";
    gaps.note(["omt", "dem"], 9.1);
    expect(gaps.text(clock)).toBe("map (0:03–0:04; 0:05; 0:09; and 1 more), hill shading (part 2, 0:09)");
    const still = new TileGaps();
    still.note(["terrain", "satellite"]);
    expect(still.text(clock)).toBe("3D terrain, satellite pictures");
    // Two layers draw the same height tiles: the warning names what the look shows.
    const theme = themeFromPreset("relief");
    const named = () => { const relief = new TileGaps(demName([theme])); relief.note(["dem"], 1); return relief.text(clock); };
    expect(named()).toBe("height colors and hill shading (0:01)");
    theme.layers.hillshade.show = false;
    expect(named()).toBe("height colors (0:01)");
  });
});
