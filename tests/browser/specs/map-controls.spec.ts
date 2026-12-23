import type { Locator, Page } from "@playwright/test";
import { creatorDetourTrip, creatorTrip } from "../creator";
import { expect, test } from "../fixtures";
import { COVERED, loadProject, mapSettled, routeReady, saveProject, settle } from "../helpers";

// The map's control bar (desktop): tilting or turning by hand switches the video to Free 3D.
test("control bar tilts and turns the editor map and switches to Free 3D", async ({ app: page }) => {
  await page.locator("text=Start from the demo").click();
  await routeReady(page);
  const readout = page.locator("#zoom-readout");
  expect(await readout.innerText()).not.toContain("tilt");
  await page.click('button[aria-label="Tilt up"]');
  await expect(readout).toContainText("tilt 10°", { timeout: 8000 });
  await page.click('button[aria-label="Turn right"]');
  await expect(readout).toContainText("turn 15°", { timeout: 8000 });
  await page.click("#tab-style");
  await expect(page.locator('input[name="view3d"][value="free"]')).toBeChecked();
  await expect(page.locator('input[data-bind="video.view3d.bearing"]')).toHaveValue("15");
  await page.click('button[aria-label="Tilt down"]');
  await expect(readout).not.toContainText("tilt", { timeout: 8000 });
});

const move = (at: number, zoom: number) => ({ at, zoom, angle: null, look: null });
const middle = async (target: Locator) => { const box = (await target.boundingBox())!; return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; };
/** Linear 4 s legs from 0:01; the first has two moves, the second (0:05–0:15) a wait, a move and a detour on arrival. */
async function itemsTrip(page: Page) {
  await page.locator("text=Start from the demo").click();
  await routeReady(page);
  const { cs } = creatorDetourTrip(creatorTrip(await saveProject(page)));
  cs.teams[0].legs[0].keys = [move(0.3, 8), move(0.6, 9)];
  Object.assign(cs.teams[0].legs[1], { duration: 8, hold: 2, waits: [{ at: 0.4, seconds: 1, note: "Lunch" }], keys: [move(0.8, 7)],
    cameraStops: [{ at: 1, hold: 1, flyIn: 0.5, flyOut: 0.5, view: { look: "marker", zoomBy: 2 } }] });
  await loadProject(page, cs);
  await settle(page);
  await mapSettled(page);
}

// Where a place on the route is and what becomes a count is checked in tests/unit/model/map-places.test.ts.
test("items on the map: one selection, sliding along the leg, cancel, one undo step, keys, counts", async ({ app: page }) => {
  test.setTimeout(120_000);
  await itemsTrip(page);
  const pins = page.locator(".map-item"), pin = (key: string) => page.locator(`.map-item[data-key="${key}"]`), wait = pin("1:wait:0");
  const at = async () => (await saveProject(page)).teams[0].legs[1].waits[0].at;
  const time = async () => Number(await page.getAttribute("#scrubber", "data-time"));
  await expect(pins).toHaveCount(0);

  // Off at first; no leg open: small icons of the whole trip. A click opens the card and moves the play head; the map stays.
  await page.click("#items-button");
  await expect(pins).toHaveCount(5);
  await expect(wait).toHaveText("");
  const spot = await middle(wait);
  await page.mouse.click(spot.x, spot.y);
  await expect(page.locator(".leg").nth(1).locator(".leg-waits .item-card > details[open]")).toBeVisible();
  await expect(wait).toHaveClass(/is-picked/);
  await expect(wait).toContainText("Lunch 1");
  await expect(pins).toHaveCount(3);
  expect(await time()).toBeCloseTo(7.8, 0);
  await page.click("#closeup-button");
  const lane = page.locator('#leg-closeup .lane-item[data-key="wait:0"]');
  await expect(lane).toHaveClass(/is-picked/);
  await mapSettled(page);

  // A drag shows its place and second, and takes the close-up along; Escape puts everything back.
  const from = await middle(wait), arrival = await middle(page.locator(".pin").nth(2)), seen = (await lane.boundingBox())!.x;
  const goal = { x: from.x + (arrival.x - from.x) * 0.5, y: from.y + (arrival.y - from.y) * 0.5 };
  const pull = async () => { await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(goal.x, goal.y, { steps: 6 }); await settle(page); };
  await pull();
  await expect(wait).toContainText(/Lunch from 0:\d\d\.\d · \d+.% of the way/);
  const held = await middle(wait);
  expect(Math.hypot(held.x - goal.x, held.y - goal.y), "the pin is under the hand").toBeLessThan(15);
  expect((await lane.boundingBox())!.x).toBeGreaterThan(seen + 30);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await settle(page);
  expect(await at()).toBe(0.4);
  await expect(wait).toContainText("Lunch 1");
  // Let go, and one undo.
  await pull();
  await page.mouse.up();
  await settle(page);
  expect(await at()).toBeCloseTo(0.7, 1);
  await page.click("#undo-button");
  await settle(page);
  expect(await at()).toBe(0.4);

  // The same with a finger, held a moment first: it slides, and no map menu opens.
  const touch = await page.context().newCDPSession(page);
  const finger = (type: "touchStart" | "touchMove" | "touchEnd", ...touchPoints: { x: number; y: number }[]) => touch.send("Input.dispatchTouchEvent", { type, touchPoints });
  await mapSettled(page);
  const start = await middle(wait), step = (share: number) => ({ x: start.x + (goal.x - from.x) * share, y: start.y + (goal.y - from.y) * share });
  /** Whether a long press on the pin reaches the map, which opens its menu. */
  const reachesMap = () => wait.evaluate((pin) => {
    let reached = false;
    const map = pin.closest(".maplibregl-canvas-container")!, note = () => { reached = true; };
    map.addEventListener("contextmenu", note, { once: true });
    pin.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    map.removeEventListener("contextmenu", note);
    return reached;
  });
  await finger("touchStart", start);
  expect(await reachesMap()).toBe(false);
  for (const share of [0.2, 0.5, 0.8, 1]) await finger("touchMove", step(share));
  expect(await reachesMap()).toBe(false);
  await expect(wait).toContainText("Lunch from");
  await expect(page.locator("[role=menu]")).toHaveCount(0);
  await finger("touchEnd");
  await settle(page);
  expect(await at()).toBeCloseTo(0.7, 1);
  await page.click("#undo-button");
  await settle(page);
  expect(await at()).toBe(0.4);

  // Beside the stop: pulled back, the detour is on the way.
  const detour = pin("1:detour:0"), beside = await middle(detour);
  await expect(detour).toContainText("on arrival");
  await page.mouse.move(beside.x, beside.y);
  await page.mouse.down();
  await page.mouse.move(beside.x + (from.x - arrival.x) * 0.4, beside.y + (from.y - arrival.y) * 0.4, { steps: 6 });
  await page.mouse.up();
  await settle(page);
  const pulled = (await saveProject(page)).teams[0].legs[1].cameraStops[0].at;
  expect(pulled).toBeGreaterThan(0.6);
  expect(pulled).toBeLessThan(0.9);
  await expect(detour).not.toContainText("on arrival");

  // Keyboard: one tab stop; the arrows go between items and leave the map alone; Shift moves; Enter goes on in the card.
  await expect(page.locator('.map-item[tabindex="0"]')).toHaveCount(1);
  await wait.focus();
  const still = await middle(page.locator(".pin").first());
  await page.keyboard.press("Shift+ArrowRight");
  await settle(page);
  await expect(page.locator("#items-said")).toContainText("Lunch from");
  await expect(wait).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(wait).not.toBeFocused();
  await expect(page.locator(".map-item:focus")).toHaveCount(1);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await expect(page.locator(".leg").nth(1).locator(".leg-waits .card-line")).toBeFocused();
  expect(await at()).toBeGreaterThan(0.4);
  await mapSettled(page);
  expect(await middle(page.locator(".pin").first())).toEqual(still);

  await page.locator("#tab-route").focus();
  // Far out they become counts; a click lists them.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(page.locator(".leg.is-open")).toHaveCount(0);
  for (let k = 0; k < 3; k += 1) { await page.click(".maplibregl-ctrl-zoom-out"); await mapSettled(page); }
  await page.locator(".map-item.is-count").first().click();
  await page.locator("[role=menu] [role=menuitem]").first().click();
  await expect(page.locator(".map-item.is-picked")).toHaveCount(1);
});

test("items on the map: hidden while editing, in the video and on phones; Wait here and Camera move here", async ({ app: page }) => {
  await itemsTrip(page);
  const pins = page.locator(".map-item");
  await page.click("#items-button");
  await expect(pins).toHaveCount(5);
  await page.click("#edit-button");
  await expect(pins).toHaveCount(0);
  await expect(page.locator("#items-button")).toBeDisabled();
  await page.click("#edit-button");
  await expect(pins).toHaveCount(5);
  await page.locator("#view-video").check({ force: true });
  await expect(pins).toHaveCount(0);
  await page.locator("#view-map").check({ force: true });
  await expect(pins).toHaveCount(5);

  // On the route between the wait and the move of the second leg.
  const wait = await middle(page.locator('.map-item[data-key="1:wait:0"]')), key = await middle(page.locator('.map-item[data-key="1:move:0"]'));
  const click = async (share: number, item: string) => {
    await page.mouse.click(wait.x + (key.x - wait.x) * share, wait.y + (key.y - wait.y) * share, { button: "right" });
    await page.locator("[role=menuitem]", { hasText: item }).click();
    await settle(page);
  };
  await click(0.6, "Wait here");
  await expect(page.locator('.map-item[data-key="1:wait:1"]')).toHaveClass(/is-picked/);
  const { waits, keys } = (await saveProject(page)).teams[0].legs[1];
  expect(waits).toHaveLength(2);
  expect(waits[1].at).toBeGreaterThan(0.5);
  expect(waits[1].at).toBeLessThan(0.75);
  expect(keys).toHaveLength(1);
  await click(0.3, "Camera move here");
  await expect(page.locator('.map-item[data-key="1:move:0"]')).toHaveClass(/is-picked/);
  expect((await saveProject(page)).teams[0].legs[1].keys).toHaveLength(2);

  // There and there again: the open leg is meant, not the first one on that stretch. An icon near a stop leaves it its clicks.
  const twice = await saveProject(page), [team] = twice.teams, { stopIds, legs } = team;
  const bare = { ...legs[1], waits: [], keys: [], cameraStops: [], hold: 0 };
  Object.assign(team, { stopIds: [stopIds[0], stopIds[1], stopIds[0], stopIds[1]], legs: [{ ...bare, keys: [move(0.02, 8)] }, bare, bare] });
  await loadProject(page, twice);
  await settle(page);
  await mapSettled(page);
  await expect(pins).toHaveCount(1);
  const ends = await middle(page.locator(".pin").nth(0)), other = await middle(page.locator(".pin").nth(1));
  await page.mouse.click(ends.x, ends.y);
  await expect(page.locator(".stop.is-open")).toHaveCount(1);
  await page.locator("#timeline .segment").nth(2).click();
  await mapSettled(page);
  await page.mouse.click((ends.x + other.x) / 2, (ends.y + other.y) / 2, { button: "right" });
  await page.locator("[role=menuitem]", { hasText: "Wait here" }).click();
  await settle(page);
  expect((await saveProject(page)).teams[0].legs.map((leg: { waits: unknown[] }) => leg.waits.length)).toEqual([0, 0, 1]);

  // Remembered; not on a phone.
  await page.reload();
  await page.locator("#editor-map canvas").waitFor({ state: "attached" });
  await routeReady(page);
  await expect(pins).not.toHaveCount(0);
  await page.setViewportSize(COVERED);
  await expect(pins).toHaveCount(0);
  await expect(page.locator("#items-button")).toBeHidden();
});
