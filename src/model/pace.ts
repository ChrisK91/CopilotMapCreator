import { pathKm } from "./geo";
import type { LatLng, Project } from "./types";

// Auto pace: a short hop shouldn't take as long as a cross-country flight. Legs whose duration
// wasn't set by hand get one from their distance, growing slowly (logarithmically) so long legs
// don't drag on. "even" gives every such leg the same time instead.

const EVEN_SECONDS = 6;

/** Seconds for a leg of `km` kilometres at pace factor 1: about 3 s for 5 km, 5 s for 50 km, 10 s for 1,500 km. */
export const secondsForDistance = (km: number) => Math.min(20, 2.5 + 1.6 * Math.log(1 + km / 15));

/**
 * Updates the duration of every leg that follows the pace (in seconds mode).
 * Returns true if any duration changed.
 */
export function applyPace(project: Project, paths: LatLng[][][]): boolean {
  if (project.timing.mode !== "seconds") return false;
  const { pace, paceFactor } = project.timing;
  let changed = false;
  project.teams.forEach((team, t) => team.legs.forEach((leg, i) => {
    if (!leg.autoDuration) return;
    const path = paths[t]?.[i];
    if (pace === "distance" && !path) return;
    const base = pace === "even" ? EVEN_SECONDS : secondsForDistance(pathKm(path!));
    const seconds = Math.max(1, Math.min(60, Math.round(base * paceFactor * 2) / 2));
    if (seconds !== leg.duration) {
      leg.duration = seconds;
      changed = true;
    }
  }));
  return changed;
}
