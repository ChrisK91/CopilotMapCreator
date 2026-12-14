import { greatCirclePath } from "../model/geo";
import { MODES } from "../model/modes";
import { Route } from "../model/Route";
import { notify, store } from "../model/store";
import type { LatLng, LegMode } from "../model/types";
import { knownPath, MAX_STOPS_PER_REQUEST, routeLegs } from "../services/routing";
import { setBusy, setStatus } from "../view/dom";

/** Legs whose routing failed and that are drawn as straight lines. */
export const failedLegs = new Set<number>();
/** Legs waiting for a routing server. */
export const pendingLegs = new Set<number>();

let run = 0;
let timer = 0;
let controller: AbortController | null = null;

function publish(paths: LatLng[][]) {
  store.paths = paths;
  store.route = new Route(paths);
  notify("geometry");
}

/** Recalculates leg paths shortly after the last change (typing, dragging). */
export function scheduleRouting() {
  clearTimeout(timer);
  timer = window.setTimeout(recalculate, 250);
}

/** Groups neighbouring legs that still need routing and share a mode, so each group is one request. */
function groupLegs(todo: number[], modes: LegMode[]): number[][] {
  const groups: number[][] = [];
  for (const i of todo) {
    const group = groups.at(-1);
    if (group && group.at(-1) === i - 1 && modes[i - 1] === modes[i] && group.length < MAX_STOPS_PER_REQUEST - 1) group.push(i);
    else groups.push([i]);
  }
  return groups;
}

async function recalculate() {
  const id = ++run;
  controller?.abort();
  controller = new AbortController();
  const { signal } = controller;
  const { stops, legs } = store.project;
  const points = stops.map((stop): LatLng => [stop.lat, stop.lng]);

  // Draw known paths right away; legs still waiting for a server get a straight placeholder.
  const todo: number[] = [];
  const paths = legs.map((leg, i) => {
    if (leg.mode === "gpx") return leg.track ?? greatCirclePath([points[i], points[i + 1]]);
    const known = knownPath(leg.mode, points[i], points[i + 1]);
    if (known) return known;
    todo.push(i);
    return greatCirclePath([points[i], points[i + 1]]);
  });
  failedLegs.clear();
  pendingLegs.clear();
  todo.forEach((i) => pendingLegs.add(i));
  publish(paths);
  notify("notes");
  setBusy("routing", todo.length ? `Routing ${todo.length} leg${todo.length > 1 ? "s" : ""}…` : "");
  if (!todo.length) {
    if (legs.length) setStatus("Route ready.");
    return;
  }

  setStatus(`Routing ${todo.length} leg${todo.length > 1 ? "s" : ""}…`);
  const modes = legs.map((leg) => leg.mode);
  await Promise.all(groupLegs(todo, modes).map(async (group) => {
    const first = group[0];
    const groupStops = points.slice(first, first + group.length + 1);
    const snap = stops.slice(first, first + group.length + 1).map((stop) => stop.showMarker);
    try {
      const parts = await routeLegs(modes[first], groupStops, snap, signal);
      parts.forEach((path, k) => (paths[first + k] = path));
    } catch {
      if (id !== run) return;
      group.forEach((i) => failedLegs.add(i));
    }
    if (id !== run) return;
    group.forEach((i) => pendingLegs.delete(i));
    publish(paths.slice());
    notify("notes");
    setBusy("routing", pendingLegs.size ? `Routing ${pendingLegs.size} leg${pendingLegs.size > 1 ? "s" : ""}…` : "");
  }));
  if (id !== run) return;
  if (failedLegs.size) {
    const names = [...failedLegs].map((i) => `${i + 1} (${MODES[legs[i].mode].label.toLowerCase()})`).join(", ");
    setStatus(`Routing failed for leg ${names}; drawn as a straight line.`);
  } else {
    setStatus("Route ready.");
  }
}
