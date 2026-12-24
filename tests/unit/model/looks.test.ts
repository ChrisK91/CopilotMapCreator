import { describe, expect, it } from "vitest";
import { buildTimeline } from "../../../src/model/clock";
import { MAIN_LOOK, MAX_LOOKS, addLook, hiddenLook, nightTimes, removeLook } from "../../../src/model/looks";
import { defaultLeg } from "../../../src/model/modes";
import { createTeam, lostLooks, readProject, serializeProject } from "../../../src/model/project";
import { videoParts } from "../../../src/model/parts";
import { syncRun } from "../../../src/model/runs";
import { themeFromPreset } from "../../../src/model/themes";
import { dropUntouched, hiddenWords } from "../../../src/view/lookField";
import { momentWords } from "../../../src/view/timelineMarks";
import { straightTrip } from "../../fixtures/trip";
import { trip } from "../helpers/frames";

/** Legs of 4 s each with these looks ("rail", "satellite" or null: the video's), after an opening of 1 s. */
function looksTrip(looks: (string | null)[], ending = 0) {
  const { project, team } = straightTrip(looks.map(() => 4));
  project.video.intro = 1;
  project.video.outro = ending;
  project.looks = ["rail", "satellite"].map((id) => ({ id, name: id, theme: themeFromPreset(id) }));
  team.legs.forEach((leg, i) => { leg.look = looks[i]; });
  return { project, team };
}

describe("a look for a leg", () => {
  it("fades in as the leg starts, stays for the next leg with the same look and goes back; names change over in the middle", () => {
    const { project, team } = looksTrip([null, "rail", "rail", null]);
    const { frame, sweep, duration } = trip(project);
    const share = (at: number) => frame(at).look!.shares;
    expect([0, 1, 5, 6.5, 9, 13, 14.5].map((at) => share(at)[1])).toEqual([0, 0, 0, 1, 1, 1, 0]);
    expect(share(5.75)).toEqual([0.5, 0.5]);
    // Only looks that are used are in the style.
    expect(share(0)).toHaveLength(2);
    for (const { frame: { look } } of sweep(0, duration, 0.05)) for (const all of [look!.shares, look!.names]) expect(all.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
    expect(frame(5.3).look!.names).toEqual([1, 0]);
    expect(frame(6.2).look!.names).toEqual([0, 1]);
    // Its tiles may load a moment before, not all the time.
    expect([1, 3.5, 6, 12, 15].map((at) => frame(at).look!.soon[1])).toEqual([false, true, true, true, false]);
    // A leg's own seconds, curve and start; what it doesn't say is the video's.
    project.video.lookChange.curve = "linear";
    team.legs[1].lookChange = { seconds: 2, offset: -1 };
    expect([4, 4.5, 5, 6].map((at) => share(at)[1])).toEqual([0, 0.25, 0.5, 1]);
    team.legs[1].lookChange = { seconds: 0 };
    expect([4.99, 5].map((at) => share(at)[1])).toEqual([0, 1]);
  });

  it("the first leg's look is there from the start without an opening; an ending can have its own, or the video's", () => {
    const { project } = looksTrip(["rail", "rail"], 3);
    expect(trip(project).frame(0).look!.shares).toEqual([1, 0]);
    project.video.intro = 0;
    expect(trip(project).frame(0).look!.shares).toEqual([0, 1]);
    expect(trip(project).frame(11).look!.shares).toEqual([0, 1]);
    project.video.endLook = MAIN_LOOK;
    expect([8, 11].map((at) => trip(project).frame(at).look!.shares[0])).toEqual([0, 1]);
    project.video.endLook = "satellite";
    expect(trip(project).frame(11).look!.shares).toEqual([0, 0, 1]);
    expect(trip(project).frame(8.75).look!.shares[2]).toBe(0.5);
  });

  it("a change during another starts from what shows: no step is large", () => {
    const { project, team } = looksTrip([null, "rail", "satellite", null], 2);
    for (const leg of team.legs) leg.duration = 0.6;
    project.video.endLook = "rail";
    const { sweep, duration } = trip(project);
    const all = sweep(0, duration, 0.02).map(({ frame }) => frame.look!.shares);
    for (let i = 1; i < all.length; i += 1) all[i].forEach((share, k) => expect(Math.abs(share - all[i - 1][k])).toBeLessThan(0.06));
    expect(all.at(-1)).toEqual([0, 1, 0]);
  });

  it("a part shows what the whole video shows, and a change goes on in its ending", () => {
    const { project, team } = looksTrip([null, "rail", null], 2);
    project.video.cuts = [team.stopIds[2]];
    const { frame, routes, paths } = trip(project);
    const parts = videoParts(project, routes, paths);
    expect(parts).toHaveLength(2);
    const [first] = parts;
    for (const at of [5.2, 5.9, 8]) expect(frame(at - first.start + first.intro, first).look).toEqual(frame(at).look);
    // The next leg's look begins just before the part is over: it doesn't stand still halfway.
    team.legs[2].lookChange = { offset: -0.5 };
    const end = first.intro + first.end - first.start;
    expect(frame(end, first).look!.shares[0]).toBeGreaterThan(0);
    expect(frame(end + 1.5, first).look!.shares[0]).toBe(1);
  });

  it("follows the team the camera follows; everyone together: the video's look", () => {
    const { project, team } = looksTrip(["rail", "rail"]);
    const other = { ...createTeam(1), stopIds: [...team.stopIds], legs: team.stopIds.slice(1).map(() => ({ ...defaultLeg("rail", 4), hold: 0, autoDuration: false, look: "satellite" })) };
    project.teams.push(other);
    project.video.follow = "all";
    const at = (time: number) => trip(project).frame(time).look!.shares;
    expect(at(5)).toEqual([1, 0, 0]);
    project.video.follow = team.id;
    expect(at(5)).toEqual([0, 1, 0]);
    project.video.switches = [{ at: 5, follow: other.id }, { at: 7.5, follow: "all" }];
    expect([5, 5.75, 7, 9].map(at)).toEqual([[0, 1, 0], [0, 0.5, 0.5], [0, 0, 1], [1, 0, 0]]);
  });

  it("a video without them, or without a map, has one look; credits name what shows", () => {
    const { project } = looksTrip([null, "satellite"]);
    expect(trip(project).frame(1).overlay.attribution).toContain("EOX");
    project.video.layers = "key";
    expect(trip(project).frame(6).look).toBeNull();
    expect(trip(project).frame(6).overlay.attribution).not.toContain("EOX");
    const none = looksTrip([null, null]).project;
    // Behind the map: space around the globe; under a flat one its own land, for a pixel that tilted terrain misses at the top.
    none.video.view = "globe";
    expect(trip(none).frame(1)).toMatchObject({ look: null, space: none.theme.space });
    none.video.view = "flat";
    expect(trip(none).frame(1).space).toBe(none.theme.land);
  });
});

describe("a look at a moment", () => {
  type Trip = ReturnType<typeof looksTrip>["project"];
  const at = (project: Trip) => (time: number) => trip(project).frame(time).look!.shares;
  /** What the cards of the legs say. */
  const cards = (project: Trip, t = 0) => {
    const { paths, routes } = trip(project), timeline = buildTimeline(project, routes, paths);
    return project.teams[t].legs.map((_, i) => hiddenWords(hiddenLook(project, timeline, t, i, i), (time) => momentWords(timeline, time)));
  };

  it("a leg says when one covers its own look, all of it or a part, and only then", () => {
    const { project, team } = looksTrip([null, "rail", "rail", "satellite"], 2);
    const { video } = project;
    // Legs start at 1, 5, 9 and 13 s.
    expect(cards(project)).toEqual(["", "", "", ""]);
    video.lookMoments = [{ at: 4, look: "satellite", lookChange: null }, { at: 11, look: null, lookChange: null }];
    expect(cards(project)).toEqual(["", "Doesn't show: the map look from 0:04.0 on covers it (Video tab).", "Shows only in part: the map look from 0:04.0 on covers the rest (Video tab).", ""]);
    // The same look covers nothing, nor does one for a moment at the edge.
    video.lookMoments = [{ at: 5, look: "rail", lookChange: null }, { at: 12.8, look: "satellite", lookChange: null }];
    expect(cards(project)).toEqual(["", "", "", ""]);
    // The night and a moment together; the time of day beside the seconds on the trip clock.
    Object.assign(project.timing, { mode: "clock", scale: 1, skipQuiet: false });
    team.legs.forEach((leg, i) => Object.assign(leg, { depart: (18 + i * 4) * 60, arrive: (22 + i * 4) * 60 }));
    Object.assign(video.night, { on: true, look: "satellite" });
    video.lookMoments = [{ at: 7, look: MAIN_LOOK, lookChange: null }, { at: 8, look: null, lookChange: null }];
    expect(cards(project)[1]).toBe("Doesn't show: the night look and the map look from 0:07.0 (00:00) on cover it (Video tab).");
    // A leg nobody would see anyway: the camera is with everyone.
    project.teams.push({ ...structuredClone(team), id: "other" });
    video.follow = "all";
    expect(cards(project)).toEqual(["", "", "", ""]);
  });

  it("holds over the legs' looks until the next one, or until the legs' looks come back; the ending's own is over it", () => {
    const { project } = looksTrip([null, "rail", null, null], 2);
    project.video.lookMoments = [
      { at: 3, look: "satellite", lookChange: null }, { at: 7, look: null, lookChange: { seconds: 0 } },
      { at: 11, look: MAIN_LOOK, lookChange: null }, { at: 14, look: "satellite", lookChange: { seconds: 1, curve: "linear" } },
    ];
    // Leg 2 starts at 5 s with its own look: the moment's stays. Given back within the leg, the leg's shows.
    expect([2.9, 3.75, 4.6, 6, 6.9, 7, 8.9].map(at(project))).toEqual([[1, 0, 0], [0.5, 0, 0.5], [0, 0, 1], [0, 0, 1], [0, 0, 1], [0, 1, 0], [0, 1, 0]]);
    // The legs' changes go on after it; its own seconds and curve count.
    expect([12, 14.25, 15, 18.9].map(at(project))).toEqual([[1, 0, 0], [0.75, 0, 0.25], [0, 0, 1], [0, 0, 1]]);
    project.video.endLook = "rail";
    expect(at(project)(17.75)).toEqual([0, 0.5, 0.5]);
    // It also shows while the camera is with everyone.
    project.teams.push({ ...structuredClone(project.teams[0]), id: "other" });
    project.video.follow = "all";
    expect([6, 8].map(at(project))).toEqual([[0, 0, 1], [1, 0, 0]]);
  });

  it("night on the trip clock: 20:00 to 6:00 over the legs' looks and under a moment's; none that would only flash", () => {
    const { project, team } = looksTrip([null, "rail", null], 2);
    const night = project.video.night;
    Object.assign(night, { on: true, look: "satellite" });
    const plan = (...times: [number, number][]) => { team.legs.forEach((leg, i) => { [leg.depart, leg.arrive] = [times[i][0] * 60, times[i][1] * 60]; }); };
    Object.assign(project.timing, { mode: "seconds", scale: 1, skipQuiet: false });
    // Without the clock there is no night, and its look isn't loaded.
    expect(at(project)(3)).toHaveLength(2);
    project.timing.mode = "clock";
    plan([18, 23], [24, 32], [32, 36]);
    const nights = () => { const { paths, routes } = trip(project); return nightTimes(project, buildTimeline(project, routes, paths)); };
    // The opening takes 1 s, then an hour is a second: 20:00 is at 3 s, 6:00 at 13 s.
    expect(nights()).toEqual([{ from: 3, until: 13 }]);
    expect([2.9, 3.75, 8, 12.9, 14.6].map(at(project))).toEqual([[1, 0, 0], [0.5, 0, 0.5], [0, 0, 1], [0, 0, 1], [0, 1, 0]]);
    project.video.lookMoments = [{ at: 5, look: MAIN_LOOK, lookChange: null }, { at: 9, look: null, lookChange: null }];
    expect([4.9, 8, 11].map(at(project))).toEqual([[0, 0, 1], [1, 0, 0], [0, 0, 1]]);
    project.video.lookMoments = [];
    // A trip that begins and ends in the dark: the opening and the ending are too.
    plan([21, 22], [22, 23], [23, 27]);
    expect(nights()).toEqual([{ from: 0, until: 9 }]);
    expect([0, 8.9].map(at(project))).toEqual([[0, 0, 1], [0, 0, 1]]);
    Object.assign(night, { from: 22 * 60, until: 24 * 60 - 60 });
    expect(nights(), "an hour is too short to see").toEqual([]);
    // Two days: hurried through at night, the look would only flash.
    Object.assign(night, { from: 1200, until: 360 });
    plan([8, 12], [12, 18], [33, 40]);
    expect(nights()).toHaveLength(1);
    project.timing.skipQuiet = true;
    expect(nights()).toEqual([]);
  });
});

describe("looks in the project", () => {
  it("are saved and read, ids and all; unknown ones fall back and are counted; old files have none", () => {
    const { project, team } = looksTrip([null, "rail"]);
    team.legs[1].lookChange = { seconds: 4 };
    project.video.endLook = "satellite";
    project.video.lookMoments = [{ at: 3, look: "rail", lookChange: { seconds: 0 } }, { at: 5, look: null, lookChange: null }];
    project.video.night = { on: true, look: "satellite", from: 1300, until: 300 };
    const data = JSON.parse(JSON.stringify(serializeProject(project)));
    const again = readProject(data);
    expect(again.looks).toEqual(project.looks);
    expect(again.teams[0].legs[1]).toMatchObject({ look: "rail", lookChange: { seconds: 4 } });
    expect(again.video).toMatchObject({ endLook: "satellite", lookMoments: project.video.lookMoments, night: project.video.night });
    expect(lostLooks(data, again)).toBe(0);
    data.looks = data.looks.slice(0, 1).concat(data.looks[0], { id: MAIN_LOOK, theme: {} }, { id: "x" });
    data.teams[0].legs[0].look = "gone";
    // The moment stays, with the video's look; a night without its look is off.
    data.video.lookMoments = [{ at: 9, look: "gone" }, { at: "x" }, ...data.video.lookMoments];
    const mended = readProject(data);
    expect(mended.looks).toHaveLength(1);
    expect([mended.teams[0].legs[0].look, mended.video.endLook, lostLooks(data, mended)]).toEqual([null, null, 4]);
    expect(mended.video.lookMoments).toEqual([...project.video.lookMoments, { at: 9, look: MAIN_LOOK, lookChange: null }]);
    expect(mended.video.night).toMatchObject({ on: false, look: null });
    delete data.video.lookMoments; delete data.video.night;
    delete data.looks; delete data.video.lookChange; delete data.video.endLook;
    for (const leg of data.teams[0].legs) { delete leg.look; delete leg.lookChange; }
    expect(readProject(data)).toMatchObject({ looks: [], video: { lookChange: { seconds: 1.5, curve: "ease", offset: 0 }, endLook: null, lookMoments: [], night: { on: false, look: null, from: 1200, until: 360 } } });
  });

  it("four at most, the same one only once; a removed one leaves nothing behind", () => {
    const { project, team } = looksTrip([null, "rail"]);
    project.video.endLook = "rail";
    project.video.lookMoments = [{ at: 3, look: "rail", lookChange: null }];
    Object.assign(project.video.night, { on: true, look: "rail" });
    expect(addLook(project, "Again", themeFromPreset("rail"))!.id).toBe("rail");
    for (const id of ["dark", "outdoor", "mono"]) addLook(project, id, themeFromPreset(id));
    expect(project.looks).toHaveLength(MAX_LOOKS);
    expect(new Set(project.looks.map((look) => look.id)).size).toBe(MAX_LOOKS);
    removeLook(project, "rail");
    expect([team.legs[1].look, project.video.endLook, project.looks.length]).toEqual([null, null, MAX_LOOKS - 1]);
    expect([project.video.lookMoments[0].look, project.video.night.on]).toEqual([MAIN_LOOK, false]);
  });

  it("two in the same style have names of their own; one with a name given to it stays, also unused", () => {
    const { project } = looksTrip([null]);
    project.looks = [];
    const changed = { ...themeFromPreset("mono", project.theme.detail), land: "#123456" };
    expect([addLook(project, "Mono", changed)!.name, addLook(project, "Mono", themeFromPreset("mono", project.theme.detail))!.name]).toEqual(["Mono", "Mono 2"]);
    const tidy = () => { dropUntouched({ project: () => project, savedStyles: () => [] }); return project.looks.map((look) => look.name); };
    expect(tidy(), "a style as it is goes, a changed one stays").toEqual(["Mono"]);
    addLook(project, "Mono", themeFromPreset("mono", project.theme.detail))!.name = "Evening";
    expect(tidy()).toEqual(["Mono", "Evening"]);
  });

  it("belong to the whole way of legs joined at bend points", () => {
    const { project, team } = looksTrip(["rail", null, null]);
    project.stops[1].showMarker = false;
    team.legs[1].look = "satellite";
    team.legs[1].lookChange = { offset: 1 };
    syncRun(project, team, 1);
    expect(team.legs[0]).toMatchObject({ look: "satellite", lookChange: { offset: 1 } });
  });
});
