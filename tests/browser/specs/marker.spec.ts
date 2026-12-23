import { expect, test } from "../fixtures";
import { closePreview, differingPixels, loadProject, MAGENTA_MARKER, openPreview, routeReady, saveProject, settle, stageIdle } from "../helpers";

test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });

/** The marker's place on the overlay at each scrubber step (frame pixels), by finding the magenta picture. */
const markerPath = (page: import("@playwright/test").Page, start: number, end: number, count = 1) => page.evaluate(([start, end, count]) => {
  const canvas = document.querySelector("#stage canvas.stage-overlay") as HTMLCanvasElement;
  const scrubber = document.querySelector("#scrubber") as HTMLInputElement;
  const probe = document.createElement("canvas");
  const ctx = probe.getContext("2d", { willReadFrequently: true })!;
  const out: ([number, number] | null)[] = [];
  for (let v = start; v <= end; v += count) {
    scrubber.value = String(v);
    scrubber.dispatchEvent(new Event("input"));
    probe.width = canvas.width / 2;
    probe.height = canvas.height / 2;
    ctx.drawImage(canvas, 0, 0, probe.width, probe.height);
    const d = ctx.getImageData(0, 0, probe.width, probe.height).data;
    let sx = 0, sy = 0, c = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] < 80 && d[i + 2] > 200) { const p = i / 4; sx += p % probe.width; sy += Math.floor(p / probe.width); c++; }
    const scale = (2 * 960) / canvas.width;
    out.push(c ? [(sx / c) * scale, (sy / c) * scale] : null);
  }
  return out;
}, [start, end, count] as const);

function steadiness(track: ([number, number] | null)[]) {
  const seen = track.filter((q): q is [number, number] => !!q);
  const moves = seen.slice(1).map((b, i) => Math.hypot(b[0] - seen[i][0], b[1] - seen[i][1]));
  return { seen: seen.length, count: track.length, most: moves.length ? Math.max(...moves) : 0 };
}

test("at zoom 15 the marker stays in view and steady in the preview", async ({ app: page }) => {
  await page.locator("text=Start from the demo").click();
  await routeReady(page);
  const data = await saveProject(page);
  data.teams[0].image = await page.evaluate(MAGENTA_MARKER);
  for (const leg of data.teams[0].legs) Object.assign(leg, { camera: "follow", zoom: 15, duration: 10, autoDuration: false });
  // The caption shows the picture too, which would count as the marker.
  Object.assign(data.video, { headline: "", subtitle: "", legCaption: false });
  await loadProject(page, data);
  await openPreview(page);
  await page.click("#play-button");
  await stageIdle(page, () => page.locator("#scrubber").fill("150"));
  await page.click("#play-button");
  // 60 animation frames of the playing preview.
  const track = await page.evaluate(() => new Promise<([number, number] | null)[]>((resolve) => {
    const canvas = document.querySelector("#stage canvas.stage-overlay") as HTMLCanvasElement;
    const probe = document.createElement("canvas");
    const ctx = probe.getContext("2d", { willReadFrequently: true })!;
    const out: ([number, number] | null)[] = [];
    let n = 0;
    const tick = () => {
      probe.width = canvas.width / 4;
      probe.height = canvas.height / 4;
      ctx.drawImage(canvas, 0, 0, probe.width, probe.height);
      const d = ctx.getImageData(0, 0, probe.width, probe.height).data;
      let sx = 0, sy = 0, c = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] < 80 && d[i + 2] > 200) { const p = i / 4; sx += p % probe.width; sy += Math.floor(p / probe.width); c++; }
      out.push(c ? [(sx / c) * 4, (sy / c) * 4] : null);
      if (++n < 60) requestAnimationFrame(tick); else resolve(out);
    };
    requestAnimationFrame(tick);
  }));
  const { seen, count, most } = steadiness(track);
  expect(seen, "frames with the marker").toBe(count);
  expect(most, "largest move between frames (px)").toBeLessThan(20);
});

// Reopening the preview must show the same map as a fresh page: no frozen copy of an emoji marker left by the
// restyle, and the travelled route drawn up to the marker.
test("reopening the preview leaves no frozen marker and draws the travelled route", async ({ app: page }) => {
  await page.locator("text=Start from the demo").click();
  await routeReady(page);
  if (!(await page.evaluate("document.getElementById('team-settings').open"))) await page.locator(".team-more summary").click();
  const mark = page.locator(".mark-input");
  await mark.fill("🦊");
  await mark.blur();
  await settle(page);
  const mapOnly = async (at: string) => {
    await openPreview(page);
    await stageIdle(page, () => page.locator("#scrubber").fill(at));
    await page.addStyleTag({ content: "#stage canvas.stage-overlay { opacity: 0 }" });
    const shot = await page.locator("#stage").screenshot();
    await closePreview(page);
    return shot;
  };
  await mapOnly("500");
  const again = await mapOnly("520");
  await page.reload();
  await page.locator("#editor-map canvas").waitFor({ state: "attached" });
  await routeReady(page);
  const fresh = await mapOnly("520");
  expect(await differingPixels(page, again, fresh), "pixels that differ from a fresh page").toBeLessThan(50);
});

// Camera moves keep the marker on screen and steady: the opening flight down to a close zoom, and a change of leg
// with look-ahead, a marker offset and a new zoom.
test("the opening flight and a new leg keep the marker on screen and steady", async ({ app: page }) => {
  await page.locator("text=Start from the demo").click();
  await routeReady(page);
  const data = await saveProject(page);
  data.teams[0].image = await page.evaluate(MAGENTA_MARKER);
  // The caption shows the picture too, which would count as the marker.
  Object.assign(data.video, { headline: "", subtitle: "", legCaption: false, intro: 2 });
  Object.assign(data.video.camera, { mode: "follow", zoom: 11, lookAhead: 0.25, offsetY: 0.15 });
  data.teams[0].legs.forEach((leg: any, i: number) => Object.assign(leg, { camera: "auto", zoom: i === 0 ? 11 : i % 2 ? 8 : 6, duration: 4, hold: 0, autoDuration: false }));
  await loadProject(page, data);
  await openPreview(page);
  await page.click("#play-button");
  const total = 2 + 4 * data.teams[0].legs.length + (data.video.outro ?? 3);
  const step = (seconds: number) => Math.round((seconds / total) * 1000);
  const opening = steadiness(await markerPath(page, step(0.5), step(1.95)));
  expect(opening.seen, "frames with the marker").toBe(opening.count);
  expect(opening.most, "opening flight: largest move (px)").toBeLessThan(40);
  const leg = steadiness(await markerPath(page, step(8.5), step(11.5)));
  expect(leg.seen).toBe(leg.count);
  expect(leg.most, "new leg: largest move (px)").toBeLessThan(40);

  // Flying over the date line on the flat map, the camera is on the other side of it first.
  await closePreview(page);
  data.video.view = "flat";
  [[34.4, 135.2], [37.8, -122.4]].forEach(([lat, lng], i) => Object.assign(data.stops.find((stop: any) => stop.id === data.teams[0].stopIds[i]), { lat, lng }));
  Object.assign(data.teams[0].legs[0], { mode: "flight", zoom: 3, via: [] });
  await loadProject(page, data);
  await openPreview(page);
  await page.click("#play-button");
  const crossing = steadiness(await markerPath(page, step(2.5), step(5.5)));
  expect(crossing.seen, "over the date line: frames with the marker").toBe(crossing.count);
});
