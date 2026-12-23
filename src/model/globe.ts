import { EARTH_RADIUS, FOV, raisedClip, TILE, type Camera, type FrameSize } from "./camera";
import type { LatLng } from "./types";
import { MAX_PITCH } from "./view3d";

// The globe, as MapLibre draws it (its vertical perspective projection): the planet is a unit sphere
// under a camera that looks at the point `center` on it, from the same distance in pixels as on the
// flat map. Heights go straight up from the surface. These sums place what floats above the map (a
// plane in its arc) and tell what the planet hides; MapLibre has no public call for either.

type Vector = [number, number, number];
const rad = (degrees: number) => (degrees * Math.PI) / 180;
const deg = (radians: number) => (radians * 180) / Math.PI;
const dot = (a: Vector, b: Vector) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** a·s + b·t. */
const mixed = (a: Vector, s: number, b: Vector, t: number): Vector => [a[0] * s + b[0] * t, a[1] * s + b[1] * t, a[2] * s + b[2] * t];
const scaled = (a: Vector, s: number): Vector => [a[0] * s, a[1] * s, a[2] * s];

/** Between these zooms MapLibre turns the globe into the flat map ("globe" in its projection factory). */
const GLOBE_ZOOM = 11;
const FLAT_ZOOM = 12;
/** Past the end of the Mercator map the globe keeps its size. */
const MAX_LATITUDE = 85.051129;

/** How much of the globe is left at a zoom: 1 the globe, 0 the flat map. */
export const globeShare = (zoom: number) => Math.max(0, Math.min(1, (FLAT_ZOOM - zoom) / (FLAT_ZOOM - GLOBE_ZOOM)));

/** A place on the unit sphere, on MapLibre's axes (y to the north pole, z to 0° 0°). */
const surface = ([lat, lng]: LatLng): Vector => [Math.sin(rad(lng)) * Math.cos(rad(lat)), Math.sin(rad(lat)), Math.cos(rad(lng)) * Math.cos(rad(lat))];
/** North and east at a place. */
const axes = ([lat, lng]: LatLng): { north: Vector; east: Vector } => ({
  north: [-Math.sin(rad(lng)) * Math.sin(rad(lat)), Math.cos(rad(lat)), -Math.cos(rad(lng)) * Math.sin(rad(lat))],
  east: [Math.cos(rad(lng)), 0, -Math.sin(rad(lng))],
});
/** The globe is this much larger (one over it) than the zoom says, so that at the center it is as large as the flat map. */
const zoomScale = (lat: number) => Math.cos(rad(Math.min(MAX_LATITUDE, Math.abs(lat))));
const distancePx = (frame: FrameSize) => frame.height / 2 / Math.tan(FOV / 2);

/** The angle (degrees) between two places, seen from the middle of the globe. */
export const angleBetween = (a: LatLng, b: LatLng) => deg(Math.acos(Math.max(-1, Math.min(1, dot(surface(a), surface(b))))));
/** The radius (pixels) of the planet's edge on screen, looking straight down at a latitude, and the zoom that gives one. */
export function discRadius(zoom: number, latitude: number, frame: FrameSize) {
  const [radius, distance] = [(TILE * 2 ** zoom) / (2 * Math.PI) / zoomScale(latitude), distancePx(frame)];
  return (distance * radius) / Math.sqrt(distance * distance + 2 * distance * radius);
}
export function discZoom(disc: number, latitude: number, frame: FrameSize) {
  const distance = distancePx(frame);
  const radius = (disc * disc + disc * Math.hypot(disc, distance)) / distance;
  return Math.log2((radius * 2 * Math.PI * zoomScale(latitude)) / TILE);
}

/** The camera over the unit sphere: where it is, which way it looks and what is right and up on screen. */
function rig(camera: Camera, frame: FrameSize) {
  const radius = (TILE * 2 ** camera.zoom) / (2 * Math.PI) / zoomScale(camera.center[0]);
  const up = surface(camera.center);
  const { north, east } = axes(camera.center);
  const [b, p] = [rad(camera.bearing), rad(camera.pitch)];
  const ahead = mixed(north, Math.cos(b), east, Math.sin(b));
  const look = mixed(ahead, Math.sin(p), up, -Math.cos(p));
  return {
    radius, look, right: mixed(east, Math.cos(b), north, -Math.sin(b)), screenUp: mixed(ahead, Math.cos(p), up, Math.sin(p)),
    eye: mixed(up, 1, look, -distancePx(frame) / radius),
  };
}

export interface GlobePoint {
  /** Pixels from the middle of the frame (y down), or from where the camera's `shift` puts it. */
  x: number;
  y: number;
  /** How large something there looks compared with at the middle of the frame. */
  scale: number;
  /** Below 0 the planet hides it: by how many pixels (at the planet) the line of sight passes under the surface. */
  clear: number;
}

/**
 * Places points `height` metres above the globe on screen, for one camera. Null: behind the
 * camera. While the globe turns into the flat map, the point is blended the way MapLibre's
 * shaders blend the map (before the division by depth), so it stays on the drawn map.
 */
export function globeView(camera: Camera, frame: FrameSize) {
  const { radius, look, right, screenUp, eye } = rig(camera, frame);
  const distance = distancePx(frame);
  const share = globeShare(camera.zoom);
  return (point: LatLng, height = 0): GlobePoint | null => {
    const place = scaled(surface(point), 1 + height / EARTH_RADIUS);
    const from = mixed(place, 1, eye, -1);
    let [x, y, depth] = [dot(from, right) * radius, -dot(from, screenUp) * radius, dot(from, look) * radius];
    if (share < 1) {
      const flat = raisedClip(camera, point, frame, height);
      [x, y, depth] = [x, y, depth].map((value, i) => flat[i] + (value - flat[i]) * share);
    }
    if (depth < distance * 0.05) return null;
    // Where the line from the camera to the point comes closest to the planet's middle.
    const along = Math.max(0, Math.min(1, -dot(eye, from) / dot(from, from)));
    const nearest = mixed(eye, 1, from, along);
    const clear = share > 0 && along < 1 ? Math.min(0, (Math.sqrt(dot(nearest, nearest)) - 1) * radius) : 0;
    return { x: (x * distance) / depth, y: (y * distance) / depth, scale: distance / depth, clear };
  };
}

/**
 * The camera `metres` higher, for a plane it follows. MapLibre keeps the globe's center on the
 * ground whatever `elevation` says, so the higher camera is given as the same view from another
 * center, zoom and tilt. Everything about the camera moves out from the planet's middle by the same
 * factor, so a point at that height appears exactly where the point under it did before. The view
 * must still meet the ground to have a center: high up it tilts less, up to the app's largest tilt
 * there, and keeps the same place in the middle.
 */
export function raisedOnGlobe(camera: Camera, frame: FrameSize, metres: number): Camera {
  const { elevation: _, ...ground } = camera;
  if (!(metres > 0)) return ground;
  const out = 1 + metres / EARTH_RADIUS;
  const pitch = Math.min(camera.pitch, deg(Math.asin(Math.sin(rad(MAX_PITCH)) / out)));
  const { eye, look, screenUp } = rig({ ...camera, pitch }, frame);
  const from = scaled(eye, out);
  // Where the line of sight meets the ground.
  const along = -dot(from, look);
  const reach = along - Math.sqrt(Math.max(0, along * along - (dot(from, from) - 1)));
  const [x, y, z] = mixed(from, 1, look, reach);
  const center: LatLng = [deg(Math.asin(Math.max(-1, Math.min(1, y)))), deg(Math.atan2(x, z))];
  const { north, east } = axes(center);
  const tilt = Math.acos(Math.max(-1, Math.min(1, -dot(look, [x, y, z]))));
  const ahead = mixed(look, Math.sin(tilt), screenUp, Math.cos(tilt));
  return {
    ...ground, center, pitch: deg(tilt), bearing: deg(Math.atan2(dot(ahead, east), dot(ahead, north))),
    zoom: Math.log2(((distancePx(frame) / reach) * 2 * Math.PI * zoomScale(center[0])) / TILE),
  };
}

/** Steps to find where a line goes behind the planet (each halves the stretch between two of its points). */
const EDGE_STEPS = 12;

/**
 * A line in the air on screen (pixels from the middle of the frame), without what the planet
 * hides: null for a stretch behind it or behind the camera, with the line cut exactly at the edge.
 * `split` (an index into `points`, fractional) comes back as the index into the new points.
 */
export function lineOnGlobe(view: ReturnType<typeof globeView>, points: LatLng[], heights: number[], split: number): { points: ([number, number] | null)[]; split: number } {
  const seen = (place: GlobePoint | null) => place !== null && place.clear > -0.01;
  /** A share of the way from one point to the next, over the surface. */
  const between = (i: number, share: number) => {
    const [x, y, z] = mixed(surface(points[i - 1]), 1 - share, surface(points[i]), share);
    return view([deg(Math.atan2(y, Math.hypot(x, z))), deg(Math.atan2(x, z))], heights[i - 1] + (heights[i] - heights[i - 1]) * share);
  };
  const out: { at: number; point: [number, number] | null }[] = [];
  let before: GlobePoint | null = null;
  points.forEach((point, i) => {
    const place = view(point, heights[i]);
    if (i && seen(place) !== seen(before)) {
      let [visible, hidden] = seen(place) ? [1, 0] : [0, 1];
      for (let step = 0; step < EDGE_STEPS; step += 1) {
        const middle = (visible + hidden) / 2;
        if (seen(between(i, middle))) visible = middle; else hidden = middle;
      }
      const edge = visible > 0 && visible < 1 ? between(i, visible) : null;
      if (edge) out.push({ at: i - 1 + visible, point: [edge.x, edge.y] });
    }
    out.push({ at: i, point: seen(place) ? [place!.x, place!.y] : null });
    before = place;
  });
  const next = out.findIndex(({ at }) => at >= split);
  const moved = next < 1 ? (next < 0 ? out.length - 1 : 0) : next - 1 + (split - out[next - 1].at) / (out[next].at - out[next - 1].at);
  return { points: out.map(({ point }) => point), split: moved };
}
