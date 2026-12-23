import { formatClock, type Timeline } from "../model/clock";
import { followAt } from "../model/follow";
import { legMode, legZoom, zoomAlong } from "../model/camera";
import { moveSpan } from "../model/cameraKeys";
import { pace } from "../model/cameraTracks";
import { zoomName } from "../model/cameraPresets";
import { lookChangeOf, lookWords } from "../model/looks";
import { itemMoments } from "../model/itemMoment";
import { stopById } from "../model/project";
import type { Route } from "../model/Route";
import { legRuns } from "../model/runs";
import { eventLength, photosLength } from "../model/timeline";
import { legSpans, markGrips, type MarkItem, type TimedItem } from "../model/timelineEdit";
import type { CameraKey, Project } from "../model/types";
import { runSeconds, waitTimes } from "../model/waits";
import { ORBIT_TURN, orbitMotion } from "../model/cameraStops";
import type { ItemKind } from "./itemCard";
import { DETOUR_KINDS, legTimesText, secs, timelineMarks, videoClock, type MarkKind, type TimelineMark } from "./timelineMarks";

// What happens on one leg, as plain data for the close-up: every item of the marker, the camera and the screen
// with its seconds in the video, in lanes, and what can be dragged of it. No DOM and no pixels here. What a drag
// writes is in model/timelineEdit.ts.

export type LaneName = "marker" | "looks" | "camera" | "moves" | "detours" | "screen";
/** `travel`: the marker on its way between waits, `with`: who the camera is with from the video's start (neither is an item to pick). */
export type LegItemKind = "travel" | "with" | "caption" | "photos" | Extract<MarkKind, "wait" | "pause" | "clockwait" | "move" | "hold" | "zoom" | "circle" | "event" | "follow" | "look">;

export interface LegItem {
  /** Stable while the leg keeps its items: "move:0". */
  id: string;
  kind: LegItemKind;
  /** The card (or field) of the panel it belongs to: a wait's caption is the wait's. None for travelling. */
  pick: { kind: ItemKind; index: number } | null;
  /** Seconds of the whole video; the end can lie after the close-up's. */
  start: number;
  end: number;
  /** A click moves the play head here: where the item can be seen (a detour: once it is there). */
  show: number;
  /** A detour's flights, in seconds. */
  flyIn?: number;
  flyOut?: number;
  /** A move without a length of its own: it takes the stretch since the move before. */
  auto?: boolean;
  /** It doesn't play in this video (e.g. the camera is with another team then). */
  idle?: boolean;
  /** Where it is stored: a share of the way, or of the leg's time (a move on a leg with waits). */
  at?: number;
  /** A camera switch: the colour of the team it goes to (none: everyone). */
  color?: string;
  /** What a drag of it changes: a wait, a move or a detour its place, and with its `grips` its length; a camera switch or a map look its moment; a pause only its length. */
  drag?: TimedItem;
  grips?: ("start" | "end")[];
  /** On the item ("zoom 7 · 2 s") and in full (tooltip, screen readers). */
  text: string;
  title: string;
}

export interface Lane { name: LaneName; label: string; /** Items that overlap go into rows of their own. */ rows: LegItem[][] }

export interface LegView {
  team: number;
  /** The leg as the viewer sees it: a run of legs joined at bend points is one. */
  first: number;
  last: number;
  icon: string;
  title: string;
  /** "0:21.0–0:32.5 · travels 7.5 s, pause 4 s"; on the trip clock without the times. */
  says: string;
  /** Trip clock: "~09:00 → 12:10". */
  times: string | null;
  /** Its place among the team's legs, runs counted once. */
  number: number;
  count: number;
  /** When it starts, arrives and is over (its pause included), and where the close-up ends: later when an item goes on. */
  start: number;
  arrive: number;
  until: number;
  end: number;
  lanes: Lane[];
  /** The zoom the leg's camera asks for over its time (shares of the close-up), when it has moves. */
  zoom: { at: number; zoom: number }[];
}

/** The part of the close-up (0..1) a second of the video is at, and the way back. */
export const shareOf = (view: Pick<LegView, "start" | "end">, time: number) => (time - view.start) / (view.end - view.start);
export const timeAt = (view: Pick<LegView, "start" | "end">, share: number) => view.start + share * (view.end - view.start);

const LANES: Record<LaneName, string> = { marker: "Marker", looks: "Map look", camera: "Camera with", moves: "Moves", detours: "Detours", screen: "On screen" };
/** An item that goes on after the leg may show this much of the time after it (seconds, and share of the leg). */
const AFTER = { seconds: 3, share: 0.5 };
/** Room after a pause, so its end can be dragged on (seconds at least, and share of the leg). */
const PAUSE_ROOM = { seconds: 1, share: 0.1 };
/** Points of the zoom line. */
const ZOOM_STEPS = 60;

/** First row in which an item starts after the one before it ended. */
export function stack(items: LegItem[]): LegItem[][] {
  const rows: LegItem[][] = [];
  for (const item of [...items].sort((a, b) => a.start - b.start || a.end - b.end)) {
    const row = rows.find((candidate) => candidate[candidate.length - 1].end <= item.start + 1e-6);
    if (row) row.push(item);
    else rows.push([item]);
  }
  return rows;
}

const place = (project: Project, stopId: string | undefined) => (stopId ? stopById(project, stopId)?.name.split(",")[0].trim() ?? "" : "");

function moveWords(key: CameraKey) {
  const does = key.zoom !== null ? `zoom ${key.zoom}` : key.look ? `looks at ${key.look.name}` : key.angle ? `tilt ${key.angle.pitch}°` : "follows the marker";
  return `${does} · ${key.seconds ? secs(key.seconds) : "auto"}`;
}

/** Whether there is something to say about who the camera is with on a team's legs: it changes, or it is another team all along. */
const cameraLane = ({ teams, video }: Project, t: number) => teams.length > 1 && (video.switches.length > 0 || (video.follow !== "all" && video.follow !== teams[t].id));

/** How many lanes the team's legs need at most: the close-up keeps room for them, so the picture above keeps its size from leg to leg. */
export function laneCount(project: Project, t: number): number {
  const team = project.teams[t];
  if (!team) return 0;
  const { legs } = team;
  const screen = legs.some((leg) => leg.event || leg.waits.some((wait) => wait.note))
    || team.stopIds.slice(1).some((id) => { const stop = stopById(project, id); return Boolean(stop?.showMarker && stop.photos.length); });
  return 1 + [project.video.lookMoments.length > 0, cameraLane(project, t), legs.some((leg) => leg.keys.length && legMode(leg, { camera: project.video.camera }) === "follow"), legs.some((leg) => leg.cameraStops.length), screen].filter(Boolean).length;
}

/** Everything on leg `index` of team `t` (on the whole run it is part of), or null without such a leg. `shown`: the seconds the close-up keeps showing while something in it is dragged; `known`: the team's marks, when several legs are asked for at once (the map, which has no zoom line). */
export function legView(project: Project, timeline: Timeline, routes: Route[], t: number, index: number, shown?: number, known?: TimelineMark[]): LegView | null {
  const team = project.teams[t];
  const run = team ? legRuns(project, team)[index] : null;
  if (!run || !timeline.duration) return null;
  const lead = team.legs[run.first];
  const spans = legSpans(project, timeline, t);
  const [start, arrive, until] = [spans[run.first].start, spans[run.last].arrive, spans[run.last].until];
  const clock = timeline.schedules?.[t] ?? null;
  const seconds = runSeconds(project, team, clock, run.first);
  const moments = itemMoments(project, timeline, t, run.first);
  const marks = (known ?? timelineMarks(project, t, timeline)).filter((mark) => mark.leg >= run.first && mark.leg <= run.last);
  const to = place(project, team.stopIds[run.last + 1]);
  /** A wait, move or detour can be dragged, also on the trip clock. */
  const dragged = (kind: MarkItem["kind"], k: number, at: number) => {
    const drag: MarkItem = { kind, team: t, leg: run.first, index: k };
    return { at, drag, grips: markGrips(project, drag) };
  };

  const marker: LegItem[] = [];
  const waits = waitTimes(project, timeline, t, run.first);
  let from = start;
  [...waits, null].forEach((wait, k) => {
    const end = wait?.start ?? arrive;
    if (end > from + 1e-6) marker.push({ id: `travel:${k}`, kind: "travel", pick: null, start: from, end, show: from, text: "travels", title: `Travels ${secs(end - from)}` });
    if (!wait) return;
    const { note, at } = lead.waits[k];
    // As long as it really is: waits that take too much of the leg are shortened.
    const length = wait.end - wait.start;
    marker.push({ ...dragged("wait", k, at), id: `wait:${k}`, kind: "wait", pick: { kind: "wait", index: k }, start: wait.start, end: wait.end, show: wait.start + 0.02,
      text: `wait ${secs(length)}`, title: `Waits ${secs(length)} on the way${note ? `: “${note}”` : ""}` });
    from = wait.end;
  });
  for (const mark of marks.filter(({ kind }) => kind === "pause" || kind === "clockwait")) {
    marker.push({ id: `${mark.kind}:0`, kind: mark.kind as LegItemKind, pick: { kind: "pause", index: 0 }, start: arrive, end: until, show: arrive,
      ...(mark.kind === "pause" ? { drag: { kind: "pause" as const, team: t, leg: run.last }, grips: ["end" as const] } : {}),
      text: mark.kind === "pause" ? `pause ${secs(until - arrive)}` : "waits", title: mark.title });
  }

  const moves: LegItem[] = legMode(lead, { camera: project.video.camera }) !== "follow" ? [] : lead.keys.map((key, k) => {
    const span = moveSpan(lead, key, seconds);
    return { ...dragged("move", k, key.at), id: `move:${k}`, kind: "move" as const, pick: { kind: "move" as const, index: k }, start: start + span.from * seconds, end: start + span.to * seconds,
      show: moments.moves[k] ?? start + span.at * seconds, auto: !key.seconds, idle: moments.moves[k] == null,
      text: moveWords(key), title: marks.find((mark) => mark.kind === "move" && mark.index === k)?.label ?? `Camera move ${k + 1}` };
  });

  const detours: LegItem[] = marks.filter(({ kind }) => DETOUR_KINDS.includes(kind)).map((mark) => {
    const k = mark.index!;
    const { view, hold, flyIn } = lead.cameraStops[k];
    const window = mark.length;
    const motion = orbitMotion(project.video.view3d.mode, view, hold);
    const text = mark.kind === "zoom" ? `zooms ${(view.zoomBy ?? 0) < 0 ? "out" : "in"}` : mark.kind === "hold" ? view.name || "a view"
      : motion.flat ? "pushes in" : `circles ${Math.abs(Math.round(motion.turn || ORBIT_TURN))}°`;
    return { ...dragged("detour", k, lead.cameraStops[k].at), id: `detour:${k}`, kind: mark.kind as LegItemKind, pick: { kind: "detour" as const, index: k }, start: mark.time, end: mark.time + window,
      show: moments.detours[k] ?? mark.time, flyIn, flyOut: window - flyIn - hold, idle: moments.detours[k] == null, text, title: mark.label };
  });

  // On the screen: the event and the photos on arrival, and the captions of waits.
  const screen: LegItem[] = [];
  const hold = until - arrive;
  const { event } = team.legs[run.last];
  if (event) screen.push({ id: "event:0", kind: "event", pick: { kind: "event", index: 0 }, start: arrive, end: arrive + eventLength(hold), show: arrive + 0.5, text: `“${event}”`, title: `Event on arrival: “${event}”` });
  waits.forEach((wait, k) => {
    const { note } = lead.waits[k];
    if (note) screen.push({ id: `caption:${k}`, kind: "caption", pick: { kind: "wait", index: k }, start: wait.start, end: wait.start + eventLength(wait.end - wait.start), show: wait.start + 0.5, text: `“${note}”`, title: `Caption while the marker waits: “${note}”` });
  });
  const stop = stopById(project, team.stopIds[run.last + 1]);
  if (stop?.showMarker && stop.photos.length) {
    const count = stop.photos.length;
    const words = count === 1 ? "1 photo" : `${count} photos`;
    screen.push({ id: "photos:0", kind: "photos", pick: { kind: "photos", index: 0 }, start: arrive, end: arrive + photosLength(project.video.photoSeconds, count, hold), show: arrive + 0.5, text: words, title: `${words} on arrival${to ? ` in ${to}` : ""}` });
  }

  const latest = Math.max(until, ...[...moves, ...detours, ...screen].map((item) => item.end));
  const usual = Math.min(latest, until + Math.max(AFTER.seconds, (until - start) * AFTER.share), Math.max(until, timeline.duration));
  const pauses = marker.some((item) => item.kind === "pause");
  const end = shown ? start + shown : pauses ? Math.max(usual, until + Math.max(PAUSE_ROOM.seconds, (until - start) * PAUSE_ROOM.share)) : usual;
  const lanes = ([["marker", marker], ["looks", looks()], ["camera", cameraLane(project, t) ? cameraWith() : []], ["moves", moves], ["detours", detours], ["screen", screen]] as const)
    .filter(([, items]) => items.length)
    .map(([name, items]) => ({ name, label: LANES[name], rows: stack(items) }));

  const leads = [...new Set(legRuns(project, team).map((other) => other.first))];
  const lengths = `travels ${secs(arrive - start)}${hold > 0.05 ? `, ${clock ? "then waits" : "pause"} ${secs(hold)}` : ""}`;
  return {
    team: t, first: run.first, last: run.last, icon: lead.icon, title: `${place(project, team.stopIds[run.first]) || "Start"} → ${to || "End"}`,
    says: clock ? lengths : `${videoClock(start, true)}–${videoClock(until, true)} · ${lengths}`,
    times: clock ? legTimesText(clock, run.first, run.last) : null,
    number: leads.indexOf(run.first) + 1, count: leads.length, start, arrive, until, end, lanes,
    zoom: !known && moves.length ? zoomLine() : [],
  };

  /** Who the camera is with while the leg shows: from the switch before it on, then each switch. The switches are the video's own; visits for news come on top. */
  function cameraWith(): LegItem[] {
    const { switches, follow } = project.video;
    const sorted = switches.map((item, index) => ({ at: item.at, index })).sort((a, b) => a.at - b.at);
    return [{ at: 0, index: -1 }, ...sorted].flatMap(({ at, index }, k, list): LegItem[] => {
      const over = Math.min(end, list[k + 1]?.at ?? Infinity);
      // One that is dragged out of the close-up stays, or there would be nothing to hold.
      if (over <= start + 1e-6 || at >= end - 1e-6) return [];
      const id = index < 0 ? follow : switches[index].follow;
      const who = project.teams.find((other) => other.id === id);
      const name = who?.name ?? "everyone";
      const away = who && who !== team ? `: the camera moves and detours of ${team.name} don't play` : "";
      const base = { start: Math.max(at, start), end: over, color: who?.color, text: who?.name ?? "Everyone", idle: false };
      if (index < 0) return [{ ...base, id: "with:0", kind: "with", pick: null, show: at, title: `Camera is with ${name} from the start of the video${away}` }];
      // It is moved where it happens; before the leg it can only be picked.
      const drag = { kind: "follow" as const, index };
      return [{ ...base, id: `follow:${index}`, kind: "follow", pick: { kind: "follow", index }, show: at, ...(at >= start - 1e-6 || shown ? { drag, grips: [] } : {}),
        title: `Camera is with ${name} from ${videoClock(at, true)}${away}` }];
    });
  }

  /** The looks of moments that hold while the leg shows: from the one before it on. Without any the legs' own looks show. */
  function looks(): LegItem[] {
    const moments = project.video.lookMoments;
    return moments.flatMap((item, index): LegItem[] => {
      const over = Math.min(end, moments[index + 1]?.at ?? Infinity);
      if (over <= start + 1e-6 || item.at >= end - 1e-6) return [];
      const text = lookWords(project, item.look);
      return [{ id: `look:${index}`, kind: "look", pick: { kind: "look", index }, start: Math.max(item.at, start), end: over,
        show: Math.min(over, item.at + lookChangeOf(item, project.video).seconds) + 0.02, text,
        // Like a camera switch it is moved where it happens; before the leg it can only be picked.
        ...(item.at >= start - 1e-6 || shown ? { drag: { kind: "look" as const, index }, grips: [] } : {}),
        title: item.look === null ? `Back to the legs' looks from ${videoClock(item.at, true)}` : `Map look ${text} from ${videoClock(item.at, true)}` }];
    });
  }

  /** What the moves (and a zoom at the leg's end) make of the leg's zoom, as the camera works it out. */
  function zoomLine() {
    const base = routes[t] && !routes[t].isEmpty ? legZoom(lead, { camera: project.video.camera }, routes[t], run!) : lead.zoom ?? project.video.camera.zoom ?? 6;
    const share = (time: number) => (time - start) / (end - start);
    const line = Array.from({ length: ZOOM_STEPS + 1 }, (_, k) => {
      // Just before the arrival: at it the next leg's camera can be on already.
      const time = start + (k / ZOOM_STEPS) * (arrive - start) * 0.9999;
      const now = timeline.team(t, time).moment.run;
      const how = pace(lead, project.video.camera, now?.raw !== undefined && now.seconds ? { raw: now.raw, seconds: now.seconds } : undefined);
      return { at: share(start + (k / ZOOM_STEPS) * (arrive - start)), zoom: zoomAlong(lead, now?.t ?? 0, base, how) };
    });
    return until > arrive ? [...line, { at: share(until), zoom: line[line.length - 1].zoom }] : line;
  }
}

/** "zoom 9 → 7" for the line's tooltip. */
export const zoomWords = (view: LegView) => {
  const ends = [view.zoom[0], view.zoom[view.zoom.length - 1]].map(({ zoom }) => Math.round(zoom * 2) / 2);
  return ends[0] === ends[1] ? `Zoom ${ends[0]} (${zoomName(ends[0])})` : `Zoom ${ends[0]} (${zoomName(ends[0])}) to ${ends[1]} (${zoomName(ends[1])})`;
};

/** The item of a drag in a view ("move:0"). */
export const itemOf = (view: LegView | null, item: TimedItem) =>
  view?.lanes.flatMap((lane) => lane.rows.flat()).find(({ id }) => id === `${item.kind}:${"index" in item ? item.index : 0}`) ?? null;
/** Seconds the marker is on its way. */
const wayOf = (view: LegView) => view.lanes.flatMap((lane) => lane.rows.flat()).filter(({ kind }) => kind === "travel").reduce((sum, { start, end }) => sum + end - start, 0);

/**
 * What a drag (or an arrow key) does, in words: "Lunch 3.5 s · the way takes 4 s instead of 5.5 s", "Move 1 at 0:23.5 · 42 % of the way".
 * `before`: the leg as it was. Times are the play head's: of the day on the trip clock.
 */
export function dragWords(project: Project, timeline: Timeline, view: LegView, before: LegView, item: TimedItem, part: "place" | "length"): { main: string; rest: string } {
  const now = itemOf(view, item);
  if (!now) return { main: item.kind === "pause" ? "No pause" : "", rest: "" };
  const time = (at: number) => { const minutes = timeline.clockAt(at); return minutes === null ? videoClock(at, true) : formatClock(minutes % 1440); };
  const length = now.end - now.start;
  if (item.kind === "follow") return { main: `Camera with ${now.text === "Everyone" ? "everyone" : now.text} from ${time(project.video.switches[item.index].at)}`, rest: "" };
  if (item.kind === "look") return { main: `${now.text} from ${time(project.video.lookMoments[item.index].at)}`, rest: "" };
  if (item.kind === "pause") return { main: `Pause ${secs(length)}`, rest: `video ${videoClock(timeline.duration, true)}` };
  const lead = project.teams[view.team].legs[view.first];
  const number = "index" in item ? item.index : 0;
  const name = item.kind === "wait" ? lead.waits[number].note || `Wait ${number + 1}` : `${item.kind === "move" ? "Move" : "Detour"} ${number + 1}`;
  if (part === "length") {
    if (item.kind === "wait") return { main: `${name} ${secs(length)}`, rest: `the way takes ${secs(wayOf(view))} instead of ${secs(wayOf(before))}` };
    return item.kind === "move" ? { main: `${name} takes ${secs(length)}`, rest: "" } : { main: `${name} stays ${secs(length - (now.flyIn ?? 0) - (now.flyOut ?? 0))}`, rest: "" };
  }
  const share = `${Math.round((now.at ?? 0) * 100)}\u00a0% of the ${item.kind === "move" && lead.waits.length ? "time" : "way"}`;
  if (item.kind === "move") return { main: `${name} at ${time(now.show)}`, rest: share };
  return (now.at ?? 0) >= 1 ? { main: `${name} on arrival`, rest: time(now.start) } : { main: `${name} from ${time(now.start)}`, rest: share };
}

/** The same for a screen reader after an arrow key: `moved` is false at the end of the item's range. */
export const spokenWords = ({ main, rest }: { main: string; rest: string }, moved: boolean) => `${main}${rest ? `, ${rest}` : ""}${moved ? "" : ": it can't go further"}`;
