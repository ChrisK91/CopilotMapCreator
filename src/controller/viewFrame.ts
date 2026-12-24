import { buildTimeline } from "../model/clock";
import { zoomName } from "../model/cameraPresets";
import { setPlaceView, stopPlaceCamera } from "../model/cameraStops";
import { setDraft, shownProject } from "../model/draft";
import { store, type Change } from "../model/store";
import { hasMark, timingCopy, type MarkItem } from "../model/timelineEdit";
import type { LatLng, Project } from "../model/types";
import { steppedZoom, VIEW_ZOOM, type View } from "../model/viewFrame";
import { dropNextClick } from "../view/dom";
import type { EditorMap } from "../view/EditorMap";
import { frameSize } from "../view/scene";
import { ViewFrame, type Pull } from "../view/viewFrame";
import { settle } from "./history";

// Dragging the view a camera detour holds (view/viewFrame.ts), and the same with the keys. As with the lengths
// (controller/lengths.ts) a drag tries the view on a copy that the map shows (model/draft.ts); the project is written
// once, when the hand lets go: one undo step. Escape or a cancelled touch leaves it as it was.

/** A press that moves further than this (px) is a drag. */
const DRAG = 3;

export interface ViewFrameHooks {
  /** The project has a new view: show it everywhere and take it as an edit. */
  written(): void;
  /** Something else is being dragged. */
  busy(): boolean;
  /** For screen readers. */
  say(words: string): void;
  open(item: MarkItem): void;
}

type Next = Partial<Pick<View, "center" | "zoom">>;

const zoomWords = (zoom: number) => `zoom ${Math.round(zoom * 10) / 10} (${zoomName(zoom)})${zoom >= VIEW_ZOOM.max ? ", the closest" : zoom <= VIEW_ZOOM.min ? ", the furthest" : ""}`;

export function setupViewFrame(editorMap: EditorMap, hooks: ViewFrameHooks) {
  /** The detour whose view shows, and where it is on the route. */
  let shown: { item: MarkItem; from: LatLng } | null = null;
  let press: { item: MarkItem; project: Project; event: PointerEvent; box: HTMLElement; pull: Pull; next: Next; dragged: boolean } | null = null;

  const stopOf = (project: Project, { team, leg, index }: MarkItem) => project.teams[team].legs[leg].cameraStops[index];
  const viewNow = (item: MarkItem) => stopPlaceCamera(store.project.video, stopOf(store.project, item).view);
  const gone = () => !press || press.project !== store.project || !hasMark(store.project, press.item) || stopOf(store.project, press.item).view.look !== "place";

  const frame = new ViewFrame(editorMap.map, {
    press(event, box, pull) {
      if (press || hooks.busy() || !shown) return;
      press = { item: shown.item, project: store.project, event, box, pull, next: {}, dragged: false };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", drop);
      window.addEventListener("pointercancel", lost);
    },
    drop() {
      if (press?.dragged) return false;
      release();
      return true;
    },
    nudge(moved) { if (shown) step({ center: moved(viewNow(shown.item)) }); },
    zoom(direction, fine) { if (shown) step({ zoom: steppedZoom(viewNow(shown.item), direction, fine) }); },
    open: () => { if (shown) hooks.open(shown.item); },
  });

  /** One step of the keyboard. Steps in a row are one undo step, like the steppers'. */
  function step(next: Next) {
    if (!shown || press) return;
    const { item } = shown;
    if (setPlaceView(store.project, item, next)) hooks.written();
    const { center = [0, 0], zoom = 10 } = stopOf(store.project, item).view;
    const words = zoomWords(zoom);
    hooks.say(next.center ? `Middle at ${center[0].toFixed(2)}, ${center[1].toFixed(2)}` : words[0].toUpperCase() + words.slice(1));
  }

  function move(event: PointerEvent) {
    if (!press || event.pointerId !== press.event.pointerId) return;
    if (gone()) return cancel();
    if (!press.dragged) {
      if (Math.hypot(event.clientX - press.event.clientX, event.clientY - press.event.clientY) <= DRAG) return;
      press.dragged = true;
      dropNextClick();
      press.box.setPointerCapture(event.pointerId);
      press.box.classList.add("is-dragging");
      press.box.addEventListener("lostpointercapture", released);
      window.addEventListener("keydown", onKey, true);
      window.addEventListener("keyup", onKey, true);
    }
    press.next = press.pull(event);
    show();
  }

  /** The copy with the view under the hand. */
  function show() {
    const copy = timingCopy(store.project);
    setPlaceView(copy, press!.item, press!.next);
    setDraft({ project: copy, scale: buildTimeline(copy, store.routes, store.paths).duration, shift: 0 });
  }

  function release() {
    if (!press) return null;
    const { box, event, dragged } = press;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", drop);
    window.removeEventListener("pointercancel", lost);
    box.removeEventListener("lostpointercapture", released);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("keyup", onKey, true);
    box.classList.remove("is-dragging");
    const done = press;
    press = null;
    if (box.hasPointerCapture(event.pointerId)) box.releasePointerCapture(event.pointerId);
    if (dragged) setDraft(null);
    return done;
  }
  const cancel = () => { release(); };
  const lost = (event: PointerEvent) => { if (event.pointerId === press?.event.pointerId) cancel(); };
  /** Only the box's own capture counts: a finger is held by what it touched first, which loses it to the box as the drag begins. */
  const released = (event: PointerEvent) => { if (event.target === press?.box) lost(event); };

  function drop(event: PointerEvent) {
    if (event.pointerId !== press?.event.pointerId) return;
    if (gone() || !press.dragged) return cancel();
    const { item, next } = release()!;
    // One edit, of its own: an earlier one that still waits for its undo step gets it first.
    settle();
    if (setPlaceView(store.project, item, next)) hooks.written();
    settle();
  }

  /** While the hand holds the frame, only Escape does something. */
  function onKey(event: KeyboardEvent) {
    event.stopImmediatePropagation();
    event.preventDefault();
    if (event.key === "Escape" && event.type === "keydown") cancel();
  }

  return {
    get held() { return Boolean(press?.dragged); },
    /** The picked detour (null: none), if it holds a view. `from`: where it is on the route. */
    draw(next: { item: MarkItem; from: LatLng } | null) {
      const project = shownProject();
      const stop = next && hasMark(project, next.item) ? stopOf(project, next.item) : null;
      shown = stop?.view.look === "place" ? next : null;
      if (!shown || !stop) return frame.draw(null);
      const view = stopPlaceCamera(project.video, stop.view);
      const number = shown.item.index + 1;
      frame.draw({ view, frame: frameSize(project), from: shown.from,
        label: press?.dragged ? zoomWords(view.zoom) : `${number} · ${stop.hold}\u00a0s`, name: `View of camera detour ${number}, ${zoomWords(view.zoom)}` });
    },
    /** The project changed during a drag: when the trip itself changed, the drag is over. */
    changed(change: Change) {
      if (!press) return;
      if (change === "load" || change === "history" || change === "route" || change === "stops" || gone()) release();
      else if (press.dragged) show();
    },
  };
}
