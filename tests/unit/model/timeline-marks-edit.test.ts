import { describe, expect, it } from "vitest";
import { cameraKeysFixture as move, circleFixture as circle, waitFixture as wait, zoomFixture as zoom } from "../../fixtures/marks";
import { buildTimeline } from "../../../src/model/clock";
import { freeKeyAt, moveSpan, moveTimes } from "../../../src/model/cameraKeys";
import { timedStops } from "../../../src/model/cameraStops";
import { EASING_IDS } from "../../../src/model/easing";
import { readProject, serializeProject } from "../../../src/model/project";
import { dragLength, dragPlace, markEdge, markGrips, markLength, markSnaps, placeAtTime, placeOf, placeSnaps, setMarkLength, setPlace, setsOff, stepPlace, timeOfPlace, timingCopy, waitMost, type MarkItem } from "../../../src/model/timelineEdit";
import type { CameraKey, CameraStop, Easing, LegWait, Project } from "../../../src/model/types";
import { waitTimes } from "../../../src/model/waits";
import { straightTrip } from "../../fixtures/trip";

// Dragging waits, camera moves and detours on a leg: what is written is checked against where the video itself puts it.

interface Items { waits?: LegWait[]; keys?: CameraKey[]; cameraStops?: CameraStop[] }

/** A leg of 4 s, then a run of two legs (6 and 2 s set by hand, so the marker's pace changes at the bend) with the items, a pause of 2 s and a last leg. */
function trip(items: Items, easing: Easing = "ease", clock = false) {
  const made = straightTrip([4, 6, 2, 3]);
  const { project, team, routes, paths } = made;
  Object.assign(project.video, { intro: 3, outro: 2 });
  project.stops[2].showMarker = false;
  team.legs[2].hold = 2;
  for (const leg of team.legs.slice(1, 3)) Object.assign(leg, { easing, camera: "follow", ...structuredClone(items) });
  if (clock) {
    Object.assign(project.timing, { mode: "clock", scale: 10, skipQuiet: false });
    [[540, 564], [570, 606], [606, 618], [640, 660]].forEach(([depart, arrive], i) => Object.assign(team.legs[i], { depart, arrive }));
  }
  const timeline = () => buildTimeline(project, routes, paths);
  /** Where the video has an item, by the functions that play it: seconds of the whole video. */
  const played = ({ kind, index }: MarkItem): number => {
    const now = timeline();
    if (kind === "wait") return waitTimes(project, now, 0, 1)[index].start;
    if (kind === "detour") return timedStops(project, now).find((stop) => stop.index === index)!.start;
    const span = now.arrivals.find((arrival) => arrival.leg === 2)!.at;
    return span - 8 + 8 * moveTimes(project, team).find((run) => run.first === 1)!.moves[index].time;
  };
  const put = (item: MarkItem, seconds: number) => setPlace(project, timeline(), item, seconds);
  const place = (item: MarkItem) => placeOf(project, timeline(), item);
  const length = (item: MarkItem) => markLength(project, timeline(), item);
  const stretch = (item: MarkItem, seconds: number) => setMarkLength(project, timeline(), item, seconds);
  return { ...made, lead: team.legs[1], timeline, played, put, place, length, stretch, begin: setsOff(project, timeline(), mark("wait")) };
}
/** The legs as they come back from a file. */
const readLegs = (project: Project) => readProject(JSON.parse(JSON.stringify(serializeProject(project)))).teams[0].legs;
const mark = (kind: MarkItem["kind"], index = 0): MarkItem => ({ kind, team: 0, leg: 1, index });

const WAITS = [wait(0.3, 1.5), wait(0.62, 1)];
describe.each(EASING_IDS)("time and place, %s", (easing) => {
  it.each([["without waits", []], ["with waits", WAITS]])("%s: every place comes back from its time", (_, waits) => {
    const lead = { easing, waits };
    for (const kind of ["move", "detour"] as const) {
      for (let k = 10; k <= 990; k += 7) expect(placeAtTime(lead, kind, 0, timeOfPlace(lead, kind, 0, k / 1000, 8), 8), `${kind} at ${k}`).toBe(k / 1000);
      expect(placeAtTime(lead, kind, 0, timeOfPlace(lead, kind, 0, 0.62, 8), 8)).toBe(0.62);
    }
    // A wait between or beside others; the way before it is squeezed by all of them.
    waits.forEach((_, index) => { for (const at of [0.31, 0.333, 0.5, 0.57]) expect(placeAtTime(lead, "wait", index, timeOfPlace(lead, "wait", index, at, 8), 8)).toBe(at); });
    expect(placeAtTime(lead, "detour", 0, 1, 8)).toBe(1);
  });

  it.each([["seconds", false], ["trip clock", true]])("%s: an item dragged to a moment is there in the video", (_, clock) => {
    // On a run whose parts were timed by hand, each kind alone, and all of them on a leg with waits, moves with and without lengths.
    const cases: [Items, MarkItem][] = [
      [{ waits: [wait(0.5, 2)] }, mark("wait")], [{ waits: WAITS }, mark("wait", 1)], [{ keys: [move(0.5, 9)] }, mark("move")], [{ keys: [move(0.2, 9, { seconds: 1 }), move(0.6, 7)] }, mark("move", 1)],
      [{ keys: [move(0.2, 9), move(0.6, 7, { seconds: 1, anchor: "centre" })], waits: [wait(0.2, 1)] }, mark("move", 1)], [{ cameraStops: [zoom(0.5)] }, mark("detour")], [{ cameraStops: [zoom(0.5)], waits: [wait(0.1, 1.5)] }, mark("detour")],
    ];
    for (const [items, item] of cases) {
      const made = trip(items, easing, clock);
      const before = made.timeline().duration;
      for (const seconds of [5.2, 3.7, 4.4]) {
        // As far as it may go: with a steep curve 5 % of the way comes late.
        const { min, max } = made.place(item);
        made.put(item, seconds);
        expect(made.played(item) - made.begin, `${item.kind} ${JSON.stringify(items)}`).toBeCloseTo(Math.max(min, Math.min(max, seconds)), 1);
        expect(made.place(item).value).toBeCloseTo(made.played(item) - made.begin, 3);
      }
      // Its run stays one leg, nothing else gets longer or moves along the way.
      expect(made.team.legs[2].waits).toEqual(made.lead.waits);
      expect([made.team.legs[2].keys, made.team.legs[2].cameraStops]).toEqual([made.lead.keys, made.lead.cameraStops]);
      expect(made.timeline().duration).toBe(before);
    }
  });
});

describe("dragging an item", () => {
  it("stops at its neighbours and at the leg's ends", () => {
    const { lead, put, place, played, begin } = trip({ waits: [wait(0.3, 1), wait(0.6, 1)], keys: [move(0.2, 9), move(0.5, 7, { seconds: 1 }), move(0.8, 5, { seconds: 1, anchor: "start" })], cameraStops: [zoom(0.3), zoom(0.8)] }, "linear");
    put(mark("wait", 0), 8);
    expect(lead.waits[0].at).toBe(0.55);
    put(mark("wait", 1), 0);
    expect(lead.waits.map(({ at }) => at)).toEqual([0.55, 0.6]);
    put(mark("wait", 1), 99);
    expect(lead.waits[1].at).toBe(0.95);
    // A move keeps the time it takes; an automatic one is never squeezed to a cut.
    expect(place(mark("move", 1))).toMatchObject({ min: 1.6 + 1, max: 0.79 * 8, edges: [-1, 0] });
    expect(place(mark("move", 0)).max).toBeCloseTo(3, 6);
    expect(place(mark("move", 2)).max).toBeCloseTo(7, 6);
    // A detour, flights included, ends before the next one leaves; the last can start on arrival.
    put(mark("detour", 0), place(mark("detour", 0)).max);
    expect(played(mark("detour", 0)) + 2).toBeCloseTo(played(mark("detour", 1)), 1);
    put(mark("detour", 1), 8);
    expect(lead.cameraStops[1].at).toBe(1);
    expect(played(mark("detour", 1)) - begin).toBeCloseTo(8, 6);
    // Neighbours that are too near already (a file): it stays, and can only go away from them.
    lead.cameraStops[1].at = 0.35;
    const near = place(mark("detour", 1));
    expect(near.value).toBe(near.min);
  });

  it("a detour never starts in the middle of a wait: before or after it, whichever is nearer", () => {
    const { lead, put, begin, played } = trip({ waits: [wait(0.5, 4)], cameraStops: [zoom(0.2)] }, "linear");
    put(mark("detour"), 2.8);
    expect(played(mark("detour")) - begin).toBeLessThan(2.6);
    put(mark("detour"), 5.6);
    expect(lead.cameraStops[0].at).toBe(0.501);
    expect(played(mark("detour")) - begin).toBeGreaterThan(5.5);
  });

  it("sticks where its start or its end meets something, unless Alt is held", () => {
    const { project, timeline, put, played, begin } = trip({ waits: [wait(0.5, 2)], keys: [move(0.1, 9), move(0.9, 7, { seconds: 1.5 })], cameraStops: [zoom(0.2)] });
    const wide = { fine: false, reach: 0.3 };
    for (const item of [mark("wait"), mark("move", 1), mark("detour")]) {
      const at = placeOf(project, timeline(), item);
      const snaps = placeSnaps(project, timeline(), item, begin + 4.9);
      const head = snaps.filter(({ what }) => what === "at the play head");
      expect(head.map(({ value }) => +(4.9 - value).toFixed(3))).toEqual(at.edges.map((edge) => +edge.toFixed(3)));
      const { value, what } = dragPlace(at, head[0].value - at.value + 0.05, { ...wide, snaps: head });
      expect([value, what]).toEqual([head[0].value, "at the play head"]);
      expect(dragPlace(at, head[0].value - at.value + 0.05, { ...wide, snaps: head, fine: true }).value).toBeCloseTo(head[0].value + 0.05, 9);
      put(item, value);
      expect(played(item) + at.edges[0], item.kind).toBeCloseTo(begin + 4.9, 1);
    }
    // Back near where it was: exactly there, no change.
    const at = placeOf(project, timeline(), mark("wait"));
    expect(dragPlace(at, 0.1, { ...wide, snaps: [] }).value).toBe(at.value);
    // A wait takes detours along, so it doesn't stick to them; a move does.
    const names = (item: MarkItem) => placeSnaps(project, timeline(), item, 0).map(({ what }) => what).join();
    expect(names(mark("wait"))).not.toContain("detour");
    expect(names(mark("wait"))).toContain("at the start of move 2");
    expect(names(mark("move"))).toContain("at the end of detour 1");
  });

  it("arrow keys go on by a tenth of a second, or by one step where the marker creeps", () => {
    const { project, timeline, place, lead } = trip({ keys: [move(0.01, 9), move(0.5, 7)] }, "ease");
    const [first, second] = [place(mark("move", 0)).value, place(mark("move", 1)).value];
    stepPlace(project, timeline(), mark("move", 1), 1);
    expect(place(mark("move", 1)).value).toBeCloseTo(second + 0.1, 2);
    expect(stepPlace(project, timeline(), mark("move", 0), -1), "at the leg's start already").toBe(false);
    lead.easing = "snappy";
    lead.keys[0].at = 0.01;
    const long = place(mark("move", 0)).value;
    stepPlace(project, timeline(), mark("move", 0), 1);
    expect(place(mark("move", 0)).value).toBeGreaterThan(long);
    expect(first).toBeGreaterThan(0);
  });

  it("a circle takes its pause along: dragged to the arrival, made longer, dragged off again", () => {
    const circle = { ...zoom(0.5), flyIn: 0.5, hold: 2.5, flyOut: 2, view: { look: "stop" as const, turnBy: 90 } };
    const { team, put, stretch, project } = trip({ cameraStops: [circle] }, "linear");
    project.video.view3d.mode = "tilt";
    expect(team.legs[2].hold).toBe(2);
    put(mark("detour"), 99);
    expect([team.legs[1].cameraStops[0].at, team.legs[2].hold]).toEqual([1, 5]);
    stretch(mark("detour"), 4.5);
    expect(team.legs[2].hold).toBe(7);
    put(mark("detour"), 5);
    expect(team.legs[2].hold).toBe(2);
  });

  it("a limit inside a wait is a limit: no jump past the wait into the next detour", () => {
    // The wait lasts from 2 to 5 s; the second detour starts at 5.8 s, so the first (2 s) can start at 3.8 s at the latest.
    const { project, timeline, put, played, begin, lead } = trip({ waits: [wait(0.4, 3)], cameraStops: [zoom(0.2), zoom(0.56)] }, "linear");
    const clear = () => expect(played(mark("detour", 0)) + 2).toBeLessThanOrEqual(played(mark("detour", 1)) + 1e-6);
    expect(played(mark("detour", 1)) - begin).toBeCloseTo(5.8, 6);
    put(mark("detour", 0), 99);
    expect(lead.cameraStops[0].at, "as the wait begins").toBe(0.4);
    clear();
    expect(stepPlace(project, timeline(), mark("detour", 0), 1), "the next step would be past the wait").toBe(false);
    clear();
  });
});

describe("how long an item is", () => {
  it.each<[string, Items, MarkItem, number, number]>([
    ["wait", { waits: [wait(0.5, 2)] }, mark("wait"), 2, 3.5], ["move", { keys: [move(0.2, 8), move(0.8, 7, { seconds: 1, anchor: "end" })] }, mark("move", 1), 1, 2.5], ["detour", { cameraStops: [zoom(0.5)] }, mark("detour"), 1, 2.5],
  ])("%s: the new length, only there, and back", (_, items, item, was, next) => {
    const { project, length, stretch, team } = trip(items);
    const before = timingCopy(project);
    expect(length(item).value).toBe(was);
    expect(stretch(item, was)).toBe(false);
    expect(stretch(item, next)).toBe(true);
    expect(length(item).value).toBe(next);
    expect(before.teams[0].legs[1], "a copy keeps its own").not.toEqual(team.legs[1]);
    expect(team.legs[2]).toMatchObject({ waits: team.legs[1].waits, keys: team.legs[1].keys, cameraStops: team.legs[1].cameraStops });
    stretch(item, was);
    expect(project).toEqual(before);
  });

  it("a wait leaves a fifth of the leg to the way; waits that took more get the seconds they really had", () => {
    const { length, stretch, lead } = trip({ waits: [wait(0.3, 1), wait(0.6, 1)] });
    expect(length(mark("wait", 1))).toEqual({ value: 1, min: 0.5, max: 5.4 });
    stretch(mark("wait", 1), 20);
    expect(lead.waits.map(({ seconds }) => seconds)).toEqual([1, 5.4]);
    Object.assign(lead, { waits: [wait(0.3, 10), wait(0.6, 30)] });
    expect(length(mark("wait", 1))).toEqual({ value: 4.8, min: 0.5, max: 4.8 });
    stretch(mark("wait", 1), 4);
    expect(lead.waits.map(({ seconds }) => seconds)).toEqual([1.6, 4]);
  });

  it("a move grows away from its point up to its neighbours; an automatic one gets a length", () => {
    const { project, timeline, length, stretch, lead } = trip({ keys: [move(0.25, 9), move(0.5, 7), move(0.75, 5, { seconds: 1, anchor: "centre" })] }, "linear");
    const span = (k: number) => { const { from, to } = moveSpan(lead, lead.keys[k], 8); return [from, to].map((share) => Math.round(share * 8e4) / 1e4); };
    expect([length(mark("move", 1)).value, markGrips(project, mark("move", 1))]).toEqual([2, ["start"]]);
    stretch(mark("move", 1), 1.5);
    expect(lead.keys[1]).toMatchObject({ at: 0.5, seconds: 1.5, anchor: "end" });
    expect([span(1), span(0)]).toEqual([[2.5, 4], [0, 2]]);
    expect(markEdge(project, timeline(), mark("move", 1)) - setsOff(project, timeline(), mark("move", 1))).toBeCloseTo(2.5, 6);
    stretch(mark("move", 1), 9);
    expect(span(1), "up to the move before").toEqual([2, 4]);
    expect(markGrips(project, mark("move", 2))).toEqual(["start", "end"]);
    stretch(mark("move", 2), 9);
    expect(span(2), "on both sides, to the leg's end").toEqual([4, 8]);
    lead.keys[2] = move(0.75, 5, { seconds: 1, anchor: "start" });
    stretch(mark("move", 2), 9);
    expect(span(2)).toEqual([6, 8]);
  });

  it("a length of its own is at most what a file keeps, also of an automatic move that takes longer", () => {
    const { project, team, length, stretch, lead } = trip({ keys: [move(0.9, 7)] }, "linear");
    team.legs[1].duration = 20;
    const { value, max } = length(mark("move"));
    expect([value > 19, max]).toEqual([true, 10]);
    // Longer still, or a hand that hardly moved: it stays automatic.
    expect([stretch(mark("move"), value + 0.5), stretch(mark("move"), value)]).toEqual([false, false]);
    expect(dragLength({ min: 0.5, max }, value, 0.02, { fine: false, snaps: [], reach: 0.1 }).value).toBe(value);
    expect(lead.keys[0].seconds).toBeUndefined();
    stretch(mark("move"), value - 1);
    expect(lead.keys[0].seconds).toBe(10);
    expect(readLegs(project)[1].keys[0].seconds).toBe(10);
  });

  it("the card's + never makes a wait shorter, also when the leg's waits are shortened together", () => {
    const waits = [wait(0.3, 4), wait(0.6, 4)];
    for (let press = 0; press < 3; press += 1) waits[0].seconds = Math.min(waitMost(waits, 0, 6), waits[0].seconds + 0.5);
    expect(waits[0].seconds).toBe(4);
    expect(waitMost([wait(0.3, 1), wait(0.6, 1)], 0, 8)).toBe(5.4);
  });

  it("a circle's way back follows its stay, and it ends before the next detour", () => {
    const { project, length, stretch, lead } = trip({ cameraStops: [circle(0.1, 1), zoom(1)] }, "linear");
    project.video.view3d.mode = "free";
    const most = length(mark("detour", 0)).max;
    expect(most).toBeLessThan(6);
    stretch(mark("detour", 0), most);
    const [first] = lead.cameraStops;
    expect(first).toMatchObject({ hold: 3.2, flyOut: 3.5 });
    expect(0.8 + first.flyIn + first.hold + first.flyOut).toBeCloseTo(8, 6);
  });

  it("sticks: a length written there puts the edge on it", () => {
    const { project, timeline, stretch, begin } = trip({ waits: [wait(0.5, 1)], keys: [move(0.1, 9), move(0.9, 7)], cameraStops: [zoom(0.2)] }, "linear");
    for (const [item, head, edge] of [[mark("wait"), 5.2, 5.2], [mark("move", 1), 4.6, 4.6], [mark("detour"), 5.5, 5]] as const) {
      const snap = markSnaps(project, timeline(), item, begin + head).find(({ what }) => what === "at the play head")!;
      stretch(item, snap.value);
      // The wait's own end moves by less than it grows. A detour's edge is where it is back (here 0.5 s after its stay).
      expect(markEdge(project, timeline(), item) - begin, item.kind).toBeCloseTo(edge, 1);
    }
  });
});

it("a file keeps places on tenths of a percent", () => {
  const { project } = trip({ waits: [wait(0.333, 1)], keys: [move(0.217, 9), move(0.227, 8)], cameraStops: [zoom(0.456)] });
  // The card's steps of 1 % keep clear of a move between two of them.
  expect(freeKeyAt([move(0.234, 9)], 0.24, 0.01)).toBe(0.25);
  const [, leg] = readLegs(project);
  expect([...leg.waits, ...leg.keys, ...leg.cameraStops].map(({ at }) => at)).toEqual([0.333, 0.217, 0.227, 0.456]);
});

it("nearest neighbours all come back from a file, whatever the rounding makes of their distance", () => {
  const { project, team } = trip({});
  const [leg] = team.legs.slice(1);
  project.stops[2].showMarker = true;
  const lost: string[] = [];
  for (const [kind, apart, from, to] of [["cameraStops", 5, 10, 995], ["keys", 10, 10, 980], ["waits", 50, 50, 900]] as const) {
    for (let k = from; k <= to; k += 1) {
      const [a, b] = [k / 1000, (k + apart) / 1000];
      Object.assign(leg, { cameraStops: [], keys: [], waits: [], [kind]: kind === "keys" ? [move(a, 9), move(b, 8)] : kind === "waits" ? [wait(a, 1), wait(b, 1)] : [zoom(a), zoom(b)] });
      const read = readLegs(project)[1][kind].map(({ at }) => at);
      if (read[0] !== a || read[1] !== b) lost.push(`${kind} ${a} ${b}`);
    }
  }
  expect(lost).toEqual([]);
});
