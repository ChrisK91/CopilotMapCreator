import type { Timeline } from "../model/clock";
import { moveSpan } from "../model/cameraKeys";
import { stopById } from "../model/project";
import type { Route } from "../model/Route";
import { legRuns } from "../model/runs";
import { isMark, spotOf, wayOn, type MarkItem } from "../model/timelineEdit";
import type { LatLng, Project } from "../model/types";
import { runSeconds, waitedProgress } from "../model/waits";
import { legView, type LegItem } from "./legItems";
import { timelineMarks } from "./timelineMarks";

// The items of a leg on the editor map (view/mapItems.ts draws them), as plain data: where on the route each one is,
// what its label says, and where labels and counts go on the screen. No DOM and no map here.

export interface MapPin {
  /** "3:move:0": the first leg of its run and the item. */
  key: string;
  leg: number;
  item: LegItem;
  drag: MarkItem;
  /** Its place on the team's route (progress) and on the map; an item on arrival is at the stop. */
  spot: number;
  at: LatLng;
  /** It happens on arrival: it sits beside the stop, whose pin is there (the stop's id). */
  arrival: string | null;
  label: string;
}

/** The waits, camera moves and detours of team `t` with their places: of the run leg `leg` is on, or (null) of all of them. */
export function mapPins(project: Project, timeline: Timeline, routes: Route[], t: number, leg: number | null): MapPin[] {
  const team = project.teams[t];
  if (!team) return [];
  const runs = legRuns(project, team);
  const leads = leg === null ? [...new Set(runs.map((run) => run.first))] : runs[leg] ? [runs[leg].first] : [];
  const marks = timelineMarks(project, t, timeline);
  return leads.flatMap((first) => {
    const lead = team.legs[first];
    if (!lead.keys.length && !lead.waits.length && !lead.cameraStops.length) return [];
    const way = wayOn(project, timeline, routes[t], t, first);
    const view = way && legView(project, timeline, routes, t, first, undefined, marks);
    if (!way || !view) return [];
    const stop = stopById(project, team.stopIds[view.last + 1]);
    return view.lanes.flatMap((lane) => lane.rows.flat()).flatMap((item): MapPin[] => {
      const { drag } = item;
      if (!drag || !isMark(drag)) return [];
      const arrival = drag.kind === "detour" && (item.at ?? 0) >= 1 && stop ? stop.id : null;
      const spot = spotOf(project, timeline, way, drag);
      const note = drag.kind === "wait" ? lead.waits[drag.index].note : "";
      return [{ key: `${first}:${item.id}`, leg: first, item, drag, spot, arrival, at: arrival ? [stop!.lat, stop!.lng] : routes[t].pointAt(spot),
        label: `${note ? item.text.replace(/^wait/, note) : item.text}${arrival ? " on arrival" : ""}` }];
    }).sort((a, b) => a.spot - b.spot || a.item.start - b.item.start);
  });
}

/** The stretch of the way a camera move takes. */
export function moveStretch(project: Project, timeline: Timeline, routes: Route[], { drag }: MapPin): LatLng[] {
  const team = project.teams[drag.team];
  const lead = team.legs[drag.leg];
  const way = wayOn(project, timeline, routes[drag.team], drag.team, drag.leg);
  if (!way || drag.kind !== "move") return [];
  const seconds = runSeconds(project, team, timeline.schedules?.[drag.team] ?? null, drag.leg);
  const span = moveSpan(lead, lead.keys[drag.index], seconds);
  const [from, to] = [span.from, span.to].map((time) => way.progressAt(waitedProgress(time, lead.easing, lead.waits, seconds)));
  return routes[drag.team].between(from, to);
}

// --- On the screen ---

export interface Point { x: number; y: number }
export type Side = "right" | "left" | "top" | "bottom" | "centre";
/** Items closer than this (px) become a count, as on the bar. */
export const CROWDED = 22;
/** At most this many items beside a stop; more become a count. */
const STACK = 3;
/** Height of a label, and of a row beside a stop (px). */
const HEIGHT = 26;
/** Room between a stop's middle and what is beside it (px). */
const BESIDE = 26;
export const ROW = 30;

export interface Spot extends Point {
  key: string;
  arrival: string | null;
  /** Its label (a small icon: the icon's width). */
  width: number;
  /** Shown on its own whatever is near: picked, held or with the keyboard on it. */
  alone: boolean;
  /** Its label shows even where there is no room for it: picked or held. */
  stays?: boolean;
  /** Pixels between its place and its label. */
  gap: number;
  /** Points of the route around it. */
  route: Point[];
}
/** One item, or several in one place: a count. */
export interface Placed extends Point {
  keys: string[];
  side: Side;
  gap: number;
  /** Beside this stop (its number among `stops`): there `x` and `y` are, and `row` is how far (px) under its middle it sits. */
  stop: number | null;
  row: number;
  /** No room for its label: only the dot (beside a stop the icon) shows, and the label under the mouse or with the keyboard on it. */
  tucked: boolean;
}

/** Nearer to a stop than this (px), a small icon or a count would cover its pin: it goes beside the stop. */
const COVERS = { icon: 32, count: 42 };

interface Group { spots: Spot[]; stop: number | null }

const nearestStop = (point: Point, stops: Point[], within: number) => stops.reduce<{ index: number | null; off: number }>((best, stop, index) => {
  const off = Math.hypot(stop.x - point.x, stop.y - point.y);
  return off < best.off ? { index, off } : best;
}, { index: null, off: within }).index;
/** Dragged with no leg open: its label shows, and it stays under the hand. */
const isHeld = (spot: Spot) => spot.alone && spot.width > HEIGHT;

/** Which items share a pin (those that crowd each other, and more than a few at one stop), and which sit beside a stop. */
function groups(spots: Spot[], labels: boolean, stops: Point[]): Group[] {
  const list: Group[] = [];
  for (const spot of spots) {
    const stop = spot.arrival ? nearestStop(spot, stops, 1) : labels || isHeld(spot) ? null : nearestStop(spot, stops, COVERS.icon);
    // Those on the way that go beside the same stop are in one place too.
    const near = spot.alone || spot.arrival ? undefined
      : list.find(({ spots: [first], stop: other }) => !first.alone && !first.arrival && other === stop && (stop !== null || Math.hypot(first.x - spot.x, first.y - spot.y) < CROWDED));
    if (near) near.spots.push(spot);
    else list.push({ spots: [spot], stop });
  }
  // A count is wider than an icon.
  const placed: Group[] = [];
  for (const group of list) {
    const stop = labels || group.stop !== null || group.spots.length < 2 ? group.stop : nearestStop(group.spots[0], stops, COVERS.count);
    const there = stop !== group.stop && [...placed, ...list].find(({ spots: [first], stop: other }) => other === stop && !first.alone && !first.arrival);
    if (there) there.spots.push(...group.spots);
    else placed.push({ spots: group.spots, stop });
  }
  const full = stops.flatMap((_, stop) => {
    const rows = placed.filter((group) => group.stop === stop && !group.spots[0].alone);
    return rows.length > STACK ? [{ spots: rows.flatMap((group) => group.spots), stop }] : [];
  });
  return [...placed.filter(({ spots: [spot] }) => !full.some((group) => group.spots.includes(spot))), ...full];
}

/** Around a stop's pin and an item's dot (px from the middle) no label. */
const STOP_ROOM = 19;
const DOT_ROOM = 9;
/** Between two labels, and between a label and the map's edge (px). */
const APART = 2;
const EDGE = 4;

interface Rect { left: number; top: number; right: number; bottom: number }
const rectAt = (left: number, top: number, width: number): Rect => ({ left, top, right: left + width, bottom: top + HEIGHT });
const meet = (a: Rect, b: Rect) => a.left < b.right + APART && a.right > b.left - APART && a.top < b.bottom + APART && a.bottom > b.top - APART;
/** The point is less than `room` from the rectangle. */
const near = (rect: Rect, { x, y }: Point, room: number) => Math.hypot(Math.max(rect.left - x, 0, x - rect.right), Math.max(rect.top - y, 0, y - rect.bottom)) < room;
const least = <T>(list: T[], cost: (item: T, k: number) => number) =>
  list.map((item, k) => ({ item, cost: cost(item, k) })).reduce((best, next) => (next.cost < best.cost ? next : best));

/**
 * Puts the items on the screen: crowded ones together, and each label on the side of its place where there is least of the
 * route. No label lies on another one, on an item, on a stop's pin (`stops`, and `others` with their own room) or over the
 * map's edge; one that finds no side is tucked away. `labels`: false for the small icons of the whole trip, which lie on
 * the route, but beside a stop where they would cover its pin.
 */
export function placePins(spots: Spot[], labels: boolean, stops: Point[], box: { width: number; height: number }, others: (Point & { room: number })[] = []): Placed[] {
  const all = groups(spots, labels, stops);
  const widthOf = ({ spots: [spot, more], spots: { length } }: Group) => (more ? 43 + 7 * String(length).length : spot.width);
  const centred = (group: Group) => !labels && group.stop === null && !isHeld(group.spots[0]);
  const taken = all.filter(centred).map((group) => rectAt(group.spots[0].x - widthOf(group) / 2, group.spots[0].y - HEIGHT / 2, widthOf(group)));
  const dots = all.filter((group) => group.stop === null && !centred(group));
  const pins = [...stops.map((stop) => ({ ...stop, room: STOP_ROOM })), ...others];
  // Whose label always shows chooses first, then what has no dot of its own to stand for it, then the counts.
  const rank = ({ spots: [spot, more], stop }: Group) => (spot.stays ? 0 : spot.alone ? 1 : stop !== null ? 2 : more ? 3 : 4);
  const placed = all.map((group, order) => ({ group, order }))
    .sort((a, b) => rank(a.group) - rank(b.group) || a.order - b.order)
    .map(({ group, order }) => {
      const { stop, spots: [spot, more] } = group;
      const { x, y } = stop === null ? spot : stops[stop];
      const gap = stop === null ? spot.gap : BESIDE;
      const base = { keys: group.spots.map(({ key }) => key), x, y, gap, stop, tucked: false };
      if (centred(group)) return { order, pin: { ...base, side: "centre" as Side, row: 0 } };
      // Rows beside a stop, around its middle, in the order of the trip.
      const rows = stop === null ? [group] : all.filter((other) => other.stop === stop);
      const row = (rows.indexOf(group) - (rows.length - 1) / 2) * ROW;
      const rect = (side: Side, width: number) => rectAt(
        side === "right" ? x + gap : side === "left" ? x - gap - width : x - width / 2,
        side === "top" ? y - gap - HEIGHT : side === "bottom" ? y + gap : y + row - HEIGHT / 2, width);
      const out = (own: Rect) => own.left < EDGE || own.top < EDGE || own.right > box.width - EDGE || own.bottom > box.height - EDGE;
      /** What the label may not touch, and does. */
      const hits = (own: Rect) => taken.filter((other) => meet(own, other)).length + pins.filter((pin) => near(own, pin, pin.room)).length
        + dots.filter((dot) => dot !== group && near(own, dot.spots[0], DOT_ROOM)).length;
      const onRoute = (own: Rect) => spot.route.filter((point) => near(own, point, 3)).length;
      // Several rows only fit beside a stop, not over or under it.
      const sides: Side[] = rows.length > 1 ? ["right", "left"] : ["right", "left", "top", "bottom"];
      const width = widthOf(group);
      const cost = (own: Rect, k: number) => (out(own) ? 5000 : 0) + hits(own) * 1000 + onRoute(own) * 4 + k;
      let best = least(sides, (side, k) => cost(rect(side, width), k));
      let shown: Rect | null = rect(best.item, width);
      if (best.cost >= 1000 && !spot.stays && !(more && stop !== null)) {
        // Only its icon is left beside a stop, and its dot on the way. The label comes back under the mouse: on a side in the map.
        if (stop !== null) best = least(sides, (side, k) => cost(rect(side, HEIGHT), k) + (out(rect(side, width)) ? 500 : 0));
        shown = stop === null ? null : rect(best.item, HEIGHT);
        base.tucked = true;
      }
      if (shown) taken.push(shown);
      return { order, pin: { ...base, side: best.item, row } };
    });
  return placed.sort((a, b) => a.order - b.order).map(({ pin }) => pin);
}
