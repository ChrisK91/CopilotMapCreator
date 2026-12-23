import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "../fixtures";
import { fixedLegs, zoomAt } from "../camera";
import { closePreview, exportTimeout, exportTo, ffprobe, loadProject, MAGENTA_MARKER, openPreview, routeReady, saveProject, setBound, settle } from "../helpers";

const glyphs = readFileSync(fileURLToPath(new URL("../../fixtures/fonts/noto-sans-bold-0-255.pbf", import.meta.url)));

// Video camera: slider readouts, speed limit, opening hold, start view, still end, stop names clear of the marker, layer order.
test("camera view: readouts, start view, still end, stop names, layer order", async ({ app: page, context }, info) => {
  test.setTimeout(180_000);
  // Real glyphs for bold text (stop names), so the stop-name check below can see the names.
  await context.route("**/fonts/Noto*Bold/0-255.pbf", (r) => r.fulfill({ body: glyphs, contentType: "application/x-protobuf", headers: { "access-control-allow-origin": "*" } }));
  await page.locator("text=Start from the demo").click();
  await routeReady(page);
  await page.click("#tab-video");
  const section = page.locator("#camera-section");
  if (!(await section.evaluate((d: HTMLDetailsElement) => d.open))) await section.locator("summary").click();
  const slider = page.locator('input[data-bind="video.camera.offsetX"]');
  await slider.fill("-0.1");
  expect(await slider.evaluate((e) => (e.nextElementSibling as HTMLOutputElement).value)).toBe("10 % left");
  expect(await page.locator('input[data-bind="video.traveler.size"]').evaluate((e) => (e.nextElementSibling as HTMLOutputElement).value)).toBe("1.0×");
  await slider.fill("0");

  // Speed limit: the folded section says when the zoom is kept on fast legs.
  const data = fixedLegs(await saveProject(page));
  Object.assign(data.video, { intro: 0, outro: 0, headline: "", subtitle: "" });
  Object.assign(data.video.camera, { zoom: 12, maxSpeed: 480 });
  await loadProject(page, data);
  await setBound(page, "video.camera.maxSpeed", "0");
  await expect(section.locator(".summary-value")).toContainText("keeps zoom");

  // Opening and the start view: the frames are checked in tests/unit/view/camera-frames.test.ts; here only what the page says.
  data.video.camera.maxSpeed = 0;
  Object.assign(data.video, { intro: 2, introHold: 0.35, startView: null });
  const mine = JSON.parse(JSON.stringify(data));
  mine.video.startView = { name: "Your view", center: [47.0, 8.0], zoom: 9, pitch: 0, bearing: 90 };
  await loadProject(page, mine);
  await expect(page.locator("#ending-section .summary-value")).toContainText("on your view");
  await page.click("#tab-video");
  if (!(await page.locator("#ending-section").evaluate((d: HTMLDetailsElement) => d.open))) await page.locator("#ending-section > summary").click();
  await expect(page.locator("#start-view-set")).toBeEnabled();
  await expect(page.locator("#start-view-note")).toBeHidden();
  await setBound(page, "video.intro", 0);
  await expect(page.locator("#start-view-set")).toBeDisabled();
  await expect(page.locator("#start-view-note")).toBeVisible();
  await setBound(page, "video.intro", 2);
  // "Use the map's view": the zoom is raised from the map's size to the video frame's.
  await page.locator("#start-view-clear").click();
  await page.evaluate("document.querySelector('#start-view-set').click()");
  const got = (await saveProject(page)).video.startView;
  const boxSide = await page.evaluate(() => { const r = document.querySelector("#frame-box")!.getBoundingClientRect(); return Math.min(r.width, r.height); });
  const shown = Number((await page.innerText("#zoom-readout")).split("Zoom ")[1].split(" ")[0]);
  expect(got).not.toBeNull();
  expect(Math.abs(got.zoom - (shown + Math.log2(540 / boxSide))), `${JSON.stringify(got)} readout ${shown} box ${boxSide}`).toBeLessThan(0.15);
  await page.locator("#start-view-clear").click();
  await expect(page.locator("#start-view-name")).toHaveText("Whole trip");
  // What the ending shows: the map's view is taken as it is now; the seconds are automatic again with one click.
  await page.locator("#end-shows").selectOption({ label: "The map's view" });
  await expect(page.locator("#ending-section .summary-value")).toContainText("ending off");
  await page.locator("#ending-auto").click();
  await expect(page.locator("#ending-section .summary-value")).toContainText("ending 3 s (auto) on your view");
  const ends = (await saveProject(page)).video;
  expect([ends.outro, ends.endShows, ends.endView]).toEqual([null, "view", got]);
  await page.locator("#end-shows").selectOption({ label: "Automatic" });

  // The last frame stays as long as chosen.
  const short = { ...data, teams: [{ ...data.teams[0], stopIds: data.teams[0].stopIds.slice(0, 2), legs: data.teams[0].legs.slice(0, 1) }] };
  short.teams[0].legs[0].duration = 1;
  Object.assign(short.video, { intro: 0, outro: 0, endHold: 2, quality: 720 });
  await loadProject(page, short); await settle(page);
  await openPreview(page);
  const holdPath = await exportTo(page, info.outputPath("end-hold.mp4"), exportTimeout(3));
  await closePreview(page);
  expect(Math.abs(ffprobe(holdPath).duration - 3), "1 s of trip and 2 s of still end").toBeLessThan(0.1);

  // Stop names keep clear of the marker when it arrives (it covered the start of the name).
  const names = fixedLegs(data, 3, 3);
  names.teams[0].image = await page.evaluate(MAGENTA_MARKER);
  Object.assign(names.video, { intro: 0, outro: 0, legCaption: false, progressBar: false, credits: false, quality: 1080 });
  Object.assign(names.video.camera, { zoom: 7, maxSpeed: 0 });
  const still = async (on: boolean) => {
    names.video.stopNames = on;
    await loadProject(page, names);
    await openPreview(page); await page.click("#play-button");
    await zoomAt(page, 4.5, 6 * names.teams[0].legs.length);
    await settle(page);
    const dl = page.waitForEvent("download", { timeout: 20000 });
    await page.click("#still-button");
    const path = info.outputPath(`names-${on}.png`);
    await (await dl).saveAs(path);
    await closePreview(page);
    return readFileSync(path).toString("base64");
  };
  const withNames = await still(true), without = await still(false);
  // Measured from the picture; the marker's ring adds about 10 px around it (1080p), which used to cover the start of the name.
  const gap = await page.evaluate(async ([a, b]) => {
    const load = async (s: string) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${s}`)).blob());
      const c = new OffscreenCanvas(bmp.width, bmp.height); const g = c.getContext("2d")!; g.drawImage(bmp, 0, 0);
      return g.getImageData(0, 0, bmp.width, bmp.height);
    };
    const A = await load(a), B = await load(b), w = A.width, h = A.height;
    let left = w, right = -1, top = h, bottom = -1;
    for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
      const i = (y * w + x) * 4;
      if (A.data[i] === 255 && A.data[i + 1] === 0 && A.data[i + 2] === 255) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
    }
    if (right < 0) return null;
    const middle = (left + right) >> 1;
    for (let x = middle; x < Math.min(w, right + 400); x++) for (let y = top; y < bottom; y += 2) {
      const i = (y * w + x) * 4;
      const d = (Math.abs(A.data[i] - B.data[i]) + Math.abs(A.data[i + 1] - B.data[i + 1]) + Math.abs(A.data[i + 2] - B.data[i + 2])) / 3;
      if (d > 40) return x - right;
    }
    return null;
  }, [withNames, without]);
  expect(gap, "px between the marker's picture and the name").not.toBeNull();
  expect(gap!).toBeGreaterThanOrEqual(18);

  // Layer order: the route can lie over the map's place names.
  await page.click("#tab-style");
  const fine = page.locator("#fine-tune");
  if (!(await fine.evaluate((d: HTMLDetailsElement) => d.open))) await fine.locator("summary").click();
  const sw = page.locator('input[data-bind="theme.effects.routeOnTop"]');
  await expect(sw).toHaveCount(1);
  await expect(sw).not.toBeChecked();
});
