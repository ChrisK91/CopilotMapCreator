import { describe, expect, it } from "vitest";
import { MAX_CAMERA_KEYS, MAX_CAMERA_STOPS } from "../../../src/model/project";
import { freeKeyAt, insertKey, moveSpan, takeView } from "../../../src/model/cameraKeys";
import {
  ORBIT_FLY_IN, ORBIT_SPEED, ORBIT_TURN, fitOrbitBack, fitStay, freeStopAt, insertStop, mapTurnWords, newOrbit, orbitBearing, orbitCapText, orbitEase,
  orbitMotion, orbitNeed, orbitStayFor, orbitTurnBack, orbitUnwind, orbitWait, stopFlyOut, turnSide,
} from "../../../src/model/cameraStops";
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
    expect(orbitStayFor(90)).toBe(2);
    expect(orbitStayFor(-180)).toBe(4);
    expect(orbitStayFor(100)).toBe(2.5);
    expect(orbitCapText(45, 1, 90)).toBe("Turns 45° in 1 s: at most 45°/s. Stay 2 s for the full 90°.");
  });
  it("the bearing is worked out from the start: a half or whole circle can't flip", () => {
    expect(orbitBearing(10, 180, 0)).toBe(10);
    expect(orbitBearing(10, 180, 1)).toBe(190);
    expect(orbitBearing(10, -180, 1)).toBe(-170);
    let last = orbitBearing(0, 180, 0);
    for (let s = 0.01; s <= 1; s += 0.01) { const b = orbitBearing(0, 180, s); expect(b).toBeGreaterThanOrEqual(last); last = b; }
    expect(orbitEase(-1)).toBe(0);
    expect(orbitEase(2)).toBe(1);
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
  it("a new circle stays for the pause (at least 2 s, in half seconds), and for the way back when the pause ends the video", () => {
    expect(newOrbit("free", null).hold).toBe(4);
    expect(newOrbit("free", 10).hold).toBe(9.5); // 10 - ORBIT_FLY_IN
    expect(10 - ORBIT_FLY_IN).toBe(9.5);
    expect(newOrbit("free", 1).hold).toBe(2);
    const last = newOrbit("free", 10, true);
    expect(last.hold + last.flyIn + last.flyOut).toBeLessThanOrEqual(10 + 1e-9);
  });
  it("a circle says how long a pause it needs, or that the marker travels on", () => {
    expect(orbitWait([], orbit(3), 4)).toBeNull();
    expect(orbitWait([], orbit(3), 2)).toBe(3.5);
    expect(orbitWait([], orbit(2.2), null)).toBe(3); // in half seconds
    expect(orbitWait([], { ...orbit(3), at: 0.5 }, 9)).toBe("travels");
    expect(orbitWait([{ at: 0.5, seconds: 4, note: "" }], { ...orbit(3), at: 0.5 }, null)).toBeNull();
    expect(orbitWait([], { ...orbit(3), view: { look: "marker" } }, null)).toBeNull();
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
