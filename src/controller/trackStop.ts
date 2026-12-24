import { buildTimeline, teamSchedule } from "../model/clock";
import type { Part } from "../model/parts";
import { createStop, MAX_STOPS, teamStops } from "../model/project";
import { Route } from "../model/Route";
import { legRuns } from "../model/runs";
import { noStopAt, splitTrackLeg, trackRoute, turningPlace } from "../model/splitTrack";
import { notify, store } from "../model/store";
import type { LatLng, Stop } from "../model/types";
import { placeNameAt } from "../services/geocoding";
import { renameSaid, setStatus } from "../view/dom";
import { frameSize } from "../view/scene";
import { absorb, nameStep, settle } from "./history";

// "Make a stop on the track": in a GPX leg's card, at the play head (*Add at …*) and on the track on the map.

const timelineNow = () => buildTimeline(store.project, store.routes, store.paths);

/** Why leg `leg` of team `t` can't get a stop at `share` of its track, or null. */
export function noTrackStop(t: number, leg: number, share: number): string | null {
  const { project, routes } = store;
  const team = project.teams[t];
  if (project.stops.length >= MAX_STOPS) return `A trip can have up to ${MAX_STOPS} stops.`;
  if (routes[t]?.legStarts.length !== team.legs.length + 1) return "The route is still being worked out. Try again in a moment.";
  return noStopAt(team.legs[leg], share);
}

/** Where on the track of a leg the play head is (share), or null: on another leg, or while the marker waits at a stop. */
export function playheadOnTrack(t: number, leg: number, time: number, part: Part | null = null): number | null {
  const timeline = timelineNow();
  const { intro, outro } = timeline.phase(time);
  if (intro !== null || outro !== null || (part && (time < part.start || time > part.end))) return null;
  const { moment, waiting } = timeline.team(t, time);
  if (moment.legIndex !== leg || moment.pause !== undefined || waiting !== null) return null;
  return noStopAt(store.project.teams[t].legs[leg], moment.legT) ? null : moment.legT;
}

/** The place on the track that the leg's card offers: the highest or the farthest one. */
export const trackPlace = turningPlace;

/** Two legs of automatic length take longer than one: said, because the rest of the video comes later now. */
function paced(before: number): string {
  const more = Math.round((timelineNow().duration - before) * 10) / 10;
  // (A pause that a circle needed is said already.)
  return Math.abs(more) < 0.3 ? "" : ` The video is ${Math.abs(more)} s ${more > 0 ? "longer" : "shorter"} now.`;
}

/**
 * Makes a stop at `share` of the track. `name`: what the place is ("Highest point"); without one it is asked for, as
 * for any stop put on the map. Returns the stop and when the marker gets there (seconds of the whole video).
 */
export function makeTrackStop(t: number, leg: number, share: number, name = ""): { stop: Stop; time: number } | null {
  const why = noTrackStop(t, leg, share);
  if (why) { setStatus(why); return null; }
  const { project } = store;
  const team = project.teams[t];
  const taken = new Set(project.stops.map((stop) => stop.name));
  let number = teamStops(project, team).length + 1;
  while (taken.has(`Point ${number}`)) number += 1;
  const placeholder = name && !taken.has(name) ? name : `Point ${number}`;
  const stop = createStop(placeholder, ...trackRoute(team.legs[leg].track!).pointAt(share));
  settle();
  const length = timelineNow().duration;
  const paths = store.paths.map((list): LatLng[][] => list.slice());
  const schedules = project.timing.mode === "clock" ? project.teams.map((other, k) => teamSchedule(other, store.paths[k], legRuns(project, other))) : null;
  const said = splitTrackLeg(project, t, leg, share, stop, { routes: store.routes, paths, schedules, frame: frameSize(project) });
  // The halves are known at once: the picture never shows the trip with half a route.
  store.paths = paths;
  store.routes = paths.map((list) => new Route(list));
  const sharing = project.teams.filter((other) => other !== team && other.stopIds.includes(stop.id)).map((other) => other.name);
  nameStep(`Made ${placeholder} a stop on the track`);
  setStatus(`${placeholder} is a stop on the track now${sharing.length ? `, for ${sharing.join(" and ")} too` : ""}: add a pause, a photo or a circle there (Camera → After arriving).${said ? ` ${said}` : ""}${paced(length)}`, true);
  notify("route");
  if (!name) {
    placeNameAt(stop.lat, stop.lng).then((found) => {
      if (!found || stop.name !== placeholder || !store.project.stops.includes(stop)) return;
      stop.name = found;
      // Not a step of its own: Undo takes back the stop.
      absorb();
      renameSaid(placeholder, found);
      notify("team");
    });
  }
  const arrival = timelineNow().arrivals.find((item) => item.team === t && item.leg === leg);
  return { stop, time: arrival?.at ?? 0 };
}
