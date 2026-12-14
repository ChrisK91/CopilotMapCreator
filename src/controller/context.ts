import { markerPositionsAt, positionOf, timelineFor } from "../model/state";
import { progressAtTime, type Timeline } from "../model/timeline";
import type { Stop } from "../model/types";
import { elements } from "../view/dom";
import type { MapView } from "../view/MapView";

/** Gemeinsame Verweise der Controller-Dateien. */
export const ui = {
  map: undefined as MapView | undefined,
  /** Regler der Timeline (null, solange es keine Route gibt). */
  playhead: null as HTMLInputElement | null,
  /** Letzter Fortschritt 0..1 von Vorschau oder Export. */
  progress: 0,
};

export function setRouteMessage(message: string) {
  elements.routeStatus.textContent = message;
}

// Die folgenden Funktionen lesen die Einstellungen aus dem Formular und rufen damit das DOM-freie Model auf.

export const defaultDuration = () => Number(elements.duration.value) || 15;
const isRailMode = () => elements.routeMode.value === "rail";

export const animationTimeline = () => timelineFor(defaultDuration());
export const routeProgressAtTime = (seconds: number, timeline: Timeline | null) => progressAtTime(seconds, timeline, defaultDuration());
export const displayStopPosition = (stop: Stop, index: number) => positionOf(stop, index, isRailMode());
export const stopMarkerPositions = (progress: number) => markerPositionsAt(progress, elements.followStopMarkers.checked, isRailMode());

export const followerStyle = () => ({
  icon: elements.followMarkerIcon.value.trim() || "✦",
  color: elements.followMarkerColor.value,
  size: Number(elements.followMarkerSize.value) || 38,
});
