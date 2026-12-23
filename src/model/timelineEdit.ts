import type { Timeline } from "./clock";
import { LEG_SECONDS, MAX_PAUSE, stopById } from "./project";
import { legRuns } from "./runs";
import type { Project } from "./types";

// What can be timed on the timeline, as plain functions: where an item sits in the video's time, which values it
// may have, and what a new value writes to the project. Handles, keys and buttons all go through these.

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
  if (item.kind === "ending") return project.video.outro;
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
  else if (item.kind === "pause") project.teams[item.team].legs[runOf(project, item.team, item.leg).last].hold = value;
  else {
    const legs = runLegs(project, item.team, item.leg);
    shareOut(value, legs.map((leg) => leg.duration)).forEach((duration, i) => Object.assign(legs[i], { duration, autoDuration: false }));
  }
  return true;
}

/** Back to automatic seconds, for the whole run (`applyPace` works them out). */
export function autoLength(project: Project, team: number, leg: number) {
  for (const part of runLegs(project, team, leg)) part.autoDuration = true;
}

/** The next value one step longer (+1) or shorter (−1): on the grid of half seconds, or a tenth with `fine`. */
export function stepLength(value: number, direction: 1 | -1, fine: boolean): number {
  const step = fine ? FINE_STEP : LENGTH_STEP;
  const steps = value / step;
  return tenths((direction > 0 ? Math.floor(steps + 1e-6) + 1 : Math.ceil(steps - 1e-6) - 1) * step);
}

/** Where the item's handle is, in video seconds: its end, but the start of the ending (it grows to the left). */
export function edgeTime(project: Project, timeline: Timeline, item: LengthItem): number {
  if (item.kind === "opening") return project.video.intro;
  if (item.kind === "ending") return timeline.duration - project.video.outro;
  const span = legSpans(project, timeline, item.team)[runOf(project, item.team, item.leg).last];
  return item.kind === "leg" ? span.arrive : span.until;
}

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
  project.teams.forEach((team, t) => {
    if (t === item.team) return;
    legSpans(project, timeline, t).forEach((span, i) => {
      const stop = stopById(project, team.stopIds[i + 1]);
      if (!stop?.showMarker) return;
      const where = stop.name.split(",")[0].trim();
      add(span.arrive, `${team.name} reaches ${where}`);
      if (span.until > span.arrive) add(span.until, `${team.name} leaves ${where}`);
    });
  });
  return snaps;
}

/**
 * The value of a length whose edge was dragged by `moved` seconds: half seconds (or as it was), or something to stick
 * to within `reach` seconds; with `fine` tenths, sticking to nothing.
 */
export function dragLength(range: { min: number; max: number }, start: number, moved: number, options: { fine: boolean; snaps: Snap[]; reach: number }): { value: number; what: string } {
  const raw = Math.max(range.min, Math.min(range.max, start + moved));
  if (options.fine) return { value: tenths(raw), what: "" };
  const near = (values: Snap[]) => values.filter(({ value }) => value >= range.min && value <= range.max)
    .sort((a, b) => Math.abs(a.value - raw) - Math.abs(b.value - raw))[0];
  const snap = near(options.snaps);
  if (snap && Math.abs(snap.value - raw) <= options.reach) return { ...snap };
  return { ...near([{ value: Math.round(raw / LENGTH_STEP) * LENGTH_STEP, what: "" }, { value: start, what: "" }, { value: range.min, what: "" }, { value: range.max, what: "" }]) };
}

/** A copy to try a timing change on: what the changes write to is copied, the rest (pictures' data, stops) is shared. */
export function timingCopy(project: Project): Project {
  return {
    ...project,
    timing: { ...project.timing },
    teams: project.teams.map((team) => ({ ...team, legs: team.legs.map((leg) => ({ ...leg })) })),
    pictures: project.pictures.map((picture) => ({ ...picture })),
    video: { ...project.video, switches: project.video.switches.map((item) => ({ ...item })) },
  };
}
