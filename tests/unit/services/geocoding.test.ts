import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Place } from "../../../src/services/geocoding";

let fetchMock: ReturnType<typeof vi.fn>;
async function load() {
  vi.resetModules();
  return import("../../../src/services/geocoding");
}
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const result = (extra: object) => ({ lat: "52.52", lon: "13.405", display_name: "Berlin, Germany", category: "place", type: "city", ...extra });

beforeEach(() => {
  vi.useFakeTimers();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const place = (name: string, kind: string, lat: number, lng: number): Place => ({ name, kind, lat, lng, context: "", parts: 0, bounds: null });

describe("foldResults", () => {
  it("folds entrances and platforms into the station they belong to", async () => {
    const { foldResults } = await load();
    const folded = foldResults([
      place("Hauptbahnhof", "Station", 52.525, 13.369),
      place("Eingang Nord", "Entrance", 52.5255, 13.3695),
      place("Gleis 1", "Platform", 52.5251, 13.3692),
      place("Hauptbahnhof", "Station", 52.525, 13.3691), // the same station again
    ]);
    expect(folded.map((p) => [p.name, p.parts])).toEqual([["Hauptbahnhof", 2]]);
  });
  it("keeps one of several parts of an unlisted station and a part with no hub nearby", async () => {
    const { foldResults } = await load();
    const folded = foldResults([place("Eingang A", "Entrance", 50, 8), place("Eingang B", "Entrance", 50.001, 8), place("Eingang C", "Entrance", 51, 9)]);
    expect(folded.map((p) => [p.name, p.parts])).toEqual([["Eingang A", 1], ["Eingang C", 0]]);
  });
  it("keeps same-named places that are far apart", async () => {
    const { foldResults } = await load();
    expect(foldResults([place("Neustadt", "City", 49, 8), place("Neustadt", "City", 53, 10)])).toHaveLength(2);
  });
});

describe("place search", () => {
  it("turns Nominatim results into places: kind, region and country, area", async () => {
    const { searchPlaces } = await load();
    fetchMock.mockResolvedValueOnce(answer([result({ name: "Berlin", display_name: "Berlin, Berlin, 10117, Germany", boundingbox: ["52.3", "52.7", "13.0", "13.8"] })]));
    const [berlin] = await searchPlaces("Berlin");
    expect(berlin).toMatchObject({ name: "Berlin", kind: "City", lat: 52.52, lng: 13.405, bounds: [52.3, 13.0, 52.7, 13.8] });
    expect(berlin.context).toBe("Berlin, Germany"); // no street numbers or postcodes
    expect(String(fetchMock.mock.calls[0][0])).toContain("nominatim.openstreetmap.org/search?q=Berlin");
  });

  it("drops results with impossible coordinates and says so when nothing is left", async () => {
    const { searchPlaces } = await load();
    fetchMock.mockResolvedValueOnce(answer([result({ lat: "95" })]));
    await expect(searchPlaces("Nowhere")).rejects.toThrow(/No place found for “Nowhere”/);
  });

  it("reports a service that is down", async () => {
    const { searchPlaces } = await load();
    fetchMock.mockResolvedValueOnce(answer({}, 503));
    await expect(searchPlaces("Berlin")).rejects.toThrow(/temporarily unavailable/);
  });

  it("an area it can't read is left out, not guessed", async () => {
    const { searchPlaces } = await load();
    fetchMock.mockResolvedValueOnce(answer([result({ boundingbox: ["a", "b", "c", "d"] })]));
    expect((await searchPlaces("Berlin"))[0].bounds).toBeNull();
  });

  it("searches run one after another, at least 1.1 s apart (the Nominatim policy)", async () => {
    const { searchPlaces } = await load();
    fetchMock.mockImplementation(async () => answer([result({ name: "Berlin" })]));
    const first = searchPlaces("Berlin");
    const second = searchPlaces("Berlin again");
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await Promise.all([first, second]);
  });

  it("a failed search does not block the next one", async () => {
    const { searchPlaces } = await load();
    fetchMock.mockResolvedValueOnce(answer({}, 500)).mockResolvedValueOnce(answer([result({ name: "Berlin" })]));
    const first = searchPlaces("x").catch((e) => e);
    const second = searchPlaces("Berlin");
    await vi.advanceTimersByTimeAsync(1200);
    expect(await first).toBeInstanceOf(Error);
    expect((await second)[0].name).toBe("Berlin");
  });
});

describe("naming a point on the map", () => {
  it("uses the nearest village, town or road", async () => {
    const { placeNameAt } = await load();
    fetchMock.mockResolvedValueOnce(answer({ address: { town: "Neu-Ulm", road: "Hauptstraße" } }));
    expect(await placeNameAt(48.39, 10.0)).toBe("Neu-Ulm");
  });
  it("is null when nothing useful comes back, never an error", async () => {
    const { placeNameAt } = await load();
    fetchMock.mockResolvedValueOnce(answer({ error: "Unable to geocode" }));
    expect(await placeNameAt(0, 0)).toBeNull();
    fetchMock.mockResolvedValueOnce(answer({}, 500));
    const next = placeNameAt(0, 0);
    await vi.advanceTimersByTimeAsync(1200);
    expect(await next).toBeNull();
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    const offline = placeNameAt(0, 0);
    await vi.advanceTimersByTimeAsync(1200);
    expect(await offline).toBeNull();
  });
});
