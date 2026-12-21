import { describe, expect, it } from "vitest";
import { applyPlan, matchPlan, planSummary, readPlan, writePlan } from "../../../src/model/planText";
import { renameSection, sectionsOf, startSection } from "../../../src/model/sections";
import { straightTrip } from "../../fixtures/trip";

const trip = () => straightTrip([5, 5, 5, 5]);
/** Applies text to the trip's first team the way the dialog does; new lines get a made-up place. */
function apply(project: ReturnType<typeof trip>["project"], text: string, mode: "replace" | "add" = "replace") {
  const team = project.teams[0];
  const slots = matchPlan(project, team, readPlan(text), mode);
  const places = new Map<number, { name: string; lat: number; lng: number }>();
  slots.forEach((slot, i) => { if (!slot.stop || slot.renamed) places.set(i, { name: slot.entry.name, lat: 40 + i, lng: 10 + i }); });
  return { slots, result: applyPlan(project, team, slots, places, mode) };
}

describe("trip as text", () => {
  it("writes one stop per line with the leg into it, labels and sections, and reads it back unchanged", () => {
    const { project } = trip();
    project.teams[0].legs.forEach((leg) => { leg.autoDuration = true; });
    project.teams[0].legs[1].mode = "rail";
    project.teams[0].legs[1].duration = 9; project.teams[0].legs[1].autoDuration = false; project.teams[0].legs[1].hold = 2;
    project.stops[3].label = "Day 2";
    startSection(project, project.stops[2].id);
    renameSection(project, "start", "Coast");
    renameSection(project, project.stops[2].id, "Mountains");
    const text = writePlan(project, project.teams[0]);
    expect(text.split("\n")).toEqual(["## Coast", "Stop 1", "Stop 2 · road", "## Mountains", "Stop 3 · rail 9s pause 2s", "Stop 4 · road", "| Day 2", "Stop 5 · road"]);
    // Applying the very same text changes nothing: the same stops, legs and sections.
    const before = JSON.stringify(project);
    const { result } = apply(project, text);
    expect(result).toMatchObject({ added: 0, removed: 0, legsReset: 0 });
    expect(JSON.parse(JSON.stringify(project))).toEqual(JSON.parse(before));
  });

  it("keeps a stop's settings when its line is renamed or moved; new lines are new stops; missing lines go", () => {
    const { project } = trip();
    const [a, b, c, d, e] = project.stops.map((stop) => stop.id);
    project.teams[0].legs[2].easing = "linear";
    const keptLeg = project.teams[0].legs[2];
    project.stops[2].photos = [] as never;
    const text = "Stop 1\nStop 2\nStop three\nStop 4\nBrand new\nStop 5\nStop 1";
    const slots = matchPlan(project, project.teams[0], readPlan(text), "replace");
    expect(slots.map((s) => s.stop?.id ?? null)).toEqual([a, b, c, d, null, e, null]);
    expect(slots[2].renamed).toBe(true);
    const summary = planSummary(project, project.teams[0], slots);
    expect(summary).toMatchObject({ kept: 5, added: 2, removed: 0, renamed: 1 });
    const { result } = apply(project, text);
    expect(result.added).toBe(2);
    expect(project.teams[0].stopIds).toHaveLength(7);
    // The leg between two stops that stayed neighbours is the very same leg.
    expect(project.teams[0].legs).toContain(keptLeg);
    // A stop taken out of the text goes, and the legs round it are made new.
    const { result: second } = apply(project, "Stop 1\nStop 2\nStop 4");
    expect(second.removed).toBeGreaterThan(0);
    expect(project.teams[0].stopIds).toHaveLength(3);
    expect(project.teams[0].legs).toHaveLength(2);
  });

  it("a round trip to the same place keeps each stop in its own place", () => {
    const { project } = trip();
    project.stops[4].name = project.stops[0].name = "Berlin";
    const ids = project.teams[0].stopIds.slice();
    const { slots } = apply(project, writePlan(project, project.teams[0]));
    expect(slots.map((s) => s.stop?.id)).toEqual(ids);
  });

  it("sections in the text replace the sections; add mode keeps them and may start new ones", () => {
    const { project } = trip();
    startSection(project, project.stops[2].id);
    renameSection(project, project.stops[2].id, "Old");
    apply(project, "## Cities\nStop 1\nStop 2\n## Hills\nStop 3\nStop 4\nStop 5");
    expect(sectionsOf(project).map((s) => s.name)).toEqual(["Cities", "Hills"]);
    // Text without a `##` line removes the sections: the text is the whole trip.
    apply(project, "Stop 1\nStop 2\nStop 3\nStop 4\nStop 5");
    expect(sectionsOf(project)).toEqual([]);
    expect(project.video.sections).toEqual({});
    // Add: what is there stays, the new lines come after it.
    startSection(project, project.stops[1].id);
    renameSection(project, project.stops[1].id, "Kept");
    apply(project, "## More\nVienna\nPrague", "add");
    expect(project.teams[0].stopIds).toHaveLength(7);
    expect(sectionsOf(project).map((s) => s.name)).toEqual(["", "Kept", "More"]);
  });

  it("hidden stops are written with ~ and come back as hidden stops", () => {
    const { project } = trip();
    project.stops[2].showMarker = false;
    const text = writePlan(project, project.teams[0]);
    expect(text).toContain("~ Stop 3");
    const before = JSON.stringify(project);
    apply(project, text);
    expect(JSON.parse(JSON.stringify(project))).toEqual(JSON.parse(before));
  });
});
