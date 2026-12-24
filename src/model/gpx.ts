import { pathKm, samePlace, sampleCoordinates, validPoint } from "./geo";
import { defaultLeg } from "./modes";
import { createStop, MAX_TRACK_POINTS, pruneStops, removeStopFromTeam, stopById } from "./project";
import type { LatLng, Project, Stop, Team } from "./types";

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
  const heights = nodes.map((node) => Number(node.querySelector("ele")?.textContent?.trim() || NaN));
  const most = heights.reduce((best, height, i) => (height > (heights[best] ?? -Infinity) ? i : best), -1);
  const top: LatLng | null = most < 0 ? null : [Number(nodes[most].getAttribute("lat")), Number(nodes[most].getAttribute("lon"))];
  return { ...(top && validPoint(...top) ? { top } : {}), name, points: sampleCoordinates(points, KEEP_POINTS), time: Number.isFinite(time) ? time : null };
}

/** Tracks in the order they were walked: by their first times, or by file name when one has none. */
export function sortTracks<T extends Track & { file: string }>(tracks: T[]): T[] {
  const timed = tracks.every((track) => track.time !== null);
  return tracks.slice().sort((a, b) => (timed ? a.time! - b.time! : 0) || a.file.localeCompare(b.file, "en", { numeric: true }));
}

/** Adds each track to the end of the team's route as two stops with a GPX leg, a free leg leading there. Returns their start stops. */
export function addTracks(project: Project, team: Team, tracks: Track[]): Stop[] {
  return tracks.map(({ name, points, top }) => {
    const start = createStop(`${name} start`, ...points[0]);
    const end = createStop(`${name} end`, ...points[points.length - 1]);
    project.stops.push(start, end);
    if (team.stopIds.length) team.legs.push(defaultLeg("line"));
    team.stopIds.push(start.id, end.id);
    team.legs.push({ ...defaultLeg("gpx", 12), track: points, ...(top ? { top } : {}) });
    return start;
  });
}

/**
 * Where a track begins at the stop before it, it leaves from that stop: its own start stop goes, with the leg between
 * the two. No stop is moved. Returns the stops joined to and how far they were from the track's start.
 */
export function joinTracks(project: Project, team: Team, starts: Stop[]): { to: Stop; metres: number }[] {
  const joined: { to: Stop; metres: number }[] = [];
  for (const start of starts) {
    const index = team.stopIds.indexOf(start.id);
    const to = index > 0 ? stopById(project, team.stopIds[index - 1]) : undefined;
    // A bend point is no stop to leave from.
    if (!to?.showMarker) continue;
    const [here, there]: LatLng[] = [[to.lat, to.lng], [start.lat, start.lng]];
    if (!samePlace(here, there)) continue;
    removeStopFromTeam(team, index, project.stops);
    joined.push({ to, metres: Math.round(pathKm([here, there]) * 1000) });
  }
  pruneStops(project);
  return joined;
}
