import { expect, it, vi } from "vitest";
import { contourTiles } from "../../../src/model/contours";

const fetchContourTile = vi.fn();
let options: unknown;
vi.mock("maplibre-contour", () => ({ default: { DemSource: class { manager = { fetchContourTile }; constructor(given: unknown) { options = given; } } } }));

it("answers the style's tile addresses with that level's spacing; a failed tile fails, so it is asked for again and reported", async () => {
  const { contourTile } = await import("../../../src/services/contours");
  const ask = (z: number, abort = new AbortController()) =>
    contourTile({ url: contourTiles("close").replace("{z}", String(z)).replace("{x}", "5").replace("{y}", "7") }, abort);
  const arrayBuffer = new ArrayBuffer(3);
  fetchContourTile.mockResolvedValue({ arrayBuffer });
  expect(await ask(11)).toEqual({ data: arrayBuffer });
  expect(fetchContourTile.mock.lastCall!.slice(0, 4)).toEqual([11, 5, 7, { levels: [50] }]);
  // Where a height tile doesn't exist, the coarser one is used.
  expect(options).toMatchObject({ sparse: true, maxzoom: 13 });

  fetchContourTile.mockRejectedValue(new Error("Bad response: 503"));
  await expect(ask(11)).rejects.toThrow("503");
  const gone = new AbortController();
  gone.abort();
  fetchContourTile.mockClear();
  await expect(ask(11, gone)).rejects.toThrow();
  expect(fetchContourTile).not.toHaveBeenCalled();
});
