import { expect, test } from "../fixtures";
import { closePreview, loadProject, openLeg, routeReady, saveProject, seconds, settle } from "../helpers";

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
  await closePreview(page);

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

// The play head: one scale for legs, marks and time; seeking on the map and in the video; Map | Video.
test("play head: seek on the bar, ring on the map, Map | Video, keys, editing while the video plays", async ({ app: page }) => {
  const data = withMarks(await trip(page));
  Object.assign(data.video, { intro: 3, outro: 2 });
  for (const leg of data.teams[0].legs) leg.autoDuration = false;
  await loadProject(page, data);
  await settle(page);
  const at = async () => Number(await page.getAttribute("#scrubber", "data-time"));
  const view = () => page.getAttribute(".map-area", "data-view");
  const total = 3 + 2 + data.teams[0].legs.reduce((sum: number, leg: any) => sum + leg.duration + leg.hold, 0);
  const plane = (await page.locator("#timeline-plane").boundingBox())!;
  const x = (time: number) => plane.x + (time / total) * plane.width;
  const bar = (await page.locator("#timeline .timeline-row.is-active .timeline-track").boundingBox())!;
  const ring = async () => { const box = (await page.locator(".playhead-ring").boundingBox())!; return [box.x + box.width / 2, box.y + box.height / 2]; };

  // Legs, opening, ending and every mark sit at their second over the video's length.
  const lefts = await page.$$eval("#timeline .timeline-row.is-active .timeline-track > :is(.segment, .segment-end)", (els) => els.map((e) => e.getBoundingClientRect().left));
  const starts = [0, 3, 11, 22, 30, 38];
  expect(lefts).toHaveLength(starts.length);
  lefts.forEach((left, i) => expect(Math.abs(left - x(starts[i])), `block ${i}`).toBeLessThan(1.5));
  const marks = await page.$$eval("#timeline .tl-mark", (els) => els.map((e) => [Number((e as HTMLElement).dataset.time), parseFloat((e as HTMLElement).style.left)]));
  for (const [time, left] of marks) expect(Math.abs(left - (time / total) * 100)).toBeLessThan(0.05);

  // On the map: a click on a leg opens it and moves the play head there; a drag moves it on. The ring shows the place.
  await expect(page.locator(".playhead-ring")).toHaveCount(0);
  const y = bar.y + bar.height / 2;
  await page.mouse.click(x(13), y);
  expect(Math.abs((await at()) - 13)).toBeLessThan(0.1);
  await expect(page.locator(".leg").nth(1)).toHaveClass(/is-open/);
  expect(await view()).toBe("map");
  await page.evaluate("document.querySelector('.leg.is-open .leg-summary').click()");
  await settle(page);
  // At the end of the first leg it is around the second stop's pin.
  await page.mouse.move(x(13), y);
  await page.mouse.down();
  await page.mouse.move(x(16), y, { steps: 4 });
  await page.mouse.move(x(11), y, { steps: 4 });
  await page.mouse.up();
  expect(Math.abs((await at()) - 11)).toBeLessThan(0.1);
  await expect(page.locator(".leg.is-open")).toHaveCount(0);
  const pin = (await page.locator(".pin").nth(1).boundingBox())!;
  const spot = await ring();
  expect(Math.hypot(spot[0] - pin.x - pin.width / 2, spot[1] - pin.y - pin.height / 2)).toBeLessThan(8);
  await expect(page.locator(".playhead-bubble")).toHaveText(/^0:1[01]\.\d$/);

  // Space plays: the video takes the map's place and starts at the play head. Nothing else is covered.
  await page.evaluate("document.activeElement.blur()");
  const mapBox = await page.locator(".map-stage").boundingBox();
  await page.keyboard.press("Space");
  await expect(page.locator("#player")).toBeVisible();
  await expect(page.locator("#play-button")).toHaveAttribute("aria-label", "Pause");
  await expect.poll(at).toBeGreaterThan(11.3);
  expect(await at()).toBeLessThan(16);
  expect(await page.evaluate(() => [".map-stage", ".panel", ".topbar", "#timeline"].map((s) => (document.querySelector(s) as HTMLElement).inert))).toEqual([true, false, false, false]);
  // An edit in the panel shows at once and it plays on; so does undoing it.
  const length = () => page.locator("#time").innerText().then((text) => seconds(text.split("/")[1].trim()));
  const leg = await openLeg(page, 3);
  await leg.locator('.leg-duration button[aria-label^="More"]').click({ clickCount: 2 });
  expect(await length()).toBe(total + 1);
  await settle(page);
  await page.click("#undo-button");
  expect(await length()).toBe(total);
  await expect(page.locator("#play-button")).toHaveAttribute("aria-label", "Pause");
  // The slider says the moment and takes the arrow keys, one frame each; the last frame is the end.
  await page.locator("#scrubber").focus();
  await page.keyboard.press("Space");
  await expect(page.locator("#play-button")).toHaveAttribute("aria-label", "Play");
  const paused = await at();
  await page.keyboard.press("ArrowRight");
  expect((await at()) - paused).toBeGreaterThan(0);
  expect((await at()) - paused).toBeLessThan(0.05);
  expect(await page.getAttribute("#scrubber", "aria-valuetext")).toMatch(/^0:1\d\.\d, frame \d+ of \d+$/);
  // Esc goes back to the map; the moment and the open leg stay, and the map kept its size.
  const kept = await at();
  await page.keyboard.press("Escape");
  expect(await view()).toBe("map");
  await expect(page.locator("#preview-button")).toBeFocused();
  expect(await at()).toBe(kept);
  await expect(page.locator(".leg").nth(3)).toHaveClass(/is-open/);
  expect((await page.locator(".map-stage").boundingBox())!.width).toBe(mapBox!.width);
  expect(await page.locator("#timeline .segment.is-selected").count()).toBe(1);
  // Another trip starts at its beginning.
  await loadProject(page, data);
  expect(await at()).toBe(0);
});

test("a previewed part that goes away: the same moment of the whole video, without its in/out stretch", async ({ app: page }) => {
  const data = await trip(page);
  const team = data.teams[0];
  for (const leg of team.legs) leg.autoDuration = false;
  Object.assign(data.video, { intro: 2, outro: 2, partIntro: false, partOutro: false, cuts: [team.stopIds[1], team.stopIds[3]] });
  await loadProject(page, data);
  await settle(page);
  await page.locator("#view-video").check({ force: true });
  const at = async () => Number(await page.getAttribute("#scrubber", "data-time"));
  // The third part begins 26 s into the video.
  await page.locator("#part-select").selectOption({ index: 3 });
  const plane = (await page.locator("#timeline-plane").boundingBox())!;
  const seek = (time: number) => page.mouse.click(plane.x + (time / 36) * plane.width, plane.y + plane.height / 2);
  await seek(29);
  expect(Math.abs((await at()) - 3)).toBeLessThan(0.1);
  await page.evaluate("document.activeElement.blur()");
  await page.keyboard.press("i");
  await expect(page.locator("#export-button")).toHaveText("Export range");
  // Without the first cut it is the second part, still the same one; without its own it is gone.
  const uncut = async (i: number) => {
    await page.click("#parts-button");
    await page.locator("#parts-panel .cut-list").evaluate((list) => { const fold = list.closest("details"); if (fold) fold.open = true; });
    await page.locator("#parts-panel .cut-list input").nth(i).uncheck({ force: true });
    await page.locator("#parts-panel [data-close]").first().click();
  };
  await uncut(0);
  await expect(page.locator("#part-select")).toHaveValue("1");
  expect(Math.abs((await at()) - 3)).toBeLessThan(0.1);
  await expect(page.locator("#export-button")).toHaveText("Export range");
  await uncut(2);
  await expect(page.locator("#part-select")).toBeHidden();
  expect(Math.abs((await at()) - 29)).toBeLessThan(0.1);
  await expect(page.locator("#export-button")).toHaveText("Export MP4");
});

test("trip clock: the bar follows the video, with a skipped quiet stretch as narrow as it plays", async ({ app: page }) => {
  const data = await trip(page);
  Object.assign(data.timing, { mode: "clock", scale: 6, skipQuiet: true });
  Object.assign(data.video, { intro: 2, outro: 2 });
  const legs = data.teams[0].legs;
  [[480, 600], [600, 660], [1080, 1200], [1230, 1290]].forEach(([depart, arrive], i) => Object.assign(legs[i], { depart, arrive }));
  await loadProject(page, data);
  await settle(page);
  // 2 s opening, 12 s, 6 s, 0.8 s for seven quiet hours, 12 s, 0.8 s (half an hour takes 3 s), 6 s, 2 s ending.
  const total = 2 + 12 + 6 + 0.8 + 12 + 0.8 + 6 + 2;
  const plane = (await page.locator("#timeline-plane").boundingBox())!;
  const boxes = await page.$$eval("#timeline .segment", (els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.right]; }));
  [[2, 14], [14, 20], [20.8, 32.8], [33.6, 39.6]].forEach(([from, to], i) => {
    expect(Math.abs(boxes[i][0] - plane.x - (from / total) * plane.width), `leg ${i + 1} starts`).toBeLessThan(2);
    expect(Math.abs(boxes[i][1] - plane.x - (to / total) * plane.width), `leg ${i + 1} arrives`).toBeLessThan(2);
  });
  await expect(page.locator("#timeline .timeline-break")).toHaveCount(2);
  await expect(page.locator("#timeline .timeline-tick").first()).toHaveText(/^\d\d:\d\d$/);
  // Halfway along the first leg it is nine o'clock; the click also opens the leg and its times.
  await page.mouse.click(plane.x + (8 / total) * plane.width, plane.y + plane.height / 2);
  await expect(page.locator(".playhead-bubble")).toHaveText(/^(08:59|09:0[01])$/);
  await expect(page.locator(".leg").nth(0)).toHaveClass(/is-open/);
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
