import type { Timeline } from "./clock";
import { cameraTeam, moveSpot, moveTimes, waitSpot } from "./cameraKeys";
import { stopSpot, timedStops } from "./cameraStops";
import { legRuns } from "./runs";
import { followAt } from "./follow";
import type { Project } from "./types";
import { runSeconds, waitTimes } from "./waits";

/** The other team the camera is with at a moment, "all", or null when it is with team `t` (or there is only one). */
export function cameraElsewhere(project: Project, t: number, time: number) {
  if (project.teams.length < 2) return null;
  const follow = followAt(project.video, time).to;
  return project.teams.find((team) => team.id === follow) === project.teams[t] ? null : project.teams.find((team) => team.id === follow) ?? "all";
}
/** Why a camera move or detour that starts at `time` isn't seen: the camera is with another team, or with everyone. */
export function whyUnseen(project: Project, t: number, time: number, kind: "move" | "marker" | "stop" | "place") {
  const other = cameraElsewhere(project, t, time);
  if (!other || (other === "all" && kind === "place")) return "";
  if (other !== "all") return `Doesn't play: the camera follows ${other.name} at ${Math.floor(time / 60)}:${String(Math.floor(time % 60)).padStart(2, "0")}`;
  return `Skipped: ${{ move: "a camera move", stop: "circling the stop", marker: "zooming on the marker" }[kind as "move"]} needs the camera on one team`;
}

/** Seconds of the whole video, or null when the item doesn't play. */
export interface ItemMoments { moves: (number | null)[]; detours: (number | null)[]; waits: (number | null)[] }

/**
 * Where the video shows each camera move, detour and wait of a leg (of its run).
 * Every time is checked with what adding at a moment asks (`moveSpot`, `stopSpot`, `waitSpot`), so an item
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
      // One on arrival: just before it, where the marker still travels.
      const time = Math.min(arrival.at - 1e-3, arrival.at - seconds + share * seconds);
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
