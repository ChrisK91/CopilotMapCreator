import { keepInView, legMode, legZoom, zoomAlong, type FrameSize } from "./camera";
import { moveSpan } from "./cameraKeys";
import { stopShare } from "./cameraStops";
import { between, flow, shortTurn, track, unwrapTurns, type Pace } from "./cameraTracks";
import type { LegTimes } from "./clock";
import { cameraCurve } from "./easing";
import { easedProgress, pathKm } from "./geo";
import { applyPace } from "./pace";
import { fitCircle } from "./pause";
import { LEG_SECONDS, legKey, MAX_CAMERA_KEYS, MAX_PAUSE, MIN_MOVE_SECONDS, spreadMoves, STOP_APART, stopsClash } from "./project";
import { Route } from "./Route";
import { legRuns, syncRun } from "./runs";
import { tenths } from "./timelineEdit";
import type { Award, CameraKey, CameraStop, LatLng, Leg, LegWait, Project, Stop, Team } from "./types";
import { onGrid, runSeconds, WAIT_APART, waitedProgress, waitsClash, waitSpans } from "./waits";

// A stop in the middle of a GPX track: one file up and back becomes the way up, the summit, and the way down. The leg
// is cut in two at a place of its track, and all it has stays where the marker was: moves, waits, detours and points go
// to their half, what happens on arrival (pause, event, camera step) stays with the second. The camera is the same on
// both sides of the cut. Without a pause the video goes on through the new stop as at any other.

/** How near (share of the track) to its ends a stop can't go: there is one already. */
const ENDS = 0.02;
/** A wait this near the new stop (share of the leg) becomes the pause there. */
const AT_STOP = 0.015;

const paths = new WeakMap<LatLng[], Route>();
/** A track as a way of its own: places on it are shares of its length. */
export function trackRoute(points: LatLng[]): Route {
  let route = paths.get(points);
  if (!route) paths.set(points, (route = new Route([points])));
  return route;
}

/** Why a stop can't go at `share` of the track, or null. */
export function noStopAt(leg: Leg | undefined, share: number): string | null {
  if (!leg?.track || leg.track.length < 2) return "The leg has no GPX track.";
  if (share < ENDS || share > 1 - ENDS) return "There is a stop here already: the track begins or ends here.";
  return null;
}

export interface TrackPlace { label: string; share: number; km: number }
/** This far apart along the track (km) the highest and the farthest place are two: a viewpoint often lies past the top. */
const TWO_PLACES = 0.1;
/**
 * The places on a track where a stop is likely wanted: its highest point (known when the file has heights) and the one
 * farthest from where it starts, where a way there and back turns round. Only the first when they are (almost) the
 * same place; none that is one of the track's ends.
 */
export function trackPlaces(leg: Leg): TrackPlace[] {
  const { track: points, top } = leg;
  if (!points || points.length < 2) return [];
  const route = trackRoute(points);
  const at = (point: LatLng) => route.nearest(point, null, 20);
  const place = (label: string, share: number): TrackPlace | null => (noStopAt(leg, share) || share < 0.05 || share > 0.95 ? null : { label, share, km: pathKm(points) * share });
  const high = top ? place("Highest point", at(top)) : null;
  let [far, most] = [points[0], 0];
  for (const point of points) {
    const km = pathKm([points[0], point]);
    if (km > most) [far, most] = [point, km];
  }
  const turn = place("Turning point", at(far));
  return [high, turn && high && Math.abs(turn.km - high.km) < TWO_PLACES ? null : turn].filter((found) => found !== null);
}

/** What the camera of a following run has reached at `raw` (share of its time): the zoom, the angle and the place it looks at. */
interface Reached { zoom: number; angle: { pitch: number; bearing: number } | null; look: CameraKey["look"] }
function reachedAt(lead: Leg, raw: number, seconds: number, zoom: number, project: Project): Reached {
  const { camera, view3d } = project.video;
  const pace: Pace = { curve: cameraCurve(lead, camera), flowing: lead.flowing ?? camera.flowing ?? false, raw, seconds };
  const t = lead.waits.length ? raw : easedProgress(raw, lead.easing);
  const x = lead.keys.some((key) => key.seconds) ? raw : t;
  const looks = between(track(lead, pace, null as CameraKey["look"], lead.keys.map((key) => ({ key, value: key.look }))), x, pace.curve);
  const turn = lead.angle ? lead.angle.bearing : view3d.turn === "route" ? "route" : view3d.bearing;
  const start = turn === "route" ? null : { pitch: lead.angle?.pitch ?? view3d.pitch, bearing: turn };
  const angles = track<Reached["angle"]>(lead, pace, start, lead.keys.flatMap((key) => (key.angle ? [{ key, value: key.angle }] : [])));
  const { a, b, s } = between(angles, x, pace.curve);
  let angle: Reached["angle"] = null;
  if (angles.length > 1) {
    if (!a || !b) angle = s >= 0.5 ? b : a;
    else if (pace.flowing) {
      const points = angles.map((point) => ({ ...point, value: point.value! }));
      angle = { pitch: flow(points.map((point) => ({ ...point, value: point.value.pitch })), x), bearing: flow(unwrapTurns(points), x) };
    } else angle = { pitch: a.pitch + (b.pitch - a.pitch) * s, bearing: a.bearing + shortTurn(a.bearing, b.bearing) * s };
  }
  // Half way to a place there is nothing to look at: the nearer end of that flight.
  return { zoom: zoomAlong(lead, t, zoom, pace), angle, look: looks.s >= 0.5 ? looks.b : looks.a };
}

const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;
const sameAngle = (a: Reached["angle"], b: Reached["angle"]) => a === b || Boolean(a && b && Math.abs(a.pitch - b.pitch) < 0.5 && Math.abs(shortTurn(a.bearing, b.bearing)) < 0.5);
const sameLook = (a: Reached["look"], b: Reached["look"]) => a?.lat === b?.lat && a?.lng === b?.lng;

/** What of one team's leg has to find its new place, as it was before the cut. */
interface Cut { team: Team; t: number; index: number; lead: Leg; seconds: number; /** Share of the run's way at the cut, and of its time (the end of a wait that becomes the pause). */ at: number; raw: number; zoom: number; /** Which of its waits went to which half, in order. */ waits: [number[], number[]] }

/**
 * Makes `stop` a stop at `share` (of the length) of the GPX track of `project.teams[t].legs[index]`; teams that share
 * the leg get the same stop. `routes` and `paths` are the trip's, `schedules` its times on the trip clock. Returns what
 * to say about pauses, "" for nothing.
 */
export function splitTrackLeg(project: Project, t: number, index: number, share: number, stop: Stop, { routes, paths: ways, schedules, frame }: { routes: Route[]; paths: LatLng[][][]; schedules: LegTimes[][] | null; frame: FrameSize }): string {
  const clicked = project.teams[t].legs[index];
  const whole = clicked.track!;
  const way = trackRoute(whole);
  const middle = way.pointAt(share);
  [stop.lat, stop.lng] = middle;
  const halves = [way.between(0, share), way.between(share, 1)];
  const key = legKey(project.teams[t], index);
  project.stops.push(stop);
  const cuts: Cut[] = [];
  project.teams.forEach((team, k) => {
    for (let i = team.legs.length - 1; i >= 0; i -= 1) {
      if (legKey(team, i) !== key) continue;
      cuts.push(cutLeg(project, team, k, i, share, stop, halves, routes[k], schedules?.[k] ?? null, frame));
      if (ways[k]?.length === team.legs.length - 1) ways[k].splice(i, 1, ...halves);
      // Its later legs are one further on now.
      for (const other of cuts) if (other.team === team && other.index > i) other.index += 1;
    }
  });
  // Automatic lengths follow the distance again; places in time are worked out with them.
  applyPace(project, ways);
  let said = "";
  for (const cut of cuts) said = place(project, cut, schedules !== null) || said;
  return said;
}

/** Cuts leg `index` of one team in two and shares out what doesn't depend on the time: lengths, waits, points and times of day. */
function cutLeg(project: Project, team: Team, t: number, index: number, share: number, stop: Stop, [up, down]: LatLng[][], route: Route | undefined, times: LegTimes[] | null, frame: FrameSize): Cut {
  const run = legRuns(project, team)[index];
  const lead = structuredClone(team.legs[run.first]);
  const seconds = runSeconds(project, team, times, index);
  const lengths = team.legs.slice(run.first, run.last + 1).map((leg, i) => (times ? times[run.first + i].arrive - times[run.first + i].depart : leg.duration));
  const before = lengths.slice(0, index - run.first).reduce((sum, length) => sum + length, 0);
  const at = (before + share * lengths[index - run.first]) / Math.max(1e-9, lengths.reduce((sum, length) => sum + length, 0));
  const first = team.legs[index];
  const own = { duration: first.duration, points: first.points };
  const video = project.video.camera;

  // The camera stays as it is: an automatic zoom or the middle of the leg would be others for each half.
  let zoom = lead.zoom ?? video.zoom ?? 6;
  const mode = legMode(lead, { camera: video });
  if (route && route.legStarts.length > run.last + 1 && mode !== "overview") {
    zoom = legZoom(lead, { camera: video }, route, run);
    const [from, to] = [route.legStarts[run.first], route.legStarts[run.last + 1]];
    if (mode === "fixed") {
      const [lat, lng] = lead.fixed ? [lead.fixed.lat, lead.fixed.lng] : route.pointAt((from + to) / 2);
      const angle = frame.free && lead.angle ? { pitch: lead.angle.pitch, bearing: lead.angle.bearing === "route" ? frame.bearing : lead.angle.bearing } : { pitch: frame.pitch, bearing: frame.bearing };
      zoom = round(keepInView({ center: [lat, lng], zoom, ...angle }, route.between(from, to), frame).zoom);
      for (let k = run.first; k <= run.last; k += 1) Object.assign(team.legs[k], { zoom, fixed: { name: lead.fixed?.name ?? "", lat, lng } });
    } else if (lead.zoom === null && video.zoom === null) for (let k = run.first; k <= run.last; k += 1) team.legs[k].zoom = zoom;
  }

  // A wait at the new stop is its pause (on the trip clock the times say how long the marker waits).
  const { waits } = lead;
  const pause = times ? -1 : waits.findIndex((wait) => Math.abs(wait.at - at) < AT_STOP);
  const spans = waitSpans(waits, lead.easing, seconds);
  const sides: [number[], number[]] = [[], []];
  waits.forEach((wait, i) => { if (i !== pause) sides[wait.at <= at ? 0 : 1].push(i); });
  /** Share of the leg's time that the first half takes, for its part of the way and its waits. */
  const stands = (list: number[]) => list.reduce((sum, i) => sum + spans[i].end - spans[i].start, 0);
  const part = run.first === run.last ? stands(sides[0]) + (1 - stands(waits.map((_, i) => i))) * at : share;
  const typed = team.legs[run.last].arrive !== null;

  const second: Leg = { ...structuredClone(first), track: down, depart: null };
  Object.assign(first, { track: up, hold: 0, shot: null, event: "", arrive: null, moveOn: null, moveOnCurve: null });
  delete first.autoPause;
  if (pause >= 0) {
    first.hold = Math.min(MAX_PAUSE, waits[pause].seconds);
    if (waits[pause].auto) first.autoPause = { ...waits[pause].auto! };
    first.event = waits[pause].note;
  }
  const length = (value: number) => Math.max(LEG_SECONDS.min, Math.min(LEG_SECONDS.max, tenths(value)));
  first.duration = length(own.duration * part);
  second.duration = length(own.duration * (1 - (pause >= 0 && run.first === run.last ? stands([pause]) : 0)) - first.duration);
  // On the trip clock the marker is there in time for a typed arrival, as evenly as before.
  if (times && typed) {
    const { depart, arrive } = times[index];
    const there = Math.round(depart + (arrive - depart) * part);
    if (there > depart && there < arrive) first.arrive = there;
  }
  // Points are at a share of this leg alone.
  const half = (award: Award): Award => ({ ...award, at: award.at <= share ? Math.min(1, award.at / share) : (award.at - share) / (1 - share) });
  first.points = own.points.filter((award) => award.at <= share).map(half);
  second.points = own.points.filter((award) => award.at > share).map(half);
  const keepTop = (leg: Leg, points: LatLng[]) => {
    const { top } = leg;
    // (At the cut it is no place for a stop now, but it is again when the halves are joined.)
    if (top && !points.some((point) => pathKm([point, top]) < 0.03)) delete leg.top;
  };
  keepTop(first, up);
  keepTop(second, down);
  team.stopIds.splice(index + 1, 0, stop.id);
  team.legs.splice(index + 1, 0, second);

  // The waits of both runs, before the moves: those are measured in time where a leg has waits.
  const lists = sides.map((list, i) => {
    const [from, to] = i ? [at, 1] : [0, at];
    const moved = list.map((k): LegWait => ({ ...structuredClone(waits[k]), at: onGrid(Math.max(WAIT_APART, Math.min(1 - WAIT_APART, (waits[k].at - from) / (to - from)))) }));
    for (let k = 1; k < moved.length; k += 1) if (waitsClash(moved[k].at, moved[k - 1].at)) moved[k].at = onGrid(Math.min(1 - WAIT_APART, moved[k - 1].at + WAIT_APART));
    for (let k = moved.length - 2; k >= 0; k -= 1) if (waitsClash(moved[k].at, moved[k + 1].at)) moved[k].at = onGrid(moved[k + 1].at - WAIT_APART);
    return moved;
  });
  const runs = legRuns(project, team);
  [runs[index], runs[index + 1]].forEach((half, i) => {
    Object.assign(team.legs[half.first], { waits: lists[i], keys: [], cameraStops: [] });
    syncRun(project, team, half.first);
  });
  return { team, t, index, lead, seconds, at, raw: pause >= 0 ? spans[pause].end : stopShare(lead, at, seconds), zoom, waits: sides };
}

/** Puts the camera moves and detours of a leg that was cut on its halves, where the marker was. */
function place(project: Project, { team, index, lead, seconds, at, raw, zoom, waits }: Cut, clock: boolean): string {
  const runs = legRuns(project, team);
  const spans = waitSpans(lead.waits, lead.easing, seconds);
  const sides = [runs[index], runs[index + 1]].map((run, i) => {
    const leg = team.legs[run.first];
    const length = clock ? seconds * (i ? 1 - raw : raw) : runSeconds(project, team, null, run.first);
    const [from, to] = i ? [at, 1] : [0, at];
    const way = (value: number) => Math.max(0, Math.min(1, (value - from) / (to - from)));
    /** Where a move is on this half that was at `time` (share) of the whole. */
    const spot = (time: number) => {
      const value = way(waitedProgress(time, lead.easing, lead.waits, seconds));
      if (!leg.waits.length) return value;
      const k = waits[i].findIndex((wait) => time >= spans[wait].start - 1e-9 && time <= spans[wait].end + 1e-9);
      if (k < 0) return stopShare(leg, value, length);
      // Within a wait it stays as far into it.
      const [old, now] = [spans[waits[i][k]], waitSpans(leg.waits, leg.easing, length)[k]];
      return now.start + ((time - old.start) / Math.max(1e-9, old.end - old.start)) * (now.end - now.start);
    };
    return { leg, first: run.first, length, way, spot };
  });
  const [up, down] = sides;
  const put = (at: number) => Math.round(Math.max(0.01, Math.min(1, at)) * 1e4) / 1e4;

  const reached = reachedAt(lead, raw, seconds, zoom, project);
  lead.keys.forEach((key) => {
    const { from, to, at: point } = moveSpan(lead, key, seconds);
    const timed = Boolean(key.seconds);
    // A move on its way at the cut goes on after it, with what is left of its time.
    if (timed && from < raw && to > raw + 1e-6) {
      down.leg.keys.push({ ...structuredClone(key), at: put(down.spot(Math.min(1, to))), seconds: Math.max(MIN_MOVE_SECONDS, tenths((to - raw) * seconds)), anchor: "end" });
    } else {
      const side = point <= raw + 1e-6 ? up : down;
      side.leg.keys.push({ ...structuredClone(key), at: put(side.spot(point)) });
    }
  });
  // The way up ends with what the camera has reached there: a move under way arrives with the marker.
  const ends = reachedAt(up.leg, 1, up.length, zoom, project);
  const change = { zoom: Math.abs(ends.zoom - reached.zoom) > 0.02, angle: !sameAngle(ends.angle, reached.angle), look: !sameLook(ends.look, reached.look) };
  if (change.zoom || change.angle || change.look) {
    const values = { ...(change.zoom ? { zoom: round(reached.zoom) } : {}), ...(change.angle && reached.angle ? { angle: { pitch: round(reached.angle.pitch, 1), bearing: round(reached.angle.bearing, 1) } } : {}), look: structuredClone(reached.look) };
    const last = up.leg.keys.at(-1);
    const under = lead.keys.find((key) => { const span = moveSpan(lead, key, seconds); return key.seconds && span.from < raw && span.to > raw; });
    if (last && last.at >= 0.99) Object.assign(last, values);
    else if (up.leg.keys.length < MAX_CAMERA_KEYS) up.leg.keys.push({ at: 1, zoom: null, angle: null, ...values,
      ...(under ? { seconds: Math.max(MIN_MOVE_SECONDS, tenths((raw - moveSpan(lead, under, seconds).from) * seconds)), anchor: "end" as const } : {}) });
  }
  // The way down begins with it.
  if (Math.abs(reached.zoom - zoom) > 0.005) down.leg.zoom = round(reached.zoom);
  if (reached.angle) down.leg.angle = { pitch: round(reached.angle.pitch, 1), bearing: round(reached.angle.bearing, 1) };
  if (reached.look && down.leg.keys.length < MAX_CAMERA_KEYS) down.leg.keys.unshift({ at: 0, zoom: null, angle: null, look: structuredClone(reached.look) });

  const circles: CameraStop[] = [];
  for (const stop of lead.cameraStops) {
    const side = stop.at <= at + STOP_APART ? up : down;
    const there = stop.at >= 1 || Math.abs(stop.at - at) <= STOP_APART || (stop.view.look === "stop" && Math.abs(stop.at - at) < AT_STOP);
    const moved = { ...structuredClone(stop), at: there ? 1 : onGrid(Math.max(0.01, side.way(stop.at))) };
    if (there && side === up && stop.view.look === "stop") circles.push(moved);
    side.leg.cameraStops.push(moved);
  }
  for (const { leg, first } of sides) {
    spreadMoves(leg.keys);
    const stops = leg.cameraStops;
    for (let i = stops.length - 2; i >= 0; i -= 1) if (stops[i].at >= stops[i + 1].at || stopsClash(stops[i].at, stops[i + 1].at)) stops[i].at = onGrid(stops[i + 1].at - 2 * STOP_APART);
    syncRun(project, team, first);
  }
  return circles.map((stop) => fitCircle(project, team, up.first, stop)).filter(Boolean).join(" ");
}
