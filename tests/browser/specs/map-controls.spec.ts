import type { Locator, Page } from "@playwright/test";
import { serializeProject } from "../../../src/model/project";
import { demo } from "../../fixtures/demo";
import { creatorDetourTrip, creatorTrip } from "../creator";
import { expect, test } from "../fixtures";
import { COVERED, loadProject, mapSettled, openLeg, openStop, routeReady, saveProject, settle } from "../helpers";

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

test("items on the map: labels keep clear of each other, of items and stops, as wide as they are drawn", async ({ app: page }) => {
  await itemsTrip(page);
  const data = await saveProject(page);
  data.teams[0].legs[0].waits = [0.4, 0.5, 0.62, 0.72].map((at) => ({ at, seconds: 1, note: "Würstel & WIMMELBILD" }));
  await loadProject(page, data);
  await page.click("#items-button");
  await openLeg(page, 0);
  await settle(page);
  await mapSettled(page);
  expect(await page.evaluate(() => {
    const boxes = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(selector)).filter((e) => e.offsetWidth).map((e) => ({ e, box: e.getBoundingClientRect() }));
    const chips = boxes(".map-item-chip"), pins = [...chips, ...boxes(".map-item.is-dot, .pin")];
    return { chips: chips.length > 1, tucked: document.querySelectorAll(".is-tucked").length > 0, over: chips.flatMap(({ e, box: a }) => pins.filter(({ e: other, box: b }) => other !== e && !other.contains(e) && a.left < b.right - 4 && a.right > b.left + 4 && a.top < b.bottom - 4 && a.bottom > b.top + 4).map(({ e: other }) => `${e.textContent} on ${other.textContent}`)) };
  })).toEqual({ chips: true, tucked: true, over: [] });
  // Without room it shows under the mouse.
  const tucked = page.locator(".map-item:has(> .is-tucked)").first();
  await tucked.hover();
  await expect(tucked.locator(".map-item-chip")).toBeVisible();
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

// The sums (every shape of video, tilt, up north, the date line) are in tests/unit/model/view-frame.test.ts.
test("a detour's view is a frame on the map: drag, pull a corner, cancel, a finger, keys", async ({ app: page }) => {
  test.setTimeout(120_000);
  await itemsTrip(page);
  const cs = await saveProject(page);
  // A view north of the middle of the second leg.
  const [a, b] = cs.teams[0].stopIds.slice(1, 3).map((id: string) => cs.stops.find((stop: { id: string }) => stop.id === id));
  cs.teams[0].legs[1].cameraStops = [{ at: 0.6, hold: 1, flyIn: 0.5, flyOut: 0.5, view: { look: "place", name: "Lunch", center: [(a.lat + b.lat) / 2 + 0.35, (a.lng + b.lng) / 2 + 0.6], zoom: 8, pitch: 0, bearing: 0 } }];
  await loadProject(page, cs);
  await settle(page);
  await page.click("#items-button");
  const label = page.locator(".view-frame-label"), line = page.locator(".view-frame-inside"), corner = page.locator(".view-frame-corner").nth(2);
  const view = async () => (await saveProject(page)).teams[0].legs[1].cameraStops[0].view;
  const box = async () => (await line.boundingBox())!;
  await expect(label).toBeHidden();
  await page.locator('.map-item[data-key="1:detour:0"]').click();
  await expect(label).toHaveText("1 · 1\u00a0s");
  await mapSettled(page);
  const before = await view(), first = await box(), pin = await middle(page.locator(".pin").nth(1));
  expect(first.width / first.height).toBeCloseTo(16 / 9, 1);

  // Moved by its edge; Escape puts it back, letting go writes one undo step. The map stays.
  const hold = { x: first.x + first.width * 0.4, y: first.y };
  const drag = async (from: { x: number; y: number }, x: number, y: number) => { await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(from.x + x, from.y + y, { steps: 5 }); await settle(page); };
  await drag(hold, 60, 30);
  await expect(label).toContainText("zoom 8 (Region)");
  expect((await box()).x - first.x).toBeCloseTo(60, 0);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await settle(page);
  expect(await view()).toEqual(before);
  await drag(hold, 60, 30);
  await page.mouse.up();
  await settle(page);
  const moved = await box();
  expect([moved.x - first.x, moved.y - first.y].map(Math.round)).toEqual([60, 30]);
  expect(await view()).toMatchObject({ zoom: 8, name: "Your view" });
  await expect(page.locator(".camera-stop")).toContainText("Your view · zoom 8");

  // A corner pulled to twice the size is a zoom less; the card says it.
  await drag(await middle(corner), moved.width / 2, moved.height / 2);
  await page.mouse.up();
  await settle(page);
  expect((await view()).zoom).toBe(7);
  expect((await box()).width / moved.width).toBeCloseTo(2, 1);
  await expect(page.locator(".camera-stop")).toContainText("Your view · zoom 7");
  for (const [zoom, center] of [[8, (await view()).center], [8, before.center]]) {
    await page.click("#undo-button");
    await settle(page);
    expect(await view()).toMatchObject({ zoom, center });
  }

  // A finger inside a small frame moves it too.
  const touch = await page.context().newCDPSession(page);
  const finger = (type: "touchStart" | "touchMove" | "touchEnd", ...touchPoints: { x: number; y: number }[]) => touch.send("Input.dispatchTouchEvent", { type, touchPoints });
  const inside = { x: first.x + first.width * 0.25, y: first.y + first.height * 0.8 };
  await finger("touchStart", inside);
  for (const share of [0.25, 0.5, 0.75, 1]) await finger("touchMove", { x: inside.x - 40 * share, y: inside.y + 20 * share });
  await finger("touchEnd");
  await settle(page);
  const now = await box();
  expect([now.x - first.x, now.y - first.y].map(Math.round)).toEqual([-40, 20]);
  await expect(page.locator("[role=menu]")).toHaveCount(0);

  // Keys on its label; a row of them is one undo step.
  await label.focus();
  for (const key of ["ArrowRight", "ArrowDown", "+"]) await page.keyboard.press(key);
  await settle(page);
  await expect(label).toBeFocused();
  await expect(page.locator("#items-said")).toHaveText("Zoom 8.5 (Region)");
  const keyed = await box();
  expect(Math.round(keyed.x + keyed.width / 2 - now.x - now.width / 2)).toBe(10);
  expect(await middle(page.locator(".pin").nth(1))).toEqual(pin);
  // Two keys before the map has drawn the first.
  await label.evaluate((button) => { for (const key of ["ArrowLeft", "ArrowUp"]) button.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
  await settle(page);
  const back = await box();
  expect([back.x - keyed.x, back.y - keyed.y].map(Math.round), "every key of a fast row counts").toEqual([-10, -10]);

  // Out of sight, its label waits at the edge of the map and leads there.
  await page.getByRole("region", { name: "Map" }).first().focus();
  for (let k = 0; k < 12; k += 1) { await page.keyboard.press("ArrowDown"); await mapSettled(page); }
  await expect(label).toHaveText("1 · 1\u00a0s · show");
  await label.click();
  await mapSettled(page);
  await expect(label).toHaveText("1 · 1\u00a0s");

  // Once it takes much of the map its inside is the map's again, for panning; the wheel goes through it at any size.
  const centre = await middle(line);
  await page.mouse.move(centre.x, centre.y);
  await expect(line).toHaveClass(/is-held/);
  await expect(async () => { await page.mouse.wheel(0, -400); await mapSettled(page); expect(await line.getAttribute("class")).not.toContain("is-held"); }).toPass();
});

test("on the globe nothing of the editor map shows through the planet, and what is picked there turns to the front", async ({ app: page }) => {
  const project = demo("solo");
  project.video.view = "globe";
  // Around the world, back to where it began.
  const places = [[50, 10], [40, 30], [-20, 150], [0, -150], [50, 10]];
  const [stop] = project.stops, [team] = project.teams;
  project.stops = places.map(([lat, lng], i) => ({ ...structuredClone(stop), id: `s${i}`, name: `S${i}`, lat, lng }));
  team.stopIds = project.stops.map(({ id }) => id);
  team.legs = places.slice(1).map(() => ({ ...structuredClone(team.legs[0]), mode: "line" as const }));
  team.legs[2].waits = [{ at: 0.5, seconds: 1, note: "" }];
  await loadProject(page, serializeProject(project));
  await mapSettled(page);
  /** How much each pin shows, and whether a click where it is would hit it. */
  const seen = () => page.locator(".map-stage .maplibregl-marker.pin").evaluateAll((pins) => pins.map((pin) => {
    const { x, y, width, height } = pin.getBoundingClientRect();
    return [getComputedStyle(pin).opacity, document.elementFromPoint(x + width / 2, y + height / 2) === pin].join(" ");
  }));
  await expect.poll(async () => (await seen()).slice(1, 4)).toEqual(["1 true", "0 false", "0 false"]);
  // Its items neither; the keyboard brings one to the front.
  await page.click("#items-button");
  const item = page.locator(".map-item-marker").first();
  await expect(item).toHaveCSS("opacity", "0");
  await page.locator(".stop-badge").first().focus();
  await page.keyboard.press("Shift");
  await item.locator("button").focus();
  await expect(item).toHaveCSS("opacity", "1");
  await page.click("#fit-button");
  await expect(item).toHaveCSS("opacity", "0");
  await openStop(page, 2);
  await mapSettled(page);
  await expect.poll(async () => (await seen())[2]).toBe("1 true");
});
