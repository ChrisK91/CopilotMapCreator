import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LatLng } from "../../../src/model/types";

// The routing service keeps its caches and queues in module state, and talks to community servers that ask for polite
// use: one request a second per host, a retry after a temporary failure. Time is faked, the network is a stub.
vi.mock("../../../src/services/routeCache", () => ({ cachedPaths: async (keys: string[]) => keys.map(() => undefined), storePaths: async () => {} }));

const A: LatLng = [50, 8];
const B: LatLng = [50, 9];
const C: LatLng = [50, 10];

/** An OSRM answer for these stops: a straight line through them, as the server snapped them. */
const osrm = (stops: LatLng[]) => ({
  routes: [{ geometry: { coordinates: stops.map(([lat, lng]) => [lng, lat]) } }],
  waypoints: stops.map(([lat, lng]) => ({ location: [lng, lat] })),
});
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const fail = (status: number, text = "") => new Response(text, { status });

let fetchMock: ReturnType<typeof vi.fn>;
async function load() {
  vi.resetModules();
  return import("../../../src/services/routing");
}

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("routing service", () => {
  it("one request routes all legs of a run, and the answer is cut into one path per leg", async () => {
    const { routeLegs } = await load();
    fetchMock.mockResolvedValueOnce(ok(osrm([A, B, C])));
    const paths = await routeLegs("road", [A, B, C], [false, false, false]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain("router.project-osrm.org/route/v1/driving/8.000000,50.000000;9.000000,50.000000;10.000000,50.000000");
    expect(paths).toHaveLength(2);
    expect(paths[0]![0]).toEqual(A);
    expect(paths[0]!.at(-1)).toEqual(B);
    expect(paths[1]!.at(-1)).toEqual(C);
  });

  it("a leg that was routed is known, so the editor draws it without asking again", async () => {
    const { routeLegs, knownPath } = await load();
    fetchMock.mockResolvedValue(ok(osrm([A, B])));
    expect(knownPath("road", A, B)).toBeNull();
    await routeLegs("road", [A, B], [false, false]);
    expect(knownPath("road", A, B)).toEqual([A, A, B, B]); // the exact stops, joined to the routed line
    expect(knownPath("road", B, A)).toBeNull();
  });

  it("identical requests at the same time share one request", async () => {
    const { routeLegs } = await load();
    fetchMock.mockResolvedValue(ok(osrm([A, B])));
    await Promise.all([routeLegs("road", [A, B], [false, false]), routeLegs("road", [A, B], [false, false])]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("straight modes never need a request", async () => {
    const { knownPath, needsNetwork, routeLegs: _ } = await load();
    expect(needsNetwork("flight")).toBe(false);
    expect(needsNetwork("line")).toBe(false);
    expect(needsNetwork("road")).toBe(true);
    expect(knownPath("flight", A, B)![0]).toEqual(A);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a temporary failure (503) is tried again after 3 s, then 8 s, and then given up", async () => {
    const { routeLegs } = await load();
    fetchMock.mockImplementation(async () => fail(503, "busy"));
    const result = routeLegs("road", [A, B], [false, false]).catch((error: Error) => error);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2900);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(200); // 3 s
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(8000);
    // The road fell back to BRouter after OSRM gave up (road has no BRouter profile: it throws).
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const error = await result;
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain("503");
  });

  it("'no route found' is not retried: it would fail again", async () => {
    const { routeLegs } = await load();
    fetchMock.mockImplementation(async () => ok({ routes: [] }));
    await expect(routeLegs("road", [A, B], [false, false])).rejects.toThrow(/no route found/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("a temporary failure then success returns the route", async () => {
    const { routeLegs } = await load();
    fetchMock.mockResolvedValueOnce(fail(429, "slow down")).mockResolvedValueOnce(ok(osrm([A, B])));
    const result = routeLegs("road", [A, B], [false, false]);
    await vi.advanceTimersByTimeAsync(3100);
    expect(await result).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("a bike leg falls back to BRouter when OSRM fails", async () => {
    const { routeLegs } = await load();
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes("openstreetmap.de")) return fail(400, "bad request");
      return ok({ features: [{ geometry: { coordinates: [[8, 50], [9, 50]] } }] });
    });
    const paths = await routeLegs("bike", [A, B], [false, false]);
    expect(paths).toHaveLength(1);
    const urls = fetchMock.mock.calls.map((call) => String(call[0]));
    expect(urls[0]).toContain("routing.openstreetmap.de/routed-bike");
    expect(urls[1]).toContain("brouter.de/brouter");
    expect(urls[1]).toContain("profile=trekking");
  });

  it("each host gets at most one new request a second", async () => {
    const { routeLegs } = await load();
    fetchMock.mockImplementation(async () => ok(osrm([A, B])));
    // Two different runs on the same OSRM host.
    const first = routeLegs("road", [A, B], [false, false]);
    const second = routeLegs("road", [B, C], [false, false]);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await Promise.allSettled([first, second]);
  });

  it("an aborted caller stops waiting, but the request still lands in the cache", async () => {
    const { routeLegs, knownPath } = await load();
    fetchMock.mockImplementation(async () => ok(osrm([A, B])));
    const controller = new AbortController();
    const waiting = routeLegs("road", [A, B], [false, false], controller.signal).catch((e) => e);
    controller.abort(new Error("stopped"));
    expect(((await waiting) as Error).message).toBe("stopped");
    await vi.advanceTimersByTimeAsync(10);
    expect(knownPath("road", A, B)).not.toBeNull();
  });
});
