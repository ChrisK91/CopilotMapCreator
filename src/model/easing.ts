import type { Easing, Leg, VideoCamera } from "./types";

/**
 * Every easing curve of the app in one place. A curve maps progress 0..1 to eased progress 0..1,
 * only rises, and starts at 0 and ends at 1 (`uneaseCurve` finds the inverse by bisection and
 * relies on that). Camera blends ease one progress value and then `mix` it; never ease the
 * channels (centre, zoom, tilt, turn) on their own.
 */
export const EASING_IDS: readonly Easing[] = ["ease", "gentle", "snappy", "linear", "ease-in", "ease-out"];

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

const CURVES: Record<Easing, (x: number) => number> = {
  /** Smoothstep: the app's classic "starts and ends gently". */
  ease: (x) => x * x * (3 - 2 * x),
  /** Sine in-out: softer than Smooth, for long glides. */
  gentle: (x) => (1 - Math.cos(Math.PI * x)) / 2,
  /** Smootherstep: sets off at once, glides in the middle, settles late. */
  snappy: (x) => x * x * x * (x * (6 * x - 15) + 10),
  linear: (x) => x,
  "ease-in": (x) => x * x,
  "ease-out": (x) => 1 - (1 - x) * (1 - x),
};

export const isEasing = (value: unknown): value is Easing => typeof value === "string" && Object.prototype.hasOwnProperty.call(CURVES, value);

/** The curve's value at progress `t` (clamped to 0..1). An unknown name gives Smooth. */
export function ease(curve: string, t: number): number {
  return (isEasing(curve) ? CURVES[curve] : CURVES.ease)(clamp01(t));
}

/** How steep a curve may start or end before it counts as abrupt (Smooth, Softer and Snappy begin and end at 0). */
const ABRUPT = 0.05;
/**
 * The curve for something that lasts `seconds`, without setting off or stopping at full speed: where an end of it is
 * steep (Even, Slow start, Slow end) the speed grows and falls over `SOFT_END` seconds. The others stay as they are.
 */
export const SOFT_END = 0.3;
export function softEase(curve: Easing, t: number, seconds: number): number {
  if (t <= 0 || t >= 1) return clamp01(t);
  if (Math.max(ease(curve, 1e-3), 1 - ease(curve, 1 - 1e-3)) < ABRUPT * 1e-3) return ease(curve, t);
  // The mean of the curve over a window that slides from just before its start to just after its end.
  const window = Math.min(0.5, SOFT_END / Math.max(0.1, seconds));
  const from = t * (1 + window) - window;
  const steps = 24;
  let sum = 0;
  for (let i = 0; i < steps; i += 1) sum += ease(curve, from + ((i + 0.5) / steps) * window);
  return sum / steps;
}

/** The progress at which the curve reaches `value` (bisection; the curves only rise). */
export function unease(curve: string, value: number): number {
  let low = 0;
  let high = 1;
  for (let step = 0; step < 30; step += 1) {
    const middle = (low + high) / 2;
    if (ease(curve, middle) < value) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

/** A curve from a loaded file: a known name, else the fallback. */
export const readCurve = (raw: unknown, fallback: Easing): Easing => (isEasing(raw) ? raw : fallback);

/** A leg's camera motion curve: its own, else the video's (Smooth for files from before). */
export const cameraCurve = (leg: Pick<Leg, "curve"> | undefined, camera: Pick<VideoCamera, "curve"> | undefined): Easing => leg?.curve ?? camera?.curve ?? "ease";
