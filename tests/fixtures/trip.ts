import { defaultLeg } from "../../src/model/modes";
import { createStop, emptyProject } from "../../src/model/project";
import { Route } from "../../src/model/Route";
import type { LatLng, LegMode, Project } from "../../src/model/types";

/** Stops one degree of longitude apart along 50° N, for tests that need a trip but not a map. */
export const STOP_SPOTS: LatLng[] = [[50, 8], [50, 9], [50, 10], [50, 11], [50, 12]];

/**
 * A one-team trip in seconds mode: one leg per entry of `seconds`, each by `mode` (default road), with straight
 * legs as their paths. No opening, no ending, no pause after a leg, so a time in the video is a time on the route.
 */
export function straightTrip(seconds: number[], mode: LegMode = "road") {
  const project: Project = emptyProject();
  project.video.intro = 0;
  project.video.outro = 0;
  project.stops = seconds.concat(0).map((_, i) => createStop(`Stop ${i + 1}`, STOP_SPOTS[i][0], STOP_SPOTS[i][1]));
  const team = project.teams[0];
  team.stopIds = project.stops.map((stop) => stop.id);
  team.legs = seconds.map((duration) => ({ ...defaultLeg(mode, duration), hold: 0, autoDuration: false }));
  const paths: LatLng[][][] = [seconds.map((_, i) => [STOP_SPOTS[i], STOP_SPOTS[i + 1]])];
  const routes = [new Route(paths[0])];
  return { project, team, paths, routes };
}
