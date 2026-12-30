import { expect, test } from "../fixtures";
import { closePreview, loadProject, openLeg, routeReady, saveProject, seconds, settle } from "../helpers";

// The timeline's marks: camera lane, strip, key, a click that opens the card and shows the moment, keyboard, phone layout and clusters.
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

test("marks, key, hover, a mark opens its card and shows its moment, keyboard", async ({ app: page }) => {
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
  // Its last line has no icon and takes the whole width, not the icon's column.
  expect((await page.locator(".popover-key .popover-note span").boundingBox())!.height).toBeLessThan(24);
  await page.keyboard.press("Escape");

  // Hover names a mark at once; a click opens its card and moves the play head to where it can be seen, with no step between.
  const hold = page.locator("#timeline .tl-mark[data-kind=hold]");
  await hold.locator(".tl-chip").hover();
  await expect(page.locator("#timeline .timeline-hover")).toContainText("Camera detour");
  await hold.locator(".tl-chip").click();
  await settle(page);
  await expect(page.locator(".popover")).toHaveCount(0);
  expect(await page.$$eval(".leg", (els) => els.findIndex((e) => e.classList.contains("is-open")))).toBe(data.teams[0].legs.length - 1);
  await expect(page.locator(".leg.is-open .camera-stops details[open]")).toHaveCount(1);
  await expect(hold).toHaveClass(/is-picked/);
  const when = Number(await hold.getAttribute("data-time"));
  const shown = Number((await page.getAttribute("#scrubber", "data-time")) ?? -1);
  expect(shown).toBeGreaterThanOrEqual(when + 1.4);
  expect(shown).toBeLessThanOrEqual(when + 2.5);

  // Keyboard: the lane is one tab stop, arrows move between marks, Enter opens.
  const first = page.locator("#timeline .timeline-lane .tl-mark[tabindex='0']");
  await expect(first).toHaveCount(1);
  await first.focus();
  await page.keyboard.press("ArrowRight");
  const moved = await page.evaluate(() => !!document.activeElement!.closest(".timeline-lane") && document.activeElement!.getAttribute("tabindex") === "0" && document.activeElement !== document.querySelector("#timeline .timeline-lane .tl-mark"));
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  expect(moved).toBe(true);
  // Enter takes the keyboard into the card.
  await expect(page.locator(".leg.is-open .camera-stops .item-card .card-line")).toBeFocused();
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
  await expect.poll(length).toBe(total + 1);
  await settle(page);
  await page.click("#undo-button");
  await expect.poll(length).toBe(total);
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
  data.stops[0].label = "Another";
  await loadProject(page, data);
  expect(await at()).toBe(0);
});

// Lengths: a drag shows its value in the timeline and the video, and is written once, as one undo step, or not at all.
test("lengths: dragging edges, cancel, undo, a late route, keys, video length", async ({ app: page, context }) => {
  const data = withMarks(await trip(page));
  Object.assign(data.video, { intro: 3, outro: 2, switches: [{ at: 25, follow: data.teams[0].id }] });
  data.pictures = [];
  for (const leg of data.teams[0].legs) leg.autoDuration = false;
  // The second leg ends at a bend point: it is one leg with the third (8 s each, the pause goes with the bend).
  data.stops.find((stop: any) => stop.id === data.teams[0].stopIds[2]).showMarker = false;
  Object.assign(data.teams[0].legs[1], { hold: 0, event: "" });
  Object.assign(data.teams[0].legs[0], { hold: 3 });
  await loadProject(page, data);
  await settle(page);
  const total = 3 + 3 + 32 + 2;
  const now = async () => {
    const { teams, video } = await saveProject(page);
    return { seconds: teams[0].legs.map((leg: any) => leg.duration), hold: teams[0].legs[0].hold, ends: [video.intro, video.outro], switch: video.switches[0].at };
  };
  const start = await now();
  expect(start).toEqual({ seconds: [8, 8, 8, 8], hold: 3, ends: [3, 2], switch: 25 });
  const at = async () => Number(await page.getAttribute("#scrubber", "data-time"));
  const plane = (await page.locator("#timeline-plane").boundingBox())!;
  const px = plane.width / total;
  const handle = (key: string) => page.locator(`#timeline [data-key="${key}"]`);
  const label = page.locator("#timeline .timeline-length");
  /** Takes an edge and moves it by `seconds`, still holding it. */
  const drag = async (key: string, seconds: number) => {
    const box = (await handle(key).boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + seconds * px, y, { steps: 5 });
  };
  const steps = async () => {
    // The list is drawn a moment after the dialog opens.
    await page.evaluate(() => document.querySelector("#history-panel")!.replaceChildren());
    await page.click("#menu summary");
    await page.click("#history-item");
    await page.locator("#history-panel .history-list").waitFor();
    const count = await page.locator("#history-panel .history-step").count();
    await page.locator("#history-panel [data-close]").first().click();
    return count;
  };

  // One handle for the run of two legs; none inside it.
  await expect(page.locator("#timeline [data-handle=leg]")).toHaveCount(3);
  await page.locator("#view-video").check({ force: true });
  const before = await steps();
  const headline = page.locator('[data-bind="video.headline"]');

  // The drag shows in the video at once, not in the project.
  await drag("leg:0:2", 4);
  await expect(label).toHaveText("20\u00a0s · video 0:44.0");
  expect(await at(), "the video stands at the edge").toBeCloseTo(3 + 11 + 20, 3);
  await expect(page.locator("#time-total")).toHaveText("0:44");
  const held = (await handle("leg:0:2").boundingBox())!;
  expect(Math.abs(held.x + held.width / 2 - plane.x - 34 * px), "the edge is under the hand").toBeLessThan(3);
  await settle(page);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("waypoint-slop:autosave")!).teams[0].legs.map((leg: any) => leg.duration)), "half a drag isn't saved").toEqual([8, 8, 8, 8]);
  // An edit that still waits for its undo step when the hand lets go gets one of its own.
  await headline.evaluate((input: HTMLInputElement) => {
    input.value = "Trip";
    input.dispatchEvent(new Event("change", { bubbles: true }));
    window.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1 }));
  });
  await page.mouse.up();
  await expect(label).toHaveCount(0);
  // The camera switch, 3 s into the third leg, stays at its place.
  expect(await now()).toEqual({ ...start, seconds: [8, 10, 10, 8], switch: 27.8 });
  expect(await steps(), "the headline and the drag").toBe(before + 2);
  await page.click("#undo-button");
  expect(await now()).toEqual(start);
  await expect(headline).toHaveValue("Trip");

  // A redo (or a file) that arrives while an edge is held ends the drag: nothing is written into the other trip.
  await drag("leg:0:0", 3);
  await page.evaluate(() => document.querySelector<HTMLButtonElement>("#redo-button")!.click());
  await page.mouse.move(plane.x, plane.y + 5);
  await page.mouse.up();
  expect(await now()).toEqual({ ...start, seconds: [8, 10, 10, 8], switch: 27.8 });
  await drag("leg:0:0", 3);
  await page.evaluate(() => document.querySelector<HTMLButtonElement>("#undo-button")!.click());
  await page.mouse.up();
  expect(await now()).toEqual(start);
  await expect(page.locator("#redo-button"), "Redo is still there").toBeEnabled();

  // Escape, a cancelled touch, and coming back to the start leave everything as it was, the play head too.
  const count = await steps();
  await page.mouse.click(plane.x + 20 * px, plane.y + plane.height / 2);
  const moment = await at();
  await drag("pause:0:0", 2);
  await expect(label).toContainText("5\u00a0s");
  await page.keyboard.press("Escape");
  await expect(label).toHaveCount(0);
  expect(await at()).toBe(moment);
  await expect(page.locator(".map-area"), "Escape was for the drag").toHaveAttribute("data-view", "video");
  await page.mouse.up();
  await drag("opening", 1);
  await page.evaluate(() => window.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 1 })));
  await expect(label).toHaveCount(0);
  await page.mouse.up();
  await drag("leg:0:0", 3);
  await page.mouse.move((await handle("leg:0:0").boundingBox())!.x + 6 - 3 * px, plane.y + plane.height / 2, { steps: 4 });
  await page.mouse.up();
  expect(await now()).toEqual(start);
  expect(await steps()).toBe(count);

  // It sticks to the play head; the ending grows to the left, away from the edge of the window.
  await page.mouse.click(plane.x + 11.7 * px, plane.y + plane.height / 2);
  const head = await at();
  await drag("leg:0:0", 0.65);
  await expect(label).toContainText("at the play head");
  await page.mouse.up();
  expect((await now()).seconds[0]).toBeCloseTo(head - 3, 1);
  await page.click("#undo-button");
  await drag("ending", -3);
  await expect(label).toContainText("5\u00a0s");
  const ending = (await handle("ending").boundingBox())!;
  expect(Math.abs(ending.x - plane.x - 35 * px)).toBeLessThan(3);
  await page.mouse.up();
  expect((await now()).ends).toEqual([3, 5]);
  await page.click("#undo-button");

  // Keys: half seconds, with Alt tenths; the handle keeps the keyboard and says its value.
  await handle("leg:0:0").focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Alt+ArrowRight");
  await expect(handle("leg:0:0")).toBeFocused();
  await expect(handle("leg:0:0")).toHaveAttribute("aria-valuetext", "8.6 seconds");
  await settle(page);
  await handle("pause:0:0").focus();
  for (let i = 0; i < 6; i += 1) await page.keyboard.press("ArrowLeft");
  await expect(handle("pause:0:0")).toHaveCount(0);
  await expect(handle("leg:0:0"), "without the pause its leg's edge is next").toBeFocused();
  await settle(page);
  expect(await now()).toMatchObject({ seconds: [8.6, 8, 8, 8], hold: 0, switch: 22.6 });
  await page.click("#undo-button");
  await page.click("#undo-button");
  expect(await now()).toEqual(start);

  // A route that arrives during a drag changes the automatic legs, not the drag; both survive it.
  for (const leg of data.teams[0].legs) leg.autoDuration = true;
  data.stops.find((stop: any) => stop.id === data.teams[0].stopIds[4]).lng += 3;
  // Long legs, on tenths of a second: the route is only a little longer than the straight line.
  data.timing.paceFactor = 5.4321 + 7.3e-10; // as Video length writes it
  let answer = () => {};
  const late = new Promise<void>((done) => { answer = done; });
  await context.route(/brouter|osrm|routed-|route\/v1|rail/, async (route) => { await late; await route.fallback(); });
  await page.setInputFiles("#project-file", { name: "f.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) });
  await expect(page.locator("#map-busy")).toBeVisible();
  const last = async () => (await handle("leg:0:3").getAttribute("aria-valuenow"))!;
  const straight = await last();
  await drag("pause:0:0", 4);
  const value = await label.locator("b").innerText();
  answer();
  await settle(page);
  expect(await last(), "the routed leg has its own seconds").not.toBe(straight);
  await expect(label.locator("b")).toHaveText(value);
  await page.mouse.up();
  await settle(page);
  const routed = await now();
  expect(`${routed.hold}\u00a0s`).toBe(value);
  await page.click("#undo-button");
  expect(await now(), "only the pause goes back").toMatchObject({ seconds: routed.seconds, hold: 3 });

  // Video length: at the total time. Legs that follow the pace fill it; one undo step.
  const whole = Number(((await page.locator(".video-length input").first().inputValue())));
  await page.locator("#view-video").check({ force: true });
  await page.locator("#time-total").click();
  const panel = page.locator(".popover-panel");
  await expect(panel.locator("input")).toBeFocused();
  await panel.locator("input").fill("40");
  await panel.locator("input").press("Enter");
  await expect(page.locator("#time-total")).toHaveText("0:40");
  await expect(page.locator(".video-length input").first(), "also in the Video tab").toHaveValue("40");
  await panel.locator("input").fill("5");
  await panel.locator("input").press("Enter");
  await expect(panel.locator(".hint-warn")).toContainText("doesn't fit");
  await expect(panel.locator("input")).toHaveValue("40");
  await panel.locator(".link-button").click();
  await expect(panel.locator(".hint-warn")).toBeHidden();
  expect(Number(await panel.locator("input").inputValue())).toBeLessThan(15);
  await page.keyboard.press("Escape");
  await expect(page.locator("#time-total")).toBeFocused();
  await expect(page.locator(".map-area")).toHaveAttribute("data-view", "video");
  await page.click("#undo-button");
  await expect(page.locator(".video-length input").first()).toHaveValue("40");
  await page.click("#undo-button");
  await expect(page.locator(".video-length input").first()).toHaveValue(String(whole));
});

test("trip clock: a time typed before the routes are there moves the camera switch too", async ({ app: page, context }) => {
  const data = await trip(page);
  const team = data.teams[0];
  Object.assign(data.timing, { mode: "clock", scale: 6, skipQuiet: false });
  team.legs.forEach((leg: any, i: number) => Object.assign(leg, { depart: 480 + i * 120, arrive: 600 + i * 120 }));
  // Halfway along the first leg (12 s after an opening of 2 s).
  Object.assign(data.video, { intro: 2, outro: 0, switches: [{ at: 8, follow: team.id }], follow: "all" });
  data.pictures = [];
  data.stops.find((stop: any) => stop.id === team.stopIds[4]).lng += 3;
  let answer = () => {};
  const late = new Promise<void>((done) => { answer = done; });
  await context.route(/brouter|osrm|routed-|route\/v1|rail/, async (route) => { await late; await route.fallback(); });
  await page.setInputFiles("#project-file", { name: "f.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) });
  await expect(page.locator("#map-busy")).toBeVisible();
  await openLeg(page, 0);
  const depart = page.locator('.leg.is-open input[type="time"]').first();
  await depart.fill("07:00");
  await depart.blur();
  answer();
  await settle(page);
  // The leg takes 18 s now: halfway is at 11 s.
  expect((await saveProject(page)).video.switches[0].at).toBe(11);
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
    data.video.lookMoments = [{ at: 1, look: "main" }, { at: 4, look: null }];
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
    // A map look belongs to the video: Edit goes to its own row, not to the first one.
    await page.evaluate(() => (document.querySelectorAll("#timeline .tl-mark[data-kind=look]")[1] as HTMLElement).click());
    await page.locator("#timeline .timeline-edit").tap();
    await expect(page.locator("#look-list .look-row").nth(1), "the mark's own row").toHaveClass(/is-picked/);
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
