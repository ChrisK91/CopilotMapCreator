import { describe, expect, it } from "vitest";
import { autoCuts, cutCandidates, partDuration, samePart, videoParts } from "../../../src/model/parts";
import { tidySections } from "../../../src/model/sections";
import { straightTrip } from "../../fixtures/trip";

describe("parts", () => {
  it("without cuts the whole trip is one part, with its opening and ending around it", () => {
    const { project, routes, paths } = straightTrip([5, 5, 5]);
    project.video.intro = 2;
    project.video.outro = 3;
    const parts = videoParts(project, routes, paths);
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatchObject({ index: 0, count: 1, start: 2, end: 17, from: "Stop 1", to: "Stop 4", lastLeg: null });
  });

  it("cuts go on the stops in between only, and each part is a window of the timeline", () => {
    const { project, routes, paths } = straightTrip([5, 5, 5]);
    expect(cutCandidates(project).map((c) => c.stop.name)).toEqual(["Stop 2", "Stop 3"]);
    project.video.cuts = [project.stops[1].id, project.stops[2].id, project.stops[0].id /* the first stop: ignored */];
    const parts = videoParts(project, routes, paths);
    expect(parts.map((p) => [p.start, p.end].map((x) => Math.round(x * 1000) / 1000))).toEqual([[0, 5], [5, 10], [10, 15]]);
    expect(parts.map((p) => `${p.from}→${p.to}`)).toEqual(["Stop 1→Stop 2", "Stop 2→Stop 3", "Stop 3→Stop 4"]);
    expect(parts.map((p) => p.lastLeg)).toEqual([0, 1, null]);
    expect(parts.every((p) => p.count === 3)).toBe(true);
  });

  it("after a change the same part is the one from the same stop, also when undo gave the stops new ids", () => {
    const { project, routes, paths } = straightTrip([5, 5, 5, 5]);
    const [, second, third, fourth] = project.stops.map((stop) => stop.id);
    const cut = (...cuts: string[]) => { project.video.cuts = cuts; return videoParts(project, routes, paths); };
    const parts = cut(second, fourth);
    expect(samePart(parts[2], cut(fourth))?.index).toBe(1);
    expect(samePart(parts[2], cut(second))).toBeNull();
    expect(samePart(parts[1], cut(third, fourth))).toBeNull();
    const renewed = cut(second, fourth).map((part) => ({ ...part, key: `new ${part.key}` }));
    expect(samePart(parts[1], renewed)?.index).toBe(1);
  });

  it("a bend point is no place for a cut: it isn't offered, and a cut that ends up there moves to the end of the joined leg", () => {
    const { project } = straightTrip([5, 5, 5, 5]);
    // Stops 1..5: stop 3 becomes a bend point; the cut sat on it.
    project.stops[2].showMarker = false;
    expect(cutCandidates(project).map((c) => c.stop.name)).toEqual(["Stop 2", "Stop 4"]);
    project.video.cuts = [project.stops[2].id];
    expect(tidySections(project)).toMatchObject({ moved: 1, dropped: 0 });
    expect(project.video.cuts).toEqual([project.stops[3].id]);
    // Nothing to tidy the second time.
    expect(tidySections(project)).toMatchObject({ moved: 0, dropped: 0 });
  });

  it("a cut on a bend point is dropped when a cut already sits at the end of its joined leg, or none can", () => {
    const { project } = straightTrip([5, 5, 5]);
    project.stops[1].showMarker = false;
    project.video.cuts = [project.stops[1].id, project.stops[2].id];
    expect(tidySections(project)).toMatchObject({ moved: 0, dropped: 1 });
    expect(project.video.cuts).toEqual([project.stops[2].id]);
    // Joined all the way to the last stop: no visible stop left to move to.
    project.stops[2].showMarker = false;
    project.video.cuts = [project.stops[1].id];
    expect(tidySections(project)).toMatchObject({ moved: 0, dropped: 1 });
    expect(project.video.cuts).toEqual([]);
  });

  it("a part's own opening and ending count towards its length when they are on", () => {
    const { project, routes, paths } = straightTrip([5, 5]);
    project.video.intro = 2;
    project.video.outro = 2;
    project.video.cuts = [project.stops[1].id];
    project.video.partIntro = true;
    project.video.partOutro = false;
    const [first] = videoParts(project, routes, paths);
    expect(partDuration(project, first)).toBeCloseTo(2 + 5, 6);
  });

  it("a cut at a stop where the marker pauses leaves after the pause (the departure)", () => {
    const { project, team, routes, paths } = straightTrip([5, 5]);
    team.legs[0].hold = 3;
    project.video.cuts = [project.stops[1].id];
    const parts = videoParts(project, routes, paths);
    expect(parts[0].end).toBeCloseTo(8, 3);
  });

  it("splits automatically at the last stop that still fits in a part", () => {
    const { project, routes, paths } = straightTrip([5, 5, 5]);
    project.video.intro = 0;
    project.video.outro = 0;
    project.video.partIntro = false;
    project.video.partOutro = false;
    expect(autoCuts(project, routes, paths, 60)).toEqual([]);
    expect(autoCuts(project, routes, paths, 10.5)).toEqual([project.stops[2].id]);
    expect(autoCuts(project, routes, paths, 5.5).length).toBe(2); // one leg per part
  });
});
