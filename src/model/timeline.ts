import { easedProgress } from "./geo";
import type { Route } from "./Route";
import type { Leg, Project } from "./types";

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
}

/** Share of a leg's travel time used to move the camera on when the leg has no hold. */
const BLEND_SHARE = 0.2;

const smooth = (t: number) => {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
};

export const totalDuration = (legs: Leg[]) => legs.reduce((sum, leg) => sum + leg.duration + leg.hold, 0);

/** Teams travel at the same time; the video lasts as long as the slowest team. */
export const projectDuration = (project: Project) => Math.max(0, ...project.teams.map((team) => totalDuration(team.legs)));

export function momentAt(time: number, legs: Leg[], route: Route): Moment {
  let start = 0;
  for (let i = 0; i < legs.length; i += 1) {
    const leg = legs[i];
    const end = start + leg.duration + leg.hold;
    const isLast = i === legs.length - 1;
    if (time < end || isLast) {
      const local = Math.max(0, time - start);
      const rawT = Math.min(1, local / leg.duration);
      const legT = easedProgress(rawT, leg.easing);
      const from = route.legStarts[i] ?? 0;
      const to = route.legStarts[i + 1] ?? 1;
      let blend = 0;
      if (!isLast) {
        blend = leg.hold > 0
          ? smooth((local - leg.duration) / leg.hold)
          : smooth((rawT - (1 - BLEND_SHARE)) / BLEND_SHARE);
      }
      return { time, legIndex: i, legT, progress: from + (to - from) * legT, blend };
    }
    start = end;
  }
  return { time, legIndex: 0, legT: 0, progress: 0, blend: 0 };
}
