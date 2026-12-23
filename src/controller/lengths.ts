import { buildTimeline, type Timeline } from "../model/clock";
import { setDraft } from "../model/draft";
import { playhead } from "../model/playhead";
import type { Change } from "../model/store";
import { store } from "../model/store";
import { dragLength, dragPlace, edgeTime, gripPull, hasLength, hasMark, hasSwitch, isMark, isSwitch, lengthOf, lengthRange, lengthSnaps, markEdge, markLength, markSnaps, placeOf, placeSnaps, setLength, setMarkLength, setPlace, setsOff, setSwitch,
  stepLength, stepPlace, switchPlace, switchSnaps, timingCopy, FINE_STEP, type LengthItem, type MarkItem, type Snap, type SwitchItem, type TimedItem } from "../model/timelineEdit";
import type { Project } from "../model/types";
import { MOST_WAITING } from "../model/waits";
import { $, dropNextClick } from "../view/dom";
import { settle } from "./history";
import { SEEK_EVENT } from "./player";

// Dragging on the timeline, and the same with the arrow keys: the length of a leg, a pause, the opening or the ending by
// its edge; in the close-up the place and the length of a wait, a camera move or a camera detour and the moment of a camera switch, on the map a place. A drag tries its value
// on a copy that the timeline and the video show (model/draft.ts). The project is written once, when the hand lets go:
// one undo step. Escape or a cancelled touch leaves the trip as it was.

/** An edge this close (px) to something it sticks to goes there; at most this many seconds. */
const STICK = 6;
const STICK_SECONDS = 0.6;
/** In the close-up and on the map a press that moves further than this (px) is a drag, not a click that picks the item. */
const DRAG = 3;

export interface LengthHooks {
  /** Draws the timeline (from the copy while there is one). */
  draw(): void;
  /** The project has a new length or place: show it everywhere and take it as an edit. */
  written(): void;
  /** Camera switches and map pictures of the copy at their places. */
  follow(copy: Project): void;
  /** An item on a leg or a camera switch was dragged: its card shows. */
  dropped(item: MarkItem | SwitchItem, where: Held["where"]): void;
}

export type Part = "place" | "length";
/** What the timeline shows while something is dragged. */
export interface Held {
  item: TimedItem;
  part: Part;
  /** Where it is dragged: the label is there. */
  where: "bar" | "closeup" | "map";
  /** Seconds: its length, or its place after the leg sets off. */
  value: number;
  /** What it sticks to, or why it goes no further. */
  what: string;
}
/** A press in the close-up: on an item, or on one of its edges. `seconds`: what `width` pixels show. */
export interface Press { item: TimedItem; part: Part; edge: "start" | "end" | null; width: number; seconds: number }

/** How far the hand moved the value from where it was (seconds), and how near something has to be to stick to it. Null: the hand says nothing now. */
export type Hand = (event: PointerEvent) => { moved: number; reach: number } | null;

interface Drag extends Held {
  /** The trip it is in: an undo or another file brings a new one. */
  project: Project;
  pointer: number;
  hand: Hand;
  /** Seconds the close-up shows. */
  window?: number;
  start: number;
  scale: number;
  snaps: Snap[];
  /** The play head before the drag. */
  before: number;
}

/** A hand that goes along the bar or the lanes from `x`: pixels for a second of the value (negative: it grows to the left). */
const sideways = (x: number, perSecond: number): Hand => (event) => ({ moved: (event.clientX - x) / perSecond, reach: Math.min(STICK_SECONDS, STICK / Math.abs(perSecond)) });

/** The value of an item as it is, and what a new one writes. `timeline`: the project's own. */
const rangeOf = (project: Project, timeline: Timeline, item: TimedItem, part: Part) => {
  if (isSwitch(item)) return switchPlace(project, timeline, item);
  if (!isMark(item)) return { value: lengthOf(project, item), ...lengthRange(project, item) };
  return part === "place" ? placeOf(project, timeline, item) : markLength(project, timeline, item);
};
const write = (project: Project, timeline: Timeline, { item, part }: Pick<Held, "item" | "part">, value: number) =>
  (isSwitch(item) ? setSwitch(project, timeline, item, value) : !isMark(item) ? setLength(project, item, value) : part === "place" ? setPlace(project, timeline, item, value) : setMarkLength(project, timeline, item, value));
const there = (project: Project, item: TimedItem) => (isSwitch(item) ? hasSwitch(project, item) : isMark(item) ? hasMark(project, item) : hasLength(project, item));

/** The moment the video shows meanwhile: the edge, or the item where it can be seen. */
function momentOf(project: Project, timeline: Timeline, { item, part }: Held): number {
  if (isSwitch(item)) return project.video.switches[item.index].at;
  if (!isMark(item)) return edgeTime(project, timeline, item);
  if (part === "length") return markEdge(project, timeline, item);
  const { flyIn = 0 } = item.kind === "detour" ? project.teams[item.team].legs[item.leg].cameraStops[item.index] : {};
  return setsOff(project, timeline, item) + placeOf(project, timeline, item).value + (item.kind === "move" ? 0 : flyIn + 0.02);
}

export function setupLengths(hooks: LengthHooks) {
  /** What holds the pointer: the bar's tracks, the close-up's, or the box of the items on the map. */
  let tracks = $("#timeline-tracks");
  let drag: Drag | null = null;
  const timelineOf = (project: Project) => buildTimeline(project, store.routes, store.paths);
  const seek = (time: number) => document.dispatchEvent(new CustomEvent(SEEK_EVENT, { detail: time }));

  /** The trip or the leg isn't there any more. */
  const gone = ({ project, item }: Drag) => project !== store.project || !there(store.project, item);

  /** The copy with the dragged value, on the timeline and in the video at the edge. */
  function show() {
    const held = drag!;
    const { item, value, scale } = held;
    const copy = timingCopy(store.project);
    write(copy, timelineOf(store.project), held, value);
    // A switch that is moved is where the hand puts it; the others stay, as nothing else changes its time.
    if (!isSwitch(item)) hooks.follow(copy);
    const timeline = timelineOf(copy);
    setDraft({ project: copy, scale, shift: item.kind === "ending" ? timeline.duration - scale : 0, window: held.window });
    hooks.draw();
    seek(momentOf(copy, timeline, held));
  }

  /** The value under the hand, `moved` seconds from where it was. */
  function valueAt({ item, part, snaps }: Drag, moved: number, reach: number, fine: boolean): { value: number; what: string } {
    const timeline = timelineOf(store.project);
    const options = { fine, snaps, reach };
    if (isSwitch(item)) {
      const next = dragPlace(switchPlace(store.project, timeline, item), moved, options);
      return { ...next, value: Math.round(next.value * 10) / 10 };
    }
    if (isMark(item) && part === "place") return dragPlace(placeOf(store.project, timeline, item), moved, options);
    const { value, ...range } = rangeOf(store.project, timeline, item, part);
    const next = dragLength(range, value, moved, options);
    // The one limit that nothing on the screen explains.
    const full = item.kind === "wait" && value + moved > range.max && next.value === range.max && range.max < 30;
    return full ? { ...next, what: `waits take at most ${MOST_WAITING * 100}\u00a0% of a leg` } : next;
  }

  function move(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointer) return;
    if (gone(drag)) return cancel();
    const hand = drag.hand(event);
    if (!hand) return;
    const next = valueAt(drag, hand.moved, hand.reach, event.altKey);
    if (next.value === drag.value && next.what === drag.what) return;
    Object.assign(drag, next);
    show();
  }

  function release() {
    tracks.closest(".timeline, .leg-closeup, .map-items")!.classList.remove("is-dragging");
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", drop);
    window.removeEventListener("pointercancel", lost);
    tracks.removeEventListener("lostpointercapture", released);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("keyup", onKey, true);
    const done = drag!;
    drag = null;
    if (tracks.hasPointerCapture(done.pointer)) tracks.releasePointerCapture(done.pointer);
    setDraft(null);
    return done;
  }

  /** Back to how it was. */
  function cancel() {
    const { before } = release();
    hooks.draw();
    seek(before);
  }
  function lost(event: PointerEvent) {
    if (drag && event.pointerId === drag.pointer) cancel();
  }
  /** Only the tracks' own capture counts: a finger is held by what it touched first, which loses it to the tracks as the drag begins. */
  function released(event: PointerEvent) {
    if (event.target === tracks) lost(event);
  }

  function drop(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointer) return;
    if (gone(drag) || Math.abs(drag.value - drag.start) < 1e-6) return cancel();
    const done = release();
    // One edit, of its own: an earlier one that still waits for its undo step gets it first.
    settle();
    if (write(store.project, timelineOf(store.project), done, done.value)) hooks.written();
    settle();
    if (isMark(done.item) || isSwitch(done.item)) hooks.dropped(done.item, done.where);
  }

  /** While the hand holds an edge, only Escape does something: no undo, no deleting under it. */
  function onKey(event: KeyboardEvent) {
    event.stopImmediatePropagation();
    event.preventDefault();
    if (event.key === "Escape" && event.type === "keydown") cancel();
  }

  function begin(on: HTMLElement, held: Omit<Held, "value" | "what">, event: PointerEvent, hand: Hand, shown?: number) {
    const timeline = timelineOf(store.project);
    const { item, part } = held;
    const { value } = rangeOf(store.project, timeline, item, part);
    const before = playhead.time;
    const snaps = isSwitch(item) ? switchSnaps(store.project, timeline, before) : !isMark(item) ? lengthSnaps(store.project, timeline, item, before) : part === "place" ? placeSnaps(store.project, timeline, item, before) : markSnaps(store.project, timeline, item, before);
    drag = { ...held, project: store.project, value, what: "", pointer: event.pointerId, hand, start: value, scale: timeline.duration, window: shown, snaps, before };
    tracks = on;
    if (held.where === "map") dropNextClick();
    // The handle is drawn again with every value: the tracks around it stay, so they hold the pointer.
    tracks.setPointerCapture(event.pointerId);
    tracks.closest(".timeline, .leg-closeup, .map-items")!.classList.add("is-dragging");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", drop);
    window.addEventListener("pointercancel", lost);
    tracks.addEventListener("lostpointercapture", released);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKey, true);
    show();
  }

  /** A press is a drag once the hand has gone further than a few pixels; until then it is a click. */
  function onceMoved(event: PointerEvent, item: TimedItem, far: (next: PointerEvent) => number, start: () => void) {
    const wait = (next: PointerEvent) => {
      if (next.pointerId !== event.pointerId || far(next) <= DRAG) return;
      over();
      if (drag || !there(store.project, item)) return;
      start();
      move(next);
    };
    const end = (next: PointerEvent) => { if (next.pointerId === event.pointerId) over(); };
    const over = () => {
      window.removeEventListener("pointermove", wait);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
    window.addEventListener("pointermove", wait);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }

  return {
    written: hooks.written,
    get held(): Held | null { return drag; },

    /** A press on an item's edge. `width`: the bar's, in pixels. */
    start(item: LengthItem, event: PointerEvent, width: number) {
      if (event.button !== 0 || drag || !hasLength(store.project, item) || !width) return;
      event.preventDefault();
      const perSecond = width / timelineOf(store.project).duration;
      begin($("#timeline-tracks"), { item, part: "length", where: "bar" }, event, sideways(event.clientX, item.kind === "ending" ? -perSecond : perSecond));
    },

    /** A press on an item in the close-up, or on its edge: a drag once the hand moves, else the click picks it. */
    press({ item, part, edge, width, seconds }: Press, event: PointerEvent) {
      if (event.button !== 0 || drag || !there(store.project, item) || !width) return;
      const pull = part === "length" && isMark(item) ? gripPull(store.project, item) * (edge === "start" ? -1 : 1) : 1;
      onceMoved(event, item, (next) => Math.abs(next.clientX - event.clientX),
        () => begin($("#closeup-tracks"), { item, part, where: "closeup" }, event, sideways(event.clientX, width / seconds / pull), seconds));
    },

    /** A press on an item on the map: `hand` says where along its leg the pointer is. `box`: what holds the pointer meanwhile. */
    slide(item: MarkItem, box: HTMLElement, hand: Hand, event: PointerEvent) {
      if (event.button !== 0 || drag || !there(store.project, item)) return;
      onceMoved(event, item, (next) => Math.hypot(next.clientX - event.clientX, next.clientY - event.clientY), () => begin(box, { item, part: "place", where: "map" }, event, hand));
    },

    /** The arrow keys: one step longer or shorter. Steps in a row are one undo step, like the steppers'. False at the end of its range. */
    step(item: TimedItem, direction: 1 | -1, fine: boolean): boolean {
      if (drag || !there(store.project, item)) return false;
      const timeline = timelineOf(store.project);
      const { value } = rangeOf(store.project, timeline, item, "length");
      const changed = write(store.project, timeline, { item, part: "length" }, stepLength(value, direction, fine));
      if (changed) hooks.written();
      return changed;
    },

    /** Shift and an arrow key in the close-up: a little earlier or later. */
    shift(item: MarkItem | SwitchItem, direction: 1 | -1): boolean {
      if (drag || !there(store.project, item)) return false;
      const timeline = timelineOf(store.project);
      const changed = isSwitch(item) ? setSwitch(store.project, timeline, item, switchPlace(store.project, timeline, item).value + direction * FINE_STEP) : stepPlace(store.project, timeline, item, direction);
      if (changed) hooks.written();
      return changed;
    },

    /** The project changed during a drag (a route arrived): the copy starts from it. When the trip itself changed, the drag is over. */
    changed(change: Change) {
      if (!drag) return;
      if (change === "load" || change === "history" || change === "route" || change === "stops" || gone(drag)) release();
      else show();
    },
  };
}
