import { describe, expect, it } from "vitest";
import { buildTimeline } from "../../../src/model/clock";
import { legAtTime, legSpans } from "../../../src/model/timelineEdit";
import { barTicks, timelineMarks } from "../../../src/view/timelineMarks";
import { straightTrip } from "../../fixtures/trip";

// The bar has one scale in both timing modes: seconds of the whole video, opening and ending included.

function trip(clock = false) {
  const trip = straightTrip([4, 6, 5]);
  const { project, team } = trip;
  Object.assign(project.video, { intro: 3, outro: 2, points: true });
  team.legs[0].hold = 2;
  team.legs[1].event = "Missed the train";
  team.legs[1].waits = [{ at: 0.5, seconds: 1, note: "" }];
  team.legs[1].keys = [{ at: 0.4, zoom: 11, angle: null, look: null }];
  team.legs[2].points = [{ at: 1, value: 2, note: "" }];
  team.legs[2].cameraStops = [{ at: 0.2, hold: 1, flyIn: 0.5, flyOut: 0.5, view: { look: "marker", zoomBy: 2 } }];
  project.video.switches = [{ at: 7.5, follow: team.id }];
  project.video.lookMoments = [{ at: 6, look: "main", lookChange: { seconds: 2 } }, { at: 7, look: null, lookChange: null }];
  if (clock) {
    Object.assign(project.timing, { mode: "clock", scale: 10, skipQuiet: true });
    Object.assign(team.legs[0], { depart: 8 * 60, arrive: 9 * 60 });
    Object.assign(team.legs[1], { depart: 12 * 60, arrive: 13 * 60 });
    Object.assign(team.legs[2], { depart: 13 * 60 + 3, arrive: 14 * 60 });
  }
  return trip;
}

describe.each([["seconds", false], ["trip clock", true]] as const)("the bar's scale: %s", (_, clock) => {
  const { project, routes, paths } = trip(clock);
  const timeline = buildTimeline(project, routes, paths);

  it("every leg starts and arrives where the video shows it", () => {
    const spans = legSpans(project, timeline, 0);
    expect(spans[0].start).toBe(3);
    spans.forEach((span, i) => {
      expect(span.arrive).toBeCloseTo(timeline.arrivals[i].at, 6);
      expect(timeline.team(0, span.start + 0.01).moment).toMatchObject({ legIndex: i });
      expect(timeline.team(0, span.arrive).moment.progress).toBeCloseTo(routes[0].legStarts[i + 1], 3);
      expect(span.until).toBeCloseTo(spans[i + 1]?.start ?? span.arrive + (clock ? 0 : project.teams[0].legs[i].hold), 6);
      expect(legAtTime(spans, (span.start + span.arrive) / 2)).toBe(i);
    });
    expect(spans.at(-1)!.until + 2).toBeCloseTo(timeline.duration, 6);
  });

  it("every mark sits at its second of the video", () => {
    const marks = timelineMarks(project, 0, timeline);
    expect(new Set(marks.map((mark) => mark.kind))).toEqual(new Set([clock ? "clockwait" : "pause", "event", "wait", "move", "zoom", "follow", "points", "look"]));
    for (const mark of marks) expect(mark.at).toBeCloseTo(mark.time / timeline.duration, 9);
    const at = (kind: string) => marks.find((mark) => mark.kind === kind)!;
    expect(at("follow").time).toBe(7.5);
    // A look shows once it has faded in: before the next one begins at the latest.
    expect(at("look")).toMatchObject({ time: 6, length: 1, title: "Map look · Atlas" });
    expect(at("event").time).toBeCloseTo(timeline.arrivals[1].at, 6);
    expect(at("points").time).toBeCloseTo(timeline.arrivals[2].at, 3);
    expect(at("zoom").span * timeline.duration).toBeCloseTo(2, 6);
    // The marker stands still in the middle of the wait's stripe (it eases into and out of it).
    const wait = at("wait");
    const way = (time: number) => timeline.team(0, time + 0.05).moment.progress - timeline.team(0, time - 0.05).moment.progress;
    expect(wait.span * timeline.duration).toBeCloseTo(1, 6);
    expect(way(wait.time + 0.5)).toBeLessThan(0.05 * way(wait.time - 0.6));
  });
});

it("the bar needs no routes: legs and marks are there while they are worked out", () => {
  const { project } = trip();
  const timeline = buildTimeline(project, [], []);
  expect(timelineMarks(project, 0, timeline).length).toBeGreaterThan(5);
});

it("a skipped quiet stretch is as narrow as it plays, and trip minutes lead back to video seconds", () => {
  const { project, routes, paths } = trip(true);
  const timeline = buildTimeline(project, routes, paths);
  expect(timeline.skipped).toHaveLength(1);
  expect(timeline.skipped[0]).toMatchObject({ from: 9 * 60, to: 12 * 60 });
  expect(timeline.skipped[0].until - timeline.skipped[0].at).toBeCloseTo(0.8, 6);
  for (const minutes of [8 * 60, 8.5 * 60, 11 * 60, 12.75 * 60, 14 * 60]) expect(timeline.clockAt(timeline.videoAt(minutes)!)).toBeCloseTo(minutes, 6);
  project.timing.skipQuiet = false;
  expect(buildTimeline(project, routes, paths).skipped).toEqual([]);
});

it("labels: seconds from 0:00, times of day on the trip clock, never touching", () => {
  const apart = (ticks: { at: number; text: string }[], width: number) => ticks.slice(1).every((tick, i) => (tick.at - ticks[i].at) * width >= ((tick.text.length + ticks[i].text.length) / 2) * 7);
  for (const width of [300, 950, 1800]) {
    const seconds = trip();
    const ticks = barTicks(buildTimeline(seconds.project, seconds.routes, seconds.paths), width);
    expect(ticks[0]).toEqual({ at: 0, text: "0:00" });
    expect(ticks.length).toBeGreaterThan(2);
    expect(apart(ticks, width)).toBe(true);
    const clock = trip(true);
    clock.team.legs[2].arrive = 26 * 60;
    const timeline = buildTimeline(clock.project, clock.routes, clock.paths);
    const times = barTicks(timeline, width);
    expect(times.length).toBeGreaterThan(2);
    expect(times.filter((tick) => tick.text.startsWith("+1d"))).toHaveLength(1);
    expect(apart(times, width)).toBe(true);
    for (const tick of times) expect(tick.text).toMatch(/^(\+1d )?\d\d:\d\d$/);
  }
});
