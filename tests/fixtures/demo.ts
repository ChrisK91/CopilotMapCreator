import { exampleProject } from "../../src/model/example";
import type { Project } from "../../src/model/types";

/** Every leg the same length, with the video's camera (as the browser tests' `fixed_legs`). */
export function fixedLegs(project: Project, seconds = 4, hold = 0): Project {
  for (const team of project.teams) {
    for (const leg of team.legs) Object.assign(leg, { duration: seconds, hold, autoDuration: false, camera: "auto", zoom: null });
  }
  return project;
}

/** The solo demo ("Start from the demo"), or the team race, with fixed legs. */
export const demo = (kind: "solo" | "race" = "solo", seconds = 4, hold = 0) => fixedLegs(exampleProject(kind), seconds, hold);
