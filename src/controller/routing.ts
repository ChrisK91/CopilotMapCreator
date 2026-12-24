import { greatCirclePath } from "../model/geo";
import { MODES } from "../model/modes";
import { teamStops } from "../model/project";
import { Route } from "../model/Route";
import { notify, store } from "../model/store";
import type { LatLng, Leg, LegMode, Project, Team } from "../model/types";
import { knownPath, MAX_STOPS_PER_REQUEST, routeLegs } from "../services/routing";
import { markPending, setBusy, setStatus } from "../view/dom";

/**
 * Progress messages ("Routing 2 legs…", "Route ready.") replace only earlier routing messages
 * or an empty line. A note just given about the edit (e.g. "Moved … Undo") stays readable:
 * "Route ready." is added after it. Failures are always shown.
 */
let lastRoutingText = "";
function routingStatus(message: string) {
  const status = document.getElementById("status");
  const shown = status?.textContent ?? "";
  if (!status || !shown || shown === lastRoutingText || shown.startsWith("Routing ")) {
    setStatus(message);
    lastRoutingText = message;
  } else if (message === "Route ready.") {
    // The text alone: after it may come an Undo button, so the whole line never ends with the message.
    const text = status.querySelector(".status-text") ?? status;
    if (text.textContent?.endsWith(message)) return;
    text.append(` ${message}`);
    lastRoutingText = status.textContent ?? "";
  }
}

/** Routing state per team: legs waiting for a server, and legs drawn straight because routing failed. */
const pending = new Map<string, Set<number>>();
const failed = new Map<string, Set<number>>();

export const legStates = (team: Team) => ({
  pending: pending.get(team.id) ?? new Set<number>(),
  failed: failed.get(team.id) ?? new Set<number>(),
});

let run = 0;
let timer = 0;
/** Failed legs are waiting for their automatic second attempt. */
let retrying = false;
/** Failed legs get one more automatic attempt a little later (servers are often only busy). */
const AUTO_RETRY_MS = 20000;
let autoRetries = 1;
let controller: AbortController | null = null;

function publish(paths: LatLng[][][]) {
  store.paths = paths;
  store.routes = paths.map((teamPaths) => new Route(teamPaths));
  notify("geometry");
}

/** A leg's path as known without asking a server, or null. */
const knownLeg = (leg: Leg, from: LatLng, to: LatLng) => (leg.mode === "gpx" ? leg.track ?? greatCirclePath([from, to]) : knownPath(leg.mode, from, to));

/** The paths of any trip as far as known, straight lines for the rest. */
export const knownPaths = (project: Project): LatLng[][][] => project.teams.map((team) => {
  const points = teamStops(project, team).map((stop): LatLng => [stop.lat, stop.lng]);
  return team.legs.map((leg, i) => knownLeg(leg, points[i], points[i + 1]) ?? greatCirclePath([points[i], points[i + 1]]));
});

/**
 * What of the route isn't the real one yet: `waiting` legs a server is still asked for (a
 * scheduled second attempt counts), and `straight` legs that stay straight lines.
 */
export function routeState() {
  const count = (sets: Map<string, Set<number>>) => [...sets.values()].reduce((sum, set) => sum + set.size, 0);
  const lost = count(failed);
  return { waiting: count(pending) + (retrying ? lost : 0), straight: retrying ? 0 : lost };
}

/**
 * Recalculates leg paths shortly after the last change (typing, dragging). A run still under way is for the trip
 * before the change: its answers go to the cache only, or they'd draw the old routes on this trip and say
 * "Route ready." for it, and the next run would then take the change's own note for a routing message and replace it.
 */
export function scheduleRouting() {
  clearTimeout(timer);
  run += 1;
  autoRetries = 1;
  markPending("routing", true);
  timer = window.setTimeout(() => { markPending("routing", false); recalculate(); }, 250);
}

/** "Try again" on a failed leg: failed legs aren't cached, so they are requested again. */
export function retryRouting() {
  clearTimeout(timer);
  markPending("routing", false);
  autoRetries = 0;
  recalculate();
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

const waitingCount = () => [...pending.values()].reduce((sum, set) => sum + set.size, 0);
const showBusy = () => {
  const count = waitingCount();
  setBusy("routing", count ? `Routing ${count} leg${count > 1 ? "s" : ""}…` : "");
};

async function recalculate() {
  const id = ++run;
  retrying = false;
  controller?.abort();
  controller = new AbortController();
  const { signal } = controller;
  const project = store.project;
  pending.clear();
  failed.clear();

  // Draw known paths right away; legs still waiting for a server get a straight placeholder.
  // Teams that share a stretch share the cached path, so it is only requested once.
  const jobs: { team: Team; t: number; points: LatLng[]; snap: boolean[]; group: number[] }[] = [];
  const paths = project.teams.map((team, t) => {
    const stops = teamStops(project, team);
    const points = stops.map((stop): LatLng => [stop.lat, stop.lng]);
    const todo: number[] = [];
    const teamPaths = team.legs.map((leg, i) => {
      const known = knownLeg(leg, points[i], points[i + 1]);
      if (known) return known;
      todo.push(i);
      return greatCirclePath([points[i], points[i + 1]]);
    });
    pending.set(team.id, new Set(todo));
    failed.set(team.id, new Set());
    for (const group of groupLegs(todo, team.legs.map((leg) => leg.mode))) {
      const first = group[0];
      jobs.push({
        team, t, group,
        points: points.slice(first, first + group.length + 1),
        snap: stops.slice(first, first + group.length + 1).map((stop) => stop.showMarker),
      });
    }
    return teamPaths;
  });
  publish(paths);
  notify("notes");
  showBusy();
  if (!jobs.length) {
    if (project.teams.some((team) => team.legs.length)) routingStatus("Route ready.");
    return;
  }

  routingStatus(`Routing ${waitingCount()} leg${waitingCount() > 1 ? "s" : ""}…`);
  await Promise.all(jobs.map(async ({ team, t, points, snap, group }) => {
    try {
      const parts = await routeLegs(team.legs[group[0]].mode, points, snap, signal);
      if (id !== run) return;
      parts.forEach((path, k) => {
        if (path) paths[t][group[0] + k] = path;
        else failed.get(team.id)?.add(group[0] + k);
      });
    } catch {
      if (id !== run) return;
      group.forEach((i) => failed.get(team.id)!.add(i));
    }
    if (id !== run) return;
    group.forEach((i) => pending.get(team.id)!.delete(i));
    // Failed legs that are tried again still count as waiting when the last answer is told.
    if (autoRetries > 0 && !routeState().waiting && routeState().straight) retrying = true;
    publish(paths.map((teamPaths) => teamPaths.slice()));
    notify("notes");
    showBusy();
  }));
  if (id !== run) return;
  const failures = project.teams.flatMap((team) => [...failed.get(team.id)!].map((i) =>
    `${project.teams.length > 1 ? `${team.name} ` : ""}leg ${i + 1} (${MODES[team.legs[i].mode].label.toLowerCase()})`));
  if (failures.length && autoRetries > 0) retrying = true;
  // The last answer's notes, now that it is known whether failed legs are tried again.
  notify("notes");
  if (!failures.length) {
    routingStatus("Route ready.");
  } else if (autoRetries > 0) {
    autoRetries -= 1;
    retrying = true;
    timer = window.setTimeout(recalculate, AUTO_RETRY_MS);
    setStatus(`Routing failed for ${failures.join(", ")}; drawn straight for now. Trying again in ${AUTO_RETRY_MS / 1000} s…`);
  } else {
    setStatus(`Routing failed for ${failures.join(", ")}; drawn as a straight line. Use “Try again” on the leg, or pick another mode.`);
  }
}
