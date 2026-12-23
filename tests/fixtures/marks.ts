import type { CameraKey, CameraStop, LegWait } from "../../src/model/types";

/** Things on a leg, for tests of their times. */
export const waitFixture = (at: number, seconds: number, note = ""): LegWait => ({ at, seconds, note });
export const cameraKeysFixture = (at: number, zoom: number, own: Partial<CameraKey> = {}): CameraKey => ({ at, zoom, angle: null, look: null, ...own });
/** Zooms in for a second, 0.5 s there and back: 2 s in all. */
export const zoomFixture = (at: number): CameraStop => ({ at, hold: 1, flyIn: 0.5, flyOut: 0.5, view: { look: "marker", zoomBy: 2 } });
/** A half circle. */
export const circleFixture = (at: number, hold: number): CameraStop => ({ at, hold, flyIn: 0.5, flyOut: 2, view: { look: "stop", turnBy: 180 } });
/** Holds a view of a place for a second. */
export const holdFixture = (at: number): CameraStop => ({ at, hold: 1, flyIn: 0.5, flyOut: 0.5, view: { look: "place", name: "Lunch", center: [50.4, 9.8], zoom: 9, pitch: 0, bearing: 0 } });
