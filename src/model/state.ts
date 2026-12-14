import { easedProgress, greatCirclePath } from "./geo";
import { Route } from "./Route";
import { buildTimeline, legIndexAt } from "./timeline";
import type { LatLng, SectionSettings, Stop } from "./types";

/** Die Stopps der Route, in Reihenfolge. */
export const stops: Stop[] = [];

/** Einstellungen je Abschnitt, Schlüssel siehe `cameraKey`. */
export const cameraPlan = new Map<string, SectionSettings>();

/** Übriger Zustand des Editors. Alles hier ist unabhängig von DOM und Karte. */
export const state = {
  /** Punkte der berechneten Route. */
  routeCoordinates: [] as LatLng[],
  /** Spur aus einer GPX-Datei, falls importiert. */
  importedTrack: null as LatLng[] | null,
  /** Zähler, um veraltete Routing-Antworten zu verwerfen. */
  routeRequest: 0,
  mapEditMode: false,
};

export interface Camera {
  mode: string;
  center: LatLng;
  zoom: number;
  legIndex: number;
  legProgress: number;
}

export function cameraKey(from: { id: string }, to: { id: string }) {
  return [from.id, to.id].sort().join("|");
}

// --- Route und Stopp-Fortschritt (zwischengespeichert) ---

let routeModel = new Route([]);
let cachedStopFractions: number[] | null = null;

export function currentRoute() {
  if (routeModel.points !== state.routeCoordinates) routeModel = new Route(state.routeCoordinates);
  return routeModel;
}

/** Muss aufgerufen werden, wenn sich Stopps oder Route ändern. */
export function resetStopFractions() {
  cachedStopFractions = null;
}

export function stopRouteFractions() {
  cachedStopFractions ||= currentRoute().stopFractions(stops);
  return cachedStopFractions;
}

export const pointOnRoute = (progress: number) => currentRoute().pointAt(progress);
export const routeCoordinatesBetween = (from: number, to: number) => currentRoute().between(from, to);
export const routeLegIndexForProgress = (progress: number, fractions: number[] = stopRouteFractions()) => legIndexAt(progress, fractions);

export function timelineFor(defaultDuration: number) {
  if (stops.length < 2 || state.routeCoordinates.length < 2) return null;
  const sections = stops.slice(1).map((to, i) => cameraPlan.get(cameraKey(stops[i], to)));
  return buildTimeline(stopRouteFractions(), sections, defaultDuration);
}

// --- Marker ---

/** Position eines Stopps; im Gleis-Modus auf der gefundenen Strecke. */
export function positionOf(stop: Stop, index: number, rail: boolean): LatLng {
  if (rail && state.routeCoordinates.length > 1) return pointOnRoute(stopRouteFractions()[index] || 0);
  return [stop.lat, stop.lng];
}

/** Positionen aller Stopp-Marker; bei `follow` wandern sie mit dem Fortschritt. */
export function markerPositionsAt(progress: number, follow: boolean, rail: boolean): LatLng[] {
  if (!follow || stops.length < 2 || state.routeCoordinates.length < 2) {
    return stops.map((stop, index) => positionOf(stop, index, rail));
  }
  const fractions = stopRouteFractions();
  const activeLeg = routeLegIndexForProgress(progress, fractions);
  return stops.map((_, index) => {
    if (index === stops.length - 1) return pointOnRoute(fractions[index]);
    if (index < activeLeg) return pointOnRoute(fractions[index + 1]);
    if (index === activeLeg) return pointOnRoute(progress);
    return pointOnRoute(fractions[index]);
  });
}

// --- Kamera ---

export function cameraForProgress(progress: number): Camera {
  const fractions = stopRouteFractions();
  const legIndex = routeLegIndexForProgress(progress, fractions);
  const start = fractions[legIndex] || 0;
  const end = fractions[legIndex + 1] || 1;
  const setting = stops.length > legIndex + 1
    ? cameraPlan.get(cameraKey(stops[legIndex], stops[legIndex + 1]))
    : null;
  const nextSetting = legIndex + 1 < stops.length - 1
    ? cameraPlan.get(cameraKey(stops[legIndex + 1], stops[legIndex + 2]))
    : null;
  const legProgress = end > start ? (progress - start) / (end - start) : 1;
  let zoom = Number(setting && setting.zoom) || 4;
  if (nextSetting && legProgress > 0.75) {
    const blend = easedProgress((legProgress - 0.75) / 0.25, setting?.easing || "ease");
    zoom += ((Number(nextSetting.zoom) || 4) - zoom) * blend;
  }
  const isFrozen = setting && setting.freezeMode === "camera";
  const isFixed = setting && setting.mode === "fixed";
  const center: LatLng = isFixed
    ? setting.lat === null ? midpoint(stops[legIndex], stops[legIndex + 1]) : [setting.lat, setting.lng as number]
    : isFrozen ? pointOnRoute(start) : currentRoute().smoothedPointAt(progress, zoom);
  return { mode: isFixed || isFrozen ? "fixed" : "follow", center, zoom, legIndex, legProgress };
}

function midpoint(first: Stop, second: Stop) {
  const midpointPath = greatCirclePath([[first.lat, first.lng], [second.lat, second.lng]]);
  return midpointPath[Math.floor(midpointPath.length / 2)];
}

