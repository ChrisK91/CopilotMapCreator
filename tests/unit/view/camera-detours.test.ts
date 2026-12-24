import { describe, expect, it } from "vitest";
import { buildTimeline } from "../../../src/model/clock";
import { ORBIT_SPEED, timedStops } from "../../../src/model/cameraStops";
import { partDuration, videoParts } from "../../../src/model/parts";
import type { Project, StopView } from "../../../src/model/types";
import { demo } from "../../fixtures/demo";
import { frameJumps, framePx, trip, turn } from "../helpers/frames";

// Camera detours (fly to a view, zoom on the marker) and circling a stop, frame by frame; formerly browser checks in
// the camera_detours suite. What needs the marker's place on screen (zoom about the marker, the circle's spread) stays there.

const place: StopView = { look: "place", center: [48.5, 15.5], zoom: 8, pitch: 0, bearing: 0, name: "Wachau" };
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

/** The demo trip with 6 s legs, a plain 2D camera and no captions. */
function base(kind: "solo" | "race" = "solo"): Project {
  const project = demo(kind, 6, 0);
  Object.assign(project.video, { intro: 0, outro: 0, headline: "", subtitle: "", legCaption: false, progressBar: false });
  Object.assign(project.video.camera, { zoom: 10, maxSpeed: 0, damping: 0, lookAhead: 0, offsetX: 0, offsetY: 0 });
  Object.assign(project.video.traveler, { smooth: 0 });
  Object.assign(project.video.view3d, { mode: "2d", turn: "fixed", terrain: false });
  for (const team of project.teams) for (const leg of team.legs) Object.assign(leg, { easing: "linear", waits: [], keys: [], cameraStops: [] });
  return project;
}
const first = (project: Project) => project.teams[0].legs[0];
const range = (n: number, step: number, from = 0) => Array.from({ length: n }, (_, i) => from + i * step);
const turned = (bearings: number[]) => bearings.slice(1).map((b, i) => turn(bearings[i], b));
const centre = (f: { camera: { center: [number, number] } }) => f.camera.center;

describe("camera stops: flying to a place", () => {
  const withPlace = () => {
    const project = base();
    // At 60 % of leg 1 (3.6 s): flies until 5.1 s, stays until 10.1 s (across the start of leg 2 at 6 s), back by 11.6 s.
    first(project).cameraStops = [{ at: 0.6, hold: 5, flyIn: 1.5, flyOut: 1.5, view: { ...place } }];
    return project;
  };

  it("holds still on its view across the start of the next leg, and never jumps there and back", () => {
    const times = range(95, 0.1, 3);
    const frames = trip(withPlace()).frames(times);
    const hold = frames.filter((_, i) => times[i] > 5.25 && times[i] < 9.95);
    expect(hold.length).toBeGreaterThan(40);
    for (const f of hold) {
      expect(f.camera.center[0]).toBeCloseTo(48.5, 4);
      expect(f.camera.center[1]).toBeCloseTo(15.5, 4);
      expect(f.camera.zoom).toBeCloseTo(8, 2);
    }
    const cameras = frames.map((f) => f.camera);
    expect(frameJumps(cameras)).toEqual([]);
    expect(framePx(cameras[0], cameras[5])).toBeGreaterThan(0);
  });

  it("before and after the stop the camera is the route camera, as without stops", () => {
    const times = [3.0, 3.5, 11.6 + 0.0, 20];
    const withStop = trip(withPlace()).frames(times);
    const plainProject = withPlace();
    first(plainProject).cameraStops = [];
    const plain = trip(plainProject).frames(times);
    for (const i of [0, 1, 2]) {
      expect(centre(withStop[i])[0]).toBeCloseTo(centre(plain[i])[0], 5);
      expect(centre(withStop[i])[1]).toBeCloseTo(centre(plain[i])[1], 5);
      expect(withStop[i].camera.zoom).toBeCloseTo(plain[i].camera.zoom, 3);
    }
  });

  it("with Chase cam the turn stays gentle and each flight turns one way round", () => {
    const project = withPlace();
    Object.assign(project.video.view3d, { mode: "free", pitch: 60, bearing: 0, turn: "route" });
    Object.assign(first(project).cameraStops[0].view, { pitch: 40, bearing: 150 });
    const frames = trip(project).frames(range(95, 0.1, 3));
    const steps = turned(frames.map((f) => f.camera.bearing));
    // Flights: 3.6–5.1 s and 10.1–11.6 s; a degree of the route's own wobble at their ends is allowed.
    const flyIn = steps.slice(7, 21);
    const flyOut = steps.slice(72, 86);
    expect(Math.max(...steps.map(Math.abs))).toBeLessThanOrEqual(10);
    expect(Math.min(...flyIn) >= -1.5 || Math.max(...flyIn) <= 1.5).toBe(true);
    expect(Math.min(...flyOut) >= -1.5 || Math.max(...flyOut) <= 1.5).toBe(true);
    expect(frameJumps(frames.map((f) => f.camera))).toEqual([]);
  });

  it("a part that starts during a stop opens into the stop's view, without a jump", () => {
    const project = withPlace();
    project.video.cuts = [project.teams[0].stopIds[1]];
    Object.assign(project.video, { intro: 1, partIntro: true });
    // The stop starts at 5.4 s, before the part (6 s): the part's opening flies into its flight, the hold follows.
    first(project).cameraStops = [{ at: 0.9, hold: 4, flyIn: 1.5, flyOut: 1.5, view: { ...place } }];
    const t = trip(project);
    const part = videoParts(project, t.routes, t.paths)[1];
    const frames = t.frames(range(40, 0.1), part);
    for (const f of frames.slice(20, 39)) {
      expect(f.camera.center[0]).toBeCloseTo(48.5, 3);
      expect(f.camera.center[1]).toBeCloseTo(15.5, 3);
    }
    expect(frameJumps(frames.map((f) => f.camera))).toEqual([]);
  });

  // Guard: "Parts: a camera step in a part's last pause holds to the end of the part".
  it("a camera step in a part's last pause holds to the end of the part", () => {
    const project = base();
    Object.assign(project.video, { cuts: [project.teams[0].stopIds[1]], intro: 0, outro: 0 });
    Object.assign(first(project), { hold: 4, cameraStops: [], shot: { kind: "area", name: "Area", bounds: [47.0, 12.0, 48.0, 14.0] } });
    const t = trip(project);
    const part = videoParts(project, t.routes, t.paths)[0];
    const frames = t.frames([8.9, 9.4, 9.9], part);
    expect(Math.max(...frames.slice(1).map((f) => framePx(frames[0].camera, f.camera)))).toBeLessThan(0.5);
    expect(Math.abs(frames[0].camera.center[0] - 47.5)).toBeLessThan(0.3);
  });
});

describe("camera stops: circling a stop", () => {
  // On arrival at stop 2 (6 s; pause 10 s) the camera flies there in 0.5 s, turns over an 8 s hold (6.5–14.5 s) and flies
  // back (from 14.5 s). The bearing comes from start + turn * ease, never from a blend, so it can't flip.
  function orbit(turnBy: number, { hold = 8, mode = "free", pause = 10, flyIn = 0.5, flyOut = 2, times = range(146, 0.1, 5.5) } = {}) {
    const project = base();
    Object.assign(project.video.view3d, { mode, pitch: 50, bearing: 0, turn: "fixed" });
    first(project).hold = pause;
    first(project).cameraStops = [{ at: 1, hold, flyIn, flyOut, view: { look: "stop", turnBy } }];
    const t = trip(project);
    return { project, times, frames: t.frames(times) };
  }

  const results = new Map<number, ReturnType<typeof orbit> & { steps: number[] }>();
  const circle = (turnBy: number) => {
    if (!results.has(turnBy)) {
      const o = orbit(turnBy);
      results.set(turnBy, { ...o, steps: turned(o.frames.map((f) => f.camera.bearing)) });
    }
    return results.get(turnBy)!;
  };
  const indexes = (times: number[], test: (t: number) => boolean) => times.slice(0, -1).flatMap((t, i) => (test(t) ? [i] : []));

  it.each([90, -90, 360, -360, 180, -180])("a %i° circle turns exactly that far over its hold, one way round, within the speed cap", (turnBy) => {
    const { times, steps, frames } = circle(turnBy);
    const hold = indexes(times, (t) => t > 6.55 && t < 14.45);
    expect(hold.reduce((sum, i) => sum + steps[i], 0)).toBeCloseTo(turnBy, 0);
    for (const i of hold) {
      expect(steps[i] * turnBy).toBeGreaterThanOrEqual(-0.05);
      expect(Math.abs(steps[i])).toBeLessThanOrEqual(1.5 * ORBIT_SPEED * 0.1 + 0.5);
    }
    expect(frameJumps(frames.map((f) => f.camera))).toEqual([]);
    expect(Math.max(...steps.map(Math.abs))).toBeLessThan(10);
  });

  it("the way back unwinds a quarter circle the short way, a whole circle needs none, half a circle goes on", () => {
    const back = (turnBy: number) => {
      const { times, steps } = circle(turnBy);
      return indexes(times, (t) => t > 14.45).reduce((sum, i) => sum + steps[i], 0);
    };
    expect(back(90)).toBeCloseTo(-90, -1);
    expect(back(-90)).toBeCloseTo(90, -1);
    expect(Math.abs(back(360))).toBeLessThan(3);
    expect(Math.abs(back(-360))).toBeLessThan(3);
    expect(back(180)).toBeCloseTo(180, -1);
    expect(back(-180)).toBeCloseTo(-180, -1);
  });

  it("half a circle takes at least 4 s back and a quarter 2 s, never faster than the circle", () => {
    const stillTurning = (turnBy: number, at: number) => {
      const { times, steps } = circle(turnBy);
      return Math.max(...times.slice(0, -1).flatMap((t, i) => (t >= at - 0.25 && t <= at + 0.05 ? [Math.abs(steps[i])] : [])));
    };
    const fastest = (turnBy: number) => {
      const { times, steps } = circle(turnBy);
      return Math.max(...indexes(times, (t) => t > 14.45).map((i) => Math.abs(steps[i])));
    };
    expect(stillTurning(180, 18.2)).toBeGreaterThan(0.3);
    expect(stillTurning(-180, 18.2)).toBeGreaterThan(0.3);
    expect(stillTurning(90, 16.2)).toBeGreaterThan(0.3);
    for (const turnBy of [180, -180, 90]) expect(fastest(turnBy)).toBeLessThanOrEqual(ORBIT_SPEED * 1.6 * 0.1);
    for (const turnBy of [360, -360]) expect(fastest(turnBy)).toBeLessThan(0.05);
  });

  it("a chosen speed turns that fast, then keeps still; its curve is its own", () => {
    const project = base();
    Object.assign(project.video.view3d, { mode: "free", pitch: 50, bearing: 0, turn: "fixed" });
    first(project).hold = 10;
    const at = (seconds: number, view: object) => {
      first(project).cameraStops = [{ at: 1, hold: 7, flyIn: 0.5, flyOut: 2, view: { look: "stop", turnBy: 180, speed: 60, ...view } }];
      return trip(project).frame(6.5 + seconds).camera.bearing;
    };
    // 180° at 60°/s: 3 s, then the bearing is held to the end of the stay.
    expect([at(1.5, {}), at(3, {}), at(6.9, {})].map((b) => Math.round(((b % 360) + 360) % 360))).toEqual([90, 180, 180]);
    expect(at(1.5, { curve: "linear" }) - at(0.5, { curve: "linear" })).toBeCloseTo(66, 0);
    expect(at(0.75, {})).toBeLessThan(35);
    // Even and Slow start don't set off or stop at full speed either, there and back.
    for (const curve of ["linear", "ease-in", "ease-out"]) {
      const bearings = range(300, 1 / 30, -0.5).map((seconds) => at(seconds, { curve, speed: 90 }));
      const speeds = turned(bearings).map((step) => step * 30);
      expect(Math.max(...speeds.slice(1).map((v, i) => Math.abs(v - speeds[i]))), curve).toBeLessThan(35);
    }
  });

  it("on a winding way the way back ends at the speed the view turns at, without a jolt", () => {
    const project = base();
    Object.assign(project.video.view3d, { mode: "free", pitch: 50, turn: "route" });
    const leg = first(project);
    // Two thirds of a ring: the view turns all the time.
    const track = range(241, 1).map((i): [number, number] => [48 + 0.01 * Math.sin((i * Math.PI) / 180), 15 + 0.015 * Math.cos((i * Math.PI) / 180)]);
    const at = (id: string, [lat, lng]: [number, number]) => Object.assign(project.stops.find((stop) => stop.id === id)!, { lat, lng });
    at(project.teams[0].stopIds[0], track[0]);
    at(project.teams[0].stopIds[1], track[240]);
    Object.assign(leg, { mode: "gpx", track, duration: 12, zoom: 11, waits: [{ at: 0.4, seconds: 3, note: "" }], cameraStops: [{ at: 0.4, hold: 2, flyIn: 0.5, flyOut: 2, view: { look: "stop", turnBy: 90 } }] });
    const t = trip(project);
    const [stop] = timedStops(project, buildTimeline(project, t.routes, t.paths));
    const cameras = t.frames(range(72, 1 / 30, stop.end - 2.1)).map((f) => f.camera);
    const speeds = turned(cameras.map((c) => c.bearing)).map((step) => step * 30);
    expect(Math.abs(speeds.at(-1)!), "the view turns").toBeGreaterThan(10);
    expect(Math.max(...speeds.slice(1).map((v, i) => Math.abs(v - speeds[i])))).toBeLessThan(8);
    // The picture doesn't change its pace there either.
    const moves = cameras.slice(1).map((c, i) => framePx(cameras[i], c));
    expect(Math.max(...moves.slice(1).map((m, i) => Math.abs(m - moves[i])))).toBeLessThan(0.1);
  });

  it("the way back goes to where the route camera will be: a view that turns with the route doesn't add its own turn", () => {
    const project = base();
    Object.assign(project.video.view3d, { mode: "free", pitch: 50, turn: "route" });
    Object.assign(first(project), { hold: 8.5, cameraStops: [{ at: 1, hold: 4, flyIn: 0.5, flyOut: 4, view: { look: "stop", turnBy: 180 } }] });
    const t = trip(project);
    // From 10.5 s to 14.5 s, when the marker sets off.
    const cameras = t.frames(range(136, 1 / 30, 10.4)).map((f) => f.camera);
    const steps = turned(cameras.map((c) => c.bearing)).map((step) => step * 30);
    const back = Math.abs(steps.reduce((a, b) => a + b, 0) / 30);
    // One turn with the smooth curve, over 4 s: at most half as fast again as on average.
    expect(Math.max(...steps.map(Math.abs))).toBeLessThan((back / 4) * 1.55);
    expect(Math.max(...steps.slice(1).map((step, i) => Math.abs(step - steps[i])))).toBeLessThan(8);
    expect(frameJumps(cameras)).toEqual([]);
    // The marker keeps its place on screen meanwhile.
    for (const f of cameras) expect(Math.abs(f.pitch - cameras[0].pitch)).toBeLessThan(1);
  });

  // Up a path and down the same one: the route camera turns half a circle in the pause's last 2 s, up to 135°/s, and
  // the circle's way back ends in the middle of it.
  it("the way back ends without a jolt while the route camera swings round", () => {
    const up = range(201, 1).map((i): [number, number] => [47 + (i * 0.02) / 200, 11 + 0.001 * Math.sin((i / 200) * 9)]);
    for (const [turnBy, hold, flyOut] of [[90, 5, 2], [90, 5.5, 2], [180, 9.5, 2], [-90, 6, 3], [360, 10.5, 1]]) {
      const project = base();
      Object.assign(project.video.view3d, { mode: "free", pitch: 50, turn: "route" });
      Object.assign(project.video.camera, { zoom: 14, maxSpeed: 480 });
      const team = project.teams[0];
      team.stopIds = team.stopIds.slice(0, 3);
      team.stopIds.forEach((id, i) => Object.assign(project.stops.find((stop) => stop.id === id)!, { lat: up[i === 1 ? 200 : 0][0], lng: up[i === 1 ? 200 : 0][1] }));
      const leg = { ...team.legs[0], mode: "gpx" as const, zoom: null, duration: 6, hold: 0 };
      team.legs = [{ ...leg, track: up, hold, cameraStops: [{ at: 1, hold: Math.max(2, Math.abs(turnBy) / 45), flyIn: 0.5, flyOut, view: { look: "stop", turnBy } }] }, { ...leg, track: up.slice().reverse(), cameraStops: [] }];
      const speeds = turned(trip(project).frames(range(Math.round(hold * 30) + 60, 1 / 30, 6)).map((f) => f.camera.bearing)).map((step) => step * 30);
      expect(Math.max(...speeds.slice(1).map((v, i) => Math.abs(v - speeds[i]))), `${turnBy}°, ${hold} s`).toBeLessThan(20);
    }
  });

  it("a short stay turns only as far as the speed cap allows", () => {
    const { times, frames } = orbit(360, { hold: 1, pause: 3, times: range(50, 0.1, 5.5) });
    const steps = turned(frames.map((f) => f.camera.bearing));
    const short = times.slice(0, -1).reduce((sum, t, i) => (t >= 6.5 && t < 7.5 ? sum + steps[i] : sum), 0);
    expect(Math.abs(short - ORBIT_SPEED)).toBeLessThan(2);
  });

  it("in a flat video the camera pushes in by 0.6 instead of turning", () => {
    const { times, frames } = orbit(90, { mode: "2d" });
    const hold = frames.filter((_, i) => times[i] >= 6.5 && times[i] <= 14.5);
    for (const f of frames) expect(Math.abs(f.camera.bearing)).toBeLessThan(0.01);
    expect(hold[hold.length - 1].camera.zoom - hold[0].camera.zoom).toBeCloseTo(0.6, 1);
    expect(frameJumps(frames.map((f) => f.camera))).toEqual([]);
  });

  it("a part that starts during a circle opens into it and keeps turning, without a jump", () => {
    // Cut at stop 2, 4 s pause, 6 s hold; the 1 s opening flies from the part's overview, so turn steps are checked after it.
    const project = base();
    Object.assign(project.video.view3d, { mode: "free", pitch: 50, bearing: 0, turn: "fixed" });
    Object.assign(project.video, { cuts: [project.teams[0].stopIds[1]], intro: 1, partIntro: true });
    Object.assign(first(project), { hold: 4, cameraStops: [{ at: 1, hold: 6, flyIn: 1, flyOut: 2, view: { look: "stop", turnBy: 180 } }] });
    const t = trip(project);
    const part = videoParts(project, t.routes, t.paths)[1];
    expect(partDuration(project, part)).toBeGreaterThan(4.5);
    const frames = t.frames(range(45, 0.1), part);
    const steps = turned(frames.map((f) => f.camera.bearing));
    const stop2 = project.stops.find((s) => s.id === project.teams[0].stopIds[1])!;
    const aroundStop = (f: (typeof frames)[number]) => framePx(f.camera, { ...f.camera, center: [stop2.lat, stop2.lng] });
    const ref = aroundStop(frames[12]);
    for (const f of frames.slice(12, 28)) expect(Math.abs(aroundStop(f) - ref)).toBeLessThan(2);
    expect(steps.slice(12, 28).reduce((a, b) => a + b, 0)).toBeGreaterThan(10);
    expect(frameJumps(frames.map((f) => f.camera))).toEqual([]);
    expect(Math.max(...steps.slice(10).map(Math.abs))).toBeLessThan(10);
  });
});

describe("camera stops: every team in view", () => {
  it("a stop on a place takes the camera over; a zoom on a marker is skipped", () => {
    const project = base("race");
    Object.assign(project.video, { follow: "all", switches: [], news: "note" });
    const [leg0, leg1] = project.teams[0].legs;
    leg0.cameraStops = [{ at: 0.4, hold: 3, flyIn: 1.5, flyOut: 1.5, view: { ...place } }];
    leg1.cameraStops = [{ at: 0.5, hold: 2, flyIn: 1, flyOut: 1, view: { look: "marker", zoomBy: 2 } }];
    const at = [0.4 * leg0.duration + 2.5, leg0.duration + 0.5 * leg1.duration + 1.5];
    const [took, skipped] = trip(project).frames(at).map((f) => f.camera);
    const plain = clone(project);
    for (const leg of plain.teams[0].legs) leg.cameraStops = [];
    const plainSkipped = trip(plain).frame(at[1]).camera;
    expect(took.center[0]).toBeCloseTo(48.5, 3);
    expect(took.zoom).toBeCloseTo(8, 2);
    expect(skipped.zoom).toBeCloseTo(plainSkipped.zoom, 3);
    expect(skipped.center[0]).toBeCloseTo(plainSkipped.center[0], 5);
  });

  it("a circle is skipped with every team in view and in another team's perspective, played when following its team", () => {
    const project = base("race");
    Object.assign(project.video, { switches: [], news: "note" });
    Object.assign(project.video.view3d, { mode: "free", pitch: 50, bearing: 0, turn: "fixed" });
    const plain = clone(project);
    plain.teams[0].legs[0].hold = 4;
    Object.assign(project.teams[0].legs[0], { hold: 4, cameraStops: [{ at: 1, hold: 3, flyIn: 1, flyOut: 2, view: { look: "stop", turnBy: 90 } }] });
    const at = project.teams[0].legs[0].duration + 2.5;
    const camera = (source: Project, follow: string) => {
      const p = clone(source);
      p.video.follow = follow;
      return trip(p).frame(at).camera;
    };
    const same = (a: ReturnType<typeof camera>, b: ReturnType<typeof camera>) =>
      Math.abs(a.center[0] - b.center[0]) < 1e-6 && Math.abs(a.zoom - b.zoom) < 1e-4 && Math.abs(a.bearing - b.bearing) < 0.01;
    const own = project.teams[0].id;
    const other = project.teams[1].id;
    expect(same(camera(project, "all"), camera(plain, "all"))).toBe(true);
    expect(same(camera(project, other), camera(plain, other))).toBe(true);
    expect(same(camera(project, own), camera(plain, own))).toBe(false);
  });
});
