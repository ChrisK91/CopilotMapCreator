import { easedProgress, uneasedProgress } from "./geo";
import type { LegWait } from "./types";

// Waits along a leg (`leg.waits`): the marker stops at a share of the way for some seconds while
// the video clock and the camera go on. The leg keeps its length: the waits take their time out
// of the travel, and the moving parts keep the leg's motion curve (`easing`) between them.
// Everything here is a pure function of the time share, so preview, scrubbing and export agree.

/** Most waits along one leg (or run of legs joined at bend points). */
export const MAX_WAITS = 4;

/** Seconds over which the marker slows into a wait and speeds up out of it (no dead stop). */
export const WAIT_EASE = 0.5;

/** Waits take at most this share of a leg's time; longer ones are shortened in proportion. */
const MOST_WAITING = 0.8;

/**
 * The plan of a run with waits: the share of motion (before the curve) against the share of
 * time, a polyline with a flat stretch for each wait; and the rounding of each corner.
 */
interface Plan {
  points: [time: number, motion: number][];
  /** Half the width (time share) of the rounding at each point; 0 at both ends. */
  round: number[];
}

const plans = new Map<string, Plan | null>();

function planFor(waits: LegWait[], easing: string, seconds: number): Plan | null {
  if (!waits.length || !(seconds > 0)) return null;
  const id = `${easing}|${seconds}|${waits.map((wait) => `${wait.at}:${wait.seconds}`).join(",")}`;
  const known = plans.get(id);
  if (known !== undefined) return known;
  let shares = waits.map((wait) => Math.max(0, wait.seconds) / seconds);
  const total = shares.reduce((sum, share) => sum + share, 0);
  if (total > MOST_WAITING) shares = shares.map((share) => (share * MOST_WAITING) / total);
  const moving = 1 - Math.min(total, MOST_WAITING);
  const points: [number, number][] = [[0, 0]];
  let waited = 0;
  waits.forEach((wait, i) => {
    // The marker reaches the wait's place when the curve does: `at` is a share of the way.
    const motion = uneasedProgress(wait.at, easing);
    const start = motion * moving + waited;
    points.push([start, motion], [start + shares[i], motion]);
    waited += shares[i];
  });
  points.push([1, 1]);
  const ease = WAIT_EASE / seconds;
  const round = points.map((point, i) => (i === 0 || i === points.length - 1 ? 0
    : Math.max(0, Math.min(ease, (point[0] - points[i - 1][0]) / 2, (points[i + 1][0] - point[0]) / 2))));
  const plan = { points, round };
  if (plans.size > 200) plans.clear();
  plans.set(id, plan);
  return plan;
}

const slope = (a: [number, number], b: [number, number]) => (b[0] - a[0] > 1e-9 ? (b[1] - a[1]) / (b[0] - a[0]) : 0);

/** The share of motion at time share `raw`: flat during each wait, the corners rounded (speed changes smoothly). */
function motionAt(plan: Plan, raw: number): number {
  const { points, round } = plan;
  const t = Math.max(0, Math.min(1, raw));
  for (let i = 1; i < points.length - 1; i += 1) {
    const r = round[i];
    if (r > 0 && Math.abs(t - points[i][0]) < r) {
      // A parabola from the slope before to the slope after: same ends, so the rest is unchanged.
      const before = slope(points[i - 1], points[i]);
      const after = slope(points[i], points[i + 1]);
      const x = t - (points[i][0] - r);
      return points[i][1] - r * before + before * x + ((after - before) * x * x) / (4 * r);
    }
  }
  let k = 0;
  while (k < points.length - 2 && t > points[k + 1][0]) k += 1;
  const [a, b] = [points[k], points[k + 1]];
  return a[1] + slope(a, b) * (t - a[0]);
}

/**
 * Eased progress through a run at time share `raw`, with its waits: the leg's motion curve,
 * stopped at each wait for its seconds (`seconds`: the run's length in video seconds). Without
 * waits it is exactly `easedProgress`.
 */
export function waitedProgress(raw: number, easing: string, waits: LegWait[], seconds: number): number {
  const plan = planFor(waits, easing, seconds);
  if (!plan) return easedProgress(raw, easing);
  return easedProgress(motionAt(plan, raw), easing);
}

/** When each wait happens, as shares of the run's time (for the timeline). */
export function waitSpans(waits: LegWait[], easing: string, seconds: number): { start: number; end: number }[] {
  const plan = planFor(waits, easing, seconds);
  if (!plan) return [];
  return waits.map((_, i) => ({ start: plan.points[1 + 2 * i][0], end: plan.points[2 + 2 * i][0] }));
}

/**
 * Camera moves are at a share of the way on a leg without waits and at a share of its time on a
 * leg with waits. When the first wait comes or the last one goes, the moves are carried over so
 * they stay where the marker is: `before` and `after` are the leg's waits before and after.
 */
export function carryMoves(keys: { at: number }[], easing: string, before: LegWait[], after: LegWait[], seconds: number) {
  if (Boolean(before.length) === Boolean(after.length)) return;
  for (const key of keys) {
    if (after.length) {
      // The first moment the marker is at the move's share of the way.
      let low = 0;
      let high = 1;
      for (let step = 0; step < 30; step += 1) {
        const middle = (low + high) / 2;
        if (waitedProgress(middle, easing, after, seconds) < key.at) low = middle;
        else high = middle;
      }
      key.at = (low + high) / 2;
    } else {
      key.at = waitedProgress(key.at, easing, before, seconds);
    }
    key.at = Math.max(0.01, Math.min(0.99, Math.round(key.at * 100) / 100));
  }
  // Two moves at the same point would be a hard cut (as when a file is read).
  keys.forEach((key, i) => { if (i > 0 && key.at - keys[i - 1].at < 0.01) key.at = Math.min(0.99, keys[i - 1].at + 0.01); });
}
