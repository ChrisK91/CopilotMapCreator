import { validPoint } from "./geo";
import { MODES, defaultLeg } from "./modes";
import { PRESETS, defaultTheme } from "./themes";
import type { Aspect, Leg, LatLng, LegMode, MapColors, Project, Stop, VideoSettings } from "./types";

export const FORMAT = "waypoint-slop-project";
export const MAX_STOPS = 50;
export const MAX_TRACK_POINTS = 10000;

const ASPECTS: Aspect[] = ["16:9", "9:16", "1:1", "4:5"];
const QUALITIES = [720, 1080, 2160];

let nextId = 0;
export const newId = () => `s${Date.now().toString(36)}${(nextId++).toString(36)}`;

export function createStop(name: string, lat: number, lng: number, showMarker = true): Stop {
  return { id: newId(), name, lat, lng, label: "", showMarker };
}

export function defaultVideo(): VideoSettings {
  return {
    aspect: "16:9",
    quality: 1080,
    view: "flat",
    headline: "",
    subtitle: "",
    progressBar: true,
    legCaption: true,
    stopNames: true,
    credits: true,
    routeAhead: "faint",
    traveler: { show: true, size: 1 },
  };
}

export function emptyProject(): Project {
  return { stops: [], legs: [], theme: defaultTheme(), video: defaultVideo() };
}

export function serializeProject(project: Project) {
  return { format: FORMAT, version: 2, ...structuredClone(project) };
}

// --- Reading files -------------------------------------------------------
// Everything from a file is checked. Unknown or broken values fall back to defaults
// so that an older or hand-edited file still opens.

class InvalidProject extends Error {
  constructor() { super("This is not a valid Waypoint Slop project file."); }
}

const isColor = (value: unknown): value is string => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
const text = (value: unknown, max: number, fallback = "") => typeof value === "string" ? value.slice(0, max) : fallback;
const number = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
const oneOf = <T>(value: unknown, options: readonly T[], fallback: T): T => options.includes(value as T) ? value as T : fallback;
const bool = (value: unknown, fallback: boolean) => typeof value === "boolean" ? value : fallback;

function track(value: unknown): LatLng[] | null {
  if (value == null) return null;
  if (!Array.isArray(value) || value.length < 2 || value.length > MAX_TRACK_POINTS) throw new InvalidProject();
  return value.map((point) => {
    if (!Array.isArray(point) || !validPoint(point[0], point[1])) throw new InvalidProject();
    return [point[0], point[1]] as LatLng;
  });
}

function readStop(raw: any): Stop {
  if (!raw || typeof raw.name !== "string" || !raw.name.trim() || !validPoint(raw.lat, raw.lng)) throw new InvalidProject();
  return {
    id: newId(),
    name: raw.name.trim().slice(0, 200),
    lat: raw.lat,
    lng: raw.lng,
    label: text(raw.label, 40),
    showMarker: bool(raw.showMarker, true),
  };
}

function readLeg(raw: any): Leg {
  const mode = oneOf<LegMode>(raw?.mode, Object.keys(MODES) as LegMode[], "line");
  const leg = defaultLeg(mode);
  if (!raw || typeof raw !== "object") return leg;
  const fixed = raw.fixed && validPoint(raw.fixed.lat, raw.fixed.lng)
    ? { name: text(raw.fixed.name, 100), lat: raw.fixed.lat, lng: raw.fixed.lng }
    : null;
  return {
    mode,
    icon: text(raw.icon, 8, leg.icon) || leg.icon,
    color: isColor(raw.color) ? raw.color : leg.color,
    line: oneOf(raw.line, ["solid", "dashed", "dotted"] as const, leg.line),
    width: number(raw.width, 1, 12, leg.width),
    duration: number(raw.duration, 1, 60, leg.duration),
    hold: number(raw.hold, 0, 30, 0),
    easing: oneOf(raw.easing, ["ease", "linear", "ease-in", "ease-out"] as const, "ease"),
    camera: oneOf(raw.camera, ["follow", "overview", "fixed"] as const, "follow"),
    zoom: number(raw.zoom, 1, 16, leg.zoom),
    fixed,
    track: mode === "gpx" ? track(raw.track) : null,
  };
}

function readColors(raw: any): MapColors {
  const base = { ...PRESETS.atlas.colors };
  if (raw && typeof raw === "object") {
    for (const key of Object.keys(base) as (keyof MapColors)[]) if (isColor(raw[key])) base[key] = raw[key];
  }
  return base;
}

function readVersion2(data: any): Project {
  if (!Array.isArray(data.stops) || data.stops.length > MAX_STOPS) throw new InvalidProject();
  const stops = data.stops.map(readStop);
  const legs = stops.slice(1).map((_: Stop, i: number) => readLeg(data.legs?.[i]));
  const theme = defaultTheme();
  theme.preset = oneOf(data.theme?.preset, [...Object.keys(PRESETS), "custom"], theme.preset);
  theme.colors = readColors(data.theme?.colors);
  for (const key of Object.keys(theme.show) as (keyof typeof theme.show)[]) {
    theme.show[key] = bool(data.theme?.show?.[key], theme.show[key]);
  }
  const v = data.video ?? {};
  const video = defaultVideo();
  return {
    stops,
    legs,
    theme,
    video: {
      aspect: oneOf(v.aspect, ASPECTS, video.aspect),
      quality: oneOf(v.quality, QUALITIES, video.quality),
      view: oneOf(v.view, ["flat", "globe"] as const, video.view),
      headline: text(v.headline, 120),
      subtitle: text(v.subtitle, 200),
      progressBar: bool(v.progressBar, video.progressBar),
      legCaption: bool(v.legCaption, video.legCaption),
      stopNames: bool(v.stopNames, video.stopNames),
      credits: bool(v.credits, video.credits),
      routeAhead: oneOf(v.routeAhead, ["show", "faint", "hide"] as const, video.routeAhead),
      traveler: { show: bool(v.traveler?.show, true), size: number(v.traveler?.size, 0.5, 2, 1) },
    },
  };
}

/** Converts a file from the first version (one route mode for the whole trip). */
function readVersion1(data: any): Project {
  if (!Array.isArray(data.stops) || data.stops.length > MAX_STOPS) throw new InvalidProject();
  const oldMode: Record<string, LegMode> = { road: "road", cycle: "bike", rail: "rail", straight: "flight", manual: "line" };
  const gpxTrack = track(data.importedTrack);
  const mode: LegMode = gpxTrack ? "gpx" : oldMode[data.routeMode] ?? "line";
  const stops: Stop[] = data.stops.map(readStop);
  const segments = Array.isArray(data.segments) ? data.segments : [];
  const legs = stops.slice(1).map((_, i) => {
    const old = segments[i]?.settings ?? {};
    const leg = readLeg({
      mode,
      color: old.color,
      line: old.lineStyle,
      width: old.weight,
      duration: old.duration,
      hold: old.freezeMode === "hold" ? old.freezeDuration : 0,
      easing: old.easing,
      camera: old.mode,
      zoom: old.zoom,
      fixed: old.mode === "fixed" && old.lat != null ? { name: old.place, lat: old.lat, lng: old.lng } : null,
      track: mode === "gpx" ? gpxTrack : null,
    });
    return leg;
  });
  const v = data.video ?? {};
  const project = readVersion2({ stops: [], legs: [], video: {
    quality: { "1280x720": 720, "1920x1080": 1080, "3840x2160": 2160 }[v.resolution as string],
    view: v.mapView === "3d" ? "globe" : "flat",
    headline: v.showExportHeadline ? v.exportHeadline : "",
    subtitle: v.showExportSubtitle ? v.exportSubtitle : "",
    progressBar: !v.fullScreenExport,
    stopNames: v.showExportStopLabels,
    traveler: { show: v.showFollowMarker },
  } });
  project.theme.show.hillshade = v.terrain === true;
  return { ...project, stops, legs };
}

export function readProject(data: any): Project {
  if (!data || typeof data !== "object" || data.format !== FORMAT) throw new InvalidProject();
  if (data.version === 1) return readVersion1(data);
  if (data.version === 2) return readVersion2(data);
  throw new InvalidProject();
}
