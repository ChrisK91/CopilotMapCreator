import { describeFrame, type FrameState } from "../../../src/view/scene";
import type { Part } from "../../../src/model/parts";
import { buildTimeline } from "../../../src/model/clock";
import type { Project } from "../../../src/model/types";
import { routed } from "../../fixtures/routed";

/** A project with its routes, ready to be described frame by frame (the way the preview and the export do). */
export function trip(project: Project) {
  const { paths, routes } = routed(project);
  const duration = buildTimeline(project, routes, paths).duration;
  const frame = (at: number, part: Part | null = null) => describeFrame(project, routes, paths, at, part);
  return {
    project, paths, routes, duration, frame,
    /** The frames at these times (seconds). */
    frames: (times: number[], part: Part | null = null) => times.map((at) => frame(at, part)),
    /** The frames every `step` seconds from `from` to `to`. */
    sweep: (from: number, to: number, step: number, part: Part | null = null) => {
      const out: { at: number; frame: FrameState }[] = [];
      for (let k = 0; from + k * step <= to + 1e-9; k += 1) out.push({ at: from + k * step, frame: frame(from + k * step, part) });
      return out;
    },
  };
}

/** The scrubber's positions (0..1000) as times: the browser tests scrub to these. */
export const scrubTime = (position: number, duration: number) => (position / 1000) * duration;

/** How far the camera's centre moved between two frames, in frame pixels at their zoom (zoom changes count as 200 px a level). */
export function framePx(a: FrameState["camera"], b: FrameState["camera"]) {
  const scale = 512 * 2 ** ((a.zoom + b.zoom) / 2);
  const y = (lat: number) => Math.log(Math.tan(Math.PI / 4 + ((lat * Math.PI) / 180) / 2));
  return Math.hypot(((b.center[1] - a.center[1]) / 360) * scale, ((y(b.center[0]) - y(a.center[0])) / (2 * Math.PI)) * scale) + Math.abs(b.zoom - a.zoom) * 200;
}

/** Steps much larger than both neighbours: a cut, not a flight. */
export function frameJumps(cameras: FrameState["camera"][]) {
  const steps = cameras.slice(1).map((camera, i) => framePx(cameras[i], camera));
  return steps.flatMap((step, i) => (i > 0 && i < steps.length - 1 && step > 0 && step > 3 * Math.max(steps[i - 1], steps[i + 1]) + 3 ? [[i, Math.round(step)]] : []));
}

/** The shortest signed turn from a bearing to the next, -180..180. */
export const turn = (a: number, b: number) => ((((b - a) % 360) + 540) % 360) - 180;
