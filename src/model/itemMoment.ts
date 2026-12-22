import type { Timeline } from "./clock";
import { cameraTeam, moveSpot, moveTimes, waitSpot } from "./cameraKeys";
import { stopSpot, timedStops } from "./cameraStops";
import { legRuns } from "./runs";
import type { Project } from "./types";
import { runSeconds, waitTimes } from "./waits";

/** Seconds of the whole video, or null when the preview's Moment bar can't show that item. */
export interface ItemMoments { moves: (number | null)[]; detours: (number | null)[]; waits: (number | null)[] }

/**
 * Where in the video the preview's Moment bar edits each camera move, detour and wait of a leg (of its run).
 * Every time is checked with what the bar itself asks (`moveSpot`, `stopSpot`, `waitSpot`), so an item
 * that doesn't play (another team is followed, the leg shows its whole length) has none.
 */
export function itemMoments(project: Project, timeline: Timeline, t: number, index: number): ItemMoments {
  const team = project.teams[t];
  const run = team ? legRuns(project, team)[index] : null;
  const lead = run ? team.legs[run.first] : null;
  if (!run || !lead) return { moves: [], detours: [], waits: [] };
  const inView = (time: number) => cameraTeam(project, t, time) === t;
  const arrival = timeline.arrivals.find((candidate) => candidate.team === t && candidate.leg === run.last);
  const seconds = runSeconds(project, team, timeline.schedules?.[t] ?? null, run.first);
  const shares = moveTimes(project, team).find((other) => other.first === run.first)?.moves ?? [];
  const waits = waitTimes(project, timeline, t, run.first);
  const stops = timedStops(project, timeline).filter((stop) => stop.team === t && stop.leg === run.first);
  return {
    moves: lead.keys.map((key, k) => {
      const share = shares.find((move) => move.index === k)?.time;
      if (share === undefined || !arrival) return null;
      const time = arrival.at - seconds + share * seconds;
      const spot = moveSpot(project, timeline, time, null, t);
      return inView(time) && spot.ok && spot.key === key ? time : null;
    }),
    detours: lead.cameraStops.map((_, k) => {
      const stop = stops.find((other) => other.index === k);
      if (!stop) return null;
      // Where it holds, so the view it shows is on screen.
      const time = stop.start + stop.flyIn + 0.02;
      const spot = stopSpot(project, timeline, time, null, t);
      return spot.ok && spot.inStop?.id === stop.id ? time : null;
    }),
    waits: lead.waits.map((_, k) => {
      if (!waits[k]) return null;
      const time = waits[k].start + 0.02;
      const spot = waitSpot(project, timeline, time, null, t);
      return inView(time) && spot.ok && spot.inWait === k ? time : null;
    }),
  };
}
