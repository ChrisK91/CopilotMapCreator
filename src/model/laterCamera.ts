import { fitPause } from "./pause";
import { MAX_CAMERA_KEYS } from "./project";
import { legRuns, syncRun } from "./runs";
import type { CameraKey, Leg, Project, Team } from "./types";

// "Use this camera for the later GPX legs": the view, the zoom, the zoom on arrival, the motion and the angle of a leg,
// for every later leg that travels the same way. What belongs to a place or a moment stays: other camera moves,
// detours, camera steps and the place of a fixed view.

/** The camera move that zooms on arrival, if the leg has one. */
export const zoomOnArrival = (leg: Leg): CameraKey | null => leg.keys.find((key) => key.at >= 1 && key.zoom !== null) ?? null;

/** Takes the zoom on arrival away; what else its move does (an angle, a place to look at) stays. */
export function dropArrivalZoom(leg: Leg) {
  const key = zoomOnArrival(leg);
  if (!key) return;
  // A place it only goes on looking at, from the move before, isn't a move.
  const same = key.look && JSON.stringify(leg.keys[leg.keys.indexOf(key) - 1]?.look) === JSON.stringify(key.look);
  if (!key.angle && (!key.look || same)) leg.keys.splice(leg.keys.indexOf(key), 1);
  else key.zoom = null;
}

const SAME: (keyof Leg)[] = ["camera", "zoom", "curve", "flowing", "angle"];
const cameraOf = (lead: Leg, last: Leg) => {
  const arrival = zoomOnArrival(lead);
  return JSON.stringify([...SAME.map((key) => lead[key]), last.blend, last.moveOn, last.moveOnCurve, arrival && [arrival.zoom, arrival.seconds ?? 0, arrival.seconds ? arrival.anchor : ""]]);
};

/** The later runs of a team that travel like the run of leg `index`: how many, and how many have another camera. */
export function laterCameras(project: Project, team: Team, index: number): { later: number; other: number } {
  const runs = legRuns(project, team);
  const run = runs[index];
  const own = cameraOf(team.legs[run.first], team.legs[run.last]);
  const later = [...new Set(runs)].filter((item) => item.first > run.last && team.legs[item.first].mode === team.legs[run.first].mode);
  return { later: later.length, other: later.filter((item) => cameraOf(team.legs[item.first], team.legs[item.last]) !== own).length };
}

/** Gives them this leg's camera. Returns how many changed, and how many have no room for the zoom on arrival. */
export function useCameraLater(project: Project, team: Team, index: number): { changed: number; full: number } {
  const runs = legRuns(project, team);
  const run = runs[index];
  const [lead, last] = [team.legs[run.first], team.legs[run.last]];
  const arrival = zoomOnArrival(lead);
  const own = cameraOf(lead, last);
  let [changed, full] = [0, 0];
  for (const item of new Set(runs)) {
    const [leg, end] = [team.legs[item.first], team.legs[item.last]];
    if (item.first <= run.last || leg.mode !== lead.mode || cameraOf(leg, end) === own) continue;
    changed += 1;
    for (const key of SAME) (leg as any)[key] = structuredClone(lead[key]);
    Object.assign(end, { blend: last.blend, moveOn: last.moveOn, moveOnCurve: last.moveOnCurve });
    let there = leg.keys.find((key) => key.at >= 1);
    if (!arrival) dropArrivalZoom(leg);
    else if (!there && leg.keys.length >= MAX_CAMERA_KEYS) full += 1;
    else {
      if (!there) leg.keys.push((there = { at: 1, zoom: null, angle: null, look: leg.keys.at(-1)?.look ?? null }));
      const { zoom, seconds, anchor } = arrival;
      delete there.seconds;
      delete there.anchor;
      Object.assign(there, { zoom, ...(seconds ? { seconds, anchor } : {}) });
    }
    syncRun(project, team, item.first);
    fitPause(project, team, item.first, zoomOnArrival(leg) ? "zoom" : undefined);
  }
  return { changed, full };
}
