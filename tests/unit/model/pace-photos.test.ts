import { describe, expect, it } from "vitest";
import { applyPace, secondsForDistance } from "../../../src/model/pace";
import { dayOf, groupPhotos, guessMode, middlePhoto, minutesOfDay, type PhotoPoint } from "../../../src/model/photoTrip";
import { createStop, emptyProject } from "../../../src/model/project";
import { defaultLeg } from "../../../src/model/modes";
import type { LatLng } from "../../../src/model/types";

const HOUR = 3.6e6;
const photo = (lat: number, lng: number, hours: number): PhotoPoint => ({ lat, lng, local: hours * HOUR, absolute: hours * HOUR });

describe("photo trip", () => {
  it("photos close together become one stop, a far one starts the next", () => {
    const stops = groupPhotos([photo(52.52, 13.4, 0), photo(52.53, 13.41, 1), photo(50.07, 14.43, 5), photo(50.08, 14.44, 6)]);
    expect(stops.map((s) => s.photos)).toEqual([[0, 1], [2, 3]]);
    expect(stops[0].lat).toBeCloseTo(52.525, 6);
  });
  it("photos on both sides of the date line are one stop, placed between them", () => {
    const [stop, ...others] = groupPhotos([photo(-16.8, 179.99, 0), photo(-16.8, -179.99, 1), photo(-16.8, -179.985, 2)]);
    expect(others).toEqual([]);
    expect(stop.lng).toBeCloseTo(-179.995, 6);
  });
  it("a short stop with one or two photos between two others is 'passing'", () => {
    const stops = groupPhotos([photo(52.5, 13.4, 0), photo(52.5, 13.4, 0.1), photo(51.5, 13.6, 1), photo(50.1, 14.4, 3), photo(50.1, 14.4, 5)]);
    expect(stops.map((s) => s.passing)).toEqual([false, true, false]);
  });
  it("guesses the way of travel from distance and speed", () => {
    // Two single-photo stops at the given distance (by latitude) and hours apart.
    const guess = (km: number, hours: number, lng = 13.4) => {
      const photos = [photo(52.52, lng, 0), photo(52.52 - km / 111.2, lng, hours)];
      const [from, to] = photos.map((p, i) => ({ photos: [i], lat: p.lat, lng: p.lng, firstLocal: p.local, lastLocal: p.local, passing: false }));
      return guessMode(photos, from, to);
    };
    expect(guess(2, 0.5)).toBe("walk");
    expect(guess(280, 2.5)).toBe("rail"); // 112 km/h
    expect(guess(280, 6)).toBe("road");
    expect(guess(1800, 3)).toBe("flight");
    expect(guess(400, 1.2)).toBe("flight"); // over 150 km at 330 km/h
    expect(guess(20, 0.4)).toBe("road");
  });
  it("splits wall-clock time into a day and minutes of the day", () => {
    const local = Date.UTC(2026, 5, 15, 14, 45);
    expect(minutesOfDay(local)).toBe(14 * 60 + 45);
    expect(dayOf(local) - dayOf(local - 86400000)).toBe(1);
  });
  it("shows the photo taken halfway through the stay", () => {
    expect(middlePhoto({ photos: [4, 5, 6], lat: 0, lng: 0, firstLocal: 0, lastLocal: 0, passing: false })).toBe(5);
  });
});

describe("auto pace", () => {
  it("grows with distance, slowly, and stops at 20 s", () => {
    expect(secondsForDistance(5)).toBeCloseTo(2.96, 2);
    expect(secondsForDistance(50)).toBeGreaterThan(secondsForDistance(5));
    expect(secondsForDistance(1500)).toBeGreaterThan(9);
    expect(secondsForDistance(1500)).toBeLessThan(11);
    expect(secondsForDistance(1e9)).toBe(20);
  });

  function twoLegTrip() {
    const project = emptyProject();
    const stops = [createStop("A", 50, 8), createStop("B", 50.1, 8), createStop("C", 52, 13)];
    project.stops = stops;
    const team = project.teams[0];
    team.stopIds = stops.map((s) => s.id);
    team.legs = [defaultLeg("road"), defaultLeg("road")];
    team.legs.forEach((leg) => (leg.autoDuration = true));
    const paths: LatLng[][][] = [[[[50, 8], [50.1, 8]], [[50.1, 8], [52, 13]]]];
    return { project, team, paths };
  }

  it("a leg that follows the pace gets its time from its distance, a long one more than a short one", () => {
    const { project, team, paths } = twoLegTrip();
    project.timing.mode = "seconds";
    project.timing.pace = "distance";
    expect(applyPace(project, paths)).toBe(true);
    expect(team.legs[1].duration).toBeGreaterThan(team.legs[0].duration);
    expect(applyPace(project, paths)).toBe(false); // nothing changes the second time
  });
  it("'even' gives every automatic leg the same time, a leg set by hand keeps its own", () => {
    const { project, team, paths } = twoLegTrip();
    project.timing.mode = "seconds";
    project.timing.pace = "even";
    project.timing.paceFactor = 1;
    team.legs[1].autoDuration = false;
    team.legs[1].duration = 12;
    applyPace(project, paths);
    expect(team.legs[0].duration).toBe(6);
    expect(team.legs[1].duration).toBe(12);
  });
  it("does nothing when the video has the trip clock instead of seconds", () => {
    const { project, paths } = twoLegTrip();
    project.timing.mode = "clock";
    expect(applyPace(project, paths)).toBe(false);
  });
});
