import { readFileSync } from "node:fs";
import { expect, test } from "../fixtures";
import { closePreview, countPixels, exportTimeout, ffprobe, mapSettled, openLeg, openPreview, openStop, routeReady, setBound, setMode, settle, solidPng, stageIdle, stopMenu, threeStops, scrubTo, openLegPanel, pickSegment, segmentValue } from "../helpers";

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

// Selection, map menu, shortcuts, leg details, undo, timeline, pictures, map styles, preview, still, MP4 export, saving.
test("editor: selection, menus, leg details, styles, preview, export and saving", async ({ app: page, fakes, context }, info) => {
  test.setTimeout(240_000);
  await threeStops(page);
  await setMode(page, 1, "Rail");
  await settle(page);
  await routeReady(page);

  // ---- One open at a time, map selection, the map menu, shortcuts ----
  await openLeg(page, 1); await openStop(page, 0);
  await expect(page.locator(".itinerary > .is-open")).toHaveCount(1);
  await expect(page.locator(".stop").nth(0)).toHaveClass(/is-open/);
  await page.locator(".maplibregl-marker.pin:not(.pin-other)").nth(2).click();
  await expect(page.locator(".stop").nth(2)).toHaveClass(/is-open/);
  await expect(page.locator(".pin.is-selected")).toHaveCount(1);
  await page.locator("#timeline .segment").nth(1).click();
  await expect(page.locator(".leg").nth(1)).toHaveClass(/is-open/);
  await expect(page.locator("#timeline .segment.is-selected")).toHaveCount(1);
  const mbox = (await page.locator("#editor-map").boundingBox())!;
  await page.mouse.click(mbox.x + 60, mbox.y + mbox.height - 90, { button: "right" });
  expect((await page.locator(".popover-item").allInnerTexts()).some((i) => i.includes("Add a stop here"))).toBe(true);
  await page.locator(".popover-item", { hasText: "Add a stop here" }).click();
  await expect(page.locator(".stop")).toHaveCount(4);
  await expect(page.locator(".stop-name").nth(3)).toHaveValue("Lakeside");
  expect(fakes.requests.some((u) => u.includes("/reverse"))).toBe(true);
  // Its name isn't an undo step of its own.
  await settle(page);
  await page.click("#undo-button");
  await expect(page.locator(".stop")).toHaveCount(3);
  await routeReady(page);
  await page.evaluate("document.activeElement && document.activeElement.blur()");
  await page.keyboard.press("Escape");
  const openOnes = () => page.evaluate("[...document.querySelectorAll('.itinerary > .is-open')].map(e => e.dataset.kind + e.dataset.index).join()");
  await page.keyboard.press("j");
  expect(await openOnes()).toBe("stop0");
  await page.keyboard.press("j");
  expect(await openOnes()).toBe("leg0");
  await page.keyboard.press("?");
  expect(await page.evaluate("document.querySelector('#shortcuts').open")).toBe(true);
  expect(await page.locator("#shortcuts kbd").count()).toBeGreaterThan(8);
  await page.keyboard.press("Escape");
  await page.keyboard.press("3");
  await expect(page.locator("#panel-video")).toBeVisible();
  await expect(page.locator("#frame-guide")).toBeVisible();
  await expect(page.locator("#frame-label")).toContainText("16:9");

  const creditsNote = page.locator("#credits-hint");
  await expect(creditsNote).toHaveCount(1);
  await expect(creditsNote).toBeHidden();
  await page.locator('input[data-bind="video.credits"]').uncheck();
  await expect(creditsNote).toBeVisible();
  expect(await creditsNote.evaluate((e) => e.previousElementSibling!.matches(".switches") && !!e.previousElementSibling!.querySelector('[data-bind="video.credits"]'))).toBe(true);
  expect(await page.evaluate("document.querySelector('[data-bind=\"video.quality\"]').value")).toBe("1080");
  await expect(page.locator("#panel-video .hint", { hasText: "On phones" })).toBeHidden();
  await page.click("#trip-check");
  await expect(page.locator(".popover")).toContainText("Map credits are off");
  await page.keyboard.press("Escape");
  await page.locator('input[data-bind="video.credits"]').check();
  await page.click("#tab-route");
  await expect(page.locator("#frame-guide")).toBeHidden();

  // ---- Leg details ----
  await openLegPanel(await openLeg(page, 0), "Camera");
  const details = page.locator(".leg").nth(0).locator(".leg-details");
  await expect(segmentValue(details, "View of this leg")).toHaveValue("auto");
  // The zoom reads like the other inherited values: muted, "Video (…)", until it is touched.
  const zoom = details.locator(".zoom-row");
  await expect(zoom.locator(".stepper-words")).toHaveText(/^Auto \(.+\)$/);
  await expect(zoom.locator(".is-inherited")).toHaveCount(1);
  await pickSegment(details, "View of this leg", "follow");
  await mapSettled(page); // opening the leg flies the map to it; copy its zoom once it has landed
  const mapZoom = Number((await page.innerText("#zoom-readout")).split(/\s+/)[1]);
  await details.locator("text=Use map zoom").click();
  const legZoom = Number(await details.locator('input[aria-label="Zoom"]').inputValue());
  // The readout is rounded to 0.1, the leg's zoom to half steps: they agree within a quarter step plus the rounding.
  expect(legZoom * 2, `leg ${legZoom}`).toBe(Math.round(legZoom * 2));
  expect(Math.abs(legZoom - mapZoom), `map ${mapZoom}, leg ${legZoom}`).toBeLessThanOrEqual(0.3);
  await details.locator('button[aria-label="Use the video\'s zoom"]').click();
  await expect(zoom.locator(".is-inherited")).toHaveCount(1);
  await zoom.locator('button[aria-label="More Zoom"]').click();
  await expect(zoom.locator(".stepper-words")).not.toContainText("Video");
  await expect(details.locator('button[aria-label="Use the video\'s zoom"]')).toBeVisible();
  await pickSegment(details, "View of this leg", "overview");
  await expect(details.locator("text=Use map zoom")).toBeHidden();
  // The pause sits beside the duration, above the fold.
  const pause = page.locator(".leg").nth(0).locator('.leg-info input[aria-label="Pause at end"]');
  await pause.fill("1"); await pause.blur();
  await expect(async () => {
    const s = page.locator("#timeline .segment").first();
    expect(await s.getAttribute("title")).toMatch(/pause 1\ss/);
    expect(await s.locator(".segment-hold").count()).toBeGreaterThan(0);
  }).toPass({ timeout: 5000 });
  const dur = page.locator(".leg-duration input").nth(0);
  const beforeDur = Number(await dur.inputValue());
  await page.locator(".leg-duration").nth(0).locator('button[aria-label^="More"]').click();
  expect(Number(await dur.inputValue())).toBe(beforeDur + 0.5);
  await settle(page);
  await page.click("#undo-button");
  await expect(page.locator(".leg-duration input").nth(0)).toHaveValue(String(beforeDur));
  await page.click("#redo-button");
  expect(Number(await page.locator(".leg-duration input").nth(0).inputValue())).toBe(beforeDur + 0.5);
  // Timeline: drag the first segment's edge to the right.
  const hb = (await page.locator(".segment-handle[data-handle=leg]").first().boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2); await page.mouse.down();
  await page.mouse.move(hb.x + 80, hb.y + hb.height / 2, { steps: 6 }); await page.mouse.up();
  expect(Number(await page.locator(".leg-duration input").nth(0).inputValue())).toBeGreaterThan(beforeDur + 1);
  // Marker picture for a stop.
  await openStop(page, 1);
  const chooser = page.waitForEvent("filechooser");
  await page.locator(".stop").nth(1).locator("text=Use a picture").click();
  await (await chooser).setFiles({ name: "me.png", mimeType: "image/png", buffer: solidPng(0x3a, 0x77, 0x33) });
  await page.waitForSelector(".pin-image");
  await expect(page.locator(".stop-badge-image")).toHaveCount(1);

  await page.click("#edit-button");
  const box = (await page.locator("#editor-map").boundingBox())!;
  await page.mouse.click(box.x + 140, box.y + box.height - 140);
  await expect(page.locator(".stop")).toHaveCount(4);
  await page.click("#edit-button");
  await settle(page);

  // ---- Style gallery ----
  await page.click("#tab-style");
  await expect(page.locator(".style-card")).toHaveCount(12);
  await expect(page.locator(".style-card svg")).toHaveCount(12);
  // Relief offers 3D terrain (styles don't carry it): one tap, and the offer is gone. Undo brings both back.
  const terrainHint = page.locator("#terrain-hint");
  await expect(terrainHint).toBeHidden();
  await page.locator('[data-style="relief"]').click();
  await settle(page);
  await terrainHint.locator("button").click();
  await expect(terrainHint).toBeHidden();
  await expect(page.locator("#zoom-readout")).toContainText("tilt 45°");
  await expect(page.locator('[data-style="relief"]')).toBeFocused();
  await expect(page.locator("#status")).toContainText("3D terrain is on");
  await settle(page);
  await page.locator("#status button").click();
  await expect(terrainHint).toBeVisible();
  await expect(page.locator('[data-style="relief"]')).toHaveAttribute("aria-checked", "true");
  // Satellite says once that its pictures have limits. Another street map under them keeps their settings.
  const satelliteHint = page.locator("#satellite-hint");
  await expect(satelliteHint).toBeHidden();
  await page.locator('[data-style="satellite"]').click();
  await expect(satelliteHint).toContainText("free service with limits");
  if (!(await page.locator("#fine-tune").evaluate((e) => (e as HTMLDetailsElement).open))) await page.click("#fine-tune summary");
  const satellite = page.locator('[data-layer="satellite"]');
  await satellite.locator(".layer-more").click();
  await satellite.locator(".until-zoom").fill("18");
  await expect(satellite.locator(".until-value").first()).toHaveText("never");
  await satellite.locator(".curve-chip").click();
  await page.locator(".curve-menu .popover-item", { hasText: "Steady" }).click();
  await page.locator("#street-map").selectOption("atlas");
  await expect(page.locator('[data-style="satellite"]')).toHaveAttribute("aria-checked", "true");
  await expect(page.locator('[data-layer="water"] .layer-color')).toHaveValue("#a9cfe8");
  await expect(satellite.locator(".until-value").first()).toHaveText("never");
  await expect(satellite.locator(".curve-chip")).toContainText("Steady");
  await page.locator('input[name="detail"][value="minimal"]').check({ force: true });
  await expect(satellite.locator(".layer-toggle input"), "the detail level leaves the pictures alone").toBeChecked();
  await page.click("#fine-tune summary");
  await page.locator('[data-style="pop"]').click();
  await expect(satelliteHint).toBeHidden();
  await expect(page.locator('[data-style="pop"]')).toHaveAttribute("aria-checked", "true");
  await page.locator('input[name="detail"][value="detailed"]').check({ force: true });
  await page.click("#fine-tune summary");
  await expect(page.locator('[data-layer="rail"] .layer-toggle input')).toBeChecked();
  await expect(page.locator('[data-layer="stationNames"] .layer-toggle input')).toBeChecked();
  await page.locator('input[name="detail"][value="minimal"]').check({ force: true });
  await expect(page.locator('[data-layer="rail"] .layer-toggle input')).not.toBeChecked();
  await expect(page.locator('[data-layer="roadsMajor"] .layer-toggle input')).not.toBeChecked();
  await page.locator('input[name="detail"][value="balanced"]').check({ force: true });
  await page.locator('[data-layer="streetNames"] .layer-toggle input').check();
  await page.locator('[data-layer="streetNames"] .zoom-ruler').evaluate((r: HTMLInputElement) => { r.value = "14.5"; r.dispatchEvent(new Event("input", { bubbles: true })); });
  await page.locator('[data-layer="rail"] .layer-toggle input').check();
  await expect(page.locator("#customized")).toBeVisible();
  await expect(page.locator('[data-layer="streetNames"] .zoom-value')).toHaveText("z14.5");
  await page.locator('[data-layer="streetNames"] .layer-more').click();
  await page.locator('[data-layer="streetNames"] .until-zoom').evaluate((r: HTMLInputElement) => { r.value = "17"; r.dispatchEvent(new Event("input", { bubbles: true })); });
  await expect(page.locator('[data-layer="streetNames"] .until-value')).toHaveText("z17");
  await page.locator('[data-layer="contours"] .layer-toggle input').check();
  await page.locator('[data-layer="contours"] .layer-more').click();
  await page.locator('[data-layer="contours"] select').selectOption("close");
  await page.locator('[data-layer="streetNames"]').locator("text=Zoom map here").click();
  await mapSettled(page); await settle(page);
  expect(Number((await page.innerText("#zoom-readout")).split(/\s+/)[1])).toBeGreaterThanOrEqual(15.5);
  await expect(page.locator('[data-layer="streetNames"]')).not.toHaveClass(/is-hidden-here/);
  await page.click("#fit-button"); await settle(page);
  await expect(page.locator('[data-layer="streetNames"]')).toHaveClass(/is-hidden-here/);
  await page.locator('input[name="language"][value="both"]').check({ force: true });
  page.once("dialog", (d) => d.accept("My Pop"));
  await page.locator("text=Save as my style").click();
  await expect(page.locator(".style-card", { hasText: "My Pop" })).toHaveCount(1);
  await expect(page.locator('[data-style="saved-0"]')).toHaveAttribute("aria-checked", "true");

  // Export the saved style, delete it, import the file again, and share it as a link.
  const styleDl = page.waitForEvent("download");
  await page.locator('[data-style="saved-0"]').locator("xpath=..").locator(".style-export").click();
  const dl = await styleDl;
  const stylePath = info.outputPath("style.json");
  await dl.saveAs(stylePath);
  const exported = JSON.parse(readFileSync(stylePath, "utf8"));
  expect(exported.format).toBe("waypoint-slop-style");
  expect(exported.name).toBe("My Pop");
  expect(exported.theme.layers.streetNames.minZoom).toBe(14.5);
  expect([exported.theme.layers.streetNames.until, exported.theme.layers.rail.until]).toEqual([17, null]);
  expect(exported.theme.layers.contours).toMatchObject({ show: true, spacing: "close" });
  expect(dl.suggestedFilename()).toBe("my-pop.waypoint-style.json");
  await page.locator('[data-style="saved-0"]').locator("xpath=..").locator(".style-delete").click();
  await page.locator('[data-style="atlas"]').click();
  let chooser2 = page.waitForEvent("filechooser");
  await page.locator("text=Import style").click();
  await (await chooser2).setFiles(stylePath);
  await page.waitForSelector('.style-card:has-text("My Pop")');
  await expect(page.locator('[data-style="saved-0"]')).toHaveAttribute("aria-checked", "true");
  await expect(page.locator('[data-layer="streetNames"] .zoom-value')).toHaveText("z14.5");
  chooser2 = page.waitForEvent("filechooser");
  await page.locator("text=Import style").click();
  await (await chooser2).setFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from('{"format":"waypoint-slop-project","version":3}') });
  await expect(page.locator("#status")).toContainText("not a Waypoint Slop style");
  await page.locator("text=Share style").click();
  await expect(page.locator("#status")).toContainText("copied");
  const styleLink = await page.evaluate("navigator.clipboard.readText()") as string;
  const other = await context.newPage();
  await other.goto(styleLink);
  await other.waitForSelector("#editor-map canvas", { state: "attached" });
  await other.click("#tab-style");
  await other.waitForFunction("!location.hash", undefined, { timeout: 8000 });
  await settle(other);
  expect(other.url()).not.toContain("#style=");
  await expect(other.locator('.style-card:has-text("My Pop")')).toHaveCount(1);
  await expect(other.locator('[data-style="saved-0"]')).toHaveAttribute("aria-checked", "true");
  await other.close();
  await settle(page);
  const blue = await countPixels(page, await page.locator("#editor-map").screenshot(), "b > 180 && r < 80 && g < 120");
  expect(blue, "route-coloured pixels").toBeGreaterThan(200);

  // ---- Video tab, pictures on the map ----
  await page.click("#tab-video");
  await page.locator('input[value="9:16"]').check({ force: true });
  await page.fill('input[data-bind="video.headline"]', "Race to Vienna");
  await page.fill('input[data-bind="video.subtitle"]', "Day 2 · Team blue");
  await page.selectOption('select[data-bind="video.quality"]', "720");
  await page.click("#tab-route");
  await page.locator("summary", { hasText: "Pictures on the map" }).click();
  const chooser3 = page.waitForEvent("filechooser");
  await page.locator("text=Add a picture to the map").click();
  await (await chooser3).setFiles({ name: "castle.png", mimeType: "image/png", buffer: solidPng(0xcc, 0x88, 0x44) });
  await page.waitForSelector(".map-picture");
  await page.locator(".picture input").first().fill("Castle"); await page.locator(".picture input").first().blur();
  await expect(page.locator(".map-picture")).toHaveCount(1);
  await expect(page.locator(".picture")).toHaveCount(1);

  // Short legs, opening and ending, so the export is quick.
  await setBound(page, "video.intro", 1); await setBound(page, "video.outro", 1); await setBound(page, "video.endHold", 0);
  await page.click("#tab-route");
  for (let i = 0; i < await page.locator(".leg").count(); i++) {
    await openLeg(page, i);
    const d = page.locator(".leg-duration input").first();
    await d.fill("1"); await d.blur();
  }

  await openPreview(page);
  expect(await page.evaluate("(() => { const s = document.querySelector('#stage'); return [s.style.width, s.style.height]; })()")).toEqual(["540px", "960px"]);
  if ((await page.getAttribute("#play-button", "aria-label")) === "Play") await page.click("#play-button");
  const v1 = Number(await page.inputValue("#scrubber"));
  await expect.poll(async () => Number(await page.inputValue("#scrubber")), { message: "preview plays" }).toBeGreaterThan(v1);
  await stageIdle(page, () => scrubTo(page, 450));

  const still = page.waitForEvent("download", { timeout: 30000 });
  await page.click("#still-button");
  const stillPath = info.outputPath("still.png");
  await (await still).saveAs(stillPath);
  const s = ffprobe(stillPath);
  expect([s.width, s.height]).toEqual([720, 1280]);

  const video = page.waitForEvent("download", { timeout: exportTimeout(6) });
  await page.click("#export-button");
  const mp4 = info.outputPath("video.mp4");
  await (await video).saveAs(mp4);
  const v = ffprobe(mp4);
  const expected = 6; // three 1 s legs, 1 s pause on leg 1, 1 s opening, 1 s ending
  expect([v.codec, v.width, v.height]).toEqual(["h264", 720, 1280]);
  expect(Math.abs(v.duration - expected), `${v.duration}s`).toBeLessThan(0.2);
  expect(v.frames).toBe(expected * 30);
  await expect(page.locator("#export-status")).toContainText("Done");

  // ---- Saving ----
  await closePreview(page);
  const save = page.waitForEvent("download");
  await page.click("#menu summary"); await page.click("#save-project");
  const projectPath = info.outputPath("project.json");
  await (await save).saveAs(projectPath);
  const saved = JSON.parse(readFileSync(projectPath, "utf8"));
  expect(saved.version).toBe(3);
  expect(saved.stops).toHaveLength(4);
  expect(saved.teams[0].legs[1].mode).toBe("rail");
  expect(saved.pictures).toHaveLength(1);
  expect(saved.pictures[0].label).toBe("Castle");
  expect(saved.theme.layers.streetNames.show).toBe(true);
  expect(saved.theme.layers.streetNames.minZoom).toBe(14.5);
  expect(saved.theme.labels.language).toBe("both");
  expect(saved.stops.filter((x: any) => x.image)).toHaveLength(1);
  await page.setInputFiles("#project-file", projectPath);
  await expect(page.locator(".stop")).toHaveCount(4);
  await expect(page.locator('input[data-bind="video.headline"]')).toHaveValue("Race to Vienna");
});
