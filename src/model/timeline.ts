import { ease, softEase } from "./easing";
import type { Route } from "./Route";
import type { Easing, Leg, Project, VideoCamera } from "./types";
import { singleRuns, type Run } from "./runs";
import { waitedProgress } from "./waits";

/** Shortest time an event caption stays on screen (longer if the marker waits longer). */
const EVENT_SECONDS = 3;
/** Longest an event caption stays, even during a long wait (a banner that stays on clutters the picture). */
const EVENT_LONGEST = 6;
/** How long the banner of an event or of a wait's caption shows, for a stay of `hold` seconds. */
export const eventLength = (hold: number) => Math.max(EVENT_SECONDS, Math.min(EVENT_LONGEST, hold));
/** How long a stop's arrival photos show together: `each` seconds apiece, or the whole pause if that is longer. */
export const photosLength = (each: number, count: number, hold: number) => Math.max(each * count, hold);

/** Where the animation stands at a given time. */
export interface Moment {
  time: number;
  legIndex: number;
  /** Eased travel progress within the leg, 0..1. */
  legT: number;
  /** Progress along the whole route, 0..1. */
  progress: number;
  /** 0..1 while the camera moves on to the next leg's view. */
  blend: number;
  /** 0..1 through the pause (or wait) after the leg, for camera shots; undefined while travelling. */
  pause?: number;
  /** Video seconds since the leg started (for fading the marker into the leg's look). */
  elapsed?: number;
  /** The following camera's zoom under the speed limit, and the way it faces turning with the route (set by the scene, model/cameraPace.ts). */
  zoom?: number;
  heading?: number | null;
  /** The way it faced as the run's first camera move that turns set off: the move keeps the way round it began with. */
  turnBegan?: number | null;
  /** `heading` includes the turn to the next leg. */
  turnsOn?: boolean;
  /**
   * Route progress at evenly spaced times from `damping` seconds before to after this moment
   * (set by the scene when the camera is damped); the camera aims at their weighted average.
   */
  trail?: number[];
  /** 0..1: how much of the chosen steadiness `trail` spans; less near a stop where the camera holds. */
  steady?: number;
  /**
   * The run (legs joined at bend points) the leg belongs to, and where camera moves are measured
   * through it (`t`): the eased progress, or the share of its time when the run has waits.
   */
  /** `raw`: the share of the run's travel time; `seconds`: that travel time (camera moves with their own length are measured in it). */
  run?: { first: number; last: number; t: number; next: Run | null; raw?: number; seconds?: number };
  /** The moment just before the blend to the next leg began (set by the scene). */
  turnFrom?: Moment;
  /** The moment the next run starts (set with `turnFrom`): the camera the blend goes to. */
  nextStart?: Moment;
  /** The share of the move on, instead of `blend`, where it goes on into the next leg (`settle`). */
  moved?: number;
  /**
   * The camera still settles into this run's view ("Whole leg", a fixed place) after a fast leg: from the camera at the
   * end of the leg before, `share` of the way (0..1; view/scene.ts, `settling`).
   */
  settle?: { from: Moment; start: Moment; share: number };
}

/** Share of a leg's travel time used to move the camera on when the leg has no hold. */
const BLEND_SHARE = 0.2;

/** Seconds in which the camera moves on to the next leg at the end of a pause; it holds still before that. */
export const MOVE_ON = 2;

/** A leg shorter than this (seconds) moves on as early as one this long would, but never before its middle. */
const SHORT_LEG = 7.5;
/** Share of a pause in which the camera moves to a camera step's view, and in which it moves on from it. */
export const SHOT_MOVE = 0.3;
/** Shortest and longest move on that can be set by hand (seconds). */
export const MOVE_ON_SECONDS = { min: 0.5, max: 60 };

/** What the move on takes from the video. */
export type MoveOnCamera = Pick<VideoCamera, "blend" | "blendCurve"> & Partial<Pick<VideoCamera, "curve">>;

/**
 * How long the camera's move on to the next leg takes, in seconds: it always ends as the next leg starts. `last`: the
 * run's last leg; `travel` and `pause`: the run's seconds. Set by hand
 * (`leg.moveOn`) it is what was set, as far as there is time. Automatic: a pause holds the camera and gives its last
 * `MOVE_ON` seconds. In a shorter pause the move begins before the arrival, the earlier the shorter the pause, up to a
 * share of the leg without one. On a short leg that share would be a rush, so it gets the time of a longer one (not
 * with camera moves, which would lose theirs). After a camera step it only has what the step leaves of the pause.
 */
export function moveOnSeconds(last: Leg, travel: number, pause: number, camera?: MoveOnCamera): number {
  const step = Boolean(last.shot) && pause > 0;
  if (last.moveOn !== null) return Math.min(last.moveOn, step ? (1 - SHOT_MOVE) * pause : travel + pause);
  if (step) return SHOT_MOVE * pause;
  const share = last.blend ?? camera?.blend ?? BLEND_SHARE;
  const early = last.blend !== null || last.keys.length ? share * travel : Math.max(share * travel, Math.min(share * SHORT_LEG, travel / 2));
  return early * Math.max(0, 1 - pause / MOVE_ON) + Math.min(pause, MOVE_ON);
}

/** Whether the camera goes past a stop without holding there: its move on begins before the arrival. */
export const movesOnEarly = (last: Leg, travel: number, pause: number) => (last.moveOn === null ? pause < MOVE_ON : moveOnSeconds(last, travel, pause) > pause + 1e-9);

/** How the move on speeds up and slows down, `t` of the way (0..1) through its `seconds`: its own curve (with soft ends), the leg's or the video's. */
export function easeMoveOn(last: Leg, camera: MoveOnCamera | undefined, t: number, seconds: number, step = false): number {
  if (last.moveOnCurve) return softEase(last.moveOnCurve, t, seconds);
  return ease(last.curve ?? (step ? camera?.curve : camera?.blendCurve) ?? "ease", t);
}

/** The camera's move on to the next leg, 0..1 at `time` seconds after the run set off (see `moveOnSeconds`). */
export function moveOn(time: number, travel: number, pause: number, last: Leg, camera?: MoveOnCamera): number {
  const seconds = moveOnSeconds(last, travel, pause, camera);
  return easeMoveOn(last, camera, Math.max(0, Math.min(1, 1 - (travel + pause - time) / Math.max(1e-6, seconds))), seconds, Boolean(last.shot) && pause > 0);
}

export const totalDuration = (legs: Leg[]) => legs.reduce((sum, leg) => sum + leg.duration + leg.hold, 0);

/** Teams travel at the same time; the video lasts as long as the slowest team. */
export const projectDuration = (project: Project) => Math.max(0, ...project.teams.map((team) => totalDuration(team.legs)));

/**
 * Where a team is at `time` (seconds mode). Legs joined at bend points (`runs`) travel as one:
 * the motion curve spans the whole run, and the camera moves on only at its end. Within a run,
 * each leg still takes its own seconds.
 */
export function momentAt(time: number, legs: Leg[], route: Route, runs: Run[] = singleRuns(legs), camera?: MoveOnCamera): Moment {
  let start = 0;
  let i = 0;
  while (i < legs.length) {
    const run = runs[i] ?? { first: i, last: i };
    let travel = 0;
    for (let k = run.first; k <= run.last; k += 1) travel += legs[k].duration;
    const hold = legs[run.last].hold;
    const end = start + travel + hold;
    const isLast = run.last === legs.length - 1;
    if (time < end || isLast) {
      const local = Math.max(0, time - start);
      const raw = Math.min(1, local / travel);
      const lead = legs[run.first];
      // Waits along the run stop the marker on the way; the run still takes `travel` seconds.
      const eased = waitedProgress(raw, lead.easing, lead.waits, travel);
      // The eased time within the run, then the leg it falls in.
      let within = eased * travel;
      let k = run.first;
      while (k < run.last && within >= legs[k].duration) {
        within -= legs[k].duration;
        k += 1;
      }
      const legT = Math.min(1, within / legs[k].duration);
      const from = route.legStarts[k] ?? 0;
      const to = route.legStarts[k + 1] ?? 1;
      let blend = 0;
      if (!isLast) blend = moveOn(local, travel, hold, legs[run.last], camera);
      const pause = hold > 0 && local >= travel ? Math.min(1, (local - travel) / hold) : undefined;
      const next = runs[run.last + 1] ?? (isLast ? null : { first: run.last + 1, last: run.last + 1 });
      return { time, legIndex: k, legT, progress: from + (to - from) * legT, blend, pause, elapsed: local, run: { first: run.first, last: run.last, t: lead.waits.length ? raw : eased, next, raw, seconds: travel } };
    }
    start = end;
    i = run.last + 1;
  }
  return { time, legIndex: 0, legT: 0, progress: 0, blend: 0 };
}
