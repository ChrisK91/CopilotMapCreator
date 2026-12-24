import { moveSpan } from "./cameraKeys";
import { setStopHold, STOP_APART, stopFlyOut, stopShare, timedStops } from "./cameraStops";
import type { Timeline } from "./clock";
import { ease, unease } from "./easing";
import { endingSeconds } from "./ending";
import { SWITCHES_APART } from "./follow";
import { LOOKS_APART } from "./looks";
import { LEG_SECONDS, MAX_MOVE_SECONDS, MAX_PAUSE, MIN_MOVE_SECONDS, stopById } from "./project";
import type { Route } from "./Route";
import { legRuns, syncRun } from "./runs";
import type { CameraKey, CameraStop, Leg, LegWait, Project } from "./types";
import { fitCircle } from "./pause";
import { MOST_WAITING, onGrid, PLACE_GRID, runSeconds, WAIT_APART, waitedProgress, waitSpans } from "./waits";

// What can be timed on the timeline, as plain functions: where an item sits in the video's time, which values it
// may have, and what a new value writes to the project. Handles, keys and buttons all go through these.
// First the lengths of legs, pauses and the ends; then the waits, camera moves and detours on a leg.

/** Longest opening and ending (seconds). */
export const MAX_ENDS = 10;
/** Shortest leg (a whole run of legs joined at bend points counts as one). */
const MIN_LEG = 1;
/** Steps of a length in seconds; `fine` with Alt. */
export const LENGTH_STEP = 0.5;
export const FINE_STEP = 0.1;

export const tenths = (seconds: number) => Math.round(seconds * 10) / 10;

/** When a leg starts, arrives and its pause (or wait at the stop) ends, in seconds of the whole video. */
export interface LegSpan { start: number; arrive: number; until: number }

/** The legs of a team in the video's time: the one scale of the bar, its marks and the play head. */
export function legSpans(project: Project, timeline: Timeline, t: number): LegSpan[] {
  const clock = timeline.schedules?.[t];
  if (clock) {
    const at = (minutes: number) => timeline.videoAt(minutes) ?? 0;
    return clock.map((times, i) => ({ start: at(times.depart), arrive: at(times.arrive), until: at(clock[i + 1]?.depart ?? times.arrive) }));
  }
  let end = project.video.intro;
  return project.teams[t].legs.map((leg) => {
    const start = end;
    end += leg.duration + leg.hold;
    return { start, arrive: start + leg.duration, until: end };
  });
}

/** The leg a video second falls in (the pause after a leg belongs to it; the opening to the first). */
export const legAtTime = (spans: LegSpan[], time: number) => Math.max(0, spans.filter((span) => span.start <= time + 1e-9).length - 1);

/** A length on the timeline. Any leg of a run (joined at bend points) stands for the whole run; a pause is at the run's end. */
export type LengthItem =
  | { kind: "leg"; team: number; leg: number }
  | { kind: "pause"; team: number; leg: number }
  | { kind: "opening" }
  | { kind: "ending" };

const runOf = (project: Project, team: number, leg: number) => legRuns(project, project.teams[team])[leg];
const runLegs = (project: Project, team: number, leg: number) => {
  const run = runOf(project, team, leg);
  return project.teams[team].legs.slice(run.first, run.last + 1);
};

/** Whether the item is (still) in the trip and has a length to change: not a leg or pause on the trip clock. */
export function hasLength(project: Project, item: LengthItem): boolean {
  if (item.kind === "opening" || item.kind === "ending") return project.teams.some((team) => team.legs.length > 0);
  return project.timing.mode === "seconds" && Boolean(project.teams[item.team]?.legs[item.leg]);
}

export function lengthOf(project: Project, item: LengthItem): number {
  if (item.kind === "opening") return project.video.intro;
  if (item.kind === "ending") return endingSeconds(project);
  if (item.kind === "pause") return project.teams[item.team].legs[runOf(project, item.team, item.leg).last].hold;
  return tenths(runLegs(project, item.team, item.leg).reduce((sum, leg) => sum + leg.duration, 0));
}

export function lengthRange(project: Project, item: LengthItem): { min: number; max: number } {
  if (item.kind === "opening" || item.kind === "ending") return { min: 0, max: MAX_ENDS };
  if (item.kind === "pause") return { min: 0, max: MAX_PAUSE };
  const parts = runLegs(project, item.team, item.leg).length;
  // A run whose parts were timed one by one may be longer already.
  return { min: Math.max(MIN_LEG, tenths(parts * LEG_SECONDS.min)), max: Math.max(LEG_SECONDS.max, lengthOf(project, item)) };
}

/** Shares `total` seconds (on tenths) out over parts in proportion to `lengths`, none shorter than a leg may be; the tenths add up. */
function shareOut(total: number, lengths: number[]): number[] {
  const least = LEG_SECONDS.min;
  const short = new Set<number>();
  let shared: number[] = [];
  for (;;) {
    const free = lengths.reduce((sum, length, i) => (short.has(i) ? sum : sum + length), 0);
    const room = total - short.size * least;
    shared = lengths.map((length, i) => (short.has(i) ? least : (length / free) * room));
    const under = shared.findIndex((length, i) => !short.has(i) && length < least - 1e-9);
    if (under < 0) break;
    short.add(under);
  }
  return spreadTenths(shared);
}

/** Rounds lengths to tenths so that they still add up: each ends at the rounded sum so far. */
export function spreadTenths(lengths: number[]): number[] {
  let sum = 0;
  return lengths.map((length) => {
    const from = tenths(sum);
    sum += length;
    return tenths(tenths(sum) - from);
  });
}

/**
 * Writes a new length: a leg's seconds (by hand from then on ✎; a run shares them out over its parts, so the marker
 * keeps its speed through the bend points), a pause, the opening or the ending. False when nothing changes.
 */
export function setLength(project: Project, item: LengthItem, seconds: number): boolean {
  const { min, max } = lengthRange(project, item);
  const value = tenths(Math.max(min, Math.min(max, seconds)));
  if (Math.abs(value - lengthOf(project, item)) < 1e-6) return false;
  if (item.kind === "opening") project.video.intro = value;
  else if (item.kind === "ending") project.video.outro = value;
  else if (item.kind === "pause") {
    const leg = project.teams[item.team].legs[runOf(project, item.team, item.leg).last];
    leg.hold = value;
    // From here on it is the user's own.
    delete leg.autoPause;
  }
  else {
    const legs = runLegs(project, item.team, item.leg);
    shareOut(value, legs.map((leg) => leg.duration)).forEach((duration, i) => Object.assign(legs[i], { duration, autoDuration: false }));
  }
  return true;
}

/** Back to automatic seconds, for the whole run (`applyPace` works them out) or the ending. */
export function autoLength(project: Project, item: LengthItem) {
  if (item.kind === "ending") project.video.outro = null;
  else if (item.kind === "leg") for (const part of runLegs(project, item.team, item.leg)) part.autoDuration = true;
}
/** Whether the item has automatic seconds: null where there are none (a pause, the opening). */
export const isAutoLength = (project: Project, item: LengthItem): boolean | null =>
  (item.kind === "ending" ? project.video.outro === null : item.kind === "leg" ? runLegs(project, item.team, item.leg).every((leg) => leg.autoDuration) : null);

/** The next value one step longer (+1) or shorter (−1): on the grid of half seconds, or a tenth with `fine`. */
export function stepLength(value: number, direction: 1 | -1, fine: boolean): number {
  const step = fine ? FINE_STEP : LENGTH_STEP;
  const steps = value / step;
  return tenths((direction > 0 ? Math.floor(steps + 1e-6) + 1 : Math.ceil(steps - 1e-6) - 1) * step);
}

/** Where the item's handle is, in video seconds: its end, but the start of the ending (it grows to the left). */
export function edgeTime(project: Project, timeline: Timeline, item: LengthItem): number {
  if (item.kind === "opening") return project.video.intro;
  if (item.kind === "ending") return timeline.duration - endingSeconds(project);
  const span = legSpans(project, timeline, item.team)[runOf(project, item.team, item.leg).last];
  return item.kind === "leg" ? span.arrive : span.until;
}

/** A moment (seconds of the whole video) an edge sticks to, and why. */
interface Target { time: number; what: string }

/** A value a drag sticks to, and why ("Team Blue at Praha hl.n."). */
export interface Snap { value: number; what: string }

/**
 * What a dragged edge sticks to: where the play head was, and when the other teams reach or leave a stop. The rest of
 * the item's own team moves along, so there is nothing to stick to there; for the opening and ending everything does.
 */
export function lengthSnaps(project: Project, timeline: Timeline, item: LengthItem, playhead: number): Snap[] {
  if (item.kind === "ending") return [];
  const start = lengthOf(project, item);
  const edge = edgeTime(project, timeline, item);
  const snaps: Snap[] = [];
  const add = (time: number, what: string) => {
    const value = tenths(start + time - edge);
    if (value > 0 && !snaps.some((snap) => snap.value === value)) snaps.push({ value, what });
  };
  if (playhead > 0) add(playhead, "at the play head");
  if (item.kind === "opening") return snaps;
  otherStops(project, timeline, item.team).forEach(({ time, what }) => add(time, what));
  return snaps;
}

/** When the other teams reach and leave their stops, in seconds of the whole video. */
function otherStops(project: Project, timeline: Timeline, except: number): Target[] {
  return project.teams.flatMap((team, t) => (t === except ? [] : legSpans(project, timeline, t).flatMap((span, i) => {
    const stop = stopById(project, team.stopIds[i + 1]);
    if (!stop?.showMarker) return [];
    const where = stop.name.split(",")[0].trim();
    return [{ time: span.arrive, what: `${team.name} reaches ${where}` }, ...(span.until > span.arrive ? [{ time: span.until, what: `${team.name} leaves ${where}` }] : [])];
  })));
}

/**
 * The value of a length whose edge was dragged by `moved` seconds: half seconds (or as it was), or something to stick
 * to within `reach` seconds; with `fine` tenths, sticking to nothing.
 */
export function dragLength(range: { min: number; max: number }, start: number, moved: number, options: { fine: boolean; snaps: Snap[]; reach: number }): { value: number; what: string } {
  // An automatic move can take longer than a length of its own may be: it stays as it is until it is pulled in.
  if (start > range.max && moved > -options.reach) return { value: start, what: "" };
  const raw = Math.max(range.min, Math.min(range.max, start + moved));
  if (options.fine) return { value: tenths(raw), what: "" };
  const near = (values: Snap[]) => values.filter(({ value }) => value >= range.min && value <= range.max)
    .sort((a, b) => Math.abs(a.value - raw) - Math.abs(b.value - raw))[0];
  const snap = near(options.snaps);
  if (snap && Math.abs(snap.value - raw) <= options.reach) return { ...snap };
  return { ...near([{ value: Math.round(raw / LENGTH_STEP) * LENGTH_STEP, what: "" }, { value: start, what: "" }, { value: range.min, what: "" }, { value: range.max, what: "" }]) };
}

// --- Waits, camera moves and detours on a leg ---
//
// They are stored as shares, each kind of another thing: a wait and a detour of the (eased) way, a move of the way too,
// but of the leg's time once the leg has waits. The two functions below are the only way between such a share and a time.

/** A wait, a camera move or a camera detour: its number on the run that starts at leg `leg`. */
export interface MarkItem { kind: "wait" | "move" | "detour"; team: number; leg: number; index: number }
/** A camera switch or the map look of a moment: its number in `video.switches` or `video.lookMoments`. It has a moment of the whole video, no leg and no length. */
export interface SwitchItem { kind: "follow" | "look"; index: number }
export type TimedItem = LengthItem | MarkItem | SwitchItem;
export const isMark = (item: TimedItem): item is MarkItem => item.kind === "wait" || item.kind === "move" || item.kind === "detour";

type Lead = Pick<Leg, "easing" | "waits">;
type MarkKind = MarkItem["kind"];

/** The share of the run's time (`seconds` long) at which the item is, when it is stored at `at`. A wait: where it starts. */
export function timeOfPlace(lead: Lead, kind: MarkKind, index: number, at: number, seconds: number): number {
  if (kind === "move") return lead.waits.length ? at : unease(lead.easing, at);
  if (kind === "detour") return stopShare(lead, at, seconds);
  return waitSpans(lead.waits.map((wait, k) => (k === index ? { ...wait, at } : wait)), lead.easing, seconds)[index]?.start ?? 0;
}

/** The way back: the place (on its grid, `min` to `max`) whose time is nearest to the share `time` of the run's time. */
export function placeAtTime(lead: Lead, kind: MarkKind, index: number, time: number, seconds: number, { min, max } = { min: 0, max: 1 }): number {
  let at: number;
  if (kind === "move") at = lead.waits.length ? time : ease(lead.easing, time);
  else if (kind === "detour") at = time >= 1 - 1e-9 ? 1 : waitedProgress(time, lead.easing, lead.waits, seconds);
  else {
    // The waits before it and the way up to it (which all waits squeeze) come first.
    const lengths = waitSpans(lead.waits, lead.easing, seconds).map((span) => span.end - span.start);
    const before = lengths.slice(0, index).reduce((sum, length) => sum + length, 0);
    const moving = 1 - lengths.reduce((sum, length) => sum + length, 0);
    at = ease(lead.easing, (time - before) / moving);
  }
  // The nearest in time, not in place: where the marker stands still or creeps, one step is a long time.
  const off = (place: number) => Math.abs(timeOfPlace(lead, kind, index, place, seconds) - time);
  return [0, -1, 1].map((step) => Math.max(min, Math.min(max, onGrid(at + step / PLACE_GRID)))).reduce((best, place) => (off(place) < off(best) - 1e-12 ? place : best));
}

const placesOf = (lead: Leg, kind: MarkKind): { at: number }[] => (kind === "wait" ? lead.waits : kind === "move" ? lead.keys : lead.cameraStops);
/** How near each kind may come to its neighbour and to the leg's ends, as when a file is read. */
const LIMITS = { wait: { min: WAIT_APART, max: 1 - WAIT_APART, apart: WAIT_APART }, move: { min: 0.01, max: 1, apart: 0.01 }, detour: { min: 0.01, max: 1, apart: STOP_APART } };
function placeLimits(lead: Leg, { kind, index }: MarkItem) {
  const list = placesOf(lead, kind);
  const { min, max, apart } = LIMITS[kind];
  return { min: onGrid(Math.max(min, index ? list[index - 1].at + apart : 0)), max: onGrid(Math.min(max, index + 1 < list.length ? list[index + 1].at - apart : 1)) };
}

/** Whether the item is (still) in the trip. */
export function hasMark(project: Project, item: MarkItem): boolean {
  const lead = project.teams[item.team]?.legs[item.leg];
  return Boolean(lead && placesOf(lead, item.kind)[item.index]);
}

/** The run an item is on: its first leg, the second of the video it sets off and the seconds it travels. */
function runTime(project: Project, timeline: Timeline, item: MarkItem) {
  const team = project.teams[item.team];
  const run = runOf(project, item.team, item.leg);
  const seconds = runSeconds(project, team, timeline.schedules?.[item.team] ?? null, run.first);
  const span = legSpans(project, timeline, item.team)[run.last];
  return { team, first: run.first, lead: team.legs[run.first], seconds, begin: span.arrive - seconds, arrive: span.arrive, until: span.until };
}

/** When the run an item is on sets off (seconds of the whole video): places are counted from there. */
export const setsOff = (project: Project, timeline: Timeline, item: MarkItem) => runTime(project, timeline, item).begin;

/** The camera detours before and after a detour of the same team, in time, and the detour itself. */
function detoursAround(project: Project, timeline: Timeline, item: MarkItem) {
  const list = timedStops(project, timeline).filter((stop) => stop.team === item.team);
  const i = list.findIndex((stop) => stop.leg === item.leg && stop.index === item.index);
  return { own: list[i], before: list[i - 1], after: list[i + 1] };
}

/** Seconds a move needs before and after its point; an automatic one takes what the move before leaves (never nothing: that would be a cut). */
const needs = (key: CameraKey | undefined) => {
  if (!key) return { before: 0, after: 0 };
  if (!key.seconds) return { before: MIN_MOVE_SECONDS, after: 0 };
  const share = { end: 1, centre: 0.5, start: 0 }[key.anchor ?? "end"];
  return { before: share * key.seconds, after: (1 - share) * key.seconds };
};

/** Where an item is, in seconds after its leg sets off, and how far it can go; `edges`: where it starts and ends, from there. */
export interface Place { value: number; min: number; max: number; edges: number[] }

/** An item stops at its neighbours of the same kind, and at the leg's ends. */
export function placeOf(project: Project, timeline: Timeline, item: MarkItem): Place {
  const { lead, seconds, begin } = runTime(project, timeline, item);
  const { kind, index } = item;
  const time = (at: number, k = index) => timeOfPlace(lead, kind, k, at, seconds) * seconds;
  const value = time(placesOf(lead, kind)[index].at);
  const limits = placeLimits(lead, item);
  let [min, max, edges] = [time(limits.min), time(limits.max), [0]];
  if (kind === "wait") {
    const span = waitSpans(lead.waits, lead.easing, seconds)[index];
    edges = [0, (span.end - span.start) * seconds];
  } else if (kind === "move") {
    const key = lead.keys[index];
    const own = moveSpan(lead, key, seconds);
    const before = index ? moveSpan(lead, lead.keys[index - 1], seconds).to * seconds : 0;
    const next = lead.keys[index + 1];
    min = Math.max(min, before + needs(key).before);
    max = Math.min(max, (next ? time(next.at, index + 1) - needs(next).before : seconds) - needs(key).after);
    if (key.seconds) edges = [own.from * seconds - value, own.to * seconds - value];
  } else {
    const { own, before, after } = detoursAround(project, timeline, item);
    if (own) {
      edges = [0, own.end - own.start];
      if (before) min = Math.max(min, before.end - begin);
      if (after) max = Math.min(max, after.start - begin - (own.end - own.start));
    }
  }
  // One that is too near already (a file, the card) stays where it is until it is moved away.
  return { value, min: Math.min(value, min), max: Math.max(value, max), edges };
}

function writePlace(project: Project, timeline: Timeline, item: MarkItem, at: number): boolean {
  const lead = project.teams[item.team].legs[item.leg];
  const mark = placesOf(lead, item.kind)[item.index];
  if (mark.at === at) return false;
  mark.at = at;
  // A circle has its pause with it: at the arrival it makes room for itself, and leaves none behind.
  if (item.kind === "detour") fitCircle(project, project.teams[item.team], item.leg, lead.cameraStops[item.index], timeline.schedules?.[item.team] ?? null);
  syncRun(project, project.teams[item.team], item.leg);
  return true;
}

/** The place for `wanted` seconds after the leg sets off, and whether a place's time is within the item's limits. */
function placeFor(project: Project, timeline: Timeline, item: MarkItem, wanted: number) {
  const { min, max } = placeOf(project, timeline, item);
  const { lead, seconds } = runTime(project, timeline, item);
  const now = placesOf(lead, item.kind)[item.index].at;
  const fits = (at: number) => {
    const time = timeOfPlace(lead, item.kind, item.index, at, seconds) * seconds;
    return time >= min - 1e-6 && time <= max + 1e-6;
  };
  let place = placeAtTime(lead, item.kind, item.index, Math.max(min, Math.min(max, wanted)) / seconds, seconds, placeLimits(lead, item));
  // A limit can lie inside a wait, and the nearest place just after it: back towards where the item is, to the first that fits.
  const back = Math.sign(now - place);
  while (!fits(place)) {
    place = onGrid(place + back / PLACE_GRID);
    if ((now - place) * back <= 0) return { now, place: now, fits };
  }
  return { now, place, fits };
}

/** Puts an item `seconds` after its leg sets off (within `placeOf`, as near as its grid allows). False when it stays where it is. */
export const setPlace = (project: Project, timeline: Timeline, item: MarkItem, seconds: number): boolean => writePlace(project, timeline, item, placeFor(project, timeline, item, seconds).place);

/** The arrow keys: a tenth of a second on or back, or one step of the grid where that is longer. False at the item's limits. */
export function stepPlace(project: Project, timeline: Timeline, item: MarkItem, direction: 1 | -1): boolean {
  const { value, min, max } = placeOf(project, timeline, item);
  if ((direction > 0 ? max - value : value - min) < 1e-6) return false;
  const { now, place, fits } = placeFor(project, timeline, item, value + direction * FINE_STEP);
  if ((place - now) * direction > 0) return writePlace(project, timeline, item, place);
  const next = onGrid(now + direction / PLACE_GRID);
  return fits(next) && writePlace(project, timeline, item, next);
}

// --- Items on the map ---
//
// A place on the route isn't a share of the way: each leg of a run takes its own seconds, so on a run with hand-set
// parts the same share of the way is longer on one of them. This is `momentAt` (and the trip clock's) the other way round.

/** How the way of a run lies on the team's route: `from` and `to` are the route's progress at its ends. */
export interface Way {
  from: number;
  to: number;
  /** The route's progress at a share of the way, and back. */
  progressAt(way: number): number;
  wayAt(progress: number): number;
}

const clamp = (value: number, min = 0, max = 1) => Math.max(min, Math.min(max, value));

/** The way of the run leg `leg` is on, or null while the route isn't worked out. */
export function wayOn(project: Project, timeline: Timeline, route: Route | undefined, t: number, leg: number): Way | null {
  const team = project.teams[t];
  const run = team ? runOf(project, t, leg) : null;
  if (!run || !route || route.isEmpty || route.legStarts.length !== team.legs.length + 1) return null;
  // When each part begins and ends, as shares of the whole way.
  const clock = timeline.schedules?.[t];
  const parts: { from: number; to: number; begin: number; end: number }[] = [];
  let sum = 0;
  for (let k = run.first; k <= run.last; k += 1) {
    const [begin, end] = clock ? [clock[k].depart - clock[run.first].depart, clock[k].arrive - clock[run.first].depart] : [sum, sum + team.legs[k].duration];
    sum = end;
    parts.push({ from: route.legStarts[k], to: route.legStarts[k + 1], begin, end });
  }
  for (const part of parts) { part.begin /= sum || 1; part.end /= sum || 1; }
  const { from } = parts[0];
  const { to } = parts[parts.length - 1];
  return {
    from, to,
    progressAt(way) {
      const part = parts.find(({ end }) => way < end) ?? parts[parts.length - 1];
      return part.from + (part.to - part.from) * clamp((way - part.begin) / Math.max(1e-9, part.end - part.begin));
    },
    wayAt(progress) {
      const part = parts.find((other) => progress < other.to) ?? parts[parts.length - 1];
      return part.begin + (part.end - part.begin) * clamp((progress - part.from) / Math.max(1e-12, part.to - part.from));
    },
  };
}

/** Where on the route (progress) the marker is at an item's place. */
export function spotOf(project: Project, timeline: Timeline, way: Way, item: MarkItem): number {
  const { lead, seconds } = runTime(project, timeline, item);
  const { at } = placesOf(lead, item.kind)[item.index];
  return way.progressAt(item.kind === "move" && lead.waits.length ? waitedProgress(at, lead.easing, lead.waits, seconds) : at);
}

/** The way back: the seconds after its leg sets off (as `placeOf` counts) at which an item is when it is put at `progress` on the route. */
export function placeAtSpot(project: Project, timeline: Timeline, way: Way, item: MarkItem, progress: number): number {
  const { lead, seconds } = runTime(project, timeline, item);
  const share = way.wayAt(progress);
  return (item.kind === "wait" ? timeOfPlace(lead, "wait", item.index, share, seconds) : stopShare(lead, share, seconds)) * seconds;
}

/** The first second of the whole video at which the marker is at `progress` on the route, on the run of leg `leg`. */
export function timeAtSpot(project: Project, timeline: Timeline, way: Way, team: number, leg: number, progress: number): number {
  const { lead, seconds, begin } = runTime(project, timeline, { kind: "wait", team, leg, index: 0 });
  return begin + stopShare(lead, way.wayAt(progress), seconds) * seconds;
}

/** The edges of an item that change its length: a move's on the side(s) away from its point, else its end. */
export const markGrips = (project: Project, item: MarkItem): ("start" | "end")[] => {
  const key = item.kind === "move" ? project.teams[item.team].legs[item.leg].keys[item.index] : null;
  return !key || key.anchor === "start" ? ["end"] : key.anchor === "centre" ? ["start", "end"] : ["start"];
};
/** Seconds of length for a second its edge moves outwards: a centred move grows on both sides. */
export const gripPull = (project: Project, item: MarkItem) => markGrips(project, item).length;

const floorTenths = (seconds: number) => Math.floor(seconds * 10 + 1e-6) / 10;
/** What the waits of a leg really last: as set, or shortened when together they take too much of it. */
const playedWaits = (lead: Lead, seconds: number) => {
  const asked = lead.waits.reduce((sum, wait) => sum + wait.seconds, 0);
  const share = asked > MOST_WAITING * seconds + 1e-9 ? (MOST_WAITING * seconds) / asked : 1;
  return lead.waits.map((wait) => (share < 1 ? Math.max(MIN_WAIT, floorTenths(wait.seconds * share)) : wait.seconds));
};
const MIN_WAIT = 0.5;
const MAX_STAY = 30;
/** The longest wait `index` can be: all waits of a leg take at most 80 % of it. */
export function waitRoom(waits: LegWait[], index: number, seconds: number): number {
  const others = playedWaits({ easing: "linear", waits }, seconds).reduce((sum, length, k) => (k === index ? sum : sum + length), 0);
  return Math.max(MIN_WAIT, Math.min(MAX_STAY, floorTenths(MOST_WAITING * seconds - others)));
}

/** The longest a wait's card can make it. Its seconds are as set there, also when the waits are shortened together: never less than those, or "+" would make it shorter. */
export const waitMost = (waits: LegWait[], index: number, seconds: number) => Math.max(waits[index].seconds, waitRoom(waits, index, seconds));

/** How long a wait, a move or a detour's stay is, and how long it can get before it meets its neighbour (an automatic move can be longer than a length of its own may be). */
export function markLength(project: Project, timeline: Timeline, item: MarkItem): { value: number; min: number; max: number } {
  const { lead, seconds } = runTime(project, timeline, item);
  const { index } = item;
  if (item.kind === "wait") {
    const value = tenths(playedWaits(lead, seconds)[index]);
    return { value, min: MIN_WAIT, max: Math.max(value, waitRoom(lead.waits, index, seconds)) };
  }
  if (item.kind === "move") {
    const key = lead.keys[index];
    const own = moveSpan(lead, key, seconds);
    const value = tenths((own.to - own.from) * seconds);
    const next = lead.keys[index + 1];
    const back = (own.at - (index ? moveSpan(lead, lead.keys[index - 1], seconds).to : 0)) * seconds;
    const on = (next ? timeOfPlace(lead, "move", index + 1, next.at, seconds) * seconds - needs(next).before : seconds) - own.at * seconds;
    const room = { end: back, start: on, centre: 2 * Math.min(back, on) }[key.anchor ?? "end"];
    return { value, min: MIN_MOVE_SECONDS, max: Math.max(key.seconds ?? 0, MIN_MOVE_SECONDS, floorTenths(Math.min(MAX_MOVE_SECONDS, room))) };
  }
  const stop = lead.cameraStops[index];
  const { own, after } = detoursAround(project, timeline, item);
  const room = own && after ? after.start - own.start : Infinity;
  let max = MAX_STAY;
  // A circle's way back grows with its stay, so the longest stay is looked for.
  while (max > stop.hold && stopLasts(project, stop, max) > room + 1e-6) max = tenths(max - FINE_STEP);
  return { value: stop.hold, min: 0, max: Math.max(stop.hold, max) };
}
/** Seconds a detour takes, flights included, when it stays `hold`. */
function stopLasts(project: Project, stop: CameraStop, hold: number) {
  const { mode } = project.video.view3d;
  const tried = { ...stop };
  setStopHold(mode, tried, hold);
  return tried.flyIn + hold + stopFlyOut(mode, tried);
}

/** Writes how long a wait, a move (an automatic one gets a length of its own) or a detour's stay is. False when nothing changes. */
export function setMarkLength(project: Project, timeline: Timeline, item: MarkItem, seconds: number): boolean {
  const { value: was, min, max } = markLength(project, timeline, item);
  const value = tenths(Math.max(min, Math.min(max, seconds)));
  // Also not when a longer one was asked for and only a shorter one is allowed.
  if ((value - was) * (seconds - was) < 1e-9) return false;
  const { team, lead, first, seconds: length } = runTime(project, timeline, item);
  if (item.kind === "wait") {
    // Waits that were too long together get the seconds they really had: what is dragged is what is seen.
    playedWaits(lead, length).forEach((played, k) => { lead.waits[k].seconds = played; });
    lead.waits[item.index].seconds = value;
    delete lead.waits[item.index].auto;
  } else if (item.kind === "move") {
    const key = lead.keys[item.index];
    key.seconds = value;
    key.anchor ??= "end";
  } else {
    setStopHold(project.video.view3d.mode, lead.cameraStops[item.index], value);
    fitCircle(project, team, first, lead.cameraStops[item.index], timeline.schedules?.[item.team] ?? null);
  }
  syncRun(project, team, first);
  return true;
}

/** The moment (seconds of the whole video) at the edge that changes an item's length; a detour's: the end of its stay. */
export function markEdge(project: Project, timeline: Timeline, item: MarkItem): number {
  const { lead, seconds, begin } = runTime(project, timeline, item);
  if (item.kind === "wait") return begin + waitSpans(lead.waits, lead.easing, seconds)[item.index].end * seconds;
  if (item.kind === "detour") return begin + placeOf(project, timeline, item).value + lead.cameraStops[item.index].flyIn + lead.cameraStops[item.index].hold;
  const span = moveSpan(lead, lead.keys[item.index], seconds);
  return begin + (markGrips(project, item)[0] === "start" ? span.from : span.to) * seconds;
}

/**
 * What an item sticks to: the play head, the arrival and the end of the pause, other teams' stops, and the edges of the
 * leg's other items. Not of those that move along with it: a wait shifts detours, and a longer one the other waits too.
 */
function markTargets(project: Project, timeline: Timeline, item: MarkItem, part: "place" | "length", playhead: number): Target[] {
  const { lead, seconds, begin, arrive, until } = runTime(project, timeline, item);
  const list: Target[] = [];
  if (playhead > 0) list.push({ time: playhead, what: "at the play head" });
  list.push({ time: arrive, what: "on arrival" });
  if (until > arrive) list.push({ time: until, what: "when the pause ends" });
  const add = (kind: MarkKind, k: number, name: string, start: number | null, end: number) => {
    if (kind === item.kind && k === item.index) return;
    if (start !== null) list.push({ time: start, what: `at the start of ${name} ${k + 1}` });
    list.push({ time: end, what: `at the end of ${name} ${k + 1}` });
  };
  // An automatic move starts where the one before ends, and says nothing of its own.
  lead.keys.forEach((key, k) => { const span = moveSpan(lead, key, seconds); add("move", k, "move", key.seconds ? begin + span.from * seconds : null, begin + span.to * seconds); });
  if (item.kind !== "wait" || part === "place") waitSpans(lead.waits, lead.easing, seconds).forEach((span, k) => add("wait", k, "wait", begin + span.start * seconds, begin + span.end * seconds));
  if (item.kind !== "wait") timedStops(project, timeline).filter((stop) => stop.team === item.team && stop.leg === item.leg).forEach((stop) => add("detour", stop.index, "detour", stop.start, stop.end));
  return [...list, ...otherStops(project, timeline, item.team)];
}

/** The places at which one of the item's edges meets something. */
export function placeSnaps(project: Project, timeline: Timeline, item: MarkItem, playhead: number): Snap[] {
  const { begin } = runTime(project, timeline, item);
  const { edges } = placeOf(project, timeline, item);
  return markTargets(project, timeline, item, "place", playhead).flatMap(({ time, what }) => edges.map((edge) => ({ value: time - begin - edge, what })));
}

/** The lengths at which the item's free edge meets something. */
export function markSnaps(project: Project, timeline: Timeline, item: MarkItem, playhead: number): Snap[] {
  const { lead, seconds, begin } = runTime(project, timeline, item);
  /** The length whose edge is `time` seconds after the leg sets off. */
  let lengthTo: (time: number) => number;
  if (item.kind === "wait") {
    // The wait takes its seconds out of the way before it too, so its end moves by less than it grows.
    const way = unease(lead.easing, lead.waits[item.index].at);
    const played = playedWaits(lead, seconds);
    const sum = (list: number[]) => list.reduce((all, length) => all + length, 0);
    const [before, others] = [sum(played.slice(0, item.index)), sum(played) - played[item.index]];
    lengthTo = (time) => (time - before - way * (seconds - others)) / (1 - way);
  } else if (item.kind === "move") {
    const point = moveSpan(lead, lead.keys[item.index], seconds).at * seconds;
    const side = markGrips(project, item)[0] === "start" ? -1 : 1;
    lengthTo = (time) => (gripPull(project, item) > 1 ? 2 * Math.abs(time - point) : side * (time - point));
  } else {
    const stop = lead.cameraStops[item.index];
    const { value } = placeOf(project, timeline, item);
    const flights = stopLasts(project, stop, stop.hold) - stop.hold;
    // A circle whose way back would change with its stay ends elsewhere: nothing to stick to.
    lengthTo = (time) => { const hold = time - value - flights; return hold >= 0 && Math.abs(stopLasts(project, stop, hold) - hold - flights) < 1e-6 ? hold : -1; };
  }
  return markTargets(project, timeline, item, "length", playhead).map(({ time, what }) => ({ value: tenths(lengthTo(time - begin)), what })).filter(({ value }) => value > 0);
}

/** The place of an item dragged by `moved` seconds: under the hand, or something to stick to within `reach` (also where it was); `fine`: never. */
export function dragPlace({ value: start, min, max }: Place, moved: number, { fine, snaps, reach }: { fine: boolean; snaps: Snap[]; reach: number }): { value: number; what: string } {
  const raw = Math.max(min, Math.min(max, start + moved));
  const near = [...snaps, { value: start, what: "" }].filter(({ value }) => value >= min - 1e-6 && value <= max + 1e-6)
    .sort((a, b) => Math.abs(a.value - raw) - Math.abs(b.value - raw))[0];
  return !fine && Math.abs(near.value - raw) <= reach ? { ...near } : { value: raw, what: "" };
}

// --- Camera switches and map looks at a moment ---

export const isSwitch = (item: TimedItem): item is SwitchItem => item.kind === "follow" || item.kind === "look";
/** The list of the video an item is in, and how near two of them can be. */
export const switchList = ({ video }: Project, kind: SwitchItem["kind"]): { list: { at: number }[]; apart: number } => (kind === "follow" ? { list: video.switches, apart: SWITCHES_APART } : { list: video.lookMoments, apart: LOOKS_APART });
export const hasSwitch = (project: Project, { kind, index }: SwitchItem) => (kind === "look" || project.teams.length > 1) && Boolean(switchList(project, kind).list[index]);

/** When a switch or a look happens (seconds of the whole video) and how far it can go: to the ones before and after it. */
export function switchPlace(project: Project, timeline: Timeline, { kind, index }: SwitchItem): Place {
  const { list, apart } = switchList(project, kind);
  const { at } = list[index];
  const others = list.filter((_, k) => k !== index).map((other) => other.at);
  const min = Math.max(0, ...others.filter((time) => time <= at).map((time) => tenths(time + apart)));
  const max = Math.min(tenths(timeline.duration), ...others.filter((time) => time > at).map((time) => tenths(time - apart)));
  return { value: at, min: Math.min(at, min), max: Math.max(at, max), edges: [0] };
}

/** Moves a camera switch or a look (tenths of a second). False when it stays where it is. */
export function setSwitch(project: Project, timeline: Timeline, item: SwitchItem, seconds: number): boolean {
  const { value, min, max } = switchPlace(project, timeline, item);
  const at = tenths(Math.max(min, Math.min(max, seconds)));
  if (Math.abs(at - value) < 1e-6) return false;
  switchList(project, item.kind).list[item.index].at = at;
  return true;
}

/** What a switch sticks to: the play head, and when any team reaches or leaves a stop. */
export const switchSnaps = (project: Project, timeline: Timeline, playhead: number): Snap[] =>
  [...(playhead > 0 ? [{ time: playhead, what: "at the play head" }] : []), ...otherStops(project, timeline, -1)].map(({ time, what }) => ({ value: tenths(time), what }));

/** A copy to try a timing change on: what the changes write to is copied, the rest (pictures' data, stops) is shared. */
export function timingCopy(project: Project): Project {
  return {
    ...project,
    timing: { ...project.timing },
    teams: project.teams.map((team) => ({ ...team, legs: team.legs.map((leg) => ({ ...leg,
      waits: leg.waits.map((wait) => ({ ...wait })), keys: leg.keys.map((key) => ({ ...key })), cameraStops: leg.cameraStops.map((stop) => ({ ...stop })) })) })),
    pictures: project.pictures.map((picture) => ({ ...picture })),
    video: { ...project.video, switches: project.video.switches.map((item) => ({ ...item })), lookMoments: project.video.lookMoments.map((item) => ({ ...item })) },
  };
}
