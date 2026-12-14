/** Stopps, Route und Karte bearbeiten. */
import { greatCirclePath, validPoint } from "../model/geo";
import { MAX_STOPS } from "../model/project";
import { defaultSection } from "../model/section";
import { stops, cameraPlan, state, cameraKey, pointOnRoute, routeCoordinatesBetween, stopRouteFractions, resetStopFractions, cameraForProgress } from "../model/state";
import { type LatLng, type SectionSettings } from "../model/types";
import { lookupPlace } from "../services/geocoding";
import { snapStopsToRail } from "../services/rail";
import { findRoute } from "../services/routing";
import { MapView } from "../view/MapView";
import { elements } from "../view/dom";
import { createSectionSettings } from "../view/sectionSettings";
import { createStopItem } from "../view/stopItem";
import { renderTimelineView } from "../view/timeline";
import { ui, setRouteMessage, defaultDuration, animationTimeline, routeProgressAtTime, displayStopPosition } from "./context";
import { cancelExport } from "./exporter";
import { updateRouteMarkers, updateFollowMarker, stopPreview } from "./preview";

const MAX_ROUTED_STOPS = 25;

type NewStop = { name: string; lat: number; lng: number; icon?: string; color?: string; label?: string };

export function setMapAttribution(terrain: boolean) {
  const dataLink = document.createElement("a");
  dataLink.href = "https://www.openstreetmap.org/copyright";
  dataLink.target = "_blank";
  dataLink.rel = "noreferrer";
  dataLink.textContent = "OpenStreetMap contributors";
  elements.mapAttribution.replaceChildren("Map data © ", dataLink);
  if (terrain) {
    const styleLink = document.createElement("a");
    styleLink.href = "https://opentopomap.org";
    styleLink.target = "_blank";
    styleLink.rel = "noreferrer";
    styleLink.textContent = "OpenTopoMap";
    elements.mapAttribution.append(", SRTM | Map style © ", styleLink, " (CC-BY-SA)");
  }
}

export function initMap() {
  if (!window.L) {
    setRouteMessage("The map library did not load. Check your connection and refresh.");
    return;
  }
  ui.map = new MapView("map", () => state.mapEditMode, (lat, lng) => {
    if (!validPoint(lat, lng)) return;
    addStop({ name: `Map point ${stops.length + 1}`, lat, lng, icon: "📍" }, true);
    setRouteMessage("Map point added to the route.");
  });
}

export function setMapEditMode(enabled: boolean) {
  state.mapEditMode = enabled;
  elements.editMapButton.setAttribute("aria-pressed", String(enabled));
  elements.editMapButton.innerHTML = enabled
    ? '<span aria-hidden="true">✓</span> Done editing'
    : '<span aria-hidden="true">✎</span> Edit route';
  if (ui.map) {
    ui.map.setEditing(enabled);
  }
  setRouteMessage(enabled
    ? "Edit mode: drag stops or click the map to add route points."
    : "Route editing finished.");
}

export function renderStops() {
  resetStopFractions();
  const actions = {
    move: moveStop,
    remove: removeStop,
    edit(index: number) {
      const stop = stops[index];
      ui.map?.updateStop(index, stop);
      renderStops();
    }
  };
  elements.stopList.replaceChildren(...stops.map((stop, index) => createStopItem(stop, index, stops, actions)));

  elements.stopCount.textContent = `${stops.length} ${stops.length === 1 ? "stop" : "stops"}`;
  elements.previewButton.disabled = state.routeCoordinates.length < 2;
  elements.exportButton.disabled = state.routeCoordinates.length < 2;
  elements.fitButton.disabled = state.routeCoordinates.length === 0;
  const hasStops = stops.length > 0;
  elements.emptyMap.classList.toggle("hidden", hasStops);
  elements.emptyMap.setAttribute("aria-hidden", String(hasStops));
  elements.mapTitle.textContent = stops.length > 1
    ? `${stops[0].name}  →  ${stops[stops.length - 1].name}`.toUpperCase()
    : stops.length === 1 ? stops[0].name.toUpperCase() : "ROUTE PREVIEW";
  renderCameraSegments();
  renderTimeline();
}

export function renderCameraSegments() {
  const actions = { defaultDuration, changed: renderTimeline, previewZoom: previewCameraSection, restyle: drawRouteLines };
  stops.slice(1).forEach((to, i) => {
    const from = stops[i];
    const container = elements.stopList.children[i].querySelector(".stop-camera")!;
    const key = cameraKey(from, to);
    if (!cameraPlan.has(key)) cameraPlan.set(key, defaultSection(defaultDuration()));
    container.replaceChildren(createSectionSettings(from, to, cameraPlan.get(key)!, i, actions));
  });
}

export function renderTimeline() {
  const actions = { seek: seekTimeline, adjust: adjustSectionDuration };
  ui.playhead = renderTimelineView(elements.timelineControl, animationTimeline(), stops, actions);
}

function adjustSectionDuration(index: number, amount: number) {
  const settings = cameraPlan.get(cameraKey(stops[index], stops[index + 1]));
  if (!settings) return;
  settings.duration = Math.max(1, Math.min(60, settings.duration + amount));
  settings.defaultDuration = false;
  renderTimeline();
}

function previewCameraSection(index: number, zoom: number) {
  if (!ui.map || !state.routeCoordinates.length) return;
  const fractions = stopRouteFractions();
  const center = pointOnRoute((fractions[index] + fractions[index + 1]) / 2);
  ui.map.setView(center, zoom, { animate: false });
  setRouteMessage(`Previewing ${stops[index].name} to ${stops[index + 1].name} at zoom ${zoom}.`);
}

function seekTimeline(fraction: number) {
  const timeline = animationTimeline();
  if (!timeline || !ui.map) return;
  const elapsed = timeline.duration * fraction;
  const progress = routeProgressAtTime(elapsed, timeline);
  const camera = cameraForProgress(progress);
  ui.map.setView(camera.center, camera.zoom, { animate: false });
  updateRouteMarkers(progress);
  updateFollowMarker(progress);
}

function addStop(place: NewStop, preserveMapView = false) {
  if (stops.length >= MAX_STOPS) {
    setRouteMessage(`You can add up to ${MAX_STOPS} stops.`);
    return;
  }
  state.importedTrack = null;
  stops.push({
    id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    name: place.name,
    lat: place.lat,
    lng: place.lng,
    icon: place.icon || elements.mode.value,
    color: place.color || "#a9ecce",
    label: place.label || ""
  });
  elements.label.value = "";
  renderStops();
  refreshRoute(preserveMapView);
}

function removeStop(id: string) {
  const index = stops.findIndex((stop) => stop.id === id);
  if (index === -1) return;
  stops.splice(index, 1);
  state.importedTrack = null;
  renderStops();
  refreshRoute();
}

function moveStop(fromIndex: number, toIndex: number) {
  if (fromIndex < 0 || fromIndex >= stops.length || toIndex < 0 || toIndex >= stops.length || fromIndex === toIndex) return;
  const [stop] = stops.splice(fromIndex, 1);
  stops.splice(toIndex, 0, stop);
  if (state.importedTrack && stops.length === 2) state.importedTrack.reverse();
  renderStops();
  refreshRoute();
  setRouteMessage(`${stop.name} moved to position ${toIndex + 1}.`);
}

export function setRouteModeHint() {
  const hints: Record<string, string> = {
    straight: "Connects stops directly along great-circle arcs; no route service is used.",
    manual: "Enable Edit route, then click the map to add route points or drag stops.",
    road: "Road routing uses the public OSRM demo service.",
    cycle: "Cycling tries two community routers; unavailable requests fall back to direct lines.",
    rail: "Snaps stops within 500 m of mapped tracks; no rail-network path is calculated."
  };
  elements.routeModeHint.textContent = hints[elements.routeMode.value];
}

export async function searchPlace(query: string) {
  setRouteMessage("Looking up that place…");
  try {
    const result = { ...(await lookupPlace(query)), label: elements.label.value.trim() };
    addStop(result);
    elements.searchInput.value = "";
    setRouteMessage("Place added. Search for another stop or import a GPX route.");
  } catch (error) {
    setRouteMessage((error as Error).message || "Could not search for that place. Please try again.");
  }
}

function drawRouteLines() {
  if (!ui.map) return;
  const fractions = state.routeCoordinates.length < 2 ? [] : stopRouteFractions();
  ui.map.drawLines(fractions.slice(1).map((end, i) => {
    const settings: Partial<SectionSettings> = (stops[i + 1] && cameraPlan.get(cameraKey(stops[i], stops[i + 1]))) || {};
    return {
      points: routeCoordinatesBetween(fractions[i], end),
      color: settings.color || "#e89562",
      weight: Math.max(1, Math.min(12, Number(settings.weight) || 4)),
      style: settings.lineStyle ?? "solid"
    };
  }));
}

function drawRoute(fit = true) {
  if (!ui.map) return;
  drawRouteLines();
  ui.map.setStops(stops, stops.map(displayStopPosition), state.mapEditMode, (index, lat, lng) => {
    const stop = stops[index];
    if (!validPoint(lat, lng)) {
      ui.map?.setStopPositions(stops.map(displayStopPosition));
      return;
    }
    stop.lat = lat;
    stop.lng = lng;
    if (state.importedTrack && index === 0) state.importedTrack[0] = [lat, lng];
    if (state.importedTrack && index === stops.length - 1) state.importedTrack[state.importedTrack.length - 1] = [lat, lng];
    renderStops();
    refreshRoute(true);
    setRouteMessage(`${stop.name} moved. Route updated.`);
  });
  renderStops();
  if (fit && state.routeCoordinates.length && stops.length) fitRoute(false);
}

export async function refreshRoute(preserveMapView = false) {
  const requestId = ++state.routeRequest;
  resetStopFractions();
  stopPreview();
  elements.exportStatus.textContent = "";
  cancelExport();
  if (state.importedTrack) {
    state.routeCoordinates = greatCirclePath(state.importedTrack);
    drawRoute(!preserveMapView);
    setRouteMessage(`GPX route loaded · ${state.routeCoordinates.length} track points`);
    return;
  }
  const waypoints: LatLng[] = stops.map((stop) => [stop.lat, stop.lng]);
  if (waypoints.length < 2) {
    state.routeCoordinates = waypoints;
    drawRoute(!preserveMapView);
    setRouteMessage(waypoints.length ? "Add another stop to create a route." : "Search for a place to add your first stop.");
    return;
  }

  const routeMode = elements.routeMode.value;
  if (routeMode === "straight" || routeMode === "manual") {
    state.routeCoordinates = greatCirclePath(waypoints);
    drawRoute(!preserveMapView);
    setRouteMessage(routeMode === "manual"
      ? "Manual route ready. Enable Edit route to add map points."
      : "Straight-line route ready.");
    return;
  }

  setRouteMessage(routeMode === "rail" ? "Finding nearby train tracks…" : routeMode === "cycle" ? "Finding a cycling route…" : "Finding a road route…");
  try {
    if (waypoints.length > MAX_ROUTED_STOPS) throw new Error(`Public routing supports up to ${MAX_ROUTED_STOPS} stops at a time.`);
    if (routeMode === "rail") {
      const snappedPoints = await snapStopsToRail(waypoints);
      if (requestId !== state.routeRequest) return;
      state.routeCoordinates = greatCirclePath(snappedPoints);
      drawRoute(!preserveMapView);
      setRouteMessage("Stops snapped to nearby tracks; sections connect directly and do not follow a rail network.");
      return;
    }
    const { coordinates, fallback: cycleFallback } = await findRoute(stops, routeMode);
    if (requestId !== state.routeRequest) return;
    state.routeCoordinates = coordinates;
    drawRoute(!preserveMapView);
    setRouteMessage(routeMode === "cycle"
      ? cycleFallback ? "Cycling route ready (BRouter community fallback)." : "Cycling route ready."
      : "Road route ready.");
  } catch (error) {
    if (requestId !== state.routeRequest) return;
    state.routeCoordinates = greatCirclePath(waypoints);
    drawRoute(!preserveMapView);
    const fallback = routeMode === "cycle" ? "Cycling route unavailable" : routeMode === "rail" ? "Train-track snapping unavailable" : "Road routing unavailable";
    setRouteMessage(`${fallback} (${(error as Error).message || "request failed"}); showing direct lines between stops.`);
  }
}

export function fitRoute(animate = true) {
  if (ui.map && state.routeCoordinates.length) ui.map.fit(state.routeCoordinates, animate);
}
