import type { Timeline } from "./clock";
import { followAt } from "./follow";
import type { Part } from "./parts";
import { MAX_CAMERA_STOPS, STOP_APART, stopsClash } from "./project";
import { legRuns, syncRun } from "./runs";
import type { CameraStop, Leg, Project, StopView, VideoSettings } from "./types";
import { runSeconds, waitedProgress } from "./waits";
import { ease } from "./easing";
import { uneasedProgress } from "./geo";
import { project as projectPoint, type Camera, type FrameSize } from "./camera";
import { cameraAngle, isFree, MAX_PITCH } from "./view3d";
import type { Route } from "./Route";

// Camera stops (`leg.cameraStops`): the camera flies away from the route camera to a view, stays
// there and always flies back. A stop is anchored to a share of its run's way (like a wait), so it
// moves with pace and trip-clock changes; its flights and hold are video seconds. The scene plays
// them on top of the route camera (`applyStops` in view/scene.ts).

export { MAX_CAMERA_STOPS, STOP_APART };
/** Seconds a new "hold the camera here" stop stays. */
export const STOP_HOLD = 3;
/** Seconds a camera stop takes to fly there and back (each). */
export const STOP_FLY = 1.5;
/** "Zoom in for a moment": this many zoom levels closer, for this many seconds. */
export const ZOOM_STOP = { by: 2, hold: 2 };

/**
 * "Circle this stop": how far the camera turns round the stop by default (degrees). + circles the
 * camera clockwise seen from above, so the map turns anticlockwise on screen.
 */
export const ORBIT_TURN = 90;
/**
 * The fastest a circle turns, on average over its hold (degrees per second); a short hold turns
 * less. Its smooth curve peaks at 1.5 times this (about 67°/s), still calm at a close zoom.
 */
export const ORBIT_SPEED = 45;
/** In a flat video the camera can't circle: it pushes in by this many zoom levels instead. */
export const ORBIT_PUSH = 0.6;
/**
 * A circle's flights: there (the camera is usually centred on the stop already, so a short one) and
 * back (the stored minimum; the way back is longer when it has more to unwind, see `stopFlyOut`).
 */
export const ORBIT_FLY_IN = 0.5;
export const ORBIT_FLY_OUT = 2;

/** How a circle moves over its hold: the turn it really makes (capped by `ORBIT_SPEED`) and a flat video's push-in. */
export function orbitMotion(mode: VideoSettings["view3d"]["mode"], view: Pick<StopView, "turnBy">, hold: number): { turn: number; capped: boolean; push: number; flat: boolean } {
  if (mode === "2d") return { turn: 0, capped: false, push: ORBIT_PUSH, flat: true };
  const wanted = view.turnBy ?? ORBIT_TURN;
  const most = ORBIT_SPEED * Math.max(0, hold);
  const turn = Math.sign(wanted) * Math.min(Math.abs(wanted), most);
  return { turn: Math.round(turn * 10) / 10, capped: Math.abs(turn) < Math.abs(wanted) - 1e-9, push: 0, flat: false };
}

/** The shortest stay (video seconds, in half seconds) in which a circle of `turnBy` degrees turns all the way. */
export const orbitStayFor = (turnBy: number) => Math.ceil((Math.abs(turnBy) / ORBIT_SPEED) * 2 - 1e-9) / 2;

/** "Turns 45° in 1 s: at most 45°/s. Stay 2 s for the full 90°.": said exactly when a short stay turns less than asked. */
export const orbitCapText = (turn: number, hold: number, turnBy: number) => orbitCapParts(turn, hold, turnBy).join("");
/** The same note in three parts: before the fix, the fix ("Stay 2 s", a one-tap link in the UI), after it. */
export const orbitCapParts = (turn: number, hold: number, turnBy: number): [string, string, string] =>
  [`Turns ${Math.round(Math.abs(turn))}° in ${Math.round(hold * 10) / 10} s: at most ${ORBIT_SPEED}°/s. `, `Stay ${orbitStayFor(turnBy)} s`, ` for the full ${Math.abs(turnBy)}°.`];
/** Which way a circle goes, seen from above, and which way the map then turns on screen. */
export const turnSide = (value: number) => (value < 0 ? "anticlockwise" : "clockwise");
export const mapTurnWords = (value: number) => `(the map turns ${value < 0 ? "clockwise" : "anticlockwise"})`;

/**
 * A circle on arrival and a camera step (`leg.shot`) in the same pause would both play (the step
 * under the circle), so adding a circle replaces the step at the end of `leadIndex`'s run. Returns
 * what was replaced ("Area: Mallorca"), or "" when there was none.
 */
export function replaceShot(project: Pick<Project, "stops">, team: Project["teams"][number], leadIndex: number): string {
  const run = legRuns(project, team)[leadIndex];
  const leg = team.legs[run?.last ?? leadIndex];
  if (!leg?.shot) return "";
  const what = leg.shot.kind === "trip" ? "the whole trip" : `Area: ${leg.shot.name}`;
  leg.shot = null;
  return what;
}

/** Smooth step, 0..1. */
export const orbitEase = (s: number) => ease("ease", s);

/**
 * The bearing of a circle `s` (0..1) through its hold: worked out from where it starts, never by
 * blending two bearings, so a half or whole circle can't take the short way round and flip.
 */
export const orbitBearing = (start: number, turn: number, s: number) => start + turn * orbitEase(s);

/**
 * The way back from a circle's last bearing to the route camera's: the short way, but a tie (about
 * half a circle) goes on in the circle's own direction, so +180° finishes the circle instead of
 * swinging back.
 */
export function orbitTurnBack(end: number, route: number, turn: number): number {
  let back = ((((route - end) % 360) + 540) % 360) - 180;
  if (turn && Math.abs(back) > 170 && Math.sign(back) !== Math.sign(turn)) back += 360 * Math.sign(turn);
  return back;
}

/**
 * The turn a circle's way back unwinds (degrees), if the route camera keeps the bearing it had when
 * the circle began (exact for a fixed turn and the Tilted view; a chase heading holds still while
 * the marker waits). 180° → 180 (it goes on round), ±90° → 90, 270° → 90, 360° → 0; a flat video: 0.
 */
export function orbitUnwind(mode: VideoSettings["view3d"]["mode"], view: Pick<StopView, "turnBy">, hold: number): number {
  const { turn } = orbitMotion(mode, view, hold);
  return turn ? Math.abs(orbitTurnBack(turn, 0, turn)) : 0;
}

/**
 * How long a stop really takes back to the route (video seconds): its own `flyOut`, but a circle's
 * way back never turns faster than the circle (`ORBIT_SPEED` on average), so 180° back takes 4 s.
 * Rounded up to half seconds. The one value for the engine, the timeline, the preview and the rows.
 */
export function stopFlyOut(mode: VideoSettings["view3d"]["mode"], stop: Pick<CameraStop, "flyOut" | "hold" | "view">): number {
  if (stop.view.look !== "stop") return stop.flyOut;
  return Math.max(stop.flyOut, Math.ceil((orbitUnwind(mode, stop.view, stop.hold) / ORBIT_SPEED) * 2 - 1e-9) / 2);
}

/** "The way back takes 4 s …", when a circle's way back is longer than its own setting; "" otherwise. */
export function orbitBackText(mode: VideoSettings["view3d"]["mode"], stop: Pick<CameraStop, "flyOut" | "hold" | "view">): string {
  const back = stopFlyOut(mode, stop);
  return back > stop.flyOut ? `The way back takes ${back} s: the camera turns at most ${ORBIT_SPEED}°/s, like the circle.` : "";
}

/**
 * A new circle on arrival (90°, flying there in 0.5 s): it stays for the pause after the flight
 * there (at least 2 s, at most 30 s, in half seconds; 4 s without a pause). When the pause ends the
 * video (no ending), its way back must fit into it too, so the clip ends on the route camera. Its
 * stored way back is what the turn needs (`stopFlyOut`), so the stepper shows the truth.
 */
export function newOrbit(mode: VideoSettings["view3d"]["mode"], pause: number | null, endsVideo = false): CameraStop {
  const view: StopView = { look: "stop", turnBy: ORBIT_TURN };
  const back = stopFlyOut(mode, { flyOut: ORBIT_FLY_OUT, hold: 30, view });
  const hold = pause && pause > 0 ? Math.max(2, Math.min(30, Math.round((pause - ORBIT_FLY_IN - (endsVideo ? back : 0)) * 2) / 2)) : 4;
  return { at: 1, hold, flyIn: ORBIT_FLY_IN, flyOut: stopFlyOut(mode, { flyOut: ORBIT_FLY_OUT, hold, view }), view };
}

/** What a circle's turn and stay ask of its way back (video seconds, 0 for a circle that ends where it began), without its stored value. */
export const orbitNeed = (mode: VideoSettings["view3d"]["mode"], stop: Pick<CameraStop, "hold" | "view">) => stopFlyOut(mode, { flyOut: 0, hold: stop.hold, view: stop.view });

/**
 * After a circle's turn or stay changed: its stored way back (`flyOut`) is a minimum that is at least
 * what the turn needs. `before` is `orbitNeed` taken before the change. A stored value that is still
 * the default for the old need (`max(ORBIT_FLY_OUT, before)`) was never chosen by hand, so it follows
 * the new need down as well as up; any other value (set by hand) only grows to the new need. Someone
 * who picks exactly the default is treated as not having chosen. Capped at 5 s (the stepper's maximum).
 */
export function fitOrbitBack(mode: VideoSettings["view3d"]["mode"], stop: CameraStop, before?: number) {
  if (stop.view.look !== "stop") return;
  const need = orbitNeed(mode, stop);
  const followed = before !== undefined && stop.flyOut === Math.max(ORBIT_FLY_OUT, before);
  stop.flyOut = Math.min(5, followed ? Math.max(ORBIT_FLY_OUT, need) : Math.max(stop.flyOut, need));
}

/** Sets how long a stop stays; a circle's way back follows (`fitOrbitBack`). */
export function setStopHold(mode: VideoSettings["view3d"]["mode"], stop: CameraStop, hold: number) {
  const need = orbitNeed(mode, stop);
  stop.hold = hold;
  fitOrbitBack(mode, stop, need);
}

/** How long a team waits at the end of leg `last` (a run's last leg) as the video plays, or null for no wait there. */
export function pauseAt(timeline: Timeline, team: number, last: number): number | null {
  const arrival = timeline.arrivals.find((candidate) => candidate.team === team && candidate.leg === last);
  return arrival && arrival.hold > 0 ? arrival.hold : null;
}

/**
 * Whether the marker stands still while the camera circles its stop. "travels": the circle starts on the way, where
 * no wait is; otherwise the seconds of pause it needs (half seconds), when the pause at the end of the leg is shorter;
 * null: all is well, or it is no circle.
 */
export function orbitWait(waits: Leg["waits"], stop: CameraStop, pause: number | null): "travels" | number | null {
  if (stop.view.look !== "stop") return null;
  if (stop.at < 1) return waits.some((wait) => Math.abs(wait.at - stop.at) < 0.01) ? null : "travels";
  const need = stop.flyIn + stop.hold;
  return need <= (pause ?? 0) + 0.05 ? null : Math.ceil(need * 2 - 1e-9) / 2;
}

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
  /** The way back as it plays (`stopFlyOut`: a circle's may be longer than its setting). */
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
  const mode = project.video.view3d.mode;
  const key = JSON.stringify([used, mode, project.timing, project.stops.filter((stop) => !stop.showMarker).map((stop) => stop.id),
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
        const flyOut = stopFlyOut(mode, stop);
        list.push({ id: `${t}|${run.first}|${index}`, team: t, leg: run.first, index, start, hold: stop.hold, flyIn: stop.flyIn, flyOut, end: start + stop.flyIn + stop.hold + flyOut, view: stop.view });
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
    // Zooming on the marker and circling the stop need a followed team.
    return follow === "all" || !project.teams.some((team) => team.id === follow) ? stop.view.look === "place" : false;
  });
}

/** Where a preview moment falls for camera stops: a new stop's run and place, the stop that is on, or why not. */
export type StopSpot =
  | { ok: true; team: number; leg: number; at: number; inStop: TimedStop | null; time: number; pause: number | null; endsVideo: boolean }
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
  if (on) return { ok: true, team: on.team, leg: on.leg, at: project.teams[on.team].legs[on.leg].cameraStops[on.index]?.at ?? 1, inStop: on, time, pause: null, endsVideo: false };
  if (phase.intro !== null || phase.outro !== null) return { ok: false, reason: "Camera detours start while the marker travels or waits at a stop, not during the opening or ending." };
  const owner = project.teams[team];
  if (!owner?.legs.length) return { ok: false, reason: "This team has no legs yet." };
  const { moment } = timeline.team(team, time);
  const who = project.teams.length > 1 ? owner.name : "The marker";
  if (!moment.run) return { ok: false, reason: `${who} hasn't set off yet: camera detours start once it travels.` };
  const run = moment.run;
  const lead = owner.legs[run.first];
  // Waiting at a stop: the camera stop starts on arrival.
  const atStop = moment.pause !== undefined;
  const seconds = runSeconds(project, owner, timeline.schedules?.[team] ?? null, run.first);
  const share = atStop ? 1 : Math.max(0.01, Math.min(1, Math.round((lead.waits.length ? waitedProgress(run.t, lead.easing, lead.waits, seconds) : run.t) * 1000) / 1000));
  if (lead.cameraStops.length >= MAX_CAMERA_STOPS) return { ok: false, reason: `Leg ${run.first + 1} already has ${MAX_CAMERA_STOPS} camera detours.` };
  const same = lead.cameraStops.findIndex((stop) => stopsClash(stop.at, share));
  if (same >= 0) return { ok: false, reason: `Camera detour ${same + 1} already starts here: move on a little.` };
  // A pause (or the trip clock's wait) at the run's end: how long it is, for "Circle this stop".
  const pause = atStop ? timeline.arrivals.find((arrival) => arrival.team === team && arrival.leg === run.last)?.hold ?? null : null;
  return { ok: true, team, leg: run.first, at: share, inStop: null, time, pause, endsVideo: atStop && pauseEndsVideo(timeline, team, run.last) };
}

/** Whether the pause after `leg` of `team` is the end of the video (no ending after it; the slowest team decides). */
export function pauseEndsVideo(timeline: Timeline, team: number, leg: number): boolean {
  const arrival = timeline.arrivals.find((candidate) => candidate.team === team && candidate.leg === leg);
  return !!arrival && arrival.at + arrival.hold >= timeline.duration - 1e-3;
}

/**
 * How long a new detour stays in a pause of `pause` seconds, so that its way there and its stay fit in with `after`
 * seconds to spare (the camera moving on, or the way back when the video ends there): as long as it `wants` to, or
 * what the pause leaves. `lengthen`: the pause it needs instead, when that is under `least` (half seconds).
 */
export function fitStay(pause: number, wants: number, least: number, after: number): { hold: number; lengthen: number | null } {
  const room = Math.floor((pause - STOP_FLY - after) * 2 + 1e-9) / 2;
  return room >= least ? { hold: Math.min(wants, room), lengthen: null } : { hold: wants, lengthen: STOP_FLY + wants + after };
}

/** Adds a stop to a leg's list, in order; null when the leg already has the most. */
export function insertStop(leg: Leg, stop: CameraStop): CameraStop | null {
  if (leg.cameraStops.length >= MAX_CAMERA_STOPS || leg.cameraStops.some((other) => stopsClash(other.at, stop.at))) return null;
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
    const kept = merged.filter((stop, i) => i === 0 || !stopsClash(stop.at, merged[i - 1].at)).slice(0, MAX_CAMERA_STOPS);
    dropped += merged.length - kept.length;
    for (const leg of legs) leg.cameraStops = structuredClone(kept);
  });
  return dropped;
}

/** The nearest free `at` for a stop (5 % steps outwards from `wanted`, 0.01..1), or null when none is left. */
export function freeStopAt(stops: CameraStop[], wanted: number, except?: CameraStop): number | null {
  const taken = (at: number) => stops.some((stop) => stop !== except && stopsClash(stop.at, at));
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

/** Another middle or zoom for a place view, on every part of the run (`leg`: its first). False when nothing changes. */
export function setPlaceView(project: Project, { team, leg, index }: { team: number; leg: number; index: number }, next: Pick<StopView, "center" | "zoom">): boolean {
  const stop = project.teams[team].legs[leg].cameraStops[index];
  const { center = stop.view.center, zoom = stop.view.zoom } = next;
  const moved = String(center) !== String(stop.view.center);
  if (!moved && zoom === stop.view.zoom) return false;
  // A new object: a copy of the project (`timingCopy`) shares the views. Elsewhere it isn't the place it was named after.
  stop.view = { ...stop.view, center, zoom, ...(moved ? { name: "Your view" } : {}) };
  syncRun(project, project.teams[team], leg);
  return true;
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
