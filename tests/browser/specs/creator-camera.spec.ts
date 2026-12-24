import { readFileSync } from "node:fs";
import { expect, test } from "../fixtures";
import { creatorStart, creatorTrip, scrubSeconds } from "../creator";
import { addHere, closePreview, COMPUTER, COVERED, MAGENTA_MARKER, countPixels, loadProject, openLeg, openPreview, routeReady, saveProject, setBound, settle, stageIdle, stopMenu, openLegPanel, openItemCard, pickSegment } from "../helpers";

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
  // A camera move added in the preview, at the moment on screen, with its zoom changed live: "Add" and the card
  // under the bar, where the preview covers the editor (on a computer: closeup.spec.ts).
  first.keys = [];
  await loadProject(page, data);
  await page.setViewportSize(COVERED);
  await openPreview(page); await page.click("#play-button");
  await scrubSeconds(page, 2.0, total);
  await page.locator("#player").press("m");
  const bar = page.locator("#phone-card");
  const menu = page.locator(".popover-add");
  await expect(menu).toBeVisible();
  expect((await menu.innerText()).toLowerCase()).toContain("leg 1 ·");
  const zoomBefore = await cameraZoom(page);
  await menu.getByRole("menuitem", { name: /^Camera move/ }).click();
  await expect(bar).toContainText("Move 1");
  const zoomAdded = await cameraZoom(page);
  expect(Math.abs(zoomAdded - zoomBefore), `${zoomBefore} → ${zoomAdded}`).toBeLessThan(0.3);
  for (let i = 0; i < 4; i++) await bar.locator('button[aria-label="Less Zoom of move 1"]').click();
  await expect.poll(() => cameraZoom(page), { message: "changing its zoom shows at once" }).toBeLessThan(zoomAdded - 1);
  await bar.locator(".phone-more > summary").click();
  // "Looks here" takes the view on screen as the place to look at; "Follows marker" gives it back.
  await bar.getByText("Looks here", { exact: true }).click();
  await expect(bar).toContainText("looks at this view");
  await bar.getByText("Follows marker", { exact: true }).click();
  await expect(bar).not.toContainText("looks at");
  await bar.getByRole("button", { name: "Use this view" }).click();
  await expect(bar.getByRole("button", { name: "Use this view" })).toBeVisible();
  // Takes: the move's own length, and where it sits around its point (three choices on one line, over the card's width).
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
  await bar.getByRole("button", { name: "Play this" }).click();
  await expect(page.locator("#play-button")).toHaveAttribute("aria-label", "Pause");
  await expect(page.locator("#play-button")).toHaveAttribute("aria-label", "Play", { timeout: 8000 });
  await expect(bar, "the card stays while it plays").toBeVisible();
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
  await page.locator("#timeline .move-tick").click();
  await bar.getByRole("button", { name: "Remove move 1" }).click();
  await expect(bar).toBeHidden();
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

// A flight and then a short drive: zoom in on arrival, with the pause it needs, and what the speed limit makes of a zoom.
test("zoom on arrival: a pause comes along, one Undo takes both back; too fast for the zoom", async ({ app: page }) => {
  await creatorStart(page);
  const trip = await saveProject(page);
  Object.assign(trip.video, { intro: 0, outro: 0 });
  Object.assign(trip.video.camera, { mode: "follow", zoom: null, maxSpeed: 480 });
  trip.stops = trip.stops.slice(0, 3);
  [[50, 8.5], [25.2, 55.3], [25.25, 55.4]].forEach(([lat, lng], i) => Object.assign(trip.stops[i], { lat, lng, showMarker: true }));
  const team = trip.teams[0];
  trip.teams = [team];
  team.stopIds = trip.stops.map((stop: any) => stop.id);
  const plain = { hold: 0, keys: [], waits: [], cameraStops: [], shot: null, event: "", autoDuration: false, zoom: null, camera: "auto", blend: null, track: null };
  team.legs = [{ ...team.legs[0], ...plain, mode: "flight", duration: 8 }, { ...team.legs[0], ...plain, mode: "flight", duration: 4, zoom: 11 }];
  await loadProject(page, trip);
  await openLeg(page, 0);
  await openLegPanel(page.locator(".leg").nth(0), "Camera");
  const leg = page.locator(".leg.is-open");
  const arrival = leg.locator(".zoom-change");
  const box = arrival.getByLabel("Zoom on arrival").first();
  await box.check();
  await settle(page);
  // The next leg's zoom, over 3 s, and 2 s to see it.
  const saved = async () => (await saveProject(page)).teams[0].legs[0];
  await expect(page.locator("#status")).toContainText("Added a pause of 2 s");
  await expect(page.locator("#status").getByRole("button", { name: "Undo" })).toBeVisible();
  expect(await saved()).toMatchObject({ hold: 2, keys: [{ at: 1, zoom: 11, seconds: 3, anchor: "end" }] });
  await expect(leg.locator(".camera-key")).toContainText("on arrival");
  await expect(arrival.locator(".speed-note")).toBeHidden();
  await expect(leg.locator(".leg-more-value")).toContainText("zoom 11 on arrival");
  await expect(leg.locator('.drawer-tab[data-tab="Camera"]')).toHaveClass(/has-own/);
  // Turned off, the pause that came along goes too; a camera step after arriving keeps what it needs itself (more while it zooms out from the arrival).
  await box.uncheck();
  await expect(page.locator("#status")).toContainText("The pause of 2 s is gone too");
  expect(await saved()).toMatchObject({ hold: 0, keys: [] });
  await box.check();
  await leg.locator(".shot-field").getByText("Whole trip").click();
  await expect(page.locator("#status")).toContainText("The pause is now 5 s");
  await box.uncheck();
  await expect(page.locator("#status")).toContainText("The pause is now 3 s.");
  expect(await saved()).toMatchObject({ hold: 3, keys: [], shot: { kind: "trip" } });

  // From a pause of 1 s; one Undo takes the zoom and the pause back.
  await loadProject(page, { ...trip, teams: [{ ...team, legs: [{ ...team.legs[0], hold: 1 }, team.legs[1]] }] });
  await openLeg(page, 0);
  await openLegPanel(page.locator(".leg").nth(0), "Camera");
  await box.check();
  await expect(page.locator("#status")).toContainText("The pause is now 2 s");
  await settle(page);
  await page.click("#undo-button");
  await settle(page);
  expect(await saved()).toMatchObject({ hold: 1, keys: [] });

  // Without a pause it says how long one it needs: 2 s, however long the move on of a long leg is; an own one's seconds.
  for (const [moveOn, words] of [[null, "pause 2 s or more."], [3.5, "pause 3.5 s or more, or let it move on in less time."]] as const) {
    await loadProject(page, { ...trip, teams: [{ ...team, legs: [{ ...team.legs[0], duration: 17.3, moveOn, keys: [{ at: 1, zoom: 11, angle: null, look: null, seconds: 3, anchor: "end" }] }, team.legs[1]] }] });
    await openLeg(page, 0);
    await openLegPanel(page.locator(".leg").nth(0), "Camera");
    await expect(arrival.locator(":scope > .hint").first()).toHaveText(`The camera moves on before it is all there: ${words}`);
  }

  // A zoom of 10 all the way is too fast, and says what shows instead.
  await loadProject(page, { ...trip, teams: [{ ...team, legs: [{ ...team.legs[0], zoom: 10 }, team.legs[1]] }] });
  await openLeg(page, 0);
  await openLegPanel(page.locator(".leg").nth(0), "Camera");
  const note = leg.locator(".speed-note").first();
  await expect(note).toContainText(/Too fast for zoom 10: shows [3-7]/);
  await note.getByRole("button", { name: "Keep my zoom for all legs" }).click();
  await settle(page);
  await expect(leg.locator(".speed-note:visible")).toHaveCount(0);
  expect((await saveProject(page)).video.camera.maxSpeed).toBe(0);

  // Into a close leg the zoom comes to rest in the pause: nothing to warn of, in the zoom's row or its move's card. On a
  // phone what was added is said under the settings, with Undo in reach; a flat video says how a circle can turn.
  await page.setViewportSize({ width: 390, height: 844 });
  await loadProject(page, { ...trip, teams: [{ ...team, legs: [team.legs[0], { ...team.legs[1], mode: "road", duration: 20, zoom: 12.5 }] }] });
  await openLeg(page, 0);
  await openLegPanel(page.locator(".leg").nth(0), "Camera");
  await expect(page.locator("#status"), "what was said before the settings opened").toBeHidden();
  await box.check();
  await settle(page);
  await expect(leg.locator(".speed-note:visible")).toHaveCount(0);
  await expect(leg.locator(".camera-key .card-warn:visible")).toHaveCount(0);
  await expect(page.locator("#status")).toContainText("Added a pause of 2 s");
  const inReach = () => page.locator("#status button").evaluate((button) => { const { x, y, width, height } = button.getBoundingClientRect(); return document.elementFromPoint(x + width / 2, y + height / 2) === button; });
  await expect.poll(inReach).toBe(true);
  // The settings end above it.
  const [settings, said] = await Promise.all([leg.locator(".leg-drawer").boundingBox(), page.locator("#status").boundingBox()]);
  expect(settings!.y + settings!.height).toBeLessThanOrEqual(said!.y + 1);
  expect(await saved()).toMatchObject({ keys: [{ at: 1, zoom: 12.5 }] });
  await pickSegment(leg, "Camera after arriving", "orbit");
  await leg.locator(".shot-field").getByRole("button", { name: "Switch to Tilted" }).click();
  await settle(page);
  expect((await saveProject(page)).video.view3d.mode).toBe("tilt");
  await expect(leg.locator(".shot-field")).toContainText("The camera circles the stop");
  await page.setViewportSize(COMPUTER);

  // "Zoom in" during a pause of 4 s: it is over before the camera moves on, so the pause gets longer.
  await loadProject(page, { ...trip, teams: [{ ...team, legs: [{ ...team.legs[0], hold: 4 }, team.legs[1]] }] });
  await openPreview(page);
  await page.click("#play-button");
  await scrubSeconds(page, 9, 16);
  await addHere(page, /Zoom in/);
  await expect(page.locator("#status")).toContainText("The pause is now 5.5 s");
  await settle(page);
  await closePreview(page);
  expect(await saved()).toMatchObject({ hold: 5.5, cameraStops: [{ at: 1, hold: 2, view: { look: "marker" } }] });
});

test("moving on to the next leg: automatic, own start and curve, back; moves too close together spread with one tap", async ({ app: page }) => {
  await creatorStart(page);
  const trip = await saveProject(page);
  Object.assign(trip.video, { intro: 0, outro: 0 });
  Object.assign(trip.video.view3d, { mode: "free" });
  Object.assign(trip.video.camera, { mode: "follow", zoom: 8, maxSpeed: 0 });
  const team = trip.teams[0];
  trip.teams = [team];
  const move = (at: number, bearing: number) => ({ at, zoom: null, angle: { pitch: 50, bearing }, look: null });
  Object.assign(team.legs[0], { duration: 4, autoDuration: false, easing: "linear", hold: 0, zoom: 12, keys: [], waits: [], cameraStops: [], shot: null });
  Object.assign(team.legs[1], { duration: 6, autoDuration: false, easing: "linear", hold: 0, zoom: 6, keys: [move(0.5, 0), move(0.55, 150)], waits: [], cameraStops: [], shot: null });
  await loadProject(page, trip);
  const saved = async (i: number) => (await saveProject(page)).teams[0].legs[i];
  const undo = async () => { await page.click("#undo-button"); await settle(page); };

  let leg = await openLeg(page, 0);
  await openLegPanel(leg, "Camera");
  const on = leg.locator(".move-on");
  const takes = on.getByLabel("Seconds in which the camera moves on to the next leg", { exact: true });
  await expect(takes).toHaveValue("1.5");
  await expect(on).toContainText("auto");
  await expect(on.locator(".move-on-words")).toHaveText(/^Starts 1\.5\s*s before the marker arrives, at 6[23]\s*% of the leg\.$/);
  await on.getByRole("button", { name: /^More Seconds/ }).click();
  await expect(takes).toHaveValue("2");
  await expect(on.locator(".move-on-words")).toContainText("Starts 2");
  await on.locator(".curve-chip").click();
  await page.getByRole("menuitemradio", { name: /Snappy/ }).click();
  await expect(leg.locator(".leg-more-value")).toContainText("moves on in 2 s");
  expect(await saved(0)).toMatchObject({ moveOn: 2, moveOnCurve: "snappy" });
  // Too short: it says so, with the way back. With a pause the same number counts from when the marker sets off again.
  await takes.fill("0.5"); await takes.press("Enter");
  await expect(on.locator(".stepper-words")).toHaveText("");
  await expect(on.locator(".hint-warn")).toContainText(/Zooms [456](\.\d)?\s*levels in 0\.5\s*s: very fast/);
  await on.getByRole("button", { name: "Make it automatic" }).click();
  await expect(on.locator(".hint-warn")).toBeHidden();
  await expect(takes).toHaveValue("1.5");
  expect((await saved(0)).moveOn).toBeNull();
  await undo();
  expect((await saved(0)).moveOn).toBe(0.5);

  // The note is on the second move's card; one tap spreads them, one Undo takes it back.
  leg = await openLeg(page, 1);
  await openLegPanel(leg, "Camera");
  await openItemCard(leg.locator(".camera-moves"), 1);
  const haste = leg.locator(".move-haste:visible");
  await expect(haste).toHaveCount(1);
  await expect(haste).toContainText(/Turns 150°\s*in 0\.3\s*s: very fast/);
  await haste.getByRole("button", { name: "Spread the moves" }).click();
  await expect(haste).toHaveCount(0);
  await expect(page.locator("#status")).toContainText("Spread the camera moves");
  await settle(page);
  expect((await saved(1)).keys[1].at).toBeGreaterThan(0.7);
  await undo();
  expect((await saved(1)).keys.map((key: any) => key.at)).toEqual([0.5, 0.55]);
  // Where the preview covers the editor, the move's card under it says the same.
  await page.setViewportSize(COVERED);
  await openPreview(page);
  await page.locator("#timeline .tl-cluster").click();
  const card = page.locator("#phone-card");
  await card.getByRole("button", { name: "Next item" }).click();
  await card.getByRole("button", { name: "Spread the moves" }).click();
  await expect(card.locator(".move-haste")).toBeHidden();
  await settle(page);
  await closePreview(page);
  expect((await saved(1)).keys[1].at).toBeGreaterThan(0.7);
});
