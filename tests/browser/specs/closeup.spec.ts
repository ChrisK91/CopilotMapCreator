import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import { creatorDetourTrip, creatorTrip, scrubSeconds } from "../creator";
import { addHere, closePreview, loadProject, openItemCard, openLeg, openLegPanel, routeReady, saveProject, settle, stageIdle } from "../helpers";

// The close-up of a leg in the dock (computers). Where its items sit is checked in tests/unit/view/leg-items.test.ts;
// here: one selection with the list, through undo and Map | Video, the keyboard, and what stays off phones.

const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const move = (at: number, zoom: number) => ({ at, zoom, angle: null, look: null });

/** Linear 4 s legs from 0:01; the second leg (0:05–0:11) has two moves, a wait with a caption, a detour, a pause and an event. */
async function trip(page: Page) {
  await page.locator("text=Start from the demo").click();
  await routeReady(page);
  const { cs, total } = creatorDetourTrip(creatorTrip(await saveProject(page)));
  Object.assign(cs.teams[0].legs[1], { hold: 2, event: "Missed the train", waits: [{ at: 0.5, seconds: 1, note: "Lunch" }], keys: [move(0.2, 9), move(0.8, 7)],
    cameraStops: [{ at: 0.4, hold: 1, flyIn: 0.5, flyOut: 0.5, view: { look: "marker", zoomBy: 2 } }] });
  await loadProject(page, cs);
  await settle(page);
  return total + 2;
}
const time = async (page: Page) => Number(await page.getAttribute("#scrubber", "data-time"));

test("close-up: one selection with the list, through undo and Map | Video, keyboard, remembered", async ({ app: page }) => {
  test.setTimeout(120_000);
  const total = await trip(page);
  const closeup = page.locator("#leg-closeup"), item = (id: string) => closeup.locator(`.lane-item[data-item="${id}"]`);
  const lanes = () => closeup.locator(".closeup-lane").evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.lane));
  const leg = page.locator(".leg").nth(1);
  const openCard = (group: string) => leg.locator(`${group} .item-card > details[open] .card-title`);
  await expect(closeup).toBeHidden();

  // The leg under the play head, and only the lanes it needs; then the leg that is opened.
  await page.click("#closeup-button");
  await expect(closeup.locator(".closeup-title")).toContainText("Amsterdam");
  expect(await lanes()).toEqual(["marker"]);
  await page.locator("#timeline .segment").nth(1).click();
  await expect(leg).toHaveClass(/is-open/);
  await expect(closeup.locator(".closeup-pager")).toContainText("leg 2 of 4");
  expect(await lanes()).toEqual(["marker", "moves", "detours", "screen"]);

  // A click opens the card, shows the moment and marks the item in both bars; the keyboard stays, so Space plays.
  await item("move:1").click();
  await expect(openCard(".camera-moves")).toContainText("Move 2");
  expect(await time(page)).toBeCloseTo(8.2, 0);
  for (const id of ["#leg-closeup", "#timeline"]) await expect(page.locator(`${id} [data-item="move:1"]`)).toHaveClass(/is-picked/);
  await expect(item("move:1")).toBeFocused();
  // The other way round: a card opened in the list, and closed again.
  await openItemCard(leg.locator(".camera-moves"), 0);
  await expect(closeup.locator(".lane-item.is-picked")).toHaveAttribute("data-item", "move:0");
  await leg.locator(".camera-moves .card-line").nth(0).click();
  await expect(closeup.locator(".lane-item.is-picked")).toHaveCount(0);

  // Undo gives the project new objects and stops new ids: the same item stays picked, its card open. So does Map | Video.
  await item("move:1").click();
  await leg.locator('button[aria-label="More Zoom of move 2"]').click();
  await settle(page);
  await expect(item("move:1")).toContainText("zoom 7.5");
  await page.click("#undo-button");
  await settle(page);
  await expect(item("move:1")).toContainText("zoom 7 ·");
  await expect(item("move:1")).toHaveClass(/is-picked/);
  await expect(openCard(".camera-moves")).toContainText("Move 2");
  await page.locator("#view-video").check({ force: true });
  await expect(item("move:1")).toHaveClass(/is-picked/);
  // The picture and the list both stay usable beside the close-up: the drawer lies over the list, not the video.
  const [video, drawer] = [(await page.locator("#stage").boundingBox())!, (await leg.locator(".leg-drawer").boundingBox())!];
  expect(video.width).toBeGreaterThan(600);
  expect(drawer.x + drawer.width).toBeLessThanOrEqual(video.x);

  // "Use this view" in the video takes the video's camera; "Play this move" plays its stretch and stops.
  await stageIdle(page, () => scrubSeconds(page, 5.2, total));
  const zoom = Number((await page.innerText("#camera-zoom")).split("Zoom ")[1].split(" ")[0]);
  await leg.locator(".camera-moves details[open]").getByRole("button", { name: "Use this view" }).click();
  await settle(page);
  const taken = (await saveProject(page)).teams[0].legs[1].keys[1].zoom;
  expect(Math.abs(taken - zoom), `${taken} for the video's ${zoom}`).toBeLessThanOrEqual(0.3);
  await leg.locator(".camera-moves details[open]").getByRole("button", { name: "Play this move" }).click();
  await expect(page.locator("#play-button")).toHaveAttribute("aria-label", "Pause");
  await expect(page.locator("#play-button")).toHaveAttribute("aria-label", "Play", { timeout: 10_000 });
  expect(await time(page)).toBeLessThan(10);
  // Over the map it takes the map.
  await closePreview(page);
  await leg.locator(".camera-moves details[open]").getByRole("button", { name: "Use this view" }).click();
  await settle(page);
  expect((await saveProject(page)).teams[0].legs[1].keys[1].zoom).not.toBe(taken);

  // Fields of the leg are picked too: its event is on the glance card, so the drawer closes.
  await item("event:0").click();
  await expect(leg.locator(".leg-drawer")).toBeHidden();
  await expect(closeup.locator(".lane-item.is-picked")).toHaveAttribute("data-item", "event:0");

  // Keyboard: a lane is one tab stop, the arrows go between its items, Enter goes on in the card.
  await expect(closeup.locator('[data-lane=moves] .lane-item[tabindex="0"]')).toHaveCount(1);
  await item("move:0").focus();
  await page.keyboard.press("ArrowRight");
  await expect(item("move:1")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(leg.locator(".camera-moves .card-line").nth(1)).toBeFocused();

  // From leg to leg with its arrows, the list along; and it is still open after a reload.
  await closeup.getByRole("button", { name: "Next leg" }).click();
  await expect(page.locator(".leg").nth(2)).toHaveClass(/is-open/);
  await expect(closeup.locator(".closeup-pager")).toContainText("leg 3 of 4");
  await page.reload();
  await page.locator("#editor-map canvas").waitFor({ state: "attached" });
  await routeReady(page);
  await expect(closeup).toBeVisible();
  // Where the preview covers the editor there is none.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(closeup).toBeHidden();
  await expect(page.locator("#add-button")).toBeHidden();
});

test("close-up: dragging a wait, a move, a detour and the pause, cancel, one undo step, keys, a longer leg", async ({ app: page }) => {
  test.setTimeout(120_000);
  const total = await trip(page);
  await page.click("#closeup-button");
  await page.locator("#timeline .segment").nth(1).click();
  // Out of the way: things stick to the play head.
  await scrubSeconds(page, 5.3, total);
  const closeup = page.locator("#leg-closeup"), item = (id: string) => closeup.locator(`.lane-item[data-key="${id}"]`);
  const label = closeup.locator(".closeup-held"), card = page.locator(".leg").nth(1).locator(".leg-waits .item-card > details");
  const text = async (target: ReturnType<typeof item>) => (await target.innerText()).replaceAll("\u00a0", " ").trim();
  /** The leg in the project, and in what the browser keeps. */
  const leg = async () => { const { waits, keys, cameraStops, hold, duration } = (await saveProject(page)).teams[0].legs[1]; return { waits, keys, cameraStops, hold, duration }; };
  const kept = () => page.evaluate(() => JSON.parse(localStorage.getItem("waypoint-slop:autosave")!).teams[0].legs[1].waits[0].seconds);
  const px = async () => (await item("wait:0").boundingBox())!.width / (await leg()).waits[0].seconds;
  /** Takes an item in its middle, or by an edge, and moves it by `seconds`, still holding it. */
  const drag = async (id: string, edge: "start" | "end" | null, seconds: number) => {
    const target = edge ? item(id).locator(`[data-grip=${edge}]`) : item(id);
    await target.scrollIntoViewIfNeeded();
    const scale = await px(), box = (await target.boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + seconds * scale, y, { steps: 6 });
  };
  const start = await leg();

  // Stretching the wait: the leg keeps its length and says so, the wait as it was stays as a dashed box.
  const before = (await item("wait:0").boundingBox())!;
  await drag("wait:0", "end", 1);
  expect(await text(label)).toBe("Lunch 2 s · the way takes 2 s instead of 3 s");
  await expect(closeup.locator(".closeup-stays")).toHaveText("the leg stays 4\u00a0s");
  const [now, was] = [(await item("wait:0").boundingBox())!, (await closeup.locator(".lane-was").boundingBox())!];
  expect(now.width).toBeCloseTo(before.width * 2, -1);
  expect(now.x, "its start moves to the left").toBeLessThan(before.x - 20);
  expect([was.x, was.width].map(Math.round)).toEqual([before.x, before.width].map(Math.round));
  expect(await time(page), "the video stands at the wait's end").toBeCloseTo(8, 1);
  await settle(page);
  expect(await kept(), "half a drag isn't saved").toBe(1);
  await page.mouse.up();
  await expect(label).toHaveCount(0);
  expect((await leg()).waits).toEqual([{ at: 0.5, seconds: 2, note: "Lunch" }]);
  // Its card opens and says what the wait costs. One undo step.
  await expect(card).toHaveAttribute("open", "");
  expect(await text(card.locator(".wait-cost"))).toBe("Comes out of the leg's 4 s: the marker does the way in 2 s, 2 × as fast as without waits. Make the leg 2 s longer");
  await page.click("#undo-button");
  expect(await leg()).toEqual(start);
  // It gets no longer than the leg allows, and says why; Escape puts it and the play head back.
  const head = await time(page);
  await drag("wait:0", "end", 4);
  await expect(label).toContainText("waits take at most 80");
  await page.keyboard.press("Escape");
  await expect(label).toHaveCount(0);
  await page.mouse.up();
  expect(await leg()).toEqual(start);
  expect(await time(page)).toBe(head);

  // The wait itself, a move (its time), an automatic move's edge, a detour up to the arrival, its stay, the pause.
  await drag("wait:0", null, 0.3);
  await expect(label).toContainText("Lunch from 0:06.8");
  await page.mouse.up();
  expect((await leg()).waits[0].at).toBeCloseTo(0.6, 2);
  await drag("move:0", null, 0.4);
  await page.mouse.up();
  expect((await leg()).keys[0].at).toBeCloseTo(0.3, 2);
  await drag("move:1", "start", 1);
  await expect(label).toContainText("Move 2 takes 1\u00a0s");
  await page.mouse.up();
  expect((await leg()).keys[1]).toMatchObject({ at: 0.8, seconds: 1, anchor: "end" });
  await drag("detour:0", null, 2.77);
  await expect(label).toContainText("Detour 1 on arrival");
  await page.mouse.up();
  expect((await leg()).cameraStops[0].at).toBe(1);
  await drag("detour:0", "end", 0.5);
  await page.evaluate(() => window.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 1 })));
  await expect(label).toHaveCount(0);
  await page.mouse.up();
  expect((await leg()).cameraStops[0].hold).toBe(1);
  await drag("detour:0", "end", 0.5);
  await page.mouse.up();
  expect((await leg()).cameraStops[0].hold).toBe(1.5);
  await drag("pause:0", "end", 0.5);
  await expect(label).toContainText("Pause 2.5\u00a0s");
  await page.mouse.up();
  expect((await leg()).hold).toBe(2.5);

  // Keys: Shift moves, Alt changes the length, in tenths with both. The item keeps the keyboard and the value is said.
  const said = page.locator("#closeup-said");
  await item("move:0").focus();
  await page.keyboard.press("Shift+ArrowLeft");
  await expect(said).toHaveText(/^Move 1 at 0:06\.1, 2[78]\u00a0% of the time$/);
  await expect(item("move:0")).toBeFocused();
  await item("wait:0").focus();
  await page.keyboard.press("Alt+ArrowRight");
  await page.keyboard.press("Alt+Shift+ArrowRight");
  await expect(said).toHaveText(/^Lunch 1\.6\u00a0s, the way takes 2\.4\u00a0s/);
  await expect(item("wait:0")).toBeFocused();
  expect((await leg()).waits[0].seconds).toBe(1.6);

  // The other way: the leg gets longer by the wait, the way takes as long as without it, and there is no more to add.
  await item("wait:0").click();
  await card.locator(".wait-longer").click();
  expect((await leg()).duration).toBe(5.6);
  await expect(card.locator(".wait-cost")).toContainText("does the way in 4\u00a0s");
  await expect(card.locator(".wait-longer")).toBeHidden();
  await page.click("#undo-button");
  expect((await leg()).duration).toBe(4);
  await expect(card.locator(".wait-longer")).toBeVisible();
});

test("Add at …: the play head's place, what is there already, a new item picked", async ({ app: page }) => {
  const total = await trip(page);
  await page.click("#closeup-button");
  await scrubSeconds(page, 2, total);
  await expect(page.locator("#add-label")).toHaveText("Add at 0:02.0");
  // Over the map: the leg opens with the new card, and the close-up has the item, picked. M opens the menu too.
  await page.keyboard.press("m");
  await addHere(page, /^Camera move/);
  await expect(page.locator(".leg").nth(0)).toHaveClass(/is-open/);
  await expect(page.locator('#leg-closeup .lane-item[data-item="move:0"]')).toHaveClass(/is-picked/);
  const leg = await openLeg(page, 0);
  await openLegPanel(leg, "Timing");
  await leg.locator(".leg-waits").getByRole("button", { name: /Add a wait/ }).click();
  await settle(page);
  const added = (await saveProject(page)).teams[0].legs[0];
  expect(added.keys).toHaveLength(1);
  expect(added.waits).toHaveLength(1);
  await page.locator('#leg-closeup .lane-item[data-item="wait:0"]').first().click();
  await expect(leg.locator(".leg-waits .item-card > details")).toHaveAttribute("open", "");
  // In the wait there can't be a second one: the menu opens the one that is there.
  await leg.locator(".leg-waits .card-line").click();
  await addHere(page, /^Wait 1/);
  await expect(leg.locator(".leg-waits .item-card > details")).toHaveAttribute("open", "");
  expect((await saveProject(page)).teams[0].legs[0].waits).toHaveLength(1);
});

test("close-up and Add at …: undo behind the open menu, outside the previewed part, photos, In/out", async ({ app: page }) => {
  test.setTimeout(90_000);
  const total = await trip(page);
  const data = await saveProject(page);
  // Photos where the third leg ends, a stop the marker leaves at once; the video cut where it starts (0:11).
  data.stops.find((stop: any) => stop.id === data.teams[0].stopIds[3]).photos = [PIXEL];
  data.video.cuts = [data.teams[0].stopIds[2]];
  await loadProject(page, data);
  await settle(page);
  await page.click("#closeup-button");
  const item = (id: string) => page.locator(`#leg-closeup .lane-item[data-item="${id}"]`);
  const leg = page.locator(".leg").nth(1);

  // Photos open their stop; the close-up stays on the leg that brings them, also from a play head on an earlier leg.
  await page.locator("#timeline .segment").nth(2).click();
  await scrubSeconds(page, 2, total);
  await item("photos:0").click();
  await expect(page.locator(".stop").nth(3)).toHaveClass(/is-open/);
  await expect(page.locator("#leg-closeup .closeup-pager")).toContainText("leg 3 of 4");
  await expect(item("photos:0")).toHaveClass(/is-picked/);

  // Undo while the menu is open closes it: what it offers belongs to the trip before the undo.
  await page.locator("#timeline .segment").nth(1).click();
  await leg.locator('.leg-info button[aria-label="More Pause at end"]').click();
  await settle(page);
  await scrubSeconds(page, 7.5, total + 0.5);
  await addHere(page);
  await page.keyboard.press("Control+z");
  await expect(page.locator(".popover-add")).toHaveCount(0);
  await addHere(page, /^Camera move/);
  await settle(page);
  expect((await saveProject(page)).teams[0].legs[1].keys).toHaveLength(3);
  await expect(item("move:1")).toHaveClass(/is-picked/);
  // Undone, the added move is gone: no other one takes its place as the picked one.
  await page.click("#undo-button");
  await settle(page);
  await expect(item("move:1")).toContainText("zoom 7");
  await expect(page.locator(".lane-item.is-picked, .tl-mark.is-picked")).toHaveCount(0);

  // In/out holds for Play, not for "Play this move": it plays outside of it, and the stretch stays.
  await page.locator("#view-video").check({ force: true });
  await scrubSeconds(page, 1, total); await page.keyboard.press("i");
  await scrubSeconds(page, 2, total); await page.keyboard.press("o");
  await item("move:1").click();
  await leg.locator(".camera-moves details[open]").getByRole("button", { name: "Play this move" }).click();
  await expect(page.locator("#play-button")).toHaveAttribute("aria-label", "Pause");
  await expect(page.locator("#play-button")).toHaveAttribute("aria-label", "Play", { timeout: 10_000 });
  expect(await time(page)).toBeGreaterThan(8);
  await expect(page.locator("#range-text")).toContainText("0:01.0 – 0:02.0");

  // In a part "Add at …" says the play head's time; something picked outside the part shows in the whole video.
  await page.locator("#part-select").selectOption("1");
  await expect(page.locator("#add-label")).toHaveText(`Add at ${await page.innerText("#timeline .playhead-bubble")}`);
  await expect(page.locator("#add-label")).toHaveText("Add at 0:11.0");
  await item("move:1").click();
  await expect(page.locator("#part-select")).toHaveValue("");
  await expect(page.locator("#add-label")).toHaveText("Add at 0:08.2");

  // The mark on the bar is still there after the window was as narrow as a phone's.
  const mark = page.locator('#timeline .tl-mark[data-item="move:1"]');
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 700, height: 900 });
  await expect(mark).not.toHaveClass(/is-picked/);
  await page.setViewportSize(size);
  await expect(mark).toHaveClass(/is-picked/);

  // In a low window the picture keeps a usable size; the close-up scrolls.
  await page.setViewportSize({ width: 1024, height: 700 });
  await expect.poll(async () => (await page.locator("#stage").boundingBox())!.width).toBeGreaterThan(400);
});
