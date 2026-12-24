import { describe, expect, it } from "vitest";
import { buildTimeline } from "../../../src/model/clock";
import { joinTracksAt } from "../../../src/model/joinTrack";
import { useCameraLater } from "../../../src/model/laterCamera";
import { readProject, serializeProject } from "../../../src/model/project";
import { legRuns } from "../../../src/model/runs";
import { moveOnSeconds } from "../../../src/model/timeline";
import type { Leg, Project } from "../../../src/model/types";
import { straightTrip } from "../../fixtures/trip";
import { moveOnWords } from "../../../src/view/moveOnField";
import { trip, turn } from "../helpers/frames";

// The camera's move on to the next leg: when it starts by itself, set by hand (`leg.moveOn`, `leg.moveOnCurve`), and
// that it stays one smooth movement at every setting.

/** Levels a second at 30 frames a second: the fastest, and the biggest change of it from one frame to the next. */
function zoomRush(project: Project) {
  const t = trip(project);
  const speeds = t.sweep(0, t.duration, 1 / 30).map(({ frame }) => frame.camera).map((camera, i, all) => (i ? (camera.zoom - all[i - 1].zoom) * 30 : 0));
  return { most: Math.max(...speeds.map(Math.abs)), kink: Math.max(...speeds.slice(2).map((speed, i) => Math.abs(speed - speeds[i + 1]))) };
}
/** A leg of `seconds` close in before a long one far out, with "Keep my zoom". */
function hop(seconds: number, change: Partial<Leg> = {}, zooms = [13, 4]) {
  const { project, team } = straightTrip([seconds, 8], "line");
  zooms.forEach((zoom, i) => { team.legs[i].zoom = zoom; });
  Object.assign(project.video.camera, { maxSpeed: 0 });
  Object.assign(team.legs[0], change);
  return project;
}

describe("moving on to the next leg", () => {
  it("a short leg starts earlier by itself, a long one at 80 %; a pause of 2 s holds the camera", () => {
    const { project, team } = straightTrip([10, 3, 1], "line");
    const { camera } = project.video;
    expect(moveOnSeconds(team.legs[0], 10, 0, camera)).toBeCloseTo(2);
    expect(moveOnSeconds(team.legs[1], 3, 0, camera)).toBeCloseTo(1.5);
    expect(moveOnSeconds(team.legs[2], 1, 0, camera), "never before the middle").toBeCloseTo(0.5);
    for (const pause of [2, 5]) expect(moveOnSeconds(team.legs[1], 3, pause, camera)).toBe(2);
    // A file from before with its own share plays as it was set, and next to camera moves nothing starts earlier.
    expect(moveOnSeconds({ ...team.legs[1], blend: 0.1 }, 3, 0, camera)).toBeCloseTo(0.3);
    expect(moveOnSeconds({ ...team.legs[1], keys: [{ at: 0.5, zoom: 9, angle: null, look: null }] }, 3, 0, camera)).toBeCloseTo(0.6);
  });

  it("with \"Keep my zoom\" a short hop before a leg far out doesn't rush or jerk out", () => {
    const { most, kink } = zoomRush(hop(2.5));
    // (Before: 27 levels a second.)
    expect(most).toBeLessThan(9);
    expect(kink).toBeLessThan(1);
  });

  it("set by hand it starts then, ends as the next leg starts, with and without a pause, on both clocks", () => {
    for (const hold of [0, 1, 4]) for (const clock of [false, true]) for (const moveOn of [1, 3, 60]) {
      const { project, team, paths, routes } = straightTrip([6, 6], "line");
      Object.assign(team.legs[0], { hold, moveOn, moveOnCurve: "linear" });
      if (clock) {
        Object.assign(project.timing, { mode: "clock", scale: 6, skipQuiet: false });
        Object.assign(team.legs[0], { depart: 600, arrive: 660 });
        Object.assign(team.legs[1], { depart: 660 + hold * 10, arrive: 720 + hold * 10 });
      }
      const timeline = buildTimeline(project, routes, paths);
      const { at, hold: pause } = timeline.arrivals[0];
      expect(at).toBeCloseTo(6);
      expect(pause).toBeCloseTo(hold);
      const seconds = Math.min(moveOn, 6 + hold);
      const blend = (time: number) => timeline.team(0, time).moment.blend;
      expect(blend(at + pause - seconds), `${hold} ${clock} ${moveOn}`).toBeLessThan(1e-6);
      expect(blend(at + pause - seconds + 0.2)).toBeGreaterThan(0);
      expect(blend(at + pause - seconds / 2)).toBeCloseTo(0.5, 2);
      expect(blend(at + pause - 1e-6)).toBeGreaterThan(0.999);
    }
  });

  it("every setting stays one movement: from the start of the leg or in the last moment, any curve, view and pause", () => {
    for (const moveOn of [0.5, 60]) for (const moveOnCurve of [null, "linear", "ease-out"] as const) for (const hold of [0, 1, 4]) for (const maxSpeed of [0, 480]) for (const camera of ["auto", "overview"] as const) {
      const project = hop(4, { moveOn, moveOnCurve, hold }, [9, 6]);
      project.teams[0].legs[1].camera = camera;
      project.video.camera.maxSpeed = maxSpeed;
      const t = trip(project);
      const cameras = t.sweep(0, t.duration, 1 / 30).map(({ frame }) => frame.camera);
      const steps = cameras.slice(1).map((next, i) => next.zoom - cameras[i].zoom);
      // Over half a second at least the zoom has 15 frames: no frame changes the speed by more than a part of it.
      const kink = Math.max(...steps.slice(1).map((step, i) => Math.abs(step - steps[i])));
      expect(kink, `${moveOn} s ${moveOnCurve} pause ${hold} limit ${maxSpeed} ${camera}`).toBeLessThan(0.2);
      expect(Math.max(...steps.map(Math.abs))).toBeLessThan(moveOn > 1 ? 0.15 : 0.6);
    }
  });

  it("past a pause set off early, the zoom and the turn have no jump where the marker arrives", () => {
    const project = hop(5, { hold: 3, moveOn: 6 }, [10, 7]);
    Object.assign(project.video.camera, { maxSpeed: 480 });
    Object.assign(project.video.view3d, { mode: "free", turn: "route" });
    project.stops[2].lat = 52;
    const t = trip(project);
    const cameras = t.sweep(0, t.duration, 1 / 30).map(({ frame }) => frame.camera);
    expect(Math.max(...cameras.slice(1).map((camera, i) => Math.abs(camera.zoom - cameras[i].zoom)))).toBeLessThan(0.08);
    expect(Math.max(...cameras.slice(1).map((camera, i) => Math.abs(turn(cameras[i].bearing, camera.bearing))))).toBeLessThan(3);
  });

  it("after a camera step it says how long the view is left before the next leg", () => {
    const at = (moveOn: number | null) => {
      const t = trip(hop(4, { hold: 5, moveOn, shot: { kind: "trip", name: "", bounds: null } }, [9, 9]));
      return [4 + 1.9, 4 + 5 - 0.5, 9].map((time) => t.frame(time).camera.zoom);
    };
    const [held, automatic, next] = at(null);
    const [early] = at(3);
    expect(at(0.5)[1], "holds until half a second before").toBeCloseTo(held, 5);
    expect(automatic).toBeGreaterThan(held + 0.5);
    expect(early, "3 s before the next leg it still holds").toBeCloseTo(held, 5);
    expect(at(3.5)[0], "3.5 s before it has set off").toBeGreaterThan(held);
    expect(next).toBeCloseTo(9, 1);
  });

  it("is kept in the file, tidied when it makes no sense, and goes with the leg's camera and its end", () => {
    const { project, team } = straightTrip([4, 4, 4], "gpx");
    Object.assign(team.legs[0], { moveOn: 3.5, moveOnCurve: "snappy" });
    const read = (change: Record<string, unknown> = {}) => {
      const file = JSON.parse(JSON.stringify(serializeProject(project)));
      Object.assign(file.teams[0].legs[0], change);
      const { moveOn, moveOnCurve } = readProject(file).teams[0].legs[0];
      return [moveOn, moveOnCurve];
    };
    expect(read()).toEqual([3.5, "snappy"]);
    expect(read({ moveOn: undefined, moveOnCurve: undefined })).toEqual([null, null]);
    expect(read({ moveOn: 1000, moveOnCurve: "wild" })).toEqual([60, "ease"]);
    expect(read({ moveOn: -3 })).toEqual([0.5, "snappy"]);
    expect(read({ moveOn: "x" })[0]).toBeNull();
    useCameraLater(project, team, 0);
    expect(team.legs[2]).toMatchObject({ moveOn: 3.5, moveOnCurve: "snappy" });
    // Two tracks become one leg: it moves on as the second did.
    Object.assign(team.legs[1], { moveOn: 1, moveOnCurve: null, track: [[50, 9], [50, 10]] });
    team.legs[0].track = [[50, 8], [50, 9]];
    joinTracksAt(team, 1, legRuns(project, team), false);
    expect(team.legs[0]).toMatchObject({ moveOn: 1, moveOnCurve: null });
  });

  it("says in words where it starts", () => {
    const words = (seconds: number, travel: number, pause: number, step = false) => moveOnWords({ seconds, travel, pause, step, ends: 0, fast: "" }).replace(/\u00a0/g, " ");
    expect(words(2, 10, 0)).toBe("Starts 2 s before the marker arrives, at 80 % of the leg.");
    expect(words(3, 10, 1)).toBe("Starts 2 s before the marker arrives, at 80 % of the leg, and goes on through the pause.");
    expect(words(10, 10, 0)).toBe("Starts with the leg.");
    expect(words(2, 10, 5)).toBe("Holds still in the pause and starts 2 s before the marker sets off again.");
    expect(words(2, 10, 2)).toBe("Takes the whole pause.");
    expect(words(1, 10, 5, true)).toBe("Leaves the view after arriving 1 s before the next leg starts.");
  });
});
