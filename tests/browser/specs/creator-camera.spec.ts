import { readFileSync } from "node:fs";
import { expect, test } from "../fixtures";
import { creatorTrip, scrubSeconds } from "../creator";
import { closePreview, COMPUTER, COVERED, MAGENTA_MARKER, countPixels, loadProject, openLeg, openPreview, routeReady, saveProject, setBound, settle, stageIdle, stopMenu, openLegPanel, openItemCard, pickSegment } from "../helpers";

const cameraZoom = async (page: any) => Number((await page.innerText("#camera-zoom")).split("Zoom ")[1].split(" ")[0]);

// Creators: camera presets, zoom names, the frame guide's dot and look-ahead, camera moves on a leg and from the preview, the waits fold.
test("creator camera: presets, frame guide, moves, waits, looking away", async ({ app: page }, info) => {
  test.setTimeout(240_000);
  await page.locator("text=Start from the demo").click();
  await routeReady(page);
  expect(await page.innerText("#zoom-readout")).toContain("(");
  await page.click("#tab-video"); await page.setViewportSize({ width: 1000, height: 600 }); await settle(page);
  const box0 = await page.evaluate(() => { const r = document.querySelector("#frame-box")!.getBoundingClientRect(); return Math.min(r.width, r.height); });
  const shown0 = Number((await page.innerText("#zoom-readout")).split("Zoom ")[1].split(" ")[0]);
  await page.evaluate("document.querySelector('#camera-map-zoom').click()");
  const z0 = (await saveProject(page)).video.camera.zoom;
  expect(Math.log2(540 / box0)).toBeGreaterThan(0.4);
  expect(z0 * 2).toBe(Math.round(z0 * 2));
  expect(Math.abs(z0 - (shown0 + Math.log2(540 / box0))), `${z0} vs ${shown0} + log2(540/${box0})`).toBeLessThan(0.35);
  // Back to the automatic zoom of a new trip (the button is in the folded Camera section).
  await page.evaluate("document.querySelector('#camera-zoom-auto').click()"); await page.setViewportSize({ width: 1440, height: 900 }); await settle(page);
  expect((await saveProject(page)).video.camera.zoom).toBeNull();
  const presets = page.locator("#camera-presets .preset-button");
  await expect(presets).toHaveCount(4);
  await expect(presets.nth(0)).toBeVisible();
  const hint = await page.innerText("#camera-preset-hint");
  expect(hint).toContain("standard camera");
  expect(hint).not.toContain("Your own");
  await presets.filter({ hasText: "Chase cam" }).click();
  const statusNow = await page.innerText("#status");
  const statusBox = (await page.locator("#status").boundingBox())!;
  const statusSeen = await page.locator("#status").isVisible();
  let data = await saveProject(page);
  expect(data.video.view3d.mode).toBe("free");
  expect(data.video.view3d.turn).toBe("route");
  expect(data.video.camera.zoom).toBe(13);
  expect(statusSeen).toBe(true);
  expect(statusNow).toContain("Camera: Chase cam");
  expect(statusBox.y).toBeGreaterThanOrEqual(0); expect(statusBox.y).toBeLessThan(900);
  await expect(presets.filter({ hasText: "Chase cam" })).toHaveAttribute("aria-pressed", "true");
  await expect(presets.filter({ hasText: "Cinematic" })).toHaveAttribute("aria-pressed", "false");
  const section = page.locator("#camera-section");
  if (!(await section.evaluate((d: HTMLDetailsElement) => d.open))) await section.locator("summary").click();
  expect(await section.locator("output.stepper-words").first().innerText()).toBe("District");
  await expect(page.locator("#camera-angle-value")).toContainText("turns with the route");
  await page.click("#camera-angle-open"); await settle(page);
  await expect(page.locator("#panel-style")).toBeVisible();
  expect(await page.locator("#style-panel details.view3d").evaluate((d: HTMLDetailsElement) => d.open)).toBe(true);
  await page.click("#tab-video");
  await presets.filter({ hasText: "Close follow" }).click();
  await expect(page.locator("#camera-angle-value")).toContainText("flat");
  await expect(page.locator("#camera-preset-hint")).toBeHidden();

  // The frame guide shows where a following camera keeps the marker, and its look-ahead.
  await setBound(page, "video.camera.offsetX", "-0.2"); await setBound(page, "video.camera.lookAhead", "0.15");
  // The dot slides to its place (a CSS transition).
  await page.waitForFunction(() => { const f = document.querySelector("#frame-box")!.getBoundingClientRect(), m = document.querySelector("#frame-marker")!.getBoundingClientRect(); return Math.abs((m.left - f.left) / f.width - 0.3) < 0.01; }, undefined, { timeout: 15000 });
  const g = await page.evaluate(() => {
    const f = document.querySelector("#frame-box")!.getBoundingClientRect();
    return { w: f.width, l: f.left, mx: document.querySelector("#frame-marker")!.getBoundingClientRect().left, ahead: document.querySelector("#frame-ahead")!.getBoundingClientRect().width, hidden: (document.querySelector("#frame-marker") as HTMLElement).hidden };
  });
  expect(g.hidden).toBe(false);
  expect(Math.abs((g.mx - g.l) / g.w - 0.3)).toBeLessThan(0.02);
  expect(Math.abs(g.ahead / g.w - 0.3)).toBeLessThan(0.03);
  expect(await page.locator("#camera-presets [aria-pressed=true]").count()).toBe(0);
  await expect(page.locator("#camera-preset-hint")).toContainText("Your own");
  await setBound(page, "video.camera.offsetX", "-0.3"); await setBound(page, "video.camera.lookAhead", "0.25");
  const edge = page.locator("#camera-edge-warning");
  await expect(edge).toBeVisible();
  await expect(edge).toContainText("left");
  await expect(page.locator("#frame-ahead")).toHaveClass(/is-out/);
  await page.click("#camera-center");
  await expect(edge).toBeHidden();
  expect((await page.locator("#frame-ahead").getAttribute("class")) ?? "").not.toContain("is-out");
  await section.locator("summary").click();
  await page.waitForFunction("document.querySelector('#frame-marker').hidden");

  // Camera moves along a leg.
  await page.click("#tab-route");
  let leg = await openLeg(page, 0);
  await openLegPanel(leg, "Camera");
  const moves = leg.locator(".camera-moves");
  const addMove = moves.getByRole("button", { name: "Add a camera move" });
  await expect(moves).toBeVisible();
  await expect(moves.locator(".item-card")).toHaveCount(0);
  await addMove.click();
  const key = moves.locator(".camera-key");
  await key.locator("input[type=checkbox]").first().check();
  data = await saveProject(page);
  let keys = data.teams[0].legs[0].keys;
  await expect(key).toHaveCount(1);
  expect(keys).toHaveLength(1);
  expect(keys[0].at).toBe(0.5);
  expect(keys[0].zoom).not.toBeNull();
  await expect(moves.locator(".card-title")).toHaveText("Move 1 · 50 %");
  await expect(moves.locator(".card-detail")).toContainText(`zoom ${keys[0].zoom} (`);
  // A card stays as it was left when the leg is closed and opened again.
  const isOpen = () => moves.locator(".item-card > details").first().evaluate((d: HTMLDetailsElement) => d.open);
  await leg.locator(".leg-summary").click();
  leg = await openLeg(page, 0);
  expect(await isOpen()).toBe(true);
  await openLegPanel(leg, "Camera");
  await moves.locator("summary").first().click();
  await leg.locator(".leg-summary").click();
  leg = await openLeg(page, 0);
  expect(await isOpen()).toBe(false);
  await openLegPanel(leg, "Camera");
  await addMove.click();
  keys = (await saveProject(page)).teams[0].legs[0].keys;
  expect(keys).toHaveLength(2);
  expect(keys[0].at).not.toBe(keys[1].at);
  const flag = (await leg.locator(".leg-pill-moves").innerText()) + " | " + (await leg.locator(".leg-said").textContent());
  expect(flag.startsWith("2 |"), flag).toBe(true);
  expect(flag).toContain("2 camera moves");
  expect(flag).not.toContain("🎥");
  const ticks = page.locator("#timeline .move-tick");
  await expect(ticks).toHaveCount(2);
  expect((await ticks.first().getAttribute("aria-label")) ?? "").toMatch(/^Camera move 1/);
  await pickSegment(leg, "View of this leg", "overview");
  const note = leg.locator("p.hint", { hasText: "camera moves" });
  await expect(note).toBeVisible();
  await expect(moves).toBeHidden();
  expect(await note.innerText()).toContain("follows the marker");
  await pickSegment(leg, "View of this leg", "auto");

  // Waits along a leg: none by default; adding one carries the camera moves over to the leg's time.
  await openLegPanel(leg, "Timing");
  let waits = leg.locator(".leg-waits");
  await expect(waits).toBeVisible();
  await expect(waits.locator(".item-card")).toHaveCount(0);
  await waits.locator("text=Add a wait").click();
  let saved = (await saveProject(page)).teams[0].legs;
  expect(saved[0].waits).toEqual([{ at: 0.5, seconds: 2, note: "" }]);
  await expect(waits.locator("summary")).toContainText("Wait 1 · 50 %2 s");
  expect(saved[0].keys.map((k: any) => k.at)).not.toEqual(keys.map((k: any) => k.at));
  await openLegPanel(leg, "Camera");
  await expect(moves.locator(".card-title").first()).toContainText("of the time");
  await openItemCard(moves);
  await expect(moves.locator(".moves-in-time").first()).toBeVisible();
  await expect(page.locator("#timeline .wait-mark")).toHaveCount(1);
  await openLegPanel(leg, "Timing");
  await openItemCard(waits);
  await waits.locator('button[aria-label="More How long wait 1 is"]').click();
  await expect(waits.locator(".card-detail")).toHaveText("2.5 s");
  await waits.locator('button[aria-label="Less How long wait 1 is"]').click();
  const caption = waits.locator('input[aria-label="Caption of wait 1"]');
  await caption.fill("  Lunch in Lyon  "); await caption.dispatchEvent("change");
  const noted = (await saveProject(page)).teams[0].legs[0].waits;
  expect(noted).toEqual([{ at: 0.5, seconds: 2, note: "Lunch in Lyon" }]);
  expect(await caption.inputValue()).toBe("  Lunch in Lyon  ");
  expect(await caption.getAttribute("maxlength")).toBe("60");
  await waits.locator('button[aria-label="Remove wait 1"]').click();
  saved = (await saveProject(page)).teams[0].legs;
  expect(saved[0].waits).toEqual([]);
  await expect(waits.locator(".item-card")).toHaveCount(0);
  expect(saved[0].keys.every((k: any, i: number) => Math.abs(k.at - keys[i].at) < 0.025)).toBe(true);
  // Legs joined at a bend point keep their waits in step (shares of the whole run).
  await stopMenu(page, 1, "Hide marker");
  leg = await openLeg(page, 0);
  await openLegPanel(leg, "Timing");
  waits = leg.locator(".leg-waits");
  await waits.locator("text=Add a wait").click();
  saved = (await saveProject(page)).teams[0].legs;
  expect(saved[0].waits).toEqual([{ at: 0.5, seconds: 2, note: "" }]);
  expect(saved[1].waits).toEqual(saved[0].waits);
  await stopMenu(page, 1, "Show marker");

  // The camera follows its moves: zoom out halfway, then look at a place far away (the marker leaves the frame).
  creatorTrip(data);
  const first = data.teams[0].legs[0];
  const total = 4 * data.teams[0].legs.length;
  // A camera move added in the preview, at the moment on screen, with its zoom changed live: the Moment bar, where
  // the preview covers the editor (on a computer "Add at …" and the cards do it: closeup.spec.ts).
  first.keys = [];
  await loadProject(page, data);
  await page.setViewportSize(COVERED);
  await openPreview(page); await page.click("#play-button");
  await scrubSeconds(page, 2.0, total);
  await page.locator("#player").press("m");
  const bar = page.locator("#move-bar");
  const addHere = bar.getByRole("button", { name: "Camera move", exact: true });
  await expect(bar).toBeVisible();
  await expect(addHere).toBeVisible();
  expect((await bar.locator(".moment-head").innerText()).toLowerCase()).toContain("leg 1 ·");
  // The tool is "Moment" (it does more than camera moves), filled while its bar is open.
  const mb = page.locator("#move-button");
  await expect(mb).toHaveAttribute("aria-label", "This moment");
  expect((await mb.getAttribute("title")) ?? "").toMatch(/^This moment:/);
  await expect(mb).toHaveAttribute("aria-expanded", "true");
  expect(await mb.evaluate((b) => getComputedStyle(b).backgroundColor !== getComputedStyle(document.querySelector("#still-button")!).backgroundColor)).toBe(true);
  const zoomBefore = await cameraZoom(page);
  await addHere.click();
  await expect(bar).toContainText("Move 1");
  const zoomAdded = await cameraZoom(page);
  expect(Math.abs(zoomAdded - zoomBefore), `${zoomBefore} → ${zoomAdded}`).toBeLessThan(0.3);
  for (let i = 0; i < 4; i++) await bar.locator('button[aria-label="Less Zoom of move 1"]').click();
  await expect.poll(() => cameraZoom(page), { message: "changing its zoom shows at once" }).toBeLessThan(zoomAdded - 1);
  // "Looks here" takes the view on screen as the place to look at; "Follows marker" gives it back.
  await bar.getByText("Looks here", { exact: true }).click();
  await expect(bar).toContainText("looks at this view");
  await bar.getByText("Follows marker", { exact: true }).click();
  await expect(bar).not.toContainText("looks at");
  await bar.getByRole("button", { name: "Use this view" }).click();
  await expect(bar.getByRole("button", { name: "Use this view" })).toBeVisible();
  // Takes: the move's own length, and where it sits around its point.
  await bar.locator("details.stop-more > summary").click();
  const takes = bar.locator('input[aria-label="How long move 1 takes"]');
  await expect(bar.getByText("Ends here", { exact: true })).toBeHidden();
  // "auto" is shown whole: the box was sized before the word was set and showed "a".
  expect(await takes.evaluate((i: HTMLInputElement) => { const c = document.createElement("canvas").getContext("2d")!; c.font = getComputedStyle(i).font; return i.clientWidth - c.measureText(i.placeholder).width; })).toBeGreaterThanOrEqual(-1);
  await takes.fill("2"); await takes.press("Tab");
  await expect(bar.getByText("Ends here", { exact: true })).toBeVisible();
  // The leg's camera motion is a chip in the card too; "Play this move" plays up to it and pauses.
  const motion = bar.locator(".curve-chip");
  await expect(motion).toContainText("Video");
  await motion.click();
  await page.getByRole("menuitemradio", { name: /Gentle/ }).click();
  await expect(motion).toContainText("Gentle");
  await bar.getByRole("button", { name: "Play this move" }).click();
  await expect(page.locator("#play-button")).toHaveAttribute("aria-label", "Pause");
  await expect(page.locator("#play-button")).toHaveAttribute("aria-label", "Play", { timeout: 8000 });
  if (!(await bar.isVisible())) await page.click("#move-button");
  await closePreview(page);
  keys = (await saveProject(page)).teams[0].legs[0].keys;
  expect(keys).toHaveLength(1);
  expect(keys[0].at).toBeGreaterThan(0.2); expect(keys[0].at).toBeLessThan(0.8);
  expect(keys[0].zoom).not.toBeNull();
  expect(keys[0]).toMatchObject({ seconds: 2, anchor: "end" });
  expect(keys[0].zoom).toBeLessThanOrEqual(zoomBefore - 1.5);
  await expect(page.locator("#timeline .move-tick")).toHaveCount(1);
  await openPreview(page); await page.click("#play-button");
  await scrubSeconds(page, 2.0, total);
  if (!(await bar.isVisible())) await page.click("#move-button");
  await bar.getByRole("button", { name: "Remove move 1" }).click();
  await expect(addHere).toBeVisible();
  await closePreview(page);
  await page.setViewportSize(COMPUTER);

  // Looking at a place far away lets the marker leave the frame.
  data.teams[0].image = await page.evaluate(MAGENTA_MARKER);
  first.keys = [{ at: 0.3, zoom: null, angle: null, look: { name: "Far away", lat: 40.0, lng: 0.0 } }];
  await loadProject(page, data);
  const pinkAt = async (seconds: number) => {
    await openPreview(page); await page.click("#play-button");
    await stageIdle(page, () => scrubSeconds(page, seconds, total), 20000);
    await settle(page);
    const dl = page.waitForEvent("download", { timeout: 20000 });
    await page.click("#still-button");
    const path = info.outputPath(`creator-look-${seconds}.png`);
    await (await dl).saveAs(path);
    await closePreview(page);
    return countPixels(page, readFileSync(path), "r === 255 && g === 0 && b === 255");
  };
  const before = await pinkAt(0.4), looking = await pinkAt(3.5);
  expect(before, "marker pixels before").toBeGreaterThan(0);
  expect(looking, "marker pixels while looking away (looking at a place lets the marker leave the frame)").toBe(0);
});
