import { expect, test } from "../fixtures";
import { openLeg, openPreview, routeReady, seconds, settle } from "../helpers";

test("pace marks, label language, camera steps along a leg, parts without overviews", async ({ app: page }) => {
  await page.locator("text=Start from the demo").click();
  await routeReady(page);
  const leg0 = await openLeg(page, 0);
  await leg0.locator(".leg-duration .stepper-button").last().click();
  await expect(leg0.locator(".stepper-reset")).toHaveCount(1); // ↺ (back to automatic) shows right after changing a leg's seconds
  await page.click("#tab-video");
  const factor = page.locator('input[data-bind="timing.paceFactor"]');
  await factor.fill("2");
  await factor.blur();
  await settle(page);
  // The timeline marks legs that keep their seconds (edit icon).
  const hand = [0, 1].map((i) => page.locator("#timeline .segment-label").nth(i).locator("[data-kind=edit]"));
  await expect(hand[0]).toHaveCount(1);
  await expect(hand[1]).toHaveCount(0);
  await factor.fill("1");
  await factor.blur();

  // Map labels in another language.
  await page.click("#tab-route");
  await page.click("#tab-style");
  await page.selectOption('select[data-bind="theme.labels.lang"]', "de");
  await expect(page.locator('input[name="language"][value="english"] + span')).toHaveText("German");
  await page.click("#tab-route");

  // Camera steps: an area after arriving, and the zoom changing along a leg.
  await openLeg(page, 0);
  const more = page.locator(".leg").nth(0).locator(".leg-more");
  if (!(await more.evaluate((d: HTMLDetailsElement) => d.open))) await more.locator(":scope > summary").click();
  await page.locator('.leg.is-open select[aria-label="Camera after arriving"]').selectOption("area");
  await page.locator('.leg.is-open input[aria-label="Area to show"]').fill("mallorca");
  await page.locator(".leg.is-open .shot-field button", { hasText: "Set" }).click();
  await expect(page.locator('.leg [data-leg-flag="0"]')).toContainText("Mallorca");
  const pill = page.locator(".leg").nth(0).locator(".leg-pill-step");
  await expect(pill).toContainText("Mallorca");
  await expect(pill.locator("svg.icon")).toHaveCount(1);
  await expect(page.locator(".leg").nth(0).locator(".leg-flag")).not.toContainText("📷");
  expect(((await page.locator("#timeline .segment").first().getAttribute("title")) ?? "").replace(/\u00a0/g, " ")).toContain("pause 3 s");

  await openLeg(page, 1);
  const more1 = page.locator(".leg").nth(1).locator(".leg-more");
  if (!(await more1.evaluate((d: HTMLDetailsElement) => d.open))) await more1.locator(":scope > summary").click();
  await page.locator(".leg.is-open .zoom-change input[type=checkbox]").check();
  await expect(page.locator(".leg.is-open .zoom-end")).toBeVisible();

  // In the pause after leg 1 (Mallorca shot) the camera shows the area.
  await openPreview(page);
  const total = seconds((await page.innerText("#time")).split("/")[1].trim());
  await page.locator("#scrubber").fill(String(Math.floor((1000 * (2 + 8.5 + 1.5)) / total)));
  await settle(page);
  expect(await page.innerText("#camera-zoom")).toMatch(/Zoom [789]/);
  await page.click("#close-player");

  // Parts without their own opening and ending.
  await openPreview(page);
  await page.click("#parts-button");
  const length = page.locator("#parts-panel .stepper-input");
  await length.fill("15");
  await length.blur();
  await page.locator("#parts-panel button", { hasText: "Split automatically" }).click();
  const durations = async () => (await page.locator(".part-row").allInnerTexts()).map((r) => r.split("\n")[2]);
  const withOverview = await durations();
  await page.locator("#parts-panel .switch", { hasText: "End each part" }).locator("input").uncheck();
  await page.locator("#parts-panel .switch", { hasText: "Start each part" }).locator("input").uncheck();
  const without = await durations();
  expect(seconds(without[1])).toBe(seconds(withOverview[1]) - 5);
  await page.locator("#parts-panel button", { hasText: "One video again" }).click();
  await page.keyboard.press("Escape");
  await page.click("#close-player");
});
