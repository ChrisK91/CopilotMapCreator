import type { Page } from "@playwright/test";

/** Every leg the same length, with the video's camera. */
export function fixedLegs(data: any, seconds = 4, hold = 0) {
  for (const team of data.teams) for (const leg of team.legs) Object.assign(leg, { duration: seconds, hold, autoDuration: false, camera: "auto", zoom: null });
  return data;
}

/** The camera zoom the preview shows at a time (the preview must be open). */
export async function zoomAt(page: Page, seconds: number, total: number) {
  await page.evaluate((v) => { const s = document.querySelector("#scrubber") as HTMLInputElement; s.value = String(v); s.dispatchEvent(new Event("input")); }, Math.round((seconds / total) * 1000));
  return Number((await page.innerText("#camera-zoom")).split("Zoom ")[1].split(" ")[0]);
}

export type CameraFrame = { lat: number; lng: number; zoom: number; bearing: number; marker: [number, number] | null };

/** The camera of each frame: scrubs the preview to each time and reads the stage's camera. */
export async function cameraSample(page: Page, times: number[], total: number): Promise<CameraFrame[]> {
  const rows: string[] = await page.evaluate((vs) => vs.map((v) => {
    const s = document.querySelector("#scrubber") as HTMLInputElement; s.value = String(v); s.dispatchEvent(new Event("input"));
    const st = (document.querySelector("#stage") as HTMLElement).dataset;
    return [st.center, Number(st.zoom), Number(st.bearing), st.markerAt || ""].join("|");
  }), times.map((t) => Math.round((t / total) * 1000)));
  return rows.map((row) => {
    const [c, z, b, m] = row.split("|");
    const [lat, lng] = c.split(",").map(Number);
    return { lat, lng, zoom: Number(z), bearing: Number(b), marker: m ? (m.split(",").map(Number) as [number, number]) : null };
  });
}

/** How far the camera's centre moved between two frames, in frame pixels at their zoom. */
export function framePx(a: CameraFrame, b: CameraFrame) {
  const z = (a.zoom + b.zoom) / 2, scale = 512 * 2 ** z;
  const y = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  return Math.hypot(((b.lng - a.lng) / 360) * scale, ((y(b.lat) - y(a.lat)) / (2 * Math.PI)) * scale) + Math.abs(b.zoom - a.zoom) * 200;
}

/** Steps much larger than both neighbours (a cut, not a flight). */
export function frameJumps(frames: CameraFrame[]) {
  const steps = frames.slice(1).map((b, i) => framePx(frames[i], b));
  return steps.flatMap((s, i) => (i > 0 && i < steps.length - 1 && s > 3 * Math.max(steps[i - 1], steps[i + 1]) + 3 ? [[i, Math.round(s)]] : []));
}
