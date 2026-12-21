import type { LegTimes, Timeline } from "../model/clock";
import { formatClock } from "../model/clock";
import { stopById } from "../model/project";
import { legRuns } from "../model/runs";
import { moveTimes } from "../model/cameraKeys";
import { runSeconds, waitSpans } from "../model/waits";
import { ORBIT_TURN, orbitMotion, stopFlyOut, stopShare } from "../model/cameraStops";
import { zoomName } from "../model/cameraPresets";
import { signed, timedAwards } from "../model/points";
import { projectDuration } from "../model/timeline";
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
  /** Where it starts, as a share of the track (0..1). */
  at: number;
  /** How long it lasts, as a share of the track (0 for a moment). */
  span: number;
  team: number;
  /** The leg it happens in (Edit opens it). */
  leg: number;
  /** Video second where it starts (Watch), or null when the video's timing isn't known yet. */
  time: number | null;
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

/** A trip minute back to video time (the trip clock maps video time to trip time; this searches it). */
export function clockToVideo(timeline: Timeline, minutes: number) {
  let low = 0;
  let high = timeline.duration;
  for (let i = 0; i < 40; i += 1) {
    const middle = (low + high) / 2;
    if ((timeline.clockAt(middle) ?? 0) < minutes) low = middle;
    else high = middle;
  }
  return high;
}

/**
 * Every mark of one team, in time order. `timeline` is asked for only when needed (points, the
 * trip clock), because it needs the routes.
 */
export function timelineMarks(project: Project, t: number, schedules: LegTimes[][] | null, timeline: () => Timeline | null): TimelineMark[] {
  const team = project.teams[t];
  if (!team?.legs.length) return [];
  const runs = legRuns(project, team);
  const marks: TimelineMark[] = [];
  const intro = project.video.intro;
  const mode = project.video.view3d.mode;

  // The scale: seconds mode measures the track in seconds from the trip's start; the trip clock in trip minutes.
  let toShare: (value: number) => number;
  let toVideo: (value: number) => number | null;
  let fromVideo: (time: number) => number | null;
  /** Where leg i starts, how long it travels and where it arrives, in track units. */
  let legStart: (i: number) => number;
  let legTravel: (i: number) => number;
  /** Video seconds per track unit (for a detour's length). */
  let perVideoSecond: number;
  const clock = schedules?.[t] ?? null;
  if (clock && schedules) {
    const all = schedules.flat();
    if (!all.length) return [];
    const start = Math.min(...all.map((times) => times.depart));
    const span = Math.max(1, Math.max(...all.map((times) => times.arrive)) - start);
    const line = timeline();
    toShare = (minutes) => (minutes - start) / span;
    toVideo = (minutes) => (line ? clockToVideo(line, minutes) : null);
    fromVideo = (time) => (line ? line.clockAt(time) : null);
    legStart = (i) => clock[i]?.depart ?? start;
    legTravel = (i) => (clock[i] ? clock[i].arrive - clock[i].depart : 0);
    perVideoSecond = 60 / Math.max(1e-6, project.timing.scale);
  } else {
    const longest = projectDuration(project);
    if (!longest) return [];
    const begins: number[] = [];
    let sum = 0;
    for (const leg of team.legs) { begins.push(sum); sum += leg.duration + leg.hold; }
    toShare = (seconds) => seconds / longest;
    toVideo = (seconds) => intro + seconds;
    fromVideo = (time) => time - intro;
    legStart = (i) => begins[i] ?? 0;
    legTravel = (i) => team.legs[i]?.duration ?? 0;
    perVideoSecond = 1;
  }
  const add = (kind: MarkKind, value: number, length: number, leg: number, title: string, detail: string, label: string, extra: Partial<TimelineMark> = {}) => {
    const at = toShare(value);
    if (!(at >= -1e-9 && at <= 1 + 1e-9)) return;
    marks.push({ kind, band: BANDS[kind], at: Math.max(0, at), span: Math.max(0, Math.min(1 - at, toShare(value + length) - at)), team: t, leg, time: toVideo(value), title, detail, label, ...extra });
  };
  /** The leg (and the place within it, in track units) a share of a run's travel falls in. */
  const inRun = (run: { first: number; last: number }, share: number) => {
    let travel = 0;
    for (let k = run.first; k <= run.last; k += 1) travel += legTravel(k);
    let within = share * travel;
    let k = run.first;
    if (!clock) {
      while (k < run.last && within >= legTravel(k)) { within -= legTravel(k); k += 1; }
      return { leg: k, value: legStart(k) + within, travel };
    }
    // On the trip clock a run is one stretch from its first departure to its last arrival.
    const value = legStart(run.first) + share * (clock[run.last].arrive - clock[run.first].depart);
    while (k < run.last && value >= clock[k].arrive) k += 1;
    return { leg: k, value, travel: clock[run.last].arrive - clock[run.first].depart };
  };
  const legAt = (value: number) => {
    let found = 0;
    team.legs.forEach((_, i) => { if (legStart(i) <= value + 1e-9) found = i; });
    return found;
  };
  const when = (value: number) => { const time = toVideo(value); return time === null ? "" : videoClock(time); };

  // The marker: pauses at stops, waits on the way, waiting on the trip clock, events.
  team.legs.forEach((leg, i) => {
    const to = place(project, team.stopIds[i + 1]);
    const arrive = legStart(i) + legTravel(i);
    if (!clock && leg.hold > 0) {
      const title = `Pause${to ? ` at ${to}` : ""} · ${secs(leg.hold)}`;
      add("pause", arrive, leg.hold, i, title, "The marker stands still at the stop", title);
    }
    const next = clock?.[i + 1];
    if (clock && next && next.depart > clock[i].arrive) {
      const minutes = Math.round(next.depart - clock[i].arrive);
      const title = `Waits${to ? ` at ${to}` : ""} · ${minutes} min`;
      add("clockwait", clock[i].arrive, next.depart - clock[i].arrive, i, title, `${formatClock(clock[i].arrive)} to ${formatClock(next.depart)}`, title);
    }
    if (leg.event) {
      const title = `Event: “${leg.event}”`;
      const detail = `On arrival${to ? ` in ${to}` : ""}${when(arrive) ? ` · ${when(arrive)}` : ""}`;
      add("event", arrive, 0, i, title, detail, `${title} · ${detail}`);
    }
  });
  runs.forEach((run, i) => {
    const lead = team.legs[run.first];
    if (i !== run.first || !lead.waits.length) return;
    const seconds = clock ? runSeconds(project, team, clock, i) : inRun(run, 0).travel;
    waitSpans(lead.waits, lead.easing, seconds).forEach((span, w) => {
      const wait = lead.waits[w];
      const from = inRun(run, span.start);
      const length = inRun(run, span.end).value - from.value;
      const title = `Waits ${secs(wait.seconds)} on the way${wait.note ? `: “${wait.note}”` : ""}`;
      const detail = `The video goes on${when(from.value) ? ` · ${when(from.value)}` : ""}`;
      add("wait", from.value, length, from.leg, title, detail, title, { index: w });
    });
  });

  // The camera: moves, detours and who it follows.
  for (const run of moveTimes(project, team)) {
    for (const { key, index, time } of run.moves) {
      const spot = inRun(run, time);
      const parts = [key.zoom !== null ? `zoom ${key.zoom} (${zoomName(key.zoom)})` : "", key.angle ? `tilt ${key.angle.pitch}°` : "", key.look ? `looks at ${key.look.name}` : ""].filter(Boolean);
      const title = `Camera move ${index + 1}`;
      const at = when(spot.value);
      const detail = [at ? `at ${at}` : "", parts.join(", ")].filter(Boolean).join(" · ");
      add("move", spot.value, 0, spot.leg, title, detail || "Changes how the camera follows", [title, detail].filter(Boolean).join(" · "), { index });
    }
  }
  runs.forEach((run, i) => {
    const lead = team.legs[run.first];
    if (i !== run.first || !lead.cameraStops.length) return;
    const seconds = clock ? runSeconds(project, team, clock, i) : inRun(run, 0).travel;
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
      const at = when(spot.value);
      const detail = `Stays ${secs(stop.hold)} · back on the route in ${secs(back)}${at ? ` · starts ${at}` : ""}`;
      const label = `Camera detour · ${what}${kind === "zoom" ? "" : ` · ${secs(stop.hold)}`}, back in ${secs(back)}`;
      add(kind, spot.value, window * perVideoSecond, spot.leg, title, detail, label, { index, flyIn: stop.flyIn / window, flyOut: back / window });
    });
  });
  for (const item of project.video.switches) {
    const value = fromVideo(item.at);
    if (value === null) continue;
    const who = item.follow === "all" ? null : project.teams.find((other) => other.id === item.follow);
    if (item.follow !== "all" && !who) continue;
    const label = `From ${videoClock(item.at, true)} the camera ${who ? `follows ${who.name}` : "shows every team"}`;
    add("follow", value, 0, legAt(value), who ? `Camera follows ${who.name}` : "Camera shows every team", `From ${videoClock(item.at, true)}`, label);
  }

  // Points, in the video's time (they sit at a share of a leg's travel).
  const hasPoints = project.video.points && team.legs.some((leg) => leg.points.length);
  const line = hasPoints ? timeline() : null;
  if (line) {
    for (const award of timedAwards(project, line)) {
      if (award.team !== t) continue;
      const value = fromVideo(award.time);
      if (value === null) continue;
      const to = place(project, team.stopIds[award.leg + 1]);
      const title = `${team.name} ${signed(award.value)}${award.note ? ` · “${award.note}”` : ""}`;
      const where = award.at >= 1 ? `On arrival${to ? ` in ${to}` : ""}` : `On the way${to ? ` to ${to}` : ""}`;
      const detail = `${where} · ${videoClock(award.time)}`;
      add("points", value, 0, award.leg, title, detail, `${title} · ${detail}`, { value: signed(award.value) });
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
