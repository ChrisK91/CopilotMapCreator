import { endingSeconds } from "./ending";
import { buildTimeline, type Timeline } from "./clock";
import { teamStops } from "./project";
import type { Route } from "./Route";
import type { LatLng, Project, Team } from "./types";

// Export in parts: the trip is cut at chosen stops into short clips (e.g. for a WhatsApp
// Status). A part is a window of the whole video's timeline; it gets its own opening and
// ending, framed on just its stretch of the route.

export interface Part {
  /** 0-based position and how many parts there are. */
  index: number;
  count: number;
  /** Window of the whole video's timeline (seconds, without the whole video's opening and ending). */
  start: number;
  end: number;
  /** Where the part starts and ends, for its label: "Berlin → Prague". */
  from: string;
  to: string;
  /** The section the part is: "start" or the stop id of the cut it begins at, and its name ("" when it has none). */
  key: string;
  name: string;
  /** Points of every team's route travelled within the part, for the opening and ending view. */
  focus: LatLng[];
  /** The same, each team's on its own. */
  ways: LatLng[][];
  /**
   * The cut team and its last leg in this part (null for the last part). The camera doesn't
   * move on towards the next leg, which belongs to the next part.
   */
  team: number;
  lastLeg: number | null;
  /** Seconds of the part's own opening and ending overview (0 when switched off). */
  intro: number;
  outro: number;
}

/** The team whose stops the cuts and sections refer to: the one chosen for them, otherwise the first. */
export function partTeam(project: Project): Team {
  return project.teams.find((team) => team.id === project.video.sectionTeam) ?? project.teams[0];
}

/** "Berlin → Prague": where a part goes. */
export const partRoute = (part: Pick<Part, "from" | "to">) => `${part.from} → ${part.to}`;

/**
 * The same part after a change, or null when it is gone: the one that begins at the same stop. An undo gives stops
 * new ids, so with as many parts as before the one in its place counts too, when it leaves from the same stop's name.
 */
export function samePart(part: Part, parts: Part[]): Part | null {
  const byStop = parts.find((candidate) => candidate.key === part.key);
  if (byStop) return byStop;
  const inPlace = parts[part.index];
  return inPlace && inPlace.count === part.count && inPlace.from === part.from ? inPlace : null;
}

/** What a part is called: its section's name, else where it goes. */
export const partTitle = (part: Pick<Part, "from" | "to" | "name">) => part.name || partRoute(part);

/**
 * Stops where a cut can go: every stop of the part team except the first and the last. Bend points
 * are left out: the legs on both sides of one play as one leg, and a cut there would split it.
 */
export function cutCandidates(project: Project) {
  const stops = teamStops(project, partTeam(project));
  return stops.slice(1, -1).map((stop, i) => ({ stop, legIndex: i + 1 })).filter(({ stop }) => stop.showMarker);
}

/**
 * When the part team leaves each cut stop (video seconds): where a section or part begins. The first
 * section ("start") begins at the end of the opening.
 */
export function cutDepartures(project: Project, timeline: Timeline): Map<string, number> {
  const hasTrip = project.teams.some((team) => team.legs.length);
  const tripStart = hasTrip ? project.video.intro : 0;
  const tripEnd = timeline.duration - (hasTrip ? endingSeconds(project) : 0);
  const teamIndex = project.teams.indexOf(partTeam(project));
  const times = new Map<string, number>([["start", 0]]);
  for (const { stop, legIndex } of cutCandidates(project)) {
    if (project.video.cuts.includes(stop.id)) times.set(stop.id, departure(timeline, teamIndex, legIndex, tripStart, tripEnd));
  }
  return times;
}

/** Video second at which a team leaves the start of leg `legIndex` (after any pause or wait). */
function departure(timeline: Timeline, teamIndex: number, legIndex: number, from: number, to: number): number {
  const leftAt = (time: number) => {
    const { moment } = timeline.team(teamIndex, time);
    return moment.legIndex > legIndex || (moment.legIndex === legIndex && moment.legT > 0);
  };
  // Binary search: before the departure the team is still at or before the stop.
  let low = from;
  let high = to;
  if (!leftAt(high)) return high;
  for (let step = 0; step < 40; step += 1) {
    const middle = (low + high) / 2;
    if (leftAt(middle)) high = middle;
    else low = middle;
  }
  return high;
}

/**
 * The parts of the video for the current cuts, in order. Without cuts there is one part:
 * the whole trip. Cuts on stops the part team doesn't visit are ignored.
 */
export function videoParts(project: Project, routes: Route[], paths: LatLng[][][]): Part[] {
  const timeline = buildTimeline(project, routes, paths);
  const intro = project.teams.some((team) => team.legs.length) ? project.video.intro : 0;
  const outro = project.teams.some((team) => team.legs.length) ? endingSeconds(project) : 0;
  const tripStart = intro;
  const tripEnd = timeline.duration - outro;
  const team = partTeam(project);
  const teamIndex = project.teams.indexOf(team);
  const stops = teamStops(project, team);

  const cutLegs = cutCandidates(project)
    .filter(({ stop }) => project.video.cuts.includes(stop.id))
    .map(({ legIndex }) => legIndex);
  const bounds = [tripStart, ...cutLegs.map((legIndex) => departure(timeline, teamIndex, legIndex, tripStart, tripEnd)), tripEnd];
  const names = [stops[0]?.name ?? "", ...cutLegs.map((legIndex) => stops[legIndex].name), stops.at(-1)?.name ?? ""];
  const keys = ["start", ...cutLegs.map((legIndex) => stops[legIndex].id)];

  const parts: Part[] = [];
  for (let i = 0; i < bounds.length - 1; i += 1) {
    const start = bounds[i];
    const end = bounds[i + 1];
    if (end - start < 0.5) continue;
    const ways = travelled(project, routes, timeline, start, end);
    parts.push({
      index: parts.length, count: 0, start, end, from: names[i], to: names[i + 1],
      key: keys[i], name: project.video.sections[keys[i]]?.name ?? "",
      focus: ways.flat(), ways,
      team: teamIndex, lastLeg: i < cutLegs.length ? cutLegs[i] - 1 : null,
      intro: project.video.partIntro ? project.video.intro : 0,
      outro: project.video.partOutro ? endingSeconds(project, ways) : 0,
    });
  }
  parts.forEach((part) => { part.count = parts.length; });
  return parts;
}

/** Where every team travels within a window: the stretch of each route between its positions. */
function travelled(project: Project, routes: Route[], timeline: Timeline, start: number, end: number): LatLng[][] {
  return project.teams.map((_, t) => {
    const route = routes[t];
    if (!route || route.isEmpty) return [];
    const from = timeline.team(t, start).moment.progress;
    const to = timeline.team(t, end).moment.progress;
    return to > from ? route.between(from, to) : [route.pointAt(from)];
  });
}

/** Length of a part as its own video: its opening, the window, its ending. */
export function partDuration(_project: Project, part: Part) {
  return part.intro + (part.end - part.start) + part.outro;
}

/**
 * Splits the trip into parts of at most `maxSeconds` each (as far as stops allow),
 * cutting at the last stop that still fits.
 */
export function autoCuts(project: Project, routes: Route[], paths: LatLng[][][], maxSeconds: number): string[] {
  const timeline = buildTimeline(project, routes, paths);
  const team = partTeam(project);
  const teamIndex = project.teams.indexOf(team);
  const { intro } = project.video;
  // A part's own automatic ending is never longer than the whole trip's.
  const outro = endingSeconds(project);
  const tripStart = project.teams.some((other) => other.legs.length) ? intro : 0;
  const tripEnd = timeline.duration - (tripStart ? outro : 0);
  // The part's own opening and ending count towards its length (when they are on).
  const room = Math.max(3, maxSeconds - (project.video.partIntro ? intro : 0) - (project.video.partOutro ? outro : 0));
  const candidates = cutCandidates(project).map(({ stop, legIndex }) => ({ id: stop.id, at: departure(timeline, teamIndex, legIndex, tripStart, tripEnd) }));
  const cuts: string[] = [];
  let partStart = tripStart;
  let previous: { id: string; at: number } | null = null;
  const cutAt = (candidate: { id: string; at: number }) => {
    cuts.push(candidate.id);
    partStart = candidate.at;
    previous = null;
  };
  for (const candidate of candidates) {
    if (candidate.at - partStart > room) {
      // Too far for this part: cut at the stop before, the last one that still fitted.
      if (previous) cutAt(previous);
      // A single leg longer than a part can't be split; it gets a part of its own.
      if (candidate.at - partStart > room) {
        cutAt(candidate);
        continue;
      }
    }
    previous = candidate;
  }
  if (tripEnd - partStart > room && previous) cutAt(previous);
  return cuts;
}
