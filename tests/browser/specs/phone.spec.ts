import { expect, test } from "../fixtures";
import { addStop, loadProject, openLeg, routeReady, saveProject, setBound, setMode, settle, stageIdle, openLegPanel, pickSegment } from "../helpers";
import { FITS, SELECT_FITS } from "../layout";

// Phone layout: sheet, tabs, menu above the sheet, full-screen preview, the leg row's pills.
test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test("sheet, tabs, menu, preview and notes on a phone", async ({ app: page }) => {
  for (const [i, name] of ["paris", "berlin", "prague"].entries()) await addStop(page, name, i + 1);
  await routeReady(page);
  await setMode(page, 0, "Flight", true);
  await settle(page);
  expect(await page.evaluate("document.documentElement.scrollWidth <= window.innerWidth"), "no sideways scrolling").toBe(true);

  // The steps to a video are badges on the tabs; every tab's name fits, at 390 px and on a 360 px phone.
  const tabFit = () => page.evaluate(() => ({
    clipped: Array.from(document.querySelectorAll(".tab")).filter((t) => t.scrollWidth > t.clientWidth + 1).map((t) => t.id),
    numbers: Array.from(document.querySelectorAll(".tab .tab-step")).filter((b) => b.getBoundingClientRect().width > 10).length,
    badges: document.querySelectorAll(".tab .tab-step").length,
    page: document.documentElement.scrollWidth > innerWidth,
  }));
  const at390 = await tabFit();
  await page.setViewportSize({ width: 360, height: 780 });
  const at360 = await tabFit();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(at390).toMatchObject({ badges: 3, numbers: 3, clipped: [], page: false });
  expect(at360).toMatchObject({ numbers: 1, clipped: [], page: false }); // only the next step keeps its number
  await expect(page.locator("#timeline")).toBeVisible();

  const sheet = await page.locator(".panel").boundingBox();
  const map = await page.locator("#editor-map").boundingBox();
  expect(await page.evaluate("document.querySelector('.app').dataset.sheet")).toBe("half");
  expect(map!.height).toBeGreaterThan(250);
  expect(sheet!.y).toBeGreaterThan(380);
  const hb = (await page.locator("#sheet-handle").boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + 10);
  await page.mouse.down();
  await page.mouse.move(hb.x + hb.width / 2, hb.y + 320, { steps: 8 });
  await page.mouse.up();
  await settle(page);
  expect(await page.evaluate("document.querySelector('.app').dataset.sheet")).toBe("peek");
  expect((await page.locator("#editor-map").boundingBox())!.height).toBeGreaterThan(map!.height + 200);
  await page.locator("#sheet-handle").tap();
  await settle(page);

  // Choosing Detail, Place names or Projection must not slide the sheet away.
  await page.locator("#tab-style").tap();
  await page.evaluate("document.querySelector('#panel-style').scrollTop = 1000");
  const top = (await page.locator(".panel").boundingBox())!.y;
  const moved: number[] = [];
  for (const [name, value] of [["detail", "minimal"], ["language", "both"], ["view", "globe"], ["view", "flat"]]) {
    await page.locator(`input[name="${name}"][value="${value}"] + span`).tap();
    await page.evaluate(`document.querySelector('input[name="${name}"][value="${value}"]').scrollIntoView({block: 'nearest'})`);
    moved.push(Math.round((await page.locator(".panel").boundingBox())!.y - top));
  }
  await page.locator("#tab-video").tap();
  await setBound(page, "video.quality", 1080);
  await expect(page.locator("#phone-quality-hint")).toBeVisible();
  await setBound(page, "video.quality", 720);
  await expect(page.locator("#phone-quality-hint")).toBeHidden();

  // A folded section's value that is too long for its title's line goes whole to the next line.
  await setBound(page, "video.outro", 3);
  await setBound(page, "video.endHold", 2);
  const fold = await page.evaluate(() => {
    const v = document.querySelector("#ending-section .summary-value") as HTMLElement, t = document.querySelector("#ending-section .summary-title") as HTMLElement;
    const parts = Array.from(v.querySelectorAll(".summary-part"));
    return { clipped: v.scrollWidth > v.clientWidth + 1, parts: parts.length, split: parts.filter((p) => p.getClientRects().length > 1).map((p) => p.textContent), below: v.getBoundingClientRect().top > t.getBoundingClientRect().bottom - 2, text: v.textContent };
  });
  expect(fold).toMatchObject({ clipped: false, split: [], below: true });
  expect(fold.parts).toBeGreaterThanOrEqual(4);
  expect(fold.text).toContain("last frame 2 s");
  await page.evaluate("document.getElementById('route-section').open = true");
  await page.evaluate("document.querySelector('#panel-video').scrollTop = 5000");
  await page.locator('input[name="ahead"][value="hide"] + span').tap();
  await page.evaluate("document.querySelector('input[name=\"ahead\"][value=\"hide\"]').scrollIntoView({block: 'nearest'})");
  moved.push(Math.round((await page.locator(".panel").boundingBox())!.y - top));
  await page.locator('input[name="ahead"][value="faint"] + span').tap();
  expect(moved, "Phone: Detail, Place names, Projection and 'Draw as it goes' keep the sheet in place").toEqual([0, 0, 0, 0, 0]);

  // The ⋯ menu opens above the editor sheet (Save is reachable).
  await page.locator("#tab-route").tap();
  await page.locator("#menu summary").tap();
  const save = (await page.locator("#save-project").boundingBox())!;
  expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.id, [save.x + 20, save.y + save.height / 2])).toBe("save-project");
  await page.keyboard.press("Escape");
  if (await page.evaluate("document.querySelector('#menu').open")) await page.locator("#menu summary").tap();
  expect(await page.evaluate("document.querySelector('.app').dataset.sheet")).toBe("half");
  await page.locator(".maplibregl-marker.pin").nth(1).tap();
  await settle(page);
  await expect(page.locator(".stop.is-open")).toBeVisible();

  // Preview: the video and its dock fill the screen, 9:16 uses most of it, exports at 720p, controls reachable.
  await page.tap("#tab-video");
  await page.locator('input[value="9:16"]').check({ force: true });
  await page.tap("#preview-button");
  await settle(page);
  expect(await page.evaluate(() => { const r = document.querySelector(".map-area")!.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })).toEqual([0, 0, 390, 844]);
  expect((await page.locator("#stage").boundingBox())!.height).toBeGreaterThan(600);
  await stageIdle(page, () => page.locator("#scrubber").fill("500"));
  // The timeline is the position slider: 44 px tall, a tap or drag anywhere on it seeks, and no leg opens behind the video.
  const behindIt = () => page.evaluate(() => [document.querySelector(".stop.is-open, .leg.is-open")?.className, document.querySelector("#tab-video")!.getAttribute("aria-selected")]);
  const behind = await behindIt();
  const track = (await page.locator("#timeline .timeline-row.is-active .timeline-track").boundingBox())!;
  expect(track.height).toBeGreaterThanOrEqual(44);
  const total = await page.evaluate(() => { const [m, s] = document.querySelector("#time")!.textContent!.split("/")[1].split(":").map(Number); return m * 60 + s; });
  await page.touchscreen.tap(track.x + track.width * 0.75, track.y + track.height / 2);
  expect(Math.abs(Number(await page.getAttribute("#scrubber", "data-time")) - 0.75 * total)).toBeLessThan(0.02 * total + 0.6);
  expect(await behindIt()).toEqual(behind);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && (document.querySelector(".panel") as HTMLElement).inert)).toBe(true);
  expect(await page.evaluate("document.querySelector('select[data-bind=\"video.quality\"]').value")).toBe("720");
  await expect(page.locator("#export-button")).toBeVisible();
  await expect(page.locator("#view-map")).toBeHidden();
  await page.locator("#close-player").tap();
  await expect(page.locator("#player")).toBeHidden();
  await expect(page.locator("#play-button")).toBeHidden();
  expect(await page.evaluate(() => (document.querySelector(".panel") as HTMLElement).inert)).toBe(false);
});

// A phone on its side is wider than 760 px, but low: its preview covers the editor all the same.
test("preview on its side: finger sizes, a press on a leg's end only seeks, a dropped file never replaces the app", async ({ app: page }) => {
  await page.locator("text=Start from the demo").tap();
  await routeReady(page);
  const data = await saveProject(page);
  data.teams.push({ ...JSON.parse(JSON.stringify(data.teams[0])), id: "blue", name: "Team Blue" });
  data.video.cuts = [data.teams[0].stopIds[2]];
  await loadProject(page, data);
  await settle(page);
  await page.setViewportSize({ width: 844, height: 390 });
  await page.locator("#preview-button").click();
  await settle(page);
  await page.click("#play-button");
  await expect(page.locator("#view-map")).toBeHidden();
  await expect(page.locator("#close-player")).toBeVisible();
  const small = await page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>("#dock :is(button, select), #dock .timeline-row.is-active .timeline-track"))
    .filter((e) => e.offsetParent && e.getBoundingClientRect().height < 44).map((e) => e.id || e.className));
  expect(small).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector("#dock")!.scrollWidth <= innerWidth && document.querySelector("#dock")!.getBoundingClientRect().bottom <= innerHeight)).toBe(true);
  expect((await page.locator("#player-screen").boundingBox())!.height).toBeGreaterThan(180);

  // Where the first leg's length handle is on a computer: the drag seeks, the leg keeps its automatic seconds.
  const legs = async () => (await saveProject(page)).teams[0].legs.map((leg: any) => [leg.duration, leg.autoDuration]);
  const first = (await page.locator("#timeline .segment").first().boundingBox())!;
  const x = first.x + first.width - 3;
  await page.mouse.move(x, first.y + first.height / 2);
  await page.mouse.down();
  await page.mouse.move(x + 60, first.y + first.height / 2, { steps: 5 });
  await page.mouse.up();
  const plane = (await page.locator("#timeline-plane").boundingBox())!;
  expect(Math.abs(Number(await page.locator("#scrubber").inputValue()) - (1000 * (x + 60 - plane.x)) / plane.width)).toBeLessThan(5);
  await expect(page.locator("#timeline.is-dragging")).toHaveCount(0);
  const dropped = await page.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File(["x"], "photo.jpg", { type: "image/jpeg" }));
    return ["dragover", "drop"].map((type) => !document.body.dispatchEvent(new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true })));
  });
  expect(dropped, "the browser doesn't open the file").toEqual([true, true]);
  await page.locator("#close-player").click();
  expect((await legs()).every(([, auto]: [number, boolean]) => auto)).toBe(true);
});

// Closed leg rows say what each leg has: up to three pills ("+n" for the rest), all of it in words for screen readers;
// the open leg's "All settings" says what the leg sets itself, on its own line.
test.describe("leg rows", () => {
  test.use({ deviceScaleFactor: 1 });
  test("pills on a closed row, words for screen readers, the fold's value", async ({ app: page }) => {
    await page.locator("text=Start from the demo").tap();
    await routeReady(page);
    const demo = await saveProject(page);
    const legs = demo.teams[0].legs;
    Object.assign(legs[0], { mode: "flight", hold: 3, event: "Challenge", autoDuration: false, duration: 12.5,
      keys: [{ at: 0.3, zoom: 8, angle: null, look: null }, { at: 0.7, zoom: 6, angle: null, look: null }],
      waits: [{ at: 0.5, seconds: 2, caption: "" }],
      cameraStops: [{ at: 0.4, hold: 2, flyIn: 1, flyOut: 1, view: { look: "marker", zoomBy: 2 } }, { at: 0.8, hold: 2, flyIn: 1, flyOut: 1, view: { look: "marker", zoomBy: 2 } }] });
    Object.assign(legs[1], { hold: 2 });
    Object.assign(demo.video.view3d, { mode: "free", pitch: 50, bearing: 0 });
    await loadProject(page, demo, 15000);
    const row = page.locator(".leg").nth(0);
    const pills = (await row.locator(".leg-pill").allInnerTexts()).map((p) => p.replace(/\u00a0/g, " "));
    expect(pills).toEqual(["3 s", "2", "+2"]);
    expect(await row.locator(".leg-said").textContent()).toBe("Pause 3 s at the end, 2 camera detours, 2 camera moves, 1 wait.");
    await expect(row.locator(".leg-flag")).toHaveAttribute("aria-hidden", "true");
    expect(await row.locator(".leg-summary").getAttribute("aria-describedby")).toBe(await row.locator(".leg-said").getAttribute("id"));
    expect(await page.locator(".leg").nth(1).locator(".leg-pill").allInnerTexts()).toEqual(["2 s"]);
    const overflowing = await page.evaluate(() => Array.from(document.querySelectorAll(".leg-summary")).filter((s) => s.scrollWidth > s.clientWidth + 1 || Array.from(s.children).some((c) => c.getBoundingClientRect().right > s.getBoundingClientRect().right + 1)).length);
    expect(overflowing).toBe(0);
    expect(await page.evaluate("document.documentElement.scrollWidth <= innerWidth")).toBe(true);

    const leg = await openLeg(page, 1);
    const first = await leg.locator(".leg-more-value").innerText();
    // The drawer is a page over the sheet (with a Back button); no option of its selects is clipped on a phone
    // (the inherited ones say "Video (…)"), on any tab.
    await openLegPanel(leg);
    for (const tab of ["Look", "Camera", "Timing"]) {
      await leg.locator(`.drawer-tab[data-tab="${tab}"]`).tap();
      expect(await leg.locator(".leg-details select:visible").evaluateAll(SELECT_FITS), tab).toEqual([]);
      expect(await leg.locator(".leg-details .segmented:visible, .leg-details .segmented:visible span").evaluateAll(FITS), tab).toEqual([]);
      expect(await leg.locator(".leg-details").evaluateAll(FITS), tab).toEqual([]);
    }
    // The map stays in view above the drawer, and its zoom and angle can be taken for the leg.
    await openLegPanel(leg, "Camera");
    const mapBox = (await page.locator("#editor-map").boundingBox())!;
    expect(mapBox.height, "map above the drawer").toBeGreaterThan(150);
    expect((await leg.locator(".leg-drawer").boundingBox())!.y).toBeGreaterThanOrEqual(mapBox.y + mapBox.height - 1);
    await leg.locator('button[aria-label="Less Zoom"]').tap();
    await leg.getByRole("button", { name: "Use map zoom" }).tap();
    const shown = Number((await page.innerText("#zoom-readout")).split(/\s+/)[1]);
    // The video frame is larger than the phone's map, so the same view is a higher zoom there.
    const taken = Number(await leg.locator('input[aria-label="Zoom"]').inputValue());
    expect(taken, `map ${shown}`).toBeGreaterThan(shown);
    expect(taken, `map ${shown}`).toBeLessThan(shown + 2.5);
    await leg.locator('button[aria-label="Use the video\'s zoom"]').tap();
    await leg.locator('select[aria-label="Camera angle of this leg"]').selectOption("own");
    await leg.locator('button[aria-label="Less Tilt of this leg"]').tap();
    await expect(leg.locator('input[aria-label="Tilt of this leg"]')).toHaveValue("45");
    await page.locator("#editor-map canvas").focus();
    await page.keyboard.press("Shift+ArrowUp");
    await leg.getByRole("button", { name: "Use the map's angle" }).tap();
    await expect(leg.locator('input[aria-label="Tilt of this leg"]')).not.toHaveValue("45");
    await leg.locator('.inherit-field button[aria-label="Use the video\'s setting"]:visible').tap();
    // The sheet's handle stays free above it, and the drawer grows with the sheet.
    const drawer = leg.locator(".leg-drawer");
    const half = (await drawer.boundingBox())!.height;
    await page.locator("#sheet-handle").tap();
    await expect.poll(async () => (await drawer.boundingBox())!.height).toBeGreaterThan(half + 100);
    await page.locator("#sheet-handle").tap();
    await expect.poll(async () => (await drawer.boundingBox())!.height).toBeCloseTo(half, 0);
    await leg.locator('.drawer-tab[data-tab="Look"]').tap();
    await pickSegment(leg, "Line", "dashed");
    await settle(page);
    await leg.locator(".drawer-back").tap();
    await expect(leg.locator(".leg-drawer")).toBeHidden();
    const pause = leg.locator('.leg-info input[aria-label="Pause at end"]');
    await pause.fill("0");
    await pause.dispatchEvent("change");
    await settle(page);
    await expect(page.locator(".leg").nth(1).locator(".leg-pill")).toHaveCount(0); // a changed pause redraws the row in place
    const offset = await page.evaluate(() => { const v = document.querySelector(".leg.is-open .leg-more-value") as HTMLElement | null; return v ? v.getBoundingClientRect().top - v.parentElement!.getClientRects()[0].top : 0; });
    expect(first).toBe("video settings");
    await expect(leg.locator(".leg-more-value")).toHaveText("dashed line");
    expect(offset, "on its own line").toBeGreaterThan(8);
  });
});

// Phones turn and tilt the map with two fingers and have no zoom or tilt buttons: the compass appears only while the map is turned or tilted, and puts it back.
test("compass shows only while the map is turned, and resets it", async ({ app: page }) => {
  await page.locator("text=Start from the demo").tap();
  await routeReady(page);
  const compass = page.locator("#editor-map .maplibregl-ctrl-compass");
  await expect(compass).toBeHidden();
  await expect(page.locator("#editor-map .maplibregl-ctrl-zoom-in")).toBeHidden();
  await page.locator("#editor-map canvas").focus();
  await page.keyboard.press("Shift+ArrowRight");
  await expect(compass).toBeVisible({ timeout: 5000 });
  await compass.tap();
  await expect(compass).toBeHidden({ timeout: 5000 });
});
