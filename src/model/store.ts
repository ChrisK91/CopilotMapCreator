import { emptyProject } from "./project";
import { Route } from "./Route";
import type { LatLng, Project } from "./types";

/**
 * What changed. Listeners use it to skip work:
 * "route"    = stop positions, order or leg modes changed (paths must be recalculated),
 * "stops"    = stop names or marker visibility changed,
 * "look"     = only styling, timing, camera or video settings changed,
 * "geometry" = new leg paths are ready,
 * "notes"    = only the routing notes in the itinerary changed,
 * "load"     = a whole project was loaded.
 */
export type Change = "route" | "stops" | "look" | "geometry" | "notes" | "load";

/** The single source of truth for the app. Views and controllers read from here. */
export const store = {
  project: emptyProject() as Project,
  /** Calculated path per leg (same order as `project.legs`). */
  paths: [] as LatLng[][],
  route: new Route([]),
};

type Listener = (change: Change) => void;
const listeners = new Set<Listener>();

export function onChange(listener: Listener) {
  listeners.add(listener);
}

export function notify(change: Change) {
  listeners.forEach((listener) => listener(change));
}
