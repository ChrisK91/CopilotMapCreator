import { expect, test } from "../fixtures";
import { loadProject, saveProject, settle } from "../helpers";

// Trip as text (desktop): add stops from lines, edit the whole trip as text keeping what stays.
const PLACES: [string, number, number][] = [["Berlin", 52.52, 13.4], ["Dresden", 51.05, 13.74], ["Prague", 50.08, 14.43], ["Vienna", 48.21, 16.37]];
const trip = () => ({
  format: "waypoint-slop-project", version: 3,
  stops: PLACES.map(([name, lat, lng], i) => ({ id: `s${i}`, name, lat, lng })),
  teams: [{ id: "t1", name: "Me", stopIds: PLACES.map((_, i) => `s${i}`), legs: PLACES.slice(1).map(() => ({ mode: "road", duration: 6, easing: "linear" })) }],
});
const openPlan = async (page: any) => {
  await page.click("#menu summary");
  await page.click("#plan-item");
  await expect(page.locator("#plan-dialog")).toBeVisible();
};

test("trip as text: add lines after the trip; edit it as text, keeping the settings of what stays", async ({ app: page }) => {
  test.setTimeout(120_000);
  await loadProject(page, trip());
  await openPlan(page);

  // Add: nothing is applied before the places are checked; the lines go in as one undo step.
  await page.locator(".plan-text").fill("salzburg · rail 8s pause 2s\nmunich");
  await expect(page.locator("#plan-dialog .plan-buttons")).toBeVisible();
  await expect(page.locator("#plan-dialog button", { hasText: "Apply" })).toBeDisabled();
  await page.locator("#plan-dialog button", { hasText: "Check places" }).click();
  // What changes comes first, with its number in the trip; the stops that stay are folded away, but can be seen.
  const rows = page.locator(".plan-table tbody tr");
  await expect(rows.filter({ visible: true })).toHaveCount(2, { timeout: 20000 });
  await expect(rows.first()).toContainText(/^5salzburg/);
  await page.locator(".plan-same summary", { hasText: "4 kept as they are" }).click();
  await expect(rows.filter({ visible: true })).toHaveCount(6);
  await expect(page.locator(".plan-summary")).toContainText("Keeps 4 stops, adds 2");
  await page.locator("#plan-dialog button", { hasText: "Apply" }).click();
  await expect(page.locator(".stop")).toHaveCount(6);
  let saved = await saveProject(page);
  expect(saved.teams[0].legs[3]).toMatchObject({ mode: "rail", duration: 8, hold: 2 });
  await settle(page);
  await page.click("#undo-button");
  await expect(page.locator(".stop")).toHaveCount(4);
  await page.click("#redo-button");
  await expect(page.locator(".stop")).toHaveCount(6);
  await settle(page);

  // Text selected past the dialog's edge, and Escape, lose nothing: the lines are still there when it opens again.
  await openPlan(page);
  await page.locator(".plan-text").fill("rome\nparis\nlondon");
  const box = (await page.locator(".plan-text").boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(4, 4, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator("#plan-dialog")).toBeVisible();
  // The lookups can be stopped from inside the dialog (the map's chip is behind it).
  await page.locator("#plan-dialog button", { hasText: "Check places" }).click();
  await page.locator(".plan-progress button", { hasText: "Cancel" }).click();
  await expect(page.locator("#plan-dialog button", { hasText: "Apply" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(page.locator("#plan-dialog")).toBeHidden();
  await openPlan(page);
  await expect(page.locator(".plan-text")).toHaveValue("rome\nparis\nlondon");
  await page.keyboard.press("Escape");
  await expect(page.locator("#menu summary")).toBeFocused();

  // Edit: the trip comes as text; a renamed line moves the same stop, a deleted line removes one, and the
  // legs between stops that stayed neighbours keep every setting.
  await openPlan(page);
  await page.locator(".plan-text").fill("oslo");
  await page.locator("#plan-dialog button", { hasText: "Edit the current trip as text" }).click();
  // Going back and forth between adding and editing keeps both texts.
  await page.locator(".plan-text").fill("Berlin");
  await page.locator("#plan-dialog button", { hasText: "Add new stops instead" }).click();
  await expect(page.locator(".plan-text")).toHaveValue("oslo");
  await expect(page.locator(".plan-mode")).toContainText("Adds these stops");
  await page.locator("#plan-dialog button", { hasText: "Edit the current trip as text" }).click();
  await expect(page.locator(".plan-text")).toHaveValue("Berlin");
  await page.locator("#plan-dialog button", { hasText: "Start over from the trip" }).click();
  const text = await page.locator(".plan-text").inputValue();
  expect(text.split("\n")).toEqual(["Berlin", "Dresden · road 6s", "Prague · road 6s", "Vienna · road 6s", "Salzburg · rail 8s pause 2s", "Munich · rail"]);
  await page.locator(".plan-text").fill(text.replace("Dresden · road 6s", "Leipzig · road 6s").replace("\nMunich · rail", ""));
  await page.locator("#plan-dialog button", { hasText: "Check places" }).click();
  await expect(page.locator(".plan-summary")).toContainText("moves 1 to a new place, removes 1: Munich.", { timeout: 20000 });
  await expect(rows.first()).toContainText("MunichRemoved (was stop 6)");
  await expect(rows.nth(1)).toContainText(/^2LeipzigMoves to Leipzig/);
  await expect(rows.filter({ visible: true })).toHaveCount(2);
  // Undo doesn't reach the trip behind the dialog (the check holds its stops).
  await page.locator("#plan-dialog button", { hasText: "Check places" }).focus();
  const edited = await page.locator(".plan-text").inputValue();
  await page.keyboard.press("Control+z");
  await expect(page.locator(".stop")).toHaveCount(6);
  await expect(page.locator("#status")).not.toContainText("Undone");
  await page.locator(".plan-text").fill(edited);
  await page.locator("#plan-dialog button", { hasText: "Check places" }).click();
  await page.locator("#plan-dialog button", { hasText: "Apply" }).click();
  await expect(page.locator(".stop")).toHaveCount(5);
  saved = await saveProject(page);
  expect(saved.stops.map((s: any) => s.name)).toEqual(["Berlin", "Leipzig", "Prague", "Vienna", "Salzburg"]);
  expect(saved.teams[0].stopIds).toEqual(saved.stops.map((s: any) => s.id));
  // Leg 3 (Prague → Vienna) was untouched: its own setting is still there.
  expect(saved.teams[0].legs[2].easing).toBe("linear");
});

test("trip as text: a search that didn't answer is asked again; a renamed line without a place stays", async ({ app: page }) => {
  await loadProject(page, trip());
  await openPlan(page);
  await page.locator("#plan-dialog button", { hasText: "Edit the current trip as text" }).click();
  // Without seconds the leg gets its automatic ones.
  await page.locator(".plan-text").fill("Berlin\nNowhereville · road 6s\nPrague · road\nVienna · road 6s\nRome");
  const check = page.locator("#plan-dialog button", { hasText: "Check places" });
  /** The row of line `i` (0 = the first), by the number it shows. */
  const row = (i: number) => page.locator(".plan-table tbody tr").filter({ has: page.locator("td:first-child", { hasText: new RegExp(`^${i + 1}$`) }) });
  await page.route(/nominatim.*q=Rome/, (route) => route.fulfill({ status: 503, body: "" }));
  await check.click();
  await expect(row(4)).toContainText("The search didn't answer", { timeout: 20000 });
  await expect(row(1)).toContainText("Not found: “Dresden” stays as it is");
  await page.unroute(/nominatim.*q=Rome/);
  await check.click();
  await expect(row(4)).toContainText("New: Rome", { timeout: 20000 });
  await page.locator("#plan-dialog button", { hasText: "Apply" }).click();
  await expect(page.locator(".stop")).toHaveCount(5);
  await expect.poll(async () => (await saveProject(page)).teams[0].legs[1].duration).not.toBe(6);
});

test("trip as text is not offered on a phone", async ({ app: page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click("#menu summary");
  await expect(page.locator("#plan-item")).toBeHidden();
});
