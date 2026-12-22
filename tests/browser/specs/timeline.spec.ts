import { expect, test } from "../fixtures";
import { loadProject, routeReady, saveProject, settle } from "../helpers";

// The timeline's marks: camera lane, strip, key, detail with Edit and Watch, keyboard, phone layout and clusters.
async function trip(page: import("@playwright/test").Page) {
  await page.locator("text=Start from the demo").click();
  await routeReady(page);
  const data = await saveProject(page);
  const legs = data.teams[0].legs;
  for (const l of legs) Object.assign(l, { duration: 8, hold: 0, autoDuration: true, keys: [], cameraStops: [], waits: [], points: [], event: "", camera: "auto" });
  Object.assign(data.video, { switches: [], points: false });
  data.video.camera.mode = "follow";
  return data;
}
const withMarks = (data: any) => {
  const legs = data.teams[0].legs;
  Object.assign(legs[1], { hold: 3, event: "Missed the train", keys: [{ at: 0.3, zoom: 11, angle: null, look: null }, { at: 0.36, zoom: 12, angle: null, look: null }] });
  Object.assign(legs[2], { waits: [{ at: 0.5, seconds: 2, note: "" }], points: [{ at: 1, value: 1, note: "Found the flag" }] });
  legs[legs.length - 1].cameraStops = [{ at: 0.4, hold: 3, flyIn: 1.5, flyOut: 2, view: { look: "place", center: [50.09, 14.4], zoom: 12, pitch: 0, bearing: 0, name: "Prague Castle" } }];
  Object.assign(data.video, { points: true, follow: "all", switches: [{ at: data.video.intro + 22, follow: data.teams[0].id }] });
  return data;
};

test("marks, key, hover, popover with Edit and Watch, keyboard", async ({ app: page }) => {
  const data = await trip(page);
  await loadProject(page, data);
  await settle(page);
  await expect(page.locator("#timeline .timeline-lane:visible")).toHaveCount(0);
  await expect(page.locator("#timeline .timeline-strip:visible")).toHaveCount(0);
  await expect(page.locator("#timeline .timeline-key")).toHaveCount(0);
  const name = (await page.getAttribute("#timeline", "aria-label")) ?? "";
  expect(name).not.toContain("segment");
  expect(name).toContain("drag the end of a leg");

  withMarks(data);
  await loadProject(page, data);
  await settle(page);
  const kinds = (band: string) => page.$$eval(`#timeline .timeline-row.is-active .timeline-${band} .tl-mark`, (els) => els.map((e) => (e as HTMLElement).dataset.kind));
  expect((await kinds("lane")).sort()).toEqual(["follow", "hold", "move", "move"]);
  expect((await kinds("strip")).sort()).toEqual(["event", "points", "wait"]);
  await expect(page.locator("#timeline .segment-hold[data-kind=pause]")).toHaveCount(1);
  await expect(page.locator("#timeline .wait-mark")).toHaveCount(1);
  const labels = await page.$$eval("#timeline .tl-mark", (els) => Object.fromEntries(els.map((e) => [(e as HTMLElement).dataset.kind, e.getAttribute("aria-label")])));
  expect(labels.hold).toMatch(/^Camera detour · shows Prague Castle/);
  expect(labels.hold).toContain("back in 2\u00a0s");
  expect(labels.follow).toMatch(/^From 0:/);
  expect(labels.follow).toContain(`follows ${data.teams[0].name}`);
  expect(labels.move).toMatch(/^Camera move 2 · at 0:/);
  expect(labels.points).toContain("Found the flag");
  expect(await page.$$eval("#timeline .tl-mark", (els) => els.every((e) => (e as HTMLElement).dataset.time !== undefined))).toBe(true);

  // The key lists only the marks this trip has.
  await page.locator("#timeline .timeline-key").click();
  const key = await page.locator(".popover-key").innerText();
  for (const w of ["Stripes: the marker stands still", "Wait on the way", "Pause at the stop", "Camera move", "Camera detour", "Camera follows another team", "Points given here", "Event shown here"]) expect(key).toContain(w);
  for (const w of ["zoom in for a moment", "circle the stop", "Travelling together", "Waiting at the stop", "Seconds set by you"]) expect(key).not.toContain(w);
  await page.keyboard.press("Escape");

  // Hover names a mark at once; a click shows it with Edit and Watch.
  const hold = page.locator("#timeline .tl-mark[data-kind=hold]");
  await hold.locator(".tl-chip").hover();
  await expect(page.locator("#timeline .timeline-hover")).toContainText("Camera detour");
  await hold.locator(".tl-chip").click();
  const pop = page.locator(".popover-mark");
  await expect(pop).toHaveCount(1);
  await expect(pop).toContainText("Camera detour · Prague Castle");
  await expect(pop.locator("button", { hasText: "Edit" })).toHaveCount(1);
  await expect(pop.locator("button", { hasText: "Watch" })).toHaveCount(1);
  await pop.locator("button", { hasText: "Edit" }).click();
  await settle(page);
  expect(await page.$$eval(".leg", (els) => els.findIndex((e) => e.classList.contains("is-open")))).toBe(data.teams[0].legs.length - 1);
  await expect(page.locator(".leg.is-open .camera-stops details[open]")).toHaveCount(1);

  // Watch opens the preview at that moment.
  const when = Number(await hold.getAttribute("data-time"));
  await hold.locator(".tl-chip").click();
  await page.locator(".popover-mark button", { hasText: "Watch" }).click();
  await expect(page.locator("#player")).toBeVisible();
  const shown = Number((await page.getAttribute("#scrubber", "data-time")) ?? -1);
  expect(shown).toBeGreaterThanOrEqual(when - 0.1);
  expect(shown).toBeLessThanOrEqual(when + 2.5);
  await page.locator("#close-player").click();

  // Keyboard: the lane is one tab stop, arrows move between marks, Enter opens.
  const first = page.locator("#timeline .timeline-lane .tl-mark[tabindex='0']");
  await expect(first).toHaveCount(1);
  await first.focus();
  await page.keyboard.press("ArrowRight");
  const moved = await page.evaluate(() => !!document.activeElement!.closest(".timeline-lane") && document.activeElement!.getAttribute("tabindex") === "0" && document.activeElement !== document.querySelector("#timeline .timeline-lane .tl-mark"));
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  expect(moved).toBe(true);
  await expect(page.locator(".popover-mark")).toHaveCount(1);
  await page.keyboard.press("Escape");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  test("header, no sideways scrolling, pill, detail line with 44 px buttons, step, Edit", async ({ app: page }) => {
    // The trip needs a saved project: build it on a desktop-sized page first is not possible here, so save from this one.
    const data = withMarks(await trip(page));
    await loadProject(page, data);
    await settle(page);
    await expect(page.locator("#timeline .timeline-head-total")).toBeVisible();
    await expect(page.locator("#timeline .timeline-key")).toBeVisible();
    const over = await page.evaluate(() => [document.documentElement.scrollWidth, document.querySelector("#timeline")!.scrollWidth, document.querySelector("#timeline")!.clientWidth]);
    expect(over[0]).toBeLessThanOrEqual(390);
    expect(over[1]).toBeLessThanOrEqual(over[2]);
    const pill = page.locator("#timeline .timeline-lane .tl-cluster");
    await expect(pill).toHaveCount(1);
    await expect(pill).toHaveText("2");
    // The line makes the timeline taller; that must not draw it again (it would replace the buttons under a finger).
    const kept = await page.evaluate(async () => {
      (document.querySelector("#timeline .tl-mark[data-kind=hold]") as HTMLElement).click();
      const button = document.querySelector("#timeline .timeline-edit");
      for (let i = 0; i < 3; i++) await new Promise((done) => requestAnimationFrame(done));
      return !!button?.isConnected;
    });
    expect(kept, "the buttons stay when the line opens").toBe(true);
    await page.locator("#timeline .timeline-detail-close").tap();
    await page.locator("#timeline .tl-mark[data-kind=hold] .tl-chip").tap();
    const detail = page.locator("#timeline .timeline-detail");
    await detail.waitFor();
    for (const w of ["Camera detour", "Edit", "Watch"]) await expect(detail).toContainText(w);
    // Found and measured in one step ($$eval takes two, and a redraw in between leaves detached buttons of size 0).
    const sizes = await page.evaluate(() => Array.from(document.querySelectorAll("#timeline .timeline-detail button")).map((e) => Math.round(Math.min(e.getBoundingClientRect().height, e.getBoundingClientRect().width))));
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(44);
    const title = await page.innerText("#timeline .timeline-detail-head strong");
    await page.locator("#timeline .timeline-step[data-step='-1']").tap();
    await expect(page.locator("#timeline .timeline-detail-head strong")).not.toHaveText(title);
    await pill.tap();
    await expect(page.locator("#timeline .timeline-detail-head strong")).toContainText("1 of 2");
    await page.locator("#timeline .timeline-edit").tap();
    await settle(page);
    await expect(page.locator(".leg.is-open .camera-moves details[open]"), "the mark's own card").toHaveCount(1);
    expect(await page.$$eval(".leg", (els) => els.findIndex((e) => e.classList.contains("is-open")))).toBe(1);
  });
});

test.describe("on a narrow phone", () => {
  test.use({ viewport: { width: 362, height: 780 }, isMobile: true, hasTouch: true });
  test("nothing scrolls sideways (362 px)", async ({ app: page }) => {
    await loadProject(page, withMarks(await trip(page)));
    await settle(page);
    const over = await page.evaluate(() => [document.documentElement.scrollWidth, document.querySelector("#timeline")!.scrollWidth, document.querySelector("#timeline")!.clientWidth]);
    expect(over[0]).toBeLessThanOrEqual(362);
    expect(over[1]).toBeLessThanOrEqual(over[2]);
  });
});
