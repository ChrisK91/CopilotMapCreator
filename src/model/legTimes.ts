import { askedTime, DAY, dayOf, formatClock, formatWait, MAX_DAYS, type LegTimes, type Timeline } from "./clock";
import { stopById } from "./project";
import { legRuns } from "./runs";
import type { Project } from "./types";

// Times of day of a leg on the trip clock, as they are typed: which day a typed time means, what a new time does to
// the rest of the trip, and moving the later times along. The schedule itself is worked out in model/clock.ts.
//
// `leg.depart` and `leg.arrive` are minutes after midnight of the first day. Under 24 h they say no day (the schedule
// finds it), from 24 h on they do: everything written here from the second day on says its day.

export type TimeEnd = "depart" | "arrive";
const LAST = MAX_DAYS * DAY - 1;

/** A leg as the viewer sees it: legs joined at bend points leave with the first and arrive with the last. */
const runOf = (project: Project, t: number, leg: number) => legRuns(project, project.teams[t])[leg];
const legAt = (run: { first: number; last: number }, end: TimeEnd) => (end === "depart" ? run.first : run.last);

/** The earliest a leg can leave or arrive: once the team is there, and a minute after leaving. The first leg leaves whenever it likes. */
function earliest(times: LegTimes[], run: { first: number; last: number }, end: TimeEnd): number {
  return end === "arrive" ? times[run.first].depart + 1 : times[run.first - 1]?.arrive ?? 0;
}

/** One end of a leg as its field shows it. */
export interface EndTime {
  /** As typed, on its day (else the estimate). */
  minutes: number;
  estimated: boolean;
  /** Too early as typed: when it really is. */
  moved: number | null;
  /** The first day this time of day is possible on (0: the trip's first). */
  firstDay: number;
}

export function endTime(project: Project, schedules: LegTimes[][], t: number, leg: number, end: TimeEnd): EndTime {
  const run = runOf(project, t, leg);
  const times = schedules[t];
  const own = times[legAt(run, end)];
  const [minutes, placed] = end === "depart" ? [own.departAsked, own.depart] : [own.arriveAsked, own.arrive];
  const after = earliest(times, run, end);
  return {
    minutes, estimated: end === "depart" ? own.departEstimated : own.arriveEstimated, moved: minutes === placed ? null : placed,
    firstDay: Math.min(dayOf(minutes), Math.max(0, Math.ceil((after - (minutes % DAY)) / DAY))),
  };
}

/** Whether any team's trip goes on after its first day. */
export const overADay = (schedules: LegTimes[][]) => schedules.some((times) => times.some((leg) => Math.max(leg.arrive, leg.arriveAsked, leg.departAsked) >= DAY));

/**
 * The minutes a typed time of day (0–1439) stands for: on `day`, else on the first day that fits (more than 6 hours
 * too early is the next one, as everywhere). Only a day that was chosen stays: one that the time in the field didn't
 * need. A day that came with an estimate, or with a time that could be on no earlier one, says nothing about the next.
 */
export function typedTime(project: Project, schedules: LegTimes[][], t: number, leg: number, end: TimeEnd, timeOfDay: number, day?: number): number {
  const field = endTime(project, schedules, t, leg, end);
  const chosen = day ?? (!field.estimated && field.firstDay < dayOf(field.minutes) ? dayOf(field.minutes) : null);
  return Math.min(LAST, chosen !== null ? chosen * DAY + timeOfDay : askedTime(timeOfDay, earliest(schedules[t], runOf(project, t, leg), end)));
}

/**
 * Writes a leg's departure or arrival (`null`: estimated again). Times that parts of it have of their own (from before
 * a stop was hidden) stay: those that don't fit between its ends don't count (`teamSchedule`). Only an arrival that is
 * to be estimated can't have any.
 */
export function writeTime(project: Project, t: number, leg: number, end: TimeEnd, minutes: number | null) {
  const run = runOf(project, t, leg);
  const { legs } = project.teams[t];
  for (let k = run.first; end === "arrive" && minutes === null && k <= run.last; k += 1) {
    if (k > run.first) legs[k].depart = null;
    legs[k].arrive = null;
  }
  legs[legAt(run, end)][end] = minutes;
}

// --- What a new time did to the rest ---

/** The trip's times at a moment, to compare with those after a change. */
export interface TripClock {
  schedules: LegTimes[][];
  /** Seconds of the video. */
  duration: number;
  meets: { key: string; stop: string; teams: string[] }[];
}
export function tripClock(project: Project, timeline: Timeline): TripClock {
  return {
    schedules: timeline.schedules ?? [], duration: timeline.duration,
    meets: timeline.meetUps.map(({ stopId, teams }) => ({ key: [stopId, ...teams.map((team) => team.id)].join(), stop: placeName(project, stopId), teams: teams.map((team) => team.id) })),
  };
}

/** A typed time that comes after the one that changed, on its day before the change. */
export interface LaterTime { leg: number; end: TimeEnd; minutes: number }

/** What a change of one time did, in up to three lines, and what can be done about it. */
export interface TimeNews {
  lines: { icon: "schedule" | "chevron_right" | "group" | "play_arrow"; text: string }[];
  /** A typed time that no longer fits: it moved to the arrival, or counts as the next day now. */
  warn: string;
  /** Makes that time fit: the earliest one possible, or the estimate. */
  stick: { label: string; leg: number; end: TimeEnd; minutes: number | null } | null;
  /** Moves the later typed times along, by this many minutes. */
  later: { label: string; by: number; times: LaterTime[] } | null;
}

const placeName = (project: Project, stopId: string | undefined) => (stopId ? stopById(project, stopId)?.name.split(",")[0].trim() ?? "" : "");
/** "+44 min", "−1 h 05". */
export const signedWait = (minutes: number) => `${minutes < 0 ? "−" : "+"}${formatWait(Math.abs(minutes)).replace(" h 00", " h")}`;
const wait = (minutes: number) => formatWait(minutes).replace(" h 00", " h");
const clock = (minutes: number) => formatClock(minutes % DAY);
const verb = (end: TimeEnd) => (end === "depart" ? "leaves" : "arrives");

/** The typed times of team `t` that come after an end of a leg, in order, as they were in `times`; with those of its own parts. */
function laterTimes(project: Project, t: number, times: LegTimes[], leg: number, end: TimeEnd): LaterTime[] {
  const run = runOf(project, t, leg);
  return times.flatMap((own, k): LaterTime[] => [
    ...((k > run.last || (k > run.first && end === "depart")) && !own.departEstimated ? [{ leg: k, end: "depart" as const, minutes: own.departAsked }] : []),
    ...((k > run.last || (k >= run.first && end === "depart")) && !own.arriveEstimated ? [{ leg: k, end: "arrive" as const, minutes: own.arriveAsked }] : []),
  ]);
}

const typedAt = (times: LegTimes[], { leg, end }: LaterTime) => !(end === "depart" ? times[leg].departEstimated : times[leg].arriveEstimated);

/** A typed time that means the next day is worth a warning when the team waits longer than a night until then (minutes). */
const OVERNIGHT = 12 * 60;

const tooEarly = (own: EndTime, moved: number, end: TimeEnd) =>
  `${clock(own.minutes)} is before the team ${end === "depart" ? "is there" : "leaves"}: it ${verb(end)} ${clock(moved)}.`;
/** What makes a leg's `end` fit: leaving as soon as the team is there, or an estimated arrival. */
function fitting(project: Project, times: LegTimes[], t: number, leg: number, end: TimeEnd): NonNullable<TimeNews["stick"]> {
  const { first } = runOf(project, t, leg);
  if (end === "arrive") return { label: "Estimate the arrival", leg: first, end, minutes: null };
  const minutes = times[first - 1]?.arrive ?? times[first].depart;
  return { label: `Leave at ${clock(minutes)}`, leg: first, end, minutes };
}

/** What the fields of a leg say while nothing was changed there: a typed time that doesn't fit, and what would. */
export function standingNews(project: Project, schedules: LegTimes[][], t: number, leg: number): TimeNews | null {
  for (const end of ["depart", "arrive"] as const) {
    const own = endTime(project, schedules, t, leg, end);
    if (own.moved !== null) return { lines: [], warn: tooEarly(own, own.moved, end), stick: fitting(project, schedules[t], t, leg, end), later: null };
  }
  return null;
}

/** What the change of a leg's `end` from `before` to `after` did (the project is as it is after it). `dayChosen`: its day was picked, not worked out. */
export function timeNews(project: Project, before: TripClock, after: TripClock, t: number, leg: number, end: TimeEnd, dayChosen = false): TimeNews {
  const team = project.teams[t];
  const run = runOf(project, t, leg);
  const [was, now] = [before.schedules[t], after.schedules[t]];
  const at = (times: LegTimes[], k: number, which: TimeEnd) => times[k][which];
  const edited = legAt(run, end);
  const by = at(now, edited, end) - at(was, edited, end);
  const news: TimeNews = { lines: [], warn: "", stick: null, later: null };
  const own = endTime(project, after.schedules, t, leg, end);
  if (!by && own.moved === null) return news;

  /** A leg by its stops; the one that was changed is the one the words stand under. */
  const name = (k: number) => {
    const { first, last } = runOf(project, t, k);
    return first === run.first ? "This leg" : `${placeName(project, team.stopIds[first])} → ${placeName(project, team.stopIds[last + 1])}`;
  };
  const stick = (k: number, which: TimeEnd) => fitting(project, now, t, k, which);
  /** On which day a time is that went to the next one, and how long the team waits (or travels) until then. */
  const late = (k: number, which: TimeEnd) => {
    const { first } = runOf(project, t, k);
    const from = which === "arrive" ? now[first].depart : now[first - 1]?.arrive ?? 0;
    const days = dayOf(at(now, k, which)) - dayOf(from);
    return `${days === 1 ? "the next day" : `on day ${dayOf(at(now, k, which)) + 1}`}, ${wait(at(now, k, which) - from)} later`;
  };

  // The time itself: too early for the leg before it, or so early that it means the next day.
  if (own.moved !== null) {
    news.warn = tooEarly(own, own.moved, end);
    news.stick = stick(edited, end);
  } else if (!own.estimated && !dayChosen && own.firstDay === dayOf(own.minutes) && own.minutes - earliest(now, run, end) > OVERNIGHT
    && dayOf(own.minutes) > dayOf(earliest(now, run, end)) && (dayOf(own.minutes) > dayOf(at(was, edited, end)) || at(was, edited, end) - earliest(was, run, end) <= OVERNIGHT)) {
    news.warn = `This leg now ${verb(end)} ${clock(own.minutes)} ${late(edited, end)}.`;
    news.stick = stick(edited, end);
  }

  // The later times: those without a time of their own follow (rule 1), the next typed one stays (2), is too early (3) or goes to the next day (4).
  const all = laterTimes(project, t, was, leg, end);
  // Times at bend points move along, but what the viewer sees are the ends of a leg.
  const later = all.filter((time) => time.leg === legAt(runOf(project, t, time.leg), time.end));
  const asked = (time: LaterTime) => (time.end === "depart" ? now[time.leg].departAsked : now[time.leg].arriveAsked);
  const nextDay = later.find((time) => asked(time) - time.minutes >= DAY);
  const early = later.find((time) => asked(time) !== at(now, time.leg, time.end) && time.minutes === at(was, time.leg, time.end));
  // A time at a bend point that went to the next day takes an estimated arrival along.
  const bend = all.find((time) => !later.includes(time) && now[runOf(project, t, time.leg).last].arriveEstimated && typedAt(now, time) && asked(time) - time.minutes >= DAY);
  const trouble = [nextDay, early].filter((time): time is LaterTime => Boolean(time)).sort((a, b) => a.leg - b.leg)[0];
  let next = "";
  if (trouble && !news.warn) {
    news.warn = trouble === nextDay
      ? `${name(trouble.leg)} now ${verb(trouble.end)} ${clock(trouble.minutes)} ${late(trouble.leg, trouble.end)}.`
      : `${name(trouble.leg)} can't ${trouble.end === "depart" ? "leave" : "arrive"} ${clock(trouble.minutes)} any more, the time you typed: it ${verb(trouble.end)} ${clock(at(now, trouble.leg, trouble.end))} now.`;
    news.stick = stick(trouble.leg, trouble.end);
  } else if (!trouble && by) {
    const [first] = later;
    if (first) {
      const says = asked(first) === first.minutes ? ["still", "the time you typed"] : asked(first) === first.minutes - DAY ? ["now", "a day earlier"] : null;
      if (says && asked(first) === at(now, first.leg, first.end)) next = `${name(first.leg)} ${says[0]} ${verb(first.end)} ${clock(first.minutes)}, ${says[1]}`;
    } else {
      const legs = new Set(legRuns(project, team).map((other) => other.first).filter((first) => first > run.last)).size;
      if (legs) next = `${legs === 1 ? "The leg after it moves" : `The ${legs} legs after it move`} along (${signedWait(by)})`;
    }
  }

  if (bend && !news.warn) {
    const { last } = runOf(project, t, bend.leg);
    news.warn = `${name(last)} now arrives ${clock(now[last].arrive)} ${late(last, "arrive")}, because of a time at a bend point.`;
    news.stick = stick(last, "arrive");
  }
  if (!news.warn && !dayChosen && !own.estimated && own.firstDay < dayOf(own.minutes)) {
    news.warn = `${clock(own.minutes)} stays on day ${dayOf(own.minutes) + 1}; it would fit on day ${own.firstDay + 1} too.`;
    news.stick = { label: `Move it to day ${own.firstDay + 1}`, leg: run.first, end, minutes: own.firstDay * DAY + (own.minutes % DAY) };
  }

  // The wait at the stop whose time changed.
  const gap = (times: LegTimes[]) => (end === "depart" ? (run.first ? times[run.first].depart - times[run.first - 1].arrive : null) : times[run.last + 1] ? times[run.last + 1].depart - times[run.last].arrive : null);
  const [waited, waits] = [gap(was), gap(now)];
  const stop = placeName(project, team.stopIds[end === "depart" ? run.first : run.last + 1]) || "the stop";
  if (waits !== null && waited !== null && waits !== waited) {
    news.lines.push({ icon: "schedule", text: waits ? `Waits in ${stop} ${wait(waits)} (was ${waited ? wait(waited) : "none"})` : `No wait in ${stop} (was ${wait(waited)})` });
  }
  const inside = (["depart", "arrive"] as const).flatMap((which) => was.map((_, k) => ({ leg: k, end: which, minutes: 0 }))).filter((time) => time.leg !== legAt(runOf(project, t, time.leg), time.end));
  if (inside.some((time) => typedAt(was, time) && !typedAt(now, time))) next = `Times at bend points of ${name(inside.find((time) => typedAt(was, time) && !typedAt(now, time))!.leg).replace(/^This/, "this")} don't fit any more and don't count`;
  if (next) news.lines.push({ icon: "chevron_right", text: next });
  news.lines.push(...meetings(project, before, after, team.id), ...videoLine(project, before, after, t, [at(was, edited, end), at(now, edited, end)]));
  news.lines.length = Math.min(news.lines.length, 3);

  if (by && later.length && all.every(({ minutes }) => minutes + by >= 0 && minutes + by <= LAST)) {
    const mine = later.every((time) => time.leg <= run.last);
    news.later = { label: `${mine ? "Move the arrival too" : "Move later legs too"} (${signedWait(by)})`, by, times: all };
  }
  return news;
}

function meetings(project: Project, before: TripClock, after: TripClock, id: string): TimeNews["lines"] {
  const other = (meet: TripClock["meets"][number]) => project.teams.find((team) => team.id === meet.teams.find((teamId) => teamId !== id))?.name ?? "";
  const only = (list: TripClock, rest: TripClock) => list.meets.filter((meet) => meet.teams.includes(id) && !rest.meets.some(({ key }) => key === meet.key));
  return [
    ...only(before, after).map((meet) => ({ icon: "group" as const, text: `No longer meets ${other(meet)} in ${meet.stop}` })),
    ...only(after, before).map((meet) => ({ icon: "group" as const, text: `Now meets ${other(meet)} in ${meet.stop}` })),
  ];
}

/** The video's new length; or, when it keeps it although the trip changed, why. */
function videoLine(project: Project, before: TripClock, after: TripClock, t: number, [from, to]: number[]): TimeNews["lines"] {
  const length = (seconds: number) => `${Math.round(seconds * 10) / 10}\u00a0s`;
  if (Math.abs(after.duration - before.duration) >= 0.05) return [{ icon: "play_arrow", text: `The video is ${length(after.duration)} long (was ${length(before.duration)})` }];
  const [start, end] = [Math.min(from, to), Math.max(from, to)];
  const other = project.teams.find((_, k) => k !== t && after.schedules[k].some((leg) => leg.depart < end && leg.arrive > start));
  return [{ icon: "play_arrow", text: `The video keeps its length${other ? `: ${other.name} travels meanwhile` : ""}` }];
}

/** "Move later legs too": every later typed time of the team by the same minutes, once. */
export function shiftLater(project: Project, t: number, { by, times }: NonNullable<TimeNews["later"]>) {
  for (const { leg, end, minutes } of times) project.teams[t].legs[leg][end] = minutes + by;
}

/** After `shiftLater`: what is left to say. */
export function shiftedNews(project: Project, before: TripClock, after: TripClock, t: number, leg: number, end: TimeEnd, by: number): TimeNews {
  const { lines, warn, stick } = timeNews(project, before, after, t, leg, end);
  return { lines: [{ icon: "chevron_right" as const, text: `The later times moved along (${signedWait(by)})` }, ...lines.filter(({ icon }) => icon !== "chevron_right")].slice(0, 3), warn, stick, later: null };
}
