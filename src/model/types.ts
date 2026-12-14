export type LatLng = [lat: number, lng: number];

/** How a leg's path is made. See `MODES` in modes.ts. */
export type LegMode = "road" | "bike" | "walk" | "rail" | "flight" | "boat" | "line" | "gpx";
export type LineStyle = "solid" | "dashed" | "dotted";
export type Easing = "ease" | "linear" | "ease-in" | "ease-out";
export type CameraMode = "follow" | "overview" | "fixed";

export interface Stop {
  id: string;
  name: string;
  lat: number;
  lng: number;
  /** Short text shown next to the marker, e.g. "Team A". */
  label: string;
  /** Hidden stops still shape the route but draw no marker. */
  showMarker: boolean;
}

/** The way from one stop to the next. `legs[i]` connects `stops[i]` and `stops[i + 1]`. */
export interface Leg {
  mode: LegMode;
  /** Emoji shown on the moving marker during this leg. */
  icon: string;
  color: string;
  line: LineStyle;
  width: number;
  /** Seconds the marker travels. */
  duration: number;
  /** Seconds the marker waits at the end of the leg. */
  hold: number;
  easing: Easing;
  camera: CameraMode;
  zoom: number;
  /** Camera target for `camera: "fixed"`; null means the middle of the leg. */
  fixed: { name: string; lat: number; lng: number } | null;
  /** Track for `mode: "gpx"`. */
  track: LatLng[] | null;
}

export interface MapColors {
  land: string;
  water: string;
  park: string;
  road: string;
  rail: string;
  border: string;
  label: string;
  /** Background around the globe. */
  space: string;
}

export interface MapTheme {
  preset: string;
  colors: MapColors;
  show: {
    labels: boolean;
    roads: boolean;
    rail: boolean;
    borders: boolean;
    parks: boolean;
    hillshade: boolean;
  };
}

export type Aspect = "16:9" | "9:16" | "1:1" | "4:5";

export interface VideoSettings {
  aspect: Aspect;
  /** Pixels on the short side: 720, 1080 or 2160. */
  quality: number;
  view: "flat" | "globe";
  headline: string;
  subtitle: string;
  progressBar: boolean;
  legCaption: boolean;
  stopNames: boolean;
  /** Map data credits in the corner. Only for strictly private videos may they be turned off. */
  credits: boolean;
  /** How the part of the route that lies ahead is drawn. */
  routeAhead: "show" | "faint" | "hide";
  traveler: { show: boolean; size: number };
}

export interface Project {
  stops: Stop[];
  legs: Leg[];
  theme: MapTheme;
  video: VideoSettings;
}
