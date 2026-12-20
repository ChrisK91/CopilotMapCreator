import type { Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { openPreview, routeReady, saveProject } from "./helpers";

/** The demo as the creator specs use it: 4 s legs without pauses, the video's camera at zoom 10, no text. */
export function creatorTrip(data: any) {
  for (const team of data.teams) for (const l of team.legs) Object.assign(l, { duration: 4, hold: 0, autoDuration: false, camera: "auto", zoom: null, keys: [] });
  Object.assign(data.video, { intro: 0, outro: 0, legCaption: false, progressBar: false, credits: false, headline: "", subtitle: "", quality: 720 });
  Object.assign(data.video.camera, { zoom: 10, maxSpeed: 0, offsetX: 0, lookAhead: 0 });
  return data;
}

/** The demo with the camera the creator specs start from (Chase cam, then Close follow: flat, the tilt and turn of Chase cam kept). */
export async function creatorStart(page: Page) {
  await page.locator("text=Start from the demo").click();
  await routeReady(page);
  await page.click("#tab-video");
  for (const name of ["Chase cam", "Close follow"]) await page.locator("#camera-presets .preset-button", { hasText: name }).click();
  const data = creatorTrip(await saveProject(page));
  data.teams[0].image = null;
  data.video.camera.damping = 0;
  await page.click("#tab-route");
  return data;
}

/** Linear 4 s legs with no moves, waits or detours, a 1 s opening and ending; and the video's length. */
export function creatorDetourTrip(data: any) {
  const cs = JSON.parse(JSON.stringify(data));
  for (const l of cs.teams[0].legs) Object.assign(l, { keys: [], waits: [], cameraStops: [], duration: 4, hold: 0, autoDuration: false, easing: "linear" });
  Object.assign(cs.video, { intro: 1, outro: 1 });
  return { cs, total: 2 + 4 * cs.teams[0].legs.length };
}

/** Scrubs the open preview to a time (seconds) of a video `total` seconds long. */
export const scrubSeconds = (page: Page, seconds: number, total: number) =>
  page.evaluate((v) => { const s = document.querySelector("#scrubber") as HTMLInputElement; s.value = String(v); s.dispatchEvent(new Event("input")); }, Math.round((seconds / total) * 1000));

/** Frame rate and duration of a video file. */
export function videoInfo(path: string) {
  const out = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=avg_frame_rate,bit_rate:format=duration", "-of", "json", path], { encoding: "utf8" }));
  const [num, den] = out.streams[0].avg_frame_rate.split("/").map(Number);
  return { fps: num / den, seconds: Number(out.format.duration) };
}

/** One frame of a video at `at` seconds as a PNG, and the colours of some of its pixels (`x < 0` counts from the right). */
export async function pixelsAt(page: Page, video: string, at: number, spots: ([number, number] | "mid-top")[]) {
  const png = execFileSync("ffmpeg", ["-v", "error", "-y", "-ss", String(at), "-i", video, "-frames:v", "1", "-f", "image2pipe", "-vcodec", "png", "-"], { maxBuffer: 64 * 1024 * 1024 });
  return page.evaluate(async ([data, points]) => {
    const img = new Image();
    await new Promise((resolve) => { img.onload = resolve; img.src = `data:image/png;base64,${data}`; });
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    return (points as any[]).map((p) => {
      const [x, y] = p === "mid-top" ? [img.width >> 1, 40] : p;
      return Array.from(ctx.getImageData(x < 0 ? img.width + x : x, y < 0 ? img.height + y : y, 1, 1).data.slice(0, 3));
    });
  }, [png.toString("base64"), spots] as const);
}

export { openPreview };
