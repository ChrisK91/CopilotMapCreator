import { easedProgress } from "./geo";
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

/**
 * The camera's move on to the next leg, 0..1 at `time` seconds after the leg set off; `travel` and `pause` are the
 * leg's seconds, `share` how much of a leg without a pause it takes. A pause holds the camera and gives its last
 * `MOVE_ON` seconds to the move. In a shorter pause the move begins before the arrival, the earlier the shorter the
 * pause, up to `share` of the leg without one: it is never rushed into a moment's stop. (`shot`: a camera step has
 * the pause for itself, so nothing begins before it.)
 */
export function moveOn(time: number, travel: number, pause: number, share: number, curve: Easing, shot = false): number {
  const early = shot && pause > 0 ? 0 : share * travel * Math.max(0, 1 - pause / MOVE_ON);
  const start = travel - early + Math.max(0, pause - MOVE_ON);
  return easedProgress(Math.max(0, Math.min(1, (time - start) / Math.max(1e-6, travel + pause - start))), curve);
}

export const totalDuration = (legs: Leg[]) => legs.reduce((sum, leg) => sum + leg.duration + leg.hold, 0);

/** Teams travel at the same time; the video lasts as long as the slowest team. */
export const projectDuration = (project: Project) => Math.max(0, ...project.teams.map((team) => totalDuration(team.legs)));

/**
 * Where a team is at `time` (seconds mode). Legs joined at bend points (`runs`) travel as one:
 * the motion curve spans the whole run, and the camera moves on only at its end. Within a run,
 * each leg still takes its own seconds.
 */
export function momentAt(time: number, legs: Leg[], route: Route, runs: Run[] = singleRuns(legs), camera?: Pick<VideoCamera, "blend" | "blendCurve">): Moment {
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
      if (!isLast) {
        const last = legs[run.last];
        blend = moveOn(local, travel, hold, last.blend ?? camera?.blend ?? BLEND_SHARE, last.curve ?? camera?.blendCurve ?? "ease", Boolean(last.shot));
      }
      const pause = hold > 0 && local >= travel ? Math.min(1, (local - travel) / hold) : undefined;
      const next = runs[run.last + 1] ?? (isLast ? null : { first: run.last + 1, last: run.last + 1 });
      return { time, legIndex: k, legT, progress: from + (to - from) * legT, blend, pause, elapsed: local, run: { first: run.first, last: run.last, t: lead.waits.length ? raw : eased, next, raw, seconds: travel } };
    }
    start = end;
    i = run.last + 1;
  }
  return { time, legIndex: 0, legT: 0, progress: 0, blend: 0 };
}
