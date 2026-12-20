import { expect, test } from "../fixtures";
import { loadProject, openLeg, routeReady, saveProject, settle } from "../helpers";

// Camera motion: the video's curve chip, a leg's own camera motion, the marker motion chip, and undo.
test("curve chips: video camera motion, a leg's own, marker motion, undo", async ({ app: page }) => {
  await page.locator("text=Start from the demo").click();
  await routeReady(page);
  await page.click("#tab-video");
  const section = page.locator("#camera-section");
  if (!(await section.evaluate((d: HTMLDetailsElement) => d.open))) await section.locator("summary").click();
  const chip = page.locator("#camera-motion .curve-chip");
  await expect(chip).toContainText("Smooth");

  // The menu lists the six curves, the current one checked, with a shape each.
  await chip.click();
  const menu = page.locator(".popover.curve-menu");
  await expect(menu.getByRole("menuitemradio")).toHaveCount(6);
  await expect(menu.getByRole("menuitemradio", { name: /Smooth/ })).toHaveAttribute("aria-checked", "true");
  expect(await menu.locator(".curve-thumb path").count()).toBe(6);
  await menu.getByRole("menuitemradio", { name: /Gentle/ }).click();
  await expect(chip).toContainText("Gentle");
  let saved = await saveProject(page);
  expect(saved.video.camera).toMatchObject({ curve: "gentle", blendCurve: "gentle" });

  // A leg's own camera motion: first item is the video's, pick another, then give it back.
  await page.click("#tab-route");
  const leg = await openLeg(page, 0);
  const fold = leg.locator("details.leg-more");
  if (!(await fold.evaluate((d: HTMLDetailsElement) => d.open))) await fold.locator(":scope > summary").click();
  const legChip = leg.locator('.curve-chip[aria-label^="Camera motion for this leg"]');
  await expect(legChip).toContainText("Video setting");
  await legChip.click();
  await expect(page.getByRole("menuitemradio", { name: /Video setting \(Gentle\)/ })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("menuitemradio", { name: /Snappy/ }).click();
  await expect(legChip).toContainText("Snappy");
  await expect(leg.locator(".leg-more-value")).toContainText("snappy camera");
  saved = await saveProject(page);
  expect(saved.teams[0].legs[0].curve).toBe("snappy");
  expect(saved.teams[0].legs[1].curve ?? null).toBeNull();

  // Flowing moves: a video switch, and a leg can override it.
  await page.click("#tab-video");
  await page.locator('input[data-bind="video.camera.flowing"]').check({ force: true });
  await page.click("#tab-route");
  await leg.locator('select[aria-label="Flowing camera moves in this leg"]').selectOption("off");
  saved = await saveProject(page);
  expect(saved.video.camera.flowing).toBe(true);
  expect(saved.teams[0].legs[0].flowing).toBe(false);
  await leg.locator('select[aria-label="Flowing camera moves in this leg"]').selectOption("auto");

  // A camera move with its own length and anchor (the leg's list; the Moment bar has the same controls).
  const movesSummary = leg.locator("details > summary", { hasText: /^Camera moves/ });
  if (await movesSummary.evaluate((el) => !(el.parentElement as HTMLDetailsElement).open)) await movesSummary.click();
  await leg.getByRole("button", { name: /Add a camera move/ }).click();
  const takes = leg.locator('input[aria-label="How long move 1 takes"]');
  await expect(takes).toHaveValue("0");
  await takes.fill("2"); await takes.press("Tab");
  await leg.getByText("Centred", { exact: true }).click();
  saved = await saveProject(page);
  expect(saved.teams[0].legs[0].keys[0]).toMatchObject({ seconds: 2, anchor: "centre" });
  expect(saved.teams[0].legs[0].flowing ?? null).toBeNull();
  await takes.fill("0"); await takes.press("Tab");
  saved = await saveProject(page);
  expect(saved.teams[0].legs[0].keys[0].seconds).toBeUndefined();

  // The marker's own motion is the same chip.
  await leg.locator('.curve-chip[aria-label^="Marker motion"]').click();
  await page.getByRole("menuitemradio", { name: /Steady/ }).click();
  await settle(page);
  saved = await saveProject(page);
  expect(saved.teams[0].legs[0].easing).toBe("linear");

  // Back to the video setting; undo restores the leg's own curve and the chip follows.
  await legChip.click();
  await page.getByRole("menuitemradio", { name: /Video setting/ }).click();
  await expect(legChip).toContainText("Video setting");
  await page.click("#undo-button");
  await expect(legChip).toContainText("Snappy");

  // Old files (no curve fields) load as Smooth with no own curve.
  const old = await saveProject(page);
  delete old.video.camera.curve;
  for (const l of old.teams[0].legs) delete l.curve;
  await loadProject(page, old, 15000);
  await page.click("#tab-video");
  await expect(page.locator("#camera-motion .curve-chip")).toContainText("Smooth");
});
