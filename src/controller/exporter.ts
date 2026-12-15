import { store } from "../model/store";
import { buildTimeline } from "../model/clock";
import { partDuration, type Part } from "../model/parts";
import { describeFrame, frameSize, SHORT_SIDE } from "../view/scene";
import type { Stage } from "../view/Stage";

export const FPS = 30;
/** The last frame stays on screen a little longer so the video doesn't end abruptly. */
const END_PAUSE = 1;

/**
 * Renders the video frame by frame and encodes it as MP4 (H.264, or VP9 if the browser
 * has no H.264 encoder). Every frame waits until the map has loaded, so nothing is
 * dropped or half-drawn, however slow the device or network.
 */
export async function exportVideo(stage: Stage, onProgress: (share: number) => void, signal: AbortSignal, part: Part | null = null): Promise<Blob> {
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
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
  const source = new CanvasSource(canvas, { codec, bitrate: QUALITY_HIGH, keyFrameInterval: 2 });
  output.addVideoTrack(source, { frameRate: FPS });

  const previousRatio = stage.map.getPixelRatio();
  stage.setPixelRatio(scale);
  try {
    await output.start();
    const duration = part ? partDuration(project, part) : buildTimeline(project, store.routes, store.paths).duration;
    const frames = Math.ceil((duration + END_PAUSE) * FPS);
    for (let i = 0; i < frames; i += 1) {
      if (signal.aborted) throw new DOMException("Export cancelled.", "AbortError");
      stage.render(describeFrame(project, store.routes, store.paths, Math.min(duration, i / FPS), part));
      await stage.settle();
      stage.composite(context, scale);
      await source.add(i / FPS, 1 / FPS);
      onProgress((i + 1) / frames);
    }
    await output.finalize();
  } catch (error) {
    await output.cancel().catch(() => undefined);
    throw error;
  } finally {
    stage.setPixelRatio(previousRatio);
  }
  return new Blob([output.target.buffer!], { type: "video/mp4" });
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
