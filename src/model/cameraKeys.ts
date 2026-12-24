import type { Route } from "./Route";
import { pace, track } from "./cameraTracks";
import { followAt } from "./follow";
import { legMode, legZoom, zoomAlong } from "./camera";
import { unease } from "./easing";
import { uneasedProgress } from "./geo";
import type { Timeline } from "./clock";
import type { Part } from "./parts";
import { MAX_CAMERA_KEYS } from "./project";
import { legRuns } from "./runs";
import { MAX_WAITS, runSeconds, waitedProgress, waitsClash, waitSpans } from "./waits";
import { MAX_PITCH, normalizeBearing } from "./view3d";
import type { CameraKey, LatLng, Leg, Project, Team } from "./types";

/**
 * Two moves at the same point would be a hard cut: the nearest free step of `grid` instead,
 * searching outwards (later first) from `wanted`, between 1 % and 99 % of the leg (or at 100 %, on arrival, when that is `wanted`).
 */
export function freeKeyAt(keys: CameraKey[], wanted: number, grid = 0.05, except?: CameraKey): number | null {
  // A move dragged on the timeline can lie between two steps: moves are at least 1 % apart, as when a file is read.
  const taken = (at: number) => keys.some((key) => key !== except && Math.abs(key.at - at) < Math.max(grid / 2, 0.01 - 1e-6));
  const steps = Math.ceil(1 / grid);
  for (let step = 0; step <= steps; step += 1) {
    for (const at of [wanted + step * grid, wanted - step * grid]) {
      const rounded = Math.round(at / grid) * grid;
      const clean = Math.round(rounded * 1000) / 1000;
      if (clean >= Math.max(0.01, grid) && clean <= (wanted >= 1 ? 1 : Math.min(0.99, 1 - grid)) && !taken(clean)) return clean;
    }
  }
  return null;
}

/**
 * Where "Add a move" puts one: in the middle of the longest stretch without a move (the last of them), so that move
 * after move doesn't end up ever closer to the end of the leg.
 */
export function newMoveAt(keys: CameraKey[]): number | null {
  const points = [0, ...keys.map((key) => key.at), 1];
  let [from, to] = [0, 0];
  points.slice(1).forEach((point, i) => { if (point - points[i] >= to - from - 1e-6) [from, to] = [points[i], point]; });
  return freeKeyAt(keys, Math.min(0.95, (from + to) / 2));
}

/** What "Use this view" takes from the camera on screen. `looks`: look at its centre instead of following the marker. */
export interface ViewTaken { center: LatLng; zoom: number; pitch: number; bearing: number }

/**
 * Sets a move to the view on screen: its zoom (half steps), in Free 3D its tilt and turn, and
 * with `looks` the place in the middle (else the marker is followed). Tilt and turn go in with
 * the zoom so the move eases all of them over one span (they share the smooth step).
 */
export function takeView(key: CameraKey, view: ViewTaken, options: { free: boolean; looks: boolean }) {
  key.zoom = Math.max(1, Math.min(18, Math.round(view.zoom * 2) / 2));
  key.angle = options.free ? { pitch: Math.max(0, Math.min(MAX_PITCH, Math.round(view.pitch))), bearing: normalizeBearing(Math.round(view.bearing)) } : null;
  key.look = options.looks ? { name: "this view", lat: Math.round(view.center[0] * 1e6) / 1e6, lng: Math.round(view.center[1] * 1e6) / 1e6 } : null;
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

/** Where a preview moment falls on a team's travel: its run, the share of it, or why not. */
export type TravelSpot =
  | { ok: true; team: number; run: { first: number; last: number; t: number }; time: number }
  | { ok: false; reason: string };

/**
 * Where a preview at `at` seconds (of the whole video or of `part`) falls on team `team`'s
 * travel, for things placed along a leg (`noun`: "camera move", "wait"). The opening, the
 * ending, pauses and waiting have none. `time` is the moment on the whole video's timeline.
 */
export function travelSpot(project: Project, timeline: Timeline, at: number, part: Part | null, team: number, noun: string): TravelSpot {
  let time = at;
  let phase = timeline.phase(at);
  if (part) {
    const length = part.end - part.start;
    time = Math.max(part.start, Math.min(part.end, part.start + at - part.intro));
    phase = { intro: part.intro && at < part.intro ? 1 : null, outro: part.outro && at > part.intro + length ? 1 : null };
  }
  if (phase.intro !== null) return { ok: false, reason: `This is the opening: move to where the marker travels to add a ${noun}.` };
  if (phase.outro !== null) return { ok: false, reason: `This is the ending: ${noun}s work while the marker travels.` };
  const owner: Team | undefined = project.teams[team];
  if (!owner?.legs.length) return { ok: false, reason: "This team has no legs yet." };
  const { moment, waiting } = timeline.team(team, time);
  if (waiting !== null || moment.pause !== undefined) return { ok: false, reason: `${project.teams.length > 1 ? `${owner.name} is` : "The marker is"} stopping here: move to where it travels to add a ${noun}.` };
  const run = moment.run ?? { first: moment.legIndex, last: moment.legIndex, t: moment.legT };
  return { ok: true, team, run: { first: run.first, last: run.last, t: run.t }, time };
}

/**
 * The camera move a preview at `at` seconds (of the whole video or of `part`) would add or edit.
 * Moves belong to travel: the opening, the ending, pauses and waits have none.
 */
export function moveSpot(project: Project, timeline: Timeline, at: number, part: Part | null, team: number, routes: Route[] = []): MoveSpot {
  const spot = travelSpot(project, timeline, at, part, team, "camera move");
  if (!spot.ok) return spot;
  const { run } = spot;
  const leg = project.teams[team].legs[run.first];
  const mode = legMode(leg, { camera: project.video.camera });
  if (mode !== "follow") {
    return { ok: false, reason: `Leg ${run.first + 1} ${mode === "overview" ? "shows the whole leg" : "looks at a fixed place"}: camera moves work on legs that follow the marker (its camera is in the leg's settings).` };
  }
  const share = Math.max(0.01, Math.min(0.99, run.t));
  // An existing move at (about) this point is edited instead of adding a second one.
  const near = (at: number) => leg.keys.find((candidate) => Math.abs(candidate.at - at) < 0.006);
  const key = near(Math.max(0.01, run.t)) ?? near(share) ?? null;
  return { ok: true, team, leg: run.first, at: key?.at ?? share, zoom: key?.zoom ?? zoomAlong(leg, share, (routes[team] ? legZoom(leg, { camera: project.video.camera }, routes[team], run) : leg.zoom ?? project.video.camera.zoom ?? 6), pace(leg, project.video.camera)), key };
}

/** Where a preview moment falls for waits along a leg: a new wait's place, the wait that is here, or why not. */
export type WaitSpot =
  | { ok: true; team: number; leg: number; at: number; seconds: number; inWait: number | null }
  | { ok: false; reason: string };

/**
 * The wait a preview at `at` seconds (of the whole video or of `part`) would add, or the wait the
 * marker of team `team` stands in. Any travelling leg can have waits; `at` is the share of the
 * way the marker has come (`seconds`: its run's video seconds).
 */
export function waitSpot(project: Project, timeline: Timeline, at: number, part: Part | null, team: number): WaitSpot {
  const spot = travelSpot(project, timeline, at, part, team, "wait");
  if (!spot.ok) return spot;
  const { run } = spot;
  const owner = project.teams[team];
  const lead = owner.legs[run.first];
  const seconds = runSeconds(project, owner, timeline.schedules?.[team] ?? null, run.first);
  const waits = lead.waits;
  if (waits.length) {
    // On a run with waits, `run.t` is its share of time: inside a wait's span, that wait is here.
    const inWait = waitSpans(waits, lead.easing, seconds).findIndex((span) => run.t >= span.start && run.t <= span.end);
    if (inWait >= 0) return { ok: true, team, leg: run.first, at: waits[inWait].at, seconds, inWait };
  }
  const share = Math.round((waits.length ? waitedProgress(run.t, lead.easing, waits, seconds) : run.t) * 100) / 100;
  const who = project.teams.length > 1 ? owner.name : "The marker";
  if (share < 0.05) return { ok: false, reason: `${who} has only just set off: waits go between 5 % and 95 % of the way.` };
  if (share > 0.95) return { ok: false, reason: `${who} is nearly there: waits go between 5 % and 95 % of the way.` };
  if (waits.length >= MAX_WAITS) return { ok: false, reason: `Leg ${run.first + 1} already has ${MAX_WAITS} waits.` };
  const near = waits.findIndex((wait) => waitsClash(wait.at, share));
  if (near >= 0) return { ok: false, reason: `Too close to wait ${near + 1}: waits are at least 5 % of the way apart.` };
  return { ok: true, team, leg: run.first, at: share, seconds, inWait: null };
}

/**
 * Where a team's camera moves happen in time, for ticks on the timeline: per run (legs joined
 * at bend points share their moves) whose camera follows the marker, each move with `time`, its
 * share of the run's travel time. `at` is a share of the eased motion, so the curve is undone here
 * (on a run with waits, `at` is already a share of its time).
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
    result.push({ first: run.first, last: run.last, moves: first.keys.map((key, index) => ({ key, index, time: first.waits.length ? key.at : uneasedProgress(key.at, first.easing) })) });
  });
  return result;
}

/**
 * Where a move happens on its run's time line (shares 0..1 of the run's travel time): the span it
 * eases over, its point, and every move's point (for a strip showing them). `seconds` is the run's
 * video seconds (moves with a length are measured in it).
 */
export function moveSpan(leg: Pick<Leg, "keys" | "waits" | "easing">, key: CameraKey, seconds: number) {
  const timed = seconds > 0 && leg.keys.some((other) => other.seconds);
  const how = { curve: "ease", flowing: false, ...(timed ? { raw: 0, seconds } : {}) };
  const points = track(leg, how, 0, leg.keys.map((other) => ({ key: other, value: 0 })));
  // Without lengths the track is in eased progress: undo the motion curve for a time line.
  const time = (x: number) => (timed || leg.waits.length ? x : unease(leg.easing, x));
  const own = points[leg.keys.indexOf(key) + 1];
  return { from: time(own.from), to: time(own.to), at: time(own.at), points: points.slice(1).map((point) => time(point.at)) };
}

/** What "Play this move" plays (video seconds), for a move that happens at `time`: all of it, with a beat before and after. */
export function movePlay(leg: Pick<Leg, "keys" | "waits" | "easing">, key: CameraKey, seconds: number, time: number) {
  const span = moveSpan(leg, key, seconds);
  const before = Math.min(10, Math.max(1, (span.at - span.from) * seconds));
  return { from: Math.max(0, time - before - 0.5), to: time + (span.to - span.at) * seconds + 0.5 };
}
