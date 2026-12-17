import { normalizeLongitude, wrappedLongitudeDelta } from "./geo";
import type { LatLng } from "./types";

/**
 * The whole trip as one polyline, addressed by progress 0..1 (share of the length).
 * `legStarts[i]` is the progress at which leg i begins; the last entry is 1.
 */
export class Route {
  readonly points: LatLng[] = [];
  readonly legStarts: number[] = [];
  /** Distance (in degrees) from the start to each point. */
  private readonly distances: number[] = [];
  private readonly length: number;

  constructor(legPaths: LatLng[][]) {
    const legEnds: number[] = [];
    let total = 0;
    for (const path of legPaths) {
      legEnds.push(this.points.length);
      for (const point of path) {
        const previous = this.points[this.points.length - 1];
        if (previous) {
          const [lat1, lng1] = previous;
          const [lat2, lng2] = point;
          total += Math.hypot(lat2 - lat1, wrappedLongitudeDelta(lng1, lng2) * Math.cos((lat1 + lat2) * Math.PI / 360));
        }
        this.points.push(point);
        this.distances.push(total);
      }
    }
    this.length = total;
    this.legStarts = legEnds.map((index) => (total ? this.distances[index] / total : 0));
    this.legStarts.push(1);
  }

  /** Length of the whole route in degrees (the unit progress is measured in). */
  get lengthDegrees() {
    return this.length;
  }

  /**
   * Progress per screen pixel at `progress` and `zoom`. Progress is measured in ground degrees,
   * while Web Mercator stretches the map by 1 / cos(latitude), so the same distance on screen is
   * shorter on the ground far north or south (at 60° N, half as long).
   */
  progressPerPixel(progress: number, zoom: number): number {
    if (!(this.length > 0)) return 0;
    const latitude = this.pointAt(progress)[0];
    return ((360 / (512 * 2 ** zoom)) * Math.cos((Math.max(-85, Math.min(85, latitude)) * Math.PI) / 180)) / this.length;
  }

  get isEmpty() {
    return this.points.length < 2;
  }

  pointAt(progress: number): LatLng {
    if (this.points.length < 2) return this.points[0] ?? [0, 0];
    const target = this.length * Math.max(0, Math.min(1, progress));
    let low = 1;
    let high = this.points.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.distances[middle] < target) low = middle + 1;
      else high = middle;
    }
    const segment = this.distances[low] - this.distances[low - 1];
    const ratio = segment ? (target - this.distances[low - 1]) / segment : 0;
    const [lat1, lng1] = this.points[low - 1];
    const [lat2, lng2] = this.points[low];
    return [lat1 + (lat2 - lat1) * ratio, normalizeLongitude(lng1 + wrappedLongitudeDelta(lng1, lng2) * ratio)];
  }

  /**
   * Camera position: weighted average of the route around `progress`, so small zigzags
   * don't shake the camera. The window is `radiusPx` screen pixels at the given zoom and
   * shrinks near the start and end so the camera starts and stops exactly on the route.
   * `from` and `to` (default: the whole route) are where it must start and stop, e.g. a leg's
   * stops for the marker, which has to arrive exactly on each of them.
   */
  smoothedPointAt(progress: number, zoom: number, radiusPx = 120, from = 0, to = 1): LatLng {
    const half = Math.min(radiusPx * this.progressPerPixel(progress, zoom), progress - from, to - progress);
    if (!(half > 0)) return this.pointAt(progress);
    const [, referenceLng] = this.pointAt(progress);
    let lat = 0;
    let lng = 0;
    let weights = 0;
    for (let step = -20; step <= 20; step += 1) {
      const weight = 21 - Math.abs(step);
      const [sampleLat, sampleLng] = this.pointAt(progress + (half * step) / 20);
      lat += sampleLat * weight;
      lng += wrappedLongitudeDelta(referenceLng, sampleLng) * weight;
      weights += weight;
    }
    return [lat / weights, normalizeLongitude(referenceLng + lng / weights)];
  }

  /** The points between two progress values, with exact end points. */
  between(from: number, to: number): LatLng[] {
    if (this.points.length < 2 || to <= from) return [];
    const start = this.length * from;
    const end = this.length * to;
    const inner = this.points.filter((_, i) => this.distances[i] > start && this.distances[i] < end);
    return [this.pointAt(from), ...inner, this.pointAt(to)];
  }
}
