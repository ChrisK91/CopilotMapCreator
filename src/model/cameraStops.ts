import type { Timeline } from "./clock";
import { followAt } from "./follow";
import type { Part } from "./parts";
import { MAX_CAMERA_STOPS } from "./project";
import { legRuns } from "./runs";
import type { CameraStop, Leg, Project, StopView, VideoSettings } from "./types";
import { runSeconds, waitedProgress } from "./waits";
import { uneasedProgress } from "./geo";
import { project as projectPoint, type Camera, type FrameSize } from "./camera";
import { cameraAngle, isFree, MAX_PITCH } from "./view3d";
import type { Route } from "./Route";

// Camera stops (`leg.cameraStops`): the camera flies away from the route camera to a view, stays
// there and always flies back. A stop is anchored to a share of its run's way (like a wait), so it
// moves with pace and trip-clock changes; its flights and hold are video seconds. The scene plays
// them on top of the route camera (`applyStops` in view/scene.ts).

export { MAX_CAMERA_STOPS };
/** Seconds a new "hold the camera here" stop stays. */
export const STOP_HOLD = 3;
/** Seconds a camera stop takes to fly there and back (each). */
export const STOP_FLY = 1.5;
/** "Zoom in for a moment": this many zoom levels closer, for this many seconds. */
export const ZOOM_STOP = { by: 2, hold: 2 };

/** A camera stop placed in video time (whole video, with the opening). */
export interface TimedStop {
  /** Stable within a project version: team, run's first leg, index. */
  id: string;
  team: number;
  /** The run's first leg (where its stops are kept) and the stop's place in its list. */
  leg: number;
  index: number;
  start: number;
  hold: number;
  flyIn: number;
  flyOut: number;
  /** When the camera is back on the route. */
  end: number;
  view: StopView;
}

/**
 * The share of a run's time when the marker first reaches `at` (a share of its eased way), with
 * the run's waits (`seconds`: its video seconds). 1 for a stop on arrival.
 */
export function stopShare(lead: Pick<Leg, "easing" | "waits">, at: number, seconds: number): number {
  if (at >= 1) return 1;
  if (!lead.waits.length) return uneasedProgress(at, lead.easing);
  let low = 0;
  let high = 1;
  for (let step = 0; step < 30; step += 1) {
    const middle = (low + high) / 2;
    if (waitedProgress(middle, lead.easing, lead.waits, seconds) < at) low = middle;
    else high = middle;
  }
  return high;
}

let memo: { key: string; list: TimedStop[] } | null = null;

/**
 * Every camera stop of every team in video time, in time order. A run travels for its video
 * seconds (`runSeconds`) up to its arrival, so it starts that long before; a stop starts when the
 * marker reaches its share of the way. Worked out once per change, not every frame.
 */
export function timedStops(project: Project, timeline: Timeline): TimedStop[] {
  const used = project.teams.map((team) => team.legs.map((leg) => (leg.cameraStops.length ? [leg.cameraStops, leg.waits, leg.easing, leg.duration, leg.depart, leg.arrive] : null)));
  if (!used.some((legs) => legs.some(Boolean))) return [];
  const key = JSON.stringify([used, project.timing, project.stops.filter((stop) => !stop.showMarker).map((stop) => stop.id),
    timeline.arrivals.map((arrival) => [arrival.team, arrival.leg, arrival.at.toFixed(4)])]);
  if (memo?.key === key) return memo.list;
  const list: TimedStop[] = [];
  project.teams.forEach((team, t) => {
    legRuns(project, team).forEach((run, i) => {
      const lead = team.legs[run.first];
      if (i !== run.first || !lead.cameraStops.length) return;
      const arrival = timeline.arrivals.find((candidate) => candidate.team === t && candidate.leg === run.last);
      if (!arrival) return;
      const seconds = runSeconds(project, team, timeline.schedules?.[t] ?? null, run.first);
      const begin = arrival.at - seconds;
      lead.cameraStops.forEach((stop, index) => {
        const start = begin + stopShare(lead, stop.at, seconds) * seconds;
        list.push({ id: `${t}|${run.first}|${index}`, team: t, leg: run.first, index, start, hold: stop.hold, flyIn: stop.flyIn, flyOut: stop.flyOut, end: start + stop.flyIn + stop.hold + stop.flyOut, view: stop.view });
      });
    });
  });
  list.sort((a, b) => a.start - b.start);
  memo = { key, list };
  return list;
}

/**
 * The stops that play with this video's camera: those of the team the camera follows when the stop
 * starts (or of any team while it keeps everyone in view; a zoom on the marker needs a followed
 * team). So a perspective export of another team leaves them out.
 */
export function playingStops(project: Project, timeline: Timeline, video: Pick<VideoSettings, "follow" | "switches"> = project.video): TimedStop[] {
  const list = timedStops(project, timeline);
  if (project.teams.length < 2) return list;
  return list.filter((stop) => {
    const follow = followAt(video, stop.start).to;
    if (follow === project.teams[stop.team]?.id) return true;
    return follow === "all" || !project.teams.some((team) => team.id === follow) ? stop.view.look !== "marker" : false;
  });
}

/** Where a preview moment falls for camera stops: a new stop's run and place, the stop that is on, or why not. */
export type StopSpot =
  | { ok: true; team: number; leg: number; at: number; inStop: TimedStop | null; time: number }
  | { ok: false; reason: string };

/**
 * The camera stop a preview at `at` seconds (of the whole video or of `part`) would add for team
 * `team`, or the stop that is on now. A stop can start while the marker travels, waits along a leg
 * or waits at a stop (then on arrival: `at` = 1); not in the opening or ending.
 */
export function stopSpot(project: Project, timeline: Timeline, at: number, part: Part | null, team: number): StopSpot {
  let time = at;
  let phase = timeline.phase(at);
  if (part) {
    const length = part.end - part.start;
    time = Math.max(part.start, Math.min(part.end, part.start + at - part.intro));
    phase = { intro: part.intro && at < part.intro ? 1 : null, outro: part.outro && at > part.intro + length ? 1 : null };
  }
  const on = playingStops(project, timeline).filter((stop) => stop.start <= time + 1e-6 && time < stop.end).at(-1);
  if (on) return { ok: true, team: on.team, leg: on.leg, at: project.teams[on.team].legs[on.leg].cameraStops[on.index]?.at ?? 1, inStop: on, time };
  if (phase.intro !== null || phase.outro !== null) return { ok: false, reason: "Camera stops start while the marker travels or waits at a stop, not during the opening or ending." };
  const owner = project.teams[team];
  if (!owner?.legs.length) return { ok: false, reason: "This team has no legs yet." };
  const { moment } = timeline.team(team, time);
  const who = project.teams.length > 1 ? owner.name : "The marker";
  if (!moment.run) return { ok: false, reason: `${who} hasn't set off yet: camera stops start once it travels.` };
  const run = moment.run;
  const lead = owner.legs[run.first];
  // Waiting at a stop: the camera stop starts on arrival.
  const atStop = moment.pause !== undefined;
  const seconds = runSeconds(project, owner, timeline.schedules?.[team] ?? null, run.first);
  const share = atStop ? 1 : Math.max(0.01, Math.min(1, Math.round((lead.waits.length ? waitedProgress(run.t, lead.easing, lead.waits, seconds) : run.t) * 1000) / 1000));
  if (lead.cameraStops.length >= MAX_CAMERA_STOPS) return { ok: false, reason: `Leg ${run.first + 1} already has ${MAX_CAMERA_STOPS} camera stops.` };
  const same = lead.cameraStops.findIndex((stop) => Math.abs(stop.at - share) < 0.005);
  if (same >= 0) return { ok: false, reason: `Camera stop ${same + 1} already starts here: move on a little.` };
  return { ok: true, team, leg: run.first, at: share, inStop: null, time };
}

/** Adds a stop to a leg's list, in order; null when the leg already has the most. */
export function insertStop(leg: Leg, stop: CameraStop): CameraStop | null {
  if (leg.cameraStops.length >= MAX_CAMERA_STOPS || leg.cameraStops.some((other) => Math.abs(other.at - stop.at) < 0.005)) return null;
  leg.cameraStops.push(stop);
  leg.cameraStops.sort((a, b) => a.at - b.at);
  return stop;
}

/**
 * Keeps camera stops with their run when runs split or join (a bend point shown or hidden; the
 * leg count is the same as when `before` was taken). Stops belong to a run's first leg:
 * - split: the first part keeps them, the new run after the shown stop starts with none (each
 *   part would otherwise play a copy, at shares that now mean other places);
 * - join: the later run's stops are added to the earlier one's, their places carried over by the
 *   share of time (at most `MAX_CAMERA_STOPS`; the rest are dropped and counted).
 * Returns how many stops were dropped.
 */
export function reconcileStops(project: Pick<Project, "stops">, team: Project["teams"][number], before: { first: number; last: number }[]): number {
  if (before.length !== team.legs.length) return 0;
  const after = legRuns(project, team);
  let dropped = 0;
  const seen = new Set<number>();
  after.forEach((run) => {
    if (seen.has(run.first)) return;
    seen.add(run.first);
    const legs = team.legs.slice(run.first, run.last + 1);
    const old = before[run.first];
    if (old.first < run.first) {
      // The second half of a split run.
      for (const leg of legs) if (leg.cameraStops.length) leg.cameraStops = [];
      return;
    }
    // Old runs that now form this one.
    const parts: { first: number; last: number }[] = [];
    for (let k = run.first; k <= run.last; k = before[k].last + 1) parts.push(before[k]);
    if (parts.length < 2 || !parts.slice(1).some((part) => team.legs[part.first].cameraStops.length)) return;
    const total = legs.reduce((sum, leg) => sum + leg.duration, 0) || 1;
    let offset = 0;
    const merged: CameraStop[] = [];
    for (const part of parts) {
      let length = 0;
      for (let k = part.first; k <= part.last; k += 1) length += team.legs[k].duration;
      for (const stop of team.legs[part.first].cameraStops) {
        merged.push({ ...structuredClone(stop), at: Math.max(0.01, Math.min(1, Math.round(((offset + stop.at * length) / total) * 1000) / 1000)) });
      }
      offset += length;
    }
    merged.sort((a, b) => a.at - b.at);
    const kept = merged.filter((stop, i) => i === 0 || stop.at - merged[i - 1].at >= 0.005).slice(0, MAX_CAMERA_STOPS);
    dropped += merged.length - kept.length;
    for (const leg of legs) leg.cameraStops = structuredClone(kept);
  });
  return dropped;
}

/** The nearest free `at` for a stop (5 % steps outwards from `wanted`, 0.01..1), or null when none is left. */
export function freeStopAt(stops: CameraStop[], wanted: number, except?: CameraStop): number | null {
  const taken = (at: number) => stops.some((stop) => stop !== except && Math.abs(stop.at - at) < 0.005);
  for (let step = 0; step <= 20; step += 1) {
    for (const at of [wanted + step * 0.05, wanted - step * 0.05]) {
      const clean = Math.round(Math.max(0, Math.min(1, at)) * 1000) / 1000;
      if (clean >= 0.01 && !taken(clean)) return clean;
    }
  }
  return null;
}

/** A place view as a camera: its tilt and turn go through the video's 3D mode (flat stays flat). */
export function stopPlaceCamera(video: Pick<VideoSettings, "view3d">, view: StopView): Camera {
  return {
    center: view.center ?? [0, 0], zoom: view.zoom ?? 10,
    ...(isFree(video) ? { pitch: Math.min(MAX_PITCH, view.pitch ?? 0), bearing: view.bearing ?? 0 } : cameraAngle(video)),
  };
}

/** A marker this close to the frame's edge counts as out of the picture (it would be cut in half), in frame pixels. */
const OUT_MARGIN = 24;

/**
 * How many seconds of a place stop's hold the followed marker is out of the picture (0 for other
 * views). Samples the hold every quarter second (at most 48 times), so it is cheap enough for a row.
 */
export function stopHiddenSeconds(project: Project, timeline: Timeline, routes: Route[], stop: TimedStop, frame: FrameSize): number {
  if (stop.view.look !== "place" || stop.hold <= 0) return 0;
  const route = routes[stop.team];
  const team = project.teams[stop.team];
  if (!route || route.isEmpty || !team || team.legs.length !== route.legStarts.length - 1) return 0;
  const camera = stopPlaceCamera(project.video, stop.view);
  const samples = Math.max(1, Math.min(48, Math.ceil(stop.hold / 0.25)));
  let out = 0;
  for (let i = 0; i < samples; i += 1) {
    const time = stop.start + stop.flyIn + ((i + 0.5) / samples) * stop.hold;
    const point = route.pointAt(timeline.team(stop.team, time).moment.progress);
    const at = projectPoint(camera, point, frame);
    if (!at || Math.abs(at[0]) > frame.width / 2 - OUT_MARGIN || Math.abs(at[1]) > frame.height / 2 - OUT_MARGIN) out += 1;
  }
  return (out / samples) * stop.hold;
}
