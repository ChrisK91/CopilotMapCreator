import type { Activity, Leg, LegMode, LineStyle } from "./types";

interface ModeInfo {
  label: string;
  icon: string;
  color: string;
  line: LineStyle;
  /** Short note shown under the mode picker. */
  hint: string;
}

/** Travel modes. Changing a leg's mode also changes icon, color and line style if they were still the defaults. */
export const MODES: Record<LegMode, ModeInfo> = {
  road: { label: "Road", icon: "🚗", color: "#e4572e", line: "solid", hint: "Follows roads (public OSRM demo server)." },
  bike: { label: "Bike", icon: "🚲", color: "#2a9d4b", line: "solid", hint: "Follows cycle routes (community server)." },
  walk: { label: "Walk", icon: "🚶", color: "#8b5cf6", line: "dotted", hint: "Follows footpaths (community server)." },
  rail: { label: "Rail", icon: "🚆", color: "#2563eb", line: "solid", hint: "Follows train tracks (BRouter rail profile, community server)." },
  flight: { label: "Flight", icon: "✈️", color: "#f59e0b", line: "dashed", hint: "Great-circle arc between the stops." },
  boat: { label: "Boat", icon: "⛴️", color: "#0891b2", line: "dashed", hint: "Straight line over water." },
  line: { label: "Free", icon: "✦", color: "#db2777", line: "solid", hint: "Straight line. Add hidden stops on the map to shape it." },
  gpx: { label: "GPX", icon: "📍", color: "#be185d", line: "solid", hint: "Uses a GPX track you load for this leg." },
};

export const MODE_ORDER = Object.keys(MODES) as LegMode[];

export const ACTIVITIES: readonly Activity[] = ["bike", "walk", "road", "rail", "boat"];

/** The icon, color and line a leg has by default: its mode's, with its activity's icon and color on a GPX leg. */
export function legDefaults(leg: Pick<Leg, "mode" | "activity">): ModeInfo {
  const mode = MODES[leg.mode];
  if (!leg.activity) return mode;
  const { icon, color } = MODES[leg.activity];
  return { ...mode, icon, color };
}

/** Says how a GPX leg was travelled; icon and color follow while they are still the defaults. */
export function setActivity(leg: Leg, activity: Activity | null): void {
  const before = legDefaults(leg);
  if (activity) leg.activity = activity;
  else delete leg.activity;
  const after = legDefaults(leg);
  if (leg.icon === before.icon) leg.icon = after.icon;
  if (leg.color === before.color) leg.color = after.color;
}

export function defaultLeg(mode: LegMode = "road", duration = 6): Leg {
  const info = MODES[mode];
  return {
    mode,
    icon: info.icon,
    color: info.color,
    line: info.line,
    width: 5,
    duration,
    autoDuration: true,
    overlap: "auto",
    markerShape: "auto",
    hold: 0,
    easing: "ease",
    camera: "auto",
    zoom: null,
    blend: null,
    moveOn: null,
    moveOnCurve: null,
    curve: null,
    flowing: null,
    fixed: null,
    track: null,
    depart: null,
    arrive: null,
    angle: null,
    keys: [],
    waits: [],
    points: [],
    cameraStops: [],
    look: null,
    lookChange: null,
    shot: null,
    event: "",
  };
}

/** Switches the mode and carries over every setting the user changed. */
export function changeMode(leg: Leg, mode: LegMode): void {
  const before = legDefaults(leg);
  const after = MODES[mode];
  if (mode !== "gpx") delete leg.activity;
  if (leg.icon === before.icon) leg.icon = after.icon;
  if (leg.color === before.color) leg.color = after.color;
  if (leg.line === before.line) leg.line = after.line;
  leg.mode = mode;
}

/**
 * What goes with a leg besides its mode and lengths, in words. `own`: what is this leg's alone; `shared`: what the legs
 * joined at bend points have in common, gone only when all of them are.
 */
export function legExtras(leg: Leg, own: boolean, shared: boolean): string[] {
  const count = (n: number, one: string) => (n ? `${n} ${one}${n === 1 ? "" : "s"}` : "");
  const look = legDefaults(leg);
  return [
    ...(shared ? [
      count(leg.keys.length, "camera move"), count(leg.cameraStops.length, "camera detour"), count(leg.waits.length, "wait"),
      leg.camera !== "auto" || leg.zoom !== null || leg.angle || leg.curve || leg.flowing !== null ? "its own camera" : "",
      leg.icon !== look.icon || leg.line !== look.line || leg.markerShape !== "auto" || leg.look ? "its own look" : "",
    ] : []),
    ...(own ? [leg.shot ? "a camera step" : "", leg.moveOn !== null || leg.moveOnCurve ? "its own moving on" : "", leg.event ? "an event" : "", leg.points.length ? "points" : "", leg.track ? "a GPX track" : ""] : []),
  ].filter(Boolean);
}
