import { describe, expect, it } from "vitest";
import { buildTimeline, teamSchedule } from "../../../src/model/clock";
import { newOrbit } from "../../../src/model/cameraStops";
import { fitCircle } from "../../../src/model/pause";
import { timedAwards } from "../../../src/model/points";
import { createStop, readProject, removeStopFromTeam, serializeProject } from "../../../src/model/project";
import { legRuns } from "../../../src/model/runs";
import { splitTrackLeg, trackPlaces } from "../../../src/model/splitTrack";
import type { LatLng, Leg, Project } from "../../../src/model/types";
import { frameSize } from "../../../src/view/scene";
import { demo } from "../../fixtures/demo";
import { framePx, trip } from "../helpers/frames";

// A stop on a GPX track (model/splitTrack.ts): the leg is cut in two, and the video goes on as before.

/** Up a winding path and down the same one: the summit is half way. */
const up = Array.from({ length: 301 }, (_, i): LatLng => [47 + (i * 0.05) / 300, 11 + 0.004 * Math.sin((i / 300) * 14) + (i * 0.02) / 300]);
const track = [...up, ...up.slice(0, -1).reverse()];

function hike(extra: Partial<Leg> = {}, change?: (project: Project) => void): Project {
  const project = demo("solo");
  const team = project.teams[0];
  team.stopIds = team.stopIds.slice(0, 3);
  const [a, b, c] = team.stopIds.map((id) => project.stops.find((stop) => stop.id === id)!);
  Object.assign(a, { lat: 47, lng: 11 });
  Object.assign(b, { lat: 47, lng: 11 });
  Object.assign(c, { lat: 47.1, lng: 11.1 });
  project.stops = [a, b, c];
  team.legs = team.legs.slice(0, 2);
  const clean = { autoDuration: false, hold: 0, camera: "auto" as const, zoom: null, keys: [], waits: [], cameraStops: [], points: [], shot: null, event: "" };
  Object.assign(team.legs[0], clean, { mode: "gpx", track: track.slice(), duration: 20, easing: "linear" }, extra);
  Object.assign(team.legs[1], clean, { mode: "line", duration: 5 });
  Object.assign(project.video, { intro: 0, outro: 0 });
  Object.assign(project.video.camera, { mode: "follow", zoom: null, lookAhead: 0, offsetX: 0, offsetY: 0, maxSpeed: 0 });
  change?.(project);
  return project;
}

function split(project: Project, share = 0.5, team = 0) {
  const { routes, paths } = trip(project);
  const clock = project.timing.mode === "clock";
  const schedules = clock ? project.teams.map((other, t) => teamSchedule(other, paths[t], legRuns(project, other))) : null;
  return splitTrackLeg(project, team, 0, share, createStop("Summit", 0, 0), { routes, paths: paths.map((list) => list.slice()), schedules, frame: frameSize(project) });
}

/** The largest difference (px) between the frames of two trips, but for what `skip` leaves out; and the largest step of the second. */
function compare(a: Project, b: Project, until: number, skip: (at: number) => boolean = () => false) {
  const [before, after] = [trip(a), trip(b)].map((t) => t.sweep(0, until, 1 / 30));
  return {
    apart: Math.max(...before.map(({ at, frame }, i) => (skip(at) ? 0 : framePx(frame.camera, after[i].frame.camera)))),
    step: Math.max(...after.slice(1).map(({ frame }, i) => framePx(after[i].frame.camera, frame.camera))),
    stepBefore: Math.max(...before.slice(1).map(({ frame }, i) => framePx(before[i].frame.camera, frame.camera))),
  };
}

const move = (at: number, zoom: number | null, extra = {}) => ({ at, zoom, angle: null, look: null, ...extra });

describe("a stop on a GPX track", () => {
  it("offers the highest point and the one farthest from the start, once when they are the same; not one of the ends", () => {
    const leg = hike().teams[0].legs[0];
    const turning = { label: "Turning point", share: expect.closeTo(0.5, 2) };
    expect(trackPlaces(leg)).toMatchObject([turning]);
    // The viewpoint at the end of a ridge, 200 m past its highest point.
    expect(trackPlaces({ ...leg, top: track[288] })).toMatchObject([{ label: "Highest point", share: expect.closeTo(0.48, 2) }, turning]);
    expect(trackPlaces({ ...leg, top: track[299] })).toMatchObject([{ label: "Highest point" }]);
    expect(trackPlaces({ ...leg, track: up, top: up[300] })).toEqual([]);
  });

  it("the video plays as before: zoom, place and pace, with moves, waits, detours and an automatic zoom", () => {
    const extra: Partial<Leg> = {
      keys: [move(0.2, 14), move(0.75, 12.5)], waits: [{ at: 0.3, seconds: 2, note: "Hut" }, { at: 0.8, seconds: 1.5, note: "" }],
      cameraStops: [{ at: 0.1, hold: 1, flyIn: 1, flyOut: 1, view: { look: "marker", zoomBy: 1 } }, { at: 0.9, hold: 0.5, flyIn: 0.5, flyOut: 0.5, view: { look: "place", center: [47.02, 11.02], zoom: 12 } }],
    };
    for (const kept of [{}, { waits: extra.waits }, { cameraStops: extra.cameraStops }]) {
      const [before, after] = [hike(kept), hike(kept)];
      split(after);
      expect(after.teams[0].legs.map((leg) => leg.duration)).toEqual([expect.closeTo(kept.waits ? 10.3 : 10, 1), expect.closeTo(kept.waits ? 9.7 : 10, 1), 5]);
      const { apart } = compare(before, after, 24);
      expect(apart, JSON.stringify(Object.keys(kept))).toBeLessThan(12);
    }
    // A move under way at the cut comes to rest there, and goes on from what it had reached.
    const [before, after] = [hike(extra), hike(extra)];
    split(after);
    const [first, second] = after.teams[0].legs;
    expect(first.keys.at(-1)).toMatchObject({ at: 1, zoom: second.zoom });
    const { step, stepBefore } = compare(before, after, 24);
    expect(step).toBeLessThan(stepBefore * 1.6);
    // Marker and camera are at the same places where the moves happen.
    expect(second.keys).toHaveLength(1);
    expect(second.waits).toEqual([expect.objectContaining({ at: 0.6 })]);
    expect(first.waits).toEqual([expect.objectContaining({ at: 0.6, note: "Hut" })]);
  });

  it("a timed move across the cut keeps its time, and a place looked at stays in view", () => {
    const look = { name: "Peak", lat: 47.03, lng: 11.03 };
    const timed = hike({ keys: [move(0.55, 15, { seconds: 4, anchor: "end" })] });
    split(timed);
    const [first, second] = timed.teams[0].legs;
    expect(first.keys).toEqual([expect.objectContaining({ at: 1, seconds: 3 })]);
    expect(second.keys).toEqual([expect.objectContaining({ zoom: 15, seconds: 1, at: expect.closeTo(0.1, 2) })]);
    expect(second.zoom).toBe(first.keys[0].zoom);
    const looks = hike({ keys: [move(0.3, null, { look }), move(0.8, null, { seconds: 2 })] });
    const before = hike({ keys: [move(0.3, null, { look }), move(0.8, null, { seconds: 2 })] });
    split(looks);
    expect(looks.teams[0].legs[1].keys.map((key) => [key.at, key.look?.name])).toEqual([[0, "Peak"], [0.6, undefined]]);
    expect(compare(before, looks, 24).apart).toBeLessThan(12);
    // It is still so when the file is opened again.
    expect(readProject(JSON.parse(JSON.stringify(serializeProject(looks)))).teams[0].legs[1].keys[0]).toMatchObject({ at: 0, look });
  });

  it("nothing is lost: the pause, event and step stay at the end, points stay in place, a wait at the summit becomes its pause with its circle", () => {
    const project = hike({ hold: 4, autoPause: { own: 1, given: 4 }, event: "Down!", shot: { kind: "trip", name: "", bounds: null },
      waits: [{ at: 0.501, seconds: 3, note: "Summit" }], points: [{ at: 0.25, value: 2, note: "" }, { at: 0.75, value: 3, note: "" }, { at: 1, value: 1, note: "" }] }, (p) => {
      p.video.view3d.mode = "free";
      p.teams[0].legs[0].cameraStops = [{ ...newOrbit("free", 3), at: 0.501 }];
    });
    const said = split(project);
    const [first, second] = project.teams[0].legs;
    expect(first).toMatchObject({ event: "Summit", shot: null, waits: [], cameraStops: [{ at: 1, view: { look: "stop" } }] });
    // The circle needs its way back now, too.
    expect(first.hold).toBeGreaterThan(3);
    expect(first.autoPause).toMatchObject({ own: 3 });
    expect(said).toContain("so that the circle fits in");
    expect(second).toMatchObject({ hold: 4, autoPause: { own: 1, given: 4 }, event: "Down!", shot: { kind: "trip" }, waits: [], cameraStops: [] });
    expect([first.points, second.points].map((list) => list.map((award) => [award.at, award.value]))).toEqual([[[0.5, 2]], [[0.5, 3], [1, 1]]]);
    // The leg gave its 3 s of waiting to the pause.
    expect(first.duration + second.duration).toBeCloseTo(17, 1);
  });

  it("a circle at the new stop turns round it, without a jump", () => {
    const project = hike({ easing: "ease" }, (p) => { p.video.view3d.mode = "tilt"; });
    split(project);
    const team = project.teams[0];
    const circle = newOrbit("tilt", null);
    team.legs[0].cameraStops = [circle];
    fitCircle(project, team, 0, circle);
    const t = trip(project);
    const frames = t.sweep(8, 20, 1 / 30);
    const turned = Math.max(...frames.map(({ frame }) => Math.abs(frame.camera.bearing)));
    expect(turned).toBeCloseTo(90, 0);
    expect(Math.max(...frames.slice(1).map(({ frame }, i) => framePx(frames[i].frame.camera, frame.camera)))).toBeLessThan(25);
  });

  it("teams that share the leg get the same stop; on the trip clock everyone is there when they were before", () => {
    const project = hike({ depart: 600, arrive: 1000 }, (p) => {
      p.timing.mode = "clock";
      const other = structuredClone(p.teams[0]);
      Object.assign(other, { id: "other", name: "Other" });
      other.legs[0].keys = [move(0.25, 13)];
      Object.assign(other.legs[0], { points: [{ at: 0.75, value: 5, note: "" }] });
      p.teams.push(other);
      p.video.points = true;
    });
    const awards = () => { const { routes, paths } = trip(project); return timedAwards(project, buildTimeline(project, routes, paths)).map((award) => award.time); };
    const before = awards();
    split(project, 0.25, 1);
    const [mine, theirs] = project.teams;
    expect(mine.stopIds).toEqual(theirs.stopIds);
    expect(mine.legs.map((leg) => [leg.depart, leg.arrive])).toEqual([[600, 700], [null, 1000], [null, null]]);
    expect(theirs.legs[0].track).toEqual(mine.legs[0].track);
    expect(theirs.legs[0].keys).toEqual([expect.objectContaining({ at: 1, zoom: 13 })]);
    expect(awards()[0]).toBeCloseTo(before[0], 1);
  });

  it("a leg with bend points is cut at the stop only", () => {
    const project = hike({}, (p) => { p.stops[1].showMarker = false; });
    const legs = project.teams[0].legs;
    for (const leg of legs) leg.cameraStops = [{ at: 0.2, hold: 1, flyIn: 1, flyOut: 1, view: { look: "marker", zoomBy: 1 } }, { at: 0.9, hold: 1, flyIn: 1, flyOut: 1, view: { look: "marker", zoomBy: 2 } }];
    split(project);
    // 20 s and 5 s: the cut is at 40 % of the way.
    expect(project.teams[0].legs.map((leg) => leg.cameraStops.map((stop) => stop.at))).toEqual([[0.5], [0.833], [0.833]]);
  });

  it("removing the stop joins the tracks again, with everything where it was", () => {
    const zoomIn = { hold: 1, flyIn: 1, flyOut: 1, view: { look: "marker" as const, zoomBy: 1 } };
    const extra: Partial<Leg> = {
      hold: 2, event: "Down!", keys: [move(0.2, 14), move(0.8, 12.5)], points: [{ at: 0.25, value: 2, note: "" }, { at: 0.75, value: 3, note: "" }],
      cameraStops: [{ ...zoomIn, at: 0.1 }, { ...zoomIn, at: 0.9 }], top: up[300],
    };
    const [before, after] = [hike(extra), hike(extra)];
    const back = () => removeStopFromTeam(after.teams[0], 1, after.stops);
    split(after);
    expect(back()).toEqual({ track: false, joined: true, lost: [] });
    const [was, is] = [before, after].map((project) => project.teams[0].legs[0]);
    expect(after.teams[0].stopIds).toHaveLength(3);
    expect(is).toMatchObject({ mode: "gpx", duration: 20, hold: 2, event: "Down!", top: up[300] });
    expect(is.track!.length).toBeGreaterThanOrEqual(was.track!.length);
    const places = (leg: Leg) => [...leg.cameraStops, ...leg.points].map((item) => Math.round(item.at * 100));
    expect(places(is)).toEqual(places(was));
    expect([is.keys[0], is.keys.at(-1)]).toEqual([was.keys[0], was.keys[1]].map((key) => expect.objectContaining({ at: expect.closeTo(key.at, 2), zoom: key.zoom })));
    // Between them, the zoom it had reached at the cut.
    expect(is.keys).toHaveLength(3);
    expect(is.keys[1].at).toBeCloseTo(0.5, 2);
  });

  it("the pause at a removed stop is a wait on the way, with its circle; on the trip clock there is none", () => {
    for (const clock of [false, true]) {
      const project = hike();
      split(project);
      const team = project.teams[0];
      team.legs[0].event = "Summit";
      const circle = newOrbit("free", 2);
      team.legs[0].cameraStops = [circle];
      project.video.view3d.mode = "free";
      fitCircle(project, team, 0, circle);
      const { hold } = team.legs[0];
      const { lost } = removeStopFromTeam(team, 1, project.stops, clock);
      const [leg] = team.legs;
      if (clock) {
        expect(lost).toEqual(["an event", "a circle"]);
        expect(leg).toMatchObject({ waits: [], cameraStops: [], duration: 20 });
        continue;
      }
      expect(lost).toEqual([]);
      expect(leg.waits).toEqual([{ at: expect.closeTo(0.5, 2), seconds: hold, note: "Summit", auto: { own: 0, given: hold } }]);
      expect(leg.cameraStops).toEqual([expect.objectContaining({ at: leg.waits[0].at, view: expect.objectContaining({ look: "stop" }) })]);
      expect(leg).toMatchObject({ duration: 20 + hold, autoDuration: false, hold: 0 });
    }
  });

  it("tracks that don't meet, and what there is no room for", () => {
    const project = hike();
    split(project);
    const team = project.teams[0];
    team.legs[0].cameraStops = [0.2, 0.4, 0.6].map((at) => ({ at, hold: 1, flyIn: 1, flyOut: 1, view: { look: "marker" as const, zoomBy: 1 } }));
    team.legs[1].cameraStops = structuredClone(team.legs[0].cameraStops);
    team.legs[0].shot = { kind: "trip", name: "", bounds: null };
    const apart = structuredClone(project);
    apart.teams[0].legs[1].track!.splice(0, 200);
    expect(removeStopFromTeam(apart.teams[0], 1, apart.stops)).toMatchObject({ track: true });
    expect(removeStopFromTeam(team, 1, project.stops).lost).toEqual(["a camera step", "2 camera detours"]);
    expect(team.legs[0].cameraStops).toHaveLength(4);
  });
});
