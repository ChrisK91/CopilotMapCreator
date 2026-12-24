import { legMode, legZoom, type FrameSize } from "./camera";
import { cameraPace } from "./cameraPace";
import { pace, track, unwrapTurns, type TrackPoint } from "./cameraTracks";
import type { Timeline } from "./clock";
import { ease, unease } from "./easing";
import { cameraElsewhere } from "./itemMoment";
import { LEG_SECONDS, MAX_MOVE_SECONDS } from "./project";
import type { Route } from "./Route";
import { legRuns, syncRun } from "./runs";
import { placeAtTime, setLength, timeOfPlace } from "./timelineEdit";
import type { CameraKey, Leg, Project, VideoCamera } from "./types";
import { runSeconds } from "./waits";

// Camera moves so close together (or so short) that the camera whips round or rushes in: found from the moves
// themselves, for the note on a move's card and its one-tap way out. Nothing changes until that is tapped.

/** Moves are at least 1 % apart; a little more, so that rounding to the grid keeps it. */
const APART = 0.0105;
/** Per second, on average over the move (the curve's middle is half again as fast): more is very fast; the way out aims at `calm`. `least`: a smaller change is never spoken of. */
const RATES = { turn: { fast: 120, calm: 80, least: 30 }, zoom: { fast: 5, calm: 3.5, least: 1.5 } };
type Kind = keyof typeof RATES;

/** What a very fast move does, in how many seconds. */
export interface FastMove { turn: number; tilt: number; zoom: number; seconds: number }

/** What the camera has as the leg sets off, and whether moves tilt and turn it (Free 3D). */
export interface MovesStart { zoom: number; pitch: number; bearing: number; free: boolean }

type MovingLeg = Pick<Leg, "keys" | "waits" | "easing" | "curve" | "flowing">;
interface Change { kind: Kind; /** The move before that changes the same thing (−1: the leg's start). */ before: number; index: number; amount: number; turn: number; tilt: number; seconds: number; /** Seconds after the leg set off at which it is over. */ until: number }

/** Every change of the zoom and of the angle on a leg of `seconds`, with the time it takes. */
function changes(leg: MovingLeg, camera: Pick<VideoCamera, "curve" | "flowing">, start: MovesStart, seconds: number): Change[] {
  const how = pace(leg, camera, { raw: 0, seconds });
  const timed = leg.keys.some((key) => key.seconds);
  const time = (x: number) => (timed || leg.waits.length ? x : unease(leg.easing, Math.min(1, x))) * seconds;
  const list = <T>(kind: Kind, points: TrackPoint<T>[], keys: CameraKey[], by: (k: number) => { amount: number; turn: number; tilt: number }) =>
    points.slice(1).map((point, k): Change => ({ kind, before: k ? leg.keys.indexOf(keys[k - 1]) : -1, index: leg.keys.indexOf(keys[k]), ...by(k + 1), seconds: time(point.to) - time(point.from), until: time(point.to) }));
  const zooms = leg.keys.filter((key) => key.zoom !== null);
  const levels = track(leg, how, start.zoom, zooms.map((key) => ({ key, value: key.zoom! })));
  const found = list("zoom", levels, zooms, (k) => ({ amount: Math.abs(levels[k].value - levels[k - 1].value), turn: 0, tilt: 0 }));
  if (!start.free) return found;
  const angled = leg.keys.filter((key) => key.angle);
  const angles = track(leg, how, { pitch: start.pitch, bearing: start.bearing }, angled.map((key) => ({ key, value: key.angle! })));
  const turns = unwrapTurns(angles, start.bearing);
  return [...found, ...list("turn", angles, angled, (k) => {
    const turn = Math.abs(turns[k].value - turns[k - 1].value);
    const tilt = Math.abs(angles[k].value.pitch - angles[k - 1].value.pitch);
    return { amount: Math.max(turn, tilt), turn, tilt };
  })];
}
/** Whether a change of so many degrees or zoom levels in so many seconds is very fast. */
export const isRush = (kind: Kind, amount: number, seconds: number) => amount >= RATES[kind].least && amount > RATES[kind].fast * seconds + 1e-6;
const isFast = ({ kind, amount, seconds }: Change) => isRush(kind, amount, seconds);

/** Per move of a leg what it does too fast, or null; `seen`: whether the video shows any of a stretch of the leg (its seconds). */
export function fastMoves(leg: MovingLeg, camera: Pick<VideoCamera, "curve" | "flowing">, start: MovesStart, seconds: number, seen: (from: number, to: number) => boolean = () => true): (FastMove | null)[] {
  const fast = changes(leg, camera, start, seconds).filter((change) => isFast(change) && seen(change.until - change.seconds, change.until));
  return leg.keys.map((_, index) => fast.filter((change) => change.index === index).reduce<FastMove | null>((sum, { kind, amount, turn, tilt, seconds: takes }) => ({
    turn: sum?.turn || turn, tilt: sum?.tilt || tilt, zoom: sum?.zoom || (kind === "zoom" ? amount : 0), seconds: Math.max(sum?.seconds ?? 0, takes),
  }), null));
}

/**
 * The same moves with time enough for each on a leg of `seconds`: a move goes on or back only as far as another needs
 * the room, and one with a length of its own that is too short gets a longer one. null when the leg is too short for that.
 */
export function calmMoves(leg: MovingLeg, camera: Pick<VideoCamera, "curve" | "flowing">, start: MovesStart, seconds: number): CameraKey[] | null {
  const { keys } = leg;
  const needs = changes(leg, camera, start, seconds).map((change) => {
    const calm = change.amount / RATES[change.kind].calm;
    return { ...change, need: isFast(change) ? calm : Math.min(change.seconds, calm) };
  });
  const lengths = keys.map((key, i) => {
    if (!key.seconds) return 0;
    const need = Math.max(0, ...needs.filter((change) => change.index === i && isFast(change)).map((change) => change.need));
    return Math.min(MAX_MOVE_SECONDS, Math.max(key.seconds, Math.ceil(need * 2) / 2));
  });
  // The move's point lies this long before its end.
  const after = keys.map((key, i) => lengths[i] * { end: 0, centre: 0.5, start: 1 }[key.anchor ?? "end"]);
  const at = keys.map((key, i) => timeOfPlace(leg, "move", i, key.at, seconds) * seconds);
  const fixed = keys.map((key) => key.at >= 1 || key.at <= 0);
  /** The time of the place `by` of the way (or, with waits, of the time) from the one at `time`: moves are 1 % apart. */
  const beside = (time: number, by: number) => {
    const place = (leg.waits.length ? time / seconds : ease(leg.easing, time / seconds)) + by;
    return place <= 0 ? -1 : timeOfPlace(leg, "move", 0, Math.min(1, place), seconds) * seconds;
  };
  /** The earliest point of move `i` after those before it, and the latest of the ones before it. */
  const between = needs.map(({ before, index, need }) => ({ before, index, gap: need + (before < 0 ? 0 : after[before]) - after[index] }));
  keys.forEach((_, i) => {
    if (fixed[i]) return;
    for (const { before, index, gap } of between) if (index === i) at[i] = Math.max(at[i], (before < 0 ? 0 : at[before]) + gap);
    if (i) at[i] = Math.max(at[i], beside(at[i - 1], APART));
  });
  for (let i = keys.length - 1; i >= 0; i -= 1) {
    if (fixed[i]) continue;
    at[i] = Math.min(at[i], beside(i + 1 < keys.length ? at[i + 1] : seconds, -APART));
    for (const { before, index, gap } of between) if (before === i) at[i] = Math.min(at[i], at[index] - gap);
  }
  if (at.some((time, i) => !fixed[i] && time < beside(0, 0.01) - 1e-6)) return null;
  const moved = keys.map((key, i): CameraKey => {
    const same = fixed[i] || Math.abs(at[i] - timeOfPlace(leg, "move", i, key.at, seconds) * seconds) < 1e-6;
    return { ...key, at: same ? key.at : placeAtTime(leg, "move", i, at[i] / seconds, seconds, { min: 0.01, max: 0.99 }), ...(key.seconds ? { seconds: lengths[i] } : {}) };
  });
  if (moved.some((key, i) => i > 0 && key.at < moved[i - 1].at + 0.01 - 1e-6)) return null;
  return changes({ ...leg, keys: moved }, camera, start, seconds).some(isFast) ? null : moved;
}

/** "Spread the moves", and what it writes. */
export interface CalmFix { label: string; keys: CameraKey[]; /** The leg lasts this long then; null: as long as it does. */ seconds: number | null }
export interface Haste {
  /** Per move: "Turns 150° in 0.4 s: very fast.", or "". */
  words: string[];
  fix: CalmFix | null;
}

const tenth = (value: number) => Math.round(value * 10) / 10;
/** "Turns 150° and zooms 3 levels in 0.4 s". */
export function hasteWords({ turn, tilt, zoom, seconds }: FastMove) {
  const levels = tenth(zoom);
  const does = [turn >= 1 && turn >= tilt / 2 ? `turns ${Math.round(turn)}°` : "", tilt >= RATES.turn.least ? `tilts ${Math.round(tilt)}°` : "", zoom ? `zooms ${levels} level${levels === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ");
  return `${does[0].toUpperCase()}${does.slice(1)} in ${Math.max(0.1, tenth(seconds))}\u00a0s`;
}

/** What is too fast about the camera moves of leg `index` of team `t`, and what helps: spread, longer, or a longer leg (not on the trip clock). */
export function movesHaste(project: Project, timeline: Timeline, route: Route | undefined, t: number, index: number, frame: FrameSize): Haste {
  const team = project.teams[t];
  const run = legRuns(project, team)[index];
  const lead = run && team.legs[run.first];
  const none = { words: lead?.keys.map(() => "") ?? [], fix: null };
  if (!lead?.keys.length || legMode(lead, frame) !== "follow" || !route || route.isEmpty || route.legStarts.length !== team.legs.length + 1) return none;
  const { camera } = project.video;
  const seconds = runSeconds(project, team, timeline.schedules?.[t] ?? null, run.first);
  const sets = timeline.arrivals.find((arrival) => arrival.team === t && arrival.leg === run.last)!.at - seconds;
  // With the camera on another team or on everyone, a move doesn't play.
  const seen = (from: number, to: number) => [sets + from, sets + to, ...project.video.switches.map(({ at }) => at).filter((at) => at > sets + from && at < sets + to)]
    .some((time) => !cameraElsewhere(project, t, time));
  const free = Boolean(frame.free);
  const angle = free ? lead.angle : null;
  const turn = angle?.bearing ?? (frame.turnWithRoute ? "route" : frame.bearing ?? 0);
  // Turning with the route, the first move that turns sets off from the way the camera faces then.
  const facing = turn !== "route" ? turn : lead.keys.some((key) => key.angle) ? cameraPace(project, timeline, route, t, frame).turnBegan(sets + seconds / 2) ?? 0 : 0;
  const start: MovesStart = { zoom: legZoom(lead, frame, route, run), pitch: angle?.pitch ?? frame.pitch ?? 0, bearing: facing, free };
  const words = fastMoves(lead, camera, start, seconds, seen).map((fast) => (fast ? `${hasteWords(fast)}: very fast.` : ""));
  if (!words.some(Boolean)) return none;
  const keys = calmMoves(lead, camera, start, seconds);
  if (keys) {
    const longer = keys.filter((key, i) => key.seconds !== lead.keys[i].seconds);
    const label = keys.some((key, i) => key.at !== lead.keys[i].at) ? "Spread the moves" : longer.length === 1 ? `Take ${longer[0].seconds} s` : "Give the moves more time";
    return { words, fix: { label, keys, seconds: null } };
  }
  // (On the trip clock the leg's times say how long it is.)
  if (!timeline.schedules) {
    for (let longer = Math.floor(seconds * 2 + 1) / 2; longer <= LEG_SECONDS.max; longer += 0.5) {
      const calm = calmMoves(lead, camera, start, longer);
      if (calm) return { words, fix: { label: `Make the leg ${longer} s long`, keys: calm, seconds: longer } };
    }
  }
  return { words, fix: null };
}

/** Writes a fix (the moves stay the same objects: open cards hold on to them). */
export function applyCalm(project: Project, t: number, index: number, { keys, seconds }: CalmFix) {
  const team = project.teams[t];
  const { first } = legRuns(project, team)[index];
  if (seconds !== null) setLength(project, { kind: "leg", team: t, leg: first }, seconds);
  team.legs[first].keys.forEach((key, i) => Object.assign(key, keys[i]));
  syncRun(project, team, first);
}

/** What the status line says after it. */
export const calmSaid = ({ label, seconds }: CalmFix) => (seconds !== null ? `The leg lasts ${seconds} s now, so its camera moves have time.`
  : label === "Spread the moves" ? "Spread the camera moves over the leg." : "The camera move has more time now.");
