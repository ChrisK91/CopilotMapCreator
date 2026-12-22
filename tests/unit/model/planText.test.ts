import { describe, expect, it } from "vitest";
import { applyPlan, matchPlan, planSummary, readPlan, writePlan } from "../../../src/model/planText";
import { readProject } from "../../../src/model/project";
import { renameSection, sectionsOf, setSectionTitle, startSection } from "../../../src/model/sections";
import { straightTrip } from "../../fixtures/trip";

const trip = () => straightTrip([5, 5, 5, 5]);
/** Applies text to the trip's first team the way the dialog does; new lines get a made-up place. */
function apply(project: ReturnType<typeof trip>["project"], text: string, mode: "replace" | "add" = "replace") {
  const team = project.teams[0];
  const slots = matchPlan(project, team, readPlan(text), mode);
  const places = new Map<number, { name: string; lat: number; lng: number }>();
  slots.forEach((slot, i) => { if (!slot.stop || slot.renamed) places.set(i, { name: slot.entry.name, lat: 40 + i / 10, lng: 10 + i }); });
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
    const { result, slots } = apply(project, text);
    // The check counts the legs whose mode, seconds or pause the text changes.
    expect(planSummary(project, project.teams[0], slots).legs).toBe(0);
    const edited = matchPlan(project, project.teams[0], readPlan(text.replace("rail 9s pause 2s", "rail 9s").replace("Stop 2 · road", "Stop 2 · bike")), "replace");
    expect(planSummary(project, project.teams[0], edited).legs).toBe(2);
    // Per stop: what changes about it, nothing for one that stays as it is.
    const changes = (next: string) => planSummary(project, project.teams[0], matchPlan(project, project.teams[0], readPlan(next), "replace")).changes;
    expect(changes(text)).toEqual([[], [], [], [], []]);
    expect(changes(text.replace("## Mountains\n", "").replace("Day 2", "Day 3").replace("Stop 2 · road", "Stop 2 · bike")))
      .toEqual([[], ["its leg changes"], ["no section starts here any more"], ["a new label"], []]);
    expect(changes("## Coast\nStop 1\n## Mountains\nStop 3 · rail 9s pause 2s\nStop 4 · road\n| Day 2\nStop 2\nStop 5"))
      .toEqual([[], ["a new leg into it"], [], ["in another place in the order", "a new leg into it"], ["a new leg into it"]]);
    expect(result).toMatchObject({ added: 0, removed: 0, legsReset: 0 });
    expect(JSON.parse(JSON.stringify(project))).toEqual(JSON.parse(before));
    // The first section begins by itself: without a name it needs no line, except to keep its title card.
    renameSection(project, "start", "");
    expect(writePlan(project, project.teams[0]).split("\n")[0]).toBe("Stop 1");
    setSectionTitle(project, "start", true);
    expect(writePlan(project, project.teams[0]).split("\n")[0]).toBe("##");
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

  it("a line that moved takes its stop along; legs that lose settings are named before anything is applied", () => {
    const { project } = trip();
    const team = project.teams[0];
    const [a, b, c, d, e] = team.stopIds;
    project.stops[2].image = "data:image/png;base64,x";
    team.legs[2].waits = [{ at: 0.5, seconds: 2, note: "" }];
    const text = "Stop 1\nStop 2\nStop 4\nStop 3\nStop 5";
    const slots = matchPlan(project, team, readPlan(text), "replace");
    expect(planSummary(project, team, slots)).toMatchObject({ kept: 5, added: 0, removed: 0, moved: 1, lostLegs: ["Stop 3 → Stop 4 (1 wait)"] });
    apply(project, text);
    expect(team.stopIds).toEqual([a, b, d, c, e]);
    expect(project.stops.find((stop) => stop.id === c)?.image).toBeTruthy();
    // A new line whose place wasn't found is skipped, so the leg it would have split stays.
    const unfound = matchPlan(project, team, readPlan("Stop 1\nNowhere\nStop 2\nStop 4\nStop 3\nStop 5"), "replace");
    team.legs[0].event = "Start!";
    expect(planSummary(project, team, unfound, "replace", () => false).lostLegs).toEqual([]);
    expect(planSummary(project, team, unfound).lostLegs).toEqual(["Stop 1 → Stop 2 (an event)"]);
  });

  it("replace takes the text at its word: no pause, automatic seconds, one mode along bend points", () => {
    const { project } = trip();
    const { stops, teams: [team] } = project;
    stops[2].showMarker = false;
    stops[2].label = "Pass";
    team.legs[0].hold = 3;
    team.legs[1].color = team.legs[2].color = "#123456";
    apply(project, "Stop 1\nStop 2 · road\n~ Stop 3\nStop 4 · rail 5s\nStop 5 · road 5s");
    expect(team.legs[0]).toMatchObject({ hold: 0, autoDuration: true });
    expect(team.legs.map((leg) => leg.mode)).toEqual(["road", "rail", "rail", "road"]);
    expect(team.legs[1].color).toBe("#123456");
    expect(stops[2].label).toBe("Pass");
  });

  it("a trip never gets more stops or sections than a file can hold", () => {
    const { project } = trip();
    const team = project.teams[0];
    const text = Array.from({ length: 120 }, (_, i) => `## Day ${i + 2}\nNew ${i}`).join("\n");
    const entries = readPlan(text);
    const summary = planSummary(project, team, matchPlan(project, team, entries, "add"), "add", () => true, entries.unused);
    expect(summary).toMatchObject({ added: 95, noRoom: 25 });
    apply(project, text, "add");
    const reopened = readProject(JSON.parse(JSON.stringify({ ...project, format: "waypoint-slop-project", version: 3 })));
    expect(reopened.stops).toHaveLength(100);
    expect(sectionsOf(reopened).map((s) => s.name)).toEqual(sectionsOf(project).map((s) => s.name));
    expect(summary.lostSections).toHaveLength(120 - (sectionsOf(project).length - 1));
  });

  it("a section goes on to the next stop it can start at, keeps its title card when its line moves, and is named when it can't start", () => {
    const { project } = trip();
    const team = project.teams[0];
    project.stops[1].showMarker = false;
    startSection(project, project.stops[2].id);
    renameSection(project, project.stops[2].id, "Hills");
    setSectionTitle(project, project.stops[2].id, true);
    apply(project, "## Cities\nStop 1\n~ Stop 2\nStop 3\n## Hills\nStop 4\nStop 5");
    expect(sectionsOf(project).map((s) => [s.name, s.from, s.title])).toEqual([["Cities", 0, false], ["Hills", 3, true]]);
    const entries = readPlan("Stop 1\n## Hills\n~ Stop 2\nStop 3\nStop 4\n## Last\nStop 5\n## After");
    expect(planSummary(project, team, matchPlan(project, team, entries, "replace"), "replace", () => true, entries.unused).lostSections.sort()).toEqual(["After", "Last"]);
    apply(project, "Stop 1\n## Hills\n~ Stop 2\nStop 3\nStop 4\nStop 5");
    expect(sectionsOf(project).map((s) => [s.name, s.from])).toEqual([["", 0], ["Hills", 2]]);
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
