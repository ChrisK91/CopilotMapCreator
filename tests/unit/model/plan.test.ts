import { readPlan } from "../../../src/model/planText";
import { describe, expect, it } from "vitest";
import { ambiguous, commaList, formatStopLine, parseList, parseStopLine } from "../../../src/model/plan";

describe("trip text: one line is one stop", () => {
  it("separators: new lines, ;, arrows and spaced dashes; a comma only on its own", () => {
    expect(parseList("Berlin; Dresden → Prague -> Vienna - Salzburg\nMunich")?.map((l) => l.name)).toEqual(["Berlin", "Dresden", "Prague", "Vienna", "Salzburg", "Munich"]);
    expect(parseList("Neu-Ulm")).toBeNull();
    expect(parseList("Paris, Texas")).toBeNull();
    expect(commaList("Paris, Texas")?.map((l) => l.name)).toEqual(["Paris", "Texas"]);
  });
  it("modes, seconds and a pause follow `·` or `@` and belong to the leg into the stop", () => {
    expect(parseStopLine("Prague · rail")).toEqual({ name: "Prague", mode: "rail" });
    expect(parseStopLine("Prague @ train 6s pause 2s")).toEqual({ name: "Prague", mode: "rail", seconds: 6, pause: 2 });
    expect(parseStopLine("Vienna · ✈️ · 4 s · wait 2.5 s")).toEqual({ name: "Vienna", mode: "flight", seconds: 4, pause: 2.5 });
    expect(parseStopLine("Lake Como @ 8s")).toEqual({ name: "Lake Como", seconds: 8 });
  });
  it("a name that only looks like modifiers stays a name", () => {
    expect(parseStopLine("Café · Bar")).toEqual({ name: "Café · Bar" });
    expect(parseStopLine("Rail @ the station")).toEqual({ name: "Rail @ the station" });
    expect(parseStopLine("Prague · rail rail")).toEqual({ name: "Prague · rail rail" });
    expect(parseStopLine("Prague · 6s 7s")).toEqual({ name: "Prague · 6s 7s" });
    expect(parseStopLine("Prague · 9999s")).toEqual({ name: "Prague · 9999s" });
    expect(parseStopLine("· rail")).toEqual({ name: "· rail" });
    // A sign that belongs to the name doesn't hide the one before the mode.
    expect(parseStopLine("Paral·lel @ walk")).toEqual({ name: "Paral·lel", mode: "walk" });
  });
  it("seconds and pauses stay within what a saved trip can hold", () => {
    expect(parseStopLine("Prague · 0s pause 120s")).toEqual({ name: "Prague", seconds: 0.2, pause: 30 });
    expect(parseStopLine("Prague · 500s")).toEqual({ name: "Prague", seconds: 60 });
  });
  it("writes a line back the same way", () => {
    for (const text of ["Prague", "Prague · rail", "Prague · rail 6s pause 2s"]) {
      const line = parseStopLine(text.replace(" 6s pause 2s", " 6s pause 2s"));
      expect(parseStopLine(formatStopLine(line))).toEqual(line);
    }
  });
  it("is ambiguous only when the first two results share a name but lie far apart", () => {
    expect(ambiguous([{ name: "Springfield", lat: 39.78, lng: -89.65 }, { name: "Springfield", lat: 42.1, lng: -72.59 }])).toBe(true);
    expect(ambiguous([{ name: "Berlin", lat: 52.52, lng: 13.4 }, { name: "Berlin Hbf", lat: 52.525, lng: 13.369 }])).toBe(false);
    expect(ambiguous([{ name: "Berlin", lat: 52.52, lng: 13.4 }, { name: "Berlin", lat: 52.53, lng: 13.41 }])).toBe(false);
    expect(ambiguous([{ name: "Berlin", lat: 52.52, lng: 13.4 }])).toBe(false);
  });
});

it("a pasted list loses its bullets and numbers; one numbered name keeps its own", () => {
  expect(parseList("1. Berlin\n2) Dresden · rail\n- Prague\n• Vienna")?.map((line) => line.name)).toEqual(["Berlin", "Dresden", "Prague", "Vienna"]);
  expect(parseList("1. FC Köln Stadion; Bonn")?.[0].name).toBe("1. FC Köln Stadion");
  expect(readPlan("## South\n1. Berlin\n2. Prague").map((entry) => entry.name)).toEqual(["Berlin", "Prague"]);
});
