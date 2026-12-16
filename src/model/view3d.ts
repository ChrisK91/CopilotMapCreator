import type { VideoSettings } from "./types";

// 3D view: an extra on top of the flat map, in three steps. "2d" (default) keeps the map flat
// and north up; "tilt" leans it back by a fixed angle; "free" takes any tilt and turn.
// Terrain and 3D buildings only apply when the map is tilted.

export type View3DMode = "2d" | "tilt" | "free";

export interface View3D {
  mode: View3DMode;
  /** Free 3D: tilt in degrees (0 = straight down) and turn (0 = north up). */
  pitch: number;
  bearing: number;
  terrain: boolean;
  /** How much higher than real the terrain is drawn. */
  exaggeration: number;
  buildings: boolean;
  /** Free 3D: keep the turn, or face the way the marker travels (on legs that follow it). */
  turn: "fixed" | "route";
  /**
   * On terrain: seconds over which the camera's height follows the ground (0 = the map's own
   * rule, the ground under the frame's middle at every moment, which jumps over ridges).
   */
  smoothing: number;
  /** Planes fly in an arc as high as this share of the flight's length (0 = on the ground). */
  arc: number;
}

/** The fixed tilt of "Tilted". */
export const TILT_PITCH = 45;
/** Steepest tilt: beyond this, mountains hide the route and the sky takes over. */
export const MAX_PITCH = 70;
/** Overviews (opening, ending, whole leg) tilt at most this much, so the whole stretch stays readable. */
export const OVERVIEW_PITCH = 40;
export const EXAGGERATION_RANGE: [number, number] = [0.5, 3];

export const defaultView3D = (): View3D => ({ mode: "2d", pitch: 50, bearing: 0, terrain: true, exaggeration: 1.5, buildings: false, turn: "fixed", smoothing: 2, arc: 0.08 });

/** Choices for the camera height on terrain (seconds of smoothing). */
export const HEIGHT_SMOOTHING = [[0, "Ground"], [2, "Smooth"], [5, "Very smooth"]] as const;
export const MAX_ARC = 0.25;

/** Free 3D: legs may have their own angle and the camera may turn with the route. */
export const isFree = (video: Pick<VideoSettings, "view3d">) => video.view3d.mode === "free";

/** The tilt and turn the video and the editor map use. */
export function cameraAngle(video: Pick<VideoSettings, "view3d">): { pitch: number; bearing: number } {
  const { mode, pitch, bearing } = video.view3d;
  if (mode === "tilt") return { pitch: TILT_PITCH, bearing: 0 };
  if (mode === "free") return { pitch, bearing };
  return { pitch: 0, bearing: 0 };
}

/** Terrain is drawn when the map is tilted (not on the globe, where MapLibre's terrain isn't reliable). */
export const terrainOn = (video: Pick<VideoSettings, "view3d" | "view">) =>
  video.view3d.mode !== "2d" && video.view3d.terrain && video.view !== "globe";

export const buildingsOn = (video: Pick<VideoSettings, "view3d">) => video.view3d.mode !== "2d" && video.view3d.buildings;

/** Keeps a turn in −180…180. */
export const normalizeBearing = (bearing: number) => ((((bearing + 180) % 360) + 360) % 360) - 180;

/**
 * What the video settings add to the map style: terrain (exaggeration, or null), extruded
 * buildings, and where stop names sit (clear of the moving marker, whose size is given; 0 = no marker).
 */
export const styleExtras = (video: Pick<VideoSettings, "view3d" | "view" | "stopNamePlace" | "traveler">) => ({
  terrain: terrainOn(video) ? video.view3d.exaggeration : null,
  buildings: buildingsOn(video),
  stopNamePlace: video.stopNamePlace,
  markerSize: video.traveler.show ? video.traveler.size : 0,
});

/** Terrain or buildings: much slower to render, so export estimates are kept apart. */
export const heavy3d = (video: Pick<VideoSettings, "view3d" | "view">) => terrainOn(video) || buildingsOn(video);
