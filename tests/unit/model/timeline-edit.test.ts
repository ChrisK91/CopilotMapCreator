import { describe, expect, it } from "vitest";
import { buildTimeline } from "../../../src/model/clock";
import { applyPace, fitLength } from "../../../src/model/pace";
import { openedTrip, Places, tripTimes } from "../../../src/model/places";
import { createTeam, readProject, serializeProject } from "../../../src/model/project";
import { Route } from "../../../src/model/Route";
import { autoLength, dragLength, edgeTime, lengthOf, lengthRange, lengthSnaps, setLength, stepLength, timingCopy, type LengthItem } from "../../../src/model/timelineEdit";
import type { LatLng, Project } from "../../../src/model/types";
import { straightTrip } from "../../fixtures/trip";

const leg = (index: number, team = 0): LengthItem => ({ kind: "leg", team, leg: index });
const seconds = (project: Project, team = 0) => project.teams[team].legs.map((item) => item.duration);

/** Legs of 4, 6, 5 and 3 s; the second and third are one run; a pause of 2 s after the first, opening 3 s, ending 2 s. */
function trip() {
  const trip = straightTrip([4, 6, 5, 3]);
  Object.assign(trip.project.video, { intro: 3, outro: 2 });
  trip.team.legs[0].hold = 2;
  trip.team.legs.forEach((item) => { item.autoDuration = true; });
  trip.project.stops[2].showMarker = false;
  return trip;
}
/** A second team that is 20 s under way, by hand. */
function race() {
  const race = trip();
  const other = createTeam(1);
  other.stopIds = [race.team.stopIds[0], race.team.stopIds[4]];
  other.legs = [{ ...structuredClone(race.team.legs[3]), duration: 24, autoDuration: false }];
  race.project.teams.push(other);
  race.paths.push([[[50, 8], [50, 12]]]);
  race.routes.push(new Route(race.paths[1]));
  return { ...race, other };
}
const timeline = (project: Project, routes: Route[], paths: LatLng[][][]) => buildTimeline(project, routes, paths);

describe("writing a length", () => {
  it.each<[string, LengthItem, number, number]>([
    ["leg", leg(0), 4, 7.3], ["leg with bend points", leg(1), 11, 17.4], ["pause", { kind: "pause", team: 0, leg: 0 }, 2, 0], ["opening", { kind: "opening" }, 3, 4.5], ["ending", { kind: "ending" }, 2, 6],
  ])("%s: the new value, only there, and back", (_, item, was, next) => {
    const { project, routes, paths } = trip();
    const before = timingCopy(project);
    const edge = edgeTime(project, timeline(project, routes, paths), item);
    expect(lengthOf(project, item)).toBe(was);
    expect(setLength(project, item, was), "the same value isn't a change").toBe(false);
    expect(project).toEqual(before);

    expect(setLength(project, item, next)).toBe(true);
    expect(lengthOf(project, item)).toBe(next);
    const after = timeline(project, routes, paths);
    expect(after.duration).toBeCloseTo(timeline(before, routes, paths).duration + next - was, 6);
    // The handle moves by as much; the ending's stays (the ending grows from there).
    expect(edgeTime(project, after, item)).toBeCloseTo(edge + (item.kind === "ending" ? 0 : next - was), 6);

    setLength(project, item, was);
    if (item.kind === "leg") {
      expect(project.teams[0].legs.map((other) => other.autoDuration)).toEqual(before.teams[0].legs.map((_, i) => (item.leg === 0 ? i !== 0 : i === 0 || i === 3)));
      autoLength(project, item);
    }
    expect(project).toEqual(before);
  });

  it("a run keeps its speed through the bend point: its parts share the seconds in proportion", () => {
    const { project } = trip();
    setLength(project, leg(2), 22);
    expect(seconds(project)).toEqual([4, 12, 10, 3]);
    // As short as it gets, no part disappears and the tenths still add up.
    Object.assign(project.teams[0].legs[1], { duration: 0.2 });
    Object.assign(project.teams[0].legs[2], { duration: 9 });
    setLength(project, leg(1), 0);
    expect(seconds(project)).toEqual([4, 0.2, 0.8, 3]);
  });

  it("stays within what a leg, a pause and the ends can be", () => {
    const { project } = trip();
    for (const [item, min, max] of [[leg(0), 1, 60], [leg(1), 1, 60], [{ kind: "pause", team: 0, leg: 0 }, 0, 30], [{ kind: "opening" }, 0, 10]] as [LengthItem, number, number][]) {
      expect(lengthRange(project, item)).toEqual({ min, max });
      setLength(project, item, -5);
      expect(lengthOf(project, item)).toBe(min);
      setLength(project, item, 500);
      expect(lengthOf(project, item)).toBe(max);
    }
  });

  it("keys step on the grid of half seconds, or by a tenth", () => {
    expect([stepLength(6.3, 1, false), stepLength(6.3, -1, false), stepLength(6.5, 1, false), stepLength(6.5, -1, false)]).toEqual([6.5, 6, 7, 6]);
    expect([stepLength(6.3, 1, true), stepLength(6.3, -1, true)]).toEqual([6.4, 6.2]);
  });

  it("a drag goes in half seconds and sticks to the play head and other teams' stops; with Alt neither", () => {
    const { project, routes, paths } = race();
    // The end of the first leg is at 7 s; the other team arrives at 27 s.
    const snaps = lengthSnaps(project, timeline(project, routes, paths), leg(0), 9.2);
    expect(snaps).toEqual([{ value: 6.2, what: "at the play head" }, { value: 24, what: "Team Blue reaches Stop 5" }].map((snap) => ({ ...snap, what: snap.what.replace("Team Blue", project.teams[1].name) })));
    const drag = (moved: number, fine = false) => dragLength({ min: 1, max: 60 }, 4, moved, { fine, snaps, reach: 0.2 }).value;
    expect([drag(1.3), drag(2.05), drag(2.45), drag(-9), drag(99)]).toEqual([5.5, 6.2, 6.5, 1, 60]);
    expect(drag(2.05, true)).toBe(6.1);
    expect(dragLength({ min: 1, max: 60 }, 6.3, 0.05, { fine: false, snaps: [], reach: 0.2 }).value, "back to where it was").toBe(6.3);
  });
});

describe("camera switches, map looks and map pictures keep their place when timing changes", () => {
  function placed() {
    const all = race();
    const { project, routes, paths, team, other } = all;
    project.video.follow = "all";
    // Halfway along the first leg, in the middle of its pause, and once the camera is on the other team.
    project.video.switches = [{ at: 5, follow: team.id }, { at: 8, follow: other.id }, { at: 15, follow: team.id }];
    // A look halfway along the first leg, and one while the camera is on the other team.
    project.video.lookMoments = [{ at: 5, look: null, lookChange: null }, { at: 14, look: "main", lookChange: null }];
    project.pictures = [{ id: "p", lat: 50, lng: 8, image: "", label: "", size: 1, appearAt: 0 }, { id: "q", lat: 50, lng: 8, image: "", label: "", size: 1, appearAt: 1.5 }];
    const places = new Places();
    const now = () => tripTimes(project, timeline(project, routes, paths));
    places.reset(now());
    const at = () => [...project.video.switches.map((item) => item.at), ...project.pictures.map((item) => item.appearAt)];
    return { ...all, places, now, at, follow: () => places.follow(project, now()) };
  }

  it("a longer leg takes along what is on it and after it, on its own team only", () => {
    const { project, at, follow } = placed();
    expect(follow()).toBe(false);
    setLength(project, leg(0), 8);
    expect(follow()).toBe(true);
    // The first is still halfway, the second in the middle of the pause; the third is on the other team's way.
    expect(at()).toEqual([7, 12, 15, 0, 1.5]);
    // Pause, opening and back again: exactly where they were.
    setLength(project, { kind: "pause", team: 0, leg: 0 }, 0);
    setLength(project, { kind: "opening" }, 6);
    follow();
    expect(at()).toEqual([10, 14, 18, 0, 3]);
    setLength(project, { kind: "pause", team: 0, leg: 0 }, 2);
    setLength(project, { kind: "opening" }, 3);
    setLength(project, leg(0), 4);
    follow();
    expect(at()).toEqual([5, 8, 15, 0, 1.5]);
  });

  it("a deleted team's items go to a team that is left, and stay when its timing didn't change", () => {
    const { project, team, routes, paths, at, follow } = placed();
    project.video.switches = [{ at: 9, follow: team.id }];
    // The camera is with the first team from 9 s, and with the other one before.
    project.video.follow = project.teams[1].id;
    project.pictures[1].appearAt = 5;
    follow();
    [project.teams, routes, paths].forEach((list) => list.splice(1, 1));
    follow();
    expect(at()).toEqual([9, 0, 5]);
    // They are on the first team's way now.
    setLength(project, leg(0), 8);
    follow();
    expect(at()).toEqual([13, 0, 7]);
  });

  it("another team to follow: the same places as after opening the file again", () => {
    const { project, team, other, places, now, at, follow } = placed();
    follow();
    for (const change of [() => { project.video.follow = other.id; }, () => { project.video.switches[0].follow = "all"; }, () => { project.video.switches[1].follow = team.id; }]) {
      change();
      follow();
      const again = new Places();
      again.reset(now());
      const copy = timingCopy(project);
      for (const seconds of [8, 4]) {
        for (const trip of [project, copy]) setLength(trip, leg(0), seconds);
        follow();
        again.follow(copy, now());
        expect(copy.video.switches.map((item) => item.at)).toEqual(at().slice(0, 3));
      }
    }
  });

  it("two teams' switches keep their order", () => {
    const { project, at, follow } = placed();
    setLength(project, leg(0), 20);
    follow();
    expect(at().slice(0, 3)).toEqual([13, 24, 24.3]);
  });

  it("a time set by hand meanwhile is the new place", () => {
    const { project, at, follow } = placed();
    setLength(project, leg(0), 8);
    follow();
    project.video.switches[0].at = 5;
    follow();
    setLength(project, leg(0), 4);
    follow();
    expect(at()[0]).toBe(4);
  });

  it("a stop put into the leg, taken out again, and a leg removed", () => {
    const { project, team, at, follow } = placed();
    const stop = { ...project.stops[1], id: "new" };
    project.stops.push(stop);
    team.stopIds.splice(1, 0, stop.id);
    team.legs.splice(0, 0, { ...structuredClone(team.legs[0]), duration: 6, hold: 0 });
    follow();
    // 10 s from the first to the second stop now, instead of 4: still halfway.
    expect(at().slice(0, 2)).toEqual([8, 14]);
    team.stopIds.splice(1, 1);
    team.legs.splice(0, 1);
    follow();
    expect(at().slice(0, 2)).toEqual([5, 8]);
    // Without the first stop both are where the trip begins now, still in order.
    team.stopIds.shift();
    team.legs.shift();
    follow();
    expect(at().slice(0, 2)).toEqual([3, 3.3]);
  });

  it("a copy (while dragging) moves without the project, and an undo's times are right as they are", () => {
    const { project, places, routes, paths, at, now, follow } = placed();
    const copy = timingCopy(project);
    setLength(copy, leg(0), 8);
    expect(places.follow(project, tripTimes(copy, timeline(copy, routes, paths)), copy)).toBe(true);
    expect(copy.video.switches.map((item) => item.at)).toEqual([7, 12, 15]);
    expect(at()).toEqual([5, 8, 15, 0, 1.5]);
    setLength(project, leg(0), 8);
    places.reset(now());
    expect(follow()).toBe(false);
    expect(at()).toEqual([5, 8, 15, 0, 1.5]);
  });

  it("on the trip clock they follow the times of day", () => {
    const all = placed();
    const { project, team, other, places, now, at, follow } = all;
    Object.assign(project.timing, { mode: "clock", scale: 6, skipQuiet: false });
    Object.assign(team.legs[0], { depart: 480, arrive: 600 });
    Object.assign(team.legs[1], { depart: 660, arrive: 720 });
    Object.assign(other.legs[0], { depart: 480, arrive: 1200 });
    project.video.switches = [{ at: 9, follow: team.id }];
    places.reset(now());
    team.legs[0].arrive = 660;
    follow();
    // 6 of 12 s along the leg are now 9 of 18.
    expect(at()[0]).toBe(12);
    // Edited before its routes were there: the places are those of the trip as it was opened.
    const opened = openedTrip(project);
    places.reset(() => tripTimes(opened, timeline(opened, all.routes, all.paths)));
    team.legs[0].arrive = 600;
    team.stopIds.pop();
    team.legs.pop();
    follow();
    expect(at()[0]).toBe(9);
  });
});

describe("video length", () => {
  const length = (project: Project, routes: Route[], paths: LatLng[][][]) => timeline(project, routes, paths).duration;
  /** Legs of 71 km each and one of 143: automatic seconds. */
  function paced() {
    const all = trip();
    applyPace(all.project, all.paths);
    return all;
  }

  it("automatic legs fill what the rest leaves, to the tenth, and stay so in a file", () => {
    for (const pace of ["distance", "even"] as const) {
      const { project, routes, paths, team } = paced();
      project.timing.pace = pace;
      setLength(project, leg(3), 5);
      for (const wanted of [30, 21.5, 47.3]) {
        const { value } = fitLength(project, routes, paths, wanted);
        project.timing.paceFactor = value!;
        applyPace(project, paths);
        expect(length(project, routes, paths)).toBeCloseTo(wanted, 6);
        expect([team.legs[3].duration, team.legs[0].hold, project.video.intro, project.video.outro]).toEqual([5, 2, 3, 2]);
        // Opened again (or after an undo), the legs keep their seconds.
        const opened = readProject(JSON.parse(JSON.stringify(serializeProject(project))));
        expect(applyPace(opened, paths)).toBe(false);
        expect(seconds(opened)).toEqual(seconds(project));
      }
    }
  });

  it("a trip that never used it keeps half seconds, and so does a factor set by hand", () => {
    const { project, team, paths } = paced();
    for (const factor of [1, 1.25, 0.33, 1.234, 1 / 3, 1.2345678]) {
      project.timing.paceFactor = factor;
      applyPace(project, paths);
      expect(team.legs[0].duration % 0.5).toBe(0);
    }
  });

  it("out of reach: the nearest length, which then fits", () => {
    const { project, routes, paths } = paced();
    const { value, nearest } = fitLength(project, routes, paths, 5);
    expect(value).toBeNull();
    // Opening, pause and ending (7 s) and three legs of at least a second (the run's parts of 0.2 s and up).
    expect(nearest).toBeGreaterThan(9);
    expect(nearest).toBeLessThan(10);
    project.timing.paceFactor = fitLength(project, routes, paths, nearest).value!;
    applyPace(project, paths);
    expect(length(project, routes, paths)).toBeCloseTo(nearest, 6);
    expect(fitLength(project, routes, paths, 3000).nearest).toBeGreaterThan(180);
  });

  it("the longest team counts; when that one is timed by hand, the others stay as they are", () => {
    const { project, routes, paths, other } = race();
    applyPace(project, paths);
    expect(length(project, routes, paths)).toBe(29);
    expect(fitLength(project, routes, paths, 20)).toEqual({ value: null, nearest: 29 });
    expect(fitLength(project, routes, paths, 29).value).toBeCloseTo(1, 3);
    project.timing.paceFactor = fitLength(project, routes, paths, 40).value!;
    applyPace(project, paths);
    expect(length(project, routes, paths)).toBeCloseTo(40, 6);
    expect(other.legs[0].duration).toBe(24);
  });

  it("on the trip clock: the seconds per trip hour, around a skipped night", () => {
    const { project, team, routes, paths } = paced();
    Object.assign(project.timing, { mode: "clock", scale: 6, skipQuiet: true });
    [[480, 600], [1080, 1200], [1200, 1230], [1230, 1290]].forEach(([depart, arrive], i) => Object.assign(team.legs[i], { depart, arrive }));
    project.timing.scale = fitLength(project, routes, paths, 60).value!;
    expect(length(project, routes, paths)).toBeCloseTo(60, 2);
    expect(fitLength(project, routes, paths, 6).value).toBeNull();
  });
});
