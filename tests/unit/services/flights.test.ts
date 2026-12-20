import { describe, expect, it } from "vitest";
import { airportPairIn, clearlyAirportCodes, flightNumberIn } from "../../../src/services/flights";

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
