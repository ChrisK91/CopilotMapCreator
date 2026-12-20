import { expect, test } from "../fixtures";
import { newProject, openLeg, openPreview, routeReady, setBound, settle, stageIdle, teamsOn } from "../helpers";

// One marker identity, team settings, timeline labels, folded video sections (a flow: each step builds on the last).
test("team chips, flag marker, leg badge, timeline labels, folded video sections", async ({ app: page }, info) => {
  await teamsOn(page);
  await newProject(page);
  await page.locator("text=Or start from the team race demo").click();
  await routeReady(page);

  // Teams: chips show each team's marker, the settings row names it, tapping the active team opens its settings.
  await expect(page.locator(".team-chip .marker-preview")).toHaveCount(2);
  const row = page.locator(".team-more summary");
  await expect(row).toContainText("Team Red");
  await expect(row).toContainText("each leg's emoji");
  await settle(page);
  await page.locator('.team-chip[aria-selected="true"]').click();
  await expect(page.locator("#team-settings")).toHaveJSProperty("open", true);
  await expect(page.locator('.team-chip[aria-expanded="true"]')).toHaveCount(1);

  // A flag marker is drawn from a picture (same on every device), and the row shows it.
  const mark = page.locator(".mark-input");
  await mark.fill("🇩🇪");
  await mark.blur();
  await expect(page.locator(".marker-field .hint")).toContainText("drawn as a picture");
  await settle(page);
  await expect(row).toContainText("🇩🇪");

  // The leg emoji explains what it does, and links to the marker.
  const leg = await openLeg(page, 0);
  if (!(await leg.locator(".leg-details").isVisible())) await leg.locator(".leg-more > summary").click();
  await expect(leg.locator("select:has(option[value=combine]) option[value=auto]")).toHaveText("Video setting (Side by side)");
  await expect(leg.locator(".emoji-field")).toContainText("badge");
  await row.click(); // close it
  await leg.locator(".emoji-field button", { hasText: "Marker settings" }).click();
  await expect(page.locator("#team-settings")).toHaveJSProperty("open", true);

  // Timeline: destinations and team markers.
  expect(await page.locator("#timeline .segment-name").allInnerTexts()).toContain("Salzburg Hbf");
  await expect(page.locator("#timeline .timeline-marker")).toHaveCount(2);

  // The legend in the video uses the team markers (a review picture, not a check).
  await openPreview(page);
  await stageIdle(page, () => page.locator("#scrubber").fill("450"));
  await page.screenshot({ path: info.outputPath("review-legend.png") }).catch(() => {});
  await page.click("#close-player");

  // Video tab: fine-tuning sections are closed and say their values, which follow the settings.
  await page.click("#tab-video");
  const open = await page.$$eval("#panel-video details.video-more", (els) => els.map((d) => (d as HTMLDetailsElement).open));
  const values = await page.locator("#panel-video .summary-value").allInnerTexts();
  expect(open).toEqual([false, false, false, false, false]);
  expect(values[0]).toMatch(/^Follow/);
  expect(values[1]).toMatch(/^Opening/);
  expect(["Seconds per leg", "Trip clock"]).toContain(values[3]);
  await page.locator("#route-section summary").click();
  await page.locator('input[name="ahead"][value="faint"] + span').click();
  await expect(page.locator('[data-summary="route"]')).toContainText("faint");

  // A nested fold's value that doesn't fit beside its title moves whole to its own line.
  await setBound(page, "video.endHold", 2);
  if (!(await page.evaluate("document.getElementById('ending-section').open"))) await page.locator("#ending-section > summary").click();
  const timing = await page.evaluate(() => {
    const v = document.querySelector("#ending-timing .more-value") as HTMLElement, s = v.parentElement as HTMLElement;
    return [v.getClientRects().length, Math.round(v.getBoundingClientRect().top - s.getClientRects()[0].top)];
  });
  expect(timing[0]).toBe(1);
  expect(timing[1]).toBeGreaterThan(8);
});
