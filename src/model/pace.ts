import { legKm } from "./geo";
import type { LatLng, Project } from "./types";
import { buildTimeline } from "./clock";
import { CLOCK_SCALE, PACE_FACTOR } from "./project";
import type { Route } from "./Route";
import { legRuns } from "./runs";
import { spreadTenths, timingCopy } from "./timelineEdit";

// Auto pace: a short hop shouldn't take as long as a cross-country flight. Legs whose duration
// wasn't set by hand get one from their distance, growing slowly (logarithmically) so long legs
// don't drag on. "even" gives every such leg the same time instead.

const EVEN_SECONDS = 6;

/** Seconds for a leg of `km` kilometres at pace factor 1: about 3 s for 5 km, 5 s for 50 km, 10 s for 1,500 km. */
export const secondsForDistance = (km: number) => Math.min(20, 2.5 + 1.6 * Math.log(1 + km / 15));

/**
 * A fitted factor (`fitLength`) is six decimals plus this. That is how files say, without a field of their own, that
 * the legs are on tenths of a second, so the video keeps the length asked for. A factor typed by hand, however exact,
 * doesn't end like this: its legs stay on half seconds.
 */
const FIT_MARK = 7.3e-10;
const isFitted = (factor: number) => Math.abs(factor - Math.round(factor * 1e6) / 1e6 - FIT_MARK) < 1e-11;
/** Below the highest factor by a hair, or reading the file would cut the mark off. */
const fitted = (factor: number) => Math.min(PACE_FACTOR.max - 1e-6, Math.round(factor * 1e6) / 1e6) + FIT_MARK;

/**
 * Updates the duration of every leg that follows the pace (in seconds mode).
 * Returns true if any duration changed.
 */
export function applyPace(project: Project, paths: LatLng[][][]): boolean {
  if (project.timing.mode !== "seconds") return false;
  const { pace, paceFactor } = project.timing;
  let changed = false;
  project.teams.forEach((team, t) => {
    const runs = legRuns(project, team);
    const automatic: { leg: (typeof team.legs)[number]; exact: number; seconds: number }[] = [];
    team.legs.forEach((leg, i) => {
      if (!leg.autoDuration) return;
      // Legs joined at bend points are timed as one leg, shared out by distance, so the
      // marker keeps an even speed through the bend points.
      const run = runs[i];
      const kms: number[] = [];
      for (let k = run.first; k <= run.last; k += 1) {
        const path = paths[t]?.[k];
        if (pace === "distance" && !path) return;
        kms.push(path ? legKm(path) : 0);
      }
      const total = kms.reduce((sum, km) => sum + km, 0);
      const share = run.first === run.last ? 1 : total > 0 ? kms[i - run.first] / total : 1 / kms.length;
      const base = (pace === "even" ? EVEN_SECONDS : secondsForDistance(total)) * paceFactor;
      // A single leg rounds to half seconds; a part of a longer leg to tenths.
      const [min, step] = run.first === run.last ? [1, 2] : [0.2, 10];
      const exact = Math.max(min, Math.min(60, base * share));
      automatic.push({ leg, exact, seconds: Math.max(min, Math.min(60, Math.round(base * share * step) / step)) });
    });
    // Fitted to a video length: tenths that add up to it.
    const tenths = isFitted(paceFactor) ? spreadTenths(automatic.map((item) => item.exact)) : null;
    automatic.forEach(({ leg, seconds }, k) => {
      const duration = tenths?.[k] ?? seconds;
      if (duration === leg.duration) return;
      leg.duration = duration;
      changed = true;
    });
  });
  return changed;
}

/** Video lengths this close (seconds) are the same. */
const SAME = 0.05;

/**
 * Makes the whole video `seconds` long: `value` is the length factor (or, on the trip clock, the seconds per trip
 * hour) that does it; legs set by hand, pauses, opening and ending keep their seconds, and with several teams the
 * longest one counts. When legs can't get that short or long, `value` is null and `nearest` the closest length.
 */
export function fitLength(project: Project, routes: Route[], paths: LatLng[][][], seconds: number): { value: number | null; nearest: number } {
  const clock = project.timing.mode === "clock";
  const copy = timingCopy(project);
  const set = (value: number) => (clock ? value : fitted(value));
  const lengthAt = (value: number) => {
    if (clock) copy.timing.scale = value;
    else {
      copy.timing.paceFactor = set(value);
      applyPace(copy, paths);
    }
    return buildTimeline(copy, routes, paths).duration;
  };
  const { min, max } = clock ? CLOCK_SCALE : PACE_FACTOR;
  const shortest = lengthAt(min);
  const longest = lengthAt(max);
  if (seconds < shortest - SAME) return { value: null, nearest: shortest };
  if (seconds > longest + SAME) return { value: null, nearest: longest };
  /** The smallest value with which the video is at least this long. */
  const from = (length: number) => {
    if (shortest >= length) return min;
    let [low, high] = [min, max];
    for (let step = 0; step < 32; step += 1) {
      const middle = Math.sqrt(low * high);
      if (lengthAt(middle) >= length) high = middle;
      else low = middle;
    }
    return high;
  };
  // Every value between the two gives this length. The one nearest to today's changes the least (a team timed by hand
  // can be the longest: then the others have room), but not right at an edge.
  const same = clock ? 1e-4 : SAME - 1e-3;
  const [low, high] = [from(seconds - same), from(seconds + same)];
  const now = clock ? project.timing.scale : project.timing.paceFactor;
  const value = set(clock ? (low + high) / 2 : Math.max(low + (high - low) * 0.1, Math.min(high - (high - low) * 0.1, now)));
  const length = lengthAt(value);
  return Math.abs(length - seconds) < SAME + 1e-3 ? { value, nearest: length } : { value: null, nearest: length };
}
