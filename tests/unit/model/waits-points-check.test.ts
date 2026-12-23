import { describe, expect, it } from "vitest";
import { buildTimeline } from "../../../src/model/clock";
import { checkTrip } from "../../../src/model/check";
import { scoresAt, signed, timedAwards } from "../../../src/model/points";
import { MAX_WAITS, carryMoves, editWaits, freeWaitAt, timedWaits, waitSpans, waitedProgress, waitWords } from "../../../src/model/waits";
import { itemMoments } from "../../../src/model/itemMoment";
import { easedProgress } from "../../../src/model/geo";
import type { Leg, LegWait } from "../../../src/model/types";
import { straightTrip } from "../../fixtures/trip";

const wait = (at: number, seconds: number, note = ""): LegWait => ({ at, seconds, note });

describe("waits along a leg", () => {
  it("without waits the motion is exactly the leg's curve", () => {
    for (const t of [0, 0.3, 0.7, 1]) expect(waitedProgress(t, "ease", [], 10)).toBe(easedProgress(t, "ease"));
  });

  it("the marker stands still during a wait, and arrives on time", () => {
    const waits = [wait(0.5, 4)];
    const [span] = waitSpans(waits, "linear", 10);
    expect(span.end - span.start).toBeCloseTo(0.4, 6); // 4 of 10 seconds
    const inside = (share: number) => waitedProgress(span.start + (span.end - span.start) * share, "linear", waits, 10);
    // Not exactly flat at the edges (the corners are rounded), but the middle stretch does not move.
    expect(inside(0.5)).toBeCloseTo(0.5, 2);
    expect(Math.abs(inside(0.7) - inside(0.3))).toBeLessThan(0.02);
    expect(waitedProgress(0, "linear", waits, 10)).toBe(0);
    expect(waitedProgress(1, "linear", waits, 10)).toBeCloseTo(1, 9);
  });

  it("never goes backwards, for any number of waits and curve", () => {
    for (const easing of ["linear", "ease", "ease-in", "ease-out"]) {
      const waits = [wait(0.2, 2), wait(0.5, 3), wait(0.9, 1)];
      let last = -1;
      for (let t = 0; t <= 1; t += 0.001) {
        const p = waitedProgress(t, easing, waits, 12);
        expect(p).toBeGreaterThanOrEqual(last - 1e-9);
        last = p;
      }
    }
  });

  it("waits take at most 80 % of the leg: longer ones are shortened in proportion", () => {
    const spans = waitSpans([wait(0.3, 20), wait(0.6, 20)], "linear", 10);
    const waiting = spans.reduce((sum, s) => sum + (s.end - s.start), 0);
    expect(waiting).toBeCloseTo(0.8, 6);
    expect(spans[0].end - spans[0].start).toBeCloseTo(spans[1].end - spans[1].start, 9);
  });

  it("editing tidies waits: tenths of a percent within 5-95 %, 5 % apart, seconds 0.5-30, at most four", () => {
    const leg = { waits: [] as LegWait[], keys: [] as { at: number }[], easing: "ease" } as unknown as Leg;
    editWaits(leg, (w) => w.push(wait(0.123, 100), wait(0.99, 0.1), wait(0.125, 2), wait(0.5, 1), wait(0.6, 1), wait(0.7, 1)), 10);
    expect(leg.waits.length).toBeLessThanOrEqual(MAX_WAITS);
    expect(leg.waits.every((w) => w.at >= 0.05 && w.at <= 0.95 && w.seconds >= 0.5 && w.seconds <= 30)).toBe(true);
    expect(leg.waits.every((w) => Math.abs(w.at * 1000 - Math.round(w.at * 1000)) < 1e-9)).toBe(true);
    for (let i = 1; i < leg.waits.length; i += 1) expect(leg.waits[i].at - leg.waits[i - 1].at).toBeGreaterThanOrEqual(0.049);
  });

  it("changing a wait's place never drops a wait: past its neighbour, or closer together at the end", () => {
    // As the card steps it, with neighbours where a hand left them.
    const waits = [wait(0.3, 1), wait(0.348, 2), wait(0.9, 3), wait(0.95, 4)];
    const leg = { waits, keys: [], easing: "ease" } as unknown as Leg;
    const step = (own: LegWait, by: number) => editWaits(leg, (w) => { own.at = freeWaitAt(w, Math.round((own.at + by) * 20) / 20, by, own) ?? own.at; }, 10);
    const [first, , third] = waits;
    waits[1].at = 0.396;
    step(first, 0.05);
    expect(first.at).toBe(0.45);
    step(first, -0.05);
    expect(first.at).toBe(0.3);
    step(third, 0.05);
    expect(leg.waits.map(({ seconds }) => seconds)).toEqual([1, 2, 3, 4]);
    // Even when a caller asks for a place that is taken.
    editWaits(leg, () => { third.at = 0.949; first.at = 0.94; }, 10);
    expect(leg.waits.map(({ at }) => at)).toEqual([0.396, 0.85, 0.9, 0.95]);
  });

  it("the first wait carries camera moves along so they stay where the marker is, and the last wait undoes it", () => {
    const keys = [{ at: 0.6 }];
    const waits = [wait(0.3, 4)];
    carryMoves(keys, "linear", [], waits, 10);
    // At time share `keys[0].at` the marker has covered 60 % of the way.
    expect(waitedProgress(keys[0].at, "linear", waits, 10)).toBeCloseTo(0.6, 1);
    carryMoves(keys, "linear", waits, [], 10);
    expect(keys[0].at).toBeCloseTo(0.6, 1);
  });

  it("the card says what a wait does to the way, and why it gets no longer", () => {
    const words = (waits: LegWait[], index = 0) => waitWords(waits, index, 7.5).replaceAll("\u00a0", " ");
    expect(words([wait(0.5, 3.5)])).toBe("Comes out of the leg's 7.5 s: the marker does the way in 4 s, 1.9 × as fast as without waits.");
    expect(words([wait(0.3, 1), wait(0.6, 2)])).toBe("The leg's 2 waits take 3 s of its 7.5 s: the marker does the way in 4.5 s, 1.7 × as fast as without waits.");
    expect(words([wait(0.5, 6)])).toBe("Comes out of the leg's 7.5 s: the marker does the way in 1.5 s, 5 × as fast as without waits. Waits take at most 80 % of a leg.");
    expect(words([wait(0.3, 5), wait(0.6, 10)], 1)).toContain("so this one is 4 s long.");
  });

  it("puts waits with a caption in video time", () => {
    const { project, team, routes, paths } = straightTrip([10]);
    team.legs[0].easing = "linear";
    team.legs[0].waits = [wait(0.5, 2, "Lunch")];
    const timeline = buildTimeline(project, routes, paths);
    const [timed] = timedWaits(project, timeline);
    expect(timed).toMatchObject({ team: 0, leg: 0, note: "Lunch" });
    expect(timed.start).toBeGreaterThan(3);
    expect(timed.end - timed.start).toBeCloseTo(2, 1);
  });
});

describe("points", () => {
  it("awards happen at their share of the leg and add up per team", () => {
    const { project, team, routes, paths } = straightTrip([10, 10]);
    team.legs[0].easing = "linear";
    team.legs[0].points = [{ at: 0.5, value: 3, note: "Challenge" }];
    team.legs[1].points = [{ at: 1, value: -1, note: "" }];
    project.video.points = true;
    const timeline = buildTimeline(project, routes, paths);
    const awards = timedAwards(project, timeline);
    expect(awards.map((a) => a.value)).toEqual([3, -1]);
    expect(awards[0].time).toBeCloseTo(5, 2);
    expect(awards[1].time).toBe(20); // on arrival
    expect(scoresAt(project, awards, 4)).toEqual([0]);
    expect(scoresAt(project, awards, 6)).toEqual([3]);
    expect(scoresAt(project, awards, 25)).toEqual([2]);
  });
  it("points off means no awards", () => {
    const { project, team, routes, paths } = straightTrip([10]);
    team.legs[0].points = [{ at: 1, value: 5, note: "" }];
    project.video.points = false;
    expect(timedAwards(project, buildTimeline(project, routes, paths))).toEqual([]);
  });
  it("signs scores with a real minus", () => {
    expect([signed(3), signed(-2), signed(0)]).toEqual(["+3", "−2", "±0"]);
  });
});

describe("trip check", () => {
  const none = () => new Set<number>();
  it("a clean trip has only the short-video note for a long vertical video", () => {
    const { project } = straightTrip([5, 5]);
    expect(checkTrip(project, none, null, 20)).toEqual([]);
    project.video.aspect = "9:16";
    expect(checkTrip(project, none, null, 20)).toEqual([]);
    // 117.6 s of legs plus a 1 s opening and ending: 119.6 s, which is 2:00, never "1:60".
    const long = straightTrip([58.8, 58.8]);
    long.project.video.aspect = "9:16";
    long.project.video.intro = 1;
    long.project.video.outro = 1;
    const seconds = buildTimeline(long.project, long.routes, long.paths).duration;
    expect(seconds).toBeCloseTo(119.6, 9);
    const issues = checkTrip(long.project, none, null, seconds);
    expect(issues).toHaveLength(1);
    expect(issues[0].text).toContain("The video is 2:00 long");
  });
  it("names legs that fell back to straight lines, so the person is told", () => {
    const { project } = straightTrip([5, 5]);
    const issues = checkTrip(project, () => new Set([1]), null, 10);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ level: "warn", target: { kind: "leg", team: 0, index: 1 } });
    expect(issues[0].text).toContain("Stop 2 → Stop 3 is a straight line");
  });
  it("warns about a GPX leg with no track, moved times, and says when credits are off", () => {
    const { project, team } = straightTrip([5, 5]);
    team.legs[0].mode = "gpx";
    project.video.credits = false;
    const issues = checkTrip(project, none, [[{ depart: 0, arrive: 1, departEstimated: false, arriveEstimated: false, conflict: false, departAsked: 0, arriveAsked: 0 }, { depart: 1, arrive: 2, departEstimated: false, arriveEstimated: false, conflict: true, departAsked: 0, arriveAsked: 0 }]], 10);
    expect(issues.map((i) => i.level + ":" + i.text.replace(/Stop \d → Stop \d /, "")).sort()).toEqual([
      "info:Map credits are off: only for strictly private videos.",
      "warn:has no GPX track loaded.",
      "warn:leaves before it can (times were moved).",
    ]);
  });
  it("a leg that starts and ends in the same place is worth a look", () => {
    const { project } = straightTrip([5]);
    project.stops[1].lat = project.stops[0].lat;
    project.stops[1].lng = project.stops[0].lng;
    expect(checkTrip(project, none, null, 5).map((i) => i.level)).toEqual(["info"]);
  });
  it("with several teams, says which team has no route", () => {
    const { project } = straightTrip([5]);
    const second = structuredClone(project.teams[0]);
    second.name = "Team Two";
    second.stopIds = [];
    second.legs = [];
    project.teams.push(second);
    expect(checkTrip(project, none, null, 5).map((i) => i.text)).toContain("Team Two has no route yet (needs two stops).");
  });
});

describe("where the preview's Moment bar edits a leg's moves, detours and waits", () => {
  const setup = () => {
    const { project, routes, paths } = straightTrip([5, 10, 5]);
    const leg = project.teams[0].legs[1];
    leg.duration = 10;
    leg.easing = "ease";
    leg.keys = [{ at: 0.2, zoom: 9, angle: null, look: null }, { at: 0.8, zoom: 7, angle: null, look: null }];
    leg.cameraStops = [{ at: 0.4, hold: 1, flyIn: 0.5, flyOut: 0.5, view: { look: "marker", zoomBy: 2 } }];
    const moments = () => itemMoments(project, buildTimeline(project, routes, paths), 0, 1);
    return { project, leg, moments };
  };
  it("gives each a time in the leg, in order", () => {
    const { leg, moments } = setup();
    const plain = moments();
    expect(plain.moves.every((time) => time !== null)).toBe(true);
    expect(plain.moves[0]!).toBeLessThan(plain.detours[0]!);
    expect(plain.detours[0]!).toBeLessThan(plain.moves[1]!);
    leg.waits = [wait(0.5, 2)];
    const waiting = moments();
    expect([...waiting.moves, ...waiting.detours, ...waiting.waits].every((time) => time !== null)).toBe(true);
  });
  it("has none for what the bar can't show: moves of a leg shown whole, items of a team the camera isn't on", () => {
    const { project, leg, moments } = setup();
    leg.camera = "overview";
    expect(moments().moves).toEqual([null, null]);
    leg.camera = "auto";
    project.teams.push({ ...structuredClone(project.teams[0]), id: "other", legs: [], stopIds: [] });
    project.video.follow = "other";
    expect(moments()).toEqual({ moves: [null, null], detours: [null], waits: [] });
  });
});
