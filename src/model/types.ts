import type { Detail, LayerId, LayerSetting } from "./themes";
export type LatLng = [lat: number, lng: number];

/** A view the video's opening starts on (zoom as in the video frame, tilt and turn as in MapLibre). */
export interface StartView { name: string; center: LatLng; zoom: number; pitch: number; bearing: number }

/** How a leg's path is made. See `MODES` in modes.ts. */
export type LegMode = "road" | "bike" | "walk" | "rail" | "flight" | "boat" | "line" | "gpx";
export type LineStyle = "solid" | "dashed" | "dotted";
export type Easing = "ease" | "gentle" | "snappy" | "linear" | "ease-in" | "ease-out";
export type CameraMode = "follow" | "overview" | "fixed";

export interface Stop {
  id: string;
  name: string;
  lat: number;
  lng: number;
  /** The name an import gave it; while `name` is still that, "Name the places" may replace it. */
  generated?: string;
  /** Short text shown next to the marker, e.g. "Team A". */
  label: string;
  /** Hidden stops still shape the route but draw no marker. */
  showMarker: boolean;
  /** Custom marker picture (small data URL), or null for the default dot. */
  image: string | null;
  /** Photos shown one after another as a card when a marker arrives here (small data URLs). */
  photos: string[];
}

/** How a GPX track was travelled. */
export type Activity = "bike" | "walk" | "road" | "rail" | "boat";

/** The way from one stop to the next. `team.legs[i]` connects `team.stopIds[i]` and `team.stopIds[i + 1]`. */
export interface Leg {
  mode: LegMode;
  /** A GPX leg's: how it was travelled. */
  activity?: Activity;
  /** Emoji shown on the moving marker during this leg. */
  icon: string;
  color: string;
  line: LineStyle;
  width: number;
  /** Seconds the marker travels. */
  duration: number;
  /** The duration follows the leg's distance (see `timing.pace`) until it is set by hand. */
  autoDuration: boolean;
  /** Seconds the marker waits at the end of the leg. */
  hold: number;
  /** What was added to that pause by itself (model/pause.ts): the user's `own` seconds and those `given`. A `hold` other than `given` is the user's. */
  autoPause?: { own: number; given: number };
  easing: Easing;
  /** "auto": the video's camera (`video.camera.mode`). */
  camera: CameraMode | "auto";
  /** null: the video's zoom (`video.camera.zoom`). */
  zoom: number | null;
  /** Seconds the camera's move on to the next leg takes: it ends as that leg starts (`moveOnSeconds`). null = automatic. */
  moveOn: number | null;
  /** How that move speeds up and slows down; null = the leg's camera motion. */
  moveOnCurve: Easing | null;
  /** Files from before `moveOn`: the share of the leg (0.05..0.5) the automatic move on takes instead of the video's. */
  blend: number | null;
  /** This leg's camera motion curve (moves, detours, camera step, move on); null = the video's. */
  curve: Easing | null;
  /** Flowing camera moves for this leg: true/false, or null = the video's. */
  flowing: boolean | null;
  /** Camera target for `camera: "fixed"`; null means the middle of the leg. */
  fixed: { name: string; lat: number; lng: number } | null;
  /** Track for `mode: "gpx"`. */
  track: LatLng[] | null;
  /** The track's highest point, when its file has heights: *Make a stop on the track* offers it. */
  top?: LatLng;
  /** How this team's marker meets other teams' markers on this leg; "auto" uses the video setting. */
  overlap: Overlap | "auto";
  /** The marker's shape on this leg; "auto" uses the video setting. */
  markerShape: MarkerShape | "auto";
  /** Trip clock only: time of day (minutes after midnight) the leg leaves and arrives; null = estimated. */
  depart: number | null;
  arrive: number | null;
  /** Free 3D only: this leg's own tilt and turn ("route" = face the way the marker travels); null = the video's. */
  angle: LegAngle | null;
  /** Shown as a caption when the marker arrives at the end of the leg, e.g. "🎯 Challenge: find a pretzel" ("" = none). */
  event: string;
  /** Camera shot after arriving: during the pause (or wait) the camera shows this, then moves on. */
  shot: CameraShot | null;
  /**
   * Camera moves along a following leg (keyframes), sorted by `at`. Each one changes the zoom,
   * the angle (Free 3D) or what the camera looks at, easing from the move before it; after the
   * last one the camera holds. Empty = none.
   */
  keys: CameraKey[];
  /**
   * Waits along the leg (expert): the marker stops at a share of the way for some seconds while
   * the video and the camera go on. The time comes out of the leg's own, so the leg lasts as long
   * as before. Sorted by `at`; empty = none. On a leg with waits, camera moves (`keys`) are at a
   * share of the leg's time instead of its way, so they can happen while the marker waits.
   */
  waits: LegWait[];
  /** Points scoring (when switched on): score changes along this leg, sorted by `at`. */
  points: Award[];
  /**
   * Camera stops (sorted by `at`, at most 4): the camera flies away from the route camera to a
   * view, stays there, and always flies back. Kept on every part of a run (legs joined at bend
   * points). Empty = none.
   */
  cameraStops: CameraStop[];
  /** The map look of this leg: the id of one of `project.looks`; null = the video's look. */
  look: string | null;
  /** How the look changes as this leg starts; what is missing (or null for all of it) comes from `video.lookChange`. */
  lookChange: Partial<LookChange> | null;
}

/** A map look besides the video's (`project.theme`): legs, moments, the night and the ending can show it (`model/looks.ts`). */
export interface MapLook {
  id: string;
  name: string;
  theme: MapTheme;
}

/** From a moment of the video on the map shows this look, until the next one. */
export interface LookMoment {
  /** Seconds of the whole video. */
  at: number;
  /** The id of one of `project.looks`, "main" for the video's look, or null: back to the looks of the legs. */
  look: string | null;
  /** How the look changes there (it has no `offset`); what is missing comes from `video.lookChange`. */
  lookChange: Partial<LookChange> | null;
}

/** The look of the night on the trip clock. Its look stays while it is off, to come back to. */
export interface NightLook {
  on: boolean;
  look: string | null;
  /** Minutes after midnight, on the trip clock. */
  from: number;
  until: number;
}

/** How the map goes over from one look to another. */
export interface LookChange {
  /** Seconds of video it takes (0 = a cut). */
  seconds: number;
  curve: Easing;
  /** When it begins: seconds after the leg starts (below 0: before). */
  offset: number;
}

/**
 * What a camera stop looks at: a fixed view ("place": centre, zoom, tilt and turn), the marker
 * `zoomBy` levels closer than the route camera ("marker", needs a followed team), or the stop the
 * marker is at when the stop starts ("stop": the camera circles it by `turnBy` degrees, + = clockwise
 * seen from above, optionally `zoomBy` closer; a flat video pushes in instead).
 */
export interface StopView {
  look: "marker" | "place" | "stop";
  center?: LatLng;
  zoom?: number;
  zoomBy?: number;
  pitch?: number;
  bearing?: number;
  name?: string;
  turnBy?: number;
  /** A circle's speed (degrees per second, on average over its turn); without one the turn fills the stay. */
  speed?: number;
  /** How a circle speeds up and slows down, its flights included; without one as the leg's camera motion. */
  curve?: Easing;
}

/**
 * A camera stop: when the marker reaches `at` (a share of the run's way, 1 = on arrival) the
 * camera flies to `view` in `flyIn` seconds, stays `hold` seconds and flies back to the route in
 * `flyOut` seconds (video seconds).
 */
export interface CameraStop {
  at: number;
  hold: number;
  flyIn: number;
  flyOut: number;
  view: StopView;
}

/** A wait along a leg: where (a share of the way, 0.05..0.95) and how long (video seconds). */
export interface LegWait {
  at: number;
  seconds: number;
  /** A circle made it longer, as `leg.autoPause`. */
  auto?: { own: number; given: number };
  /** A caption shown as a banner while the marker waits ("Lunch in Lyon"); "" = none. At most 60 characters. */
  note: string;
}

/** A change of a team's score: at a share of the leg's travel (1 = on arrival). */
export interface Award {
  at: number;
  /** Points won (positive) or lost (negative). */
  value: number;
  /** Why, shown in a banner: "Challenge won" ("" = only the number). */
  note: string;
}

/** One camera move along a leg: where (share of the leg, or of a leg with bend points) and what it sets (null = unchanged). */
export interface CameraKey {
  /** (0: only on the way on from a stop made on a track, for the place the camera looked at there.) */
  at: number;
  zoom: number | null;
  /** Free 3D only: tilt and turn. */
  angle: { pitch: number; bearing: number } | null;
  /** Look at this place instead of following the marker; null = follow the marker. */
  look: { name: string; lat: number; lng: number } | null;
  /** How long the move takes, in video seconds (0.5-10). Absent: the whole stretch since the move before. */
  seconds?: number;
  /** With `seconds`: the move ends at its point (default), is centred on it, or starts there. */
  anchor?: "end" | "centre" | "start";
}

/** From `at` seconds into the video (the whole video, opening included) the camera follows `follow` (a team id or "all"). */
export interface FollowSwitch {
  at: number;
  follow: string;
}

/** The video-wide camera. Legs use it unless they set their own view, zoom or camera move. */
export interface VideoCamera {
  /** Follow the marker, or show each whole leg. */
  mode: "follow" | "overview";
  /** null: automatic, a zoom for each leg from its length (`autoZoom`). */
  zoom: number | null;
  /** Where the followed marker sits in the frame, as a share of its width and height from the middle (−0.35..0.35). */
  offsetX: number;
  offsetY: number;
  /** Look ahead: the camera leads the marker by this share of the frame width (0..0.35). */
  lookAhead: number;
  /** Share of each leg (0.05..0.5) in which the camera moves on to the next leg's view. */
  blend: number;
  /** How the move on to the next leg speeds up and slows down (the chip sets it with `curve`). */
  blendCurve: Easing;
  /** Camera motion: how camera moves, detours and camera steps speed up and slow down. Legs can have their own. */
  curve: Easing;
  /** Flowing camera moves: zoom, tilt and turn glide through a leg's moves without settling at each one. */
  flowing: boolean;
  /**
   * Speed limit: a following camera zooms out when the map would scroll faster than this
   * (CSS pixels of the frame per second, short side 540); 0 = off, the zoom is kept.
   */
  maxSpeed: number;
  /**
   * Damping: a following camera aims at where the marker is on average over this many seconds
   * before and after the moment (0 = off), so it doesn't sway with every bend of a winding road.
   */
  damping: number;
}

/** What a camera shot shows: a searched place or area (e.g. an island), or the whole trip. */
export interface CameraShot {
  kind: "area" | "trip";
  name: string;
  /** South, west, north, east of the area. */
  bounds: [number, number, number, number] | null;
}

export interface LegAngle {
  pitch: number;
  bearing: number | "route";
}

/**
 * One moving marker with its own route. Teams can share stops (same id in both `stopIds`):
 * they start together, split where their stops differ and can meet again later.
 */
export interface Team {
  id: string;
  name: string;
  color: string;
  /** Picture for the moving marker (small data URL); null shows `mark`, or else each leg's emoji. */
  image: string | null;
  /** Fixed marker content: a letter, word, emoji or flag ("" = each leg's emoji). */
  mark: string;
  /** With a picture or `mark`: a small badge shows the travel mode (the leg's emoji). */
  modeBadge: boolean;
  /** Which part of the picture shows in the marker (zoom 1 = all of it, pan as a share of the marker's size). */
  imageCrop: PictureCrop;
  /** The team's own marker shape; "auto" = the video's. A leg's own shape wins over it. */
  markerShape: MarkerShape | "auto";
  stopIds: string[];
  legs: Leg[];
}

/** The shape of the moving marker. "float" hovers above its place and needs a tilted view; flat views draw "round". */
export type MarkerShape = "round" | "pin" | "tile" | "flag" | "arrow" | "dot" | "float";
/** How a picture marker's outline shows the team colour: as before the shapes ("classic"), a colour ring with a white edge, a colour ring, a white ring with a colour band inside, or a plain white ring. */
export type MarkerRing = "classic" | "edge" | "team" | "band" | "white";
export interface PictureCrop { zoom: number; x: number; y: number }
/** Where a marker's travel-mode badge sits: the shape's usual corner ("auto": bottom right, a flag's top right) or a corner of the body. */
export type BadgeCorner = "auto" | "br" | "tr" | "bl" | "tl";
/** Fine-tuning of the marker's painting (Video tab → Fine-tune marker); the defaults paint it as before. */
export interface MarkerFine {
  /** Outline width, times the standard (0.5–2). */
  border: number;
  /** Size of the emoji or text, times the standard (0.7–1.3). */
  icon: number;
  /** Where the emoji or text sits in the body: -1..1, ±1 = a quarter of the body. */
  iconX: number;
  iconY: number;
  badge: BadgeCorner;
  /** Size of the travel-mode badge, times the standard (0.7–1.5). */
  badgeSize: number;
}

/** A picture placed on the map, e.g. to highlight a sight. */
export interface MapPicture {
  id: string;
  lat: number;
  lng: number;
  /** Small data URL. */
  image: string;
  label: string;
  /** 0.5..3, relative to the default size. */
  size: number;
  /** Second of the video at which it fades in; 0 = always visible. */
  appearAt: number;
}

export interface MapTheme {
  /** The style it started from (or a saved style's name). */
  preset: string;
  /** The detail level last picked; fine-tuning can change single layers after that. */
  detail: Detail;
  land: string;
  /** Background around the globe. */
  space: string;
  layers: Record<LayerId, LayerSetting>;
  labels: {
    /** "local": Wien, "english": Vienna, "both": Wien / Vienna. */
    /** "english" is the translated name (in `lang`; its old name is kept so older files still open). */
    language: "local" | "english" | "both";
    /** Language of the translated names, e.g. "en", "de", "fr". */
    lang: string;
    /** Text size factor, 0.8..1.5. */
    size: number;
  };
  effects: {
    /** A soft glow under the route. */
    glow: boolean;
    /** A thin outline in the land color around the route. */
    casing: boolean;
    /** Layer order: the route lies over the map's place names (default: names on top). */
    routeOnTop: boolean;
  };
}

export type Aspect = "16:9" | "9:16" | "1:1" | "4:5";
export type VideoLayers = "all" | "map" | "plain" | "key" | "overlay";

import type { View3D } from "./view3d";
import type { TimecodeStart } from "./timecode";

export interface VideoSettings {
  aspect: Aspect;
  /** Pixels on the short side: 720, 1080 or 2160. */
  quality: number;
  /** Frames per second of the export: 30 (default), 25 (PAL) or 60 (smooth pans). */
  fps: 25 | 30 | 60;
  /** How much data the export may use: a small file, standard (default) or high (for editing). */
  bitrate: "small" | "standard" | "high";
  /**
   * What the video shows: everything (default); the map without text ("map"); route and
   * markers on the land colour ("plain") or on the key colour ("key"), for compositing; or only
   * the text cards on the key colour ("overlay"), to lay over other footage.
   */
  layers: VideoLayers;
  /** The ground for "key" and "overlay", keyed out in a video editor (default keying green). */
  keyColor: string;
  /** A timecode track in exported files, so editors line clips up; "off" (default) writes none. */
  timecode: TimecodeStart;
  view: "flat" | "globe";
  headline: string;
  subtitle: string;
  progressBar: boolean;
  legCaption: boolean;
  stopNames: boolean;
  /** Export only: where the map gains detail with a zoom level, the old and new map cross-fade (slower). */
  smoothDetail: boolean;
  /** Where stop names sit next to their stop; "auto" picks a side that is free. */
  stopNamePlace: "right" | "left" | "above" | "below" | "auto";
  /** Map data credits in the corner. Only for strictly private videos may they be turned off. */
  credits: boolean;
  /** How the part of the route that lies ahead is drawn. */
  routeAhead: "show" | "faint" | "hide";
  /** The moving marker: shown, its size, and how far (frame pixels) it rounds off the route's corners. */
  traveler: {
    show: boolean; size: number; smooth: number;
    /** Seconds before and after over which an arrow's direction is averaged, so it doesn't swing with every bend (0 = every bend). */
    steady: number;
    shape: MarkerShape; ring: MarkerRing; shadow: boolean;
    /** A Dot marker sends out a slow ring in its colour. */
    pulse: boolean;
    /** The marker's size follows perspective in tilted views: smaller far away, larger close up. Off: the same size on screen. */
    perspective: boolean;
    /** How dark the ground shadow is (0.1–0.6). */
    shadowOpacity: number;
  } & MarkerFine;
  /** Which team the camera follows at the start, or "all" to keep every team in view. */
  follow: string;
  /** Who the camera follows from a moment on (sorted by time; see `model/follow.ts`). */
  switches: FollowSwitch[];
  /**
   * News of a team the camera isn't on (its events, noted points, arrival photos): the camera
   * flies over for it and back ("visit"), only a short note shows ("note"), or everything shows
   * wherever the camera is ("all", files from before).
   */
  news: "visit" | "note" | "all";
  /** Default for markers of teams that are close together (legs can override it). */
  overlap: Overlap;
  /** Seconds of overview at the start, before the camera flies to the first leg (0 = none). */
  intro: number;
  /** What the first stop's photos added to the opening (`fitPhotos`): the length the user had and the one given instead. */
  autoIntro?: { own: number; given: number };
  /** Seconds of overview at the end (0 = none, null = automatic: 3, or 6 when the globe turns; read it with `endingSeconds`). */
  outro: number | null;
  /** Where the opening starts instead of on the whole trip (null = the whole trip); needs an opening. */
  startView: StartView | null;
  /**
   * What the ending shows: the whole trip, where the globe turns once if the trip goes around it ("auto"), the
   * turning globe for any trip ("turn", globe only), a view of the map (`endView`) or the last stop.
   */
  endShows: "auto" | "turn" | "view" | "stop";
  /** The view of the map for `endShows: "view"` (kept while something else is chosen). */
  endView: StartView | null;
  /** Share of the opening the camera stays on the overview before it flies to the first leg (0..0.8). */
  introHold: number;
  /** Share of the ending the camera takes to fly out to the overview, then it holds (0.2..1). */
  outroMove: number;
  /** Seconds the last frame stays at the end of an exported video (0..5). */
  endHold: number;
  /** Distance and stops card during the ending. */
  stats: boolean;
  /** Several teams: a ranking in the corner (who leads, who has finished). */
  leaderboard: boolean;
  /** Points scoring (advanced): the leaderboard ranks teams by points given along their legs instead of by progress. */
  points: boolean;
  /** How long an arrival photo stays on screen (seconds). */
  photoSeconds: number;
  /** Export in parts: stops (ids) where a new part begins. Empty = one video. */
  cuts: string[];
  /**
   * Sections: the export cuts the person made as named parts of the trip. The key is a cut's stop id (the
   * stop the team leaves when the section begins) or "start" for the first section. A cut with an entry
   * is a section (it shows in the list); a cut without one is automatic ("Split automatically").
   */
  sections: Record<string, { name: string; title?: boolean }>;
  /** The team (id) whose stops the cuts and sections refer to; null = the first team. */
  sectionTeam: string | null;
  /** Show "Part 2/4 · Berlin → Prague" at the start of each part. */
  partLabel: boolean;
  /** Each part starts / ends on an overview of its own stretch (else on the marker). */
  partIntro: boolean;
  partOutro: boolean;
  /** 3D view: tilt, turn, terrain and buildings (2D by default). */
  view3d: View3D;
  /** The camera every leg uses unless it has its own. */
  camera: VideoCamera;
  /** How the map goes over to another look, unless a leg says otherwise. */
  lookChange: LookChange;
  /** Looks from a moment on, whatever the legs say (sorted by time). */
  lookMoments: LookMoment[];
  /** Another look while it is night on the trip clock. */
  night: NightLook;
  /** The look of the ending: the id of one of `project.looks`, "main" for the video's look, or null: it stays as it was. */
  endLook: string | null;
}

/**
 * Markers of teams that come close: "group" slides them into the leading marker with a "+n" badge,
 * "side" lets them travel side by side, "combine" melts them into one marker with a slice per team.
 */
export type Overlap = "group" | "side" | "combine";

/**
 * How the video is timed. "seconds": every leg lasts its own number of seconds, teams start together.
 * "clock": legs leave and arrive at times of day, like a timetable, and trip time is scaled to video time.
 */
export interface TimingSettings {
  mode: "seconds" | "clock";
  /** Seconds mode: legs without a hand-set duration last longer the further they go, or all the same. */
  pace: "distance" | "even";
  /** Seconds mode: multiplies the automatic durations (0.5 = faster video, 2 = slower). */
  paceFactor: number;
  /** Clock mode: seconds of video per hour of trip. */
  scale: number;
  /** Clock mode: hurry through stretches where no team moves. */
  skipQuiet: boolean;
  /** Clock mode extras in the video. */
  showClock: boolean;
  showWaiting: boolean;
  showMeetups: boolean;
}

export interface Project {
  /** All stops of all teams; teams refer to them by id. */
  stops: Stop[];
  teams: Team[];
  pictures: MapPicture[];
  timing: TimingSettings;
  /** The video's look. */
  theme: MapTheme;
  /** Up to four more looks (`model/looks.ts`). */
  looks: MapLook[];
  video: VideoSettings;
}
