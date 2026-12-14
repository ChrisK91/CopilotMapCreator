/** Einstiegspunkt: Ereignisse verbinden und starten. */
import { stops, cameraPlan, state } from "../model/state";
import { elements } from "../view/dom";
import { ui, setRouteMessage, displayStopPosition } from "./context";
import { setMapAttribution, initMap, setMapEditMode, renderStops, renderCameraSegments, renderTimeline, setRouteModeHint, searchPlace, refreshRoute, fitRoute } from "./editor";
import { exportVideo } from "./exporter";
import { updateRouteMarkers, updateFollowMarker, previewRoute } from "./preview";
import { downloadProject, shareProject, importProject, importGpx } from "./projectFile";

elements.searchForm.addEventListener("submit", (event) => {
  event.preventDefault();
  const query = elements.searchInput.value.trim();
  if (query) searchPlace(query);
});

elements.routeMode.addEventListener("change", () => {
  setRouteModeHint();
  refreshRoute();
});

elements.gpxInput.addEventListener("change", () => importGpx(elements.gpxInput.files?.[0]));

elements.exportSettingsButton.addEventListener("click", () => {
  try {
    downloadProject();
  } catch (error) {
    elements.settingsStatus.textContent = `Could not export project settings: ${(error as Error).message || "download failed"}`;
  }
});

elements.importSettingsButton.addEventListener("click", () => elements.settingsInput.click());

elements.settingsInput.addEventListener("change", () => importProject(elements.settingsInput.files?.[0]));

elements.shareSettingsButton.addEventListener("click", shareProject);

elements.previewButton.addEventListener("click", previewRoute);

elements.exportButton.addEventListener("click", exportVideo);

elements.fitButton.addEventListener("click", () => fitRoute());

elements.editMapButton.addEventListener("click", () => setMapEditMode(!state.mapEditMode));

elements.terrainToggle.addEventListener("change", () => {
  if (!ui.map) return;
  ui.map.setTerrain(elements.terrainToggle.checked);
  setMapAttribution(elements.terrainToggle.checked);
});

elements.mapView.addEventListener("change", () => {
  if (ui.map) setRouteMessage(elements.mapView.value === "3d"
    ? "The interactive map stays 2D; your preview and export use the globe view."
    : "2D map selected.");
});

elements.duration.addEventListener("change", () => {
  const duration = Math.max(1, Math.min(60, Number(elements.duration.value) || 15));
  elements.duration.value = String(duration);
  cameraPlan.forEach((settings) => {
    if (settings.defaultDuration) settings.duration = duration;
  });
  renderCameraSegments();
  renderTimeline();
});

elements.followStopMarkers.addEventListener("change", () => {
  if (elements.followStopMarkers.checked) {
    updateRouteMarkers(ui.progress);
  } else {
    ui.map?.setStopPositions(stops.map(displayStopPosition));
  }
});

elements.showFollowMarker.addEventListener("change", () => {
  updateFollowMarker(ui.progress);
});

elements.followMarkerIcon.addEventListener("input", () => updateFollowMarker(ui.progress));

elements.followMarkerColor.addEventListener("input", () => updateFollowMarker(ui.progress));

elements.followMarkerSize.addEventListener("input", () => {
  elements.followMarkerSizeValue.value = elements.followMarkerSize.value;
  elements.followMarkerSizeValue.textContent = elements.followMarkerSize.value;
  updateFollowMarker(ui.progress);
});

setRouteModeHint();

initMap();

renderStops();
