import { greatCirclePath } from "../../src/model/geo";
import { teamStops } from "../../src/model/project";
import { Route } from "../../src/model/Route";
import type { LatLng, Leg, Project } from "../../src/model/types";

/**
 * The path the browser tests' fake routing server answers for a leg: a straight line with a wobble (3 km sideways,
 * 2 km along), so the camera has bends to smooth. `n` points: 120 for roads, 60 for rail.
 */
export function zigzag([lat1, lng1]: LatLng, [lat2, lng2]: LatLng, n = 120): LatLng[] {
  return Array.from({ length: n + 1 }, (_, i): LatLng => [lat1 + (lat2 - lat1) * (i / n) + 0.02 * Math.cos(i * 1.7), lng1 + (lng2 - lng1) * (i / n) + 0.03 * Math.sin(i)]);
}

/** A leg's path as the editor would have it once routing is done (the fake server's wobble for routed modes). */
export function legPath(leg: Leg, from: LatLng, to: LatLng): LatLng[] {
  if (leg.mode === "gpx" && leg.track) return leg.track;
  if (leg.mode === "road" || leg.mode === "bike" || leg.mode === "walk") return [from, ...zigzag(from, to, 120), to];
  if (leg.mode === "rail") return [from, ...zigzag(from, to, 60), to];
  return greatCirclePath([from, to]);
}

/** The paths and routes of every team of a project, as the editor and the preview have them. */
export function routed(project: Project) {
  const paths = project.teams.map((team) => {
    const points = teamStops(project, team).map((stop): LatLng => [stop.lat, stop.lng]);
    return team.legs.map((leg, i) => legPath(leg, points[i], points[i + 1]));
  });
  return { paths, routes: paths.map((teamPaths) => new Route(teamPaths)) };
}
