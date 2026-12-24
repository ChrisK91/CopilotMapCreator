import { endingSeconds } from "./ending";
import { legKm } from "./geo";
import { waitedProgress } from "./waits";
import { Route } from "./Route";
import { momentAt, moveOn, totalDuration, type Moment } from "./timeline";
import { legRuns, singleRuns, type Run } from "./runs";
import type { LatLng, Leg, LegMode, Project, Team } from "./types";

// Trip clock: legs leave and arrive at times of day, like a timetable. Teams then wait,
// start late, take detours and meet again simply because of their times. Trip time is
// turned into video time by a scale, and quiet stretches (nobody moving) can be skipped.
// All times are minutes after midnight of the first day. A time under 24 h says no day: earlier
// than the one before it, it counts as the next day (model/legTimes.ts writes the day along once there is one).

export const DAY = 24 * 60;
export const dayOf = (minutes: number) => Math.floor(minutes / DAY);
/** Teams start at 9:00 unless their first leg says otherwise. */
export const DEFAULT_START = 9 * 60;
/** A quiet stretch never takes longer than this in the video when skipping is on (seconds). */
const QUIET_MAX = 0.8;
/** Rough average speeds (km/h) for estimates; flights add time for getting on and off. */
const SPEED: Record<LegMode, number> = { road: 65, bike: 16, walk: 4.5, rail: 90, flight: 650, boat: 25, line: 40, gpx: 12 };
const EXTRA_MINUTES: Partial<Record<LegMode, number>> = { flight: 60, boat: 10 };

export interface LegTimes {
  /** Minutes since midnight of day 1 (may exceed 24 h). */
  depart: number;
  arrive: number;
  /** True where the time was estimated instead of entered. */
  departEstimated: boolean;
  arriveEstimated: boolean;
  /** An entered time was too early (e.g. leaving before arriving) and was moved later. */
  conflict: boolean;
  /** The entered times on their days, before they were moved later (without an entered one: the estimate). */
  departAsked: number;
  arriveAsked: number;
}

/** Rough travel time for a distance as the crow flies (roads and tracks wind: +30 %). */
export function travelMinutes(mode: LegMode, straightKm: number): number {
  const km = mode === "flight" ? straightKm : straightKm * 1.3;
  return Math.max(1, Math.round((km / SPEED[mode]) * 60 + (EXTRA_MINUTES[mode] ?? 0)));
}

const lengthOf = (path: LatLng[] | undefined) => (path ? legKm(path) : 0);

export const estimateMinutes = (leg: Leg, path: LatLng[] | undefined) =>
  Math.max(1, Math.round((lengthOf(path) / SPEED[leg.mode]) * 60 + (EXTRA_MINUTES[leg.mode] ?? 0)));

/** Longest trip the clock can hold (times beyond the first day carry their day). */
export const MAX_DAYS = 31;

/** An entered time this much too early (minutes) counts as the same day, one earlier than that as the next day. */
const TOO_EARLY = 6 * 60;
/**
 * The day an entered time means when it can't be before `after`. Up to 6 hours earlier is the same day (a typo or a
 * plan that no longer fits: the schedule pulls it forward to `after`); earlier than that is the next day.
 * A time of 24 h or more already says its day (a trip of several days, photos).
 */
export function askedTime(entered: number, after: number): number {
  if (entered >= DAY) return entered;
  const value = entered + DAY * Math.floor(after / DAY);
  return value < after - TOO_EARLY ? value + DAY : value;
}

/** Shares the minutes from `from` to `to` over the parts of a leg by their estimates: whole minutes when there are enough. Where each part ends. */
function shareOut(from: number, to: number, estimates: number[]): number[] {
  const all = estimates.reduce((sum, minutes) => sum + minutes, 0);
  const least = Math.min(1, (to - from) / estimates.length);
  let [sum, at] = [0, from];
  return estimates.map((minutes, k) => {
    sum += minutes;
    const end = from + ((to - from) * sum) / all;
    at = k === estimates.length - 1 ? to : Math.min(to - (estimates.length - 1 - k) * least, Math.max(at + least, least === 1 ? Math.round(end) : end));
    return at;
  });
}

/**
 * The times typed on parts of a run (from before a stop was hidden, or a leg was bent) that lie between its departure
 * and its arrival, in order: `[2k]` is part k's departure, `[2k + 1]` its arrival. The others don't count.
 */
function timesWithin(legs: Leg[], { first, last }: Run, depart: number, until: number): Map<number, number> {
  const kept = new Map<number, number>();
  let clock = depart;
  for (let k = first; k <= last; k += 1) {
    for (const end of ["depart", "arrive"] as const) {
      const entered = legs[k][end];
      if (entered === null || (end === "depart" ? k === first : k === last)) continue;
      // Right after the part's own arrival it can leave at once; else there is a way before it.
      const from = end === "depart" && kept.has(2 * k - 1) ? clock : clock + 1;
      const minutes = askedTime(entered, from);
      if (minutes < from || minutes >= until) continue;
      kept.set(2 * k + (end === "arrive" ? 1 : 0), minutes);
      clock = minutes;
    }
  }
  return kept;
}

/**
 * Departure and arrival of every leg of a team; missing times are estimated from distance and mode. Legs joined at bend
 * points (`runs`) are one leg: it arrives when its last part says so, however long the parts are estimated to take.
 */
export function teamSchedule(team: Team, paths: LatLng[][] = [], runs: Run[] = singleRuns(team.legs)): LegTimes[] {
  const times: LegTimes[] = [];
  const { legs } = team;
  let clock = legs[0]?.depart ?? DEFAULT_START;
  while (times.length < legs.length) {
    const run = runs[times.length];
    const { first, last } = run;
    const entered = legs[first].depart, arrival = legs[last].arrive;
    const departAsked = entered === null ? clock : askedTime(entered, clock);
    const depart = Math.max(departAsked, clock);

    let arriveAsked = arrival === null ? null : askedTime(arrival, depart + 1);
    let within = timesWithin(legs, run, depart, arriveAsked === null ? Infinity : Math.max(arriveAsked, depart + 1));
    if (arrival !== null && arrival < DAY && first < last) {
      // A night at a bend point: the parts' own times go on to the next day, and the arrival comes after them.
      const all = timesWithin(legs, run, depart, Infinity);
      const [start, end] = [[...all.values()][0], [...all.values()].at(-1)];
      if (start !== undefined && end !== undefined && dayOf(start) === dayOf(depart) && dayOf(end) > dayOf(arriveAsked!)) {
        const after = arrival + DAY * dayOf(end);
        if (after > end) [arriveAsked, within] = [after, all];
      }
    }
    const arrive = arriveAsked === null ? null : Math.max(arriveAsked, depart + 1);

    // Between two times that are known the parts share the way by their estimates; before a departure they wait.
    const departs = [depart], arrives: number[] = [];
    for (let k = first; k <= last;) {
      const from = departs[k - first];
      let to = k;
      while (to < last && !within.has(2 * to + 1) && !within.has(2 * to + 2)) to += 1;
      const estimates = legs.slice(k, to + 1).map((leg, i) => estimateMinutes(leg, paths[k + i]));
      const free = from + estimates.reduce((sum, minutes) => sum + minutes, 0);
      const known = to === last ? arrive : within.get(2 * to + 1);
      shareOut(from, known ?? Math.min(free, within.get(2 * to + 2) ?? Infinity), estimates).forEach((end, i) => {
        arrives.push(end);
        departs.push(k + i === to ? within.get(2 * to + 2) ?? end : end);
      });
      k = to + 1;
    }
    clock = arrives[last - first];
    for (let k = first; k <= last; k += 1) {
      const [leaves, reaches] = [departs[k - first], arrives[k - first]];
      const asked = { depart: k === first ? departAsked : leaves, arrive: k === last ? arriveAsked ?? reaches : reaches };
      times.push({
        depart: leaves, arrive: reaches,
        departEstimated: k === first ? entered === null : !within.has(2 * k), arriveEstimated: k === last ? arrival === null : !within.has(2 * k + 1),
        conflict: asked.depart !== leaves || asked.arrive !== reaches, departAsked: asked.depart, arriveAsked: asked.arrive,
      });
    }
  }
  return times;
}

export const formatClock = (minutes: number) => {
  const day = Math.floor(minutes / DAY);
  const time = `${String(Math.floor((minutes % DAY) / 60)).padStart(2, "0")}:${String(Math.floor(minutes % 60)).padStart(2, "0")}`;
  return day > 0 ? `${time} (+${day}d)` : time;
};

export const formatWait = (minutes: number) =>
  minutes >= 60 ? `${Math.floor(minutes / 60)} h ${String(Math.round(minutes % 60)).padStart(2, "0")}` : `${Math.round(minutes)} min`;

// --- Trip time ↔ video time -------------------------------------------------------

/** Piecewise linear map between trip minutes and video seconds. */
class TimeMap {
  /** Pairs of [trip minute, video second], increasing. */
  private readonly points: [number, number][];
  /** Quiet stretches that take less video than the scale says: [trip from, trip to]. */
  readonly skipped: [number, number][] = [];

  constructor(schedules: LegTimes[][], secondsPerHour: number, skipQuiet: boolean) {
    const legs = schedules.flat();
    const perMinute = secondsPerHour / 60;
    if (!legs.length) {
      this.points = [[0, 0], [1, 0]];
      return;
    }
    // Moving stretches: the union of all legs' travel times.
    const moving = legs.map(({ depart, arrive }) => [depart, arrive]).sort((a, b) => a[0] - b[0]);
    const merged: number[][] = [];
    for (const [start, end] of moving) {
      const last = merged.at(-1);
      if (last && start <= last[1]) last[1] = Math.max(last[1], end);
      else merged.push([start, end]);
    }
    let video = 0;
    this.points = [[merged[0][0], 0]];
    merged.forEach(([start, end], i) => {
      if (i > 0) {
        const quiet = start - merged[i - 1][1];
        const skip = skipQuiet && quiet * perMinute > QUIET_MAX;
        if (skip) this.skipped.push([merged[i - 1][1], start]);
        video += skip ? QUIET_MAX : quiet * perMinute;
        this.points.push([start, video]);
      }
      video += (end - start) * perMinute;
      this.points.push([end, video]);
    });
  }

  get start() { return this.points[0][0]; }
  get end() { return this.points[this.points.length - 1][0]; }
  get duration() { return this.points[this.points.length - 1][1]; }

  toVideo(trip: number): number { return this.lookup(trip, 0, 1); }
  toTrip(video: number): number { return this.lookup(video, 1, 0); }

  private lookup(value: number, from: 0 | 1, to: 0 | 1): number {
    const points = this.points;
    if (value <= points[0][from]) return points[0][to] - (points[0][from] - value);
    for (let i = 1; i < points.length; i += 1) {
      const [a, b] = [points[i - 1], points[i]];
      if (value <= b[from]) {
        const span = b[from] - a[from];
        return span ? a[to] + ((value - a[from]) / span) * (b[to] - a[to]) : b[to];
      }
    }
    return points[points.length - 1][to];
  }
}

// --- Where everyone is at a video time --------------------------------------------

export interface TeamFrame {
  moment: Moment;
  /** Minutes until this team moves on, while it waits (also before its start); null while travelling or done. */
  waiting: number | null;
}

export interface MeetUp {
  /** Video second at which the later team arrives. */
  at: number;
  stopId: string;
  teams: [Team, Team];
}

export interface Timeline {
  /** Video length in seconds. */
  duration: number;
  /** Trip clock (minutes) at a video time, or null in seconds mode. */
  clockAt(time: number): number | null;
  /** The way back: the video time of a trip minute, or null in seconds mode. */
  videoAt(minutes: number): number | null;
  /** Quiet stretches the video hurries through, in video seconds and trip minutes (clock mode). */
  skipped: { at: number; until: number; from: number; to: number }[];
  team(index: number, time: number): TeamFrame;
  meetUps: MeetUp[];
  /** When each team reaches the end of each of its legs (`leg`), and how long it stays. */
  arrivals: { at: number; team: number; leg: number; stopId: string; hold: number }[];
  /** Per team, the leg times (clock mode only). */
  schedules: LegTimes[][] | null;
  /** Opening (overview before the trip) and ending (overview with stats): share 0..1, or null outside them. */
  phase(time: number): { intro: number | null; outro: number | null };
}

/**
 * The common timeline of all teams, with the opening and ending around it. During the
 * opening everyone waits at the start; during the ending everyone has arrived.
 */
export function buildTimeline(project: Project, routes: Route[], paths: LatLng[][][]): Timeline {
  const main = buildMainTimeline(project, routes, paths);
  const hasTrip = project.teams.some((team) => team.legs.length);
  const intro = hasTrip ? project.video.intro : 0;
  const outro = hasTrip ? endingSeconds(project) : 0;
  const inner = (time: number) => Math.max(0, Math.min(main.duration, time - intro));
  return {
    duration: intro + main.duration + outro,
    clockAt: (time) => main.clockAt(inner(time)),
    videoAt: (minutes) => { const at = main.videoAt(minutes); return at === null ? null : intro + at; },
    skipped: main.skipped.map((quiet) => ({ ...quiet, at: quiet.at + intro, until: quiet.until + intro })),
    team: (index, time) => main.team(index, inner(time)),
    meetUps: main.meetUps.map((meetUp) => ({ ...meetUp, at: meetUp.at + intro })),
    arrivals: main.arrivals.map((arrival) => ({ ...arrival, at: arrival.at + intro })),
    schedules: main.schedules,
    phase: (time) => ({
      intro: intro && time < intro ? time / intro : null,
      outro: outro && time > intro + main.duration ? (time - intro - main.duration) / outro : null,
    }),
  };
}

type MainTimeline = Omit<Timeline, "phase">;
const NO_ROUTE = new Route([]);

/** The trip itself, in seconds mode or clock mode. */
function buildMainTimeline(project: Project, routes: Route[], paths: LatLng[][][]): MainTimeline {
  const { teams, timing } = project;
  const runs = teams.map((team) => legRuns(project, team));
  if (timing.mode !== "clock") {
    const arrivals = teams.flatMap((team, t) => {
      let clock = 0;
      return team.legs.map((leg, i) => {
        clock += leg.duration;
        const arrival = { at: clock, team: t, leg: i, stopId: team.stopIds[i + 1], hold: leg.hold };
        clock += leg.hold;
        return arrival;
      });
    });
    return {
      duration: Math.max(0, ...teams.map((team) => totalDuration(team.legs))),
      clockAt: () => null,
      videoAt: () => null,
      skipped: [],
      // Without its route (not worked out yet) a team still has its times, only no place on the way.
      team: (index, time) => ({ moment: momentAt(time, teams[index].legs, routes[index] ?? NO_ROUTE, runs[index], project.video.camera), waiting: null }),
      meetUps: [],
      arrivals,
      schedules: null,
    };
  }

  const schedules = teams.map((team, t) => teamSchedule(team, paths[t], runs[t]));
  const map = new TimeMap(schedules, timing.scale, timing.skipQuiet);

  const { blend: share, blendCurve } = project.video.camera;
  /** The camera's move on to the next leg, `at` video seconds after the leg set off (it travels for `travel`, then waits for `wait`). */
  const movesOn = (last: Leg, at: number, travel: number, wait: number) => moveOn(at, travel, wait, last.blend ?? share, last.curve ?? blendCurve, Boolean(last.shot));

  function team(index: number, time: number): TeamFrame {
    const legs = teams[index].legs;
    const times = schedules[index];
    const route = routes[index];
    const at = (i: number) => route?.legStarts[i] ?? 0;
    if (!legs.length) return { moment: { time, legIndex: 0, legT: 0, progress: 0, blend: 0 }, waiting: null };
    const trip = map.toTrip(time);
    if (trip < times[0].depart) {
      return { moment: { time, legIndex: 0, legT: 0, progress: 0, blend: 0 }, waiting: times[0].depart - trip };
    }
    for (let i = 0; i < legs.length; i += 1) {
      // Legs joined at bend points travel as one run: one motion curve from its first
      // departure to its last arrival (a wait at a bend point is a stop of the marker).
      const run = runs[index][i];
      const { depart } = times[run.first];
      const { arrive } = times[run.last];
      const next = times[run.last + 1];
      const nextRun = runs[index][run.last + 1] ?? null;
      if (trip < arrive) {
        const raw = (trip - depart) / Math.max(1e-6, arrive - depart);
        const lead = legs[run.first];
        // Waits along the run stop the marker on the way (in the run's video seconds).
        const eased = waitedProgress(Math.max(0, raw), lead.easing, lead.waits, map.toVideo(arrive) - map.toVideo(depart));
        const reached = depart + eased * (arrive - depart);
        let k = run.first;
        while (k < run.last && reached >= times[k].arrive) k += 1;
        const legT = Math.max(0, Math.min(1, (reached - times[k].depart) / Math.max(1e-6, times[k].arrive - times[k].depart)));
        // Without a wait at the next stop (or a very short one), the camera moves on during the last part of the leg.
        const [from, to] = [map.toVideo(depart), map.toVideo(arrive)];
        const blend = next ? movesOn(legs[run.last], time - from, to - from, map.toVideo(next.depart) - to) : 0;
        return {
          moment: { time, legIndex: k, legT, progress: at(k) + (at(k + 1) - at(k)) * legT, blend, elapsed: time - from, run: { first: run.first, last: run.last, t: lead.waits.length ? Math.max(0, raw) : eased, next: nextRun, raw: Math.max(0, raw), seconds: to - from } },
          waiting: null,
        };
      }
      i = run.last;
      if (next && trip < next.depart) {
        // Waiting at the stop between leg i and i + 1: the camera holds, then moves on.
        const [start, from, until] = [depart, arrive, next.depart].map((minutes) => map.toVideo(minutes));
        const blend = movesOn(legs[run.last], time - start, from - start, until - from);
        const pause = Math.min(1, (time - from) / Math.max(1e-6, until - from));
        return {
          // (`raw` and `seconds` too: camera moves that take their own time are measured in the leg's.)
          moment: { time, legIndex: i, legT: 1, progress: at(i + 1), blend, pause, elapsed: time - start, run: { first: run.first, last: run.last, t: 1, next: nextRun, raw: 1, seconds: from - start } },
          waiting: next.depart - trip,
        };
      }
    }
    const last = legs.length - 1;
    return { moment: { time, legIndex: last, legT: 1, progress: 1, blend: 0 }, waiting: null };
  }

  return {
    duration: map.duration,
    clockAt: (time) => map.toTrip(time),
    videoAt: (minutes) => map.toVideo(minutes),
    skipped: map.skipped.map(([from, to]) => ({ at: map.toVideo(from), until: map.toVideo(to), from, to })),
    team,
    meetUps: findMeetUps(teams, schedules).map(({ trip, stopId, teams: pair }) => ({ at: map.toVideo(trip), stopId, teams: pair })),
    arrivals: teams.flatMap((team, t) => schedules[t].map((times, i) => {
      const next = schedules[t][i + 1];
      const at = map.toVideo(times.arrive);
      return { at, team: t, leg: i, stopId: team.stopIds[i + 1], hold: next ? map.toVideo(next.depart) - at : 0 };
    })),
    schedules,
  };
}

/**
 * Two teams meet when one arrives at a stop while the other is there (or arrives at the same time).
 * Starting together at the first stop doesn't count.
 */
function findMeetUps(teams: Team[], schedules: LegTimes[][]) {
  // When each team is at each of its stops: [stop id, from, until].
  const stays = teams.map((team, t) => team.stopIds.map((stopId, i) => {
    const times = schedules[t];
    const from = i === 0 ? times[0]?.depart ?? 0 : times[i - 1].arrive;
    const until = i < times.length ? times[i].depart : Infinity;
    return { stopId, from, until, arrived: i > 0 };
  }));
  const meetUps: { trip: number; stopId: string; teams: [Team, Team] }[] = [];
  for (let a = 0; a < teams.length; a += 1) {
    for (let b = a + 1; b < teams.length; b += 1) {
      for (const x of stays[a]) {
        for (const y of stays[b]) {
          if (x.stopId !== y.stopId || x.from > y.until || y.from > x.until) continue;
          const later = x.from >= y.from ? x : y;
          if (!later.arrived) continue;
          meetUps.push({ trip: later.from, stopId: x.stopId, teams: [teams[a], teams[b]] });
        }
      }
    }
  }
  return meetUps.sort((p, q) => p.trip - q.trip);
}

/** Departures of other teams from the same stop once this team is there, for "leave together with …". */
export function departuresFrom(project: Project, schedules: LegTimes[][], team: Team, stopIndex: number) {
  const stopId = team.stopIds[stopIndex];
  const there = schedules[project.teams.indexOf(team)]?.[stopIndex - 1]?.arrive ?? -Infinity;
  return project.teams.flatMap((other, t) => {
    if (other === team) return [];
    return other.stopIds.flatMap((id, i) => (id === stopId && schedules[t][i]?.depart >= there ? [{ team: other, minutes: schedules[t][i].depart }] : []));
  });
}
