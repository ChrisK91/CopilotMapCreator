import { expect, test } from "../fixtures";
import { loadProject, openPreview, saveProject, settle, stopMenu } from "../helpers";

// Sections: named parts of the trip, the export cuts the person made in the list.
const PLACES: [string, number, number][] = [["Berlin", 52.52, 13.4], ["Dresden", 51.05, 13.74], ["Prague", 50.08, 14.43], ["Vienna", 48.21, 16.37], ["Salzburg", 47.8, 13.04], ["Munich", 48.14, 11.58]];
const trip = () => ({
  format: "waypoint-slop-project", version: 3,
  stops: PLACES.map(([name, lat, lng], i) => ({ id: `s${i}`, name, lat, lng })),
  teams: [{ id: "t1", name: "Me", stopIds: PLACES.map((_, i) => `s${i}`), legs: PLACES.slice(1).map(() => ({ mode: "road", duration: 6 })) }],
});

test("sections: made in the list, named, folded, joined with Undo, kept in files, names on the parts", async ({ app: page }) => {
  test.setTimeout(120_000);
  await loadProject(page, trip());
  // Simple first: a trip without sections has no headers.
  await expect(page.locator(".section-head")).toHaveCount(0);

  // A section starts at a stop: the first section appears with it, and the new one is ready to be named.
  await stopMenu(page, 2, "Start a new section here");
  const heads = page.locator(".section-head");
  await expect(heads).toHaveCount(2);
  await expect(heads.nth(1).locator(".section-name")).toBeFocused();
  await page.keyboard.type("Mountains");
  await page.keyboard.press("Tab");
  await heads.nth(0).locator(".section-name").fill("Coast and cities");
  await heads.nth(0).locator(".section-name").blur();
  // The header sits between the stop where the section begins and the leg out of it.
  expect(await heads.nth(1).evaluate((el) => [el.previousElementSibling?.querySelector<HTMLInputElement>(".stop-name")?.value, el.nextElementSibling?.className.split(" ")[0]])).toEqual(["Prague", "leg"]);
  await expect(heads.nth(1).locator(".section-info")).toContainText("Prague → Munich");
  await stopMenu(page, 4, "Start a new section here");
  await expect(heads).toHaveCount(3);
  await expect(heads.nth(2).locator(".section-name")).toBeFocused();
  await page.keyboard.type("Alps");
  await page.keyboard.press("Tab");

  // [ and ] move between the headers.
  await page.locator(".stop-badge").first().focus();
  await page.keyboard.press("]");
  await expect(heads.nth(0).locator(".section-fold")).toBeFocused();
  await page.keyboard.press("]");
  await expect(heads.nth(1).locator(".section-fold")).toBeFocused();
  await page.keyboard.press("[");
  await expect(heads.nth(0).locator(".section-fold")).toBeFocused();

  // Fold: the section's rows go (its picture row tells its legs), opening one of them unfolds it.
  await expect(page.locator(".stop:visible")).toHaveCount(6);
  await heads.nth(1).locator(".section-fold").click();
  await expect(page.locator(".stop:visible")).toHaveCount(4);
  await expect(heads.nth(1)).toHaveClass(/is-folded/);
  // From a header's menu all sections fold, and unfold again.
  await heads.nth(1).locator('button[title="More actions"]').click();
  await page.locator(".popover-item", { hasText: "Fold all sections" }).click();
  await expect(page.locator(".stop:visible")).toHaveCount(0);
  await heads.nth(1).locator('button[title="More actions"]').click();
  await page.locator(".popover-item", { hasText: "Unfold all sections" }).click();
  await expect(page.locator(".stop:visible")).toHaveCount(6);

  // Joining takes the cut and the name away, and says so with Undo.
  await settle(page); // the names are their own undo steps before the join is one
  await heads.nth(1).locator('button[title="More actions"]').click();
  await page.locator(".popover-item", { hasText: "Join with section 1" }).click();
  await expect(heads).toHaveCount(2);
  await expect(page.locator("#status")).toContainText("Joined “Mountains”");
  await page.locator("#status .link-button").click();
  await expect(heads).toHaveCount(3);
  await expect(heads.nth(1).locator(".section-name")).toHaveValue("Mountains");

  // "Watch from here" opens the preview where the section begins (its second: after the 6 s of the first leg).
  await heads.nth(1).locator('button[title="More actions"]').click();
  await page.locator(".popover-item", { hasText: "Watch from here" }).click();
  await expect(page.locator("#player")).toBeVisible();
  expect(Number((await page.locator("#scrubber").getAttribute("data-time")) ?? "0")).toBeGreaterThan(5);
  await page.click("#close-player");

  // Files keep the sections, with their names, and the parts are named after them.
  const saved = await saveProject(page);
  expect(Object.values(saved.video.sections).map((s: any) => s.name).sort()).toEqual(["Alps", "Coast and cities", "Mountains"]);
  expect(saved.video.cuts).toHaveLength(2);
  await loadProject(page, saved);
  await expect(heads).toHaveCount(3);
  await expect(heads.nth(2).locator(".section-name")).toHaveValue("Alps");
  await openPreview(page);
  await page.click("#parts-button");
  await expect(page.locator(".part-row .part-name")).toHaveCount(3);
  expect(await page.locator(".part-row .part-name").evaluateAll((els) => els.map((e) => e.firstChild?.textContent))).toEqual(["Coast and cities", "Mountains", "Alps"]);
  // The cuts of named sections are changed in the list, not by a tick; there are no automatic cuts to remove.
  await expect(page.locator("#parts-panel .cut-list input:disabled")).toHaveCount(2);
  await expect(page.locator("#parts-panel button", { hasText: /One video again|Remove automatic/ })).toHaveCount(0);
  // Splitting automatically leaves the sections as they are.
  await page.locator("#parts-panel .stepper-input").fill("10");
  await page.locator("#parts-panel .stepper-input").blur();
  await page.locator("#parts-panel button", { hasText: "Split automatically" }).click();
  await page.keyboard.press("Escape");
  await page.click("#close-player");
  const split = await saveProject(page);
  expect(Object.values(split.video.sections).map((s: any) => s.name).sort()).toEqual(["Alps", "Coast and cities", "Mountains"]);
  await expect(heads).toHaveCount(3);
});

test("day labels are offered as sections once, and a trip made of them keeps its names", async ({ app: page }) => {
  const data = trip();
  const labels = ["Day 1", "", "Day 2", "", "Day 3", ""];
  data.stops.forEach((stop: any, i) => { stop.label = labels[i]; });
  await loadProject(page, data);
  await expect(page.locator(".section-head")).toHaveCount(0);
  await page.locator("#tip button", { hasText: "Make sections" }).click();
  const names = page.locator(".section-name");
  await expect(names).toHaveCount(3);
  expect(await names.evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))).toEqual(["Day 1", "Day 2", "Day 3"]);
  await expect(page.locator("#status")).toContainText("Made 3 sections");
  await expect(page.locator("#tip button", { hasText: "Make sections" })).toHaveCount(0);
});
