import { greatCirclePath } from "../model/geo";
import { MODES } from "../model/modes";
import { Route } from "../model/Route";
import { notify, store } from "../model/store";
import type { LatLng } from "../model/types";
import { needsNetwork, routeLeg } from "../services/routing";
import { setStatus } from "../view/dom";

/** Legs whose routing failed and that are drawn as straight lines. */
export const failedLegs = new Set<number>();

let run = 0;
let timer = 0;
let controller: AbortController | null = null;

const straight = (from: LatLng, to: LatLng) => greatCirclePath([from, to]);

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

async function recalculate() {
  const id = ++run;
  controller?.abort();
  controller = new AbortController();
  const { signal } = controller;
  const { stops, legs } = store.project;
  const ends = legs.map((_, i): [LatLng, LatLng] => [[stops[i].lat, stops[i].lng], [stops[i + 1].lat, stops[i + 1].lng]]);

  // Show something right away: GPX tracks and straight placeholders.
  const paths = legs.map((leg, i) => (leg.mode === "gpx" && leg.track ? leg.track : straight(...ends[i])));
  const failedBefore = [...failedLegs].join();
  failedLegs.clear();
  publish(paths);

  const toRoute = legs.map((_, i) => i).filter((i) => needsNetwork(legs[i].mode));
  for (const [done, i] of toRoute.entries()) {
    setStatus(`Routing leg ${i + 1} (${MODES[legs[i].mode].label.toLowerCase()})… ${done + 1}/${toRoute.length}`);
    try {
      paths[i] = await routeLeg(legs[i].mode, ...ends[i], signal);
    } catch {
      if (id !== run) return;
      failedLegs.add(i);
    }
    if (id !== run) return;
    publish(paths.slice());
  }
  if (id !== run) return;
  if (failedLegs.size) setStatus(`Routing failed for ${failedLegs.size} leg(s); they are drawn as straight lines.`);
  else if (toRoute.length) setStatus("Route ready.");
  // The itinerary shows a note on failed legs; redraw it when that changed.
  if ([...failedLegs].join() !== failedBefore) notify("notes");
}
