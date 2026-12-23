import { easedProgress, uneasedProgress } from "./geo";
import type { LegTimes, Timeline } from "./clock";
import { legRuns } from "./runs";
import type { Leg, LegWait, Project, Team } from "./types";

// Waits along a leg (`leg.waits`): the marker stops at a share of the way for some seconds while
// the video clock and the camera go on. The leg keeps its length: the waits take their time out
// of the travel, and the moving parts keep the leg's motion curve (`easing`) between them.
// Everything here is a pure function of the time share, so preview, scrubbing and export agree.

/** Most waits along one leg (or run of legs joined at bend points). */
export const MAX_WAITS = 4;

/** The next new wait is as long as the last one set (while the app is open). */
export const nextWait = { seconds: 2 };

/** Longest caption of a wait (characters). */
export const WAIT_NOTE = 60;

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

/**
 * The video seconds the run of leg `index` travels, which waits along it take their time from:
 * with the trip clock (`times`: the team's own schedule) from its first departure to its last
 * arrival at the clock's scale, else the sum of its legs' seconds.
 */
export function runSeconds(project: Pick<Project, "stops" | "timing">, team: Team, times: LegTimes[] | null, index: number) {
  const run = legRuns(project, team)[index] ?? { first: index, last: index };
  if (times?.[run.first] && times[run.last]) return Math.max(0, ((times[run.last].arrive - times[run.first].depart) / 60) * project.timing.scale);
  let seconds = 0;
  for (let k = run.first; k <= run.last; k += 1) seconds += team.legs[k]?.duration ?? 0;
  return seconds;
}

/**
 * Changes a leg's waits (`mutate`) and tidies them: `at` on whole percents within 5–95 % and at
 * least 5 % apart (a clash moves the later one on, or drops it with no room), seconds within
 * 0.5–30, sorted. When the first wait comes or the last goes, camera moves are carried over
 * (`seconds`: the run's video seconds). Returns true if the camera moves changed. The caller
 * keeps the run in step (`syncRun`).
 */
export function editWaits(leg: Leg, mutate: (waits: LegWait[]) => void, seconds: number): boolean {
  const before = structuredClone(leg.waits);
  mutate(leg.waits);
  const tidy = leg.waits
    .map((wait) => Object.assign(wait, { at: Math.round(Math.max(0.05, Math.min(0.95, wait.at)) * 100) / 100, seconds: Math.max(0.5, Math.min(30, wait.seconds)) }))
    .sort((a, b) => a.at - b.at)
    .filter((wait, i, all) => {
      if (i > 0 && wait.at - all[i - 1].at < 0.049) wait.at = Math.round((all[i - 1].at + 0.05) * 100) / 100;
      return wait.at <= 0.95;
    })
    .slice(0, MAX_WAITS);
  leg.waits.splice(0, leg.waits.length, ...tidy);
  const keys = JSON.stringify(leg.keys);
  carryMoves(leg.keys, leg.easing, before, leg.waits, seconds);
  return JSON.stringify(leg.keys) !== keys;
}

/** A wait with a caption, placed in video time (whole video, with the opening). */
export interface TimedWait {
  team: number;
  /** The run's first leg (where its waits are kept) and the wait's place in its list. */
  leg: number;
  index: number;
  start: number;
  end: number;
  note: string;
}

let memo: { key: string; list: TimedWait[] } | null = null;

/**
 * When the waits of team `t`'s run starting at leg `first` happen, in video time (whole video,
 * with the opening). A run travels for its video seconds (`runSeconds`) up to its arrival, so it
 * starts that long before; each wait's span is a share of that time.
 */
export function waitTimes(project: Project, timeline: Timeline, t: number, first: number): { start: number; end: number }[] {
  const team = project.teams[t];
  const lead = team?.legs[first];
  if (!lead?.waits.length) return [];
  const run = legRuns(project, team)[first] ?? { first, last: first };
  const arrival = timeline.arrivals.find((candidate) => candidate.team === t && candidate.leg === run.last);
  if (!arrival) return [];
  const seconds = runSeconds(project, team, timeline.schedules?.[t] ?? null, first);
  const begin = arrival.at - seconds;
  return waitSpans(lead.waits, lead.easing, seconds).map((span) => ({ start: begin + span.start * seconds, end: begin + span.end * seconds }));
}

/**
 * Every wait with a caption, of every team, in video time and time order. A run travels for its
 * video seconds (`runSeconds`) up to its arrival, so it starts that long before; the wait's span
 * is a share of that time.
 */
export function timedWaits(project: Project, timeline: Timeline): TimedWait[] {
  const noted = project.teams.map((team) => team.legs.map((leg) => (leg.waits.some((wait) => wait.note) ? [leg.waits, leg.easing, leg.duration, leg.depart] : null)));
  if (!noted.some((legs) => legs.some(Boolean))) return [];
  const key = JSON.stringify([noted, project.timing, project.stops.filter((stop) => !stop.showMarker).map((stop) => stop.id),
    timeline.arrivals.map((arrival) => [arrival.team, arrival.leg, arrival.at.toFixed(4)])]);
  if (memo?.key === key) return memo.list;
  const list: TimedWait[] = [];
  project.teams.forEach((team, t) => {
    const runs = legRuns(project, team);
    runs.forEach((run, i) => {
      const lead = team.legs[run.first];
      if (i !== run.first || !lead.waits.some((wait) => wait.note)) return;
      waitTimes(project, timeline, t, run.first).forEach((span, w) => {
        const { note } = lead.waits[w];
        if (note) list.push({ team: t, leg: run.first, index: w, start: span.start, end: span.end, note });
      });
    });
  });
  list.sort((a, b) => a.start - b.start);
  memo = { key, list };
  return list;
}
