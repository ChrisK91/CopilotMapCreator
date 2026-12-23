import { expect, test } from "../fixtures";
import { closePreview, COVERED, loadProject, openItemCard, openLeg, openLegPanel, pickSegment, saveProject, segmentValue, settle } from "../helpers";

// The open leg: a short glance card (mode, duration, pause, event) and a drawer with every other setting.
const PLACES: [string, number, number][] = [["Berlin", 52.52, 13.4], ["Dresden", 51.05, 13.74], ["Prague", 50.08, 14.43], ["Vienna", 48.21, 16.37]];
const trip = () => ({
  format: "waypoint-slop-project", version: 3,
  stops: PLACES.map(([name, lat, lng], i) => ({ id: `s${i}`, name, lat, lng })),
  teams: [{ id: "t1", name: "Me", stopIds: PLACES.map((_, i) => `s${i}`), legs: PLACES.slice(1).map(() => ({ mode: "road", duration: 6 })) }],
});

test("leg drawer: glance card, tabs, J/K from leg to leg, Back, beside the list and over it", async ({ app: page }) => {
  test.setTimeout(90_000);
  await loadProject(page, trip());
  const leg = await openLeg(page, 0);

  // The glance card has what most legs need and the open leg stays short; the rest sits behind one button.
  await expect(leg.locator(".leg-info input[aria-label^='Event']")).toBeVisible();
  await expect(leg.locator('.leg-info input[aria-label="Pause at end"]')).toBeVisible();
  await expect(leg.locator(".leg-drawer")).toBeHidden();
  const card = await leg.locator(".leg-open").boundingBox();
  // Five values of a line each: travel mode, duration, pause, event, map look.
  expect(card!.height, "glance card height").toBeLessThan(410);

  // Four tabs, one panel at a time; the arrow keys move between tabs.
  // Opened by the person, the keyboard goes on in the drawer.
  await openLegPanel(leg);
  await expect(leg.locator('.drawer-tab[aria-selected="true"]')).toBeFocused();
  await expect(leg.locator(".drawer-title")).toHaveText("Berlin → Dresden");
  await openLegPanel(leg, "Look");
  await expect(leg.locator(".drawer-tab")).toHaveText(["Look", "Camera", "Timing"]);
  await expect(leg.locator('.leg-details [aria-label="Line"]')).toBeVisible();
  await expect(leg.locator('.leg-details [aria-label="Camera motion for this leg"]')).toBeHidden();
  await leg.locator('.drawer-tab[data-tab="Look"]').focus();
  await page.keyboard.press("ArrowRight");
  await expect(leg.locator('.drawer-tab[data-tab="Camera"]')).toHaveAttribute("aria-selected", "true");
  await leg.locator('.drawer-tab[data-tab="Look"]').click();
  await pickSegment(leg, "Line", "dashed");
  await settle(page);

  // A value that comes from the video reads muted; the leg's own reads plain, has a ↺ and a dot on its tab.
  const shape = leg.locator("select:has(option[value=auto]):has(option[value=pin])");
  await expect(shape).toHaveClass(/is-inherited/);
  await expect(leg.locator(".drawer-tab.has-own")).toHaveCount(0);
  await shape.selectOption("pin");
  await expect(shape).not.toHaveClass(/is-inherited/);
  await expect(leg.locator('.drawer-tab[data-tab="Look"]')).toHaveClass(/has-own/);
  await leg.locator('.inherit-field button[aria-label="Use the video\'s setting"]:visible').click();
  await expect(shape).toHaveClass(/is-inherited/);
  await expect(leg.locator(".drawer-tab.has-own")).toHaveCount(0);
  // The same for a segmented control and the zoom; one of the choices gives the value back.
  await openLegPanel(leg, "Camera");
  const view = leg.locator('[aria-label="View of this leg"]');
  await expect(view).toHaveClass(/is-inherited/);
  await pickSegment(leg, "View of this leg", "overview");
  await expect(view).not.toHaveClass(/is-inherited/);
  await expect(leg.locator('.drawer-tab[data-tab="Camera"]')).toHaveClass(/has-own/);
  await pickSegment(leg, "View of this leg", "auto");
  await leg.locator('button[aria-label="Less Zoom"]').click();
  await expect(leg.locator('.drawer-tab[data-tab="Camera"]')).toHaveClass(/has-own/);
  await leg.locator('button[aria-label="Use the video\'s zoom"]').click();
  await expect(leg.locator(".drawer-tab.has-own")).toHaveCount(0);
  await openLegPanel(leg, "Look");
  await settle(page);

  // Wide screen: beside the list, over the map's edge. J and K go from leg to leg and keep it open.
  const panel = (await page.locator(".panel").boundingBox())!;
  const drawer = (await leg.locator(".leg-drawer").boundingBox())!;
  expect(Math.abs(drawer.x - (panel.x + panel.width))).toBeLessThan(2);
  await page.locator(".leg").nth(0).locator(".leg-summary").focus();
  await page.keyboard.press("j");
  await expect(page.locator(".leg").nth(1)).toHaveClass(/is-open/);
  await expect(page.locator(".leg").nth(1).locator(".leg-drawer")).toBeVisible();
  await expect(page.locator(".leg").nth(1).locator('.drawer-tab[aria-selected="true"]')).toHaveText("Look");

  // Escape closes it and puts the focus back on the button; the stop between legs is no longer skipped.
  await page.locator(".leg").nth(1).locator('.drawer-tab[data-tab="Look"]').focus();
  await page.keyboard.press("Escape");
  await expect(page.locator(".leg-drawer:visible")).toHaveCount(0);
  await expect(page.locator(".leg").nth(1).locator(".leg-more-button")).toBeFocused();
  const saved = await saveProject(page);
  expect(saved.teams[0].legs[0].line).toBe("dashed");

  // The drawer goes with its leg: closed by Escape on the map, the leg opens again with just its card.
  await openLegPanel(page.locator(".leg").nth(1), "Look");
  await page.locator(".leg").nth(1).locator(".leg-summary").focus();
  await page.keyboard.press("Escape");
  await expect(page.locator(".leg.is-open")).toHaveCount(0);
  await page.locator(".leg").nth(1).locator(".leg-summary").click();
  await expect(page.locator(".leg").nth(1).locator(".leg-more-button")).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".leg-drawer:visible")).toHaveCount(0);
  // "Show an area here" opens the tab its field is on, and goes to it.
  await page.locator(".stop").nth(2).locator('button[title="More actions"]').click();
  await page.locator(".popover-item", { hasText: "Show an area here" }).click();
  await expect(segmentValue(page.locator('[data-shot="1"]'), "Camera after arriving")).toBeFocused();
  await page.locator(".leg-drawer:visible .drawer-back").click();

  // Narrow screen: the drawer replaces the list (same width, with a Back button).
  await page.setViewportSize({ width: 1100, height: 800 });
  await openLegPanel(page.locator(".leg").nth(1), "Camera");
  const narrow = (await page.locator(".leg-drawer:visible").boundingBox())!;
  const list = (await page.locator(".panel").boundingBox())!;
  expect(Math.abs(narrow.x - list.x) + Math.abs(narrow.width - list.width)).toBeLessThan(2);
  await page.locator(".leg-drawer:visible .drawer-back").click();
  await expect(page.locator(".leg-drawer:visible")).toHaveCount(0);

  // An event on the timeline goes to the glance card, so a drawer that covers it closes. A click leaves the keyboard
  // on the timeline (Space plays); Enter takes it into the card.
  const event = page.locator(".leg").nth(1).locator(".leg-info input[aria-label^='Event']");
  await event.fill("Pretzel");
  await event.press("Tab");
  await settle(page);
  await openLegPanel(page.locator(".leg").nth(1), "Camera");
  const mark = page.locator("#timeline .tl-mark[data-kind=event]");
  await mark.click();
  await expect(page.locator(".leg-drawer:visible")).toHaveCount(0);
  await expect(mark).toBeFocused();
  await mark.press("Enter");
  await expect(event).toBeFocused();
});

// Camera moves, detours and waits are one-line cards: one open at a time; play shows each in the video, on a phone with its card under the bar.
test("leg cards: one open at a time, kept when the list is drawn again, edited in the preview", async ({ app: page }) => {
  test.setTimeout(90_000);
  const project: any = trip();
  Object.assign(project.teams[0].legs[1], { mode: "flight", duration: 8, hold: 2,
    keys: [{ at: 0.2, zoom: 9, angle: null, look: null }, { at: 0.8, zoom: 7, angle: null, look: null }],
    waits: [{ at: 0.5, seconds: 2, note: "Lunch" }],
    cameraStops: [{ at: 0.4, hold: 1, flyIn: 0.5, flyOut: 0.5, view: { look: "marker", zoomBy: 2 } }] });
  await loadProject(page, project);
  const leg = await openLeg(page, 1);
  await openLegPanel(leg, "Camera");
  const moves = leg.locator(".camera-moves"), detours = leg.locator(".camera-stops"), waits = leg.locator(".leg-waits");
  await expect(leg.locator(".item-card > details[open]")).toHaveCount(0);
  await expect(detours.locator(".card-title")).toHaveText("Detour 1 · 40 %");
  /** The labels' look and column, and the controls' column, of the open card in `group`. */
  const looks = (group: typeof moves) => group.locator(".item-card > details[open]").evaluate((card) => {
    const left = card.getBoundingClientRect().left, rows = Array.from(card.querySelectorAll<HTMLElement>(".card-body > .card-row")).filter((row) => row.offsetParent);
    return [...new Set(rows.map((row) => { const [label, control] = Array.from(row.children), { fontSize, fontWeight, textTransform, letterSpacing } = getComputedStyle(label); return [fontSize, fontWeight, textTransform, letterSpacing, Math.round(label.getBoundingClientRect().left - left), Math.round(control.getBoundingClientRect().left - left)].join(" "); }))];
  });
  await openItemCard(moves, 1);
  const look = await looks(moves);
  expect(look).toEqual([expect.stringContaining("uppercase")]);
  await openItemCard(detours);
  expect(await looks(detours), "a detour's card as a move's").toEqual(look);
  await expect(leg.locator(".item-card > details[open]")).toHaveCount(1);
  await openItemCard(moves, 1);
  // Moving it past the first move swaps them: the same move stays open, as move 1.
  const at = moves.locator('input[aria-label^="Where move 2 is"]');
  await at.fill("10"); await at.press("Tab");
  await expect(moves.locator(".item-card > details").nth(0)).toHaveAttribute("open", "");
  await expect(moves.locator(".card-title").nth(0)).toHaveText("Move 1 · 10 % of the time");
  await expect(moves.locator(".card-detail").nth(0)).toContainText("zoom 7 ");

  // On a computer the video shows the move, paused, beside its open card; Map | Video keeps the card.
  const watch = (group: typeof moves, k = 0) => group.locator(".card-preview").nth(k).click();
  await watch(moves);
  await expect(page.locator("#view-video")).toBeChecked();
  await expect(page.locator("#play-button")).toHaveAttribute("aria-label", "Play");
  await expect(moves.locator(".item-card > details").nth(0)).toHaveAttribute("open", "");
  await closePreview(page);
  await expect(moves.locator(".item-card > details").nth(0)).toHaveAttribute("open", "");

  // Where the preview covers the editor it opens paused at the move with its card under the bar; its change shows on return, the card still open.
  await page.setViewportSize(COVERED);
  const bar = page.locator("#phone-card");
  await watch(moves);
  await expect(bar.locator(".phone-title")).toContainText("Move 1 ·");
  await expect(page.locator("#play-button")).toHaveAttribute("aria-label", "Play");
  await bar.locator('button[aria-label="More Zoom of move 1"]').click();
  await closePreview(page);
  await expect(moves.locator(".card-detail").nth(0)).toContainText("zoom 7.5");
  await expect(moves.locator(".item-card > details").nth(0)).toHaveAttribute("open", "");
  await watch(detours);
  await expect(bar.locator(".phone-title", { hasText: "Detour 1 ·" })).toBeVisible();
  await closePreview(page);
  await openLegPanel(leg, "Timing");
  await openItemCard(waits);
  expect((await looks(waits)).length, "one label style and column").toBe(1);
  await watch(waits);
  await expect(bar.locator(".phone-title", { hasText: "Wait 1 ·" })).toBeVisible();
  await closePreview(page);
});
