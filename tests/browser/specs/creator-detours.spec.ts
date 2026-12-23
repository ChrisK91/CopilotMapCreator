import { expect, test } from "../fixtures";
import { creatorDetourTrip, creatorStart, creatorTrip, scrubSeconds } from "../creator";
import { FITS, PLAYER_BAR_FITS, SAME_LINE, UNIT_GAP, inkOffset } from "../layout";
import { addHere, closePreview, COMPUTER, COVERED, loadProject, openLeg, openPreview, saveProject, settle, stageIdle, stopMenu, openLegPanel, openItemCard, pickSegment } from "../helpers";

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const play = async (page: any) => { await openPreview(page); await page.click("#play-button"); };
const ICON_GLYPHS = "🎥🎬📌🔍🔄📹📷⌖×✕";
const zoomStop = (at: number, hold = 3) => ({ at, hold, flyIn: 1.5, flyOut: 1.5, view: { look: "marker", zoomBy: 2 } });

// Creators: camera detours from the preview's bar and in the leg list, icons and steppers.
test("creator detours: the preview's bar and the detours in the leg list", async ({ app: page }) => {
  test.setTimeout(300_000);
  const data = await creatorStart(page);
  const { cs, total: ctotal } = creatorDetourTrip(data);
  const bar = page.locator("#move-bar");

  // The preview's bar wraps instead of clipping Export, also with a long readout (zoom, tilt and turn).
  const tilted = clone(cs);
  Object.assign(tilted.video.view3d, { mode: "free", pitch: 50, bearing: 30, turn: "fixed" });
  await loadProject(page, tilted);
  await play(page);
  await stageIdle(page, () => scrubSeconds(page, 3.0, ctotal));
  for (const [width, height] of [[1440, 900], [1100, 800]]) {
    await page.setViewportSize({ width, height });
    const fit = await page.evaluate(PLAYER_BAR_FITS);
    expect(fit, `everything inside at ${width} px`).toBe("");
    expect(await page.innerText("#camera-zoom")).toContain("tilt");
    if (width === 1440) {
      // With the editor beside it, the bar keeps to one line (the readout goes under it), so the video gets that line back.
      const one = await page.evaluate(() => {
        const tops = Array.from(document.querySelectorAll(".player-bar > *, .player-tools > *")).filter((e) => (e as HTMLElement).offsetParent && !e.matches(".player-tools")).map((e) => Math.round(e.getBoundingClientRect().top + e.getBoundingClientRect().height / 2));
        const info = document.querySelector(".player-info .camera-zoom") as HTMLElement | null;
        return { spread: Math.max(...tops) - Math.min(...tops), height: Math.round(document.querySelector(".player-bar")!.getBoundingClientRect().height), readout: info && info.offsetParent ? info.textContent! : "" };
      });
      expect(one.spread, JSON.stringify(one)).toBeLessThanOrEqual(4);
      expect(one.height).toBeLessThan(80);
      expect(one.readout).toContain("tilt");
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await closePreview(page);
  await loadProject(page, cs);
  // The Moment bar is where the preview covers the editor.
  await page.setViewportSize(COVERED);
  await play(page);
  await scrubSeconds(page, 0.5, ctotal);
  if (!(await bar.isVisible())) await page.click("#move-button");
  await expect(bar).toContainText("not during the opening or ending");
  await expect(bar.locator(".stop-hold")).toHaveCount(0);
  // The bar's heading says when and where; what can't be here is said once, on one reason line.
  const head = (await bar.locator(".moment-head").count()) ? await bar.locator(".moment-head").innerText() : "";
  expect(head.startsWith("At 0:00."), head).toBe(true);
  expect(head).toContain("Opening");
  await expect(bar.locator(".moment-why")).toHaveCount(1);
  expect((await bar.innerText()).split("opening").length - 1).toBe(1);
  await scrubSeconds(page, 3.0, ctotal);
  await expect(bar.locator(".stop-hold")).toBeVisible();
  await expect(bar.locator(".stop-zoom")).toBeEnabled();
  const barText = (await bar.innerText()) + (await page.innerText(".player-bar"));
  expect(Array.from(ICON_GLYPHS).filter((g) => barText.includes(g)), "icons, not emoji").toEqual([]);
  for (const sel of [".stop-hold svg.icon", ".stop-zoom svg.icon"]) await expect(bar.locator(sel)).toHaveCount(1);
  for (const sel of ["#move-button", "#close-player", "#play-button"]) await expect(page.locator(`${sel} svg.icon`)).toHaveCount(1);
  // One row of icon-and-word buttons: no "＋" glyphs, the sentence in the title, nothing shown disabled.
  const adds = await bar.evaluate((b) => Array.from(b.querySelectorAll(".moment-actions .moment-add")).map((x) => [x.textContent!.trim(), !!x.querySelector("svg.icon"), !!(x as HTMLElement).title, (x as HTMLButtonElement).disabled] as const));
  expect(adds.map((a) => a[0]).slice(0, 4)).toEqual(["Camera move", "Wait 2 s", "Hold view", "Zoom in"]);
  expect(adds.every((a) => a[1] && a[2] && !a[3])).toBe(true);
  expect(await bar.innerText()).not.toContain("＋");
  await expect(bar.locator("button:disabled")).toHaveCount(0);
  await bar.locator(".stop-hold").click();
  await expect(bar.locator('button[aria-label="Remove camera detour 1"] svg.icon')).toHaveCount(1);
  expect(await bar.innerText()).not.toContain("Remove camera");
  expect(await bar.locator('input[aria-label="How long camera detour 1 stays"]').evaluate((i) => i.parentElement!.matches(".sfield") && i.parentElement!.querySelector(".stepper-unit")?.textContent === "s")).toBe(true);
  const inBar = await bar.innerText();
  expect(inBar).toContain("Camera detour 1 · leg 1");
  expect(inBar).toContain("Stays");
  expect(inBar).toContain("Back in");
  const titleApart = await bar.evaluate((b) => {
    const t = Array.from(b.querySelectorAll("span")).find((e) => e.textContent!.startsWith("Camera detour 1 ·"));
    const s = Array.from(b.querySelectorAll(".mini-label")).find((e) => e.textContent === "Stays");
    if (!t || !s) return "missing";
    return s.getBoundingClientRect().top >= t.getBoundingClientRect().bottom - 1 ? "" : `title ${Math.round(t.getBoundingClientRect().right)} / Stays ${Math.round(s.getBoundingClientRect().left)} on one line`;
  });
  expect(titleApart, "the title has a line of its own").toBe("");
  expect(await bar.evaluate(SAME_LINE, ["Stays", "Back in"])).toEqual([]);
  expect(await bar.evaluate((b) => {
    const t = b.querySelector('button[aria-label="Remove camera detour 1"]'), c = Array.from(b.querySelectorAll("span")).find((e) => e.textContent!.startsWith("Camera detour 1 ·"));
    if (!t || !c) return false;
    const a = t.getBoundingClientRect(), d = c.getBoundingClientRect();
    return Math.abs((a.top + a.bottom) / 2 - (d.top + d.bottom) / 2) <= 6;
  }), "the trash ends the title line").toBe(true);
  await closePreview(page); await settle(page);
  const added = (await saveProject(page)).teams[0].legs[0].cameraStops;
  expect(added).toHaveLength(1);
  expect(added[0].view.look).toBe("place");
  expect(added[0].hold).toBe(3);
  expect(Math.abs(added[0].at - 0.5)).toBeLessThan(0.03);
  expect(added[0].view).toHaveProperty("center");
  const mark = page.locator("#timeline .stop-mark");
  await expect(mark).toHaveCount(1);
  await expect(mark).toHaveAttribute("data-kind", "hold");
  await page.click("#undo-button"); await settle(page);
  expect((await saveProject(page)).teams[0].legs[0].cameraStops).toEqual([]);
  // On a computer "Add at …" offers the same and says the same about what can't be here; the new detour's card opens.
  await page.setViewportSize(COMPUTER);
  await play(page);
  await scrubSeconds(page, 0.5, ctotal);
  await expect(await addHere(page)).toContainText("not during the opening or ending");
  await expect(page.locator(".popover-add").getByRole("menuitem", { name: /Hold this view/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await scrubSeconds(page, 3.0, ctotal);
  await addHere(page, /Hold this view/);
  const card = page.locator(".leg.is-open .camera-stops .item-card").first();
  await card.locator('button[aria-label="More How long camera detour 1 stays"]').click();
  await card.locator('button[aria-label="More How long camera detour 1 takes back to the route"]').click();
  await settle(page);
  const edited = (await saveProject(page)).teams[0].legs[0].cameraStops;
  expect(edited).toHaveLength(1);
  expect(edited[0].hold).toBe(3.5);
  expect(edited[0].flyOut).toBe(2);
  // On another leg: the video stays, the list goes to that leg.
  await scrubSeconds(page, 10.6, ctotal);
  await addHere(page, /Zoom in/);
  await expect(page.locator(".leg").nth(2)).toHaveClass(/is-open/);
  await expect(card).toContainText("zooms in by 2");
  await card.getByRole("button", { name: "Remove camera detour 1" }).click();
  await expect(page.locator(".leg.is-open .camera-stops .item-card")).toHaveCount(0);
  await expect((await addHere(page)).getByRole("menuitem", { name: /Zoom in/ })).toHaveCount(1);
  await page.keyboard.press("Escape");
  await closePreview(page); await settle(page);
  const legsNow = (await saveProject(page)).teams[0].legs;
  expect(legsNow[0].cameraStops).toHaveLength(1);
  expect(legsNow[2].cameraStops).toEqual([]);
  // The trip clock's timeline shows stops too.
  const cclock = clone(cs);
  Object.assign(cclock.timing, { mode: "clock", scale: 10, skipQuiet: false });
  cclock.teams[0].legs.forEach((l: any, i: number) => Object.assign(l, { depart: 540 + 60 * i, arrive: 600 + 60 * i }));
  cclock.teams[0].legs[0].cameraStops = [zoomStop(0.5)];
  await loadProject(page, cclock);
  await page.waitForSelector("#timeline .timeline-clock", { state: "attached" });
  const cmark = page.locator("#timeline .stop-mark");
  await expect(cmark).toHaveCount(1);
  await expect(cmark).toHaveAttribute("data-kind", "zoom");
  // Halfway along the first leg's bar (which starts after the opening).
  expect(await cmark.evaluate((e) => {
    const mark = e.getBoundingClientRect(), leg = document.querySelector("#timeline .segment")!.getBoundingClientRect();
    return Math.abs(mark.left - leg.left - leg.width / 2) / leg.width;
  })).toBeLessThan(0.02);
  // Removing a stop removes the leg to it with its camera stops, and says so.
  const withStop = { ...cs, teams: [{ ...cs.teams[0], legs: [{ ...cs.teams[0].legs[0], cameraStops: [zoomStop(0.5)] }, ...cs.teams[0].legs.slice(1)] }] };
  await loadProject(page, withStop);
  await stopMenu(page, 1, "Remove stop");
  await expect(page.locator("#status")).toContainText("camera detour went with the leg");
  // A bend point shown again splits the leg: the camera stops stay with the first part only.
  const bent = clone(cs);
  const hidden = bent.teams[0].stopIds[1];
  for (const s of bent.stops) if (s.id === hidden) s.showMarker = false;
  const copy = [zoomStop(0.3)];
  bent.teams[0].legs[0].cameraStops = copy; bent.teams[0].legs[1].cameraStops = copy;
  await loadProject(page, bent);
  await stopMenu(page, 1, "Show marker"); await settle(page);
  const split = (await saveProject(page)).teams[0].legs;
  expect(split[0].cameraStops).toHaveLength(1);
  expect(split[1].cameraStops).toEqual([]);

  // Camera stops in the leg list: their cards in the leg's drawer.
  const stopsFold = async (i = 0) => {
    const leg = await openLeg(page, i);
    await openLegPanel(leg, "Camera");
    const fold = leg.locator(".camera-stops");
    await openItemCard(fold);
    return { leg, fold };
  };
  const stopsOf = async () => (await saveProject(page)).teams[0].legs[0].cameraStops;
  await loadProject(page, cs);
  await page.click("#tab-route");
  let leg = await openLeg(page, 0);
  await openLegPanel(leg, "Camera");
  let fold = leg.locator(".camera-stops");
  await expect(fold).toBeVisible();
  await expect(fold.locator(".item-card")).toHaveCount(0);
  await expect(leg.locator(".leg-details")).toContainText("detours take it away and bring it back");
  await fold.locator(".stop-add").click();
  const addedList = await stopsOf();
  expect(addedList).toHaveLength(1);
  expect(addedList[0].view).toEqual({ look: "marker", zoomBy: 2 });
  expect(addedList[0].hold).toBe(2);
  expect(addedList[0].at).toBe(0.5);
  // One card, open after adding: its line says where it starts and what it does.
  await expect(fold.locator(".card-title")).toHaveText("Detour 1 · 50 %");
  await expect(fold.locator(".card-detail")).toHaveText("zooms in by 2 · stays 2 s");
  expect(await fold.locator(".stop-when").innerText()).toMatch(/of the way · \d+:\d\d$/);
  // Icons, not emoji: the fold's buttons are icons beside words or with an aria-label saying what.
  const legText = await leg.innerText();
  expect(Array.from(ICON_GLYPHS).filter((g) => legText.includes(g))).toEqual([]);
  await expect(fold.locator('button[aria-label="Remove camera detour 1"] svg.icon')).toHaveCount(1);
  expect((await fold.locator("h4").innerText()).toLowerCase()).toBe("camera detours");
  expect(legText.toLowerCase()).not.toContain("camera stop");
  // Steppers: the unit sits inside the number's box, and the digits and the − / + sit in the middle.
  const staysIn = fold.locator('input[aria-label="How long camera detour 1 stays"]');
  expect(await staysIn.evaluate((i) => i.parentElement!.classList.contains("sfield") && i.parentElement!.querySelector(".stepper-unit")?.textContent === "s")).toBe(true);
  const plusBtn = fold.locator('button[aria-label="More How long camera detour 1 stays"]');
  const digits = await inkOffset(page, staysIn.locator("xpath=.."), 3), plus = await inkOffset(page, plusBtn, 3);
  const unitGap = await staysIn.evaluate(UNIT_GAP);
  const pctGap = await fold.locator('input[aria-label="Where camera detour 1 starts, in % of the way"]').evaluate(UNIT_GAP);
  expect(unitGap, "2 s").toBeGreaterThanOrEqual(0); expect(unitGap).toBeLessThanOrEqual(6);
  expect(pctGap, "50 %").toBeGreaterThanOrEqual(0); expect(pctGap).toBeLessThanOrEqual(6);
  const plusBefore = (await plusBtn.boundingBox())!.x;
  await staysIn.fill("12.5");
  const plusAfter = (await plusBtn.boundingBox())!.x;
  const typedGap = await staysIn.evaluate(UNIT_GAP);
  await staysIn.fill("2"); await staysIn.dispatchEvent("change");
  expect(Math.abs(plusAfter - plusBefore), "+ stays put").toBeLessThan(0.5);
  expect(typedGap).toBeGreaterThanOrEqual(0); expect(typedGap).toBeLessThanOrEqual(6);
  expect(Math.abs(digits), `digits ${digits}`).toBeLessThanOrEqual(1.5);
  expect(Math.abs(plus), `plus ${plus}`).toBeLessThanOrEqual(1.5);
  await fold.locator('button[aria-label="Remove camera detour 1"]').click();
  const gone = await stopsOf();
  await page.click("#undo-button"); await settle(page);
  expect(gone).toEqual([]);
  expect(await stopsOf(), "one Undo brings it back").toHaveLength(1);
  ({ leg, fold } = await stopsFold());
  await settle(page);
  // Three clicks in one go: separate Playwright clicks can be more than the history's 0.5 s apart on a busy machine.
  await fold.locator('button[aria-label="More How long camera detour 1 stays"]').evaluate((b: HTMLElement) => { b.click(); b.click(); b.click(); });
  expect((await stopsOf())[0].hold).toBe(3.5);
  await expect(fold.locator(".card-detail")).toHaveText("zooms in by 2 · stays 3.5 s");
  await page.click("#undo-button"); await settle(page);
  expect((await stopsOf())[0].hold, "three quick clicks are one undo step").toBe(2);
  await expect(fold.locator(".item-card > details"), "the card stays open through undo").toHaveAttribute("open", "");
  ({ leg, fold } = await stopsFold());
  await fold.locator('button[aria-label="More How long camera detour 1 takes back to the route"]').click();
  await fold.locator('button[aria-label="More How much closer camera detour 1 zooms"]').click();
  const edit2 = (await stopsOf())[0];
  expect(edit2.flyOut).toBe(2);
  expect(edit2.view.zoomBy).toBe(2.5);
  for (let i = 0; i < 5; i++) await fold.locator('button[aria-label="Less How much closer camera detour 1 zooms"]').click();
  expect((await stopsOf())[0].view.zoomBy, "zooming by nothing is skipped").toBe(-0.5);
  // "Looks at: This view" and "Use this view" over the map: the zoom is the video frame's, as for the start view.
  await pickSegment(fold, "Camera detour 1 looks at", "place");
  const placed = (await stopsOf())[0];
  expect(placed.view.look).toBe("place");
  expect(placed.view).toHaveProperty("center");
  expect(placed.view).toHaveProperty("zoom");
  await expect(fold).toContainText("Your view");
  const how = fold.locator(".stop-use-how");
  await expect(how).toHaveCount(1);
  await expect(how).toBeVisible();
  await expect(how).toContainText("Move the map there first");
  await page.click("#tab-video");
  const ending = page.locator("#ending-section");
  if (!(await ending.evaluate((d: HTMLDetailsElement) => d.open))) await ending.locator(":scope > summary").click();
  await page.evaluate("document.querySelector('#start-view-set').click()");
  const startZoom = (await saveProject(page)).video.startView.zoom;
  const boxSide = await page.evaluate(() => { const r = document.querySelector("#frame-box")!.getBoundingClientRect(); return Math.min(r.width, r.height); });
  await page.click("#tab-route");
  ({ leg, fold } = await stopsFold());
  await fold.getByRole("button", { name: "Use this view" }).click();
  const taken = (await stopsOf())[0].view;
  expect(Math.abs(taken.zoom - startZoom), `${taken.zoom} vs ${startZoom}, box ${boxSide}`).toBeLessThan(0.02);
  const shown = Number((await page.innerText("#zoom-readout")).split("Zoom ")[1].split(" ")[0]);
  expect(Math.abs(taken.zoom - (shown + Math.log2(540 / boxSide))), `${taken.zoom} readout ${shown}`).toBeLessThan(0.15);
  await fold.locator("details.stop-more > summary").click();
  await expect(fold.locator('input[aria-label="Tilt of camera detour 1"]')).toHaveCount(0);
  await expect(fold).toContainText("follow the video's 3D setting");
  // The marker out of the picture.
  const far = clone(cs);
  far.teams[0].legs[0].cameraStops = [{ at: 0.4, hold: 3, flyIn: 1.5, flyOut: 1.5, view: { look: "place", center: [10.0, -40.0], zoom: 9, pitch: 0, bearing: 0, name: "Mid-Atlantic" } }];
  await loadProject(page, far); await page.click("#tab-route");
  ({ leg, fold } = await stopsFold());
  const warn = fold.locator(".camera-stop .hint-warn");
  await expect(warn).toBeVisible();
  await expect(warn).toContainText("out of the picture for 3 s of the 3 s hold");
  // Closed, the card still says that something needs a look.
  await expect(fold.locator(".card-warn")).toBeVisible();
  const near = clone(far);
  const startStop = near.stops.find((st: any) => st.id === near.teams[0].stopIds[0]);
  Object.assign(near.teams[0].legs[0].cameraStops[0].view, { center: [startStop.lat, startStop.lng], zoom: 3 });
  await loadProject(page, near); await page.click("#tab-route");
  ({ leg, fold } = await stopsFold());
  await expect(fold.locator(".camera-stop .hint-warn")).toBeHidden();
  // Free 3D: tilt and turn.
  const free = clone(far);
  Object.assign(free.video.view3d, { mode: "free", pitch: 50, bearing: 0 });
  await loadProject(page, free); await page.click("#tab-route");
  ({ leg, fold } = await stopsFold());
  if (!(await fold.locator("details.stop-more").evaluate((d: HTMLDetailsElement) => d.open))) await fold.locator("details.stop-more > summary").click();
  await fold.locator('button[aria-label="More Tilt of camera detour 1"]').click();
  expect((await stopsOf())[0].view.pitch).toBe(5);
  await expect(fold.locator('input[aria-label="Turn of camera detour 1"]')).toHaveCount(1);
  // Full: four stops, add is off and says why. Remove goes back to none.
  const full = clone(cs);
  full.teams[0].legs[0].cameraStops = [0, 1, 2, 3].map((i) => zoomStop(0.2 * (i + 1), 2));
  await loadProject(page, full); await page.click("#tab-route");
  ({ leg, fold } = await stopsFold());
  await expect(fold.locator(".stop-add")).toBeDisabled();
  await expect(fold).toContainText("up to 4");
  await expect(fold.locator(".item-card")).toHaveCount(4);
  // One card open at a time: opening the third closes the first.
  await openItemCard(fold, 2);
  await expect(fold.locator(".item-card > details[open]")).toHaveCount(1);
  await expect(fold.locator('input[aria-label="How long camera detour 3 stays"]')).toBeVisible();
  for (let i = 0; i < 4; i++) { await openItemCard(fold); await fold.locator(".camera-stop button.key-remove").first().click(); }
  expect(await stopsOf()).toEqual([]);
  await expect(fold.locator(".item-card")).toHaveCount(0);
  // Legs joined at a bend point: stops are kept on every part, edited from either.
  const bend = clone(cs);
  const hid = bend.teams[0].stopIds[1];
  for (const st of bend.stops) if (st.id === hid) st.showMarker = false;
  await loadProject(page, bend); await page.click("#tab-route");
  ({ leg, fold } = await stopsFold(1));
  await fold.locator(".stop-add").click();
  const parts = (await saveProject(page)).teams[0].legs;
  expect(parts[0].cameraStops).toHaveLength(1);
  expect(parts[1].cameraStops).toEqual(parts[0].cameraStops);
  expect(await fold.locator(".stop-when").innerText()).toContain("through its bend points");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  test("the detours fold and the preview's detour bar fit the sheet", async ({ app: page }) => {
    test.setTimeout(120_000);
    await page.locator("text=Start from the demo").tap();
    await page.waitForFunction("document.querySelector('#status').textContent.includes('Route ready')");
    const base = creatorTrip(await saveProject(page));
    base.teams[0].image = null;
    base.video.camera.damping = 0;
    const { cs } = creatorDetourTrip(base);
    const far = clone(cs);
    far.teams[0].legs[0].cameraStops = [{ at: 0.4, hold: 3, flyIn: 1.5, flyOut: 1.5, view: { look: "place", center: [10.0, -40.0], zoom: 9, pitch: 0, bearing: 0, name: "Mid-Atlantic" } }];
    const zf = clone(cs);
    Object.assign(zf.video.view3d, { mode: "free", pitch: 50, bearing: 0 });
    Object.assign(zf.teams[0].legs[0], { hold: 1.5, cameraStops: [{ at: 1, hold: 1, flyIn: 1, flyOut: 2, view: { look: "stop", turnBy: 90 } }] });
    const openFold = async () => {
      const first = page.locator(".leg").first();
      await first.locator(".leg-summary").tap();
      await openLegPanel(first, "Camera");
      const f = page.locator(".camera-stops");
      await openItemCard(f);
      return f;
    };
    await loadProject(page, far);
    let pfold = await openFold();
    await pfold.locator("details.stop-more > summary").tap(); await settle(page);
    await pfold.locator(".camera-stop").scrollIntoViewIfNeeded();
    expect(await pfold.locator(".camera-stop").evaluate((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth + 1; })).toBe(true);
    expect(await pfold.locator(".camera-stop .stepper").evaluateAll((els) => els.every((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth; }))).toBe(true);
    expect(await page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")).toBe(true);
    await loadProject(page, zf);
    pfold = await openFold();
    await pfold.locator(".camera-stop").scrollIntoViewIfNeeded();
    expect(await page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")).toBe(true);
    expect(await pfold.locator(".camera-stop").evaluate((e) => e.getBoundingClientRect().right <= window.innerWidth + 1)).toBe(true);
    expect(await pfold.locator(".camera-stop .segmented, .camera-stop .segmented span").evaluateAll(FITS), "every choice of what the detour looks at fits").toEqual([]);
    expect(await pfold.evaluate(SAME_LINE, ["Stays", "Back in", "Turns"])).toEqual([]);
    expect(await pfold.locator(".camera-stop, .detour-field").evaluateAll(FITS)).toEqual([]);
    expect(await pfold.evaluate((d) => d.scrollWidth <= d.clientWidth + 1)).toBe(true);
    // The preview's bar on a phone: the detour's title, pairs and notes wrap inside 390 px.
    await page.locator("#preview-button").tap(); await settle(page);
    await page.evaluate("document.querySelector('#play-button').click()");
    const total = 2 + 4 * zf.teams[0].legs.length + 1.5;
    await scrubSeconds(page, 5.6, total);
    const pbar = page.locator("#move-bar");
    if (!(await pbar.isVisible())) await page.evaluate("document.querySelector('#move-button').click()");
    await settle(page);
    await pbar.locator(".stop-panel").scrollIntoViewIfNeeded();
    expect(await page.evaluate(PLAYER_BAR_FITS), "everything inside at 390 px").toBe("");
    // In the bar a circle's Turns reads like the fold's: the degrees inside the field, a gap before every unit.
    const unitBar = await pbar.locator('input[aria-label="How far camera detour 1 circles"]').evaluate((i) => i.parentElement!.querySelector(".stepper-unit")?.textContent || "");
    const gapsBar: number[] = await pbar.locator(".sfield:has(.stepper-unit) .stepper-input").evaluateAll((els, f) => els.map((e) => (new Function("return " + f)())(e)), UNIT_GAP.toString());
    const wordsBar = await pbar.locator(".stepper-words").evaluateAll((els) => els.map((e) => e.textContent));
    expect(unitBar).toBe("°");
    expect(gapsBar, "a visible gap (3 to 6 px) after its digits").toHaveLength(3);
    expect(gapsBar.every((g) => g >= 3 && g <= 6), String(gapsBar)).toBe(true);
    expect(wordsBar).toContain("clockwise (the map turns anticlockwise)");
    expect(await pbar.evaluate(SAME_LINE, ["Stays", "Back in", "Turns"])).toEqual([]);
    expect(await pbar.evaluate((b) => b.scrollWidth <= b.clientWidth + 1)).toBe(true);
    expect(await page.evaluate("document.documentElement.scrollWidth <= window.innerWidth")).toBe(true);
    expect(await pbar.innerText()).toContain("Camera detour 1 ·");
    // The detour is edited in one card; every control in the bar is a 44 px target; the video keeps at least 40 % of the height.
    const card = await pbar.locator(".moment-item.stop-panel").count();
    const smallCard = await pbar.evaluate((b) => Array.from(b.querySelectorAll("button:not(.link-button), select, input")).filter((x) => (x as HTMLElement).offsetParent && ((x.closest(".sfield") || x) as Element).getBoundingClientRect().height < 43.5).map((x) => (x.getAttribute("aria-label") || x.textContent!.trim()) + " " + Math.round(x.getBoundingClientRect().height)));
    // With nothing here (the detour removed), the video keeps 40 % of the height.
    await pbar.getByRole("button", { name: "Remove camera detour 1" }).tap(); await settle(page);
    const sizes = await pbar.evaluate((b) => ({
      small: Array.from(b.querySelectorAll("button, select, input")).filter((x) => (x as HTMLElement).offsetParent && x.getBoundingClientRect().height < 43.5).map((x) => (x.getAttribute("aria-label") || x.textContent!.trim()) + " " + Math.round(x.getBoundingClientRect().height)),
      video: Math.round(document.querySelector("#player-screen")!.getBoundingClientRect().height), buttons: b.querySelectorAll(".moment-add").length,
    }));
    expect(card).toBe(1);
    expect(smallCard).toEqual([]);
    expect(sizes.buttons).toBeGreaterThanOrEqual(2);
    expect(sizes.small).toEqual([]);
    expect(sizes.video, "the video keeps 40 % of the height").toBeGreaterThanOrEqual(0.4 * 844);
    await closePreview(page); await settle(page);
    await loadProject(page, far);
    pfold = await openFold();
    await pfold.locator('button[aria-label="More How long camera detour 1 stays"]').tap();
    await expect(pfold.locator('input[aria-label="How long camera detour 1 stays"]')).toHaveValue("3.5");
  });
});
