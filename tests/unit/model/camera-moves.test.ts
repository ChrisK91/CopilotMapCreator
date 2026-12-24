import { describe, expect, it } from "vitest";
import { createStop, emptyProject, MAX_CAMERA_KEYS, MAX_CAMERA_STOPS, readProject, removeStopFromTeam, serializeProject } from "../../../src/model/project";
import { legRuns, syncRun, tidyRuns } from "../../../src/model/runs";
import { freeKeyAt, insertKey, moveSpan, takeView } from "../../../src/model/cameraKeys";
import {
  ORBIT_SPEED, ORBIT_SPEEDS, ORBIT_TURN, fitOrbitBack, fitStay, freeStopAt, insertStop, mapTurnWords, newOrbit, orbitBearing, orbitCapText,
  orbitMotion, orbitNeed, orbitPause, orbitSpeedText, orbitStayFor, orbitTurnBack, orbitUnwind, reconcileStops, orbitWait, setOrbit, stopFlyOut, turnSide,
} from "../../../src/model/cameraStops";
import { fitCircle, fitPause, settlePauses } from "../../../src/model/pause";
import { laterCameras, useCameraLater } from "../../../src/model/laterCamera";
import type { CameraKey, CameraStop, Leg } from "../../../src/model/types";
import { defaultLeg } from "../../../src/model/modes";

const orbit = (hold: number, turnBy = 90, flyOut = 2): CameraStop => ({ at: 1, hold, flyIn: 0.5, flyOut, view: { look: "stop", turnBy } });
const key = (at: number): CameraKey => ({ at } as CameraKey);

describe("camera moves along a leg (keys)", () => {
  it("two moves never sit on the same point: the nearest free step, later first", () => {
    expect(freeKeyAt([], 0.5)).toBe(0.5);
    expect(freeKeyAt([key(0.5)], 0.5)).toBe(0.55);
    expect(freeKeyAt([key(0.5), key(0.55)], 0.5)).toBe(0.45);
  });
  it("moves stay between 1 % and 99 % (100 %, on arrival, when that is asked for), and a full leg has no room", () => {
    expect(freeKeyAt([], 0)).toBe(0.05);
    expect(freeKeyAt([], 0.99)).toBe(0.95);
    expect(freeKeyAt([], 1)).toBe(1);
    const full = Array.from({ length: 19 }, (_, i) => key(0.05 * (i + 1)));
    expect(freeKeyAt(full, 0.5)).toBeNull();
  });
  it("inserting keeps moves in order and refuses beyond the maximum", () => {
    const leg = defaultLeg("road") as Leg;
    leg.keys = [];
    for (const at of [0.7, 0.2, 0.45]) insertKey(leg, at, {} as any);
    expect(leg.keys.map((k) => k.at)).toEqual([0.2, 0.45, 0.7]);
    for (let i = 0; i < 20; i += 1) insertKey(leg, 0.1 + i * 0.04, {} as any);
    expect(leg.keys.length).toBe(MAX_CAMERA_KEYS);
    expect(insertKey(leg, 0.99, {} as any)).toBeNull();
  });
});

describe("camera detours (stops)", () => {
  it("inserting keeps stops in order, refuses a second one at the same place and beyond the maximum", () => {
    const leg = defaultLeg("road") as Leg;
    leg.cameraStops = [];
    const at = (value: number): CameraStop => ({ ...orbit(2), at: value });
    expect(insertStop(leg, at(0.8))).not.toBeNull();
    expect(insertStop(leg, at(0.3))).not.toBeNull();
    expect(insertStop(leg, at(0.3))).toBeNull();
    expect(leg.cameraStops.map((s) => s.at)).toEqual([0.3, 0.8]);
    insertStop(leg, at(0.5)); insertStop(leg, at(0.6));
    expect(leg.cameraStops).toHaveLength(MAX_CAMERA_STOPS);
    expect(insertStop(leg, at(0.1))).toBeNull();
  });
  it("finds the nearest free place for a stop", () => {
    expect(freeStopAt([], 0.4)).toBe(0.4);
    expect(freeStopAt([{ ...orbit(2), at: 0.4 }], 0.4)).toBe(0.45);
    expect(freeStopAt([], 0)).toBe(0.05);
  });
});

describe("circling a stop (orbit)", () => {
  it("turns what was asked, but never faster than ORBIT_SPEED, and says so", () => {
    expect(orbitMotion("free", { turnBy: 90 }, 4)).toMatchObject({ turn: 90, capped: false });
    expect(orbitMotion("free", { turnBy: 90 }, 1)).toMatchObject({ turn: ORBIT_SPEED, capped: true });
    expect(orbitMotion("free", { turnBy: -90 }, 1).turn).toBe(-ORBIT_SPEED);
    expect(orbitMotion("free", {}, 10).turn).toBe(ORBIT_TURN);
  });
  it("a flat video does not turn: it pushes in", () => {
    expect(orbitMotion("2d", { turnBy: 90 }, 4)).toMatchObject({ turn: 0, flat: true });
  });
  it("tells how long to stay for the full turn, in half seconds", () => {
    expect(orbitStayFor({ turnBy: 90 })).toBe(2);
    expect(orbitStayFor({ turnBy: -180 })).toBe(4);
    expect(orbitStayFor({ turnBy: 100 })).toBe(2.5);
    expect(orbitStayFor({ turnBy: 360, speed: 90 })).toBe(4);
    expect(orbitCapText(45, 1, { turnBy: 90 })).toBe("Turns 45° in 1 s: at most 45°/s. Stay 2 s for the full 90°.");
  });
  it("the bearing is worked out from the start: a half or whole circle can't flip", () => {
    expect(orbitBearing(10, 180, 0)).toBe(10);
    expect(orbitBearing(10, 180, 1)).toBe(190);
    expect(orbitBearing(10, -180, 1)).toBe(-170);
    let last = orbitBearing(0, 180, 0);
    for (let s = 0.01; s <= 1; s += 0.01) { const b = orbitBearing(0, 180, s); expect(b).toBeGreaterThanOrEqual(last); last = b; }
    expect(orbitBearing(0, 90, 2, "snappy")).toBe(90);
    expect(orbitBearing(0, 90, 0.25, "linear")).toBeCloseTo(22.5, 6);
  });
  it("a set speed says how long the turn takes; the stay and the way back follow it", () => {
    const stop = newOrbit("free", null);
    setOrbit("free", stop, { turnBy: 360 });
    expect(stop.hold).toBe(8);
    expect(orbitSpeedText("free", stop)).toBe("360° in 8 s");
    setOrbit("free", stop, { speed: ORBIT_SPEEDS.max });
    expect([stop.hold, orbitMotion("free", stop.view, stop.hold).seconds]).toEqual([4, 4]);
    // A stay chosen by hand is kept: the turn is over sooner, and then the camera is still.
    stop.hold = 5;
    setOrbit("free", stop, { speed: 80 });
    expect(stop.hold).toBe(5);
    expect(orbitSpeedText("free", stop)).toBe("360° in 4.5 s, then still for 0.5 s");
    setOrbit("free", stop, { speed: undefined });
    expect(stop.hold).toBe(8);
    expect("speed" in stop.view).toBe(false);
    // A fast circle is fast on its way back, too; a slow one is not slower than usual.
    expect([stopFlyOut("free", { flyOut: 1, hold: 3, view: { look: "stop", turnBy: 180, speed: 90 } }), stopFlyOut("free", { flyOut: 1, hold: 12, view: { look: "stop", turnBy: 180, speed: 15 } })]).toEqual([2, 4]);
  });
  it("the way back is the short way, but half a circle goes on in the circle's own direction", () => {
    expect(orbitTurnBack(90, 0, 90)).toBe(-90);
    expect(orbitTurnBack(180, 0, 180)).toBe(180);
    expect(orbitTurnBack(-180, 0, -180)).toBe(-180);
    expect(orbitTurnBack(10, 20, 0)).toBe(10);
  });
  it("what the circle leaves to unwind: 180° goes on round, 90° unwinds 90°, a whole turn none, flat none", () => {
    expect(orbitUnwind("free", { turnBy: 180 }, 10)).toBe(180);
    expect(orbitUnwind("free", { turnBy: 90 }, 10)).toBe(90);
    expect(orbitUnwind("free", { turnBy: 270 }, 10)).toBe(90);
    expect(orbitUnwind("free", { turnBy: 360 }, 10)).toBe(0);
    expect(orbitUnwind("2d", { turnBy: 90 }, 10)).toBe(0);
  });
  it("the way back never turns faster than the circle: 180° back takes 4 s, whatever its setting", () => {
    expect(stopFlyOut("free", orbit(10, 180, 1))).toBe(4);
    expect(stopFlyOut("free", orbit(10, 90, 3))).toBe(3);
    expect(stopFlyOut("free", { flyOut: 1.5, hold: 5, view: { look: "marker" } })).toBe(1.5);
  });
  it("words for the turn side", () => {
    expect([turnSide(90), turnSide(-90)]).toEqual(["clockwise", "anticlockwise"]);
    expect(mapTurnWords(90)).toBe("(the map turns anticlockwise)");
  });
  it("a new circle stays for the pause and its way back (at least 2 s, in half seconds)", () => {
    expect(newOrbit("free", null).hold).toBe(2.5);
    expect(newOrbit("free", 1).hold).toBe(2);
    const long = newOrbit("free", 10);
    expect([long.hold, orbitPause("free", long, true)]).toEqual([7.5, 10]);
  });
  it("a circle says how long a pause it needs, or that the marker travels on", () => {
    const wait = (stop: CameraStop, pause: number | null, waits: Leg["waits"] = []) => orbitWait("free", waits, stop, pause, true);
    expect(wait(orbit(3), 4)).toBeNull();
    expect(wait(orbit(3), 2)).toBe(5.5);
    expect(wait(orbit(2.2), null)).toBe(5); // in half seconds
    expect(wait({ ...orbit(3), at: 0.5 }, 9)).toBe("travels");
    expect(wait({ ...orbit(3), at: 0.5 }, null, [{ at: 0.5, seconds: 4.5, note: "" }])).toBeNull();
    expect(wait({ ...orbit(3), at: 0.5 }, null, [{ at: 0.5, seconds: 2, note: "" }])).toBe(4.5);
    expect(wait({ ...orbit(3), view: { look: "marker" } }, null)).toBeNull();
  });
  describe("the marker waits for the circle", () => {
    const trip = (hold: number) => {
      const project = emptyProject();
      project.video.view3d.mode = "free";
      project.stops = [0, 1, 2].map((i) => createStop(`S${i}`, 47 + i, 11));
      const [team] = project.teams;
      team.stopIds = project.stops.map((stop) => stop.id);
      team.legs = [defaultLeg("road", 6), defaultLeg("road", 6)].map((leg) => ({ ...leg, autoDuration: false, hold }));
      const [leg] = team.legs;
      return { project, team, leg, fit: (stop: CameraStop) => fitCircle(project, team, 0, stop) };
    };
    it("its pause is as long as the circle and its way back need, and follows it down again", () => {
      const { project, leg, fit } = trip(1);
      const stop = newOrbit("free", null);
      leg.cameraStops.push(stop);
      expect(fit(stop)).toBe("The pause is now 5 s, so that the circle fits in.");
      setOrbit("free", stop, { turnBy: 360 });
      fit(stop);
      expect(leg.hold).toBe(10.5);
      setOrbit("free", stop, { speed: 90 });
      fit(stop);
      expect(leg.hold).toBe(6.5);
      expect(fit(stop)).toBe("");
      leg.cameraStops.pop();
      expect(fit(stop)).toBe("The pause is 1 s again.");
      expect(leg.hold).toBe(1);
      // The trip clock says how long the marker waits.
      project.timing.mode = "clock";
      leg.cameraStops.push(stop);
      expect([fit(stop), leg.hold]).toEqual(["", 1]);
    });
    it("a longer pause stays as it is, one changed since is the user's, and what else needs the pause keeps it", () => {
      const own = trip(12);
      const stop = newOrbit("free", null);
      own.leg.cameraStops.push(stop);
      expect([own.fit(stop), own.leg.hold]).toEqual(["", 12]);
      const set = trip(0);
      set.leg.cameraStops.push(stop);
      set.fit(stop);
      set.leg.hold = 7;
      set.leg.cameraStops.pop();
      set.fit(stop);
      expect(set.leg.hold).toBe(7);
      const event = trip(0);
      event.leg.cameraStops.push(stop);
      event.fit(stop);
      event.leg.event = "Arrived";
      event.leg.cameraStops.pop();
      event.fit(stop);
      expect(event.leg.hold).toBe(3);
      // Shorter by hand: another change than one of the circle's times leaves it.
      const short = trip(0);
      short.leg.cameraStops.push(stop);
      short.fit(stop);
      short.leg.hold = 2;
      expect([fitCircle(short.project, short.team, 0, null), short.leg.hold]).toEqual(["", 2]);
      fitPause(short.project, short.team, 0, "event");
      expect(short.leg.hold).toBe(2);
    });
    it("at a wait along the way the wait gets longer, as far as the leg has room", () => {
      const { leg, fit } = trip(0);
      leg.waits = [{ at: 0.5, seconds: 1, note: "" }];
      const stop = { ...newOrbit("free", null), at: 0.5 };
      leg.cameraStops.push(stop);
      fit(stop);
      expect([leg.waits[0].seconds, leg.hold]).toEqual([4, 0]);
      setOrbit("free", stop, { turnBy: 360 });
      fit(stop);
      expect(leg.waits[0].seconds).toBe(4.8);
      leg.cameraStops.pop();
      expect(fit(stop)).toBe("The wait is 1 s again.");
      expect(leg.waits).toEqual([{ at: 0.5, seconds: 1, note: "" }]);
    });
    /** The four things that bring a pause, each switched on and off. */
    const things = (leg: Leg) => {
      const stop = newOrbit("free", null);
      return {
        circle: (on: boolean) => { if (on) leg.cameraStops.push(stop); else leg.cameraStops = []; },
        zoom: (on: boolean) => { leg.keys = on ? [{ at: 1, zoom: 12, angle: null, look: null }] : []; },
        step: (on: boolean) => { leg.shot = on ? { kind: "trip", name: "", bounds: null } : null; },
        event: (on: boolean) => { leg.event = on ? "Summit" : ""; },
      };
    };
    it("two things in one pause, on and off in any order, also with the trip clock or a file in between: only the user's pause is left", () => {
      const kinds = ["circle", "zoom", "step", "event"] as const;
      for (const hold of [0, 1.5]) for (const a of kinds) for (const b of kinds) for (const between of ["", "file", "clock"]) for (const first of [a, b]) {
        if (a === b) continue;
        const made = trip(hold);
        let { project } = made;
        const on = things(made.leg);
        for (const kind of [a, b]) { on[kind](true); fitPause(project, project.teams[0], 0, kind); }
        const most = project.teams[0].legs[0].hold;
        if (between === "file") project = readProject(JSON.parse(JSON.stringify(serializeProject(project))));
        if (between === "clock") project.timing.mode = "clock";
        const team = project.teams[0];
        const off = things(team.legs[0]);
        for (const kind of [first, first === a ? b : a]) { off[kind](false); fitPause(project, team, 0); expect(team.legs[0].hold).toBeLessThanOrEqual(most); }
        expect(team.legs[0].hold, `${hold} s: ${a}, ${b}, first off ${first}, ${between}`).toBe(hold);
      }
    });
    it("a stop in between that becomes a bend point, or a stop that goes, doesn't take another circle's pause", () => {
      const { project, team } = trip(0);
      for (const i of [0, 1]) { const stop = newOrbit("free", null); team.legs[i].cameraStops = [stop]; fitCircle(project, team, i, stop); }
      expect(team.legs.map((leg) => leg.hold)).toEqual([5, 5]);
      const runs = legRuns(project, team).map((run) => ({ ...run }));
      project.stops[1].showMarker = false;
      tidyRuns(project);
      reconcileStops(project, team, runs);
      settlePauses(project);
      const [travels, circle] = team.legs[0].cameraStops;
      expect([travels.at, circle.at, team.legs[1].hold]).toEqual([0.5, 1, 5]);
      setOrbit("free", travels, { turnBy: 45 });
      expect([fitCircle(project, team, 0, travels), team.legs[1].hold]).toEqual(["", 5]);
      team.legs[0].cameraStops = [];
      expect([settlePauses(project), team.legs[1].hold]).toEqual(["The pause of 5 s is gone too.", 0]);
      // Removed: a leg that goes nowhere hands on what happens there, not the pause of its circle.
      const other = trip(0);
      other.project.stops[1].lat = other.project.stops[2].lat;
      const stop = newOrbit("free", null);
      other.team.legs[1].cameraStops = [stop];
      fitCircle(other.project, other.team, 1, stop);
      removeStopFromTeam(other.team, 2, other.project.stops);
      settlePauses(other.project);
      expect(other.team.legs.map((leg) => leg.hold)).toEqual([0]);
    });
    it("the cards of joined legs keep their detour when another leg of the run changed", () => {
      const { project, team } = trip(0);
      project.stops[1].showMarker = false;
      const stop = newOrbit("free", null);
      team.legs[0].cameraStops.push(stop);
      syncRun(project, team, 0);
      team.legs[1].zoom = 9;
      const list = team.legs[0].cameraStops;
      syncRun(project, team, 1);
      expect([team.legs[0].zoom, team.legs[0].cameraStops === list, list[0] === stop, team.legs[1].cameraStops[0] === stop]).toEqual([9, true, true, false]);
    });
  });
  it("a detour in a pause stays as long as fits, or says how long a pause it needs", () => {
    expect(fitStay(8, 2, 1, 2)).toEqual({ hold: 2, lengthen: null });
    expect(fitStay(5, 2, 1, 2)).toEqual({ hold: 1.5, lengthen: null });
    expect(fitStay(4, 2, 1, 2)).toEqual({ hold: 2, lengthen: 5.5 });
  });
  it("fitOrbitBack grows the way back to what a longer turn needs, and follows a default value back down", () => {
    const stop = orbit(10, 180, 2);
    fitOrbitBack("free", stop, 0); // the turn needs 4 s
    expect(stop.flyOut).toBe(4);
    stop.view.turnBy = 90;
    fitOrbitBack("free", stop, 4); // 4 s was the default for the old need: follows down
    expect(stop.flyOut).toBe(2);
    const own = orbit(10, 180, 4.5); // set by hand: more than the 4 s the turn needs
    own.view.turnBy = 90;
    fitOrbitBack("free", own, 4);
    expect(own.flyOut).toBe(4.5); // kept
    const grows = orbit(10, 90, 3);
    grows.view.turnBy = 180;
    fitOrbitBack("free", grows, 2);
    expect(grows.flyOut).toBe(4); // only grows to the need
    expect(orbitNeed("free", own)).toBe(2);
  });
});

describe("takeView", () => {
  const view = { center: [47.123456789, 13.987654321] as [number, number], zoom: 9.26, pitch: 52.4, bearing: 190.2 };
  it("takes zoom, tilt and turn in Free 3D and follows the marker", () => {
    const move = { at: 0.5, zoom: null, angle: null, look: null } as CameraKey;
    takeView(move, view, { free: true, looks: false });
    expect(move).toEqual({ at: 0.5, zoom: 9.5, angle: { pitch: 52, bearing: -170 }, look: null });
  });
  it("takes no angle in a flat video, and the place when it looks there", () => {
    const move = { at: 0.5, zoom: null, angle: { pitch: 30, bearing: 5 }, look: null } as CameraKey;
    takeView(move, view, { free: false, looks: true });
    expect(move.angle).toBeNull();
    expect(move.look).toEqual({ name: "this view", lat: 47.123457, lng: 13.987654 });
  });
  it("keeps tilt and zoom inside their limits", () => {
    const move = { at: 0.5, zoom: null, angle: null, look: null } as CameraKey;
    takeView(move, { ...view, zoom: 30, pitch: 85 }, { free: true, looks: false });
    expect(move.zoom).toBe(18);
    expect(move.angle?.pitch).toBe(70);
  });
});

describe("move span", () => {
  const leg = (keys: CameraKey[]) => ({ keys, waits: [], easing: "linear" } as unknown as Leg);
  it("a move with a length covers that many seconds of the run, ending at its point", () => {
    const moving = { at: 0.5, seconds: 2 } as CameraKey;
    const span = moveSpan(leg([moving]), moving, 10);
    expect(span.at).toBeCloseTo(0.5);
    expect(span.to - span.from).toBeCloseTo(0.2);
  });
  it("without a length it starts at the move before", () => {
    const first = key(0.2), second = key(0.6);
    const span = moveSpan(leg([first, second]), second, 10);
    expect(span.from).toBeCloseTo(0.2);
    expect(span.to).toBeCloseTo(0.6);
    expect(span.points).toHaveLength(2);
  });
});

describe("this leg's camera for later legs", () => {
  it("goes to later legs of the same travel mode, with the zoom on arrival and its pause; their own moves, detours and steps stay", () => {
    const project = emptyProject();
    const team = project.teams[0];
    const stops = Array.from({ length: 6 }, (_, i) => createStop(`S${i}`, 47 + i, 11));
    project.stops.push(...stops);
    team.stopIds = stops.map((stop) => stop.id);
    team.legs = [defaultLeg("flight"), defaultLeg("flight"), defaultLeg("walk"), defaultLeg("flight"), defaultLeg("flight")];
    const [early, source, walk, later, last] = team.legs;
    expect(laterCameras(project, team, 1)).toEqual({ later: 2, other: 0 });
    Object.assign(source, { camera: "follow", zoom: 6, curve: "gentle", flowing: true, blend: 0.35, angle: { pitch: 40, bearing: 30 }, keys: [{ ...key(0.4), zoom: 7 }, { ...key(1), zoom: 10, angle: null, look: null, seconds: 4, anchor: "end" }] });
    const detour = { ...orbit(2), at: 0.5 };
    Object.assign(later, { keys: [{ ...key(0.3), zoom: 5, look: null }], cameraStops: [detour], shot: { kind: "trip", name: "", bounds: null }, hold: 2 });
    last.keys = Array.from({ length: MAX_CAMERA_KEYS }, (_, i) => ({ ...key(0.1 * (i + 1)), zoom: 5, look: null }));
    expect(laterCameras(project, team, 1)).toEqual({ later: 2, other: 2 });
    expect(useCameraLater(project, team, 1)).toEqual({ changed: 2, full: 1 });
    expect(later).toMatchObject({ camera: "follow", zoom: 6, curve: "gentle", flowing: true, blend: 0.35, angle: { pitch: 40, bearing: 30 }, cameraStops: [detour], shot: { kind: "trip" }, hold: 5 });
    expect(later.keys.map(({ at, zoom, seconds }) => [at, zoom, seconds])).toEqual([[0.3, 5, undefined], [1, 10, 4]]);
    expect(later.angle).not.toBe(source.angle);
    expect(last.keys).toHaveLength(MAX_CAMERA_KEYS);
    for (const other of [early, walk]) expect(other).toMatchObject({ camera: "auto", zoom: null, keys: [] });
    // Back to the video's camera: the zoom on arrival and what it added to the pause go, too.
    Object.assign(source, { ...defaultLeg("flight"), keys: [] });
    useCameraLater(project, team, 1);
    expect(later).toMatchObject({ camera: "auto", zoom: null, angle: null, hold: 2 });
    expect(later.keys).toHaveLength(1);
    expect(laterCameras(project, team, 1)).toEqual({ later: 2, other: 0 });
  });
});
