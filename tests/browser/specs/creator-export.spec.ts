import { expect, test } from "../fixtures";
import { creatorDetourTrip, creatorStart, pixelsAt, scrubSeconds, videoInfo } from "../creator";
import { closePreview, exportTimeout, exportTo, loadProject, openPreview, setBound } from "../helpers";

// Creators: folded summaries, 25 fps, high quality, green-screen video without text, in and out points, frame steps.
test("summaries, 25 fps export of a stretch on key green, frame steps", async ({ app: page }, info) => {
  const data = await creatorStart(page);
  const first = data.teams[0].legs[0];
  const { cs } = creatorDetourTrip(data);

  // Folded summaries tell the truth: whole legs have no off-centre or look-ahead; no ending, no distance card.
  const sm = JSON.parse(JSON.stringify(cs));
  Object.assign(sm.video.camera, { mode: "overview", lookAhead: 0.2, offsetX: 0.1, offsetY: 0.1 });
  Object.assign(sm.video, { outro: 0, stats: true });
  await loadProject(page, sm);
  await page.click("#tab-video");
  await expect(page.locator('[data-summary="camera"]')).toHaveText("Whole legs");
  await expect(page.locator('[data-summary="ending"]')).not.toContainText("distance card");
  sm.video.outro = 3;
  await loadProject(page, sm);
  await page.click("#tab-video");
  await expect(page.locator('[data-summary="ending"]')).toContainText("distance card");

  // Export options: 25 fps, high quality, route and markers on green, no text.
  first.keys = [];
  data.teams[0].stopIds = data.teams[0].stopIds.slice(0, 3);
  data.teams[0].legs = data.teams[0].legs.slice(0, 2);
  for (const l of data.teams[0].legs) l.duration = 2;
  data.teams[0].image = null;
  Object.assign(data.video, { fps: 25, bitrate: "high", layers: "key", headline: "Should not show", legCaption: true, progressBar: true, endHold: 0 });
  await loadProject(page, data);
  await page.click("#tab-video");
  const summary = await page.locator("#export-section .summary-value").innerText();
  for (const w of ["25 fps", "editing", "key colour"]) expect(summary).toContain(w);
  const hint = page.locator("#layers-hint");
  await expect(hint).toBeVisible();
  await expect(hint).toContainText("key colour");
  await openPreview(page);
  await expect(page.locator("#export-status")).toContainText("25 fps");
  const optionLine = () => page.evaluate(() => { const e = document.querySelector("#layers-option-hint") as HTMLElement | null; return e && !e.hidden ? e.textContent : null; });
  const keyed = await optionLine();
  await setBound(page, "video.layers", "all");
  const everything = await optionLine();
  await setBound(page, "video.layers", "key");
  expect(keyed).toContain("key colour");
  expect(keyed).not.toContain("Text only");
  expect(everything).toBeNull();

  // In and out points: export only a stretch (one export checks the stretch, 25 fps and the key colour).
  await scrubSeconds(page, 1, 4);
  await page.locator("#player").press("i");
  await scrubSeconds(page, 2.5, 4);
  await page.locator("#player").press("o");
  const range = await page.innerText("#range-text");
  expect(range).not.toContain("1:01.0");
  expect(range).toContain("0:01.0 – 0:02.5");
  await expect(page.locator("#export-button")).toHaveText("Export range");
  await expect(page.locator("#export-status")).toContainText("0:01.0–0:02.5");
  const download = page.waitForEvent("download", { timeout: exportTimeout(1.5, 25) });
  await page.click("#export-button");
  // While it renders nothing can be edited or undone, and a change that comes anyway doesn't reach the video.
  await expect(page.locator("#export-status")).toContainText("Rendering");
  const locked = () => page.evaluate(() => ["#timeline", ".panel", ".topbar"].map((s) => (document.querySelector(s) as HTMLElement).inert).concat((document.querySelector("#view-map") as HTMLInputElement).disabled));
  expect(await locked()).toEqual([true, true, true, true]);
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Escape");
  expect(await page.locator('[data-bind="video.layers"]').first().inputValue(), "Ctrl+Z waits for the export").toBe("key");
  await setBound(page, "video.layers", "all");
  const dl = await download;
  const file = info.outputPath("creator-key.mp4");
  await dl.saveAs(file);
  const { fps, seconds } = videoInfo(file);
  expect(Math.abs(fps - 25), `${fps} fps`).toBeLessThan(0.01);
  expect(Math.abs(seconds - 1.5)).toBeLessThan(0.1);
  expect(dl.suggestedFilename()).toContain("1.0s-2.5s");
  // The second point is inside the title card, which the change made while rendering would show.
  const corners = await pixelsAt(page, file, 1.4, [[30, 30], [60, 60], [-30, 30], [30, -30], "mid-top"]);
  for (const [r, g, b] of corners) {
    expect(Math.abs(r - 0), `route and markers on keying green, without the title or other cards: ${JSON.stringify(corners)}`).toBeLessThan(25);
    expect(Math.abs(g - 177)).toBeLessThan(25);
    expect(Math.abs(b - 64)).toBeLessThan(25);
  }
  await expect.poll(locked, { message: "the editor is back" }).toEqual([false, false, false, false]);
  await page.click("#clear-range");
  await expect(page.locator("#export-button")).toHaveText("Export MP4");

  // Frame stepping: , and . move exactly one frame (1/25 s), Shift one second.
  const at = async () => Number(await page.locator("#scrubber").getAttribute("data-time"));
  await scrubSeconds(page, 1.013, 4);
  await page.locator("#range-button").focus();
  await page.keyboard.press(".");
  const firstStep = await at();
  expect(Math.abs(firstStep * 25 - Math.round(firstStep * 25))).toBeLessThan(1e-6);
  expect(firstStep).toBeGreaterThan(1.0);
  await page.keyboard.press(".");
  expect(Math.abs((await at()) - firstStep - 0.04)).toBeLessThan(1e-6);
  await page.keyboard.press(",");
  await page.keyboard.press(",");
  expect(Math.abs((await at()) - (firstStep - 0.04))).toBeLessThan(1e-6);
  await page.keyboard.press("Shift+.");
  expect(Math.abs((await at()) - (firstStep - 0.04) - 1.0)).toBeLessThan(1e-6);
  await page.locator("#scrubber").focus();
  const before = await at();
  await page.keyboard.press("ArrowRight"); // one frame, not 1/1000 of the video
  expect(Math.abs((await at()) - before - 0.04)).toBeLessThan(1e-6);
  await page.locator("#range-button").focus();
  await page.keyboard.press("i");
  const from = Number(await page.getAttribute("#range-bar", "data-from"));
  expect(Math.abs(from * 25 - Math.round(from * 25))).toBeLessThan(1e-6);
  await page.click("#clear-range");
  await scrubSeconds(page, 3.99, 4);
  await page.locator("#scrubber").focus();
  for (let i = 0; i < 10; i += 1) await page.keyboard.press("ArrowRight");
  const end = await at();
  await page.keyboard.press("ArrowRight");
  expect(await at()).toBe(end);
  expect(Math.abs(end * 25 - Math.round(end * 25))).toBeLessThan(1e-6);
  expect(end).toBeLessThanOrEqual(4.0);
  for (let i = 0; i < 300; i += 1) await page.keyboard.press("ArrowLeft");
  expect(await at()).toBe(0);
  await closePreview(page);
});
