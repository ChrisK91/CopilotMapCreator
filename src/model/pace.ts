import { pathKm } from "./geo";
import type { LatLng, Project } from "./types";
import { legRuns } from "./runs";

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
  project.teams.forEach((team, t) => {
    const runs = legRuns(project, team);
    team.legs.forEach((leg, i) => {
      if (!leg.autoDuration) return;
      // Legs joined at bend points are timed as one leg, shared out by distance, so the
      // marker keeps an even speed through the bend points.
      const run = runs[i];
      const kms: number[] = [];
      for (let k = run.first; k <= run.last; k += 1) {
        const path = paths[t]?.[k];
        if (pace === "distance" && !path) return;
        kms.push(path ? pathKm(path) : 0);
      }
      const total = kms.reduce((sum, km) => sum + km, 0);
      const share = run.first === run.last ? 1 : total > 0 ? kms[i - run.first] / total : 1 / kms.length;
      const base = (pace === "even" ? EVEN_SECONDS : secondsForDistance(total)) * paceFactor;
      // A single leg rounds to half seconds; a part of a longer leg to tenths.
      const seconds = run.first === run.last
        ? Math.max(1, Math.min(60, Math.round(base * 2) / 2))
        : Math.max(0.2, Math.min(60, Math.round(base * share * 10) / 10));
      if (seconds !== leg.duration) {
        leg.duration = seconds;
        changed = true;
      }
    });
  });
  return changed;
}
