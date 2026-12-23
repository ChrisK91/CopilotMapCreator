import { buildTimeline } from "../model/clock";
import { setDraft } from "../model/draft";
import { playhead } from "../model/playhead";
import type { Change } from "../model/store";
import { store } from "../model/store";
import { dragLength, edgeTime, hasLength, lengthOf, lengthRange, lengthSnaps, setLength, stepLength, timingCopy, type LengthItem, type Snap } from "../model/timelineEdit";
import type { Project } from "../model/types";
import { $ } from "../view/dom";
import { settle } from "./history";
import { SEEK_EVENT } from "./player";

// Lengths on the timeline: a leg, a pause, the opening or the ending, by dragging its edge or with the arrow keys.
// A drag tries its value on a copy that the timeline and the video show (model/draft.ts). The project is written once,
// when the hand lets go: one undo step. Escape or a cancelled touch leaves the trip as it was.

/** An edge this close (px) to something it sticks to goes there; at most this many seconds. */
const STICK = 6;
const STICK_SECONDS = 0.6;

export interface LengthHooks {
  /** Draws the timeline (from the copy while there is one). */
  draw(): void;
  /** The project has a new length: show it everywhere and take it as an edit. */
  written(): void;
  /** Camera switches and map pictures of the copy at their places. */
  follow(copy: Project): void;
}

/** What the timeline shows while a length is dragged. */
export interface Held { item: LengthItem; value: number; what: string }

interface Drag extends Held {
  /** The trip it is in: an undo or another file brings a new one. */
  project: Project;
  pointer: number;
  /** Where the hand began, and pixels per second then. */
  x: number;
  perSecond: number;
  start: number;
  scale: number;
  snaps: Snap[];
  /** The play head before the drag. */
  before: number;
}

export function setupLengths(hooks: LengthHooks) {
  const tracks = $("#timeline-tracks");
  let drag: Drag | null = null;
  const timelineOf = (project: Project) => buildTimeline(project, store.routes, store.paths);
  const seek = (time: number) => document.dispatchEvent(new CustomEvent(SEEK_EVENT, { detail: time }));

  /** The trip or the leg isn't there any more. */
  const gone = ({ project, item }: Drag) => project !== store.project || !hasLength(store.project, item);

  /** The copy with the dragged value, on the timeline and in the video at the edge. */
  function show() {
    const { item, value, scale } = drag!;
    const copy = timingCopy(store.project);
    setLength(copy, item, value);
    hooks.follow(copy);
    const timeline = timelineOf(copy);
    setDraft({ project: copy, scale, shift: item.kind === "ending" ? timeline.duration - scale : 0 });
    hooks.draw();
    seek(edgeTime(copy, timeline, item));
  }

  function move(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointer) return;
    if (gone(drag)) return cancel();
    const moved = ((event.clientX - drag.x) / drag.perSecond) * (drag.item.kind === "ending" ? -1 : 1);
    const next = dragLength(lengthRange(store.project, drag.item), drag.start, moved,
      { fine: event.altKey, snaps: drag.snaps, reach: Math.min(STICK_SECONDS, STICK / drag.perSecond) });
    if (next.value === drag.value && next.what === drag.what) return;
    Object.assign(drag, next);
    show();
  }

  function release() {
    tracks.closest(".timeline")!.classList.remove("is-dragging");
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", drop);
    window.removeEventListener("pointercancel", lost);
    tracks.removeEventListener("lostpointercapture", lost);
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

  function drop(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointer) return;
    if (gone(drag) || Math.abs(drag.value - drag.start) < 1e-6) return cancel();
    const { item, value } = release();
    write(item, value);
    settle();
  }

  /** One edit, of its own: an earlier one that still waits for its undo step gets it first. */
  function write(item: LengthItem, value: number) {
    settle();
    if (setLength(store.project, item, value)) hooks.written();
  }

  /** While the hand holds an edge, only Escape does something: no undo, no deleting under it. */
  function onKey(event: KeyboardEvent) {
    event.stopImmediatePropagation();
    event.preventDefault();
    if (event.key === "Escape" && event.type === "keydown") cancel();
  }

  return {
    get held(): Held | null { return drag; },

    /** A press on an item's edge. `width`: the bar's, in pixels. */
    start(item: LengthItem, event: PointerEvent, width: number) {
      if (event.button !== 0 || drag || !hasLength(store.project, item) || !width) return;
      event.preventDefault();
      const timeline = timelineOf(store.project);
      const value = lengthOf(store.project, item);
      const before = playhead.time;
      drag = { project: store.project, item, value, what: "", pointer: event.pointerId, x: event.clientX, perSecond: width / timeline.duration, start: value, scale: timeline.duration,
        snaps: lengthSnaps(store.project, timeline, item, before), before };
      // The handle is drawn again with every value: the tracks around it stay, so they hold the pointer.
      tracks.setPointerCapture(event.pointerId);
      tracks.closest(".timeline")!.classList.add("is-dragging");
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", drop);
      window.addEventListener("pointercancel", lost);
      tracks.addEventListener("lostpointercapture", lost);
      window.addEventListener("keydown", onKey, true);
      window.addEventListener("keyup", onKey, true);
      show();
    },

    /** The arrow keys: one step longer or shorter. Steps in a row are one undo step, like the steppers'. */
    step(item: LengthItem, direction: 1 | -1, fine: boolean) {
      if (drag || !hasLength(store.project, item)) return;
      if (setLength(store.project, item, stepLength(lengthOf(store.project, item), direction, fine))) hooks.written();
    },

    /** The project changed during a drag (a route arrived): the copy starts from it. When the trip itself changed, the drag is over. */
    changed(change: Change) {
      if (!drag) return;
      if (change === "load" || change === "history" || change === "route" || change === "stops" || gone(drag)) release();
      else show();
    },
  };
}
