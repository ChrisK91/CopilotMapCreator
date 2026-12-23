import type { Timeline } from "../model/clock";
import { formatClock } from "../model/clock";
import { stopById } from "../model/project";
import { legRuns } from "../model/runs";
import { moveTimes } from "../model/cameraKeys";
import { runSeconds, waitSpans } from "../model/waits";
import { ORBIT_TURN, orbitMotion, stopFlyOut, stopShare } from "../model/cameraStops";
import { zoomName } from "../model/cameraPresets";
import { signed, timedAwards } from "../model/points";
import type { Project } from "../model/types";

// The marks on the editor's timeline as plain data: what each is, where it sits on the track and
// in the video, and what it says. Desktop and phone draw the same list; no DOM here.

/** `hold`, `zoom` and `circle` are camera detours (camera stops); `clockwait` is waiting at a stop on the trip clock. */
export type MarkKind = "move" | "hold" | "zoom" | "circle" | "follow" | "wait" | "pause" | "clockwait" | "points" | "event";
/** The camera lane above the bar, the bar itself, or the strip under it. */
export type MarkBand = "lane" | "bar" | "strip";

export interface TimelineMark {
  kind: MarkKind;
  band: MarkBand;
  /** Where it starts, as a share of the bar: of the whole video, opening and ending included (0..1). */
  at: number;
  /** How long it lasts, as a share of the bar (0 for a moment). */
  span: number;
  team: number;
  /** The leg it happens in (Edit opens it). */
  leg: number;
  /** Video second where it starts (Watch). */
  time: number;
  /** Short title ("Camera detour · Prague Castle"). */
  title: string;
  /** The second, quieter line ("Stays 3 s · back on the route in 2 s · starts 0:30"). */
  detail: string;
  /** The whole sentence: hover label and accessible name. */
  label: string;
  /** Camera detours: the flight there and back, as shares of the band. */
  flyIn?: number;
  flyOut?: number;
  /** Camera moves, detours and waits: which one of its leg's (Edit opens its card). */
  index?: number;
  /** Points: the change shown next to the cup ("+2"). */
  value?: string;
}

export const DETOUR_KINDS: MarkKind[] = ["hold", "zoom", "circle"];
const BANDS: Record<MarkKind, MarkBand> = {
  move: "lane", hold: "lane", zoom: "lane", circle: "lane", follow: "lane",
  wait: "strip", points: "strip", event: "strip", pause: "bar", clockwait: "bar",
};

/** "0:12" or, with `tenths`, "0:12.3". */
export function videoClock(seconds: number, tenths = false) {
  const whole = tenths ? Math.round(seconds * 10) / 10 : Math.round(seconds);
  const minutes = Math.floor(whole / 60);
  const rest = whole - minutes * 60;
  return `${minutes}:${tenths ? rest.toFixed(1).padStart(4, "0") : String(Math.round(rest)).padStart(2, "0")}`;
}
/** Seconds with their unit, kept together. */
export const secs = (value: number) => `${Math.round(value * 10) / 10}\u00a0s`;

const place = (project: Project, stopId: string | undefined) => (stopId ? stopById(project, stopId)?.name.split(",")[0].trim() ?? "" : "");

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

/** One label over the bar: what it says and where it sits (share of the bar). */
export interface Tick { at: number; text: string }

const SECOND_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
const MINUTE_STEPS = [5, 10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 7200];
/** Pixels a label needs per character, and the gap to the next one. */
const TICK_CHAR = 7;
const TICK_GAP = 26;

/**
 * The labels over a bar `width` pixels wide: seconds of the video, or times of day on the trip clock
 * (then only over the trip, and none that would touch the one before it, e.g. after a skipped stretch).
 */
export function barTicks(timeline: Timeline, width: number): Tick[] {
  const { duration, schedules } = timeline;
  if (!duration || width < 1) return [];
  /** The label ends before the bar does. */
  const fits = ({ at, text }: Tick) => at * width + (text.length * TICK_CHAR) / 2 <= width;
  const legs = schedules?.flat() ?? [];
  if (!legs.length) {
    const step = SECOND_STEPS.find((seconds) => (seconds / duration) * width >= 4 * TICK_CHAR + TICK_GAP) ?? Math.ceil(duration / 600) * 600;
    return Array.from({ length: Math.floor(duration / step + 1e-9) + 1 }, (_, k) => ({ at: (k * step) / duration, text: videoClock(k * step) }))
      .filter(fits);
  }
  const from = Math.min(...legs.map((times) => times.depart));
  const to = Math.max(...legs.map((times) => times.arrive));
  const x = (minutes: number) => ((timeline.videoAt(minutes) ?? 0) / duration) * width;
  // The densest stretch counts: skipped ones are shorter than the rest and lose labels below.
  const quiet = timeline.skipped.reduce((sum, stretch) => sum + stretch.to - stretch.from, 0);
  const perMinute = (x(to) - x(from)) / Math.max(1, to - from - quiet);
  const step = MINUTE_STEPS.find((minutes) => minutes * perMinute >= 5 * TICK_CHAR + TICK_GAP) ?? MINUTE_STEPS.at(-1)!;
  const ticks: Tick[] = [];
  let free = -Infinity;
  let day = 0;
  for (let minutes = Math.ceil(from / step) * step; minutes <= to; minutes += step) {
    const today = Math.floor(minutes / 1440);
    const text = `${today !== day ? `+${today}d ` : ""}${formatClock(minutes % 1440)}`;
    const half = (text.length * TICK_CHAR) / 2;
    if (x(minutes) - half < free) continue;
    day = today;
    free = x(minutes) + half + TICK_GAP / 2;
    ticks.push({ at: x(minutes) / width, text });
  }
  return ticks.filter(fits);
}

/** Every mark of one team, in time order: where it sits on the bar is its video second over the video's length. */
export function timelineMarks(project: Project, t: number, timeline: Timeline): TimelineMark[] {
  const team = project.teams[t];
  const { duration } = timeline;
  if (!team?.legs.length || !duration) return [];
  const runs = legRuns(project, team);
  const marks: TimelineMark[] = [];
  const mode = project.video.view3d.mode;
  const clock = timeline.schedules?.[t] ?? null;
  const spans = legSpans(project, timeline, t);

  const add = (kind: MarkKind, time: number, length: number, leg: number, title: string, detail: string, label: string, extra: Partial<TimelineMark> = {}) => {
    const at = time / duration;
    if (!(at >= -1e-9 && at <= 1 + 1e-9)) return;
    marks.push({ kind, band: BANDS[kind], at: Math.max(0, at), span: Math.max(0, Math.min(1 - at, length / duration)), team: t, leg, time, title, detail, label, ...extra });
  };
  /** The leg and the video second at a share of a run's travel. */
  const inRun = (run: { first: number; last: number }, share: number) => {
    let k = run.first;
    if (clock) {
      // On the trip clock a run is one stretch from its first departure to its last arrival.
      const minutes = clock[run.first].depart + share * (clock[run.last].arrive - clock[run.first].depart);
      while (k < run.last && minutes >= clock[k].arrive) k += 1;
      return { leg: k, time: timeline.videoAt(minutes) ?? 0 };
    }
    let within = share * runSeconds(project, team, null, run.first);
    while (k < run.last && within >= team.legs[k].duration) { within -= team.legs[k].duration; k += 1; }
    return { leg: k, time: spans[k].start + within };
  };
  const legAt = (time: number) => legAtTime(spans, time);

  // The marker: pauses at stops, waits on the way, waiting on the trip clock, events.
  team.legs.forEach((leg, i) => {
    const to = place(project, team.stopIds[i + 1]);
    const { arrive } = spans[i];
    if (!clock && leg.hold > 0) {
      const title = `Pause${to ? ` at ${to}` : ""} · ${secs(leg.hold)}`;
      add("pause", arrive, leg.hold, i, title, "The marker stands still at the stop", title);
    }
    const next = clock?.[i + 1];
    if (clock && next && next.depart > clock[i].arrive) {
      const minutes = Math.round(next.depart - clock[i].arrive);
      const title = `Waits${to ? ` at ${to}` : ""} · ${minutes} min`;
      add("clockwait", arrive, spans[i].until - arrive, i, title, `${formatClock(clock[i].arrive)} to ${formatClock(next.depart)}`, title);
    }
    if (leg.event) {
      const title = `Event: “${leg.event}”`;
      const detail = `On arrival${to ? ` in ${to}` : ""} · ${videoClock(arrive)}`;
      add("event", arrive, 0, i, title, detail, `${title} · ${detail}`);
    }
  });
  runs.forEach((run, i) => {
    const lead = team.legs[run.first];
    if (i !== run.first || !lead.waits.length) return;
    const seconds = runSeconds(project, team, clock, i);
    waitSpans(lead.waits, lead.easing, seconds).forEach((span, w) => {
      const wait = lead.waits[w];
      const from = inRun(run, span.start);
      const length = inRun(run, span.end).time - from.time;
      const title = `Waits ${secs(wait.seconds)} on the way${wait.note ? `: “${wait.note}”` : ""}`;
      const detail = `The video goes on · ${videoClock(from.time)}`;
      add("wait", from.time, length, from.leg, title, detail, title, { index: w });
    });
  });

  // The camera: moves, detours and who it follows.
  for (const run of moveTimes(project, team)) {
    for (const { key, index, time } of run.moves) {
      const spot = inRun(run, time);
      const parts = [key.zoom !== null ? `zoom ${key.zoom} (${zoomName(key.zoom)})` : "", key.angle ? `tilt ${key.angle.pitch}°` : "", key.look ? `looks at ${key.look.name}` : ""].filter(Boolean);
      const title = `Camera move ${index + 1}`;
      const detail = [`at ${videoClock(spot.time)}`, parts.join(", ")].filter(Boolean).join(" · ");
      add("move", spot.time, 0, spot.leg, title, detail, [title, detail].filter(Boolean).join(" · "), { index });
    }
  }
  runs.forEach((run, i) => {
    const lead = team.legs[run.first];
    if (i !== run.first || !lead.cameraStops.length) return;
    const seconds = runSeconds(project, team, clock, i);
    lead.cameraStops.forEach((stop, index) => {
      const spot = inRun(run, stopShare(lead, stop.at, seconds));
      const back = stopFlyOut(mode, stop);
      const window = stop.flyIn + stop.hold + back;
      const kind: MarkKind = stop.view.look === "marker" ? "zoom" : stop.view.look === "stop" ? "circle" : "hold";
      const motion = kind === "circle" ? orbitMotion(mode, stop.view, stop.hold) : null;
      const what = kind === "zoom" ? `zooms in for ${secs(stop.hold)}`
        : kind === "circle" ? (motion?.flat ? "pushes in on the stop" : `circles the stop ${Math.abs(Math.round(motion?.turn ?? stop.view.turnBy ?? ORBIT_TURN))}°`)
        : stop.view.name ? `shows ${stop.view.name}` : "holds a view";
      const title = `Camera detour · ${kind === "hold" ? stop.view.name || "a view" : kind === "zoom" ? "zoom in" : motion?.flat ? "push in" : "circle the stop"}`;
      const detail = `Stays ${secs(stop.hold)} · back on the route in ${secs(back)} · starts ${videoClock(spot.time)}`;
      const label = `Camera detour · ${what}${kind === "zoom" ? "" : ` · ${secs(stop.hold)}`}, back in ${secs(back)}`;
      add(kind, spot.time, window, spot.leg, title, detail, label, { index, flyIn: stop.flyIn / window, flyOut: back / window });
    });
  });
  for (const item of project.video.switches) {
    const who = item.follow === "all" ? null : project.teams.find((other) => other.id === item.follow);
    if (item.follow !== "all" && !who) continue;
    const label = `From ${videoClock(item.at, true)} the camera ${who ? `follows ${who.name}` : "shows every team"}`;
    add("follow", item.at, 0, legAt(item.at), who ? `Camera follows ${who.name}` : "Camera shows every team", `From ${videoClock(item.at, true)}`, label);
  }

  // Points, in the video's time (they sit at a share of a leg's travel).
  if (project.video.points && team.legs.some((leg) => leg.points.length)) {
    for (const award of timedAwards(project, timeline)) {
      if (award.team !== t) continue;
      const to = place(project, team.stopIds[award.leg + 1]);
      const title = `${team.name} ${signed(award.value)}${award.note ? ` · “${award.note}”` : ""}`;
      const where = award.at >= 1 ? `On arrival${to ? ` in ${to}` : ""}` : `On the way${to ? ` to ${to}` : ""}`;
      const detail = `${where} · ${videoClock(award.time)}`;
      add("points", award.time, 0, award.leg, title, detail, `${title} · ${detail}`, { value: signed(award.value) });
    }
  }
  return marks.sort((a, b) => a.at - b.at);
}

/** Groups marks whose centres are closer than `gap` pixels on a track `width` pixels wide (greedy, in order). */
export function clusterMarks<T extends { at: number }>(marks: T[], width: number, gap = 22): T[][] {
  const groups: T[][] = [];
  for (const mark of [...marks].sort((a, b) => a.at - b.at)) {
    const last = groups.at(-1);
    const centre = last ? (last.reduce((sum, item) => sum + item.at, 0) / last.length) * width : -Infinity;
    if (last && mark.at * width - centre < gap) last.push(mark);
    else groups.push([mark]);
  }
  return groups;
}
