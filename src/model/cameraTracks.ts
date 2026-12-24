import { ease, unease } from "./easing";
import type { CameraKey, Leg, VideoCamera } from "./types";

// A leg's camera moves as tracks (zoom, angle, place to look at): each is a list of points, and
// between two points the value eases along a curve. A move can have its own length (`seconds`
// with an anchor), which measures the whole leg in time; without any, a move simply takes the
// stretch since the move before (as it always did). "Flowing" glides numbers through the points
// without settling at each one.

/** How the moves of a leg are paced at one moment. */
export interface Pace {
  curve: string;
  flowing: boolean;
  /** The share of the run's travel time now, and that time in seconds (for moves with a length). */
  raw?: number;
  seconds?: number;
}

export const pace = (leg: Pick<Leg, "curve" | "flowing">, camera: Pick<VideoCamera, "curve" | "flowing"> | undefined, timing?: { raw: number; seconds: number }): Pace => ({
  curve: leg.curve ?? camera?.curve ?? "ease",
  flowing: leg.flowing ?? camera?.flowing ?? false,
  ...(timing ? { raw: timing.raw, seconds: timing.seconds } : {}),
});

/** A point of a track: reached by `to`, left from `from` (the move's span; a move without a length starts where the one before arrived). */
export interface TrackPoint<T> { at: number; value: T; from: number; to: number; settles: boolean }

/** Whether the leg's moves are measured in time: some move has its own length and the run's time is known. */
const inTime = (leg: Pick<Leg, "keys">, p: Pace) => p.raw !== undefined && !!p.seconds && p.seconds > 0 && leg.keys.some((key) => key.seconds);

/** Where along a track (the eased progress, or in time) the pace is now, and a move's point on it. */
export const trackNow = (leg: Pick<Leg, "keys">, p: Pace, t: number) => (inTime(leg, p) ? p.raw! : t);
const keyPoint = (leg: Pick<Leg, "keys" | "waits" | "easing">, p: Pace, key: CameraKey) => (inTime(leg, p) && !leg.waits.length && key.at > 0 ? unease(leg.easing, key.at) : key.at);

/** What a move gets at least (seconds) after one that runs on into it. */
const LEAST_SECONDS = 0.5;
/** Less than this before the next move's point is no room for it (seconds): the move before is cut back. */
const TOO_LITTLE_SECONDS = 0.2;

/**
 * The track of one property: `base` at the start, then each move that sets it. `settles`: the move has its own
 * length, so a flowing track still comes to rest there.
 */
export function track<T>(leg: Pick<Leg, "keys" | "waits" | "easing">, p: Pace, base: T, entries: { key: CameraKey; value: T }[]): TrackPoint<T>[] {
  const time = inTime(leg, p);
  const points: TrackPoint<T>[] = [{ at: 0, value: base, from: 0, to: 0, settles: false }];
  const add = (at: number, value: T, key: CameraKey) => {
    const last = points[points.length - 1];
    const anchor = time && key.seconds ? key.anchor ?? "end" : "end";
    // A move that goes on after its point ends before the next one's. When that one ends at its point and would be
    // left with too little time (it would be a cut), end early enough to leave it half a second (or half of what there is).
    if (last.settles && last.to > last.at) {
      if (anchor !== "end") last.to = Math.min(last.to, at);
      else if (at - last.to < TOO_LITTLE_SECONDS / p.seconds!) last.to = Math.min(last.to, Math.max((last.from + at) / 2, at - LEAST_SECONDS / p.seconds!));
    }
    const before = last.to;
    let from = before;
    let to = at;
    if (time && key.seconds) {
      const length = key.seconds / p.seconds!;
      from = anchor === "end" ? at - length : anchor === "centre" ? at - length / 2 : at;
      to = anchor === "end" ? at : anchor === "centre" ? at + length / 2 : at + length;
      from = Math.max(from, before);
      to = Math.max(to, from);
    }
    points.push({ at, value, from, to, settles: !!(time && key.seconds) });
  };
  for (const { key, value } of entries) add(keyPoint(leg, p, key), value, key);
  return points;
}

/** The two values around `x`, and how far between them (eased). After the last point the value holds. */
export function between<T>(points: TrackPoint<T>[], x: number, curve: string): { a: T; b: T; s: number } {
  let k = 0;
  while (k + 1 < points.length && points[k + 1].to <= x) k += 1;
  const a = points[k];
  const b = points[k + 1];
  if (!b) return { a: a.value, b: a.value, s: 0 };
  const span = b.to - b.from;
  return { a: a.value, b: b.value, s: x <= b.from ? 0 : span > 0 ? ease(curve, (x - b.from) / span) : 1 };
}

/**
 * Flowing: a monotone cubic (Fritsch–Carlson) through the points, so the value never overshoots
 * a move and doesn't stop at each one; the ends and moves with their own length come to rest.
 */
export function flow(track: TrackPoint<number>[], x: number): number {
  // A move with its own length rests until it begins, and is there when it ends.
  const points: TrackPoint<number>[] = [];
  for (const point of track) {
    const last = points.at(-1);
    const own = point.settles && last;
    if (own && point.from > last.at + 1e-6) points.push({ ...point, at: point.from, value: last.value });
    points.push({ ...point, at: Math.max(own ? point.to : point.at, points.at(-1)?.at ?? 0) });
  }
  const n = points.length;
  if (n === 1 || x >= points[n - 1].at) return points[n - 1].value;
  if (x <= points[0].at) return points[0].value;
  let k = 0;
  while (points[k + 1].at <= x) k += 1;
  const secant = (i: number) => (points[i + 1].value - points[i].value) / Math.max(1e-9, points[i + 1].at - points[i].at);
  const slope = (i: number) => {
    if (i === 0 || i === n - 1 || points[i].settles) return 0;
    const [m0, m1] = [secant(i - 1), secant(i)];
    if (m0 * m1 <= 0) return 0;
    const [h0, h1] = [points[i].at - points[i - 1].at, points[i + 1].at - points[i].at];
    const [w1, w2] = [2 * h1 + h0, h1 + 2 * h0];
    return (w1 + w2) / (w1 / m0 + w2 / m1);
  };
  const [p0, p1] = [points[k], points[k + 1]];
  const h = p1.at - p0.at;
  const t = (x - p0.at) / h;
  const [t2, t3] = [t * t, t * t * t];
  return (2 * t3 - 3 * t2 + 1) * p0.value + (t3 - 2 * t2 + t) * h * slope(k) + (-2 * t3 + 3 * t2) * p1.value + (t3 - t2) * h * slope(k + 1);
}

/** Degrees from one turn to another, the short way round. */
export const shortTurn = (from: number, to: number) => ((((to - from) % 360) + 540) % 360) - 180;

/**
 * Turns made continuous: each one reached the short way round from the one before. The first bearing can turn with the
 * route meanwhile; with `began`, where it was as the first move set off (both counted on past ±180), the way round
 * stays the one it began with.
 */
export function unwrapTurns(points: TrackPoint<{ pitch: number; bearing: number }>[], began?: number | null): TrackPoint<number>[] {
  let last = points[0].value.bearing;
  return points.map((point, i) => {
    if (i === 1 && began != null) last = began;
    if (i > 0) last += shortTurn(last, point.value.bearing);
    return { ...point, value: last };
  });
}
