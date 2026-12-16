import { store } from "../model/store";
import { buildTimeline } from "../model/clock";
import { partDuration, type Part } from "../model/parts";
import { describeFrame, frameSize, SHORT_SIDE } from "../view/scene";
import type { Stage } from "../view/Stage";
import { heavy3d } from "../model/view3d";

export const FPS = 30;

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
const speedKey = (quality: number, heavy: boolean) => `${quality}${heavy ? "-3d" : ""}`;
function learn(key: string, speed: Speed) {
  const all = speeds();
  const before = all[key];
  // Blend with the last measurement, so one odd run doesn't swing the estimate.
  all[key] = before ? { msPerFrame: (before.msPerFrame + speed.msPerFrame) / 2, bytesPerSecond: (before.bytesPerSecond + speed.bytesPerSecond) / 2 } : speed;
  try { localStorage.setItem(SPEED_KEY, JSON.stringify(all)); } catch { /* estimate stays a guess */ }
}

/** Rough render time (seconds) and file size (bytes) of an export of `seconds` of video, plus the still end (`endHold`). */
export function exportEstimate(seconds: number, quality: number, heavy: boolean, endHold = 1) {
  const known = speeds()[speedKey(quality, heavy)];
  const speed = known ?? GUESS[quality] ?? GUESS[1080];
  const frames = Math.ceil((seconds + endHold) * FPS);
  // 3D terrain and buildings take much longer per frame.
  const measured = Boolean(known);
  return { renderSeconds: (frames * speed.msPerFrame * (heavy && !measured ? 4 : 1)) / 1000, bytes: (seconds + endHold) * speed.bytesPerSecond, measured };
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

export async function exportVideo(stage: Stage, onProgress: (share: number) => void, signal: AbortSignal, part: Part | null = null): Promise<ExportResult> {
  // Loaded only when needed; it is not used anywhere else.
  const { BufferTarget, CanvasSource, getFirstEncodableVideoCodec, Mp4OutputFormat, Output, QUALITY_HIGH } = await import("mediabunny");
  const project = store.project;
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
  const source = new CanvasSource(canvas, { codec, bitrate: QUALITY_HIGH, keyFrameInterval: 2 });
  output.addVideoTrack(source, { frameRate: FPS });
  const duration = part ? partDuration(project, part) : buildTimeline(project, store.routes, store.paths).duration;

  const previousRatio = stage.map.getPixelRatio();
  stage.setPixelRatio(scale);
  const release = await stayAwake();
  let slowFrames = 0;
  let frames = 0;
  const started = performance.now();
  try {
    await output.start();
    // The last frame stays on screen a little longer (`endHold`), so the video doesn't end abruptly.
    frames = Math.max(1, Math.ceil((duration + project.video.endHold) * FPS));
    for (let i = 0; i < frames; i += 1) {
      if (signal.aborted) throw new DOMException("Export cancelled.", "AbortError");
      stage.render(describeFrame(project, store.routes, store.paths, Math.min(duration, i / FPS), part));
      if (!(await stage.settle())) slowFrames += 1;
      stage.composite(context, scale);
      await source.add(i / FPS, 1 / FPS);
      onProgress((i + 1) / frames);
    }
    await output.finalize();
  } catch (error) {
    await output.cancel().catch(() => undefined);
    throw error;
  } finally {
    release?.();
    stage.setPixelRatio(previousRatio);
  }
  const blob = new Blob([output.target.buffer!], { type: "video/mp4" });
  learn(speedKey(project.video.quality, heavy3d(project.video)), { msPerFrame: (performance.now() - started) / frames, bytesPerSecond: blob.size / (frames / FPS) });
  return { blob, slowFrames, frames };
}

/** One frame at export resolution as PNG. */
export async function exportStill(stage: Stage, time: number, part: Part | null = null): Promise<Blob> {
  const project = store.project;
  const frame = frameSize(project);
  const scale = project.video.quality / SHORT_SIDE;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(frame.width * scale);
  canvas.height = Math.round(frame.height * scale);
  const previousRatio = stage.map.getPixelRatio();
  stage.setPixelRatio(scale);
  try {
    stage.render(describeFrame(project, store.routes, store.paths, time, part));
    await stage.settle();
    stage.composite(canvas.getContext("2d")!, scale);
  } finally {
    stage.setPixelRatio(previousRatio);
  }
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("Could not save the image."))), "image/png"));
}
