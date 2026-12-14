/** Projektdatei (JSON) und GPX-Import. */
import { sampleCoordinates, validPoint } from "../model/geo";
import { MAX_GPX_POINTS, normalizeProjectData } from "../model/project";
import { stops, cameraPlan, state, cameraKey } from "../model/state";
import { type LatLng, type SectionSettings } from "../model/types";
import { elements } from "../view/dom";
import { setRouteMessage } from "./context";
import { renderStops, setRouteModeHint, refreshRoute } from "./editor";

const MAX_GPX_BYTES = 5 * 1024 * 1024;

const MAX_SETTINGS_BYTES = 5 * 1024 * 1024;

function projectData() {
  return {
    format: "waypoint-slop-project",
    version: 1,
    stops: stops.map((stop) => ({ ...stop })),
    newStop: { icon: elements.mode.value, label: elements.label.value },
    routeMode: elements.routeMode.value,
    importedTrack: state.importedTrack ? state.importedTrack.map((point) => point.slice()) : null,
    segments: stops.slice(0, -1).flatMap((from, index) => {
      const to = stops[index + 1];
      const settings = cameraPlan.get(cameraKey(from, to));
      return settings ? [{ from: from.id, to: to.id, settings: { ...settings } }] : [];
    }),
    video: {
      resolution: elements.resolution.value,
      duration: Number(elements.duration.value),
      mapView: elements.mapView.value,
      fullScreenExport: elements.fullScreenExport.checked,
      showExportHeadline: elements.showExportHeadline.checked,
      exportHeadline: elements.exportHeadline.value,
      showExportSubtitle: elements.showExportSubtitle.checked,
      exportSubtitle: elements.exportSubtitle.value,
      showExportStopLabels: elements.showExportStopLabels.checked,
      followStopMarkers: elements.followStopMarkers.checked,
      showFollowMarker: elements.showFollowMarker.checked,
      followMarkerIcon: elements.followMarkerIcon.value,
      followMarkerColor: elements.followMarkerColor.value,
      followMarkerSize: Number(elements.followMarkerSize.value),
      terrain: elements.terrainToggle.checked
    }
  };
}

export function downloadProject() {
  const contents = JSON.stringify(projectData(), null, 2);
  const blob = new Blob([contents], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `waypoint-project-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  elements.settingsStatus.textContent = "Project settings downloaded as JSON.";
}

export async function shareProject() {
  try {
    const contents = JSON.stringify(projectData(), null, 2);
    const file = new File([contents], `waypoint-project-${new Date().toISOString().slice(0, 10)}.json`, { type: "application/json" });
    if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ title: "Waypoint Slop project", files: [file] });
      elements.settingsStatus.textContent = "Project settings shared.";
      return;
    }
    if (!navigator.clipboard || !navigator.clipboard.writeText) {
      elements.settingsStatus.textContent = "Sharing is unavailable here. Use Export settings to download the project JSON.";
      return;
    }
    await navigator.clipboard.writeText(contents);
    elements.settingsStatus.textContent = "Project settings copied as JSON.";
  } catch (error) {
    elements.settingsStatus.textContent = (error as Error).name === "AbortError"
      ? "Sharing cancelled."
      : `Could not share project settings: ${(error as Error).message || "sharing failed"}`;
  }
}

export async function importProject(file?: File) {
  if (!file) return;
  if (file.size > MAX_SETTINGS_BYTES) {
    elements.settingsStatus.textContent = "Project files must be 5 MB or smaller.";
    elements.settingsInput.value = "";
    return;
  }
  try {
    const project = normalizeProjectData(JSON.parse(await file.text()), Array.from(elements.mode.options, (option) => option.value));
    stops.splice(0, stops.length, ...project.stops);
    elements.mode.value = project.newStop.icon;
    elements.label.value = project.newStop.label;
    state.importedTrack = project.importedTrack;
    cameraPlan.clear();
    project.segments.forEach((segment: { from: string; to: string; settings: SectionSettings }) => cameraPlan.set(cameraKey({ id: segment.from }, { id: segment.to }), segment.settings));
    elements.routeMode.value = project.routeMode;
    elements.resolution.value = project.video.resolution;
    elements.duration.value = String(project.video.duration);
    elements.mapView.value = project.video.mapView;
    elements.fullScreenExport.checked = project.video.fullScreenExport;
    elements.showExportHeadline.checked = project.video.showExportHeadline;
    elements.exportHeadline.value = project.video.exportHeadline;
    elements.showExportSubtitle.checked = project.video.showExportSubtitle;
    elements.exportSubtitle.value = project.video.exportSubtitle;
    elements.showExportStopLabels.checked = project.video.showExportStopLabels;
    elements.followStopMarkers.checked = project.video.followStopMarkers;
    elements.showFollowMarker.checked = project.video.showFollowMarker;
    elements.followMarkerIcon.value = project.video.followMarkerIcon;
    elements.followMarkerColor.value = project.video.followMarkerColor;
    elements.followMarkerSize.value = String(project.video.followMarkerSize);
    elements.followMarkerSizeValue.value = String(project.video.followMarkerSize);
    elements.followMarkerSizeValue.textContent = String(project.video.followMarkerSize);
    elements.terrainToggle.checked = project.video.terrain;
    elements.terrainToggle.dispatchEvent(new Event("change"));
    setRouteModeHint();
    renderStops();
    await refreshRoute();
    elements.settingsStatus.textContent = "Project settings loaded.";
  } catch (error) {
    elements.settingsStatus.textContent = error instanceof SyntaxError
      ? "This file is not valid JSON."
      : (error as Error).message || "Could not load project settings.";
  } finally {
    elements.settingsInput.value = "";
  }
}

export async function importGpx(file?: File) {
  if (!file) return;
  if (file.size > MAX_GPX_BYTES) {
    setRouteMessage("GPX files must be 5 MB or smaller.");
    elements.gpxInput.value = "";
    return;
  }
  try {
    const xml = new DOMParser().parseFromString(await file.text(), "application/xml");
    if (xml.querySelector("parsererror") || xml.documentElement.localName !== "gpx") throw new Error("This file is not valid GPX.");
    const trackPoints = Array.from(xml.querySelectorAll("trkpt, rtept")).slice(0, MAX_GPX_POINTS);
    const sourcePoints = trackPoints.length ? trackPoints : Array.from(xml.querySelectorAll("wpt")).slice(0, MAX_GPX_POINTS);
    const coords = sourcePoints.map((point): LatLng => [Number(point.getAttribute("lat")), Number(point.getAttribute("lon"))]).filter(([lat, lng]) => validPoint(lat, lng));
    if (coords.length < 2) throw new Error("The GPX file needs at least two valid track points.");

    state.importedTrack = sampleCoordinates(coords, 1000);
    stops.splice(0, stops.length,
      { id: `${Date.now()}-start`, name: file.name.replace(/\.gpx$/i, "") + " · Start", lat: coords[0][0], lng: coords[0][1], icon: "📍", label: "" },
      { id: `${Date.now()}-finish`, name: file.name.replace(/\.gpx$/i, "") + " · Finish", lat: coords[coords.length - 1][0], lng: coords[coords.length - 1][1], icon: "🏁", label: "" }
    );
    renderStops();
    await refreshRoute();
    setRouteMessage(`GPX route loaded · ${coords.length.toLocaleString()} source points`);
  } catch (error) {
    setRouteMessage((error as Error).message || "Could not read this GPX file.");
  } finally {
    elements.gpxInput.value = "";
  }
}
