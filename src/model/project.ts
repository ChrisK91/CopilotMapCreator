import { MAX_DAYS } from "./clock";
import { MAX_SWITCHES, tidySwitches } from "./follow";
import { MAX_AWARDS } from "./points";
import { MAX_WAITS, onGrid, WAIT_NOTE } from "./waits";

/** Grounds that key out cleanly: keying green, keying blue, magenta and black. */
export const KEY_COLORS = ["#00b140", "#0047bb", "#ff00ff", "#000000"] as const;
import { defaultView3D, EXAGGERATION_RANGE, MAX_ARC, MAX_PITCH, normalizeBearing, type View3D } from "./view3d";
import { CONTOUR_SPACINGS, type ContourSpacing } from "./contours";
import { isEasing, readCurve } from "./easing";
import { defaultLookChange, defaultNight, MAIN_LOOK, MAX_LOOK_MOMENTS, MAX_LOOKS, MAX_LOOK_OFFSET, MAX_LOOK_SECONDS } from "./looks";
import { samePlace, validPoint } from "./geo";
import { ACTIVITIES, MODES, defaultLeg, legExtras } from "./modes";
import { joinTracksAt, tracksMeet } from "./joinTrack";
import { ownPause } from "./pause";
import { legRuns } from "./runs";
import { MOVE_ON, MOVE_ON_SECONDS } from "./timeline";
import { HILL_LIGHTS, LAYERS, LAYER_IDS, MAX_ZOOM, PRESETS, defaultTheme, themeFromPreset, type LayerId, LABEL_LANGUAGES, FADE_RANGE, TOP_RANGE, type HillLight } from "./themes";
import type { Activity, Aspect, Award, VideoCamera, CameraKey, CameraStop, StopView, CameraShot, Leg, LegAngle, LegWait, LatLng, LegMode, LookChange, LookMoment, MapLook, MapPicture, MapTheme, MarkerFine, MarkerShape, NightLook, Project, StartView, Stop, Team, TimingSettings, VideoSettings } from "./types";

export const FORMAT = "waypoint-slop-project";
export const VERSION = 3;
export const MAX_STOPS = 100;
export const MAX_TEAMS = 12;
export const MAX_PICTURES = 30;
/** Photos per stop: a short slideshow while the marker waits there. */
export const MAX_STOP_PHOTOS = 6;
export const MAX_TRACK_POINTS = 10000;
/** Pictures are shrunk before they are stored, so this only rejects broken or hand-made files. */
/** A picture's data URL has to be shorter (`services/encode.ts` sees to it). */
export const MAX_IMAGE_LENGTH = 400_000;

const ASPECTS: Aspect[] = ["16:9", "9:16", "1:1", "4:5"];
const QUALITIES = [720, 1080, 2160];
/** Colors given to new teams, in order. */
export const TEAM_COLORS = ["#e4572e", "#2563eb", "#2a9d4b", "#8b5cf6", "#f59e0b", "#db2777"];
const COLOR_NAMES = ["Red", "Blue", "Green", "Purple", "Orange", "Pink"];

let nextId = 0;
export const newId = () => `i${Date.now().toString(36)}${(nextId++).toString(36)}`;

export function createStop(name: string, lat: number, lng: number, showMarker = true): Stop {
  return { id: newId(), name, lat, lng, label: "", showMarker, image: null, photos: [] };
}

/** Color for the n-th team: the fixed palette first, then evenly spread hues. */
export function teamColor(index: number): string {
  if (index < TEAM_COLORS.length) return TEAM_COLORS[index];
  const hue = (index * 137.5) % 360;
  // HSL → hex, because color inputs and project files use #rrggbb.
  const f = (n: number) => {
    const k = (n + hue / 30) % 12;
    const value = 0.46 - 0.3 * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(value * 255).toString(16).padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

export function createTeam(index: number): Team {
  const name = index < COLOR_NAMES.length ? `Team ${COLOR_NAMES[index]}` : `Team ${index + 1}`;
  return { id: newId(), name, color: teamColor(index), image: null, mark: "", modeBadge: true, imageCrop: { zoom: 1, x: 0, y: 0 }, markerShape: "auto", stopIds: [], legs: [] };
}

/** Seconds a leg can take and the marker can pause at its end. Parts of a leg with bend points can be shorter than a second. */
export const LEG_SECONDS = { min: 0.2, max: 60 };
export const MAX_PAUSE = 30;
/** How much longer or shorter automatic legs may be: the control goes from 0.25 to 4, a fitted video length can need more. */
export const PACE_FACTOR = { min: 0.05, max: 25 };
/** Trip clock: seconds of video per hour of trip. */
export const CLOCK_SCALE = { min: 1, max: 120 };

/** Most parts a video can be cut into. */
export const MAX_PARTS = 32;

export function defaultVideo(): VideoSettings {
  return {
    aspect: "16:9",
    quality: 1080,
    fps: 30,
    bitrate: "standard",
    layers: "all",
    keyColor: "#00b140",
    timecode: "off",
    view: "flat",
    headline: "",
    subtitle: "",
    progressBar: true,
    legCaption: true,
    stopNames: true,
    smoothDetail: false,
    stopNamePlace: "right",
    credits: true,
    routeAhead: "faint",
    traveler: { show: true, size: 1, smooth: 12, steady: ARROW_STEADY, shape: "round", ring: "edge", shadow: true, pulse: true, perspective: false, shadowOpacity: 0.26, ...MARKER_FINE },
    follow: "all",
    switches: [],
    news: "visit",
    overlap: "side",
    intro: 2,
    outro: null,
    startView: null,
    endShows: "auto",
    endView: null,
    introHold: 0.35,
    outroMove: 0.6,
    endHold: 1,
    stats: true,
    leaderboard: true,
    points: false,
    photoSeconds: 2.5,
    cuts: [],
    sections: {},
    sectionTeam: null,
    partLabel: true,
    partIntro: true,
    partOutro: true,
    view3d: defaultView3D(),
    camera: defaultVideoCamera(),
    lookChange: defaultLookChange(),
    lookMoments: [],
    night: defaultNight(),
    endLook: null,
  };
}

/** The shortest and longest time a camera move may take (video seconds). */
export const MIN_MOVE_SECONDS = 0.5;
export const MAX_MOVE_SECONDS = 10;
export const defaultVideoCamera = (): VideoCamera => ({ mode: "follow", zoom: null, offsetX: 0, offsetY: 0, lookAhead: 0, blend: 0.2, blendCurve: "ease", curve: "ease", flowing: false, maxSpeed: 480, damping: 0 });

export function defaultTiming(): TimingSettings {
  return { mode: "seconds", pace: "distance", paceFactor: 1, scale: 8, skipQuiet: true, showClock: true, showWaiting: true, showMeetups: true };
}

export function emptyProject(): Project {
  return { stops: [], teams: [createTeam(0)], pictures: [], timing: defaultTiming(), theme: defaultTheme(), looks: [], video: defaultVideo() };
}

export function serializeProject(project: Project) {
  return { format: FORMAT, version: VERSION, ...structuredClone(project) };
}

// --- Reading files -------------------------------------------------------
// Everything from a file is checked. Unknown or broken values fall back to defaults
// so that an older or hand-edited file still opens.

class InvalidProject extends Error {
  constructor() { super("This is not a valid Waypoint Slop project file."); }
}

/** Every marker shape, in the pickers' order. */
export const MARKER_SHAPES: readonly MarkerShape[] = ["round", "pin", "tile", "flag", "arrow", "dot", "float"];
/** The marker's fine-tuning as standard: paints it exactly as without it. */
export const MARKER_FINE: Readonly<MarkerFine> = { border: 1, icon: 1, iconX: 0, iconY: 0, badge: "auto", badgeSize: 1 };
/** Seconds around a moment over which an arrow's direction is averaged, as standard. */
export const ARROW_STEADY = 0.5;
/** Whether any marker of the trip has this shape: the video's, a team's or a leg's. */
export const usesShape = ({ video, teams }: Pick<Project, "video" | "teams">, shape: MarkerShape) =>
  video.traveler.shape === shape || teams.some((team) => team.markerShape === shape || team.legs.some((leg) => leg.markerShape === shape));

const isColor = (value: unknown): value is string => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
const text = (value: unknown, max: number, fallback = "") => typeof value === "string" ? value.slice(0, max) : fallback;
const number = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
const oneOf = <T>(value: unknown, options: readonly T[], fallback: T): T => options.includes(value as T) ? value as T : fallback;
const bool = (value: unknown, fallback: boolean) => typeof value === "boolean" ? value : fallback;
/** Only small embedded raster images are accepted, never links to other sites. */
const image = (value: unknown): string | null =>
  typeof value === "string" && value.length < MAX_IMAGE_LENGTH && /^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(value) ? value : null;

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
    ...(typeof raw.generated === "string" ? { generated: raw.generated.slice(0, 200) } : {}),
    label: text(raw.label, 40),
    showMarker: bool(raw.showMarker, true),
    image: image(raw.image),
    // Files from before several photos per stop had one `photo`.
    photos: (Array.isArray(raw.photos) ? raw.photos : [raw.photo]).slice(0, MAX_STOP_PHOTOS).map(image).filter(Boolean) as string[],
  };
}

/** What the app added to a pause or a wait (`leg.autoPause`, `wait.auto`), as a field to spread; none when the file has no such thing. */
const readAuto = <K extends string>(key: K, raw: any): { [k in K]?: { own: number; given: number } } =>
  (typeof raw?.own === "number" && typeof raw.given === "number" ? { [key]: { own: number(raw.own, 0, MAX_PAUSE, 0), given: number(raw.given, 0, MAX_PAUSE, 0) } } : {}) as { [k in K]?: { own: number; given: number } };

function readLeg(raw: any): Leg {
  const mode = oneOf<LegMode>(raw?.mode, Object.keys(MODES) as LegMode[], "line");
  const leg = defaultLeg(mode);
  if (!raw || typeof raw !== "object") return leg;
  const fixed = raw.fixed && validPoint(raw.fixed.lat, raw.fixed.lng)
    ? { name: text(raw.fixed.name, 100), lat: raw.fixed.lat, lng: raw.fixed.lng }
    : null;
  return {
    mode,
    ...(mode === "gpx" && ACTIVITIES.includes(raw.activity) ? { activity: raw.activity as Activity } : {}),
    icon: text(raw.icon, 8, leg.icon) || leg.icon,
    color: isColor(raw.color) ? raw.color : leg.color,
    line: oneOf(raw.line, ["solid", "dashed", "dotted"] as const, leg.line),
    width: number(raw.width, 1, 12, leg.width),
    duration: number(raw.duration, LEG_SECONDS.min, LEG_SECONDS.max, leg.duration),
    // Files from before auto pace keep their durations.
    autoDuration: bool(raw.autoDuration, false),
    overlap: oneOf(raw.overlap, ["auto", "group", "side", "combine"] as const, "auto"),
    markerShape: oneOf(raw.markerShape, ["auto", ...MARKER_SHAPES] as const, "auto"),
    hold: number(raw.hold, 0, MAX_PAUSE, 0),
    ...readAuto("autoPause", raw.autoPause),
    easing: readCurve(raw.easing, "ease"),
    // Files from before the video-wide camera kept the camera and zoom on every leg.
    camera: oneOf(raw.camera, ["auto", "follow", "overview", "fixed"] as const, raw.camera === undefined ? "auto" : "follow"),
    zoom: raw.zoom === null ? null : typeof raw.zoom === "number" ? number(raw.zoom, 1, 18, 6) : null,
    blend: raw.blend == null ? null : number(raw.blend, 0.05, 0.5, 0.2),
    moveOn: Number.isFinite(raw.moveOn) ? number(raw.moveOn, MOVE_ON_SECONDS.min, MOVE_ON_SECONDS.max, MOVE_ON) : null,
    moveOnCurve: raw.moveOnCurve == null ? null : readCurve(raw.moveOnCurve, "ease"),
    curve: raw.curve == null ? null : readCurve(raw.curve, "ease"),
    flowing: typeof raw.flowing === "boolean" ? raw.flowing : null,
    fixed,
    track: mode === "gpx" ? track(raw.track) : null,
    ...(mode === "gpx" && Array.isArray(raw.top) && validPoint(raw.top[0], raw.top[1]) ? { top: [raw.top[0], raw.top[1]] as LatLng } : {}),
    // Minutes after midnight of the first day; later days are possible (trips from photos).
    depart: raw.depart == null ? null : number(raw.depart, 0, MAX_DAYS * 1440 - 1, 0),
    arrive: raw.arrive == null ? null : number(raw.arrive, 0, MAX_DAYS * 1440 - 1, 0),
    angle: readAngle(raw.angle),
    shot: readShot(raw.shot),
    event: text(raw.event, 80).trim(),
    // Files from before "Zoom on arrival" had the zoom at the end on its own (`zoomEnd`): it is a move at 100 %.
    keys: readKeys(withZoomEnd(raw)),
    waits: readWaits(raw.waits),
    points: readAwards(raw.points),
    cameraStops: readCameraStops(raw.cameraStops),
    look: typeof raw.look === "string" ? text(raw.look, 40) || null : null,
    lookChange: raw.lookChange && typeof raw.lookChange === "object" ? readLookChange(raw.lookChange) : null,
  };
}

/** The camera moves of a file, its zoom at the end among them: the camera goes on looking where the last move looks. */
function withZoomEnd(raw: any): unknown {
  if (typeof raw.zoomEnd !== "number") return raw.keys;
  const keys: any[] = Array.isArray(raw.keys) ? raw.keys.filter((key: any) => typeof key?.at === "number") : [];
  if (keys.length >= MAX_CAMERA_KEYS) return raw.keys;
  const last = keys.reduce((a, b) => (a && a.at > b.at ? a : b), null);
  return [...keys, { at: 1, zoom: raw.zoomEnd, look: last?.look ?? null }];
}

/** How a look changes, as far as the file says it well; null when it says nothing. */
function readLookChange(raw: any): Partial<LookChange> | null {
  const change: Partial<LookChange> = {};
  if (typeof raw.seconds === "number") change.seconds = number(raw.seconds, 0, MAX_LOOK_SECONDS, 1.5);
  if (typeof raw.curve === "string") change.curve = readCurve(raw.curve, "ease");
  if (typeof raw.offset === "number") change.offset = number(raw.offset, -MAX_LOOK_OFFSET, MAX_LOOK_OFFSET, 0);
  return Object.keys(change).length ? change : null;
}

/** The looks besides the video's; their ids stay, so what points at them does too. */
function readLooks(raw: unknown): MapLook[] {
  const looks: MapLook[] = [];
  for (const look of Array.isArray(raw) ? raw : []) {
    const id = text(look?.id, 40);
    if (!id || id === MAIN_LOOK || looks.length >= MAX_LOOKS || looks.some((other) => other.id === id) || !look.theme || typeof look.theme !== "object") continue;
    looks.push({ id, name: text(look.name, 30).trim() || "Look", theme: readTheme(look.theme) });
  }
  return looks;
}

/** Looks from a moment on, in order. */
function readLookMoments(raw: unknown): LookMoment[] {
  return (Array.isArray(raw) ? raw : []).slice(0, MAX_LOOK_MOMENTS).filter((item: any) => item && Number.isFinite(item.at)).map((item: any) => {
    const { offset: _, ...change } = readLookChange(item.lookChange ?? {}) ?? {};
    return { at: number(item.at, 0, 100000, 0), look: text(item.look, 40) || null, lookChange: Object.keys(change).length ? change : null };
  }).sort((a, b) => a.at - b.at);
}

function readNight(raw: any): NightLook {
  const base = defaultNight();
  const hour = (value: unknown, standard: number) => Math.round(number(value, 0, 1439, standard));
  return { on: bool(raw?.on, false), look: text(raw?.look, 40) || null, from: hour(raw?.from, base.from), until: hour(raw?.until, base.until) };
}

/** Whatever has a look that isn't there goes back to the video's. */
function tidyLooks(project: Project): Project {
  const known = new Set(project.looks.map((look) => look.id));
  for (const team of project.teams) for (const leg of team.legs) if (leg.look && !known.has(leg.look)) leg.look = null;
  const { video } = project;
  if (video.endLook && video.endLook !== MAIN_LOOK && !known.has(video.endLook)) video.endLook = null;
  for (const moment of video.lookMoments) if (moment.look && !known.has(moment.look)) moment.look = MAIN_LOOK;
  if (!video.night.look || !known.has(video.night.look)) Object.assign(video.night, { on: false, look: null });
  return project;
}

/** How many legs and moments of a file (and its night and ending) lost their map look when it was read as `project`: for the message. */
export function lostLooks(data: any, project: Project): number {
  const known = new Set<unknown>(project.looks.map((look) => look.id));
  const asked = [...(Array.isArray(data?.teams) ? data.teams : []).flatMap((team: any) => (Array.isArray(team?.legs) ? team.legs : []).map((leg: any) => leg?.look)),
    ...(Array.isArray(data?.video?.lookMoments) ? data.video.lookMoments : []).map((moment: any) => moment?.look), data?.video?.night?.on ? data.video.night.look : null, data?.video?.endLook];
  return asked.filter((id) => typeof id === "string" && id && id !== MAIN_LOOK && !known.has(id)).length;
}

/** Most camera stops on one leg (or run of legs joined at bend points). */
export const MAX_CAMERA_STOPS = 4;
/** Camera detours are at least this share apart. */
export const STOP_APART = 0.005;
/** The speeds a circle round a stop can be given (degrees per second, on average over its turn). Faster than 90, the map's tiles came in late in a first preview. */
export const ORBIT_SPEEDS = { min: 5, max: 90, step: 5 };
/** Whether two detours would be too near each other. Exactly `STOP_APART` is not, whatever the rounding makes of it. */
export const stopsClash = (a: number, b: number) => Math.abs(a - b) < STOP_APART - 1e-9;

/** Most camera moves along one leg. */
export const MAX_CAMERA_KEYS = 8;

/** Two moves (sorted) at the same point would be a hard cut: the later one moves on a little, and from the arrival (1) the earlier ones back. */
export function spreadMoves<T extends { at: number }>(keys: T[]): T[] {
  const round = (at: number) => Math.round(at * 1e6) / 1e6;
  keys.forEach((key, i) => { if (i > 0 && key.at - keys[i - 1].at < 0.01 - 1e-9) key.at = Math.min(1, round(keys[i - 1].at + 0.01)); });
  for (let i = keys.length - 2; i >= 0; i -= 1) if (keys[i + 1].at - keys[i].at < 0.01 - 1e-9) keys[i].at = round(keys[i + 1].at - 0.01);
  return keys;
}

/** Camera moves along a leg: valid ones only, at most `MAX_CAMERA_KEYS`, sorted. */
function readKeys(raw: unknown): CameraKey[] {
  if (!Array.isArray(raw)) return [];
  const keys = raw.filter((key) => key && typeof key === "object" && typeof key.at === "number" && Number.isFinite(key.at))
    .slice(0, MAX_CAMERA_KEYS)
    .map((key): CameraKey => ({
      // At 0 it only says where the camera looks from the start on.
      at: number(key.at, key.look ? 0 : 0.01, 1, 0.5),
      zoom: typeof key.zoom === "number" ? number(key.zoom, 1, 18, 6) : null,
      angle: key.angle && typeof key.angle === "object"
        ? { pitch: number(key.angle.pitch, 0, MAX_PITCH, 45), bearing: normalizeBearing(number(key.angle.bearing, -360, 360, 0)) }
        : null,
      look: key.look && validPoint(key.look.lat, key.look.lng) ? { name: text(key.look.name, 100), lat: key.look.lat, lng: key.look.lng } : null,
      ...(typeof key.seconds === "number" && key.seconds > 0 ? { seconds: number(key.seconds, MIN_MOVE_SECONDS, MAX_MOVE_SECONDS, 2), anchor: oneOf(key.anchor, ["end", "centre", "start"] as const, "end") } : {}),
    }))
    .sort((a, b) => a.at - b.at);
  return spreadMoves(keys);
}

/**
 * Camera stops of a leg: valid ones only, at most `MAX_CAMERA_STOPS`, sorted; two at (almost) the
 * same point keep the first. Times are clamped (hold 0–30 s, flights 0.5–5 s). Whether two stops'
 * flights overlap depends on the pace, so that isn't decided here: overlapping stops play one
 * after the other without a jump.
 */
function readCameraStops(raw: unknown): CameraStop[] {
  if (!Array.isArray(raw)) return [];
  const stops = raw.filter((stop) => stop && typeof stop === "object" && typeof stop.at === "number" && Number.isFinite(stop.at) && stop.view && typeof stop.view === "object")
    .map((stop): CameraStop | null => {
      const view = stop.view;
      const look = oneOf(view.look, ["marker", "place", "stop"] as const, "place");
      const center: LatLng | null = Array.isArray(view.center) && validPoint(view.center[0], view.center[1]) ? [view.center[0], view.center[1]] : null;
      if (look === "place" && !center) return null;
      const read: StopView = { look };
      if (center && look !== "marker") read.center = center;
      if (typeof view.zoom === "number") read.zoom = number(view.zoom, 1, 18, 10);
      if (typeof view.pitch === "number") read.pitch = number(view.pitch, 0, MAX_PITCH, 0);
      if (typeof view.bearing === "number") read.bearing = normalizeBearing(number(view.bearing, -360, 360, 0));
      if (typeof view.name === "string" && view.name.trim()) read.name = text(view.name, 60).trim();
      if (typeof view.turnBy === "number") read.turnBy = number(view.turnBy, -360, 360, 0);
      if (look === "stop" && typeof view.speed === "number") read.speed = number(view.speed, ORBIT_SPEEDS.min, ORBIT_SPEEDS.max, ORBIT_SPEEDS.min);
      if (look === "stop" && isEasing(view.curve)) read.curve = view.curve;
      if (typeof view.zoomBy === "number") read.zoomBy = number(view.zoomBy, -6, 8, 2);
      // Each kind needs its own value: a place its centre, a zoom on the marker how far.
      if (look === "marker" && !read.zoomBy) return null;
      if (look === "stop" && read.turnBy === undefined) read.turnBy = 90;
      if (look === "place" && read.zoom === undefined) read.zoom = 10;
      return {
        at: onGrid(number(stop.at, 0.01, 1, 0.5)),
        hold: number(stop.hold, 0, 30, 3),
        flyIn: number(stop.flyIn, 0.5, 5, 1.5),
        flyOut: number(stop.flyOut, 0.5, 5, 1.5),
        view: read,
      };
    })
    .filter((stop): stop is CameraStop => stop !== null)
    .sort((a, b) => a.at - b.at);
  return stops.filter((stop, i) => i === 0 || !stopsClash(stop.at, stops[i - 1].at)).slice(0, MAX_CAMERA_STOPS);
}

/** Waits along a leg: valid ones only, at most `MAX_WAITS`, sorted, at least 5 % apart. */
function readWaits(raw: unknown): LegWait[] {
  if (!Array.isArray(raw)) return [];
  const waits = raw.filter((wait) => wait && typeof wait === "object" && typeof wait.at === "number" && Number.isFinite(wait.at) && typeof wait.seconds === "number" && Number.isFinite(wait.seconds))
    .slice(0, MAX_WAITS)
    .map((wait): LegWait => ({ at: onGrid(number(wait.at, 0.05, 0.95, 0.5)), seconds: number(wait.seconds, 0.5, 30, 2), note: text(wait.note, 1000).trim().slice(0, WAIT_NOTE).trim(), ...readAuto("auto", wait.auto) }))
    .sort((a, b) => a.at - b.at);
  return waits.filter((wait, i) => i === 0 || wait.at - waits[i - 1].at >= 0.049);
}

/** Score changes along a leg: share 0..1, whole points from −999 to 999, a short note. */
function readAwards(raw: unknown): Award[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((award) => award && typeof award === "object" && typeof award.value === "number" && Number.isFinite(award.value) && award.value !== 0)
    .slice(0, MAX_AWARDS)
    .map((award): Award => ({ at: number(award.at, 0, 1, 1), value: Math.round(number(award.value, -999, 999, 1)), note: text(award.note, 60) }))
    .filter((award) => award.value !== 0)
    .sort((a, b) => a.at - b.at);
}

/** A camera shot after a leg, or null. Areas need valid bounds. */
function readShot(raw: any): CameraShot | null {
  if (!raw || typeof raw !== "object") return null;
  if (raw.kind === "trip") return { kind: "trip", name: "", bounds: null };
  const b = raw.bounds;
  if (raw.kind !== "area" || !Array.isArray(b) || b.length !== 4 || !validPoint(b[0], b[1]) || !validPoint(b[2], b[3]) || b[0] > b[2]) return null;
  return { kind: "area", name: text(raw.name, 100), bounds: [b[0], b[1], b[2], b[3]] };
}

/** A leg's own 3D angle, or null (the video's). */
function readAngle(raw: any): LegAngle | null {
  if (!raw || typeof raw !== "object") return null;
  return {
    pitch: number(raw.pitch, 0, MAX_PITCH, 45),
    bearing: raw.bearing === "route" ? "route" : normalizeBearing(number(raw.bearing, -360, 360, 0)),
  };
}

function readTiming(raw: any): TimingSettings {
  const timing = defaultTiming();
  return {
    mode: oneOf(raw?.mode, ["seconds", "clock"] as const, timing.mode),
    pace: oneOf(raw?.pace, ["distance", "even"] as const, timing.pace),
    paceFactor: number(raw?.paceFactor, PACE_FACTOR.min, PACE_FACTOR.max, timing.paceFactor),
    scale: number(raw?.scale, CLOCK_SCALE.min, CLOCK_SCALE.max, timing.scale),
    skipQuiet: bool(raw?.skipQuiet, timing.skipQuiet),
    showClock: bool(raw?.showClock, timing.showClock),
    showWaiting: bool(raw?.showWaiting, timing.showWaiting),
    showMeetups: bool(raw?.showMeetups, timing.showMeetups),
  };
}

/** Reads a map look. Files from before fine-tuning (colors + a few switches) are converted. */
export function readTheme(raw: any): MapTheme {
  if (!raw || typeof raw !== "object") return defaultTheme();
  if (raw.layers && typeof raw.layers === "object") {
    const theme = themeFromPreset(typeof raw.preset === "string" && PRESETS[raw.preset] ? raw.preset : "atlas");
    theme.preset = text(raw.preset, 40, theme.preset) || theme.preset;
    theme.detail = oneOf(raw.detail, ["minimal", "balanced", "detailed"] as const, theme.detail);
    if (isColor(raw.land)) theme.land = raw.land;
    if (isColor(raw.space)) theme.space = raw.space;
    for (const id of LAYER_IDS) {
      const layer = raw.layers[id];
      // The file is older than this layer: the look never showed it, whatever its style does today.
      if (!layer || typeof layer !== "object") {
        theme.layers[id].show = false;
        // Its colors may be a saved style's own: no built-in one is named as its street map.
        if (id === "satellite" && !PRESETS[raw.preset]) theme.layers[id].imagery!.under = "";
        continue;
      }
      const [min, max] = LAYERS[id].zoomRange;
      const { until, colors, spacing, top, light, imagery } = theme.layers[id];
      theme.layers[id] = {
        show: bool(layer.show, theme.layers[id].show),
        color: isColor(layer.color) ? layer.color : theme.layers[id].color,
        minZoom: number(layer.minZoom, min, max, theme.layers[id].minZoom),
        until: layer.until === null ? null : typeof layer.until === "number" ? number(layer.until, min + 1, MAX_ZOOM, until ?? MAX_ZOOM) : until,
        opacity: number(layer.opacity, 0, 1, theme.layers[id].opacity),
        ...(colors ? { colors: Object.fromEntries(Object.entries(colors).map(([key, color]) => [key, isColor(layer.colors?.[key]) ? layer.colors[key] : color])) as typeof colors } : {}),
        ...(spacing ? { spacing: oneOf(layer.spacing, Object.keys(CONTOUR_SPACINGS) as ContourSpacing[], spacing) } : {}),
        ...(top ? { top: number(layer.top, TOP_RANGE[0], TOP_RANGE[1], top) } : {}),
        ...(light ? { light: oneOf(layer.light, Object.keys(HILL_LIGHTS) as HillLight[], light) } : {}),
        ...(imagery ? { imagery: {
          fade: number(layer.imagery?.fade, FADE_RANGE[0], FADE_RANGE[1], imagery.fade),
          curve: readCurve(layer.imagery?.curve, imagery.curve),
          roads: bool(layer.imagery?.roads, imagery.roads),
          borders: bool(layer.imagery?.borders, imagery.borders),
          under: oneOf(layer.imagery?.under, [...Object.keys(PRESETS), ""], imagery.under),
        } } : {}),
      };
    }
    theme.labels = {
      language: oneOf(raw.labels?.language, ["local", "english", "both"] as const, theme.labels.language),
      lang: oneOf(raw.labels?.lang, LABEL_LANGUAGES.map(([code]) => code), "en"),
      size: number(raw.labels?.size, 0.8, 1.5, theme.labels.size),
    };
    theme.effects = { glow: bool(raw.effects?.glow, theme.effects.glow), casing: bool(raw.effects?.casing, theme.effects.casing), routeOnTop: bool(raw.effects?.routeOnTop, theme.effects.routeOnTop) };
    return theme;
  }
  // Older look: a preset name, eight colors, a few switches and two label zooms.
  const old: Record<string, string> = { paper: "mono" };
  const theme = themeFromPreset(old[raw.preset] ?? (PRESETS[raw.preset] ? raw.preset : "atlas"), "balanced");
  for (const id of ["heightColors", "contours", "satellite", "ground", "paths", "ferries", "peaks"] as const) theme.layers[id].show = false;
  const color = (key: string) => (isColor(raw.colors?.[key]) ? raw.colors[key] : null);
  const paint = (key: string, ...ids: LayerId[]) => {
    const value = color(key);
    if (value) ids.forEach((id) => (theme.layers[id].color = value));
  };
  if (color("land")) theme.land = color("land")!;
  if (color("space")) theme.space = color("space")!;
  paint("water", "water", "rivers");
  paint("park", "parks");
  paint("road", "roadsMajor", "roadsMinor");
  paint("rail", "rail");
  paint("border", "borders", "regions", "coastline");
  paint("label", "countryNames", "cityNames", "townNames", "streetNames", "stationNames", "airports", "waterNames");
  const show = raw.show ?? {};
  const set = (ids: LayerId[], on: unknown) => { if (typeof on === "boolean") ids.forEach((id) => (theme.layers[id].show = on)); };
  set(["countryNames", "cityNames", "waterNames"], show.labels);
  set(["roadsMajor"], show.roads);
  set(["rail"], show.rail);
  set(["borders", "regions"], show.borders);
  set(["parks"], show.parks);
  set(["hillshade"], show.hillshade);
  set(["streetNames"], show.streetNames);
  set(["districtNames"], show.districtNames);
  theme.layers.streetNames.minZoom = number(raw.labelZoom?.streets, 10, 18, theme.layers.streetNames.minZoom);
  theme.layers.districtNames.minZoom = number(raw.labelZoom?.districts, 8, 16, theme.layers.districtNames.minZoom);
  return theme;
}

function readVideo(v: any = {}): VideoSettings {
  const video = defaultVideo();
  return {
    aspect: oneOf(v.aspect, ASPECTS, video.aspect),
    quality: oneOf(v.quality, QUALITIES, video.quality),
    fps: oneOf(v.fps, [25, 30, 60] as const, video.fps),
    bitrate: oneOf(v.bitrate, ["small", "standard", "high"] as const, video.bitrate),
    layers: oneOf(v.layers, ["all", "map", "plain", "key", "overlay"] as const, video.layers),
    keyColor: oneOf(v.keyColor, KEY_COLORS, video.keyColor),
    timecode: oneOf(v.timecode, ["off", "zero", "hour"] as const, video.timecode),
    view: oneOf(v.view, ["flat", "globe"] as const, video.view),
    headline: text(v.headline, 120),
    subtitle: text(v.subtitle, 200),
    progressBar: bool(v.progressBar, video.progressBar),
    legCaption: bool(v.legCaption, video.legCaption),
    stopNames: bool(v.stopNames, video.stopNames),
    smoothDetail: bool(v.smoothDetail, video.smoothDetail),
    stopNamePlace: oneOf(v.stopNamePlace, ["right", "left", "above", "below", "auto"] as const, video.stopNamePlace),
    credits: bool(v.credits, video.credits),
    routeAhead: oneOf(v.routeAhead, ["show", "faint", "hide"] as const, video.routeAhead),
    traveler: { show: bool(v.traveler?.show, true), size: number(v.traveler?.size, 0.5, 2, 1), smooth: number(v.traveler?.smooth, 0, 120, 0),
      // Files from before: the arrow follows every bend, as it did.
      steady: number(v.traveler?.steady, 0, 3, 0),
      // Files from before the marker shapes keep today's round marker and its classic ring, without a shadow.
      shape: oneOf(v.traveler?.shape, MARKER_SHAPES, "round"),
      ring: oneOf(v.traveler?.ring, ["classic", "edge", "team", "band", "white"] as const, "classic"),
      shadow: bool(v.traveler?.shadow, false),
      // Files from before the pulse keep a still dot.
      pulse: bool(v.traveler?.pulse, false),
      perspective: bool(v.traveler?.perspective, false),
      shadowOpacity: number(v.traveler?.shadowOpacity, 0.1, 0.6, 0.26),
      border: number(v.traveler?.border, 0.5, 2, 1),
      icon: number(v.traveler?.icon, 0.7, 1.3, 1),
      iconX: number(v.traveler?.iconX, -1, 1, 0),
      iconY: number(v.traveler?.iconY, -1, 1, 0),
      badge: oneOf(v.traveler?.badge, ["auto", "br", "tr", "bl", "tl"] as const, "auto"),
      badgeSize: number(v.traveler?.badgeSize, 0.7, 1.5, 1) },
    follow: text(v.follow, 40, "all") || "all",
    switches: (Array.isArray(v.switches) ? v.switches : []).slice(0, MAX_SWITCHES)
      .filter((item: any) => item && Number.isFinite(item.at) && typeof item.follow === "string")
      .map((item: any) => ({ at: number(item.at, 0, 100000, 0), follow: text(item.follow, 40, "all") || "all" })),
    // Files from before showed every team's news wherever the camera was.
    news: oneOf(v.news, ["visit", "note", "all"] as const, "all"),
    // "merge" was the name of "group" for a short while.
    overlap: oneOf(v.overlap === "merge" ? "group" : v.overlap, ["group", "side", "combine"] as const, video.overlap),
    // Older files had no opening or ending; keep them that way.
    intro: number(v.intro, 0, 10, 0),
    ...readAuto("autoIntro", v.autoIntro),
    outro: v.outro === null ? null : number(v.outro, 0, 10, 0),
    startView: readStartView(v.startView),
    // "The map's view" without a clear view is the automatic ending.
    endShows: v.endShows === "view" && !readStartView(v.endView) ? "auto" : oneOf(v.endShows, ["auto", "turn", "view", "stop"] as const, "auto"),
    endView: readStartView(v.endView),
    introHold: number(v.introHold, 0, 0.8, video.introHold),
    outroMove: number(v.outroMove, 0.2, 1, video.outroMove),
    endHold: number(v.endHold, 0, 5, video.endHold),
    stats: bool(v.stats, video.stats),
    leaderboard: bool(v.leaderboard, video.leaderboard),
    points: bool(v.points, video.points),
    photoSeconds: number(v.photoSeconds, 1, 10, video.photoSeconds),
    cuts: Array.isArray(v.cuts) ? v.cuts.filter((id: unknown) => typeof id === "string" && id.length <= 40).slice(0, MAX_PARTS - 1) : [],
    sections: readSections(v.sections),
    sectionTeam: typeof v.sectionTeam === "string" && v.sectionTeam ? v.sectionTeam.slice(0, 40) : null,
    partLabel: bool(v.partLabel, video.partLabel),
    partIntro: bool(v.partIntro, video.partIntro),
    partOutro: bool(v.partOutro, video.partOutro),
    view3d: readView3D(v.view3d),
    camera: readVideoCamera(v.camera),
    lookChange: { ...video.lookChange, ...readLookChange(v.lookChange ?? {}) },
    lookMoments: readLookMoments(v.lookMoments),
    night: readNight(v.night),
    endLook: text(v.endLook, 40) || null,
  };
}

function readVideoCamera(raw: any = {}): VideoCamera {
  const base = defaultVideoCamera();
  return {
    mode: oneOf(raw?.mode, ["follow", "overview"] as const, base.mode),
    // null is automatic; files from before it have a number, or (very old) none: country scale.
    zoom: raw?.zoom === null ? null : number(raw?.zoom, 1, 18, 6),
    offsetX: number(raw?.offsetX, -0.35, 0.35, 0),
    offsetY: number(raw?.offsetY, -0.35, 0.35, 0),
    lookAhead: number(raw?.lookAhead, 0, 0.35, 0),
    blend: number(raw?.blend, 0.05, 0.5, base.blend),
    blendCurve: readCurve(raw?.blendCurve, base.blendCurve),
    curve: readCurve(raw?.curve, base.curve),
    flowing: bool(raw?.flowing, base.flowing),
    // Files from before the speed limit keep their zoom on fast legs.
    maxSpeed: number(raw?.maxSpeed, 0, 4000, 0),
    damping: number(raw?.damping, 0, 3, 0),
  };
}

/** 3D view from a file; anything missing or odd falls back to the flat map. */
function readView3D(raw: any = {}): View3D {
  const base = defaultView3D();
  return {
    mode: oneOf(raw?.mode, ["2d", "tilt", "free"] as const, base.mode),
    pitch: number(raw?.pitch, 0, MAX_PITCH, base.pitch),
    bearing: normalizeBearing(number(raw?.bearing, -360, 360, base.bearing)),
    terrain: bool(raw?.terrain, base.terrain),
    exaggeration: number(raw?.exaggeration, EXAGGERATION_RANGE[0], EXAGGERATION_RANGE[1], base.exaggeration),
    buildings: bool(raw?.buildings, base.buildings),
    turn: oneOf(raw?.turn, ["fixed", "route"] as const, base.turn),
    smoothing: number(raw?.smoothing, 0, 10, base.smoothing),
    arc: number(raw?.arc, 0, MAX_ARC, base.arc),
  };
}

/** A team's marker text: short, and without the characters marker names use as separators. */
export const cleanMark = (value: unknown) => text(value, 12).replace(/[|~]/g, "").trim();

function readPicture(raw: any): MapPicture | null {
  const data = image(raw?.image);
  if (!data || !validPoint(raw.lat, raw.lng)) return null;
  return {
    id: newId(),
    lat: raw.lat,
    lng: raw.lng,
    image: data,
    label: text(raw.label, 60),
    size: number(raw.size, 0.5, 3, 1),
    appearAt: number(raw.appearAt, 0, 3600, 0),
  };
}

/** Version 3: a pool of stops, teams that refer to them, and pictures. */
function readVersion3(data: any): Project {
  if (!Array.isArray(data.stops) || data.stops.length > MAX_STOPS) throw new InvalidProject();
  if (!Array.isArray(data.teams) || !data.teams.length || data.teams.length > MAX_TEAMS) throw new InvalidProject();
  // Stop ids are renewed; this maps the ids in the file to the new ones.
  const ids = new Map<string, string>();
  const stops: Stop[] = data.stops.map((raw: any) => {
    const stop = readStop(raw);
    if (typeof raw.id === "string") ids.set(raw.id, stop.id);
    return stop;
  });
  const teams = data.teams.map((raw: any, index: number): Team => {
    const team = createTeam(index);
    const stopIds = Array.isArray(raw?.stopIds) ? raw.stopIds.map((id: unknown) => ids.get(id as string)).filter(Boolean) as string[] : [];
    return {
      id: typeof raw?.id === "string" && raw.id ? raw.id.slice(0, 40) : team.id,
      name: text(raw?.name, 40, team.name) || team.name,
      color: isColor(raw?.color) ? raw.color : team.color,
      image: image(raw?.image),
      mark: cleanMark(raw?.mark),
      modeBadge: bool(raw?.modeBadge, true),
      imageCrop: { zoom: number(raw?.imageCrop?.zoom, 1, 3, 1), x: number(raw?.imageCrop?.x, -1, 1, 0), y: number(raw?.imageCrop?.y, -1, 1, 0) },
      markerShape: oneOf(raw?.markerShape, ["auto", ...MARKER_SHAPES] as const, "auto"),
      stopIds,
      legs: stopIds.slice(1).map((_, i) => readLeg(raw.legs?.[i])),
    };
  });
  const pictures = Array.isArray(data.pictures) ? data.pictures.slice(0, MAX_PICTURES).map(readPicture).filter(Boolean) as MapPicture[] : [];
  const project: Project = { stops, teams, pictures, timing: readTiming(data.timing), theme: readTheme(data.theme), looks: readLooks(data.looks), video: readVideo(data.video) };
  // Stops get new ids when a file opens; the cuts for parts follow them (they were lost before).
  project.video.cuts = project.video.cuts.map((id) => ids.get(id)).filter(Boolean) as string[];
  // Section names follow their cuts to the new ids ("start" stays); names of cuts that are gone go with them.
  project.video.sections = Object.fromEntries(Object.entries(project.video.sections)
    .map(([key, value]) => [key === "start" ? key : ids.get(key), value] as const)
    .filter((entry): entry is [string, { name: string }] => Boolean(entry[0]) && (entry[0] === "start" || project.video.cuts.includes(entry[0]!))));
  // The cuts belong to one team: the one the camera followed in files from before (it decided it then).
  if (project.video.sectionTeam && !teams.some((team: Team) => team.id === project.video.sectionTeam)) project.video.sectionTeam = null;
  if (!project.video.sectionTeam && project.video.cuts.length && teams.some((team: Team) => team.id === project.video.follow)) project.video.sectionTeam = project.video.follow;
  if (project.video.follow !== "all" && !teams.some((team: Team) => team.id === project.video.follow)) project.video.follow = "all";
  // A switch to a team that isn't there (any more) keeps everyone in view instead.
  project.video.switches.forEach((item) => { if (item.follow !== "all" && !teams.some((team: Team) => team.id === item.follow)) item.follow = "all"; });
  tidySwitches(project.video);
  return pruneStops(tidyLooks(project));
}

/** Section names from a file: at most one per cut and a start, names kept short. */
function readSections(value: unknown): Record<string, { name: string; title?: boolean }> {
  const sections: Record<string, { name: string; title?: boolean }> = {};
  if (!value || typeof value !== "object") return sections;
  for (const [key, raw] of Object.entries(value as Record<string, any>).slice(0, MAX_PARTS)) {
    if (key.length > 40) continue;
    sections[key] = { name: text(raw?.name, 40, ""), ...(raw?.title === true ? { title: true } : {}) };
  }
  return sections;
}

/** Wraps a single route (versions 1 and 2) into one team. */
function singleRoute(stops: Stop[], legs: Leg[], theme: MapTheme, video: VideoSettings): Project {
  const team = createTeam(0);
  team.stopIds = stops.map((stop) => stop.id);
  team.legs = legs;
  return { stops, teams: [team], pictures: [], timing: defaultTiming(), theme, looks: [], video };
}

function readVersion2(data: any): Project {
  if (!Array.isArray(data.stops) || data.stops.length > MAX_STOPS) throw new InvalidProject();
  const stops: Stop[] = data.stops.map(readStop);
  const legs = stops.slice(1).map((_, i) => readLeg(data.legs?.[i]));
  return singleRoute(stops, legs, readTheme(data.theme), readVideo(data.video));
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
    return readLeg({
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
  });
  const v = data.video ?? {};
  const video = readVideo({
    quality: { "1280x720": 720, "1920x1080": 1080, "3840x2160": 2160 }[v.resolution as string],
    view: v.mapView === "3d" ? "globe" : "flat",
    headline: v.showExportHeadline ? v.exportHeadline : "",
    subtitle: v.showExportSubtitle ? v.exportSubtitle : "",
    progressBar: !v.fullScreenExport,
    stopNames: v.showExportStopLabels,
    traveler: { show: v.showFollowMarker },
  });
  const theme = defaultTheme();
  theme.layers.hillshade.show = v.terrain === true;
  return singleRoute(stops, legs, theme, video);
}

export function readProject(data: any): Project {
  if (!data || typeof data !== "object" || data.format !== FORMAT) throw new InvalidProject();
  if (data.version === 1) return readVersion1(data);
  if (data.version === 2) return readVersion2(data);
  if (data.version === 3) return readVersion3(data);
  throw new InvalidProject();
}

// --- Helpers used while editing --------------------------------------------

/** Every picture in the project (data URLs), each one once. */
export const allPictures = ({ stops, teams, pictures }: Pick<Project, "stops" | "teams" | "pictures">): string[] =>
  [...new Set([...stops.flatMap((stop) => [stop.image, ...stop.photos]), ...teams.map((team) => team.image), ...pictures.map((picture) => picture.image)])].filter((image) => image !== null);

export const stopById = (project: Project, id: string) => project.stops.find((stop) => stop.id === id);

/** The stops of one team, in its order. */
export const teamStops = (project: Project, team: Team): Stop[] =>
  team.stopIds.map((id) => stopById(project, id)).filter(Boolean) as Stop[];

/** Teams other than `team` that also use the stop. */
export const sharedWith = (project: Project, team: Team, stopId: string) =>
  project.teams.filter((other) => other !== team && other.stopIds.includes(stopId));

/** Removes stops that no team uses any more. */
export function pruneStops(project: Project): Project {
  const used = new Set(project.teams.flatMap((team) => team.stopIds));
  project.stops = project.stops.filter((stop) => used.has(stop.id));
  return project;
}

/** Identifies a leg by where it goes, so two teams on the same stretch draw it once. */
export const legKey = (team: Team, index: number) => `${team.stopIds[index]}>${team.stopIds[index + 1]}:${team.legs[index].mode}`;

// --- Teams travelling together ------------------------------------------------
// Teams share stops by id. Where their stop lists match they travel the same stretch
// (drawn once); where they differ, the route splits; a shared stop later joins them again.

/** Legs of other teams that go between the same two stops as `team.legs[index]`. */
function sameStretch(project: Project, team: Team, index: number) {
  const from = team.stopIds[index];
  const to = team.stopIds[index + 1];
  return project.teams.flatMap((other) => other === team ? [] : other.legs
    .map((leg, i) => ({ leg, i, other }))
    .filter(({ i }) => other.stopIds[i] === from && other.stopIds[i + 1] === to));
}

/**
 * Copies how a shared stretch looks and where it goes (mode, GPX track, line) to every team on it,
 * so it stays one line. Timing, camera and the marker icon stay per team.
 */
export function syncSharedLeg(project: Project, team: Team, index: number) {
  const source = team.legs[index];
  for (const { leg } of sameStretch(project, team, index)) {
    Object.assign(leg, { mode: source.mode, activity: source.activity, track: source.track ? source.track.slice() : null, top: source.top, color: source.color, line: source.line, width: source.width });
  }
}

/** Ways the team can join another team, given where its route ends now. */
export interface JoinOption {
  kind: "meet" | "ride";
  team: Team;
  /** Index of the stop in the other team's route. */
  until: number;
  label: string;
}

export function joinOptions(project: Project, team: Team): JoinOption[] {
  const last = team.stopIds.at(-1);
  const options: JoinOption[] = [];
  for (const other of project.teams) {
    if (other === team) continue;
    const here = last ? other.stopIds.lastIndexOf(last) : -1;
    other.stopIds.forEach((id, k) => {
      const stop = stopById(project, id);
      if (!stop || !stop.showMarker || id === last) return;
      if (here >= 0 && k > here) options.push({ kind: "ride", team: other, until: k, label: `Ride with ${other.name} to ${stop.name}` });
      else options.push({ kind: "meet", team: other, until: k, label: `Meet ${other.name} at ${stop.name}` });
    });
  }
  return options;
}

/**
 * Meet: the team goes on its own to the other team's stop (a new leg).
 * Ride: from a stop both share, the team follows the other team's stops and legs, so the
 * stretch is drawn once and, with the same timing, both markers travel together.
 */
export function joinTeam(team: Team, option: JoinOption, newLeg: () => Leg) {
  const other = option.team;
  if (option.kind === "ride") {
    const here = other.stopIds.lastIndexOf(team.stopIds.at(-1)!);
    team.stopIds.push(...other.stopIds.slice(here + 1, option.until + 1));
    team.legs.push(...structuredClone(other.legs.slice(here, option.until)));
  } else {
    team.stopIds.push(other.stopIds[option.until]);
    if (team.stopIds.length > 1) team.legs.push(newLeg());
  }
}

// --- Style files ------------------------------------------------------------
// A map look on its own, to share and reuse across trips.

export const STYLE_FORMAT = "waypoint-slop-style";

export const serializeStyle = (name: string, theme: MapTheme) =>
  ({ format: STYLE_FORMAT, version: 1, name, theme: structuredClone(theme) });

/** Reads a style file; the look goes through the same checks as one in a project. */
export function readStyle(data: any): { name: string; theme: MapTheme } {
  if (!data || data.format !== STYLE_FORMAT || data.version !== 1 || !data.theme || typeof data.theme !== "object") {
    throw new Error("This is not a Waypoint Slop style file.");
  }
  return { name: text(data.name, 30, "Shared style").trim() || "Shared style", theme: readTheme(data.theme) };
}

// --- Teams --------------------------------------------------------------------

/** Takes a team out of the trip, with its stops and what pointed at it. A camera switch to it shows everyone, as when the file is opened again. */
export function removeTeam(project: Project, index: number): Team {
  const [removed] = project.teams.splice(index, 1);
  const { video } = project;
  if (video.follow === removed.id) video.follow = "all";
  for (const item of video.switches) if (item.follow === removed.id) item.follow = "all";
  tidySwitches(video);
  if (video.sectionTeam === removed.id) video.sectionTeam = null;
  pruneStops(project);
  return removed;
}

// --- Moving and removing stops ------------------------------------------------
// A stop keeps the leg that leads to it: moved, it takes that leg along, so a flight stays the
// flight to the same airport. A leg whose start changed can't keep its timetable times (they were
// for the old way), nor a GPX track, unless the track begins at the new start too.
// `stops` are the project's: without them nothing is known to be near, and every changed leg counts as moved.

/** Where a stop is, if known. */
const placeOf = (stops: Stop[], id: string | undefined): LatLng | null => {
  const stop = stops.find((candidate) => candidate.id === id);
  return stop ? [stop.lat, stop.lng] : null;
};

/** The track begins (or ends) exactly at a stop that is as good as there, so the marker waits on the stop's pin. A stop further away changes nothing. */
function meetStop(leg: Leg, side: "start" | "end", place: LatLng | null) {
  const { track } = leg;
  if (!track || !place) return;
  const near = side === "start" ? track[0] : track[track.length - 1];
  if (!samePlace(place, near) || (place[0] === near[0] && place[1] === near[1])) return;
  // A full track gives its own first or last point for it.
  const spare = track.length >= MAX_TRACK_POINTS ? 1 : 0;
  leg.track = side === "start" ? [place, ...track.slice(spare)] : [...track.slice(0, track.length - spare), place];
}

/** Puts the leg's start (and `end`, when that changed too) somewhere new: drops what only fitted the old way. True if a GPX track was dropped. */
function newStart(leg: Leg, start: LatLng | null, end?: LatLng | null): boolean {
  leg.depart = null;
  leg.arrive = null;
  if (leg.mode !== "gpx") return false;
  const { track } = leg;
  const fits = (place: LatLng | null, point: LatLng) => place !== null && samePlace(place, point);
  if (track && fits(start, track[0]) && (end === undefined || fits(end, track[track.length - 1]))) {
    meetStop(leg, "start", start);
    if (end) meetStop(leg, "end", end);
    return false;
  }
  leg.mode = "line";
  leg.track = null;
  return true;
}

/** Moves stop `from` to position `to`. Returns the number of GPX tracks that no longer fit. */
export function moveStopInTeam(team: Team, from: number, to: number, stops: Stop[] = []): number {
  const order = team.stopIds.map((_, i) => i);
  order.splice(to, 0, ...order.splice(from, 1));
  const place = (stop: number) => placeOf(stops, team.stopIds[stop]);
  const incoming = team.stopIds.map((_, i) => (i > 0 ? team.legs[i - 1] : null));
  // The stop that is now first has no leg to it; its old leg goes to the old first stop.
  const spare = incoming[order[0]];
  let dropped = 0;
  team.legs = order.slice(1).map((stop, j) => {
    const own = incoming[stop];
    const leg = own ?? spare ?? defaultLeg(team.legs[0]?.mode ?? "road");
    // The leg now starts at a different stop than before (the spare one ends at another, too).
    if (order[j] !== stop - 1 && newStart(leg, place(order[j]), own ? undefined : place(stop))) dropped += 1;
    return leg;
  });
  team.stopIds = order.map((i) => team.stopIds[i]);
  return dropped;
}

/** What went with a removed stop. */
export interface RemovedStop {
  /** The leg after it lost its GPX track, which no longer fits. */
  track: boolean;
  /** What the leg that went had, in words ("1 camera detour", "an event"). */
  lost: string[];
  /** The GPX tracks before and after it are one leg now. */
  joined?: boolean;
}

/**
 * Removes stop `index`; the leg to it goes too. Where the leg after it goes nowhere (two stops at the same place, as
 * between two GPX files), that one goes instead, so the leg to the stop keeps its track and settings. When a leg that
 * goes nowhere goes, its pause, event and camera step stay with the leg before, which arrives at the same place. If it led
 * to a stop that stays, what happens there wins over what happened at the removed one, and its points and arrival move along.
 * Between two GPX tracks that meet, they become one leg (`joinTracksAt`; `clock`: the trip clock is on).
 */
export function removeStopFromTeam(team: Team, index: number, stops: Stop[] = [], clock = false): RemovedStop {
  if (!team.legs.length) {
    team.stopIds.splice(index, 1);
    return { track: false, lost: [] };
  }
  const place = (stop: number) => placeOf(stops, team.stopIds[stop]);
  const nowhere = (leg: number) => {
    const [from, to] = [place(leg), place(leg + 1)];
    return Boolean(team.legs[leg]) && !team.legs[leg].track && from !== null && to !== null && samePlace(from, to);
  };
  // A bend point has no pause or event, and its legs belong together: they aren't taken apart.
  const visible = (stop: number) => stops.find((candidate) => candidate.id === team.stopIds[stop])?.showMarker !== false;
  if (tracksMeet(team, index)) return { track: false, joined: true, lost: joinTracksAt(team, index, legRuns({ stops }, team), clock) };
  // The first stop has no leg to it: its leg away goes instead.
  const drop = index === 0 || (nowhere(index) && visible(index + 1)) ? index : index - 1;
  const short = nowhere(drop);
  const run = legRuns({ stops }, team)[drop];
  const gone: Leg = { ...team.legs[drop] };
  const before = team.legs[drop - 1];
  if (short && before && visible(drop === index ? index + 1 : drop)) {
    // Each leg's own pause counts; what was added for a circle or an event stays only as long as something needs it (`settlePauses`).
    const own = Math.max(ownPause(before), ownPause(gone));
    before.hold = Math.max(before.hold, gone.hold);
    if (gone.moveOn !== null && (drop === index || before.moveOn === null)) Object.assign(before, { moveOn: gone.moveOn, moveOnCurve: gone.moveOnCurve });
    if (before.hold > own) before.autoPause = { own, given: before.hold };
    else delete before.autoPause;
    // Its stop stays: what happens there counts first. `gone` takes what it replaces, to be named as lost.
    const stays = drop === index;
    if (gone.event && (stays || !before.event)) [before.event, gone.event] = [gone.event, before.event];
    // A camera step and a circle in the same pause would both play.
    const circled = before.cameraStops.some((stop) => stop.at >= 1 && stop.view.look === "stop");
    if (gone.shot && !circled && (stays || !before.shot)) [before.shot, gone.shot] = [gone.shot, before.shot];
    if (stays) {
      const room = MAX_AWARDS - before.points.length;
      before.points = [...before.points, ...gone.points.slice(0, room).map((award) => ({ ...award, at: 1 }))];
      gone.points = gone.points.slice(room);
      before.arrive = gone.arrive ?? before.arrive;
    }
  }
  team.stopIds.splice(index, 1);
  team.legs.splice(drop, 1);
  // In the middle, the next leg now starts at the stop before.
  const next = drop < index ? team.legs[drop] : undefined;
  if (short && next) meetStop(next, "start", place(index - 1));
  if (short && before && drop === index) meetStop(before, "end", place(index));
  return { track: !short && next !== undefined && newStart(next, place(index - 1)), lost: legExtras(gone, true, run.first === run.last) };
}

/** A start or end view from a file; anything that isn't a clear view means "the whole trip". */
function readStartView(raw: any): StartView | null {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.center)) return null;
  const [lat, lng] = raw.center;
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return {
    name: text(raw.name, 60, "Your view") || "Your view",
    center: [lat, lng],
    zoom: number(raw.zoom, 1, 18, 8),
    pitch: number(raw.pitch, 0, MAX_PITCH, 0),
    bearing: normalizeBearing(number(raw.bearing, -360, 360, 0)),
  };
}
