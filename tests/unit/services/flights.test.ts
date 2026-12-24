import { afterEach, describe, expect, it, vi } from "vitest";
import { airportPairIn, clearlyAirportCodes, flightNumberIn, lookupAirport } from "../../../src/services/flights";

describe("flight numbers", () => {
  it("reads IATA and ICAO flight numbers in any case, with or without a space", () => {
    expect(flightNumberIn("LH400")).toBe("LH400");
    expect(flightNumberIn("lh 400")).toBe("LH400");
    expect(flightNumberIn("U2 1234")).toBe("U21234");
    expect(flightNumberIn("DLH400")).toBe("DLH400");
  });
  it("leaves places alone", () => {
    for (const query of ["Berlin", "Neu-Ulm", "Paris Gare du Nord", "A1"]) expect(flightNumberIn(query)).toBeNull();
  });
});

describe("airport pairs", () => {
  it("reads two codes joined by a dash, arrow or 'to'", () => {
    for (const query of ["FRA-JFK", "fra → jfk", "FRA to JFK", "fra->jfk", "FRA – JFK"]) expect(airportPairIn(query)).toEqual(["FRA", "JFK"]);
    expect(airportPairIn("Frankfurt")).toBeNull();
  });

  // Guard: "Neu-Ulm is a place, not two airport codes". It looks like a pair (NEU-ULM), so places are searched first.
  it("a town like Neu-Ulm is a place, not two airport codes", () => {
    expect(airportPairIn("Neu-Ulm")).not.toBeNull();
    expect(clearlyAirportCodes("Neu-Ulm")).toBe(false);
    expect(clearlyAirportCodes("Bad-Ems")).toBe(false);
  });

  it("clear code input counts as airports at once", () => {
    for (const query of ["FRA-JFK", "fra → jfk", "fra to jfk", "fra > jfk", "fra - jfk"]) expect(clearlyAirportCodes(query)).toBe(true);
  });

  it("text that is no pair is never clearly codes", () => {
    expect(clearlyAirportCodes("Berlin")).toBe(false);
    expect(clearlyAirportCodes("")).toBe(false);
  });
});

describe("airport by its code", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("matches the code Nominatim gives with the names, which it has to be asked for", async () => {
    const airport = (name: string, iata: string, lat: string) => ({ lat, lon: "8.57", name, display_name: `${name}, Germany`, category: "aeroway", type: "aerodrome", extratags: { aerodrome: "international" }, namedetails: { iata } });
    const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify([airport("Hahn", "HHN", "49.95"), airport("Frankfurt", "FRA", "50.03")])));
    vi.stubGlobal("fetch", fetchMock);
    expect(await lookupAirport("FRA")).toEqual({ code: "FRA", name: "Frankfurt", lat: 50.03, lng: 8.57 });
    expect(fetchMock.mock.calls[0][0]).toContain("namedetails=1");
  });
});
