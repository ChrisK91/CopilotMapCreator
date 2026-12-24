import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import { creatorDetourTrip, creatorStart, scrubSeconds } from "../creator";
import { FITS, SAME_LINE } from "../layout";
import { addHere, closePreview, COMPUTER, COVERED, loadProject, openLeg, openPreview, saveProject, settle, openLegPanel, openItemCard, pickSegment, segmentValue } from "../helpers";

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const play = async (page: any) => { await openPreview(page); await page.click("#play-button"); };
const setIn = async (box: any, value: number | string) => { await box.fill(String(value)); await box.dispatchEvent("change"); };

// Two tests, each with its own time budget: as one, it ran into CI's limit.
/** The trips and the steps both tests use. */
async function setup(page: Page) {
  const data = await creatorStart(page);
  const { cs, total: ctotal } = creatorDetourTrip(data);
  const bar = page.locator("#phone-card");
  const first = async (project: any) => { await page.setViewportSize(COMPUTER); await loadProject(page, project); };
  const stopsOf = async () => (await saveProject(page)).teams[0].legs[0].cameraStops;
  const openFold = async (i = 0) => {
    const leg = await openLeg(page, i);
    await openLegPanel(leg, "Camera");
    const fold = leg.locator(".camera-stops");
    await openItemCard(fold);
    return { leg, fold };
  };
  const atWait = async (project: any, seconds: number, total: number) => {
    await first(project);
    // Where the preview covers the editor, the picked item has a card under the bar.
    await page.setViewportSize(COVERED);
    await play(page);
    await scrubSeconds(page, seconds, total);
  };

  // A free 3D view and a pause at the first stop: the marker waits there.
  const co = clone(cs);
  Object.assign(co.video.view3d, { mode: "free", pitch: 50, bearing: 0, turn: "fixed" });
  co.teams[0].legs[0].hold = 4;
  const ototal = ctotal + 4;
  // The same trip with a detour that zooms in halfway.
  const zs = clone(cs);
  Object.assign(zs.teams[0].legs[0], { hold: 4, cameraStops: [{ at: 0.5, hold: 2, flyIn: 1.5, flyOut: 1.5, view: { look: "marker", zoomBy: 2 } }] });
  // Free 3D: a circle in a pause too short for it.
  const zf = clone(zs);
  Object.assign(zf.video.view3d, { mode: "free", pitch: 50, bearing: 0 });
  zf.teams[0].legs[0].hold = 1.5;
  zf.teams[0].legs[0].cameraStops = [{ at: 1, hold: 1, flyIn: 1, flyOut: 2, view: { look: "stop", turnBy: 90 } }];
  return { cs, bar, first, stopsOf, openFold, atWait, co, ototal, ctotal, zs, zf };
}

// Creators: circling a stop from the preview and the leg row, its notes and steppers, the way back, notes of an open leg, the 3D mode.
test("creator circle: circling a stop from the preview and the leg row, the way back", async ({ app: page }) => {
  test.setTimeout(300_000);
  const { cs, bar, first, stopsOf, openFold, atWait, co, ototal, zs, zf } = await setup(page);

  // Circling the stop from the preview: while the marker waits at a stop, or just before.
  await atWait(co, 3.0, ototal);
  const circleItem = (await addHere(page)).getByRole("menuitem", { name: /^Circle the stop/ });
  await expect(circleItem, "no circle while travelling").toHaveCount(0);
  await page.keyboard.press("Escape");
  await scrubSeconds(page, 7.0, ototal);
  await addHere(page, /^Circle the stop/);
  const orbitText = await bar.innerText();
  await closePreview(page); await settle(page);
  const circle = await stopsOf();
  expect(circle).toHaveLength(1);
  expect(circle[0]).toMatchObject({ at: 1, view: { look: "stop", turnBy: 90 }, hold: 2, flyIn: 0.5, flyOut: 2 });
  expect(orbitText, "the pause goes with the circle").toContain("Circles the stop while the marker waits 4.5 s");
  expect(orbitText).toMatch(/turns/i);
  expect(orbitText).toContain("clockwise (the map turns anticlockwise)");
  const omark = page.locator("#timeline .stop-mark");
  await expect(omark).toHaveCount(1);
  await expect(omark).toHaveAttribute("data-kind", "circle");
  await page.click("#undo-button"); await settle(page);
  expect(await stopsOf()).toEqual([]);
  expect((await saveProject(page)).teams[0].legs[0].hold, "one Undo takes the pause back, too").toBe(4);
  // Without a pause: the circle brings it, and removing the circle takes it away.
  const np = clone(co);
  np.teams[0].legs[0].hold = 0;
  await atWait(np, 4.9, ototal - 4);
  await expect(await addHere(page)).toContainText("On arrival; adds the pause for it");
  await circleItem.click();
  await expect(bar).toContainText("Circles the stop while the marker waits 5 s");
  await expect(bar.locator(".phone-note")).toHaveText("Added a pause of 5 s, so that the circle fits in.");
  await setIn(bar.locator('input[aria-label="How long camera detour 1 stays"]'), 3);
  await expect(bar).toContainText("Circles the stop while the marker waits 5.5 s");
  await expect(bar.locator(".phone-note"), "said once").toHaveCount(0);
  await expect(page.locator("#status")).toContainText("Added a pause of 5 s, so that the circle fits in.");
  await bar.locator(".remove-button").click();
  await closePreview(page); await settle(page);
  expect((await saveProject(page)).teams[0].legs[0]).toMatchObject({ hold: 0, cameraStops: [] });
  // On a computer "Add at …" has it, under the same rule.
  await first(co);
  await scrubSeconds(page, 3.0, ototal);
  await expect((await addHere(page)).getByRole("menuitem", { name: /Circle the stop/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await scrubSeconds(page, 7.0, ototal);
  await addHere(page, /Circle the stop/); await settle(page);
  expect(await stopsOf()).toEqual(circle);

  // A camera step in the same pause is replaced (with Undo in the status), and the turn is set in the bar.
  co.teams[0].legs[0].shot = { kind: "area", name: "Area", bounds: [47.0, 12.0, 48.0, 14.0] };
  await atWait(co, 7.0, ototal);
  await addHere(page, /^Circle the stop/);
  const status = await page.innerText("#status");
  await bar.locator('button[aria-label="More How far camera detour 1 circles"]').click();
  await closePreview(page); await settle(page);
  const leg0 = (await saveProject(page)).teams[0].legs[0];
  expect(leg0.shot).toBeNull();
  expect(status).toContain("replaced the camera step (Area: Area)");
  expect(leg0.cameraStops).toHaveLength(1);
  expect(leg0.cameraStops[0].view.turnBy, "105° at 45°/s").toBe(105);
  expect(leg0.cameraStops[0].flyOut).toBe(2.5);
  // In a flat video the bar says the camera pushes in instead.
  const flat = clone(co);
  flat.video.view3d.mode = "2d"; flat.teams[0].legs[0].shot = null;
  await atWait(flat, 7.0, ototal);
  await expect(await addHere(page)).toContainText("pushes in instead of circling");
  await expect(circleItem).toHaveCount(1);
  await page.keyboard.press("Escape");
  await closePreview(page);

  // "After arriving → Circle the stop" in the leg row: one choice, with the pause it needs.
  await first(cs); await page.click("#tab-route");
  let leg = await openLeg(page, 0);
  await openLegPanel(leg, "Camera");
  await pickSegment(leg, "Camera after arriving", "orbit"); await settle(page);
  const after = (await saveProject(page)).teams[0].legs[0];
  expect(after.hold).toBe(5);
  expect(after.cameraStops).toHaveLength(1);
  expect(after.cameraStops[0]).toMatchObject({ view: { look: "stop" }, at: 1, hold: 2.5, flyIn: 0.5 });
  leg = await openLeg(page, 0);
  await openLegPanel(leg, "Camera");
  await expect(segmentValue(leg, "Camera after arriving")).toHaveValue("orbit");
  await expect(segmentValue(leg, "Camera detour 1 looks at")).toHaveValue("stop");
  await expect(leg.locator('input[aria-label="Pause at end"]')).toHaveValue("5");
  // A camera step needs less: the pause goes down with it, and to nothing with "Stay".
  await pickSegment(leg, "Camera after arriving", "trip"); await settle(page);
  await expect(page.locator("#status")).toContainText("The pause is now 3 s.");
  await pickSegment(leg, "Camera after arriving", "none"); await settle(page);
  expect((await saveProject(page)).teams[0].legs[0], "Stay on the marker takes the circle and its pause away").toMatchObject({ cameraStops: [], hold: 0 });

  // Joined legs (a bend point): the cards go on editing the circle, whichever leg of the run changed.
  const bent = clone(co);
  bent.stops[1].showMarker = false;
  bent.teams[0].legs[0].hold = 0;
  await first(bent); await page.click("#tab-route");
  leg = await openLeg(page, 1);
  await openLegPanel(leg, "Camera");
  await pickSegment(leg, "Camera after arriving", "orbit"); await settle(page);
  const joined = async () => (await saveProject(page)).teams[0].legs.slice(0, 2).map((l: any) => [l.hold, l.cameraStops[0]?.hold]);
  expect(await joined()).toEqual([[0, 2.5], [5, 2.5]]);
  await openItemCard(leg.locator(".camera-stops"));
  await setIn(leg.locator('input[aria-label="How long camera detour 1 stays"]'), 6); await settle(page);
  await expect(page.locator("#status")).toContainText("The pause is now 8.5 s");
  expect(await joined()).toEqual([[0, 6], [8.5, 6]]);

  // "Looks at: Circle the stop" in the fold: on arrival, with the turn and the flat-video note.
  await first(zs); await page.click("#tab-route");
  let { fold: ofold } = await openFold();
  await pickSegment(ofold, "Camera detour 1 looks at", "stop");
  expect(await stopsOf()).toEqual([{ at: 1, hold: 2, flyIn: 0.5, flyOut: 2, view: { look: "stop", turnBy: 90 } }]);
  expect((await saveProject(page)).teams[0].legs[0]).toMatchObject({ hold: 4.5, autoPause: { own: 4, given: 4.5 } });
  await expect(ofold).toContainText("pushes in instead of turning");
  const turnBox = ofold.locator('input[aria-label="How far camera detour 1 circles"]');
  await expect(turnBox).toHaveCount(0);
  // One tap tilts the video, and the circle can turn, as fast as is wanted.
  await ofold.locator(".tilt-fix").click();
  await settle(page);
  await expect(turnBox).toHaveValue("90");
  const speed = ofold.locator(".orbit-speed");
  await expect(speed.locator("output")).toHaveText("Auto: 90° in 2 s");
  await setIn(turnBox, 15);
  await setIn(ofold.locator('input[aria-label="How long camera detour 1 stays"]'), 5);
  // Slower than can be set: "−" would make it faster, so it does nothing.
  const slower = speed.locator(".stepper-button").first();
  await expect(slower).toHaveAttribute("aria-disabled", "true");
  await slower.click({ force: true });
  await expect(speed.locator("output")).toHaveText("Auto: 15° in 5 s");
  await setIn(ofold.locator('input[aria-label="How long camera detour 1 stays"]'), 2);
  await setIn(turnBox, 360);
  await expect(speed.locator("output")).toHaveText("Auto: 360° in 8 s");
  await setIn(speed.locator("input"), 90);
  await expect(speed.locator("output")).toHaveText("360° in 4 s");
  await ofold.locator('button[aria-label^="Motion of this circle"]').click();
  await page.getByRole("menuitemradio", { name: /Snappy/ }).click();
  await settle(page);
  const quick = (await saveProject(page)).teams[0].legs[0];
  expect(quick).toMatchObject({ hold: 6.5, cameraStops: [{ hold: 4, view: { turnBy: 360, speed: 90, curve: "snappy" } }] });
  await speed.locator(".inherit-back").click();
  await expect(speed.locator("output")).toHaveText("Auto: 360° in 8 s");
  expect((await saveProject(page)).teams[0].legs[0].hold).toBe(10.5);

  // Free 3D: the fold shows the turn; a short pause says the circle turns less.
  await first(zf); await page.click("#tab-route");
  ({ fold: ofold } = await openFold());
  await ofold.locator(".camera-stop").scrollIntoViewIfNeeded();
  await expect(ofold.locator('input[aria-label="How far camera detour 1 circles"]')).toHaveValue("90");
  const foldText = await ofold.innerText();
  expect(foldText).toContain("Turns 45° in 1 s: at most 45°/s. Stay 2 s for the full 90°.");
  expect(foldText).toContain("sets off before the circle ends");
  expect(await ofold.evaluate(SAME_LINE, ["Stays", "Back in", "Turns"])).toEqual([]);
  expect(await ofold.locator(".camera-stop, .card-row").evaluateAll(FITS)).toEqual([]);
  expect(await ofold.evaluate((d) => d.scrollWidth <= d.clientWidth + 1)).toBe(true);
  const fix = ofold.locator(".orbit-fix");
  await expect(fix).toHaveCount(1);
  await expect(fix).toHaveText("Stay 2 s");
  await settle(page);
  await fix.click();
  const fixedStop = (await stopsOf())[0];
  expect(fixedStop.hold).toBe(2);
  await expect(ofold.locator('input[aria-label="How long camera detour 1 stays"]')).toHaveValue("2");
  expect(await ofold.innerText()).not.toContain("Turns 45° in 1 s");
  await expect(ofold.locator(".orbit-note")).toBeHidden();
  await page.click("#undo-button"); await settle(page);
  expect((await stopsOf())[0].hold, "one Undo takes the fix back").toBe(1);

  // A half circle whose way back is set shorter than it needs: the row says how long it really takes.
  const hf = clone(zf);
  hf.teams[0].legs[0].hold = 10;
  hf.teams[0].legs[0].cameraStops = [{ at: 1, hold: 4, flyIn: 0.5, flyOut: 2, view: { look: "stop", turnBy: 180 } }];
  await first(hf); await page.click("#tab-route");
  ({ fold: ofold } = await openFold());
  const hfText = await ofold.innerText();
  expect(hfText).toContain("The way back takes 4 s: the camera turns at most 45°/s");
  await expect(ofold.locator(".card-sublabel")).toHaveText("clockwise");
  expect(hfText).toContain("(the map turns anticlockwise)");
  await ofold.locator('button[aria-label="Less How far camera detour 1 circles"]').click();
  expect((await stopsOf())[0].flyOut, "turning it less keeps the way back at least what the turn needs").toBe(4);

  // The last stop of a video without an ending: the clip would end before the camera is back, and the row says so.
  const lastLeg = zf.teams[0].legs.length - 1;
  const ze = clone(zf);
  ze.video.outro = 0;
  Object.assign(ze.teams[0].legs[0], { hold: 0, cameraStops: [] });
  Object.assign(ze.teams[0].legs[lastLeg], { hold: 4, cameraStops: [{ at: 1, hold: 3.5, flyIn: 0.5, flyOut: 2, view: { look: "stop", turnBy: 90 } }] });
  await first(ze); await page.click("#tab-route");
  const lastFold = async () => {
    const l = await openLeg(page, lastLeg);
    await openLegPanel(l, "Camera");
    const f = l.locator(".camera-stops");
    await openItemCard(f);
    return f;
  };
  ofold = await lastFold();
  await ofold.locator(".camera-stop").scrollIntoViewIfNeeded();
  const endText = await ofold.innerText();
  expect(endText).toContain("The video ends 2 s before the circle is back on the route");
  const endFix = ofold.locator(".stop-fix");
  await expect(endFix).toHaveText("Pause 6 s");
  await endFix.click();
  expect((await saveProject(page)).teams[0].legs[lastLeg]).toMatchObject({ hold: 6, cameraStops: [{ hold: 3.5 }] });
  await expect(ofold.locator('input[aria-label="How long camera detour 1 stays"]')).toHaveValue("3.5");
  expect(await ofold.innerText()).not.toContain("The video ends");
  // One click in that last pause makes a circle that is back on the route by the end (6 s pause: stays 3.5 s).
  Object.assign(ze.teams[0].legs[lastLeg], { hold: 6, cameraStops: [] });
  const etotal = 1 + 4 * ze.teams[0].legs.length + 6;
  await atWait(ze, etotal - 1, etotal);
  await addHere(page, /^Circle the stop/);
  await closePreview(page); await settle(page);
  const endCircle = (await saveProject(page)).teams[0].legs[lastLeg].cameraStops;
  expect(endCircle).toHaveLength(1);
  expect(endCircle[0]).toMatchObject({ hold: 3.5, flyIn: 0.5, flyOut: 2 });
});

test("creator circle: the preview bar's notes, the notes of an open leg, the 3D mode", async ({ app: page }) => {
  test.setTimeout(300_000);
  const { cs, bar, first, stopsOf, openFold, atWait, co, ototal, ctotal, zf } = await setup(page);
  // A camera step in the pause, which the circle replaces.
  co.teams[0].legs[0].shot = { kind: "area", name: "Area", bounds: [47.0, 12.0, 48.0, 14.0] };
  let leg;

  // The preview bar's circle note and steppers, notes of an open leg.
  const orbitNote = async () => ((await bar.locator(".orbit-note").count()) ? bar.locator(".orbit-note").evaluate((e) => ((e as HTMLElement).hidden ? "" : e.textContent!)) : "");
  const stays = () => bar.locator('input[aria-label="How long camera detour 1 stays"]');
  const turns = () => bar.locator('input[aria-label="How far camera detour 1 circles"]');
  const back = () => bar.locator('input[aria-label="How long camera detour 1 takes back to the route"]');
  await atWait(co, 7.0, ototal);
  await addHere(page, /^Circle the stop/);
  expect(await orbitNote(), "a long enough stay shows no note").toBe("");
  await setIn(stays(), 1);
  expect(await orbitNote()).toBe("Turns 45° in 1 s: at most 45°/s. Stay 2 s for the full 90°.");
  await setIn(stays(), 5);
  expect(await orbitNote()).toBe("");
  // The pause follows the stay, so there is nothing to say.
  await expect(bar).toContainText("while the marker waits 7.5 s");
  await expect(bar.locator(".pause-note")).toBeHidden();
  // Speed and motion, as in the leg's card.
  await expect(bar.locator(".orbit-speed output")).toHaveText("Auto: 90° in 5 s");
  await bar.locator('button[aria-label^="More How fast camera detour 1 circles"]').click();
  await expect(bar.locator(".orbit-speed output")).toHaveText("90° in 3.6 s, then still for 1.4 s");
  await bar.locator(".inherit-back").click();
  await setIn(stays(), 1);
  await bar.locator(".orbit-fix").click();
  await expect(stays()).toHaveValue("2");
  expect(await orbitNote()).toBe("");
  expect(await bar.evaluate(SAME_LINE, ["Stays", "Back in", "Turns"]), "Turns sits beside its stepper").toEqual([]);
  await setIn(stays(), 5);
  await setIn(turns(), 180);
  await expect(back()).toHaveValue("4");
  await expect(back()).toHaveAttribute("min", "4");
  await setIn(turns(), 90);
  await expect(back()).toHaveValue("2");
  await expect(back()).toHaveAttribute("min", "2");
  await closePreview(page); await settle(page);
  const saved = await stopsOf();
  expect(saved).toHaveLength(1);
  expect(saved[0].flyOut).toBe(2);
  expect(saved[0].hold).toBe(5);
  expect((await saveProject(page)).teams[0].legs[0].hold, "the pause the circle needs").toBe(7.5);
  await atWait(co, 3.0, ototal);
  await addHere(page, /^Zoom in/);
  const zoomIn = bar.locator('input[aria-label="How much closer camera detour 1 zooms"]');
  const less = bar.locator('button[aria-label="Less How much closer camera detour 1 zooms"]');
  for (let i = 0; i < 3; i++) await less.click();
  const atHalf = await zoomIn.inputValue();
  await less.click();
  const below = await zoomIn.inputValue();
  await closePreview(page); await settle(page);
  expect([atHalf, below]).toEqual(["0.5", "-0.5"]);
  expect((await stopsOf())[0].view.zoomBy).toBe(-0.5);

  // A circle that doesn't play (the camera is with another team) says only that, not that it needs a pause.
  const other = clone(zf);
  other.teams.push({ ...clone(other.teams[0]), id: "other", name: "Other", legs: other.teams[0].legs.map((l: any) => ({ ...clone(l), cameraStops: [] })) });
  for (const follow of [other.teams[0].id, "other"]) {
    other.video.follow = follow;
    await atWait(other, 5.5, ctotal + 1.5);
    await page.locator("#timeline .stop-mark").first().click({ force: true });
    await expect(bar).toContainText("Circles the stop");
    await expect(bar.locator(".phone-unseen")).toBeVisible({ visible: follow === "other" });
    await expect(bar.locator(".pause-note")).toBeVisible({ visible: follow !== "other" });
    await closePreview(page);
  }

  // A circle's stored way back follows the turn down as well as up, unless it was set by hand.
  const fo = clone(zf);
  fo.teams[0].legs[0].hold = 10;
  fo.teams[0].legs[0].cameraStops = [{ at: 1, hold: 4, flyIn: 0.5, flyOut: 4, view: { look: "stop", turnBy: 180 } }];
  await first(fo); await page.click("#tab-route");
  let { leg: openedLeg, fold } = await openFold();
  const backIn = fold.locator('input[aria-label="How long camera detour 1 takes back to the route"]');
  await expect(backIn).toHaveAttribute("min", "4");
  await setIn(fold.locator('input[aria-label="How far camera detour 1 circles"]'), 90);
  const stored = (await stopsOf())[0];
  expect(stored.flyOut).toBe(2);
  await expect(backIn).toHaveValue("2");
  await expect(backIn).toHaveAttribute("min", "2");
  await setIn(backIn, 3);
  await setIn(fold.locator('input[aria-label="How far camera detour 1 circles"]'), 75);
  expect((await stopsOf())[0].flyOut, "a value set by hand is kept").toBe(3);

  // Notes of an open leg follow Pause and Duration (they used to stay as they were built).
  await first(zf); await page.click("#tab-route");
  ({ leg: openedLeg, fold } = await openFold());
  const movesOn = openedLeg.locator(".field", { hasText: "Moves on" });
  expect(await fold.innerText()).toContain("sets off before the circle ends");
  // A pause under 2 s still begins the move on before the arrival; a longer one doesn't.
  await expect(movesOn).toContainText("before the marker arrives");
  await setIn(openedLeg.locator('input[aria-label="Pause at end"]'), 6);
  await expect(movesOn).toContainText("Holds still in the pause");
  await expect(async () => expect(await fold.innerText()).not.toContain("sets off before the circle ends")).toPass({ timeout: 5000 });
  await setIn(openedLeg.locator('input[aria-label="Pause at end"]'), 0);
  await expect(movesOn).toContainText("before the marker arrives");
  await expect(async () => expect(await fold.innerText()).toContain("sets off before the circle ends")).toPass({ timeout: 5000 });
  // "The marker sets off before the circle ends": one tap gives the leg the pause the circle needs.
  const pauseFix = fold.locator(".stop-fix");
  await expect(pauseFix).toHaveCount(1);
  const words = await pauseFix.innerText();
  expect(words.startsWith("Pause ")).toBe(true);
  const need = Number(words.split(" ")[1]);
  await pauseFix.click();
  await expect(async () => expect(await fold.innerText()).not.toContain("sets off before the circle ends")).toPass({ timeout: 5000 });
  const hold = (await saveProject(page)).teams[0].legs[0].hold;
  expect(need).toBeGreaterThan(0);
  expect(hold).toBe(need);
  expect(Number(await openedLeg.locator('input[aria-label="Pause at end"]').inputValue())).toBe(need);
  const wl = clone(cs);
  wl.teams[0].legs[0].waits = [{ at: 0.5, seconds: 2, note: "" }];
  await first(wl); await page.click("#tab-route");
  leg = await openLeg(page, 0);
  await openLegPanel(leg, "Camera");
  const waits = leg.locator(".leg-waits");
  await expect(waits).toContainText("the leg's 4\u00a0s");
  await setIn(leg.locator('input[aria-label="Duration of leg 1 in seconds"]'), 10);
  await expect(waits).toContainText("the leg's 10\u00a0s");

  // The 3D mode decides what an open leg offers: Turns, and the flat-video advice.
  await first(zf); await page.click("#tab-route");
  ({ fold } = await openFold());
  await expect(fold.locator('input[aria-label="How far camera detour 1 circles"]')).toHaveCount(1);
  await page.click("#tab-style");
  const angle = page.locator("#style-panel details.view3d");
  if (!(await angle.evaluate((d: HTMLDetailsElement) => d.open))) await angle.locator("summary").first().click();
  await page.locator('input[name="view3d"][value="2d"]').check({ force: true });
  await page.click("#tab-route");
  ({ fold } = await openFold());
  await expect(fold.locator('input[aria-label="How far camera detour 1 circles"]')).toHaveCount(0);
  await expect(fold).toContainText("pushes in instead of turning");
  await page.click("#tab-style");
  await page.locator('input[name="view3d"][value="free"]').check({ force: true });
  await page.click("#tab-route");
  ({ fold } = await openFold());
  await expect(fold.locator('input[aria-label="How far camera detour 1 circles"]')).toHaveCount(1);
});
