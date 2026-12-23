import type { Timeline } from "./clock";
import { ease } from "./easing";
import { endingSeconds } from "./ending";
import { followAt } from "./follow";
import type { Easing, Leg, LookChange, MapLook, MapTheme, Project, VideoSettings } from "./types";

// Map looks that change during the video. The video has one look (`project.theme`) and up to four more
// (`project.looks`); a leg or the ending can show one of them. What the map shows at a moment is a mix of
// looks (`looksAt`), worked out from the whole video's time alone, so preview, scrubbing, parts and export
// agree. The map style holds every look at once and mixes them by these shares (`view/mapStyle.ts`).

/** Most looks besides the video's. */
export const MAX_LOOKS = 4;
/** The video's own look, where null already means something else ("as before"). */
export const MAIN_LOOK = "main";
/** The longest change, and how far it can lie from the start of its leg (seconds). */
export const MAX_LOOK_SECONDS = 10;
export const MAX_LOOK_OFFSET = 10;
export const defaultLookChange = (): LookChange => ({ seconds: 1.5, curve: "ease", offset: 0 });

export const lookById = (project: Pick<Project, "looks">, id: string | null) => project.looks.find((look) => look.id === id);

/** How the map goes over to a leg's look: its own values, else the video's. */
export const lookChangeOf = (leg: Pick<Leg, "lookChange"> | undefined, video: Pick<VideoSettings, "lookChange">): LookChange => ({ ...video.lookChange, ...leg?.lookChange });

/** The legs (team and number) that show a look. */
export const legsWith = (project: Pick<Project, "teams">, id: string) =>
  project.teams.flatMap((team, t) => team.legs.flatMap((leg, i) => (leg.look === id ? [{ team: t, leg: i }] : [])));
export const isUsed = (project: Pick<Project, "teams" | "video">, id: string) => project.video.endLook === id || legsWith(project, id).length > 0;

/** Whether the map changes as leg `index` starts: it has a look of its own, or the leg before it had one. */
export const changesAt = (legs: Pick<Leg, "look">[], index: number) => (legs[index]?.look ?? null) !== (index ? legs[index - 1].look : null);

/** Route and markers alone (`groundOnly`): there is no map, so no look but the video's counts. */
const noMap = ({ layers }: Pick<VideoSettings, "layers">) => layers === "plain" || layers === "key" || layers === "overlay";

/**
 * Every look the map style of the video holds: the video's first, then those a leg or the ending shows.
 * The shares of `looksAt` are in the same order.
 */
export function videoLooks(project: Project): { id: string; theme: MapTheme }[] {
  const main = { id: MAIN_LOOK, theme: project.theme };
  return noMap(project.video) ? [main] : [main, ...project.looks.filter((look) => isUsed(project, look.id))];
}

/** From `at` (video seconds) the map goes over to `look`. */
export interface LookStep { at: number; look: string; seconds: number; curve: Easing }

/** The look of a team's trip over time: the video's until its first leg starts, then each leg's. */
function teamSteps(project: Project, timeline: Pick<Timeline, "arrivals" | "schedules" | "videoAt">, t: number): LookStep[] {
  const { legs } = project.teams[t];
  const steps: LookStep[] = [];
  const first = timeline.schedules?.[t]?.[0];
  let start = first ? timeline.videoAt(first.depart) ?? 0 : project.video.intro;
  const arrivals = timeline.arrivals.filter((arrival) => arrival.team === t);
  let showing = MAIN_LOOK;
  legs.forEach((leg, i) => {
    const look = lookById(project, leg.look)?.id ?? MAIN_LOOK;
    if (look !== showing) {
      const { offset, ...change } = lookChangeOf(leg, project.video);
      // Never before the change of a leg before it.
      steps.push({ at: Math.max(steps.at(-1)?.at ?? -Infinity, start + offset), look, ...change });
      showing = look;
    }
    start = arrivals[i] ? arrivals[i].at + arrivals[i].hold : start;
  });
  return steps;
}

/**
 * When the map's look changes over the whole video, in order (the ending's own look comes on top: `looksAt`).
 * The map shows the look of the team the camera follows (`follow`: with visits to other teams' news); while it
 * follows everyone, the video's. A look that starts with the video is simply there.
 */
export function lookPlan(project: Project, timeline: Pick<Timeline, "arrivals" | "schedules" | "videoAt">, follow: Pick<VideoSettings, "follow" | "switches">): LookStep[] {
  if (videoLooks(project).length < 2) return [];
  const { teams, video } = project;
  const steps = teams.map((_, t) => teamSteps(project, timeline, t));
  const teamOf = (id: string) => (teams.length === 1 ? 0 : teams.findIndex((team) => team.id === id));
  const { offset: _, ...change } = video.lookChange;
  const all: LookStep[] = [];
  const turns = teams.length > 1 ? [-Infinity, ...follow.switches.map((item) => item.at).sort((a, b) => a - b)] : [-Infinity];
  turns.forEach((from, k) => {
    const until = turns[k + 1] ?? Infinity;
    const own = steps[teamOf(followAt(follow, from).to)] ?? [];
    // Who is followed now brings the look they have by then.
    const now = own.filter((step) => step.at <= from).at(-1)?.look ?? MAIN_LOOK;
    if (k) all.push({ at: from, look: now, ...change });
    all.push(...own.filter((step) => step.at > from && step.at < until));
  });
  let showing = MAIN_LOOK;
  return all.filter((step) => {
    if (step.look === showing) return false;
    showing = step.look;
    return true;
  }).map((step) => (step.at <= 0 ? { ...step, seconds: 0 } : step));
}

/** The looks of a moment, each a share of the picture, in the order of `videoLooks`. */
export interface LookMix {
  shares: number[];
  /**
   * The same for names with their outline: they change over in the middle of the change, in a fifth of its time.
   * From white on dark to dark on light, a slow mix would leave both the same grey.
   */
  names: number[];
  /** Looks that show now or in a moment: their pictures and heights can load already. */
  soon: boolean[];
}

/** Seconds before a look shows from which on its own tiles load, so that a preview has them in time. */
const LOAD_AHEAD = 2;
/** Half the share of a change in which the names go over. */
const NAMES_TURN = 0.1;
const namesShare = (share: number) => ease("ease", (share - 0.5 + NAMES_TURN) / (2 * NAMES_TURN));

/** Shares rounded for the map (it redraws for every new value); together they stay exactly 1. */
function rounded(shares: number[]): number[] {
  const near = shares.map((share) => Math.round(share * 1000) / 1000);
  const largest = near.indexOf(Math.max(...near));
  const rest = near.reduce((sum, share, i) => (i === largest ? sum : sum + share), 0);
  return near.map((share, i) => (i === largest ? Math.round((1 - rest) * 1000) / 1000 : share));
}

/**
 * The mix at `time` (whole video). `sinceEnd`: seconds since the ending began, of the video or of the part that is
 * made (below 0: before it); its look comes over everything else. `held`: seconds for which `time` has stood still
 * (while a part ends): what had begun by then goes on. Every change starts from what shows when it begins, so one
 * that comes during another never jumps. Null: the video has one look.
 */
export function looksAt(project: Project, plan: LookStep[], time: number, sinceEnd = -Infinity, held = 0): LookMix | null {
  const looks = videoLooks(project);
  if (looks.length < 2) return null;
  const index = (id: string) => Math.max(0, looks.findIndex((look) => look.id === id));
  const { endLook, lookChange } = project.video;
  const steps: LookStep[] = endLook && endingSeconds(project) > 0 ? [...plan, { ...lookChange, at: time + held - sinceEnd, look: endLook }] : plan;
  const begun = steps.filter((step, i) => step.at <= (i < plan.length ? time : time + held));
  const mixed = (turn: (share: number) => number) => {
    let shares: number[] = looks.map((_, i) => (i ? 0 : 1));
    for (const step of begun) {
      const done = step.seconds > 0 ? turn(ease(step.curve, Math.min(1, (time + held - step.at) / step.seconds))) : 1;
      const to = index(step.look);
      shares = shares.map((share, i) => share * (1 - done) + (i === to ? done : 0));
    }
    return rounded(shares);
  };
  const shares = mixed((share) => share);
  const next = new Set(steps.filter((step) => step.at > time && step.at <= time + LOAD_AHEAD).map((step) => index(step.look)));
  return { shares, names: mixed(namesShare), soon: shares.map((share, i) => share > 0 || next.has(i)) };
}

/** The looks that show somewhere in the video, for its credits. */
export function shownLooks(project: Project, plan: LookStep[]): MapTheme[] {
  const ids = new Set(plan.map((step) => step.look));
  // The first look is only never seen when another one is there from the start.
  if (!plan.length || plan[0].at > 0) ids.add(MAIN_LOOK);
  if (project.video.endLook && endingSeconds(project) > 0) ids.add(project.video.endLook);
  return videoLooks(project).filter((look) => ids.has(look.id)).map((look) => look.theme);
}

/** Takes a look away: its legs, and the ending, go back to the video's setting. */
export function removeLook(project: Project, id: string) {
  project.looks = project.looks.filter((look) => look.id !== id);
  for (const team of project.teams) for (const leg of team.legs) if (leg.look === id) leg.look = null;
  if (project.video.endLook === id) project.video.endLook = null;
}

/** Adds a look, or finds the same one that is there already. Null: there are as many as a video can have. */
export function addLook(project: Project, name: string, theme: MapTheme): MapLook | null {
  const same = project.looks.find((look) => JSON.stringify(look.theme) === JSON.stringify(theme));
  if (same) return same;
  if (project.looks.length >= MAX_LOOKS) return null;
  const taken = new Set(project.looks.map((look) => look.id));
  let number = 1;
  while (taken.has(`look${number}`)) number += 1;
  const look = { id: `look${number}`, name, theme };
  project.looks.push(look);
  return look;
}
