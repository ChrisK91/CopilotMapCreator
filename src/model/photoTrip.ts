import { normalizeLongitude, pathKm, wrappedLongitudeDelta } from "./geo";
import type { LegMode } from "./types";

// A trip from photos: photos taken close together (in place and order) become one stop,
// and the time between two stops hints at how the trip went on.

export interface PhotoPoint {
  lat: number;
  lng: number;
  /** Wall-clock time where the photo was taken, as if it were UTC (ms). */
  local: number;
  /** The real moment (ms), if known. */
  absolute: number | null;
}

export interface PhotoStop {
  /** Indexes of the photos in this stop, in time order. */
  photos: number[];
  lat: number;
  lng: number;
  /** Wall-clock times of the first and last photo here. */
  firstLocal: number;
  lastLocal: number;
  /** A short stop with one or two photos between two others: probably taken on the way. */
  passing: boolean;
}

/** Photos within this distance of a stop's middle belong to it (a city and its sights). */
export const STOP_RADIUS_KM = 5;
/** A stop shorter than this with at most two photos counts as "on the way". */
const PASSING_MINUTES = 20;

const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => pathKm([[a.lat, a.lng], [b.lat, b.lng]]);
/** The best time to compare two photos: the real moment if both have it, else wall-clock. */
const gapMs = (from: PhotoPoint, to: PhotoPoint) =>
  from.absolute !== null && to.absolute !== null ? to.absolute - from.absolute : to.local - from.local;

/** Groups photos (sorted by time) into stops; a photo far from the current stop starts the next. */
export function groupPhotos(photos: PhotoPoint[]): PhotoStop[] {
  const stops: PhotoStop[] = [];
  let current: PhotoStop | null = null;
  photos.forEach((photo, index) => {
    if (current && km(current, photo) <= STOP_RADIUS_KM) {
      const n = current.photos.length;
      current.lat = (current.lat * n + photo.lat) / (n + 1);
      // The short way round, also for photos on both sides of the date line.
      current.lng = normalizeLongitude(current.lng + wrappedLongitudeDelta(current.lng, photo.lng) / (n + 1));
      current.photos.push(index);
      current.lastLocal = photo.local;
      return;
    }
    current = { photos: [index], lat: photo.lat, lng: photo.lng, firstLocal: photo.local, lastLocal: photo.local, passing: false };
    stops.push(current);
  });
  stops.forEach((stop, i) => {
    const minutes = (stop.lastLocal - stop.firstLocal) / 60000;
    stop.passing = i > 0 && i < stops.length - 1 && stop.photos.length <= 2 && minutes < PASSING_MINUTES;
  });
  return stops;
}

/**
 * How the trip probably went from one stop to the next, from distance and speed.
 * Only a first guess; the person can change it before adding.
 */
export function guessMode(photos: PhotoPoint[], from: PhotoStop, to: PhotoStop): LegMode {
  const distance = km(from, to);
  const hours = gapMs(photos[from.photos.at(-1)!], photos[to.photos[0]]) / 3.6e6;
  const speed = hours > 0 ? distance / hours : Infinity;
  if (distance < 2.5) return "walk";
  if (distance > 700 || (distance > 150 && speed > 250)) return "flight";
  if (distance > 40 && speed >= 100) return "rail";
  return "road";
}

/** Minutes after midnight of a wall-clock time (for the trip clock). */
export const minutesOfDay = (local: number) => Math.floor((local % 86400000) / 60000);

/** Calendar day of a wall-clock time, counted from 1970 (to tell days apart). */
export const dayOf = (local: number) => Math.floor(local / 86400000);

/** The photo shown for a stop at first: the one taken halfway through the stay. */
export const middlePhoto = (stop: PhotoStop) => stop.photos[Math.floor(stop.photos.length / 2)];
