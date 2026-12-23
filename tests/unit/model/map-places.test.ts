import { describe, expect, it } from "vitest";
import { cameraKeysFixture as move, circleFixture as circle, waitFixture as wait, zoomFixture as zoom } from "../../fixtures/marks";
import { straightTrip } from "../../fixtures/trip";
import { buildTimeline } from "../../../src/model/clock";
import { Route } from "../../../src/model/Route";
import { placeAtSpot, placeOf, setPlace, spotOf, timeAtSpot, timingCopy, wayOn, type MarkItem } from "../../../src/model/timelineEdit";
import type { LatLng, LegWait } from "../../../src/model/types";
import { waitTimes } from "../../../src/model/waits";
import { mapPins, moveStretch, placePins, type Placed, type Spot } from "../../../src/view/mapPins";

// Items on the map: from a stored place to a point on the route and back, checked against where the video's marker is.

const ZOOM = 8;
/** 2.5 degrees east with a bend, and the same way home. */
const OUT: LatLng[] = [[50, 9], [50.4, 9.8], [50.1, 10.7], [50.3, 11.5]];

/** A leg of 4 s, then a run of 6 and 2 s set by hand over ways of other lengths (so the marker's pace changes at the bend), a pause and a last leg. */
function trip(waits: LegWait[], kind: "run" | "outAndBack", clock = false) {
  const made = straightTrip([4, 6, 2, 3]);
  const { project, team, paths } = made;
  Object.assign(project.video, { intro: 3, outro: 2 });
  project.stops[2].showMarker = false;
  team.legs[2].hold = 2;
  for (const leg of team.legs.slice(1, 3)) Object.assign(leg, { easing: "ease", camera: "follow", waits: structuredClone(waits), keys: [move(0.35, 9), move(0.7, 7)], cameraStops: [zoom(0.5), circle(1, 1)] });
  // There on the first part, home on the second.
  if (kind === "outAndBack") [paths[0][1], paths[0][2]] = [OUT, [...OUT].reverse()];
  if (clock) {
    Object.assign(project.timing, { mode: "clock", scale: 10, skipQuiet: false });
    // The marker stands at the bend point for 6 minutes.
    [[540, 564], [570, 600], [606, 618], [640, 660]].forEach(([depart, arrive], i) => Object.assign(team.legs[i], { depart, arrive }));
  }
  const routes = [new Route(paths[0])];
  const timeline = () => buildTimeline(project, routes, paths);
  const way = () => wayOn(project, timeline(), routes[0], 0, 1)!;
  return { project, team, paths, routes, route: routes[0], lead: team.legs[1], timeline, way };
}
const mark = (kind: MarkItem["kind"], index = 0): MarkItem => ({ kind, team: 0, leg: 1, index });

describe.each([["a run with hand-set parts", "run", false], ["there and back", "outAndBack", false], ["the trip clock", "run", true]] as const)("%s", (_, kind, clock) => {
  it.each([["no waits", []], ["waits", [wait(0.3, 1.5), wait(0.62, 1)]]])("%s: place, point on the map, place", (_, waits) => {
    const { project, lead, route, timeline, way } = trip(waits, kind, clock);
    const items: [MarkItem, { at: number }][] = [[mark("move"), lead.keys[0]], [mark("detour"), lead.cameraStops[0]], ...(waits.length ? [[mark("wait"), lead.waits[0]] as [MarkItem, { at: number }]] : [])];
    const span = way();
    for (const [item, stored] of items) {
      const limits = item.kind === "wait" ? [0.07, 0.55] : item.kind === "move" ? [0.12, 0.6] : [0.03, 0.68];
      for (let at = limits[0]; at <= limits[1]; at += 0.0131) {
        stored.at = Math.round(at * 1000) / 1000;
        const was = stored.at;
        const spot = spotOf(project, timeline(), span, item);
        // The video's marker is there when the item is on (it slows down into a wait).
        const time = placeOf(project, timeline(), item).value;
        const begin = timeline().arrivals.find((arrival) => arrival.leg === 2)!.at - 8;
        expect(timeline().team(0, begin + time + (item.kind === "wait" ? 0.75 : 1e-7)).moment.progress, `${item.kind} ${was}`).toBeCloseTo(spot, 5);
        // Within a few pixels of the turn both ways are as good.
        if (kind === "outAndBack" && Math.abs(spot - route.legStarts[2]) < 10 * route.progressPerPixel(spot, ZOOM)) continue;
        // A hand a little off the route, coming from a little further back.
        const [lat, lng] = route.pointAt(spot);
        const found = route.nearest([lat + 1e-7, lng], Math.max(span.from, spot - 2 * route.progressPerPixel(spot, ZOOM)), ZOOM, span.from, span.to);
        expect(found, `${item.kind} ${was}`).toBeCloseTo(spot, 4);
        const back = placeAtSpot(project, timeline(), span, item, found);
        // While the marker stands still a move can be at any moment of the wait: the place is then one of its ends.
        const stands = item.kind === "move" ? waitTimes(project, timeline(), 0, 1).find(({ start, end }) => begin + time >= start - 0.01 && begin + time <= end + 0.01) : undefined;
        if (stands) { expect(Math.min(Math.abs(begin + back - stands.start), Math.abs(begin + back - stands.end)), `${was}`).toBeLessThan(0.5); continue; }
        // On the trip clock it can stand at the bend point too.
        if (clock && Math.abs(spot - route.legStarts[2]) < 1e-6) { expect(Math.abs(back - time)).toBeLessThan(1.1); continue; }
        expect(back, `${item.kind} ${was}`).toBeCloseTo(time, 2);
        stored.at = item.kind === "wait" ? 0.3 : 0.5;
        const copy = timingCopy(project);
        setPlace(copy, timeline(), item, placeAtSpot(project, timeline(), span, item, found));
        const now = copy.teams[0].legs[1][item.kind === "wait" ? "waits" : item.kind === "move" ? "keys" : "cameraStops"][0].at;
        expect(Math.abs(now - was), `${item.kind} ${was} → ${now}`).toBeLessThanOrEqual(0.0011);
      }
      stored.at = item.kind === "wait" ? 0.3 : item.kind === "move" ? 0.35 : 0.5;
    }
  });
});

describe("the nearest place on the route", () => {
  it("there and back: a drag stays on its own way, also over the turn, and is held at the leg's ends", () => {
    const route = new Route([[[50, 8], [50, 9]], OUT, [...OUT].reverse()]);
    const [from, turn, to] = [route.legStarts[1], route.legStarts[2], 1];
    for (const [start, target] of [[from + 0.02, turn - 0.1], [to - 0.02, turn + 0.1]]) {
      let at = start;
      for (let k = 1; k <= 40; k += 1) at = route.nearest(route.pointAt(start + ((target - start) * k) / 40), at, ZOOM, from, to);
      expect(at).toBeCloseTo(target, 4);
      // In one go too, and with a hand far off the route.
      expect(route.nearest(route.pointAt(target), start, ZOOM, from, to)).toBeCloseTo(target, 4);
    }
    // Anywhere: the first pass.
    expect(route.nearest(route.pointAt(to - 0.1), null, ZOOM, from, to)).toBeCloseTo(turn - (to - 0.1 - turn), 3);
    expect(route.nearest([50, 7], from + 0.05, ZOOM, from, to)).toBe(from);
  });

  it("works over the date line and on long straight stretches", () => {
    const line = new Route([[[10, 178], [10, -178]]]);
    expect(line.nearest([10.2, -179], 0.5, 6)).toBeCloseTo(0.75, 3);
    const long = new Route([[[0, 0], [60, 40]]]);
    expect(long.nearest(long.pointAt(0.7), 0.4, 3)).toBeCloseTo(0.7, 3);
  });
});

describe("the pins", () => {
  it("one leg's items or all of the team's, on the route and beside the stop; a move's stretch", () => {
    const { project, team, routes, timeline } = trip([wait(0.2, 1, "Lunch")], "run");
    team.legs[0].keys = [move(0.5, 8)];
    expect(mapPins(project, timeline(), routes, 0, null).map(({ key }) => key)).toEqual(["0:move:0", "1:wait:0", "1:move:0", "1:detour:0", "1:move:1", "1:detour:1"]);
    // Any part of the run stands for it.
    const pins = mapPins(project, timeline(), routes, 0, 2);
    expect(pins.map(({ label }) => label)).toEqual(["Lunch 1\u00a0s", expect.stringContaining("zoom 9"), "zooms in", expect.stringContaining("zoom 7"), expect.stringMatching(/on arrival$/)]);
    expect(pins.at(-1)).toMatchObject({ arrival: project.stops[3].id, at: [50, 11] });
    const last = moveStretch(project, timeline(), routes, pins[3]);
    // An automatic move takes the way since the one before.
    expect(last[0][1]).toBeCloseTo(pins[1].at[1], 2);
    expect(last.at(-1)![1]).toBeCloseTo(pins[3].at[1], 2);
    // A new stop whose route isn't there yet: no pins at wrong places.
    team.stopIds.push(team.stopIds[0]);
    team.legs.push(structuredClone(team.legs[0]));
    expect(mapPins(project, timeline(), routes, 0, null)).toEqual([]);
  });

  const spot = (key: string, x: number, own: Partial<Spot> = {}): Spot => ({ key, x, y: 100, arrival: null, width: 80, alone: false, gap: 13, route: [], ...own });
  const box = { width: 600, height: 400 };
  const place = (spots: Spot[], labels = true, stops: { x: number; y: number }[] = []) => placePins(spots, labels, stops, box);

  it("crowded ones become a count, never the picked one; many on one arrival too", () => {
    expect(place([spot("a", 100), spot("b", 115), spot("c", 160)]).map(({ keys }) => keys)).toEqual([["a", "b"], ["c"]]);
    expect(place([spot("a", 100), spot("b", 115, { alone: true }), spot("c", 120)]).map(({ keys }) => keys)).toEqual([["a", "c"], ["b"]]);
    const arrived = place(["a", "b"].map((key) => spot(key, 100, { arrival: "stop" })), true, [{ x: 100, y: 100 }]);
    expect(arrived.map(({ keys, side, row }) => [keys, side, row])).toEqual([[["a"], "right", -15], [["b"], "right", 15]]);
    expect(place(["a", "b", "c", "d"].map((key) => spot(key, 100, { arrival: "stop" })), true, [{ x: 100, y: 100 }]).map(({ keys }) => keys)).toEqual([["a", "b", "c", "d"]]);
  });

  it("a label goes where the route and the other labels aren't; small icons lie on the route", () => {
    const along = Array.from({ length: 21 }, (_, k) => ({ x: 200 + (k - 10) * 12, y: 100 }));
    expect(place([spot("a", 200, { route: along })])[0].side).toBe("top");
    expect(place([spot("a", 200, { route: along.map(({ x }) => ({ x: 200, y: x - 100 })) })])[0].side).toBe("right");
    // At the right edge.
    expect(place([spot("a", 560)])[0].side).toBe("left");
    // To its right it would lie on the next item.
    expect(place([spot("a", 200), spot("b", 230)]).map(({ side, tucked }) => [side, tucked])).toEqual([["left", false], ["right", false]]);
    const small = { width: 26, route: along };
    expect(place([spot("a", 200, small)], false)[0].side).toBe("centre");
    // Near a stop an icon, and the wider count, would cover its pin: beside it, off the route. A dragged one stays under the hand.
    const stops = [{ x: 200, y: 100 }];
    expect(place([spot("a", 225, small)], false, stops)[0]).toMatchObject({ x: 200, stop: 0, side: "top" });
    expect(place([spot("a", 238, small)], false, stops)[0]).toMatchObject({ x: 238, stop: null, side: "centre" });
    expect(place([spot("a", 238, small), spot("b", 245, small)], false, stops)).toEqual([expect.objectContaining({ keys: ["a", "b"], stop: 0, row: 0 })]);
    expect(place([spot("a", 225, small), spot("b", 236, small), spot("c", 240, small), spot("d", 200, { ...small, arrival: "stop" })], false, stops).map(({ keys, stop, row }) => [keys, stop, row]))
      .toEqual([[["a", "b", "c"], 0, -15], [["d"], 0, 15]]);
    expect(place([spot("a", 210, { width: 150, alone: true, stays: true })], false, stops)[0].stop).toBeNull();
  });

  it("no label on another one, on an item, on a stop or over the map's edge; without room it is tucked away, never the picked one's", () => {
    const stops = [{ x: 330, y: 100 }, { x: 590, y: 60 }];
    const small = [{ x: 100, y: 130, room: 10 }];
    /** What shows of each: its label, or an icon beside a stop. */
    const shown = (spots: Spot[], pins: Placed[]) => pins.flatMap(({ keys, side, x, y, gap, row, stop, tucked }) => {
      if (tucked && stop === null) return [];
      const width = tucked ? 26 : keys.length > 1 ? 50 : spots.find(({ key }) => key === keys[0])!.width;
      const left = side === "right" ? x + gap : side === "left" ? x - gap - width : x - width / 2;
      const top = side === "top" ? y - gap - 26 : side === "bottom" ? y + gap : y + row - 13;
      return [{ keys, left, top, right: left + width, bottom: top + 26 }];
    });
    const check = (spots: Spot[]) => {
      const pins = placePins(spots, true, stops, box, small);
      const rects = shown(spots, pins);
      const points = [...stops.map((stop) => ({ ...stop, r: 14 })), ...small.map((stop) => ({ ...stop, r: 7 })), ...pins.filter(({ stop }) => stop === null).map(({ x, y }) => ({ x, y, r: 7 }))];
      rects.forEach((a, i) => {
        expect(a.left >= 0 && a.top >= 0 && a.right <= box.width && a.bottom <= box.height, `${a.keys} in the map`).toBe(true);
        for (const b of rects.slice(i + 1)) expect(a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top, `${a.keys} on ${b.keys}`).toBe(false);
        for (const { x, y, r } of points) expect(x + r > a.left && x - r < a.right && y + r > a.top && y - r < a.bottom, `${a.keys} on the pin at ${x}`).toBe(false);
      });
      return pins;
    };
    // Along a line, down a slope, and in the corners.
    const row = [0, 24, 48, 72, 96].map((x, k) => spot(`${k}`, 200 + x));
    expect(check(row).filter(({ tucked }) => tucked).length).toBeGreaterThan(0);
    const picked = row.map((item, k) => (k === 2 ? { ...item, width: 160, gap: 24, alone: true, stays: true } : item));
    expect(check(picked)[2]).toMatchObject({ keys: ["2"], tucked: false });
    check([0, 1, 2, 3, 4, 5].map((k) => spot(`${k}`, 80 + k * 12, { y: 60 + k * 23, width: 100 })));
    check([0, 1, 2, 3].map((k) => spot(`${k}`, 580 - k * 23, { y: 16 + k * 4, width: 110 })));
    // Beside a stop at the edge the icon stays; both rows keep their place whichever is picked.
    const arrived = ["a", "b"].map((key) => spot(key, 590, { y: 60, arrival: "stop", width: 130 }));
    expect(check([...arrived, spot("c", 520, { y: 60 })]).map(({ tucked, row: at }) => [tucked, at])).toEqual([[true, -15], [true, 15], [false, 0]]);
    expect(place([arrived[0], { ...arrived[1], alone: true, stays: true }], true, [{ x: 590, y: 60 }]).map(({ row: at }) => at)).toEqual([-15, 15]);
  });
});

it("the moment of a point on the route is when the marker is there", () => {
  const { project, routes, timeline, way } = trip([wait(0.3, 1.5)], "run");
  for (const share of [0.1, 0.29, 0.5, 0.9]) {
    const spot = way().from + (way().to - way().from) * share;
    const time = timeAtSpot(project, timeline(), way(), 0, 1, spot);
    expect(timeline().team(0, time).moment.progress).toBeCloseTo(spot, 5);
  }
  expect(wayOn(project, timeline(), undefined, 0, 1)).toBeNull();
  expect(routes).toHaveLength(1);
});
