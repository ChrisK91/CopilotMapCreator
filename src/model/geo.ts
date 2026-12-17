import type { LatLng } from "./types";

export function validPoint(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

export function wrappedLongitudeDelta(from: number, to: number): number {
  return ((to - from + 540) % 360) - 180;
}

export function normalizeLongitude(longitude: number): number {
  return ((longitude + 540) % 360) - 180;
}

export function greatCirclePath(points: LatLng[]): LatLng[] {
  if (points.length < 2) return points.slice();
  const path: LatLng[] = [points[0]];
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1];
    const end = points[index];
    const toRadians = Math.PI / 180;
    const toVector = ([lat, lng]: LatLng) => {
      const phi = lat * toRadians;
      const lambda = lng * toRadians;
      return [Math.cos(phi) * Math.cos(lambda), Math.cos(phi) * Math.sin(lambda), Math.sin(phi)];
    };
    const first = toVector(start);
    const last = toVector(end);
    const dot = Math.max(-1, Math.min(1, first[0] * last[0] + first[1] * last[1] + first[2] * last[2]));
    const angle = Math.acos(dot);
    const samples = Math.max(1, Math.min(180, Math.ceil(angle / (Math.PI / 90))));
    for (let step = 1; step <= samples; step += 1) {
      const ratio = step / samples;
      let vector: number[];
      if (angle < 1e-8) {
        vector = first.map((value, axis) => value + (last[axis] - value) * ratio);
      } else if (Math.PI - angle < 1e-6) {
        const lat = start[0] + (end[0] - start[0]) * ratio;
        const lng = start[1] + wrappedLongitudeDelta(start[1], end[1]) * ratio;
        path.push([lat, normalizeLongitude(lng)]);
        continue;
      } else {
        const denominator = Math.sin(angle);
        const firstWeight = Math.sin((1 - ratio) * angle) / denominator;
        const lastWeight = Math.sin(ratio * angle) / denominator;
        vector = first.map((value, axis) => firstWeight * value + lastWeight * last[axis]);
      }
      const latitude = Math.atan2(vector[2], Math.hypot(vector[0], vector[1])) / toRadians;
      const longitude = Math.atan2(vector[1], vector[0]) / toRadians;
      path.push([latitude, normalizeLongitude(longitude)]);
    }
  }
  return path;
}

export function sampleCoordinates(coordinates: LatLng[], limit: number): LatLng[] {
  if (coordinates.length <= limit) return coordinates;
  const sampled: LatLng[] = [];
  const step = (coordinates.length - 1) / (limit - 1);
  for (let i = 0; i < limit; i += 1) sampled.push(coordinates[Math.round(i * step)]);
  return sampled;
}

export function easedProgress(progress: number, easing = "ease"): number {
  const value = Math.max(0, Math.min(1, progress));
  if (easing === "linear") return value;
  if (easing === "ease-in") return value * value;
  if (easing === "ease-out") return 1 - (1 - value) * (1 - value);
  return value * value * (3 - 2 * value);
}

/** The share of time at which an eased motion reaches `value` (bisection; the curves only rise). */
export function uneasedProgress(value: number, easing = "ease"): number {
  let low = 0;
  let high = 1;
  for (let step = 0; step < 30; step += 1) {
    const middle = (low + high) / 2;
    if (easedProgress(middle, easing) < value) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}


/** Rough squared distance, good enough to compare nearby points. */
function nearness([lat1, lng1]: LatLng, [lat2, lng2]: LatLng): number {
  const dx = wrappedLongitudeDelta(lng1, lng2) * Math.cos(((lat1 + lat2) / 2) * (Math.PI / 180));
  const dy = lat2 - lat1;
  return dx * dx + dy * dy;
}

/**
 * Cuts one routed path into legs at the given in-between waypoints (in order).
 * Used when several legs were routed with a single request.
 */
export function splitAtWaypoints(path: LatLng[], cuts: LatLng[]): LatLng[][] {
  const parts: LatLng[][] = [];
  let start = 0;
  for (const cut of cuts) {
    let best = start;
    let bestDistance = Infinity;
    for (let j = start; j < path.length; j++) {
      const distance = nearness(path[j], cut);
      if (distance < bestDistance) [best, bestDistance] = [j, distance];
    }
    parts.push(path.slice(start, best + 1));
    start = best;
  }
  parts.push(path.slice(start));
  return parts;
}

/** Index of the closest point, or -1 if none is within `maxKm`. */
export function closestWithin(points: LatLng[], target: LatLng, maxKm: number): number {
  const limit = (maxKm / 111.32) ** 2;
  let best = -1;
  let bestDistance = limit;
  points.forEach((point, index) => {
    const distance = nearness(point, target);
    if (distance < bestDistance) [best, bestDistance] = [index, distance];
  });
  return best;
}

/** Length of a path in kilometres (haversine). */
export function pathKm(path: LatLng[]): number {
  let km = 0;
  for (let i = 1; i < path.length; i += 1) {
    const [lat1, lng1] = path[i - 1];
    const [lat2, lng2] = path[i];
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLng = (wrappedLongitudeDelta(lng1, lng2) * Math.PI) / 180;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
    km += 12742 * Math.asin(Math.min(1, Math.sqrt(a)));
  }
  return km;
}
