import type { Timeline } from "./clock";
import type { Award, Project } from "./types";

/** At most this many awards on one leg. */
export const MAX_AWARDS = 12;
/** How long a change of score shows ("+3" next to the team, and its banner). */
export const AWARD_SECONDS = 3;

/** An award placed in video time. */
export interface TimedAward extends Award { time: number; team: number; leg: number }

/**
 * When an award on a leg happens: `at` is a share of the leg's travel (1 = on arrival), so it
 * stays in place when the pace or the trip clock changes. Found by searching the timeline.
 */
export function awardTime(timeline: Timeline, team: number, leg: number, at: number, arrival: number) {
  if (at >= 1) return arrival;
  let low = 0;
  let high = arrival;
  for (let i = 0; i < 40; i += 1) {
    const middle = (low + high) / 2;
    const moment = timeline.team(team, middle).moment;
    if (moment.legIndex < leg || (moment.legIndex === leg && moment.legT < at)) low = middle;
    else high = middle;
  }
  return high;
}

let memo: { key: string; list: TimedAward[] } | null = null;

/** Every award of every team in video time, in time order (empty while points are off). */
export function timedAwards(project: Project, timeline: Timeline): TimedAward[] {
  if (!project.video.points) return [];
  const awards = project.teams.map((team) => team.legs.map((leg) => leg.points));
  if (!awards.some((legs) => legs.some((list) => list.length))) return [];
  // The search runs once per change of awards or timing, not every frame.
  // Waits, the motion curve and seconds move an award within its leg even when arrivals stay.
  const motion = project.teams.map((team) => team.legs.map((leg) => [leg.waits, leg.easing, leg.duration, leg.depart]));
  const key = JSON.stringify([awards, motion, timeline.arrivals.map((arrival) => [arrival.team, arrival.leg, arrival.at.toFixed(4)])]);
  if (memo?.key === key) return memo.list;
  const list: TimedAward[] = [];
  for (const arrival of timeline.arrivals) {
    for (const award of project.teams[arrival.team]?.legs[arrival.leg]?.points ?? []) {
      list.push({ ...award, team: arrival.team, leg: arrival.leg, time: awardTime(timeline, arrival.team, arrival.leg, award.at, arrival.at) });
    }
  }
  list.sort((a, b) => a.time - b.time);
  memo = { key, list };
  return list;
}

/** Each team's score at a moment. */
export function scoresAt(project: Project, awards: TimedAward[], time: number) {
  const scores = project.teams.map(() => 0);
  for (const award of awards) if (award.time <= time) scores[award.team] += award.value;
  return scores;
}

/** "+3", "−1" (a real minus sign). */
export const signed = (value: number) => `${value > 0 ? "+" : value < 0 ? "−" : "±"}${Math.abs(value)}`;
