import { emptyProject } from "./project";
import { Route } from "./Route";
import type { LatLng, Project, Team } from "./types";

/**
 * What changed. Listeners use it to skip work:
 * "route"    = stop positions, order or leg modes changed (paths must be recalculated),
 * "stops"    = stop names, pictures or marker visibility changed,
 * "look"     = only styling, timing, camera or video settings changed,
 * "geometry" = new leg paths are ready,
 * "notes"    = only the routing notes in the itinerary changed,
 * "team"     = another team was picked for editing, or something arrived that is no edit (a place's name, a flag),
 * "load"     = a whole project was loaded (file, link, example),
 * "history"  = undo or redo replaced the project (like "load", but the map view stays).
 */
export type Change = "route" | "stops" | "look" | "geometry" | "notes" | "team" | "load" | "history";

/** The single source of truth for the app. Views and controllers read from here. */
export const store = {
  project: emptyProject() as Project,
  /** Index of the team shown in the itinerary. */
  activeTeam: 0,
  /** Calculated path per team and leg (same order as `project.teams[t].legs`). */
  paths: [] as LatLng[][][],
  /** Each team's trip as one polyline. */
  routes: [] as Route[],
  /** The person switched on teams in the ⋯ menu (kept in this browser). */
  teamsWanted: false,
  /** The person switched on arrival photos in the ⋯ menu. */
  photosWanted: false,
};

/** Arrival photos show when switched on, and always for trips that already have some. */
export const photosEnabled = () => store.photosWanted || store.project.stops.some((stop) => stop.photos.length > 0);

/** Team controls show when switched on, and always for trips that already have several teams. */
export const teamsEnabled = () => store.teamsWanted || store.project.teams.length > 1;

export const activeTeam = (): Team => store.project.teams[Math.min(store.activeTeam, store.project.teams.length - 1)];
export const routeOf = (team: Team) => store.routes[store.project.teams.indexOf(team)] ?? new Route([]);
/** Every point of every team's route, e.g. to fit the map. */
export const allRoutePoints = () => store.routes.flatMap((route) => route.points);

type Listener = (change: Change) => void;
const listeners = new Set<Listener>();

export function onChange(listener: Listener) {
  listeners.add(listener);
}

export function notify(change: Change) {
  listeners.forEach((listener) => listener(change));
}
