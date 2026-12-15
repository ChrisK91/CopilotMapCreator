import { defaultLeg } from "./modes";
import { createStop, createTeam, emptyProject } from "./project";
import type { LegMode, Project } from "./types";

/** Examples offered on an empty trip: a solo Interrail tour, and a two-team race. */
export function exampleProject(kind: "solo" | "race"): Project {
  return kind === "solo" ? soloTrip() : teamRace();
}

/** One traveller by train through five cities, with an opening and an ending. */
function soloTrip(): Project {
  const project = emptyProject();
  const cities: [string, number, number][] = [
    ["Amsterdam Centraal", 52.3791, 4.9003],
    ["Berlin Hbf", 52.5251, 13.3694],
    ["Praha hl.n.", 50.0831, 14.4353],
    ["Wien Hbf", 48.1852, 16.3766],
    ["Budapest-Keleti", 47.5003, 19.0839],
  ];
  const team = project.teams[0];
  for (const [name, lat, lng] of cities) {
    const stop = createStop(name, lat, lng);
    project.stops.push(stop);
    team.stopIds.push(stop.id);
    if (team.stopIds.length > 1) team.legs.push(defaultLeg("rail"));
  }
  project.video.headline = "Interrail in five cities";
  project.video.subtitle = "Example trip";
  return project;
}

/**
 * A small two-team race from Munich to Vienna:
 * the teams start together, split, and meet again at the finish.
 */
function teamRace(): Project {
  const project = emptyProject();
  const place = (name: string, lat: number, lng: number) => {
    const stop = createStop(name, lat, lng);
    project.stops.push(stop);
    return stop;
  };
  const munich = place("München Hbf", 48.1402, 11.5600);
  const salzburg = place("Salzburg Hbf", 47.8128, 13.0456);
  const linz = place("Linz Hbf", 48.2903, 14.2913);
  const nuremberg = place("Nürnberg Hbf", 49.4456, 11.0827);
  const prague = place("Praha hl.n.", 50.0831, 14.4353);
  const vienna = place("Wien Hbf", 48.1852, 16.3766);
  vienna.label = "Finish";

  const route = (index: number, name: string, stops: typeof munich[], modes: LegMode[]) => {
    const team = createTeam(index);
    team.name = name;
    team.stopIds = stops.map((stop) => stop.id);
    team.legs = modes.map((mode) => {
      const leg = defaultLeg(mode, 5);
      leg.color = team.color;
      return leg;
    });
    return team;
  };
  project.teams = [
    route(0, "Team Red", [munich, salzburg, linz, vienna], ["rail", "rail", "rail"]),
    route(1, "Team Blue", [munich, nuremberg, prague, vienna], ["rail", "road", "rail"]),
  ];
  project.video.headline = "Race to Vienna";
  project.video.subtitle = "Example · two teams, one finish";
  return project;
}
