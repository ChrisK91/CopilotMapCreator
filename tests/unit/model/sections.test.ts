import { describe, expect, it } from "vitest";
import { buildTimeline } from "../../../src/model/clock";
import { chapters, videoMarkers } from "../../../src/model/markers";
import { cutCandidates, partTeam, partTitle, videoParts } from "../../../src/model/parts";
import { createTeam, readProject, serializeProject } from "../../../src/model/project";
import { canStartSection, joinSection, moveSection, renameSection, sectionsOf, setSectionTitle, startSection, tidyMessage, tidySections, titleCardAt, titleCards, TITLE_SECONDS } from "../../../src/model/sections";
import { straightTrip } from "../../fixtures/trip";

/** A trip of five stops, "Stop 1".."Stop 5". */
const trip = () => straightTrip([5, 5, 5, 5]);
const roundTrip = (project: ReturnType<typeof trip>["project"]) => readProject(JSON.parse(JSON.stringify(serializeProject(project))));

describe("sections", () => {
  it("a cut is a section only when the person made it as one; the first section has no cut", () => {
    const { project } = trip();
    project.video.cuts = [project.stops[1].id]; // an automatic cut
    expect(sectionsOf(project)).toEqual([]);
    expect(startSection(project, project.stops[3].id)).toBe(true);
    renameSection(project, "start", "Coast");
    renameSection(project, project.stops[3].id, "  Mountains and lakes  ");
    const sections = sectionsOf(project);
    expect(sections.map((s) => [s.key === "start" ? "start" : "cut", s.name, s.number, s.from, s.to])).toEqual([
      ["start", "Coast", 1, 0, 3], ["cut", "Mountains and lakes", 2, 3, 4],
    ]);
    // Turning an automatic cut into a section keeps it a single cut.
    expect(startSection(project, project.stops[1].id)).toBe(true);
    expect(project.video.cuts.filter((id) => id === project.stops[1].id)).toHaveLength(1);
  });

  it("starts only at visible stops in between, and joins, moves and renames", () => {
    const { project } = trip();
    project.stops[2].showMarker = false;
    expect(canStartSection(project, project.stops[2].id)).toBe(false); // a bend point
    expect(canStartSection(project, project.stops[0].id)).toBe(false); // the first stop
    expect(canStartSection(project, project.stops[4].id)).toBe(false); // the last stop
    project.video.cuts = [project.stops[1].id];
    expect(canStartSection(project, project.stops[1].id)).toBe(true); // an automatic cut can become a section
    startSection(project, project.stops[1].id);
    expect(canStartSection(project, project.stops[1].id)).toBe(false); // one begins here already
    joinSection(project, project.stops[1].id);
    expect(startSection(project, project.stops[1].id)).toBe(true);
    renameSection(project, project.stops[1].id, "A");
    // One stop later skips the bend point: Stop 4.
    expect(moveSection(project, project.stops[1].id, 1)).toBe(true);
    expect(project.video.cuts).toEqual([project.stops[3].id]);
    expect(project.video.sections[project.stops[3].id]).toEqual({ name: "A" });
    expect(project.video.sections[project.stops[1].id]).toBeUndefined();
    expect(moveSection(project, project.stops[3].id, 1)).toBe(false); // the last stop is no place
    expect(joinSection(project, "start")).toBe("");
    expect(joinSection(project, project.stops[3].id)).toBe("A");
    expect(project.video.cuts).toEqual([]);
    expect(project.video.sections).toEqual({});
  });

  it("parts are named after their sections, else by where they go", () => {
    const { project, routes, paths } = trip();
    startSection(project, project.stops[2].id);
    renameSection(project, project.stops[2].id, "Castles");
    const parts = videoParts(project, routes, paths);
    expect(parts.map((p) => [p.key === "start" ? "start" : "cut", p.name])).toEqual([["start", ""], ["cut", "Castles"]]);
    expect(parts.map(partTitle)).toEqual(["Stop 1 → Stop 3", "Castles"]);
  });

  it("the cuts belong to the chosen team, never to the followed one", () => {
    const { project, team } = trip();
    const second = createTeam(1);
    second.stopIds = [...team.stopIds];
    second.legs = team.legs.map((leg) => structuredClone(leg));
    project.teams.push(second);
    project.video.follow = second.id;
    expect(partTeam(project)).toBe(team);
    project.video.sectionTeam = second.id;
    expect(partTeam(project)).toBe(second);
  });

  it("tidy: a cut on a stop that is gone, or that became the first or last, is dropped with its name", () => {
    const { project, team } = trip();
    startSection(project, project.stops[1].id);
    startSection(project, project.stops[2].id);
    renameSection(project, project.stops[1].id, "One");
    renameSection(project, project.stops[2].id, "Two");
    // Stop 2 is removed from the trip and the trip ends at Stop 3, which was a cut.
    const [first, , third] = project.stops;
    team.stopIds = [first.id, third.id];
    team.legs = team.legs.slice(0, 1);
    project.stops = [first, third];
    const result = tidySections(project);
    expect(result).toMatchObject({ moved: 0, dropped: 2, lost: ["One", "Two"] });
    expect(project.video.cuts).toEqual([]);
    expect(project.video.sections).toEqual({});
    expect(tidyMessage(result)).toBe("2 part cuts (One, Two) had no stop to sit on and were removed.");
  });

  it("tidy: a section on a bend point goes to the end of the joined leg and keeps its name; another team's stop is kept and counted", () => {
    const { project } = trip();
    startSection(project, project.stops[1].id);
    renameSection(project, project.stops[1].id, "Hills");
    project.stops[1].showMarker = false;
    expect(tidySections(project)).toMatchObject({ moved: 1, dropped: 0 });
    expect(project.video.cuts).toEqual([project.stops[2].id]);
    expect(project.video.sections[project.stops[2].id]).toEqual({ name: "Hills" });
    expect(cutCandidates(project).map((c) => c.stop.name)).toEqual(["Stop 3", "Stop 4"]);
    // A cut on a stop only another team visits is kept but makes no part.
    const lone = { id: "lone", name: "Elsewhere", lat: 51, lng: 9, label: "", showMarker: true, image: null, photos: [] };
    project.stops.push(lone);
    project.video.cuts.push("lone");
    expect(tidySections(project)).toMatchObject({ ignored: 1, dropped: 0 });
    expect(project.video.cuts).toContain("lone");
  });

  it("files keep sections: names follow the new stop ids, and old files keep their cuts with the team that was followed", () => {
    const { project, team } = trip();
    startSection(project, project.stops[2].id);
    renameSection(project, "start", "Opening act");
    renameSection(project, project.stops[2].id, "Finale");
    const opened = roundTrip(project);
    expect(opened.video.cuts).toEqual([opened.stops[2].id]);
    expect(opened.video.sections).toEqual({ start: { name: "Opening act" }, [opened.stops[2].id]: { name: "Finale" } });
    expect(sectionsOf(opened).map((s) => s.name)).toEqual(["Opening act", "Finale"]);

    // A file from before: cuts, no sections, and the camera followed the second team.
    const second = createTeam(1);
    second.stopIds = [...team.stopIds];
    second.legs = team.legs.map((leg) => structuredClone(leg));
    project.teams.push(second);
    project.video.cuts = [project.stops[2].id];
    project.video.sections = {};
    project.video.follow = second.id;
    const raw = JSON.parse(JSON.stringify(serializeProject(project)));
    delete raw.video.sections;
    delete raw.video.sectionTeam;
    const old = readProject(raw);
    expect(old.video.sectionTeam).toBe(second.id);
    expect(old.video.cuts).toHaveLength(1);
    expect(old.video.sections).toEqual({});
  });

  it("named sections are the chapters of the video; without names the arrivals are", () => {
    const { project, routes, paths } = straightTrip([30, 30, 30, 30]);
    project.video.outro = 3;
    const chaptersOf = () => {
      const timeline = buildTimeline(project, routes, paths);
      return chapters(project, videoMarkers(project, timeline, { part: null, from: 0, to: timeline.duration }), timeline.duration)?.trim().split("\n");
    };
    expect(chaptersOf()).toEqual(["0:00 Opening", "0:30 Stop 2", "1:00 Stop 3", "1:30 Stop 4"]);
    startSection(project, project.stops[1].id);
    startSection(project, project.stops[2].id);
    // Sections without names are no chapters: the arrivals stay.
    expect(chaptersOf()).toHaveLength(4);
    renameSection(project, "start", "Coast");
    renameSection(project, project.stops[1].id, "Hills");
    renameSection(project, project.stops[2].id, "Lakes");
    expect(chaptersOf()).toEqual(["0:00 Coast", "0:30 Hills", "1:00 Lakes"]);
  });
});

describe("title cards", () => {
  it("are off until a section asks, play as the team leaves, one at a time", () => {
    const { project, routes, paths } = trip();
    startSection(project, project.stops[2].id);
    renameSection(project, project.stops[2].id, "Mountains");
    const timeline = buildTimeline(project, routes, paths);
    expect(titleCards(project, timeline)).toEqual([]);
    setSectionTitle(project, project.stops[2].id, true);
    renameSection(project, project.stops[2].id, "Peaks"); // a rename keeps the switch
    const cards = titleCards(project, timeline);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ kicker: "Section 2 of 2", name: "Peaks" });
    expect(titleCardAt(cards, cards[0].at - 0.1)).toBeNull();
    expect(titleCardAt(cards, cards[0].at + 1)?.opacity).toBe(1);
    expect(titleCardAt(cards, cards[0].at + TITLE_SECONDS + 0.1)).toBeNull();
    setSectionTitle(project, project.stops[2].id, false);
    expect(titleCards(project, timeline)).toEqual([]);
    // Without a name the route is the title, not the number the kicker already says.
    setSectionTitle(project, "start", true);
    expect(titleCards(project, timeline)[0]).toMatchObject({ kicker: "Section 1 of 2", name: "Stop 1 → Stop 3", route: "" });
  });
});
