import type { Timeline } from "../model/clock";
import { buildTimeline } from "../model/clock";
import { cameraTeam, insertKey, moveSpot, waitSpot, type MoveSpot, type WaitSpot } from "../model/cameraKeys";
import { insertStop, newOrbit, replaceShot, STOP_FLY, STOP_HOLD, stopSpot, timedStops, ZOOM_STOP, type StopSpot } from "../model/cameraStops";
import { followAt, tidySwitches } from "../model/follow";
import type { Part } from "../model/parts";
import type { PictureView } from "../model/playhead";
import { MAX_AWARDS, timedAwards } from "../model/points";
import { MAX_CAMERA_KEYS, stopById } from "../model/project";
import { syncRun } from "../model/runs";
import { notify, store } from "../model/store";
import type { CameraStop } from "../model/types";
import { editWaits, nextWait, waitTimes } from "../model/waits";
import { setStatus } from "../view/dom";
import type { IconName } from "../view/icons";
import type { CardKind } from "../view/itemCard";

// What can be added at a moment of the video, and why not: camera moves, waits, detours, camera switches and
// points. "Add at 0:27.2" (computers, controller/addMenu.ts) and the Moment bar (phones, controller/player.ts)
// offer the same, with the same rules and the same words for what can't go there.

/** Camera moves, waits, detours or switches changed in the dock: the editor redraws its list. */
export const MOVES_EVENT = "camera-moves-changed";
const changed = () => { notify("look"); document.dispatchEvent(new Event(MOVES_EVENT)); };

export interface Now {
  /** Seconds of the previewed video or part, and of the whole video. */
  at: number;
  part: Part | null;
  time: number;
  /** What "Hold view" holds. */
  view: PictureView | null;
  /** The team whose leg was clicked on the map; without it the one whose camera shows. */
  team?: number;
}

/** What was added (or is there already): the panel shows its card. */
export interface Item {
  team: number;
  leg: number;
  kind: CardKind;
  index: number;
  /** The moment to show it at, in seconds of the whole video. */
  time: number;
  /** Said once, e.g. that the leg's camera moves were carried over. */
  note?: string;
}

export interface Add {
  icon: IconName;
  /** On the Moment bar's button and in the menu, with its line. */
  words: string;
  label: string;
  detail: string;
  title: string;
  class: string;
  run(): Item | null;
}
export interface Offer<Spot = never> { spot?: Spot; adds: Add[]; why?: string }

const timelineNow = () => buildTimeline(store.project, store.routes, store.paths);
/** The team whose camera shows then: what is added goes on its leg. */
const shownTeam = (now: Now) => now.team ?? cameraTeam(store.project, store.activeTeam, now.time);

/** Whether the moment is in the opening or ending ("intro" / "outro"), or null. */
export function phaseOf({ at, part }: Now): "intro" | "outro" | null {
  let phase = timelineNow().phase(at);
  if (part) phase = { intro: part.intro && at < part.intro ? 1 : null, outro: part.outro && at > part.intro + part.end - part.start ? 1 : null };
  return phase.intro !== null ? "intro" : phase.outro !== null ? "outro" : null;
}

/** The moment in words: "Team Red · leg 1 · 50 %", "Opening", "Team Red · waits at Salzburg Hbf". */
export function whereOf(now: Now): string {
  const { project } = store;
  const phase = phaseOf(now);
  if (phase) return phase === "intro" ? "Opening" : "Ending";
  const t = shownTeam(now);
  const team = project.teams[t];
  if (!team?.legs.length) return "";
  const who = project.teams.length > 1 ? `${team.name} · ` : "";
  const { moment, waiting } = timelineNow().team(t, now.time);
  if (moment.pause !== undefined || waiting !== null) {
    const stopId = team.stopIds[moment.legT > 0 || moment.pause !== undefined ? moment.legIndex + 1 : moment.legIndex];
    const name = stopById(project, stopId)?.name;
    return `${who}${name ? `waits at ${name}` : "waits"}`;
  }
  return `${who}leg ${moment.legIndex + 1} · ${Math.round(Math.max(0, Math.min(1, moment.legT)) * 100)} %`;
}

/** Why there can't be a camera move, the way to add one, or (`spot.key`) the move that is there. */
export function moveOffer(now: Now): Offer<Extract<MoveSpot, { ok: true }>> {
  const { teams } = store.project;
  const seen = now.team === undefined ? null : cameraTeam(store.project, now.team, now.time);
  if (seen !== null && seen !== now.team) return { adds: [], why: `The camera follows ${teams[seen].name} then: a camera move of ${teams[now.team!].name} wouldn't show.` };
  const spot = moveSpot(store.project, timelineNow(), now.at, now.part, shownTeam(now), store.routes);
  if (!spot.ok) return { adds: [], why: spot.reason };
  if (spot.key) return { spot, adds: [] };
  const team = store.project.teams[spot.team];
  const leg = team.legs[spot.leg];
  if (leg.keys.length >= MAX_CAMERA_KEYS) return { adds: [], why: `Leg ${spot.leg + 1} already has ${MAX_CAMERA_KEYS} camera moves.` };
  return { spot, adds: [{
    icon: "videocam", words: "Camera move", label: "Camera move", detail: "Keeps the video's zoom until you change it",
    title: "Add a camera move here: it keeps the zoom you see; change it once added", class: "move-add",
    run() {
      // The new move keeps the zoom on screen, so nothing jumps.
      const before = [...leg.keys].reverse().find((candidate) => candidate.at < spot.at);
      const key = insertKey(leg, spot.at, { zoom: Math.round(spot.zoom * 2) / 2, angle: null, look: before?.look ?? null }, 0.01);
      if (!key) return null;
      syncRun(store.project, team, spot.leg);
      changed();
      return { team: spot.team, leg: spot.leg, kind: "move", index: leg.keys.indexOf(key), time: now.time };
    },
  }] };
}

/** Why there can't be a wait, the way to add one, or (`spot.inWait`) the wait the marker stands in. */
export function waitOffer(now: Now): Offer<Extract<WaitSpot, { ok: true }>> {
  const spot = waitSpot(store.project, timelineNow(), now.at, now.part, shownTeam(now));
  if (!spot.ok) return { adds: [], why: spot.reason };
  if (spot.inWait !== null) return { spot, adds: [] };
  const team = store.project.teams[spot.team];
  const leg = team.legs[spot.leg];
  const { seconds } = nextWait;
  const who = store.project.teams.length > 1 ? team.name : "the marker";
  return { spot, adds: [{
    icon: "hourglass_empty", words: `Wait ${seconds} s`, label: `Wait ${seconds} s`, detail: "The marker stops here; the leg keeps its length",
    title: `Stop ${who} here for ${seconds} s; change the length once added`, class: "wait-add",
    run() {
      const carried = editWaits(leg, (waits) => { waits.push({ at: spot.at, seconds, note: "" }); }, spot.seconds);
      syncRun(store.project, team, spot.leg);
      changed();
      // The waits are squeezed into the leg's time, so the marker reaches this place at another moment now:
      // the item is where the new wait starts.
      const index = leg.waits.findIndex((wait) => wait.at === spot.at);
      const start = waitTimes(store.project, timelineNow(), spot.team, spot.leg)[index]?.start;
      return { team: spot.team, leg: spot.leg, kind: "wait", index, time: start === undefined ? now.time : start + 0.02,
        note: carried ? "The leg's camera moves now count in its time, so they stayed where the marker is." : undefined };
    },
  }] };
}

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;

/** The camera detours a moment can have, why not, or (`spot.inStop`) the detour that is on. */
export function detourOffer(now: Now): Offer<Extract<StopSpot, { ok: true }>> {
  const { project } = store;
  const spot = stopSpot(project, timelineNow(), now.at, now.part, shownTeam(now));
  if (!spot.ok) return { adds: [], why: spot.reason };
  if (spot.inStop) return { spot, adds: [] };
  const team = project.teams[spot.team];
  const leg = team.legs[spot.leg];
  const add = (stop: CameraStop): Item | null => {
    const added = insertStop(leg, stop);
    if (!added) return null;
    syncRun(project, team, spot.leg);
    changed();
    const index = leg.cameraStops.indexOf(added);
    // Shown while it holds, so its view is on screen.
    const timed = timedStops(project, timelineNow()).find((other) => other.team === spot.team && other.leg === spot.leg && other.index === index);
    return { team: spot.team, leg: spot.leg, kind: "detour", index, time: timed ? timed.start + timed.flyIn + 0.02 : now.time };
  };
  const followsOne = project.teams.length < 2 || project.teams.some((other) => other.id === followAt(project.video, now.time).to);
  const { pause } = spot;
  const { view } = now;
  const flat = project.video.view3d.mode === "2d";
  // Zooming on the marker and circling need the camera on one team: hidden otherwise, the reason says why.
  const notes = [
    ...(followsOne ? [] : [pause !== null ? "Zoom in and Circle need one team in view: choose it in Follow." : "Zoom in needs one team in view: choose it in Follow."]),
    ...(followsOne && pause !== null && flat ? ["Flat video: the camera pushes in instead of circling."] : []),
  ];
  const adds: Add[] = [];
  if (view) adds.push({
    icon: "alt_route", words: "Hold view", label: "Hold this view", detail: `The camera goes to what you see for ${STOP_HOLD} s, then back`,
    title: `Camera detour: hold this view for ${STOP_HOLD} s, then back to the route`, class: "stop-hold",
    run: () => add({ at: spot.at, hold: STOP_HOLD, flyIn: STOP_FLY, flyOut: STOP_FLY,
      view: { look: "place", center: [round(view.center[0], 6), round(view.center[1], 6)], zoom: round(view.zoom, 2), pitch: round(view.pitch, 1), bearing: round(view.bearing, 1) } }),
  });
  if (followsOne) adds.push({
    icon: "zoom_in", words: "Zoom in", label: "Zoom in", detail: `Closer to the marker for ${ZOOM_STOP.hold} s, then back`,
    title: `Camera detour: zoom in on the marker for a moment (${ZOOM_STOP.hold} s), then back`, class: "stop-zoom",
    run: () => add({ at: spot.at, hold: ZOOM_STOP.hold, flyIn: STOP_FLY, flyOut: STOP_FLY, view: { look: "marker", zoomBy: ZOOM_STOP.by } }),
  });
  // Only while the marker waits at a stop: the camera circles it, starting on arrival.
  if (followsOne && pause !== null) adds.push({
    icon: "360", words: "Circle", label: "Circle the stop", detail: "While the marker waits here, then back",
    title: "Camera detour: circle the stop while the marker waits, then fly back", class: "stop-orbit",
    run() {
      // A camera step in the same pause would play under the circle: the circle replaces it.
      const replaced = replaceShot(project, team, spot.leg);
      const item = add(newOrbit(project.video.view3d.mode, pause, spot.endsVideo));
      if (replaced) setStatus(`The camera now circles the stop: it replaced the camera step (${replaced}).`, true);
      return item;
    },
  });
  return { spot, adds, why: notes.join(" ") || undefined };
}

/** Who the camera follows at a moment, and the switch that is there (null: none yet); null with one team. */
export function followHere(now: Now) {
  const { teams, video } = store.project;
  if (teams.length < 2) return null;
  const here = video.switches.find((item) => Math.abs(item.at - now.time) < 0.3) ?? null;
  return { here, current: here ? here.follow : followAt(video, now.time).to };
}
/** From this moment the camera follows another team or everyone; the switch that is there changes. */
export function followFrom(now: Now, follow: string) {
  const { video } = store.project;
  const here = followHere(now)?.here;
  if (here) here.follow = follow;
  else video.switches.push({ at: Math.round(now.time * 10) / 10, follow });
  tidySwitches(video);
  changed();
}
export function dropSwitch(now: Now) {
  const { video } = store.project;
  const here = followHere(now)?.here;
  if (!here) return;
  video.switches.splice(video.switches.indexOf(here), 1);
  tidySwitches(video);
  changed();
}

/** The team that gets points (the one chosen last, else the one the camera follows), where on its way, and its points here. */
export function pointsHere(now: Now, wanted: string) {
  const { teams, video } = store.project;
  if (!video.points || teams.length < 2) return null;
  const racing = teams.filter((team) => team.legs.length);
  const id = racing.some((team) => team.id === wanted) ? wanted : (racing.find((team) => team.id === followAt(video, now.time).to) ?? racing[0])?.id;
  const t = teams.findIndex((team) => team.id === id);
  if (t < 0) return null;
  const timeline: Timeline = timelineNow();
  const { moment } = timeline.team(t, now.time);
  const index = Math.min(moment.legIndex, teams[t].legs.length - 1);
  const leg = teams[t].legs[index];
  return {
    team: teams[t], racing, index, full: leg.points.length >= MAX_AWARDS,
    /** "Points: not during the opening or ending." */
    why: phaseOf(now) ? "Points: not during the opening or ending." : undefined,
    here: timedAwards(store.project, timeline).filter((award) => award.team === t && Math.abs(award.time - now.time) < 0.3),
    give(value: number, note: string) {
      if (!value) return;
      leg.points.push({ at: Math.round(Math.max(0, Math.min(1, moment.legT)) * 100) / 100, value, note: note.trim() });
      leg.points.sort((a, b) => a.at - b.at);
      changed();
    },
    remove(award: { leg: number; at: number; value: number; note: string }) {
      const list = teams[t].legs[award.leg].points;
      const at = list.findIndex((item) => item.at === award.at && item.value === award.value && item.note === award.note);
      if (at >= 0) list.splice(at, 1);
      changed();
    },
  };
}

/** Every reason something can't be added, each said once. */
export function reasons(now: Now, move: Offer<unknown>, wait: Offer<unknown>, detour: Offer<unknown>, points?: string): string {
  // The opening and ending: every kind but the follow switch says the same.
  if (phaseOf(now)) return "Camera moves, waits, detours and points go where a marker travels, not during the opening or ending.";
  // A camera move and a wait that can't be here for the same reason (a pause) say it once.
  const same = move.why && wait.why && move.why.replace("a camera move", "a wait") === wait.why;
  const list = [...(same ? [move.why!.replace("a camera move", "a camera move or a wait")] : [move.why, wait.why]), detour.why, points];
  return [...new Set(list.filter(Boolean))].join(" ");
}
