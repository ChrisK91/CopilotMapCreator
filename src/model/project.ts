import { validPoint } from "../model/geo";
import type { LatLng, Stop } from "./types";

export const MAX_STOPS = 50;
export const MAX_GPX_POINTS = 10000;

export function normalizeProjectData(data: any, icons: string[]) {
  const invalid = (): never => { throw new Error("This is not a valid Waypoint Slop project file."); };
  if (!data || typeof data !== "object" || data.format !== "waypoint-slop-project" || data.version !== 1) invalid();
  if (!Array.isArray(data.stops) || data.stops.length > MAX_STOPS) invalid();
  const ids = new Set();
  const importedStops: Stop[] = data.stops.map((stop: any) => {
    if (!stop || typeof stop !== "object" ||
      typeof stop.id !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(stop.id) || ids.has(stop.id) ||
      typeof stop.name !== "string" || !stop.name.trim() || stop.name.length > 200 ||
      typeof stop.icon !== "string" || stop.icon.length > 8 ||
      typeof (stop.label || "") !== "string" || (stop.label || "").length > 40 ||
      !validPoint(stop.lat, stop.lng) ||
      (stop.color !== undefined && !/^#[0-9a-f]{6}$/i.test(stop.color))) invalid();
    ids.add(stop.id);
    return {
      id: stop.id,
      name: stop.name.trim(),
      lat: stop.lat,
      lng: stop.lng,
      icon: stop.icon || "📍",
      color: stop.color || "#a9ecce",
      label: stop.label || ""
    };
  });
  const newStop = data.newStop;
  if (!newStop || typeof newStop.icon !== "string" ||
    !icons.includes(newStop.icon) ||
    typeof newStop.label !== "string" || newStop.label.length > 40) invalid();
  const routeModes = ["straight", "manual", "road", "cycle", "rail"];
  if (!routeModes.includes(data.routeMode)) invalid();
  let track: LatLng[] | null = null;
  if (data.importedTrack !== null) {
    if (!Array.isArray(data.importedTrack) || data.importedTrack.length < 2 || data.importedTrack.length > MAX_GPX_POINTS ||
      importedStops.length !== 2 ||
      data.importedTrack.some((point: any) => !Array.isArray(point) || point.length !== 2 || !validPoint(point[0], point[1]))) invalid();
    track = data.importedTrack.map((point: LatLng) => point.slice() as LatLng);
  }

  if (!Array.isArray(data.segments) || data.segments.length > Math.max(0, importedStops.length - 1)) invalid();
  const adjacentPairs = new Set(importedStops.slice(0, -1).map((stop, index) => `${stop.id}|${importedStops[index + 1].id}`));
  const seenPairs = new Set();
  const segments = data.segments.map((segment: any) => {
    const settings = segment && segment.settings;
    const pair = segment && `${segment.from}|${segment.to}`;
    if (!segment || !adjacentPairs.has(pair) || seenPairs.has(pair) || !settings ||
      !["follow", "fixed"].includes(settings.mode) ||
      typeof settings.place !== "string" || settings.place.length > 100 ||
      !Number.isInteger(settings.duration) || settings.duration < 1 || settings.duration > 60 ||
      typeof settings.defaultDuration !== "boolean" ||
      !Number.isInteger(settings.zoom) || settings.zoom < 2 || settings.zoom > 12 ||
      !["ease", "linear", "ease-in", "ease-out"].includes(settings.easing) ||
      !["none", "hold", "camera"].includes(settings.freezeMode) ||
      !Number.isInteger(settings.freezeDuration) || settings.freezeDuration < 0 || settings.freezeDuration > 30 ||
      !/^#[0-9a-f]{6}$/i.test(settings.color) ||
      !["solid", "dashed", "dotted"].includes(settings.lineStyle) ||
      !Number.isInteger(settings.weight) || settings.weight < 1 || settings.weight > 12 ||
      !((settings.lat === null && settings.lng === null) || validPoint(settings.lat, settings.lng))) invalid();
    seenPairs.add(pair);
    return { from: segment.from, to: segment.to, settings: { ...settings } };
  });
  const video = data.video;
  if (!video || typeof video !== "object" ||
    !["1280x720", "1920x1080", "3840x2160"].includes(video.resolution) ||
    !Number.isInteger(video.duration) || video.duration < 1 || video.duration > 60 ||
    !["2d", "3d"].includes(video.mapView) ||
    (video.fullScreenExport !== undefined && typeof video.fullScreenExport !== "boolean") ||
    (video.showExportHeadline !== undefined && typeof video.showExportHeadline !== "boolean") ||
    (video.exportHeadline !== undefined && (typeof video.exportHeadline !== "string" || video.exportHeadline.length > 120)) ||
    (video.showExportSubtitle !== undefined && typeof video.showExportSubtitle !== "boolean") ||
    (video.exportSubtitle !== undefined && (typeof video.exportSubtitle !== "string" || video.exportSubtitle.length > 200)) ||
    (video.showExportStopLabels !== undefined && typeof video.showExportStopLabels !== "boolean") ||
    typeof video.followStopMarkers !== "boolean" || typeof video.showFollowMarker !== "boolean" ||
    typeof video.followMarkerIcon !== "string" || video.followMarkerIcon.length > 8 ||
    !/^#[0-9a-f]{6}$/i.test(video.followMarkerColor) ||
    !Number.isInteger(video.followMarkerSize) || video.followMarkerSize < 24 || video.followMarkerSize > 64 ||
    typeof video.terrain !== "boolean") invalid();

  return {
    stops: importedStops,
    newStop: { icon: newStop.icon, label: newStop.label },
    routeMode: data.routeMode,
    importedTrack: track,
    segments,
    video: {
      ...video,
      fullScreenExport: video.fullScreenExport === true,
      showExportHeadline: video.showExportHeadline === true,
      exportHeadline: video.exportHeadline || "",
      showExportSubtitle: video.showExportSubtitle === true,
      exportSubtitle: video.exportSubtitle || "",
      showExportStopLabels: video.showExportStopLabels === true
    }
  };
}

