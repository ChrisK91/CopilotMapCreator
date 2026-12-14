import { normalizeLongitude, wrappedLongitudeDelta } from "./geo";
import type { LatLng, Stop } from "./types";

/** Eine Polylinie, adressiert über den Fortschritt 0..1. */
export class Route {
  /** Strecke (in Grad) vom Start bis zu jedem Punkt. */
  private readonly distances: number[] = [0];
  private readonly length: number;

  constructor(readonly points: LatLng[]) {
    let total = 0;
    for (let i = 1; i < points.length; i += 1) {
      const [lat1, lng1] = points[i - 1];
      const [lat2, lng2] = points[i];
      total += Math.hypot(lat2 - lat1, wrappedLongitudeDelta(lng1, lng2) * Math.cos((lat1 + lat2) * Math.PI / 360));
      this.distances.push(total);
    }
    this.length = total;
  }

  pointAt(progress: number): LatLng {
    if (this.points.length < 2) return this.points[0];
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
   * Kameraposition: gewichtetes Mittel der Route rund um den Fortschritt.
   * Kleine Zacken verschwinden. Das Fenster hängt vom Zoom ab (radiusPx Bildschirmpixel)
   * und schrumpft an Start und Ziel, damit die Fahrt dort exakt beginnt und endet.
   */
  smoothedPointAt(progress: number, zoom: number, radiusPx = 120): LatLng {
    const radius = (radiusPx * 360) / (256 * 2 ** zoom);
    const half = Math.min(radius / this.length, progress, 1 - progress);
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

  between(from: number, to: number): LatLng[] {
    if (this.points.length < 2) return this.points.slice();
    const inner = this.points.filter((_, i) => this.distances[i] > this.length * from && this.distances[i] < this.length * to);
    return [this.pointAt(from), ...inner, this.pointAt(to)];
  }

  /** Fortschritt, bei dem die Route jeden Stopp erreicht. */
  stopFractions(stops: Stop[]): number[] {
    if (stops.length < 2 || !this.length) return [0, 1];
    let previous = 0;
    const inner = stops.slice(1, -1).map((stop) => {
      let best = Infinity;
      for (let i = previous; i < this.points.length; i += 1) {
        const [lat, lng] = this.points[i];
        const distance = Math.hypot(lat - stop.lat, wrappedLongitudeDelta(stop.lng, lng) * Math.cos((stop.lat * Math.PI) / 180));
        if (distance < best) {
          best = distance;
          previous = i;
        }
      }
      return this.distances[previous] / this.length;
    });
    return [0, ...inner, 1];
  }
}
