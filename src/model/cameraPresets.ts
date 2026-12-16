import type { VideoCamera, VideoSettings } from "./types";
import type { View3D } from "./view3d";
import { defaultVideoCamera } from "./project";

/**
 * Camera presets: one click sets several video-camera values (and the 3D angle) at once, so a
 * holiday video gets a clear camera style without knowing what look-ahead or blend share mean.
 * Everything a preset sets stays adjustable under Fine-tuning → Camera; legs with their own
 * camera keep it.
 */
export interface CameraPreset {
  id: string;
  name: string;
  hint: string;
  camera: Partial<VideoCamera>;
  view3d: Partial<View3D>;
}

export const CAMERA_PRESETS: CameraPreset[] = [
  {
    id: "calm",
    name: "Calm overview",
    hint: "Each whole leg, flat, gentle moves",
    camera: { mode: "overview", blend: 0.35, blendCurve: "ease", lookAhead: 0, offsetX: 0, offsetY: 0 },
    view3d: { mode: "2d" },
  },
  {
    id: "close",
    name: "Close follow",
    hint: "Close to the marker, flat",
    camera: { mode: "follow", zoom: 11, lookAhead: 0.1, offsetX: 0, offsetY: 0, blend: 0.2, blendCurve: "ease", maxSpeed: 480 },
    view3d: { mode: "2d" },
  },
  {
    id: "chase",
    name: "Chase cam",
    hint: "Behind the marker, tilted, turns with the road",
    camera: { mode: "follow", zoom: 13, lookAhead: 0, offsetX: 0, offsetY: 0.1, blend: 0.2, blendCurve: "ease", maxSpeed: 480 },
    view3d: { mode: "free", pitch: 60, turn: "route" },
  },
  {
    id: "cinematic",
    name: "Cinematic",
    hint: "Tilted, wide, slow sweeping moves",
    camera: { mode: "follow", zoom: 9, lookAhead: 0.15, offsetX: 0, offsetY: 0, blend: 0.5, blendCurve: "ease", maxSpeed: 240 },
    view3d: { mode: "tilt" },
  },
];

const same = <T extends object>(target: T, values: Partial<T>) =>
  (Object.keys(values) as (keyof T)[]).every((key) => target[key] === values[key]);

/** The preset the video's camera matches, or null ("your own"). */
export const matchingPreset = (video: Pick<VideoSettings, "camera" | "view3d">) =>
  CAMERA_PRESETS.find((preset) => same(video.camera, preset.camera) && same(video.view3d, preset.view3d)) ?? null;

/** The camera a new trip starts with (follow at country scale, flat): not a choice the person made. */
export const isStandardCamera = (video: Pick<VideoSettings, "camera" | "view3d">) =>
  video.view3d.mode === "2d" && same(video.camera, defaultVideoCamera());

export function applyPreset(video: Pick<VideoSettings, "camera" | "view3d">, preset: CameraPreset) {
  Object.assign(video.camera, preset.camera);
  Object.assign(video.view3d, preset.view3d);
}

/**
 * What a zoom level shows, in words, next to the number: "9 · Region". (MapLibre zoom levels:
 * 0 is the whole world, each step doubles the scale.)
 */
export function zoomName(zoom: number): string {
  if (zoom < 3) return "World";
  if (zoom < 5) return "Continent";
  if (zoom < 7.5) return "Country";
  if (zoom < 10) return "Region";
  if (zoom < 12.5) return "City";
  if (zoom < 15) return "District";
  return "Street";
}
