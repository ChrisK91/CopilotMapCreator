import { pathKm, samePlace, sampleCoordinates, validPoint } from "./geo";
import { defaultLeg, setActivity } from "./modes";
import { createStop, MAX_TRACK_POINTS, pruneStops, removeStopFromTeam, stopById } from "./project";
import type { Activity, LatLng, Project, Stop, Team } from "./types";

export const MAX_GPX_BYTES = 5 * 1024 * 1024;
/** Points kept per track; more only slows drawing down without changing the picture. */
const KEEP_POINTS = 2000;

export interface Track {
  name: string;
  points: LatLng[];
  /** When it was recorded: the first time in it (ms), if it has one. */
  time: number | null;
  /** Its highest point, when the file has heights. */
  top?: LatLng;
  /** How it was travelled: what the file says, else a guess from its speed. */
  activity?: Activity;
}

/** The file's own word for it (watches and apps write all sorts into `<type>`). Order matters: "motorcycling" holds "cycl", "trail running" "rail". */
const TYPES: [RegExp, Activity][] = [
  [/motor|driv|\bcar\b|road_trip/, "road"],
  [/cycl|bik|ride|velo/, "bike"],
  [/walk|hik|run|foot|trek/, "walk"],
  [/train|rail/, "rail"],
  [/boat|sail|kayak|canoe|row|paddl|ferry/, "boat"],
];

/** From the type, else from the average speed, breaks included: under 7 km/h on foot, under 35 by bike. */
function activityOf(type: string, points: LatLng[], times: number[]): Activity | null {
  const named = TYPES.find(([pattern]) => pattern.test(type.toLowerCase()));
  if (named) return named[1];
  const hours = times.length > 1 ? (Math.max(times[0], times[times.length - 1]) - times[0]) / 3.6e6 : 0;
  if (!hours) return null;
  const speed = pathKm(points) / hours;
  return speed < 7 ? "walk" : speed < 35 ? "bike" : "road";
}

/** Reads track, route or way points from a GPX file. */
export function parseGpx(xml: string): Track {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.querySelector("parsererror")) throw new Error("This file is not valid GPX.");
  let nodes = Array.from(doc.querySelectorAll("trkpt"));
  if (!nodes.length) nodes = Array.from(doc.querySelectorAll("rtept"));
  if (!nodes.length) nodes = Array.from(doc.querySelectorAll("wpt"));
  if (nodes.length > MAX_TRACK_POINTS * 20) throw new Error("This GPX file has too many points.");
  const points = nodes
    .map((node): LatLng => [Number(node.getAttribute("lat")), Number(node.getAttribute("lon"))])
    .filter(([lat, lng]) => validPoint(lat, lng));
  if (points.length < 2) throw new Error("The GPX file needs at least two valid points.");
  const name = doc.querySelector("trk > name, rte > name, metadata > name")?.textContent?.trim().slice(0, 80) || "GPX track";
  const time = Date.parse(nodes.find((node) => node.querySelector("time"))?.querySelector("time")?.textContent?.trim() ?? "");
  const times = [nodes[0], nodes[nodes.length - 1]].map((node) => Date.parse(node.querySelector("time")?.textContent?.trim() ?? "")).filter(Number.isFinite);
  const activity = activityOf(doc.querySelector("trk > type, rte > type")?.textContent ?? "", points, times);
  const heights = nodes.map((node) => Number(node.querySelector("ele")?.textContent?.trim() || NaN));
  const most = heights.reduce((best, height, i) => (height > (heights[best] ?? -Infinity) ? i : best), -1);
  const top: LatLng | null = most < 0 ? null : [Number(nodes[most].getAttribute("lat")), Number(nodes[most].getAttribute("lon"))];
  return { ...(top && validPoint(...top) ? { top } : {}), ...(activity ? { activity } : {}), name, points: sampleCoordinates(points, KEEP_POINTS), time: Number.isFinite(time) ? time : null };
}

/** Whether a stop still has the name an import gave it. */
export const hasImportName = (stop: Stop | undefined): boolean => Boolean(stop && stop.generated === stop.name);

/** Gives stops the places found at them; a place that is another stop's name already gets a number. Returns how many. */
export function namePlaces(project: Project, found: { id: string; name: string | null }[]): number {
  let named = 0;
  for (const { id, name } of found) {
    const stop = stopById(project, id);
    if (!name || !stop || !hasImportName(stop)) continue;
    const taken = namesOf(project);
    stop.name = numbered(name, (as) => !taken.has(as));
    delete stop.generated;
    named += 1;
  }
  return named;
}

/** Tracks in the order they were walked: by their first times, or by file name when one has none. */
export function sortTracks<T extends Track & { file: string }>(tracks: T[]): T[] {
  const timed = tracks.every((track) => track.time !== null);
  return tracks.slice().sort((a, b) => (timed ? a.time! - b.time! : 0) || a.file.localeCompare(b.file, "en", { numeric: true }));
}

const namesOf = (project: Project) => new Set(project.stops.map((stop) => stop.name));
/** The first of "Hike", "Hike 2", "Hike 3" … that `free` takes. */
function numbered(name: string, free: (name: string) => boolean): string {
  let number = 1;
  while (!free(number > 1 ? `${name} ${number}` : name)) number += 1;
  return number > 1 ? `${name} ${number}` : name;
}

/** A track in the trip: the stop it starts at, and what it is called in its file. */
interface Added { start: Stop; name: string }

/**
 * Adds each track to the end of the team's route as two stops with a GPX leg, a free leg leading there. Returns their
 * start stops and names. A track with a name that is there already gets a number ("Hike 2 start"): watches call them all the same.
 */
export function addTracks(project: Project, team: Team, tracks: Track[]): Added[] {
  return tracks.map(({ name: recorded, points, top, activity }) => {
    const taken = namesOf(project);
    const name = numbered(recorded, (as) => !taken.has(`${as} start`) && !taken.has(`${as} end`));
    const start = createStop(`${name} start`, ...points[0]);
    const end = createStop(`${name} end`, ...points[points.length - 1]);
    start.generated = start.name;
    end.generated = end.name;
    project.stops.push(start, end);
    if (team.stopIds.length) team.legs.push(defaultLeg("line"));
    team.stopIds.push(start.id, end.id);
    const leg = { ...defaultLeg("gpx", 12), track: points, ...(top ? { top } : {}) };
    setActivity(leg, activity ?? null);
    team.legs.push(leg);
    return { start, name: recorded };
  });
}

/**
 * Where a track begins at the stop before it, it leaves from that stop: its own start stop goes, with the leg between
 * the two. No stop is moved. Two tracks of the same name are one way then: "Hike start", "Hike stop", "Hike end". Returns the stops joined to and how far they were from the track's start.
 */
export function joinTracks(project: Project, team: Team, added: Added[]): { to: Stop; metres: number }[] {
  const joined: { to: Stop; metres: number }[] = [];
  for (const { start, name } of added) {
    const index = team.stopIds.indexOf(start.id);
    const to = index > 0 ? stopById(project, team.stopIds[index - 1]) : undefined;
    // A bend point is no stop to leave from.
    if (!to?.showMarker) continue;
    const [here, there]: LatLng[] = [[to.lat, to.lng], [start.lat, start.lng]];
    if (!samePlace(here, there)) continue;
    const end = stopById(project, team.stopIds[index + 1]);
    removeStopFromTeam(team, index, project.stops);
    pruneStops(project);
    if (end) nameMeeting(project, name, to, end);
    joined.push({ to, metres: Math.round(pathKm([here, there]) * 1000) });
  }
  return joined;
}

/** Names the stop where two tracks called `name` meet, and the end of the second, unless the person named them. */
function nameMeeting(project: Project, name: string, meeting: Stop, end: Stop) {
  const way = meeting.name.slice(0, -" end".length);
  if (!meeting.name.endsWith(" end") || (way !== name && !(way.startsWith(`${name} `) && /^\d+$/.test(way.slice(name.length + 1))))) return;
  const taken = namesOf(project);
  end.name = meeting.name;
  end.generated = end.name;
  meeting.name = numbered(`${way} stop`, (as) => !taken.has(as));
  meeting.generated = meeting.name;
}
