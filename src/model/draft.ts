import type { Project } from "./types";
import { store } from "./store";

// While something is dragged on the timeline, the change goes to a copy of the project that only the timeline
// and the video read. The project itself is written once, when the drag ends (controller/lengths.ts), so an undo
// step, an autosave or a late route never sees half a drag.

export interface Draft {
  project: Project;
  /** Seconds the whole bar stands for while dragging: as before the drag, so the edge stays under the hand. */
  scale: number;
  /** Seconds the bar's content is moved to the left (the ending grows from the right edge). */
  shift: number;
  /** Seconds the close-up shows while something in it is dragged: as before, so what is held stays under the hand. */
  window?: number;
}

let current: Draft | null = null;
const listeners = new Set<() => void>();

export const draft = () => current;
/** What the timeline and the video show: the copy while a length is dragged, otherwise the project. */
export const shownProject = (): Project => current?.project ?? store.project;

export function setDraft(next: Draft | null) {
  if (!next && !current) return;
  current = next;
  listeners.forEach((listener) => listener());
}
/** Called with every change of the copy, and when it goes. */
export function onDraft(listener: () => void) {
  listeners.add(listener);
}
