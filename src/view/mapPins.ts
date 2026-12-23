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

/**
 * Puts the items on the screen: crowded ones together, and each label on the side of its place where there is least of the
 * route, of stops and of other labels. `labels`: false for the small icons of the whole trip, which lie on the route, but
 * beside a stop where they would cover its pin.
 */
export function placePins(spots: Spot[], labels: boolean, stops: Point[], box: { width: number; height: number }): Placed[] {
  const rows = new Map<number, number>();
  const all = groups(spots, labels, stops);
  const widthOf = ({ spots: [spot, more] }: Group) => (more ? 46 : spot.width);
  const centred = (group: Group) => !labels && group.stop === null && !isHeld(group.spots[0]);
  const taken = all.filter(centred).map((group) => {
    const [{ x, y }] = group.spots;
    return { left: x - widthOf(group) / 2, top: y - HEIGHT / 2, right: x + widthOf(group) / 2, bottom: y + HEIGHT / 2 };
  });
  const placed = all.map((group, order) => ({ group, order }))
    // The picked one chooses first.
    .sort((a, b) => Number(b.group.spots[0].alone) - Number(a.group.spots[0].alone) || a.order - b.order)
    .map(({ group, order }) => {
      const { stop, spots: [spot] } = group;
      const width = widthOf(group);
      const { x, y } = stop === null ? spot : stops[stop];
      const gap = stop === null ? spot.gap : BESIDE;
      const base = { keys: group.spots.map(({ key }) => key), x, y, gap, stop };
      if (centred(group)) return { order, pin: { ...base, side: "centre" as Side, row: 0 } };
      // Rows beside a stop, around its middle.
      const count = stop === null ? 1 : all.filter((other) => other.stop === stop).length;
      let row = 0;
      if (stop !== null) {
        const k = rows.get(stop) ?? 0;
        rows.set(stop, k + 1);
        row = (k - (count - 1) / 2) * ROW;
      }
      const rect = (side: Side) => {
        const left = side === "right" ? x + gap : side === "left" ? x - gap - width : x - width / 2;
        const top = side === "top" ? y - gap - HEIGHT : side === "bottom" ? y + gap : y + row - HEIGHT / 2;
        return { left, top, right: left + width, bottom: top + HEIGHT };
      };
      const cost = (side: Side) => {
        const own = rect(side);
        const holds = (point: Point, slack = 0) => point.x > own.left - slack && point.x < own.right + slack && point.y > own.top - slack && point.y < own.bottom + slack;
        const over = taken.filter((other) => other.left < own.right && other.right > own.left && other.top < own.bottom && other.bottom > own.top).length;
        const out = own.left < 0 || own.top < 0 || own.right > box.width || own.bottom > box.height;
        return spot.route.filter((point) => holds(point, 3)).length * 4 + stops.filter((point) => holds(point, 12)).length * 60 + over * 40 + (out ? 100 : 0);
      };
      // Several rows only fit beside a stop, not over or under it.
      const sides: Side[] = count > 1 ? ["right", "left"] : ["right", "left", "top", "bottom"];
      const side = sides.map((name, k) => ({ name, cost: cost(name) + k })).reduce((best, next) => (next.cost < best.cost ? next : best)).name;
      taken.push(rect(side));
      return { order, pin: { ...base, side, row } };
    });
  return placed.sort((a, b) => a.order - b.order).map(({ pin }) => pin);
}
