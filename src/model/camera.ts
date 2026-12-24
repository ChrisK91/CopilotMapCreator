import { cameraCurve, ease } from "./easing";
import { between, flow, pace as paceOf, shortTurn, track, trackNow, unwrapTurns, type Pace } from "./cameraTracks";
import { normalizeLongitude, wrappedLongitudeDelta } from "./geo";
import type { Route } from "./Route";
import type { Moment } from "./timeline";
import type { Run } from "./runs";
import type { CameraKey, CameraShot, LatLng, Leg, Team, VideoCamera } from "./types";
import { OVERVIEW_PITCH } from "./view3d";

export interface Camera {
  center: LatLng;
  zoom: number;
  /** Tilt in degrees (0 = straight down) and turn (0 = north up), as in MapLibre. */
  pitch: number;
  bearing: number;
  /** A camera shot is on screen: it shows what was chosen, without pulling the marker into view. */
  shot?: boolean;
  /**
   * On terrain: the height in metres (before the map's height factor) of the point the camera
   * looks at. Without it the map puts that point on the ground under the frame's middle.
   */
  elevation?: number;
  /** The whole picture is this many pixels further up (the globe above the distance card), as the map's padding does it. */
  shift?: number;
}

/**
 * Size of the video frame in CSS pixels, how much of the top is covered by the title,
 * and the 3D angle the cameras use (0 and 0 for the flat map).
 */
export interface FrameSize {
  width: number;
  height: number;
  insetTop: number;
  pitch: number;
  bearing: number;
  /** Free 3D: legs may use their own angle. */
  free?: boolean;
  /** Free 3D: legs that follow the marker face the way it travels. */
  turnWithRoute?: boolean;
  /** The video's camera, used by legs without their own view or zoom. */
  camera?: VideoCamera;
}

/** The view a leg actually uses: its own, or the video's. */
export const legMode = (leg: Leg, frame: Pick<FrameSize, "camera">) => (leg.camera === "auto" ? frame.camera?.mode ?? "follow" : leg.camera);
/** The zoom a leg actually uses: its own, or the video's. */
/**
 * Where a following camera can lead the marker out of the frame: the marker sits off the middle
 * by the offset, and on a straight stretch the camera runs ahead of it by the look-ahead, so the
 * marker can drift that far towards the side it comes from. Returns the sides it can leave by
 * (with room for the marker itself, about 5 % of the short side at size 1).
 */
export function markerLeaves(camera: Pick<VideoCamera, "offsetX" | "offsetY" | "lookAhead">, aspect: string, markerSize = 1) {
  const [w, h] = aspect.split(":").map(Number);
  const short = Math.min(w, h);
  const width = w / short;
  const height = h / short;
  const lead = camera.lookAhead * width;
  const room = 0.05 * markerSize;
  const x = (0.5 + camera.offsetX) * width;
  const y = (0.5 + camera.offsetY) * height;
  const sides: ("left" | "right" | "top" | "bottom")[] = [];
  if (x - lead - room < 0) sides.push("left");
  if (x + lead + room > width) sides.push("right");
  if (y - lead - room < 0) sides.push("top");
  if (y + lead + room > height) sides.push("bottom");
  return sides;
}

/** Automatic zoom: how far the marker travels on screen over a leg, in frame pixels (1.5 short sides). */
const AUTO_TRAVEL = 810;
const autoCache = new WeakMap<Route, Map<string, number>>();
/**
 * The zoom that suits a stretch of the route (progress `from`..`to`): close for a walk across
 * town, far for a flight, so the marker visibly moves. It follows the length travelled, not the
 * area covered, so a round trip is shown close too. Whole and half levels, 3 to 14.
 */
export function autoZoom(route: Route, from: number, to: number): number {
  let cache = autoCache.get(route);
  if (!cache) autoCache.set(route, (cache = new Map()));
  const key = `${from}-${to}`;
  let zoom = cache.get(key);
  if (zoom === undefined) {
    const points = route.between(from, to).map(toWorld);
    let length = 0;
    for (let i = 1; i < points.length; i += 1) {
      // The short way round the date line.
      const dx = points[i][0] - points[i - 1][0];
      length += Math.hypot(dx - Math.round(dx), points[i][1] - points[i - 1][1]);
    }
    zoom = length > 0 ? Math.max(3, Math.min(14, Math.round(2 * Math.log2(AUTO_TRAVEL / (length * TILE))) / 2)) : 12;
    cache.set(key, zoom);
  }
  return zoom;
}

/** The zoom a leg actually uses: its own, or the video's, or the automatic one for its run. */
export const legZoom = (leg: Leg, frame: Pick<FrameSize, "camera">, route: Route, run: Run) =>
  leg.zoom ?? frame.camera?.zoom ?? autoZoom(route, route.legStarts[run.first], route.legStarts[run.last + 1]);

/** Overviews tilt less, so a whole leg or trip stays readable. */
export const overviewFrame = (frame: FrameSize): FrameSize => ({ ...frame, pitch: Math.min(frame.pitch, OVERVIEW_PITCH) });

export const TILE = 512;

// Web Mercator in units of the world size (0..1).
export const toWorld = ([lat, lng]: LatLng): [number, number] => {
  const sin = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return [(lng + 180) / 360, 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)];
};
export const fromWorld = ([x, y]: [number, number]): LatLng => {
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;
  return [lat, normalizeLongitude(x * 360 - 180)];
};

// --- Perspective, as MapLibre draws it ---------------------------------------------
// MapLibre's camera looks at the map center from a distance of (height / 2) / tan(fov / 2)
// pixels, tilted by `pitch` and turned by `bearing`. These helpers turn map points into
// screen offsets from the frame's middle (y down), so framing works for tilted maps too.

/** MapLibre's vertical field of view. */
export const FOV = 0.6435011087932844;
const rad = (degrees: number) => (degrees * Math.PI) / 180;

/** Map offset in pixels (x east, y south) → turned so the camera's "up" is up. */
export const turn = (dx: number, dy: number, bearing: number): [number, number] => {
  const b = rad(bearing);
  return [dx * Math.cos(b) + dy * Math.sin(b), -dx * Math.sin(b) + dy * Math.cos(b)];
};
export const unturn = (sx: number, sy: number, bearing: number): [number, number] => {
  const b = rad(bearing);
  return [sx * Math.cos(b) - sy * Math.sin(b), sx * Math.sin(b) + sy * Math.cos(b)];
};

/**
 * Where a point appears, in pixels from the middle of the frame (y down), or null when it
 * lies beyond the horizon.
 */
export function project(camera: Camera, point: LatLng, frame: FrameSize): [number, number] | null {
  const [cx, cy] = toWorld(camera.center);
  const [x, y] = toWorld([point[0], camera.center[1] + wrappedLongitudeDelta(camera.center[1], point[1])]);
  const scale = TILE * 2 ** camera.zoom;
  const [sx, sy] = turn((x - cx) * scale, (y - cy) * scale, camera.bearing);
  if (!camera.pitch) return [sx, sy];
  const distance = frame.height / 2 / Math.tan(FOV / 2);
  const p = rad(camera.pitch);
  const depth = distance - sy * Math.sin(p);
  if (depth < distance * 0.05) return null;
  return [(sx * distance) / depth, (sy * Math.cos(p) * distance) / depth];
}

/**
 * How large something on the ground looks at `point` compared with at the middle of the frame:
 * above 1 closer to the camera, below 1 further away. 1 without tilt or when the point is
 * beyond the horizon.
 */
export function perspectiveScale(camera: Camera, point: LatLng, frame: FrameSize): number {
  if (!camera.pitch) return 1;
  const [cx, cy] = toWorld(camera.center);
  const [x, y] = toWorld([point[0], camera.center[1] + wrappedLongitudeDelta(camera.center[1], point[1])]);
  const scale = TILE * 2 ** camera.zoom;
  const [, sy] = turn((x - cx) * scale, (y - cy) * scale, camera.bearing);
  const distance = frame.height / 2 / Math.tan(FOV / 2);
  const depth = distance - sy * Math.sin(rad(camera.pitch));
  return depth < distance * 0.05 ? 1 : distance / depth;
}

/** Earth's radius as MapLibre uses it, for metres ↔ pixels. */
export const EARTH_RADIUS = 6371008.8;

/** Screen pixels per metre of height at the camera's center and zoom (MapLibre's `pixelsPerMeter`). */
export const pixelsPerMeter = (camera: Pick<Camera, "center" | "zoom">) =>
  (TILE * 2 ** camera.zoom) / (2 * Math.PI * EARTH_RADIUS * Math.cos(rad(camera.center[0])));

/**
 * Like `project`, for a point `height` metres (as drawn) above the height the camera looks at.
 * Used for things that float above the map, such as a plane's arc.
 */
export function projectRaised(camera: Camera, point: LatLng, frame: FrameSize, height: number): [number, number] | null {
  const distance = frame.height / 2 / Math.tan(FOV / 2);
  const [x, y, depth] = raisedClip(camera, point, frame, height);
  if (depth < distance * 0.05) return null;
  return [(x * distance) / depth, (y * distance) / depth];
}

/** `projectRaised` before the division by depth: right, down and away from the camera, in pixels. */
export function raisedClip(camera: Camera, point: LatLng, frame: FrameSize, height: number): [number, number, number] {
  const [cx, cy] = toWorld(camera.center);
  const [x, y] = toWorld([point[0], camera.center[1] + wrappedLongitudeDelta(camera.center[1], point[1])]);
  const scale = TILE * 2 ** camera.zoom;
  const [sx, sy] = turn((x - cx) * scale, (y - cy) * scale, camera.bearing);
  const lift = height * pixelsPerMeter(camera);
  const p = rad(camera.pitch);
  return [sx, sy * Math.cos(p) - lift * Math.sin(p), frame.height / 2 / Math.tan(FOV / 2) - sy * Math.sin(p) - lift * Math.cos(p)];
}

/**
 * Points on the line of sight from the camera down to the point it looks at, with how far
 * above that point the line passes there (metres as drawn): `share` 1 is the camera itself.
 * Terrain must stay below them, or the camera looks through a mountain.
 */
export function sightLine(camera: Camera, frame: FrameSize, shares = [1, 0.75, 0.5, 0.3]): { point: LatLng; above: number; share: number }[] {
  const distance = frame.height / 2 / Math.tan(FOV / 2);
  const p = rad(camera.pitch);
  const perMeter = pixelsPerMeter(camera);
  const [cx, cy] = toWorld(camera.center);
  const scale = TILE * 2 ** camera.zoom;
  return shares.map((share) => {
    // The camera sits behind the frame's bottom edge, at `distance` pixels from the center.
    const [dx, dy] = unturn(0, share * distance * Math.sin(p), camera.bearing);
    const [lat, lng] = fromWorld([cx + dx / scale, cy + dy / scale]);
    return { point: [lat, camera.center[1] + wrappedLongitudeDelta(camera.center[1], lng)] as LatLng, above: (share * distance * Math.cos(p)) / perMeter, share };
  });
}

/** The map point that appears at a screen offset (inverse of `project`). */
export function unproject(camera: Camera, [px, py]: [number, number], frame: FrameSize): LatLng {
  let sx = px;
  let sy = py;
  if (camera.pitch) {
    const distance = frame.height / 2 / Math.tan(FOV / 2);
    const p = rad(camera.pitch);
    sy = (py * distance) / (distance * Math.cos(p) + py * Math.sin(p));
    sx = (px * (distance - sy * Math.sin(p))) / distance;
  }
  const [dx, dy] = unturn(sx, sy, camera.bearing);
  const [cx, cy] = toWorld(camera.center);
  const scale = TILE * 2 ** camera.zoom;
  const [lat, lng] = fromWorld([cx + dx / scale, cy + dy / scale]);
  return [lat, camera.center[1] + wrappedLongitudeDelta(camera.center[1], lng)];
}

/** Box (left, top, right, bottom) of the points on screen, or null if one is beyond the horizon. */
function screenBox(camera: Camera, points: LatLng[], frame: FrameSize) {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const point of points) {
    const at = project(camera, point, frame);
    if (!at) return null;
    left = Math.min(left, at[0]);
    right = Math.max(right, at[0]);
    top = Math.min(top, at[1]);
    bottom = Math.max(bottom, at[1]);
  }
  return { left, top, right, bottom };
}

/** Camera that shows all points with some padding, at the frame's tilt and turn. */
export function fitPoints(points: LatLng[], frame: FrameSize, maxZoom = 14, insetBottom = 0): Camera {
  const { pitch, bearing } = frame;
  if (!points.length) return { center: [20, 0], zoom: 1.5, pitch, bearing };
  // Unwrap longitudes around the first point so routes across the date line stay together.
  const baseLng = points[0][1];
  const world = points.map(([lat, lng]) => toWorld([lat, baseLng + wrappedLongitudeDelta(baseLng, lng)]));
  // The box is measured along the screen's axes (turned with the map).
  const [ox, oy] = world[0];
  const turned = world.map(([x, y]) => turn(x - ox, y - oy, bearing));
  const us = turned.map((p) => p[0]);
  const vs = turned.map((p) => p[1]);
  const [minU, maxU, minV, maxV] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
  const usableWidth = frame.width * 0.8;
  const usableHeight = frame.height * (0.8 - frame.insetTop - insetBottom);
  const zoom = Math.log2(Math.min(
    usableWidth / Math.max((maxU - minU) * TILE, 1e-9),
    usableHeight / Math.max((maxV - minV) * TILE, 1e-9),
  ));
  const clampedZoom = Math.max(0.5, Math.min(maxZoom, zoom));
  // Shift the center up a little so the route sits below the title.
  const shiftY = ((frame.insetTop - insetBottom) * frame.height) / 2 / (TILE * 2 ** clampedZoom);
  const [du, dv] = unturn((minU + maxU) / 2, (minV + maxV) / 2 - shiftY, bearing);
  const flat: Camera = { center: fromWorld([ox + du, oy + dv]), zoom: clampedZoom, pitch, bearing };
  return pitch ? fitTilted(flat, points, frame, maxZoom, insetBottom) : flat;
}

/**
 * Under tilt, near points spread and far points shrink: zoom out until the points' screen box
 * fits the usable area, then move the center so the box sits in its middle (a few rounds).
 */
function fitTilted(start: Camera, points: LatLng[], frame: FrameSize, maxZoom: number, insetBottom: number): Camera {
  const halfWidth = frame.width * 0.4;
  const top = -frame.height / 2 + frame.height * (0.1 + frame.insetTop);
  const bottom = frame.height / 2 - frame.height * (0.1 + insetBottom);
  const fits = (camera: Camera) => {
    const box = screenBox(camera, points, frame);
    return Boolean(box) && box!.right - box!.left <= halfWidth * 2 && box!.bottom - box!.top <= bottom - top;
  };
  let camera = start;
  for (let round = 0; round < 4; round += 1) {
    // Largest zoom whose screen box still fits. Tilted, the far half shrinks, so this can
    // be closer than the flat map's zoom; the box only grows with the zoom, so search it.
    let low = 0.5;
    let high = maxZoom;
    if (fits({ ...camera, zoom: high })) low = high;
    for (let step = 0; step < 24 && high - low > 0.005; step += 1) {
      const middle = (low + high) / 2;
      if (fits({ ...camera, zoom: middle })) low = middle;
      else high = middle;
    }
    camera = { ...camera, zoom: low };
    const box = screenBox(camera, points, frame);
    if (!box) break;
    const offset: [number, number] = [(box.left + box.right) / 2, (box.top + box.bottom) / 2 - (top + bottom) / 2];
    if (Math.hypot(offset[0], offset[1]) < 1) break;
    camera = { ...camera, center: unproject(camera, offset, frame) };
  }
  return camera;
}

const overviewCache = new WeakMap<Route, Map<string, Camera>>();

/**
 * Direction of travel (a bearing, 0 = north) around `progress`: the chord across about
 * `radiusPx` screen pixels of route each way, so zigzags don't make the camera swing.
 * It looks only from `start` to `end` (progress, e.g. of a leg). Null where the route doesn't move.
 */
export function headingAt(route: Route, progress: number, zoom: number, radiusPx = 260, sweep = 0, start = 0, end = 1): number | null {
  const length = route.lengthDegrees;
  if (!(length > 0)) return null;
  // A leg to the same place has no direction: the one of the way around it.
  if (!((end - start) * length > 1e-9)) [start, end] = [0, 1];
  // At least the stretch the marker covers in about three seconds (`sweep`), so a close,
  // fast chase view doesn't swing with every bend of the road.
  // At most a third of the leg, or a round trip would have none.
  const half = Math.min((end - start) / 3, Math.max(radiusPx * route.progressPerPixel(progress, zoom), sweep));
  // Near the ends the window slides inwards instead of shrinking, so the heading stays steady.
  const from = Math.max(start, Math.min(progress - half, end - 2 * half));
  const to = Math.min(end, Math.max(progress + half, start + 2 * half));
  const [ax, ay] = toWorld(route.pointAt(from));
  const b = route.pointAt(to);
  const [bx, by] = toWorld([b[0], route.pointAt(from)[1] + wrappedLongitudeDelta(route.pointAt(from)[1], b[1])]);
  if (Math.hypot(bx - ax, by - ay) < 1e-12) return null;
  return (Math.atan2(bx - ax, -(by - ay)) * 180) / Math.PI;
}

/**
 * Where a following camera aims: the route around the marker (plus the look-ahead), smoothed
 * along the road. Damped (`trail`), it is the weighted average of that point over the
 * surrounding seconds, so a winding road doesn't sway the camera with every bend. The samples
 * are taken in time across legs and pauses, so the camera stays continuous from leg to leg;
 * towards a stop where the camera holds it spans less and less (`steady`, 0..1), so it is at rest when the marker is.
 */
function dampedCenter(route: Route, progress: number, ahead: number, zoom: number, trail?: number[], steady = 1): LatLng {
  const here = route.smoothedPointAt(progress + ahead, zoom);
  if (!trail || trail.length < 2) return here;
  let lat = 0;
  let lng = 0;
  let weights = 0;
  const middle = (trail.length - 1) / 2;
  trail.forEach((sample, i) => {
    // A raised cosine: the moment itself counts most, the ends fade to nothing.
    const weight = 0.5 + 0.5 * Math.cos((Math.PI * (i - middle)) / (middle + 1));
    // The samples are dense in time, which smooths them already; only the middle one is smoothed along the road.
    const point = i === middle ? here : route.pointAt(sample + ahead);
    lat += point[0] * weight;
    lng += (here[1] + wrappedLongitudeDelta(here[1], point[1])) * weight;
    weights += weight;
  });
  // The fewer seconds it spans, the nearer it is to the point smoothed along the road.
  return [here[0] + (lat / weights - here[0]) * steady, normalizeLongitude(here[1] + (lng / weights - here[1]) * steady)];
}

/**
 * The camera of leg `index` at `progress`. `run` is the stretch the viewer sees as this leg
 * (legs joined at bend points): "whole leg" and "fixed" frame all of it, and a zoom change
 * spans it (`legT` is the progress through the run).
 */
function legCamera(index: number, progress: number, legs: Leg[], route: Route, frame: FrameSize, legT = 0, run: Run = { first: index, last: index }, { angle, zoom: paced, heading: way, began, trail, steady, timing }: { angle?: Pick<Camera, "zoom" | "pitch" | "bearing">; zoom?: number; heading?: number | null; began?: number | null; trail?: number[]; steady?: number; timing?: { raw: number; seconds: number } } = {}): Camera {
  const leg = legs[index];
  const from = route.legStarts[run.first];
  const to = route.legStarts[run.last + 1];
  // A leg's own angle (free 3D) wins over the video's.
  const own = frame.free ? leg.angle : null;
  const pitch = own ? own.pitch : frame.pitch;
  const turn = own ? own.bearing : frame.turnWithRoute ? "route" : frame.bearing;
  // Overviews and fixed views don't travel, so "with the route" keeps the video's turn there.
  const bearing = typeof turn === "number" ? turn : frame.bearing;
  const mode = legMode(leg, frame);
  const baseZoom = legZoom(leg, frame, route, run);
  if (mode === "overview") {
    const view = own ? { ...frame, pitch, bearing } : overviewFrame({ ...frame, bearing });
    const key = `${run.first}-${run.last}|${view.width}|${view.height}|${view.insetTop}|${view.pitch}|${view.bearing}`;
    let cache = overviewCache.get(route);
    if (!cache) overviewCache.set(route, (cache = new Map()));
    if (!cache.has(key)) cache.set(key, keepInView(fitPoints(route.between(from, to), view), route.between(from, to), frame));
    return cache.get(key)!;
  }
  if (mode === "fixed") {
    // A fixed camera stands still for the whole leg: the leg's zoom, or less if the leg wouldn't
    // fit around the place. (Before, it zoomed out bit by bit to keep the marker in view.)
    const center: LatLng = leg.fixed ? [leg.fixed.lat, leg.fixed.lng] : route.pointAt((from + to) / 2);
    const key = `fixed|${run.first}-${run.last}|${frame.width}|${frame.height}|${frame.insetTop}|${pitch}|${bearing}|${center}|${baseZoom}`;
    let cache = overviewCache.get(route);
    if (!cache) overviewCache.set(route, (cache = new Map()));
    if (!cache.has(key)) cache.set(key, keepInView({ center, zoom: baseZoom, pitch, bearing }, route.between(from, to), frame));
    return cache.get(key)!;
  }
  // The zoom can change along the leg (e.g. out once the marker has left a city, in on an airport).
  // `angle` (while moving on to the next following leg) sets zoom, tilt and turn; the camera
  // still follows the marker, with smoothing, look-ahead and offset measured at that zoom.
  // Camera moves (`leg.keys`) can change it at any point too.
  const keys = leg.keys;
  const curve = cameraCurve(leg, frame.camera);
  const moves = paceOf(leg, frame.camera, timing);
  const wanted = zoomAlong(leg, legT, baseZoom, moves);
  // The speed limit and the way it faces look at the seconds around: the scene works them out (model/cameraPace.ts).
  const zoom = angle ? angle.zoom : paced ?? wanted;
  let heading = angle ? angle.bearing : way != null ? way : turn === "route" ? headingAt(route, progress, zoom, 260, 0, from, to) : null;
  // Camera moves can also tilt and turn (Free 3D), from the angle the leg has at its start.
  let keyPitch = pitch;
  if (!angle && frame.free && keys.some((key) => key.angle)) {
    const start = { pitch, bearing: heading ?? bearing };
    const points = track(leg, moves, start, keys.flatMap((key) => (key.angle ? [{ key, value: key.angle }] : [])));
    const x = trackNow(leg, moves, legT);
    const turns = unwrapTurns(points, began);
    if (moves.flowing) {
      keyPitch = flow(points.map((point) => ({ ...point, value: point.value.pitch })), x);
      heading = flow(turns, x);
    } else {
      const turning = between(points, x, curve);
      keyPitch = turning.a.pitch + (turning.b.pitch - turning.a.pitch) * turning.s;
      const round = between(turns, x, curve);
      heading = round.a + (round.b - round.a) * round.s;
    }
  }
  const look = frame.camera;
  // Look ahead: the camera leads the marker along the route. The lead grows from nothing as
  // the leg starts and shrinks to nothing at its end, so the camera arrives with the marker
  // and doesn't jump ahead when the next leg starts.
  const lead = look?.lookAhead ? look.lookAhead * frame.width * route.progressPerPixel(progress, zoom) : 0;
  // Over three times its length, so the camera never moves more than half again as fast as the marker.
  const ahead = lead ? lead * Math.min(smoothStep((progress - from) / (3 * lead)), smoothStep((to - progress) / (3 * lead))) : 0;
  const camera: Camera = { center: dampedCenter(route, progress, ahead, zoom, trail, steady), zoom, pitch: angle ? angle.pitch : keyPitch, bearing: heading ?? bearing };
  // Marker position: the frame moves so the marker sits off the middle by the chosen share.
  if (look && (look.offsetX || look.offsetY)) {
    const target: [number, number] = [look.offsetX * frame.width, look.offsetY * frame.height];
    const marker = route.pointAt(progress);
    camera.center = unproject(camera, [-target[0], -target[1]], frame);
    // Tilted, perspective stretches the shift; a few corrections put the marker where it was asked.
    for (let round = 0; round < 3 && camera.pitch; round += 1) {
      const at = project(camera, marker, frame);
      if (!at) break;
      const miss: [number, number] = [at[0] - target[0], at[1] - target[1]];
      if (Math.hypot(miss[0], miss[1]) < 1) break;
      camera.center = unproject(camera, miss, frame);
    }
  }
  // Camera moves that look at a place: the camera flies from the marker to the place (or from
  // place to place, or back) on the same smooth path as every other camera move. While it looks
  // away, it isn't pulled back to the marker (`shot`): the person chose to look there.
  const looking = angle ? null : lookAt(leg, legT, moves);
  if (looking) {
    const view = (place: LatLng | null): Camera => (place ? { center: place, zoom: wanted, pitch: camera.pitch, bearing: camera.bearing } : camera);
    return { ...mix(view(looking.a), view(looking.b), looking.s, frame), shot: true };
  }
  return camera;
}

/**
 * The zoom a following leg asks for at `t` (a share of its run): from its own zoom through its
 * camera moves, before the speed limit lowers it. `how` is the pace of its moves
 * (a curve name alone: no flowing, progress shares).
 */
export function zoomAlong(leg: Leg, t: number, baseZoom: number, how: Pace | string = "ease") {
  const p = typeof how === "string" ? { curve: how, flowing: false } : how;
  const points = track(leg, p, baseZoom, leg.keys.flatMap((key) => (key.zoom === null ? [] : [{ key, value: key.zoom }])));
  const x = trackNow(leg, p, t);
  if (p.flowing) return flow(points, x);
  const { a, b, s } = between(points, x, p.curve);
  return a + (b - a) * s;
}

/**
 * Where a following leg's camera looks at `t`: the places of the moves around it (null = the
 * marker) and how far between them; null when it is simply on the marker.
 */
export function lookAt(leg: Leg, t: number, how: Pace | string = "ease"): { a: LatLng | null; b: LatLng | null; s: number } | null {
  if (!leg.keys.some((key) => key.look)) return null;
  const p = typeof how === "string" ? { curve: how, flowing: false } : how;
  const place = (look: CameraKey["look"]): LatLng | null => (look ? [look.lat, look.lng] : null);
  const { a, b, s } = between(track(leg, p, null as LatLng | null, leg.keys.map((key) => ({ key, value: place(key.look) }))), trackNow(leg, p, t), p.curve);
  if (!(a && s < 1) && !(b && s > 0)) return null;
  return { a, b, s };
}

/** Zoom levels over which the speed limit eases in, so the zoom never bends sharply. */
const SPEED_EASE = 0.75;

/**
 * Speed limit: the closest zoom at which the map scrolls no faster than `maxSpeed` frame pixels
 * per second, for a marker moving `speed` (progress per second, averaged over a few seconds so
 * the zoom changes gently). Below the limit the zoom is kept; near it, it eases in (C1-smooth).
 * Without it, a close camera on a long, fast leg scrolled over 100 px a frame: blurred, strobing,
 * and tiles arrived late.
 */
export function speedLimit(zoom: number, route: Route, progress: number, speed: number, maxSpeed: number): number {
  if (!(maxSpeed > 0) || !(speed > 0)) return zoom;
  const perPixel = route.progressPerPixel(progress, zoom);
  if (!(perPixel > 0)) return zoom;
  // Pixels per second at this zoom double with every zoom level.
  const limit = zoom + Math.log2((maxSpeed * perPixel) / speed);
  const over = zoom - (limit - SPEED_EASE);
  if (over <= 0) return zoom;
  return steadyLevel(over >= 2 * SPEED_EASE ? limit : zoom - (over * over) / (4 * SPEED_EASE), zoom);
}

/** How far below a whole zoom the speed limit may stay on it (zoom levels). */
const LEVEL_HOLD = 0.2;

/**
 * Keeps a limited zoom from hovering just below a whole number. The map switches tile levels at
 * every whole zoom, and each switch brings or removes whole classes of features; a speed limit
 * that wavered around 9 (9.02, 8.98, 9.02 …) switched back and forth every few seconds. A zoom
 * less than `LEVEL_HOLD` below a whole number (no higher than `wanted`) stays on it, and the
 * next `2 × LEVEL_HOLD` hand back smoothly, so the zoom never bends sharply. The map then scrolls
 * up to about 15 % faster than the limit for a moment.
 */
export function steadyLevel(zoom: number, wanted: number): number {
  const level = Math.ceil(zoom);
  if (level > wanted + 1e-9) return zoom;
  const below = level - zoom;
  if (below <= LEVEL_HOLD) return level;
  if (below >= 3 * LEVEL_HOLD) return zoom;
  const x = (below - LEVEL_HOLD) / (2 * LEVEL_HOLD);
  return level - below * x * x * (3 - 2 * x);
}

/** Zooms this close to a whole number count as it: rounding noise (5.99999) switched tile levels. */
export function wholeZoom(zoom: number): number {
  const level = Math.round(zoom);
  return Math.abs(zoom - level) < 1e-3 ? level : zoom;
}

/** How much a flight between two views zooms out on the way (MapLibre's flyTo default). */
const RHO = 1.42;

/** The short way round from bearing `a` to `b` (−180..180), e.g. a blend's turn as it begins. */
export function turnBetween(a: number, b: number) {
  return ((((b - a) % 360) + 540) % 360) - 180;
}

/**
 * Blends two cameras along the smooth zoom-and-pan path of van Wijk and Nuij (the path
 * MapLibre's flyTo uses): when the centers are far apart compared to the frame, the camera
 * zooms out on the way like a short flight, and while zooming in it pans at the speed the
 * new zoom allows, so the target comes into view steadily. (Mixing center and zoom
 * separately swung the marker far off screen during the opening and whipped it back in.)
 * `east`: the degrees it goes east as it began, so that views half a world apart keep their way too.
 */
export function mix(a: Camera, b: Camera, t: number, frame: FrameSize, turn?: number, east?: number): Camera {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const [ax, ay] = toWorld(a.center);
  let way = wrappedLongitudeDelta(a.center[1], b.center[1]);
  if (east !== undefined) way += 360 * Math.round((east - way) / 360);
  const [bx, by] = toWorld([b.center[0], a.center[1] + way]);
  // Distance and visible widths in world units (the whole world is 1 wide).
  const u1 = Math.hypot(bx - ax, by - ay);
  const side = Math.max(frame.width, frame.height);
  const w0 = side / (TILE * 2 ** a.zoom);
  const w1 = side / (TILE * 2 ** b.zoom);
  let along: number;
  let width: number;
  if (u1 * TILE * 2 ** Math.max(a.zoom, b.zoom) < 0.5) {
    // (Almost) the same center: a plain zoom.
    along = t;
    width = w0 * (w1 / w0) ** t;
  } else {
    const rho2 = RHO * RHO;
    const bi = (i: 0 | 1) => ((w1 * w1 - w0 * w0 + (i ? -1 : 1) * rho2 * rho2 * u1 * u1) / (2 * (i ? w1 : w0) * rho2 * u1));
    const r = (i: 0 | 1) => Math.log(Math.sqrt(bi(i) ** 2 + 1) - bi(i));
    const r0 = r(0);
    const s = (t * (r(1) - r0)) / RHO;
    along = Math.min(1, Math.max(0, ((w0 / rho2) * (Math.cosh(r0) * Math.tanh(RHO * s + r0) - Math.sinh(r0))) / u1));
    width = (w0 * Math.cosh(r0)) / Math.cosh(RHO * s + r0);
  }
  // Turns take the short way round, or, given `turn` (the turn as the blend began), the way
  // closest to it: a heading that wobbles around the opposite direction during the blend
  // otherwise flipped the way round, and the whole map spun in one frame.
  let turnBy = ((((b.bearing - a.bearing) % 360) + 540) % 360) - 180;
  if (turn !== undefined) turnBy += 360 * Math.round((turn - turnBy) / 360);
  return {
    center: fromWorld([ax + (bx - ax) * along, ay + (by - ay) * along]),
    zoom: Math.log2(side / (TILE * width)),
    pitch: a.pitch + (b.pitch - a.pitch) * t,
    bearing: a.bearing + turnBy * t,
    ...(a.shift || b.shift ? { shift: (a.shift ?? 0) + ((b.shift ?? 0) - (a.shift ?? 0)) * t } : {}),
  };
}

const smoothStep = (t: number) => ease("ease", t);

/** Share of a pause used to move to a camera shot, and again to move on from it. */
export const SHOT_MOVE = 0.3;

/** The view of a camera shot: the area (no closer than street level) or the whole trip. */
function shotCamera(shot: CameraShot, route: Route, frame: FrameSize): Camera {
  const key = `shot|${shot.kind}|${shot.bounds}|${frame.width}|${frame.height}|${frame.insetTop}|${frame.pitch}|${frame.bearing}`;
  let cache = overviewCache.get(route);
  if (!cache) overviewCache.set(route, (cache = new Map()));
  if (!cache.has(key)) {
    const points: LatLng[] = shot.kind === "area" && shot.bounds
      ? [[shot.bounds[0], shot.bounds[1]], [shot.bounds[2], shot.bounds[3]], [shot.bounds[0], shot.bounds[3]], [shot.bounds[2], shot.bounds[1]]]
      : route.points;
    cache.set(key, fitPoints(points, overviewFrame(frame), 15));
  }
  return cache.get(key)!;
}

export function cameraAt(moment: Moment, legs: Leg[], route: Route, frame: FrameSize): Camera {
  if (moment.settle) {
    // The same move on as before the arrival (below), which goes on into this leg.
    const { from, start, share } = moment.settle;
    const [arrived, view] = [cameraAt(from, legs, route, frame), cameraAt({ ...moment, settle: undefined }, legs, route, frame)];
    const camera = mix(arrived, view, share, frame, turnBetween(cameraAt(start, legs, route, frame).bearing, view.bearing));
    return arrived.shot ? { ...camera, shot: true } : camera;
  }
  if (!legs.length || route.isEmpty) return fitPoints(route.points, frame);
  const i = moment.legIndex;
  const blend = moment.moved ?? moment.blend;
  const run = moment.run ?? { first: i, last: i, t: moment.legT, next: i + 1 < legs.length ? { first: i + 1, last: i + 1 } : null };
  const motion = { zoom: moment.zoom, heading: moment.heading, began: moment.turnBegan, trail: moment.trail, steady: moment.steady, timing: run.raw !== undefined && run.seconds ? { raw: run.raw, seconds: run.seconds } : undefined };
  const current = legCamera(i, moment.progress, legs, route, frame, run.t, run, motion);
  // The camera moves on to the next run (the next leg the viewer sees), not into a bend point.
  const nextRun = run.next;
  // The scene gives the moment the next run starts (`nextStart`): the blend goes to the camera it
  // really has then, which holds still during the blend. Worked out with this moment's motion,
  // its heading swung by up to 155° at a U-turn as the marker slowed.
  const next = !nextRun ? null
    : moment.nextStart ? cameraAt(moment.nextStart, legs, route, frame)
    : legCamera(nextRun.first, route.legStarts[nextRun.first], legs, route, frame, 0, nextRun);
  // A camera shot during the pause: move to it, hold it, then move on to the next leg.
  const shot = legs[i].shot;
  if (shot && moment.pause !== undefined) {
    const view = shotCamera(shot, route, frame);
    const curve = cameraCurve(legs[i], frame.camera);
    // The step is free of the marker pull: it starts from where the pull had the camera, or it snapped as the pause began.
    const toShot = mix(keepInView(current, [route.pointAt(moment.progress)], frame), view, ease(curve, moment.pause / SHOT_MOVE), frame);
    const away = ease(curve, (moment.pause - (1 - SHOT_MOVE)) / SHOT_MOVE);
    return { ...(next && away > 0 ? mix(view, next, away, frame) : toShot), shot: true };
  }
  if (blend <= 0 || !next) return current;
  // Keeps turning the way the blend began (a wobbling heading could flip the short way round).
  const turn = moment.turnFrom && moment.nextStart ? turnBetween(cameraAt(moment.turnFrom, legs, route, frame).bearing, next.bearing) : undefined;
  // From one following camera to the next, keep following the marker and only blend zoom,
  // tilt and turn. Blending towards the next leg's start (where the marker will be) made the
  // camera race ahead at high zoom, so the marker shot across the screen.
  // Smoothing, look-ahead and the marker offset depend on the zoom and angle, so the following
  // camera is worked out again at the blended ones (keeping the old center made the marker
  // drift during the blend and jump when the next leg started).
  // (Not while a camera move looks at a place: that view blends to the next leg like any other.)
  if (!current.shot && legMode(legs[i], frame) === "follow" && nextRun && legMode(legs[nextRun.first], frame) === "follow") {
    const angle = mix(current, { ...next, center: current.center }, blend, frame, turn);
    // Under the speed limit the zoom is one curve across the stop, already on its way to the next leg's.
    if (moment.zoom !== undefined) angle.zoom = moment.zoom;
    if (moment.heading != null && moment.turnsOn) angle.bearing = moment.heading;
    return legCamera(i, moment.progress, legs, route, frame, run.t, run, { ...motion, angle });
  }
  // From a camera move that looks at a place, the whole move on stays free of the marker pull,
  // or it snapped out to the marker as the move began.
  return current.shot ? { ...mix(current, next, blend, frame, turn), shot: true } : mix(current, next, blend, frame, turn);
}

/**
 * The camera zoomed by `by` levels about `point`: the point stays where it is on screen (the
 * centre moves as the offset code moves it). Exact for any camera, so a zoom stop never jumps at
 * its ends.
 */
export function zoomAbout(camera: Camera, point: LatLng, by: number, frame: FrameSize): Camera {
  if (!by) return camera;
  const target = project(camera, point, frame);
  const zoomed: Camera = { ...camera, zoom: Math.min(18, camera.zoom + by) };
  if (!target) return zoomed;
  for (let round = 0; round < 4; round += 1) {
    const at = project(zoomed, point, frame);
    if (!at) break;
    const miss: [number, number] = [at[0] - target[0], at[1] - target[1]];
    if (Math.hypot(miss[0], miss[1]) < 0.05) break;
    zoomed.center = unproject(zoomed, miss, frame);
  }
  return zoomed;
}

/**
 * The camera turned by `by` degrees (+ = clockwise seen from above) about `point`: the camera
 * circles the point, so the point stays where it is on screen, wherever the marker offset put it.
 * The centre goes round the point on the (locally conformal) Mercator plane; a few rounds of the
 * offset correction take care of the rest, as in `zoomAbout`.
 */
export function turnAbout(camera: Camera, point: LatLng, by: number, frame: FrameSize): Camera {
  if (!by) return camera;
  const target = project(camera, point, frame);
  const [px, py] = toWorld(point);
  const [cx, cy] = toWorld(camera.center);
  // World y grows southwards: a heading (sin b, −cos b) turned by `by` is this rotation.
  const angle = (by * Math.PI) / 180;
  const [dx, dy] = [cx - px, cy - py];
  const turned: Camera = { ...camera, bearing: camera.bearing + by, center: fromWorld([px + dx * Math.cos(angle) - dy * Math.sin(angle), py + dx * Math.sin(angle) + dy * Math.cos(angle)]) };
  if (!target) return turned;
  for (let round = 0; round < 4; round += 1) {
    const at = project(turned, point, frame);
    if (!at) break;
    const miss: [number, number] = [at[0] - target[0], at[1] - target[1]];
    if (Math.hypot(miss[0], miss[1]) < 0.05) break;
    turned.center = unproject(turned, miss, frame);
  }
  return turned;
}

/** Space kept free around the frame edge, and above the leg caption at the bottom (CSS pixels). */
const EDGE = 64;
const BOTTOM = 84;

/** Where a point is between the middle of the frame (0) and the edge it must not cross (1; more: outside), clear of the title and caption. */
export function edgeShare(camera: Camera, point: LatLng, frame: FrameSize): number {
  const at = project(camera, point, frame);
  if (!at) return Infinity;
  const [dx, dy] = at;
  const [limitTop, limitBottom] = [frame.height / 2 - frame.insetTop * frame.height - EDGE, frame.height / 2 - BOTTOM];
  return Math.max(Math.abs(dx) / (frame.width / 2 - EDGE), dy < 0 ? -dy / limitTop : dy / limitBottom);
}

/**
 * Zooms out just enough that every point stays inside the frame, clear of the title
 * and caption. It changes nothing while the points are comfortably in view.
 */
export function keepInView(camera: Camera, points: LatLng[], frame: FrameSize): Camera {
  if (camera.shot) return camera;
  /** How many times too far out the furthest point is (1 or less: fine). */
  const need = (zoom: number) => Math.max(0, ...points.map((point) => edgeShare({ ...camera, zoom }, point, frame)));
  const now = need(camera.zoom);
  if (now <= 1) return camera;
  // Flat: one step does it. Tilted: points don't move in proportion, so search the zoom.
  if (!camera.pitch && Number.isFinite(now)) return { ...camera, zoom: camera.zoom - Math.log2(now) };
  let low = camera.zoom - 10;
  let high = camera.zoom;
  for (let step = 0; step < 30 && high - low > 0.005; step += 1) {
    const middle = (low + high) / 2;
    if (need(middle) <= 1) low = middle;
    else high = middle;
  }
  return { ...camera, zoom: low };
}

/** Where one team is at a moment. */
export interface TeamState {
  team: Team;
  route: Route;
  moment: Moment;
  point: LatLng | null;
}

/** The closest zoom for "all teams": not closer than any team's own camera would be. */
export const teamsZoomLimit = (states: TeamState[], frame: FrameSize) =>
  Math.min(...states.filter((state) => state.point && state.team.legs.length)
    .map(({ team, moment, route }) => cameraAt(moment, team.legs, route, frame).zoom));

// --- Every team in view ------------------------------------------------------------------
// With the camera on all teams, each team asks for an area to keep in view, from its own leg
// camera: a followed leg its marker, a whole-leg view its leg, a fixed view its place and the
// marker, a camera step its area. Areas blend from leg to leg like the cameras, so the framing
// never jumps; the frame then fits all of them. (Before, only the markers counted, so whole-leg
// views, fixed views and camera steps did nothing while every team was in view.)

/** South, west, north, east; longitudes unwrapped around a reference so boxes can be blended. */
type Box = [number, number, number, number];

function boxAround(points: LatLng[], referenceLng: number): Box {
  let box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lat, lng] of points) {
    const x = referenceLng + wrappedLongitudeDelta(referenceLng, lng);
    box = [Math.min(box[0], lat), Math.min(box[1], x), Math.max(box[2], lat), Math.max(box[3], x)];
  }
  return box;
}
const mixBox = (a: Box, b: Box, t: number): Box => (t <= 0 ? a : t >= 1 ? b : a.map((value, i) => value + (b[i] - value) * t) as Box);

const areaCache = new WeakMap<Route, Map<string, LatLng[]>>();
/** The route of a run (cached), or every point of the route for `"trip"`. */
function routeArea(route: Route, key: string, from: number, to: number): LatLng[] {
  let cache = areaCache.get(route);
  if (!cache) areaCache.set(route, (cache = new Map()));
  if (!cache.has(key)) cache.set(key, route.between(from, to));
  return cache.get(key)!;
}

/** The area one leg (run) asks to keep in view while every team is in view. */
function legArea(run: Run & { raw?: number; seconds?: number }, legs: Leg[], route: Route, frame: FrameSize, marker: LatLng, t = 0): Box {
  const leg = legs[run.first];
  const mode = legMode(leg, frame);
  if (mode === "follow") {
    // A camera move that looks at a place asks for the place too.
    const own = boxAround([marker], marker[1]);
    const looking = lookAt(leg, t, paceOf(leg, frame.camera, run.raw !== undefined && run.seconds ? { raw: run.raw, seconds: run.seconds } : undefined));
    if (!looking) return own;
    const area = (place: LatLng | null) => (place ? boxAround([place, marker], marker[1]) : own);
    return mixBox(area(looking.a), area(looking.b), looking.s);
  }
  const from = route.legStarts[run.first];
  const to = route.legStarts[run.last + 1];
  if (mode === "overview") return boxAround(routeArea(route, `${run.first}-${run.last}`, from, to), marker[1]);
  const place: LatLng = leg.fixed ? [leg.fixed.lat, leg.fixed.lng] : route.pointAt((from + to) / 2);
  return boxAround([place, marker], marker[1]);
}

/** The area a team asks to keep in view at its moment: its leg's, blending to the next, or a camera step's. */
export function teamArea(state: TeamState, frame: FrameSize): LatLng[] {
  const { moment, team, route, point } = state;
  const legs = team.legs;
  const marker = point!;
  const i = moment.legIndex;
  const run = moment.run ?? { first: i, last: i, t: moment.legT, next: i + 1 < legs.length ? { first: i + 1, last: i + 1 } : null };
  const current = legArea(run, legs, route, frame, marker, run.t);
  const next = run.next ? legArea(run.next, legs, route, frame, marker) : null;
  let box = current;
  const shot = legs[i].shot;
  if (shot && moment.pause !== undefined) {
    const view = shot.kind === "area" && shot.bounds
      ? boxAround([[shot.bounds[0], shot.bounds[1]], [shot.bounds[2], shot.bounds[3]]], marker[1])
      : boxAround(route.points, marker[1]);
    const curve = cameraCurve(legs[i], frame.camera);
    const away = ease(curve, (moment.pause - (1 - SHOT_MOVE)) / SHOT_MOVE);
    box = next && away > 0 ? mixBox(view, next, away) : mixBox(current, view, ease(curve, moment.pause / SHOT_MOVE));
  } else if (next && moment.blend > 0) {
    box = mixBox(current, next, moment.blend);
  }
  const [south, west, north, east] = box;
  return south === north && west === east ? [[south, west]] : [[south, west], [north, east], [south, east], [north, west]];
}

/**
 * The camera for a frame. It follows one team with that team's leg cameras, or with
 * `follow: "all"` keeps every team in view: each team's marker, and the area its own leg
 * camera asks for (not closer than their current legs' zoom). Tilt and turn stay the video's.
 */
export function sceneCamera(states: TeamState[], follow: string, frame: FrameSize, zoomLimit?: number): Camera {
  const moving = states.filter((state) => state.point && state.team.legs.length);
  if (!moving.length) return fitPoints(states.flatMap((state) => state.route.points), frame);
  const followed = moving.length === 1 ? moving[0] : moving.find((state) => state.team.id === follow);
  if (followed) {
    const { moment, team, route, point } = followed;
    return keepInView(cameraAt(moment, team.legs, route, frame), [point!], frame);
  }
  // Not closer than any team's own camera would be. Those blend from leg to leg, so the
  // limit changes smoothly when a team starts a new leg instead of jumping.
  const maxZoom = zoomLimit ?? teamsZoomLimit(moving, frame);
  const areas = moving.flatMap((state) => teamArea(state, frame));
  return keepInView(fitPoints(areas, frame, maxZoom), moving.map((state) => state.point!), frame);
}
