import { followAt } from "./follow";
import { legMode, legZoom, zoomAlong } from "./camera";
import { easedProgress } from "./geo";
import type { Timeline } from "./clock";
import type { Part } from "./parts";
import { MAX_CAMERA_KEYS } from "./project";
import { legRuns } from "./runs";
import type { CameraKey, Leg, Project, Team } from "./types";

/**
 * Two moves at the same point would be a hard cut: the nearest free step of `grid` instead,
 * searching outwards (later first) from `wanted`, between 1 % and 99 % of the leg.
 */
export function freeKeyAt(keys: CameraKey[], wanted: number, grid = 0.05, except?: CameraKey): number | null {
  const taken = (at: number) => keys.some((key) => key !== except && Math.abs(key.at - at) < grid / 2);
  const steps = Math.ceil(1 / grid);
  for (let step = 0; step <= steps; step += 1) {
    for (const at of [wanted + step * grid, wanted - step * grid]) {
      const rounded = Math.round(at / grid) * grid;
      const clean = Math.round(rounded * 1000) / 1000;
      if (clean >= Math.max(0.01, grid) && clean <= Math.min(0.99, 1 - grid) && !taken(clean)) return clean;
    }
  }
  return null;
}

/** Adds a move to a leg, in order; null when the leg already has the most moves or no room. */
export function insertKey(leg: Leg, wanted: number, values: Omit<CameraKey, "at">, grid = 0.05): CameraKey | null {
  if (leg.keys.length >= MAX_CAMERA_KEYS) return null;
  const at = freeKeyAt(leg.keys, wanted, grid);
  if (at === null) return null;
  const key = { at, ...values };
  leg.keys.push(key);
  leg.keys.sort((a, b) => a.at - b.at);
  return key;
}

/** Where a preview moment falls for camera moves: a following leg and the share of its run, or why not. */
export type MoveSpot =
  | { ok: true; team: number; leg: number; at: number; zoom: number; key: CameraKey | null }
  | { ok: false; reason: string };

/**
 * The team whose camera the preview shows (at `time`, video seconds: the camera can switch
 * teams): the followed team, else the only one, else `fallback` (the team being edited).
 */
export function cameraTeam(project: Project, fallback: number, time = 0) {
  const follow = followAt(project.video, time).to;
  const followed = project.teams.findIndex((team) => team.id === follow);
  return followed >= 0 ? followed : project.teams.length === 1 ? 0 : Math.min(fallback, project.teams.length - 1);
}

/**
 * The camera move a preview at `at` seconds (of the whole video or of `part`) would add or edit.
 * Moves belong to travel: the opening, the ending, pauses and waits have none.
 */
export function moveSpot(project: Project, timeline: Timeline, at: number, part: Part | null, team: number): MoveSpot {
  let time = at;
  let phase = timeline.phase(at);
  if (part) {
    const length = part.end - part.start;
    time = Math.max(part.start, Math.min(part.end, part.start + at - part.intro));
    phase = { intro: part.intro && at < part.intro ? 1 : null, outro: part.outro && at > part.intro + length ? 1 : null };
  }
  if (phase.intro !== null) return { ok: false, reason: "This is the opening overview: move to where the marker travels to add a camera move." };
  if (phase.outro !== null) return { ok: false, reason: "This is the ending overview: camera moves work while the marker travels." };
  const owner: Team | undefined = project.teams[team];
  if (!owner?.legs.length) return { ok: false, reason: "This team has no legs yet." };
  const { moment, waiting } = timeline.team(team, time);
  if (waiting !== null || moment.pause !== undefined) return { ok: false, reason: `${project.teams.length > 1 ? `${owner.name} is` : "The marker is"} stopping here: move to where it travels to add a camera move.` };
  const run = moment.run ?? { first: moment.legIndex, last: moment.legIndex, t: moment.legT };
  const leg = owner.legs[run.first];
  const mode = legMode(leg, { camera: project.video.camera });
  if (mode !== "follow") {
    return { ok: false, reason: `Leg ${run.first + 1} ${mode === "overview" ? "shows the whole leg" : "looks at a fixed place"}: camera moves work on legs that follow the marker (its camera is in the leg's settings).` };
  }
  const share = Math.max(0.01, Math.min(0.99, run.t));
  // An existing move at (about) this point is edited instead of adding a second one.
  const key = leg.keys.find((candidate) => Math.abs(candidate.at - share) < 0.006) ?? null;
  return { ok: true, team, leg: run.first, at: key?.at ?? share, zoom: key?.zoom ?? zoomAlong(leg, share, legZoom(leg, { camera: project.video.camera })), key };
}

/**
 * Where a team's camera moves happen in time, for ticks on the timeline: per run (legs joined
 * at bend points share their moves) whose camera follows the marker, each move with `time`, its
 * share of the run's travel time. `at` is a share of the eased motion, so the curve is undone here.
 */
export function moveTimes(project: Project, team: Team) {
  const runs = legRuns(project, team);
  const seen = new Set<number>();
  const result: { first: number; last: number; moves: { key: CameraKey; index: number; time: number }[] }[] = [];
  team.legs.forEach((leg, i) => {
    const run = runs[i] ?? { first: i, last: i };
    if (seen.has(run.first)) return;
    seen.add(run.first);
    const first = team.legs[run.first];
    if (!first.keys.length || legMode(first, { camera: project.video.camera }) !== "follow") return;
    result.push({ first: run.first, last: run.last, moves: first.keys.map((key, index) => ({ key, index, time: unease(key.at, first.easing) })) });
  });
  return result;
}

/** The share of time at which an eased motion reaches `value` (bisection; the curves only rise). */
function unease(value: number, easing: Leg["easing"]) {
  let low = 0;
  let high = 1;
  for (let step = 0; step < 30; step += 1) {
    const middle = (low + high) / 2;
    if (easedProgress(middle, easing) < value) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}
