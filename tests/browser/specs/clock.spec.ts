import { expect, test } from "../fixtures";
import { closePreview, exportTimeout, exportTo, ffprobe, openLeg, openPreview, routeReady, scrubTo, setBound, settle, stageIdle, teamsOn } from "../helpers";

// Trip clock: estimates, waits, conflicts, leaving together, clock video export.
test("estimates, leaving before arriving, waits, leaving together, one clock axis, a 2 s export", async ({ app: page }, info) => {
  await teamsOn(page);
  await page.click("text=Or start from the team race demo");
  await routeReady(page);
  await page.click("#tab-video");
  await page.locator("#timing-section summary").click();
  await page.locator('input[name="timing"][value="clock"]').check({ force: true });
  await expect(page.locator("#clock-settings")).toBeVisible();
  await page.click("#tab-route");
  const chips = page.locator(".leg-time");
  await expect(chips).toHaveCount(3);
  expect(await chips.first().innerText()).toMatch(/^~09:00 → ~/);

  // Team Blue starts 45 min later, then leaves Prague together with nobody; Team Red waits 30 min in Salzburg.
  await openLeg(page, 1);
  const time = page.locator(".clock-fields input[type=time]").first();
  await time.fill("10:00");
  await time.blur();
  await settle(page);
  expect(await page.locator(".leg-time").nth(1).innerText()).toMatch(/^⚠/); // leaving before arriving is flagged
  await expect(page.locator("#trip-check.is-warn")).toBeVisible();
  await time.fill("14:00");
  await time.blur();
  await settle(page);
  expect(await page.locator(".leg-time").nth(1).innerText()).toMatch(/^14:00/); // a later departure means waiting
  await expect(page.locator(".timeline-row.is-active .segment-wait")).toHaveCount(1);
  await page.locator(".team-chip", { hasText: "Team Blue" }).click();
  await openLeg(page, 0);
  await page.locator(".clock-fields button", { hasText: "Leave with Team Red" }).click();
  expect(await page.locator(".leg-time").first().innerText()).toMatch(/^09:00/);
  await time.fill("09:45");
  await time.blur();
  await expect(page.locator(".timeline-clock")).toHaveCount(2); // one clock axis
  await expect(page.locator(".timeline-row.is-active .timeline-team")).toHaveAttribute("title", /09:45/);

  await openPreview(page);
  await stageIdle(page, () => page.locator("#scrubber").fill("450"));
  const length = (await page.innerText("#time")).split("/")[1].trim();
  await closePreview(page);
  expect(["0:15", "0:00"], `clock-mode video length follows the scale (${length})`).not.toContain(length);

  // A short export to check the whole clock pipeline.
  await page.click("#tab-video");
  const scale = page.locator('input[data-bind="timing.scale"]');
  await scale.fill("1");
  await scale.blur();
  await setBound(page, "video.intro", 0);
  await setBound(page, "video.outro", 0);
  await page.locator('input[data-bind="timing.skipQuiet"]').check({ force: true });
  await page.selectOption('select[data-bind="video.quality"]', "720");
  await openPreview(page);
  const total = await page.evaluate(() => { const [a, b] = document.querySelector("#time")!.textContent!.split(" / ")[1].split(":"); return Number(a) * 60 + Number(b); });
  await scrubTo(page, Math.round((1000 * 2) / total));
  await page.locator("#player").press("i");
  await scrubTo(page, Math.round((1000 * 4) / total));
  await page.locator("#player").press("o");
  const file = await exportTo(page, info.outputPath("clock.mp4"), exportTimeout(2));
  const video = ffprobe(file);
  expect(video.codec).toBe("h264");
  expect(total, "length of the clock video (s)").toBeGreaterThan(6);
  expect(Math.abs(video.duration - 2)).toBeLessThan(0.2);
  await page.click("#clear-range");
  await closePreview(page);
  await page.locator('input[name="timing"][value="seconds"]').check({ force: true });
});
