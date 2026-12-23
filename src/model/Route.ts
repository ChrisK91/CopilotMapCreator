import { normalizeLongitude, wrappedLongitudeDelta } from "./geo";
import type { LatLng } from "./types";

/** Latitude as the map draws it: in the same degrees as longitude at the equator. */
const mercator = (latitude: number) => (Math.log(Math.tan(Math.PI / 4 + (Math.max(-85, Math.min(85, latitude)) * Math.PI) / 360)) * 180) / Math.PI;
/** Two passes of the route (there and back) this near each other on the screen (px) are told apart by which one is nearer along the way. */
const SAME = 10;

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

  /**
   * The place on the route (progress) nearest to `point` as the map shows it at `zoom`, between `from` and `to`, looked
   * for only near `around`: about as far along the way as the point is away. Where the route comes by twice (there and
   * back), it stays on the pass that is nearer along the way. `around` null: anywhere between them, the first pass.
   */
  nearest(point: LatLng, around: number | null, zoom: number, from = 0, to = 1): number {
    const start = Math.max(from, Math.min(to, around ?? from));
    if (this.points.length < 2 || !(this.length > 0)) return start;
    const pixel = 360 / (512 * 2 ** zoom);
    const flat = ([lat, lng]: LatLng) => ({ x: wrappedLongitudeDelta(point[1], lng), y: mercator(lat) - mercator(point[0]) });
    const perPixel = this.progressPerPixel(start, zoom);
    const here = flat(this.pointAt(start));
    const reach = around === null ? Infinity : (2.5 * (Math.hypot(here.x, here.y) / pixel) + 20) * perPixel;
    const low = Math.max(from, start - reach);
    const high = Math.min(to, start + reach);

    interface Spot { at: number; x: number; y: number; off: number }
    const spots: Spot[] = [];
    let last: Spot | null = null;
    const line = (at: number) => {
      const next: Spot = { at, ...flat(this.pointAt(at)), off: 0 };
      if (last) {
        const [dx, dy] = [wrappedLongitudeDelta(last.x, next.x), next.y - last.y];
        const long = dx * dx + dy * dy;
        const share = long ? Math.max(0, Math.min(1, -(last.x * dx + last.y * dy) / long)) : 0;
        const [x, y] = [last.x + dx * share, last.y + dy * share];
        spots.push({ at: last.at + (at - last.at) * share, x, y, off: Math.hypot(x, y) });
      }
      last = next;
    };
    line(low);
    let before = low;
    /** Long straight stretches in pieces of a degree: latitude isn't even on the map. */
    const upTo = (at: number) => {
      const pieces = Math.ceil((at - before) * this.length);
      for (let k = 1; k <= pieces; k += 1) line(before + ((at - before) * k) / pieces);
      before = at;
    };
    this.distances.forEach((distance) => { const at = distance / this.length; if (at > before && at < high) upTo(at); });
    upTo(high);
    if (!spots.length) return start;

    const least = (list: Spot[]) => list.reduce((best, spot) => (spot.off < best.off ? spot : best));
    const best = least(spots);
    const away = (spot: Spot) => Math.abs(spot.at - start);
    // Another pass at (nearly) the same place on the screen, nearer along the way.
    const passes = spots.filter((spot) => away(spot) < away(best) && Math.abs(spot.at - best.at) > 4 * SAME * perPixel
      && spot.off <= best.off + SAME * pixel && Math.hypot(spot.x - best.x, spot.y - best.y) <= SAME * pixel);
    if (!passes.length) return best.at;
    const near = passes.reduce((first, spot) => (away(spot) < away(first) ? spot : first));
    return least(passes.filter((spot) => Math.abs(spot.at - near.at) <= 2 * SAME * perPixel)).at;
  }
}
