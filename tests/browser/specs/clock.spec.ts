import { expect, test } from "../fixtures";
import { addHere, closePreview, exportTimeout, exportTo, ffprobe, loadProject, openLeg, openPreview, routeReady, saveProject, scrubTo, setBound, settle, stageIdle, teamsOn } from "../helpers";

// Trip clock: estimates, waits, conflicts, leaving together, clock video export.
test("estimates, leaving before arriving, waits, leaving together, one clock axis, a 2 s export", async ({ app: page }, info) => {
  await teamsOn(page);
  await page.click("text=Or start from the team race demo");
  await routeReady(page);
  await page.click("#tab-video");
  await page.locator("#timing-section > summary").click();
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
  // A camera switch has the time of day beside its seconds, as the button that adds it.
  const now = /\d\d:\d\d/.exec(await page.locator("#add-button").innerText())![0];
  await addHere(page, /^Camera follows …/);
  await page.locator(".popover").getByRole("menuitemradio", { name: "Team Blue" }).click();
  await expect(page.locator("#switch-list .clock-at")).toHaveText(now);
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

// Finding 7 of the timeline plan: the fields used to know only hours and minutes, so a leg of day 3 went to day 2 and took the later ones along.
test("a trip of several days: a time typed on day 3 stays on day 3, and so do the legs after it", async ({ app: page }) => {
  await page.locator("text=Start from the demo").click();
  await routeReady(page);
  const data = await saveProject(page);
  Object.assign(data.timing, { mode: "clock", scale: 1 });
  const day = 1440;
  // Day 1, day 3 (after two nights), day 3 estimated, day 4.
  [[540, 900], [2 * day + 480, 2 * day + 780], [null, null], [3 * day + 540, null]].forEach(([depart, arrive], i) => Object.assign(data.teams[0].legs[i], { depart, arrive }));
  await loadProject(page, data);
  await openLeg(page, 1);
  const leaves = page.locator(".leg").nth(1).locator(".clock-fields input[type=time]").first();
  await leaves.fill("10:15");
  await leaves.blur();
  await settle(page);
  const legs = (await saveProject(page)).teams[0].legs;
  expect(legs[1].depart).toBe(2 * day + 615);
  expect(legs[3].depart).toBe(3 * day + 540);
  await expect(page.locator(".leg-time").nth(1)).toHaveText(/^10:15 \(\+2d\) → 13:00 \(\+2d\)/);
  await expect(page.locator(".leg-time").nth(3)).toHaveText(/^09:00 \(\+3d\)/);
});

test("times from the timeline and the phone's card: one undo step, what it did, later legs along, the next day", async ({ app: page }) => {
  await teamsOn(page);
  await page.click("text=Or start from the team race demo");
  await routeReady(page);
  const data = await saveProject(page);
  Object.assign(data.timing, { mode: "clock", scale: 6 });
  [[540, 636], [null, 686], [900, null]].forEach(([depart, arrive], i) => Object.assign(data.teams[0].legs[i], { depart, arrive }));
  await loadProject(page, data);
  await settle(page);
  const legs = async () => (await saveProject(page)).teams[0].legs.map((leg: any) => [leg.depart, leg.arrive]);
  const start = await legs(), panel = page.locator(".popover-panel .clock-fields");

  // The bar: an attempt to drag the leg's end opens its times. Typed digit by digit it is one undo step.
  const end = (await page.locator('#timeline [data-key="time:0:1:arrive"]').boundingBox())!;
  await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2);
  await page.mouse.down();
  await page.mouse.move(end.x + 60, end.y + end.height / 2, { steps: 4 });
  await page.mouse.up();
  const arrives = panel.getByLabel(/^Arrives, /);
  await expect(arrives).toBeFocused();
  await expect(panel.locator("[data-end=depart] .time-box")).toHaveClass(/is-estimated/);
  await expect(panel.locator("[data-end=arrive] .time-box")).not.toHaveClass(/is-estimated/);
  await page.keyboard.type("1210p", { delay: 40 });
  await expect(arrives).toHaveValue("12:10");
  await expect(panel.locator(".time-line").first()).toHaveText(/^Waits in Linz Hbf 2 h 50 \(was 3 h 34\)/);
  // Grown by what it did, it covers nothing of the dock and stays in the window; its tip and the frame are at the leg's end.
  const placed = () => page.evaluate(() => {
    const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    const [own, tip, frame, end] = [".popover-panel", ".popover-tip", ".popover-frame", '#timeline [data-key="time:0:1:arrive"]'].map(box);
    const middle = end.left + end.width / 2;
    return { free: own.bottom <= box("#dock").top, inside: own.top >= 0 && own.left >= 0 && own.right <= innerWidth, tip: Math.abs(tip.left + tip.width / 2 - middle) <= 2, frame: Math.abs(frame.left - end.left) + Math.abs(frame.top - end.top) <= 2 };
  });
  if (await page.locator("#leg-closeup").isHidden()) await page.locator("#closeup-button").evaluate((button: HTMLElement) => button.click());
  for (const [width, height] of [[1024, 700], [1366, 768], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(placed, { message: `${width}×${height}` }).toEqual({ free: true, inside: true, tip: true, frame: true });
  }
  expect(await panel.locator(".time-line").count()).toBeLessThanOrEqual(3);
  await panel.getByRole("button", { name: "Move later legs too (+44 min)" }).click();
  expect(await legs()).toEqual([[540, 636], [null, 730], [944, null]]);
  await expect(panel.locator(".time-later")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await page.click("#undo-button");
  expect(await legs()).toEqual([[540, 636], [null, 730], [900, null]]);
  await page.click("#undo-button");
  expect(await legs()).toEqual(start);

  // The close-up: its header has the same times, by keyboard too. Back to the estimate.
  if (await page.locator("#leg-closeup").isHidden()) await page.click("#closeup-button");
  await page.locator("#timeline .segment").nth(1).click();
  const times = page.locator("#leg-closeup .closeup-times");
  await expect(times).toHaveText("~10:36 → 11:26");
  await times.press("Enter");
  await panel.getByRole("button", { name: /^Arrives: back to the estimate/ }).click();
  await expect(times).toHaveText(/^~10:36 → ~/);
  await page.keyboard.press("Escape");
  await expect(times).toBeFocused();
  expect((await legs())[1]).toEqual([null, null]);
  await page.click("#undo-button");

  // A phone: the leg's card has them, thumb-sized on one line each, and warns when the next leg goes to the next day.
  await page.setViewportSize({ width: 360, height: 780 });
  await openPreview(page);
  await expect(page.locator(".time-edge:visible")).toHaveCount(0);
  await page.locator("#timeline .segment").nth(1).click({ position: { x: 10, y: 15 } });
  const card = page.locator("#phone-card");
  await card.getByLabel(/^Arrives, /).fill("22:30");
  await expect(card.locator(".time-warn")).toHaveText(/^Linz Hbf → Wien Hbf now leaves 15:00 the next day, 16 h 30 later\. Leave at 22:30$/);
  await expect(card.locator(".time-day")).toHaveCount(2);
  expect(await card.locator(".clock-fields").evaluate((fields) => {
    const boxes = Array.from(fields.querySelectorAll<HTMLElement>(".time-row")).map((row) => Array.from(row.children).filter((e) => (e as HTMLElement).offsetParent && !e.matches(".time-label")).map((e) => e.getBoundingClientRect()));
    return {
      small: boxes.flat().filter((box) => box.height < 43.5 || box.width < 43.5).length,
      wide: boxes.flat().some((box) => box.right > fields.getBoundingClientRect().right + 1),
      lines: boxes.map((row) => new Set(row.map((box) => Math.round(box.top + box.height / 2))).size),
      left: new Set(boxes.map((row) => Math.round(row[0].left))).size,
      days: Math.min(...Array.from(fields.querySelectorAll("select"), (e) => e.clientWidth)) >= 70,
    };
  })).toEqual({ small: 0, wide: false, lines: [1, 1], left: 1, days: true });
  await card.getByRole("button", { name: "Leave at 22:30" }).click();
  await expect(card.locator(".time-warn")).toHaveCount(0);
  await closePreview(page);
  expect(await legs()).toEqual([[540, 636], [null, 1350], [1350, null]]);
});
