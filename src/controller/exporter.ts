import type { LatLng } from "../model/types";
import type { Route } from "../model/Route";
import type { Project } from "../model/types";
import { addTimecodeTrack, startFrame } from "../model/timecode";
import { store } from "../model/store";
import { buildTimeline } from "../model/clock";
import { partDuration, type Part } from "../model/parts";
import { describeFrame, frameSize, SHORT_SIDE } from "../view/scene";
import { failedHeights, heightsLoading, retryHeights } from "../services/elevation";
import { TileGaps } from "../model/tileGaps";
import { decodedImage, retryImages } from "../view/images";
import type { Stage } from "../view/Stage";
import { heavy3d } from "../model/view3d";

/** Frames per second when a project doesn't say (and the unit the speed estimates are learned in). */
export const FPS = 30;

/**
 * Encoder quality (mediabunny's scale: 0.5 medium, 0.75 high, 1 very high) per bitrate choice.
 * The bitrate grows about 1.9× per 0.25 step. 60 fps adds a little, so each frame keeps its detail.
 */
const BITRATE_QUALITY = { small: 0.5, standard: 0.75, high: 1 } as const;
const fpsBoost = (fps: number) => (fps >= 50 ? 0.15 : 0);
/** How the file size changes against "standard" at 30 fps (from mediabunny's bitrate curve). */
const sizeFactor = (bitrate: keyof typeof BITRATE_QUALITY, fps: number) =>
  Math.exp(2.5538 * (BITRATE_QUALITY[bitrate] + fpsBoost(fps) - BITRATE_QUALITY.standard));

/** A stretch of the video (seconds of the whole video or part) to export instead of all of it. */
export interface Range { from: number; to: number }

/**
 * Renders the video frame by frame and encodes it as MP4 (H.264, or VP9 if the browser
 * has no H.264 encoder). Every frame waits until the map has loaded, so nothing is
 * dropped or half-drawn, however slow the device or network.
 */
export interface ExportResult {
  blob: Blob;
  /** Frames whose map hadn't finished loading in time (slow network); they may show gaps. */
  slowFrames: number;
  frames: number;
}

// What the last exports took, per quality, so the estimate before the next one is close.
const SPEED_KEY = "waypoint-slop:export-speed";
interface Speed { msPerFrame: number; bytesPerSecond: number }
/** First guesses until this browser has exported once. */
const GUESS: Record<number, Speed> = {
  720: { msPerFrame: 45, bytesPerSecond: 300_000 },
  1080: { msPerFrame: 80, bytesPerSecond: 600_000 },
  2160: { msPerFrame: 300, bytesPerSecond: 2_200_000 },
};
function speeds(): Record<string, Speed> {
  try { return JSON.parse(localStorage.getItem(SPEED_KEY) ?? "{}"); } catch { return {}; }
}
const speedKey = (quality: number, heavy: boolean, smooth = false) => `${quality}${heavy ? "-3d" : ""}${smooth ? "-smooth" : ""}`;
function learn(key: string, speed: Speed) {
  const all = speeds();
  const before = all[key];
  // Blend with the last measurement, so one odd run doesn't swing the estimate.
  all[key] = before ? { msPerFrame: (before.msPerFrame + speed.msPerFrame) / 2, bytesPerSecond: (before.bytesPerSecond + speed.bytesPerSecond) / 2 } : speed;
  try { localStorage.setItem(SPEED_KEY, JSON.stringify(all)); } catch { /* estimate stays a guess */ }
}

/**
 * Rough render time (seconds) and file size (bytes) of an export of `seconds` of video, plus the
 * still end (`endHold`), at `fps` and a bitrate choice. Sizes are learned at "standard" and 30 fps.
 */
export function exportEstimate(seconds: number, quality: number, heavy: boolean, endHold = 1, fps = FPS, bitrate: keyof typeof BITRATE_QUALITY = "standard", smooth = false) {
  const known = speeds()[speedKey(quality, heavy, smooth)];
  const speed = known ?? GUESS[quality] ?? GUESS[1080];
  const frames = Math.ceil((seconds + endHold) * fps);
  // 3D terrain and buildings take much longer per frame.
  const measured = Boolean(known);
  return { renderSeconds: (frames * speed.msPerFrame * (heavy && !measured ? 4 : 1) * (smooth && !measured ? 1.3 : 1)) / 1000, bytes: (seconds + endHold) * speed.bytesPerSecond * sizeFactor(bitrate, fps), measured };
}

/** Keeps a phone's screen on while it renders (where the browser allows it). */
async function stayAwake(): Promise<(() => void) | null> {
  try {
    const lock = await (navigator as Navigator & { wakeLock?: { request(type: "screen"): Promise<{ release(): Promise<void> }> } }).wakeLock?.request("screen");
    return lock ? () => { lock.release().catch(() => undefined); } : null;
  } catch {
    return null;
  }
}

/** What is rendered: the project with its routes. */
export interface Trip { project: Project; routes: Route[]; paths: LatLng[][][] }

/**
 * The trip as it is now, taken once when an export starts: an edit, an undo, a route that arrives or new automatic
 * seconds never reach the video. (Routing fills the store's path lists in place, so they are copied too.)
 */
export const freezeTrip = (): Trip => ({
  project: structuredClone(store.project), routes: store.routes.slice(), paths: store.paths.map((legs) => legs.slice()),
});

/**
 * Exports the whole video, a part, or only `range` of it (seconds of that video; exactly that
 * stretch, without the still end). What failed to load is noted in `gaps`.
 */
export async function exportVideo(stage: Stage, { project, routes, paths }: Trip, onProgress: (share: number) => void, signal: AbortSignal, part: Part | null = null, range: Range | null = null, gaps = new TileGaps()): Promise<ExportResult> {
  // Loaded only when needed; it is not used anywhere else.
  const { BufferTarget, CanvasSource, getFirstEncodableVideoCodec, Mp4OutputFormat, Output, Quality } = await import("mediabunny");
  const { fps, bitrate } = project.video;
  const frame = frameSize(project);
  const scale = project.video.quality / SHORT_SIDE;
  const width = Math.round(frame.width * scale);
  const height = Math.round(frame.height * scale);
  const codec = await getFirstEncodableVideoCodec(["avc", "vp9", "av1"], { width, height });
  if (!codec) throw new Error("This browser can't encode video. Try a current Chrome, Edge, Safari or Firefox.");

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { alpha: false })!;
  const format = new Mp4OutputFormat({ fastStart: "in-memory" });
  const output = new Output({ format, target: new BufferTarget() });
  // "High" is for editing: more data and a key frame every second, so scrubbing in an editor stays quick.
  const quality = new Quality(BITRATE_QUALITY[bitrate] + fpsBoost(fps));
  const source = new CanvasSource(canvas, { codec, bitrate: quality, keyFrameInterval: bitrate === "high" ? 1 : 2 });
  output.addVideoTrack(source, { frameRate: fps });
  const duration = part ? partDuration(project, part) : buildTimeline(project, routes, paths).duration;

  const previousRatio = stage.map.getPixelRatio();
  stage.setPixelRatio(scale);
  const release = await stayAwake();
  retryImages();
  let slowFrames = 0;
  let frames = 0;
  let twin: Stage | null = null;
  const started = performance.now();
  const waitedBefore = gaps.waited;
  try {
    await output.start();
    twin = await detailStage(stage, project);
    // The last frame stays on screen a little longer (`endHold`), so the video doesn't end abruptly.
    // A range is exported exactly as marked.
    const from = range ? Math.max(0, Math.min(duration, range.from)) : 0;
    const to = range ? Math.max(from, Math.min(duration, range.to)) : duration;
    frames = Math.max(1, Math.ceil((to - from + (range ? 0 : project.video.endHold)) * fps));
    for (let i = 0; i < frames; i += 1) {
      if (signal.aborted) throw new DOMException("Export cancelled.", "AbortError");
      const { settled, under } = await drawFrame(stage, { project, routes, paths }, Math.min(to, from + i / fps), part, gaps, i / fps, signal, twin);
      if (!settled) slowFrames += 1;
      stage.composite(context, scale, under);
      await source.add(i / fps, 1 / fps);
      onProgress((i + 1) / frames);
    }
    await output.finalize();
  } catch (error) {
    await output.cancel().catch(() => undefined);
    throw error;
  } finally {
    twin?.destroy();
    release?.();
    stage.setPixelRatio(previousRatio);
  }
  let bytes: Uint8Array = new Uint8Array(output.target.buffer!);
  // A timecode track: the clip starts at its place in the whole video, so clips line up in an editor.
  if (project.video.timecode !== "off") {
    const from = range ? Math.max(0, range.from) : 0;
    const start = (part ? part.start - part.intro : 0) + from;
    bytes = addTimecodeTrack(bytes, startFrame(project.video.timecode, start, fps), fps, frames);
  }
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "video/mp4" });
  // Sizes are learned as if at "standard" and 30 fps, so every choice can be estimated from them.
  learn(speedKey(project.video.quality, heavy3d(project.video), project.video.smoothDetail), { msPerFrame: (performance.now() - started - (gaps.waited - waitedBefore)) / frames, bytesPerSecond: blob.size / (frames / fps) / sizeFactor(bitrate, fps) });
  return { blob, slowFrames, frames };
}

/** Waits, unless the export is cancelled. */
const pause = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  const cancel = () => { clearTimeout(timer); reject(new DOMException("Export cancelled.", "AbortError")); };
  const timer = setTimeout(() => { signal?.removeEventListener("abort", cancel); resolve(); }, ms);
  if (signal?.aborted) cancel();
  else signal?.addEventListener("abort", cancel, { once: true });
});

/**
 * Draws a frame with everything it needs. What failed to load is asked for again a few times; what
 * is still missing then is noted in `gaps` (at `at` seconds of the file). `settled` false: the map
 * was too slow. With a twin stage, a frame in which new map detail fades in comes as two maps: the
 * twin's, from the tiles of the level before, goes `under` the stage's, which shows all of the new.
 */
async function drawFrame(stage: Stage, { project, routes, paths }: Trip, time: number, part: Part | null, gaps: TileGaps, at?: number, signal?: AbortSignal, twin?: Stage | null): Promise<{ settled: boolean; under?: { stage: Stage; share: number } }> {
  let frame = await completeFrame(project, routes, paths, time, part);
  while (frame.heightsFailed) {
    const again = gaps.retry(failedHeights().map((tile) => ({ source: "heights", tile })));
    if (!again.tiles.length) break;
    await pause(again.delay, signal);
    retryHeights(again.tiles.map((entry) => entry.tile!));
    frame = await completeFrame(project, routes, paths, time, part);
  }
  // Noted after the map's own gaps, the order in which the warning names them.
  const noteHeights = () => { if (frame.heightsFailed) gaps.note(["heights"], at); };
  // The highest level fading in right now (levels not listed show fully).
  const level = twin ? Math.max(0, ...Object.entries(frame.levels).filter(([, share]) => share < 1).map(([key]) => Number(key))) : 0;
  if (!twin || !level) {
    const settled = await drawMap(stage, frame, gaps, at, signal);
    noteHeights();
    return { settled };
  }
  // That level shows fully (the two maps do its fading); levels fading beside it keep their own share.
  const full = { ...frame, levels: { ...frame.levels, [level]: 1 } };
  twin.capDetail(level);
  const older = await drawMap(twin, full, gaps, at, signal);
  const newer = await drawMap(stage, full, gaps, at, signal);
  noteHeights();
  return { settled: older && newer, under: { stage: twin, share: frame.levels[level] } };
}

/** Draws a described frame on a stage and waits for its tiles. */
async function drawMap(stage: Stage, frame: ReturnType<typeof describeFrame>, gaps: TileGaps, at?: number, signal?: AbortSignal): Promise<boolean> {
  stage.render(frame);
  let settled = await stage.settle();
  let failed = stage.failedTiles();
  while (failed.length) {
    const again = gaps.retry(failed);
    if (!again.tiles.length) break;
    await pause(again.delay, signal);
    stage.retryTiles(again.tiles);
    settled = await stage.settle();
    failed = stage.failedTiles();
  }
  gaps.note(failed.map((entry) => entry.source), at);
  const { photo } = frame.overlay;
  if (photo && photo.opacity > 0 && !decodedImage(photo.image)) gaps.note([`the photo “${photo.title.replace(/\s+/g, " ")}”`], at);
  return settled;
}

/** The second stage for "Smoother map detail", ready to draw; null where it has nothing to do. */
async function detailStage(stage: Stage, project: Project): Promise<Stage | null> {
  const { smoothDetail, layers } = project.video;
  // Without a map in the video there is no detail to fade.
  if (!smoothDetail || (layers !== "all" && layers !== "map")) return null;
  const twin = stage.twin();
  twin.setLook(project);
  await twin.settle();
  return twin;
}

/** A frame whose ground heights have all arrived (on terrain the camera's height needs them). */
async function completeFrame(project: Project, routes: Route[], paths: LatLng[][][], time: number, part: Part | null) {
  let frame = describeFrame(project, routes, paths, time, part);
  for (let tries = 0; frame.heightsMissing && tries < 3; tries++) {
    const loading = heightsLoading();
    if (!loading) break;
    await loading;
    frame = describeFrame(project, routes, paths, time, part);
  }
  return frame;
}

/** One frame at export resolution as PNG. What failed to load is noted in `gaps`. */
export async function exportStill(stage: Stage, { project, routes, paths }: Trip, time: number, part: Part | null = null, gaps = new TileGaps()): Promise<Blob> {
  const frame = frameSize(project);
  const scale = project.video.quality / SHORT_SIDE;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(frame.width * scale);
  canvas.height = Math.round(frame.height * scale);
  const previousRatio = stage.map.getPixelRatio();
  stage.setPixelRatio(scale);
  retryImages();
  let twin: Stage | null = null;
  try {
    twin = await detailStage(stage, project);
    const { under } = await drawFrame(stage, { project, routes, paths }, time, part, gaps, undefined, undefined, twin);
    stage.composite(canvas.getContext("2d")!, scale, under);
  } finally {
    twin?.destroy();
    stage.setPixelRatio(previousRatio);
  }
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not save the image."))), "image/png"));
}
