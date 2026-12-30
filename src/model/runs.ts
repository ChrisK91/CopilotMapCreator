import type { Leg, Project, Team } from "./types";

// A bend point (a stop with `showMarker: false`) only shapes the route: the viewer sees one leg
// from the visible stop before it to the visible stop after it. The legs on either side form a
// "run" that travels as one: one motion curve, one pace, one caption, and the camera moves on
// and the marker pauses only at the run's end. Each leg keeps its own path and seconds.

/** Legs `first`..`last` (inclusive) of a team, joined at bend points. */
export interface Run {
  first: number;
  last: number;
}

/** The run of every leg: `runs[i]` is the run leg i belongs to. */
export function legRuns(project: Pick<Project, "stops">, team: Team): Run[] {
  const hidden = new Set(project.stops.filter((stop) => !stop.showMarker).map((stop) => stop.id));
  const runs: Run[] = [];
  let first = 0;
  team.legs.forEach((_, i) => {
    const last = i === team.legs.length - 1 || !hidden.has(team.stopIds[i + 1]);
    if (!last) return;
    const run = { first, last: i };
    for (let k = first; k <= i; k += 1) runs[k] = run;
    first = i + 1;
  });
  return runs;
}

/** Every leg on its own (no bend points). */
export const singleRuns = (legs: Leg[]): Run[] => legs.map((_, i) => ({ first: i, last: i }));

/** What a leg's look and camera are; the same along a whole run, so it reads as one leg. */
const SHARED: (keyof Leg)[] = ["activity", "icon", "color", "line", "width", "easing", "curve", "flowing", "camera", "zoom", "fixed", "overlap", "markerShape", "angle", "keys", "waits", "cameraStops", "look", "lookChange"];

/** Gives `leg` the value `source` has, as a copy. A list and the items that stay are kept as objects: the cards of an open leg hold on to them. */
function mirror(leg: any, source: any, key: keyof Leg) {
  if (JSON.stringify(leg[key]) === JSON.stringify(source[key])) return;
  if (source[key] === undefined) { delete leg[key]; return; }
  const copy = structuredClone(source[key]);
  if (!Array.isArray(copy) || !Array.isArray(leg[key])) { leg[key] = copy; return; }
  const kept: any[] = leg[key];
  kept.splice(0, kept.length, ...copy.map((item: any, i) => {
    if (!kept[i]) return item;
    for (const field of Object.keys(kept[i])) if (!(field in item)) delete kept[i][field];
    return Object.assign(kept[i], item);
  }));
}

/**
 * Copies the look and camera of `team.legs[index]` to the other legs of its run, and its travel
 * mode (except to and from GPX legs, which follow their own track).
 */
export function syncRun(project: Pick<Project, "stops">, team: Team, index: number) {
  const run = legRuns(project, team)[index];
  if (!run) return;
  const source = team.legs[index];
  for (let k = run.first; k <= run.last; k += 1) {
    if (k === index) continue;
    const leg = team.legs[k];
    for (const key of SHARED) mirror(leg, source, key);
    if (source.mode !== "gpx" && leg.mode !== "gpx") leg.mode = source.mode;
  }
}

/**
 * A leg that ends at a bend point has no pause, camera step or event there (they belong to the
 * run's end). Returns true if anything changed.
 */
export function tidyRuns(project: Project): boolean {
  let changed = false;
  for (const team of project.teams) {
    const runs = legRuns(project, team);
    team.legs.forEach((leg, i) => {
      if (runs[i].last === i) return;
      if (leg.hold || leg.shot || leg.event) changed = true;
      leg.hold = 0;
      delete leg.autoPause;
      leg.shot = null;
      leg.event = "";
    });
  }
  return changed;
}
