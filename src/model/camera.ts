import { normalizeLongitude, wrappedLongitudeDelta } from "./geo";
import type { Route } from "./Route";
import type { Moment } from "./timeline";
import type { LatLng, Leg, Team } from "./types";

export interface Camera {
  center: LatLng;
  zoom: number;
}

/** Size of the video frame in CSS pixels, and how much of the top is covered by the title. */
export interface FrameSize {
  width: number;
  height: number;
  insetTop: number;
}

const TILE = 512;

// Web Mercator in units of the world size (0..1).
const toWorld = ([lat, lng]: LatLng): [number, number] => {
  const sin = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return [(lng + 180) / 360, 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)];
};
const fromWorld = ([x, y]: [number, number]): LatLng => {
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;
  return [lat, normalizeLongitude(x * 360 - 180)];
};

/** Camera that shows all points with some padding. */
export function fitPoints(points: LatLng[], frame: FrameSize, maxZoom = 14, insetBottom = 0): Camera {
  if (!points.length) return { center: [20, 0], zoom: 1.5 };
  // Unwrap longitudes around the first point so routes across the date line stay together.
  const baseLng = points[0][1];
  const world = points.map(([lat, lng]) => toWorld([lat, baseLng + wrappedLongitudeDelta(baseLng, lng)]));
  const xs = world.map((p) => p[0]);
  const ys = world.map((p) => p[1]);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const usableWidth = frame.width * 0.8;
  const usableHeight = frame.height * (0.8 - frame.insetTop - insetBottom);
  const zoom = Math.log2(Math.min(
    usableWidth / Math.max((maxX - minX) * TILE, 1e-9),
    usableHeight / Math.max((maxY - minY) * TILE, 1e-9),
  ));
  const clampedZoom = Math.max(0.5, Math.min(maxZoom, zoom));
  // Shift the center up a little so the route sits below the title.
  const shiftY = ((frame.insetTop - insetBottom) * frame.height) / 2 / (TILE * 2 ** clampedZoom);
  return { center: fromWorld([(minX + maxX) / 2, (minY + maxY) / 2 - shiftY]), zoom: clampedZoom };
}

const overviewCache = new WeakMap<Route, Map<string, Camera>>();

function legCamera(index: number, progress: number, legs: Leg[], route: Route, frame: FrameSize): Camera {
  const leg = legs[index];
  const from = route.legStarts[index];
  const to = route.legStarts[index + 1];
  if (leg.camera === "overview") {
    const key = `${index}|${frame.width}|${frame.height}|${frame.insetTop}`;
    let cache = overviewCache.get(route);
    if (!cache) overviewCache.set(route, (cache = new Map()));
    if (!cache.has(key)) cache.set(key, fitPoints(route.between(from, to), frame));
    return cache.get(key)!;
  }
  if (leg.camera === "fixed") {
    const center: LatLng = leg.fixed ? [leg.fixed.lat, leg.fixed.lng] : route.pointAt((from + to) / 2);
    return { center, zoom: leg.zoom };
  }
  return { center: route.smoothedPointAt(progress, leg.zoom), zoom: leg.zoom };
}

/**
 * Blends two cameras. When the centers are far apart compared to the frame,
 * the zoom dips in the middle (like a short flight) instead of panning fast.
 */
export function mix(a: Camera, b: Camera, t: number, frame: FrameSize): Camera {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const [ax, ay] = toWorld(a.center);
  const [bx, by] = toWorld([b.center[0], a.center[1] + wrappedLongitudeDelta(a.center[1], b.center[1])]);
  const distancePx = Math.hypot(bx - ax, by - ay) * TILE * 2 ** Math.min(a.zoom, b.zoom);
  const dip = Math.max(0, Math.log2(distancePx / Math.max(frame.width, frame.height)) + 0.5);
  return {
    center: fromWorld([ax + (bx - ax) * t, ay + (by - ay) * t]),
    zoom: a.zoom + (b.zoom - a.zoom) * t - dip * 4 * t * (1 - t),
  };
}

export function cameraAt(moment: Moment, legs: Leg[], route: Route, frame: FrameSize): Camera {
  if (!legs.length || route.isEmpty) return fitPoints(route.points, frame);
  const i = moment.legIndex;
  const current = legCamera(i, moment.progress, legs, route, frame);
  if (moment.blend <= 0 || i + 1 >= legs.length) return current;
  const next = legCamera(i + 1, route.legStarts[i + 1], legs, route, frame);
  return mix(current, next, moment.blend, frame);
}

/** Space kept free around the frame edge, and above the leg caption at the bottom (CSS pixels). */
const EDGE = 64;
const BOTTOM = 84;

/**
 * Zooms out just enough that every point stays inside the frame, clear of the title
 * and caption. It changes nothing while the points are comfortably in view.
 */
export function keepInView(camera: Camera, points: LatLng[], frame: FrameSize): Camera {
  const [cx, cy] = toWorld(camera.center);
  const scale = TILE * 2 ** camera.zoom;
  const limitX = frame.width / 2 - EDGE;
  const limitTop = frame.height / 2 - frame.insetTop * frame.height - EDGE;
  const limitBottom = frame.height / 2 - BOTTOM;
  let need = 1;
  for (const [lat, lng] of points) {
    const [x, y] = toWorld([lat, camera.center[1] + wrappedLongitudeDelta(camera.center[1], lng)]);
    const dx = Math.abs(x - cx) * scale;
    const dy = (y - cy) * scale;
    need = Math.max(need, dx / limitX, dy < 0 ? -dy / limitTop : dy / limitBottom);
  }
  return need > 1 ? { center: camera.center, zoom: camera.zoom - Math.log2(need) } : camera;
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

/**
 * The camera for a frame. It follows one team with that team's leg cameras, or with
 * `follow: "all"` keeps every team in view (not closer than their current legs' zoom).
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
  return keepInView(fitPoints(moving.map((state) => state.point!), frame, maxZoom), moving.map((state) => state.point!), frame);
}
