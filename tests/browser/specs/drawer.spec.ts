import { expect, test } from "../fixtures";
import { loadProject, openLeg, openLegPanel, saveProject, settle } from "../helpers";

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
  expect(card!.height, "glance card height").toBeLessThan(380);

  // Four tabs, one panel at a time; the arrow keys move between tabs.
  await openLegPanel(leg, "Look");
  await expect(leg.locator(".drawer-tab")).toHaveText(["Look", "Camera", "Timing"]);
  await expect(leg.locator('.leg-details select:has(option[value=dashed])')).toBeVisible();
  await expect(leg.locator('.leg-details [aria-label="Camera motion for this leg"]')).toBeHidden();
  await leg.locator('.drawer-tab[data-tab="Look"]').focus();
  await page.keyboard.press("ArrowRight");
  await expect(leg.locator('.drawer-tab[data-tab="Camera"]')).toHaveAttribute("aria-selected", "true");
  await leg.locator('.drawer-tab[data-tab="Look"]').click();
  await leg.locator("select:has(option[value=dashed])").selectOption("dashed");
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
  await expect(page.locator('[data-shot="1"] select').first()).toBeFocused();
  await page.locator(".leg-drawer:visible .drawer-back").click();

  // Narrow screen: the drawer replaces the list (same width, with a Back button).
  await page.setViewportSize({ width: 1100, height: 800 });
  await openLegPanel(page.locator(".leg").nth(1), "Camera");
  const narrow = (await page.locator(".leg-drawer:visible").boundingBox())!;
  const list = (await page.locator(".panel").boundingBox())!;
  expect(Math.abs(narrow.x - list.x) + Math.abs(narrow.width - list.width)).toBeLessThan(2);
  await page.locator(".leg-drawer:visible .drawer-back").click();
  await expect(page.locator(".leg-drawer:visible")).toHaveCount(0);

  // The timeline's Edit for an event goes to the card, so a drawer that covers it closes.
  const event = page.locator(".leg").nth(1).locator(".leg-info input[aria-label^='Event']");
  await event.fill("Pretzel");
  await event.press("Tab");
  await settle(page);
  await openLegPanel(page.locator(".leg").nth(1), "Camera");
  await page.locator("#timeline .tl-mark[data-kind=event]").click();
  await page.locator(".popover, .tl-pop").locator("button", { hasText: "Edit" }).click();
  await expect(event).toBeFocused();
  await expect(page.locator(".leg-drawer:visible")).toHaveCount(0);
});
