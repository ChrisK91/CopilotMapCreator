import { DAY, type Timeline } from "./clock";
import { ease } from "./easing";
import { endingSeconds } from "./ending";
import { followAt } from "./follow";
import { nameOf, PRESETS } from "./themes";
import type { Easing, Leg, LookChange, LookMoment, MapLook, MapTheme, NightLook, Project, VideoSettings } from "./types";

// Map looks that change during the video. The video has one look (`project.theme`) and up to four more
// (`project.looks`); a leg, a moment, the night or the ending can show one of them. What the map shows at a moment is a mix of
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

/** Most moments with a look, and the least seconds between two of them. */
export const MAX_LOOK_MOMENTS = 40;
export const LOOKS_APART = 0.3;
/** Night, while nobody says otherwise: 20:00 to 6:00 on the trip clock. */
export const defaultNight = (): NightLook => ({ on: false, look: null, from: 20 * 60, until: 6 * 60 });

export const lookById = (project: Pick<Project, "looks">, id: string | null) => project.looks.find((look) => look.id === id);

/** A look in words: its name, or what shows without one of its own at a moment. */
export const lookWords = (project: Pick<Project, "looks" | "theme">, id: string | null) => (id === null ? "The legs' looks" : lookById(project, id)?.name ?? nameOf(project.theme));

/** How the map goes over to the look of a leg or a moment: its own values, else the video's. */
export const lookChangeOf = (leg: Pick<Leg | LookMoment, "lookChange"> | undefined, video: Pick<VideoSettings, "lookChange">): LookChange => ({ ...video.lookChange, ...leg?.lookChange });

/** The second a moment's look has faded in (when the next one begins, at the latest): the picture that shows it. One at the very start is there at once. */
export function lookShown({ video }: Pick<Project, "video">, item: LookMoment): number {
  const next = video.lookMoments.reduce((until, { at }) => (at > item.at ? Math.min(until, at) : until), Infinity);
  return item.at <= 0 ? 0 : Math.min(next, item.at + lookChangeOf(item, video).seconds);
}

/** The legs (team and number) that show a look. */
export const legsWith = (project: Pick<Project, "teams">, id: string) =>
  project.teams.flatMap((team, t) => team.legs.flatMap((leg, i) => (leg.look === id ? [{ team: t, leg: i }] : [])));
/** Whether anything shows a look; `nights`: the night's counts. */
export const isUsed = (project: Pick<Project, "teams" | "video">, id: string, nights = project.video.night.on) => {
  const { endLook, lookMoments, night } = project.video;
  return endLook === id || (nights && night.look === id) || lookMoments.some((moment) => moment.look === id) || legsWith(project, id).length > 0;
};

/** Whether the map changes as leg `index` starts: it has a look of its own, or the leg before it had one. */
export const changesAt = (legs: Pick<Leg, "look">[], index: number) => (legs[index]?.look ?? null) !== (index ? legs[index - 1].look : null);

/** Route and markers alone (`groundOnly`): there is no map, so no look but the video's counts. */
export const noMap = ({ layers }: Pick<VideoSettings, "layers">) => layers === "plain" || layers === "key" || layers === "overlay";

/**
 * Every look the map style of the video holds: the video's first, then those it shows somewhere.
 * The shares of `looksAt` are in the same order.
 */
export function videoLooks(project: Project): { id: string; theme: MapTheme }[] {
  const main = { id: MAIN_LOOK, theme: project.theme };
  const nights = project.video.night.on && project.timing.mode === "clock";
  return noMap(project.video) ? [main] : [main, ...project.looks.filter((look) => isUsed(project, look.id, nights))];
}

/** From `at` (video seconds) the map goes over to `look`. */
export interface LookStep { at: number; look: string; seconds: number; curve: Easing }
type Times = Pick<Timeline, "arrivals" | "schedules" | "videoAt" | "duration">;

/** The look of a team's trip over time: the video's until its first leg starts, then each leg's. */
function teamSteps(project: Project, timeline: Times, t: number): LookStep[] {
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

/** A night or a day that would show for less than this many seconds isn't worth a change (or less than the change takes). */
const SHORT_NIGHT = 1;

/**
 * The nights of the trip in seconds of the whole video, as the clock in the video says them: one before the trip sets
 * off or after it is over lasts through the opening or the ending. A night the video hurries through would only flash:
 * it is left out, and so is such a day between two nights. None without the trip clock.
 */
export function nightTimes(project: Project, timeline: Times): { from: number; until: number }[] {
  const { night, lookChange } = project.video;
  const legs = timeline.schedules?.flat() ?? [];
  const length = (((night.until - night.from) % DAY) + DAY) % DAY;
  if (!night.on || !legs.length || !length) return [];
  const [start, end] = [Math.min(...legs.map((leg) => leg.depart)), Math.max(...legs.map((leg) => leg.arrive))];
  const least = Math.max(SHORT_NIGHT, lookChange.seconds);
  const nights: { from: number; until: number }[] = [];
  for (let dusk = Math.floor(start / DAY - 1) * DAY + night.from; dusk <= end; dusk += DAY) {
    const dawn = dusk + length;
    if (dawn <= start) continue;
    const from = dusk <= start ? 0 : timeline.videoAt(dusk) ?? 0;
    const until = dawn > end ? timeline.duration : timeline.videoAt(dawn) ?? 0;
    const last = nights.at(-1);
    if (last && from - last.until < least) last.until = until;
    else nights.push({ from, until });
  }
  return nights.filter(({ from, until }) => until - from >= least);
}

/** Puts looks over a plan: each of `turns` holds until the next one, and one without a look gives the plan under it back. */
function over(under: LookStep[], turns: (Omit<LookStep, "look"> & { look: string | null })[]): LookStep[] {
  if (!turns.length) return under;
  const beneath = (time: number) => under.filter((step) => step.at <= time).at(-1)?.look ?? MAIN_LOOK;
  return [...under.filter((step) => step.at < turns[0].at), ...turns.flatMap((turn, k): LookStep[] => {
    const until = turns[k + 1]?.at ?? Infinity;
    if (turn.look !== null) return [{ ...turn, look: turn.look }];
    return [{ ...turn, look: beneath(turn.at) }, ...under.filter((step) => step.at > turn.at && step.at < until)];
  })];
}

/**
 * When the map's look changes over the whole video, in order (the ending's own look comes on top: `looksAt`).
 * The map shows the look of the team the camera follows (`follow`: with visits to other teams' news); while it
 * follows everyone, the video's. The night's look lies over that, and the look of a moment over both. A look that
 * starts with the video is simply there.
 */
export function lookPlan(project: Project, timeline: Times, follow: Pick<VideoSettings, "follow" | "switches">): LookStep[] {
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
  const night = lookById(project, video.night.look);
  const nights = night ? nightTimes(project, timeline) : [];
  const dark = over(all, nights.flatMap(({ from, until }) => [{ at: from, look: night!.id, ...change }, ...(until < timeline.duration ? [{ at: until, look: null, ...change }] : [])]));
  const moments = [...video.lookMoments].sort((a, b) => a.at - b.at).map((moment) => {
    const { seconds, curve } = lookChangeOf(moment, video);
    return { at: moment.at, look: moment.look && (lookById(project, moment.look)?.id ?? MAIN_LOOK), seconds, curve };
  });
  let showing = MAIN_LOOK;
  return over(dark, moments).filter((step) => {
    if (step.look === showing) return false;
    showing = step.look;
    return true;
  }).map((step) => (step.at <= 0 ? { ...step, seconds: 0 } : step));
}

/** Shorter than this (seconds) a look that is covered, or one that shows, isn't worth a word. */
const WORTH_SAYING = 0.5;
/** What covers a leg's own look: all of it or a part, the night and the moments with a look. */
export interface HiddenLook { all: boolean; night: boolean; moments: LookMoment[] }

/**
 * Whether the look chosen for the legs `first` to `last` of a team (legs joined at bend points share one) shows less
 * than it would without the looks of moments and of the night. Null: nothing covers it, or it wouldn't show anyway.
 */
export function hiddenLook(project: Project, timeline: Times, t: number, first: number, last: number): HiddenLook | null {
  const { video } = project;
  const look = lookById(project, project.teams[t].legs[first]?.look ?? null)?.id;
  if (!look) return null;
  const legs = lookPlan({ ...project, video: { ...video, lookMoments: [], night: { ...video.night, on: false } } }, timeline, video);
  const plan = lookPlan(project, timeline, video);
  const left = (leg: number) => timeline.arrivals.filter((arrival) => arrival.team === t && arrival.leg === leg).map(({ at, hold }) => at + hold)[0];
  const from = first ? left(first - 1) ?? 0 : 0;
  const until = left(last) ?? timeline.duration;
  const edges = [from, ...[...legs, ...plan].map(({ at }) => at).filter((at) => at > from && at < until).sort((a, b) => a - b), until];
  let [shown, hidden, night] = [0, 0, 0];
  const covering = new Map<LookMoment, number>();
  edges.slice(1).forEach((end, i) => {
    const seconds = end - edges[i];
    if (lookIn(legs, edges[i]) !== look) return;
    if (lookIn(plan, edges[i]) === look) { shown += seconds; return; }
    hidden += seconds;
    const moment = video.lookMoments.reduce<LookMoment | null>((best, item) => (item.at <= edges[i] + 1e-9 && item.at >= (best?.at ?? -Infinity) ? item : best), null);
    if (moment && moment.look !== null) covering.set(moment, (covering.get(moment) ?? 0) + seconds);
    else night += seconds;
  });
  if (hidden < WORTH_SAYING) return null;
  return { all: shown < WORTH_SAYING, night: night > 0, moments: [...covering.keys()] };
}

/** The look a plan has reached at `time` (or is changing to). */
export const lookIn = (plan: LookStep[], time: number) => plan.filter((step) => step.at <= time + 1e-9).at(-1)?.look ?? MAIN_LOOK;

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

/** Takes a look away: its legs and moments show the video's look, the ending and the night go back to none of their own. */
export function removeLook(project: Project, id: string) {
  project.looks = project.looks.filter((look) => look.id !== id);
  for (const team of project.teams) for (const leg of team.legs) if (leg.look === id) leg.look = null;
  const { video } = project;
  for (const moment of video.lookMoments) if (moment.look === id) moment.look = MAIN_LOOK;
  if (video.night.look === id) Object.assign(video.night, { on: false, look: null });
  if (video.endLook === id) video.endLook = null;
}

/** Whether a look is still called after its style ("Pop", or "Pop 2" next to another one). */
export const isAutoName = (name: string, theme: MapTheme) => [nameOf(theme), PRESETS[theme.preset]?.label].some((auto) => name === auto || (auto !== undefined && name.startsWith(`${auto} `) && /^\d+$/.test(name.slice(auto.length + 1))));
/** A name no other look has: "Pop", then "Pop 2". */
export function freeName(project: Pick<Project, "looks">, name: string, own?: MapLook): string {
  const taken = new Set(project.looks.filter((look) => look !== own).map((look) => look.name));
  let free = name;
  for (let number = 2; taken.has(free); number += 1) free = `${name} ${number}`;
  return free;
}

/** Adds a look, or finds the same one that is there already. Null: there are as many as a video can have. */
export function addLook(project: Project, name: string, theme: MapTheme): MapLook | null {
  const same = project.looks.find((look) => JSON.stringify(look.theme) === JSON.stringify(theme));
  if (same) return same;
  if (project.looks.length >= MAX_LOOKS) return null;
  const taken = new Set(project.looks.map((look) => look.id));
  let number = 1;
  while (taken.has(`look${number}`)) number += 1;
  const look = { id: `look${number}`, name: freeName(project, name), theme };
  project.looks.push(look);
  return look;
}
