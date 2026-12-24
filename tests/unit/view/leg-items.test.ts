import { describe, expect, it } from "vitest";
import { buildTimeline } from "../../../src/model/clock";
import { itemMoments } from "../../../src/model/itemMoment";
import { legView, shareOf, stack, timeAt, type LegItem } from "../../../src/view/legItems";
import { setSwitch, switchPlace, switchSnaps, type SwitchItem } from "../../../src/model/timelineEdit";
import { samePick } from "../../../src/view/itemCard";
import { barTicks } from "../../../src/view/timelineMarks";
import { straightTrip } from "../../fixtures/trip";

// The close-up's items as data: each at the second the video shows it, a run of legs as one leg.

const wait = (at: number, seconds: number, note = "") => ({ at, seconds, note });
const move = (at: number, zoom: number, own = {}) => ({ at, zoom, angle: null, look: null, ...own });
const circle = { at: 1, hold: 1.5, flyIn: 0.5, flyOut: 2, view: { look: "stop" as const, turnBy: 60 } };

function trip(clock = false) {
  const trip = straightTrip([4, 8, 5]);
  const { project, team } = trip;
  Object.assign(project.video, { intro: 3, outro: 2 });
  Object.assign(team.legs[1], { hold: 2, event: "Missed the train", camera: "follow", waits: [wait(0.4, 2, "Lunch")],
    keys: [move(0.25, 9), move(0.75, 7, { seconds: 2, anchor: "end" })], cameraStops: [structuredClone(circle)] });
  if (clock) {
    Object.assign(project.timing, { mode: "clock", scale: 10, skipQuiet: false });
    team.legs.forEach((leg, i) => Object.assign(leg, { depart: 540 + 80 * i, arrive: 600 + 80 * i }));
  }
  return trip;
}
const items = (view: ReturnType<typeof legView>) => Object.fromEntries(view!.lanes.flatMap((lane) => lane.rows.flat()).map((item) => [item.id, item]));

describe.each([["seconds", false], ["trip clock", true]] as const)("a leg's items: %s", (_, clock) => {
  const { project, routes, paths } = trip(clock);
  const timeline = buildTimeline(project, routes, paths);
  const view = legView(project, timeline, routes, 0, 1)!;
  const by = items(view);
  const progress = (time: number) => timeline.team(0, time).moment.progress;

  it("each sits where the video shows it", () => {
    expect(view.lanes.map((lane) => lane.name)).toEqual(["marker", "moves", "detours", "screen"]);
    // Standing still during the wait, on the way before and after it, at the stop from the arrival on
    // (it eases into and out of the wait).
    const way = (time: number) => progress(time + 0.05) - progress(time - 0.05);
    expect(way((by["wait:0"].start + by["wait:0"].end) / 2)).toBeLessThan(0.05 * way(by["wait:0"].start - 0.6));
    expect(by["travel:0"].end).toBeCloseTo(by["wait:0"].start, 6);
    expect(by["travel:1"].start).toBeCloseTo(by["wait:0"].end, 6);
    expect(progress(view.arrive)).toBeCloseTo(routes[0].legStarts[2], 3);
    expect(by[clock ? "clockwait:0" : "pause:0"]).toMatchObject({ start: view.arrive, end: view.until });
    // A move happens where its card's play button shows it; its own length ends there, an automatic one starts at the move before.
    const { moves, detours } = itemMoments(project, timeline, 0, 1);
    expect(by["move:1"].end).toBeCloseTo(moves[1]!, 1);
    expect(by["move:1"].end - by["move:1"].start).toBeCloseTo(2, 1);
    expect([by["move:0"].auto, by["move:1"].auto]).toEqual([true, false]);
    expect(by["move:0"].start).toBeCloseTo(view.start, 6);
    // The circle: from the arrival, its flights and its stay.
    expect(by["detour:0"]).toMatchObject({ show: detours[0], flyIn: 0.5 });
    expect(by["detour:0"].start).toBeCloseTo(view.arrive, 6);
    expect(by["detour:0"].end - by["detour:0"].start).toBeCloseTo(0.5 + 1.5 + by["detour:0"].flyOut!, 6);
    expect(by["caption:0"]).toMatchObject({ start: by["wait:0"].start, pick: { kind: "wait", index: 0 } });
    expect(by["event:0"].start).toBeCloseTo(view.arrive, 6);
    // What can be dragged: on the trip clock the wait at the stop is a matter of its times. After a pause there is room to pull it on.
    expect(["wait:0", "move:0", "move:1", "detour:0", "pause:0", "clockwait:0", "event:0"].filter((id) => by[id]?.drag)).toEqual(["wait:0", "move:0", "move:1", "detour:0", ...(clock ? [] : ["pause:0"])]);
    if (!clock) expect(view.end).toBeGreaterThanOrEqual(view.until + 1);
    expect(legView(project, timeline, routes, 0, 1, 20)!.end, "while dragging it keeps its scale").toBe(view.start + 20);
  });

  it("seconds and places on the bar lead to each other, and the ruler is the video's", () => {
    for (const time of [view.start, by["wait:0"].start, view.end]) expect(timeAt(view, shareOf(view, time))).toBeCloseTo(time, 9);
    expect([shareOf(view, view.start), shareOf(view, view.end)]).toEqual([0, 1]);
    const ticks = barTicks(timeline, 800, { from: view.start, to: view.end });
    expect(ticks.length).toBeGreaterThan(3);
    if (!clock) for (const tick of ticks) {
      const [minutes, seconds] = tick.text.split(":").map(Number);
      expect(timeAt(view, tick.at)).toBeCloseTo(minutes * 60 + seconds, 6);
    }
  });

  it("the zoom line goes where the moves do", () => {
    const zoomAt = (time: number) => view.zoom.reduce((best, point) => (Math.abs(point.at - shareOf(view, time)) < Math.abs(best.at - shareOf(view, time)) ? point : best)).zoom;
    expect(zoomAt(by["move:0"].end)).toBeCloseTo(9, 0);
    expect(zoomAt(by["move:1"].end)).toBeCloseTo(7, 0);
  });
});

it("a run of legs joined at bend points is one leg, whichever part is asked for", () => {
  const { project, team, routes, paths } = trip();
  project.stops.find((stop) => stop.id === team.stopIds[1])!.showMarker = false;
  Object.assign(team.legs[0], structuredClone({ camera: "follow", waits: team.legs[1].waits, keys: team.legs[1].keys, cameraStops: team.legs[1].cameraStops }));
  const timeline = buildTimeline(project, routes, paths);
  const [first, second] = [0, 1].map((index) => legView(project, timeline, routes, 0, index)!);
  expect(second).toEqual(first);
  expect(first).toMatchObject({ first: 0, last: 1, number: 1, count: 2, start: 3 });
  const by = items(first);
  // The wait is at 40 % of the whole run, the pause and the event at its last leg.
  expect(by["wait:0"].start).toBeGreaterThan(first.start + 0.3 * 10);
  expect(by["pause:0"].start).toBeCloseTo(first.arrive, 6);
  expect(by["event:0"].text).toContain("Missed the train");
});

it("only the lanes with something on them; what overlaps goes into rows of its own", () => {
  const { project, routes, paths } = trip();
  const plain = legView(project, buildTimeline(project, routes, paths), routes, 0, 2)!;
  expect(plain.lanes.map((lane) => lane.name)).toEqual(["marker"]);
  expect(plain.zoom).toEqual([]);
  const at = (start: number, end: number) => ({ start, end }) as LegItem;
  const rows = stack([at(4, 6), at(0, 3), at(2, 5), at(3, 4)]);
  expect(rows.map((row) => row.map((item) => item.start))).toEqual([[0, 3, 4], [2]]);
});

it("without routes the items are there too; a leg that isn't there has no close-up", () => {
  const { project } = trip();
  const view = legView(project, buildTimeline(project, [], []), [], 0, 1)!;
  expect(items(view)).toHaveProperty("wait:0");
  expect(legView(project, buildTimeline(project, [], []), [], 0, 9)).toBeNull();
});

it("the picked item after an undo: the same number, the same item, or none when the undone step added it", () => {
  const { team } = trip();
  const [one, two] = [team.legs[0], team.legs[1]];
  const with_ = (...keys: ReturnType<typeof move>[]) => ({ ...one, keys });
  const [a, b, added] = [move(0.2, 9), move(0.8, 7), move(0.5, 8)];
  expect(samePick(with_(a, { ...b, zoom: 5 }), with_(a, b), "move:1")).toBe("move:1");
  expect(samePick(with_(a, added, b), with_(a, b), "move:1")).toBeNull();
  expect(samePick(with_(a, added, b), with_(a, b), "move:2")).toBe("move:1");
  expect(samePick(two, two, "event:0")).toBe("event:0");
  expect(samePick(undefined, undefined, "wait:0")).toBeNull();
});

describe("who the camera is with", () => {
  /** Two teams on the same legs; the leg shown is 7–17 s of the video. The camera goes to Blue at 10 s and shows everyone from 14 s on. */
  function race(switches = [{ at: 10, follow: "blue" }, { at: 14, follow: "all" }]) {
    const { project, team, routes, paths } = trip();
    project.teams.push({ ...structuredClone(team), id: "blue", name: "Team Blue", color: "#00f", stopIds: [...team.stopIds] });
    Object.assign(project.video, { follow: team.id, switches });
    return { project, team, view: (t = 0) => { const all = [routes[0], routes[0]]; return legView(project, buildTimeline(project, all, [paths[0], paths[0]]), all, t, 1)!; }, timeline: () => buildTimeline(project, [routes[0], routes[0]], [paths[0], paths[0]]) };
  }

  it("has a lane with each switch where it happens, and names whose items don't play", () => {
    const { view, team } = race();
    const lane = view().lanes.find(({ name }) => name === "camera")!;
    expect(lane.rows).toHaveLength(1);
    expect(lane.rows[0].map(({ id, start, end, text }) => [id, start, end, text])).toEqual([["with:0", 7, 10, team.name], ["follow:0", 10, 14, "Team Blue"], ["follow:1", 14, view().end, "Everyone"]]);
    expect(lane.rows[0][1].title).toBe(`Camera is with Team Blue from 0:10.0: the camera moves and detours of ${team.name} don't play`);
    // Only what happens on the leg can be moved there; one from before it can still be picked.
    const early = race([{ at: 2, follow: "blue" }]).view().lanes.find(({ name }) => name === "camera")!.rows[0];
    expect([lane.rows[0][1].drag, early[0].id, early[0].drag]).toEqual([{ kind: "follow", index: 0 }, "follow:0", undefined]);
  });

  it("without a switch only when the camera is with another team", () => {
    const { view } = race([]);
    expect(view(0).lanes.map(({ name }) => name)).not.toContain("camera");
    expect(view(1).lanes.map(({ name }) => name)).toContain("camera");
  });

  it("a look at a moment has a lane too, holds until the next one, and moves up to its neighbours", () => {
    const { project, view, timeline } = race([]);
    project.video.lookMoments = [{ at: 2, look: "main", lookChange: { seconds: 1 } }, { at: 9, look: null, lookChange: null }, { at: 40, look: "main", lookChange: null }];
    const lane = view().lanes.find(({ name }) => name === "looks")!;
    expect(lane.rows[0].map(({ id, start, end, text, drag }) => [id, start, end, text, Boolean(drag)])).toEqual([["look:0", 7, 9, "Atlas", false], ["look:1", 9, view().end, "The legs' looks", true]]);
    const item: SwitchItem = { kind: "look", index: 1 };
    expect(switchPlace(project, timeline(), item)).toMatchObject({ value: 9, min: 2.3 });
    expect(setSwitch(project, timeline(), item, 1)).toBe(true);
    expect(project.video.lookMoments.map(({ at }) => at)).toEqual([2, 2.3, 40]);
  });

  it("a switch moves in tenths, up to its neighbours, and sticks to every team's stops", () => {
    const { project, timeline } = race();
    const item: SwitchItem = { kind: "follow", index: 1 };
    expect(switchPlace(project, timeline(), item)).toMatchObject({ value: 14, min: 10.3, max: timeline().duration });
    expect(switchSnaps(project, timeline(), 5).map(({ what }) => what)).toEqual(expect.arrayContaining(["at the play head", "Team Blue reaches Stop 3", `${project.teams[0].name} leaves Stop 3`]));
    expect(setSwitch(project, timeline(), item, 9)).toBe(true);
    expect(setSwitch(project, timeline(), item, 9)).toBe(false);
    expect(project.video.switches.map(({ at }) => at)).toEqual([10, 10.3]);
  });
});
