import { describe, expect, it } from "vitest";
import { buildTimeline, estimateMinutes, formatClock, formatWait, teamSchedule, travelMinutes, DEFAULT_START } from "../../../src/model/clock";
import { projectDuration, totalDuration } from "../../../src/model/timeline";
import { straightTrip } from "../../fixtures/trip";

describe("timeline in seconds mode", () => {
  it("the video lasts as long as the slowest team, legs run one after the other", () => {
    const { project, team, routes, paths } = straightTrip([4, 6]);
    expect(totalDuration(team.legs)).toBe(10);
    expect(projectDuration(project)).toBe(10);
    const timeline = buildTimeline(project, routes, paths);
    expect(timeline.duration).toBe(10);
    expect(timeline.clockAt(5)).toBeNull();
    expect(timeline.team(0, 0).moment).toMatchObject({ legIndex: 0, legT: 0, progress: 0 });
    expect(timeline.team(0, 4.0001).moment.legIndex).toBe(1);
    expect(timeline.team(0, 10).moment.progress).toBeCloseTo(1, 9);
  });

  it("progress rises steadily and reaches each stop when its leg ends", () => {
    const { project, routes, paths } = straightTrip([4, 6]);
    const timeline = buildTimeline(project, routes, paths);
    let last = -1;
    for (let t = 0; t <= 10; t += 0.1) {
      const { progress } = timeline.team(0, t).moment;
      expect(progress).toBeGreaterThanOrEqual(last - 1e-12);
      last = progress;
    }
    expect(timeline.team(0, 4).moment.progress).toBeCloseTo(routes[0].legStarts[1], 6);
  });

  it("the opening and ending come around the trip", () => {
    const { project, routes, paths } = straightTrip([4, 6]);
    project.video.intro = 3;
    project.video.outro = 2;
    const timeline = buildTimeline(project, routes, paths);
    expect(timeline.duration).toBe(15);
    expect(timeline.phase(1.5)).toEqual({ intro: 0.5, outro: null });
    expect(timeline.phase(7)).toEqual({ intro: null, outro: null });
    expect(timeline.phase(14)).toEqual({ intro: null, outro: 0.5 });
    expect(timeline.team(0, 0).moment.progress).toBe(0); // everyone waits at the start during the opening
    expect(timeline.team(0, 15).moment.progress).toBeCloseTo(1, 9);
  });

  it("lists the arrival at each stop with the time the leg ends and its pause", () => {
    const { project, team, routes, paths } = straightTrip([4, 6]);
    team.legs[0].hold = 2;
    const arrivals = buildTimeline(project, routes, paths).arrivals;
    expect(arrivals.map((a) => [a.leg, a.at, a.hold])).toEqual([[0, 4, 2], [1, 12, 0]]);
    expect(arrivals[0].stopId).toBe(team.stopIds[1]);
  });

  it("a pause holds the camera, then moves it on over its last 2 seconds; a short one begins before the arrival", () => {
    const { project, team, routes, paths } = straightTrip([10, 6]);
    const blend = (time: number) => buildTimeline(project, routes, paths).team(0, time).moment.blend;
    team.legs[0].hold = 5;
    expect([9.9, 10.1, 12.9].map(blend)).toEqual([0, 0, 0]);
    expect(blend(14)).toBeCloseTo(0.5, 6);
    expect(blend(14.999)).toBeCloseTo(1, 4);
    // Without a pause: the last 20 % of the leg. A pause of 0.1 s begins nearly as early, not in a rush at the stop.
    team.legs[0].hold = 0;
    expect([7.9, 9].map(blend)).toEqual([0, expect.closeTo(0.5, 6)]);
    team.legs[0].hold = 0.1;
    expect([8, 9.1].map(blend)).toEqual([0, expect.closeTo(0.5, 1)]);
    // A camera step has the pause for itself.
    team.legs[0].shot = { kind: "trip", name: "", bounds: null };
    expect(blend(9.99)).toBe(0);
  });

  it("a trip without legs has no length", () => {
    const { project, routes, paths } = straightTrip([]);
    expect(buildTimeline(project, routes, paths).duration).toBe(0);
  });
});

describe("trip clock", () => {
  it("formats minutes as a time of day, with the day after midnight", () => {
    expect(formatClock(9 * 60)).toBe("09:00");
    expect(formatClock(23 * 60 + 5)).toBe("23:05");
    expect(formatClock(25 * 60 + 30)).toBe("01:30 (+1d)");
    expect(formatWait(45)).toBe("45 min");
    expect(formatWait(135)).toBe("2 h 15");
  });

  it("rough travel time grows with distance and differs by mode", () => {
    expect(travelMinutes("walk", 5)).toBeGreaterThan(travelMinutes("rail", 5));
    expect(travelMinutes("flight", 1000)).toBeLessThan(travelMinutes("road", 1000));
    expect(travelMinutes("road", 0)).toBeGreaterThanOrEqual(1);
  });

  it("legs without times start at the default time and follow one another", () => {
    const { team, paths } = straightTrip([4, 6]);
    const times = teamSchedule(team, paths[0]);
    expect(times[0].depart).toBe(DEFAULT_START);
    expect(times[0].arrive).toBe(DEFAULT_START + estimateMinutes(team.legs[0], paths[0][0]));
    expect(times[1].depart).toBe(times[0].arrive);
    expect(times.every((t) => t.departEstimated && t.arriveEstimated && !t.conflict)).toBe(true);
  });

  it("entered times win, and a leg that would leave before it arrives is moved and flagged", () => {
    const { team, paths } = straightTrip([4, 6]);
    team.legs[0].depart = 8 * 60;
    team.legs[0].arrive = 10 * 60;
    team.legs[1].depart = 9 * 60 + 50; // 10 minutes before the first leg arrives: pulled forward
    const times = teamSchedule(team, paths[0]);
    expect(times[0]).toMatchObject({ depart: 480, arrive: 600, departEstimated: false, arriveEstimated: false, conflict: false });
    expect(times[1].depart).toBe(600);
    expect(times[1].conflict).toBe(true);
  });

  it("a time earlier than six hours before counts as the next day", () => {
    const { team, paths } = straightTrip([4, 6]);
    team.legs[0].depart = 22 * 60;
    team.legs[0].arrive = 23 * 60;
    team.legs[1].depart = 2 * 60; // 2:00 after a 23:00 arrival: the next night, not a conflict
    const times = teamSchedule(team, paths[0]);
    expect(times[1].depart).toBe(26 * 60);
    expect(times[1].conflict).toBe(false);
  });
});

describe("timeline in clock mode", () => {
  function clockTrip() {
    const trip = straightTrip([5, 5]);
    trip.project.timing.mode = "clock";
    trip.project.timing.scale = 10; // 10 video seconds per trip hour
    const [first, second] = trip.team.legs;
    first.depart = 8 * 60; first.arrive = 9 * 60; // 08:00-09:00
    second.depart = 12 * 60; second.arrive = 13 * 60; // 12:00-13:00, after 3 quiet hours
    return trip;
  }

  it("video time follows the trip clock: an hour of travel is `scale` seconds, long quiet stretches are skipped", () => {
    const { project, routes, paths } = clockTrip();
    const quiet = buildTimeline(project, routes, paths);
    expect(quiet.clockAt(0)).toBe(8 * 60);
    expect(quiet.clockAt(10)).toBe(9 * 60);
    project.timing.skipQuiet = false;
    const full = buildTimeline(project, routes, paths);
    expect(full.duration).toBeCloseTo(10 + 30 + 10, 6); // hour + 3 quiet hours + hour
    expect(quiet.duration).toBeLessThan(full.duration);
  });

  it("the team waits at the stop between legs and says for how long", () => {
    const { project, routes, paths } = clockTrip();
    project.timing.skipQuiet = false;
    const timeline = buildTimeline(project, routes, paths);
    const waiting = timeline.team(0, 25); // 10 s of leg 1, 15 s into the quiet stretch (1.5 h)
    expect(waiting.moment.legIndex).toBe(0);
    expect(waiting.moment.progress).toBeCloseTo(routes[0].legStarts[1], 9);
    expect(waiting.waiting).toBeCloseTo(90, 6); // minutes left until 12:00
    expect(timeline.team(0, 0.0001).waiting).toBeNull();
    expect(timeline.arrivals.map((a) => a.hold)).toEqual([expect.closeTo(30, 6), 0]);
  });

  it("a long wait holds the camera until its last 2 seconds; a very short one isn't rushed", () => {
    const { project, team, routes, paths } = straightTrip([4, 6]);
    Object.assign(project.timing, { mode: "clock", scale: 6, skipQuiet: false });
    Object.assign(team.legs[0], { depart: 540, arrive: 600 });
    Object.assign(team.legs[1], { depart: 720, arrive: 780 });
    // An hour takes 6 seconds: it arrives at 6 s and leaves at 18 s.
    const blend = (time: number) => buildTimeline(project, routes, paths).team(0, time).moment.blend;
    expect([6.1, 15.9].map(blend)).toEqual([0, 0]);
    expect(blend(17)).toBeCloseTo(0.5, 6);
    team.legs[1].depart = 602; // a wait of 0.2 s
    expect(blend(5.5)).toBeGreaterThan(0.3);
  });

  it("two teams meet when one arrives while the other is at the stop (not at the shared start)", () => {
    const { project, team, routes, paths } = clockTrip();
    const other = structuredClone(team);
    other.id = "second";
    other.name = "Second";
    other.stopIds = [...team.stopIds];
    other.legs = structuredClone(team.legs);
    other.legs[0].depart = 8 * 60 + 30; other.legs[0].arrive = 9 * 60 + 30; // arrives at the middle stop while the first team waits
    project.teams.push(other);
    const timeline = buildTimeline(project, [routes[0], routes[0]], [paths[0], paths[0]]);
    expect(timeline.meetUps.map((m) => m.stopId)).toContain(team.stopIds[1]);
    expect(timeline.meetUps.every((m) => m.stopId !== team.stopIds[0])).toBe(true);
  });
});
