import { beforeEach, expect, it, vi } from "vitest";

let elevation: typeof import("../../../src/services/elevation");
beforeEach(async () => {
  vi.resetModules();
  elevation = await import("../../../src/services/elevation");
});

it("a height tile that failed can be asked for again; one that doesn't exist is no failure", async () => {
  const fetched = vi.fn(async () => new Response("", { status: 503 }));
  vi.stubGlobal("fetch", fetched);
  const { groundAt, heightFailed, heightsLoading, failedHeights, retryHeights } = elevation;
  const place: [number, number] = [47.3, 11.4];
  const ask = async () => { expect(groundAt(place)).toBeUndefined(); await heightsLoading(); return groundAt(place); };
  expect(await ask()).toBeNull();
  expect(heightFailed(place)).toBe(true);
  expect(heightFailed([0, 0])).toBe(false);
  expect(failedHeights()).toHaveLength(1);
  groundAt(place);
  expect(fetched, "not asked again by itself").toHaveBeenCalledTimes(1);

  fetched.mockImplementation(async () => new Response("", { status: 404 }));
  retryHeights();
  expect(await ask()).toBeNull();
  expect(fetched).toHaveBeenCalledTimes(2);
  expect(heightFailed(place)).toBe(false);
  expect(failedHeights()).toEqual([]);
  vi.unstubAllGlobals();
});
