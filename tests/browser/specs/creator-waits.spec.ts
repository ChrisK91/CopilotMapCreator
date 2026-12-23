import { readFileSync } from "node:fs";
import { expect, test } from "../fixtures";
import { creatorDetourTrip, creatorStart, scrubSeconds } from "../creator";
import { addHere, closePreview, COMPUTER, COVERED, loadProject, openLeg, openLegPanel, openPreview, saveProject, settle, stageIdle } from "../helpers";

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const attr = async (page: any, name: string) => (await page.locator("#stage").getAttribute(name)) ?? "";
const play = async (page: any) => { await openPreview(page); await page.click("#play-button"); };

// Creators: waits along a leg (the marker stands still), captions, the trip clock, adding a wait from the preview.
test("creator waits: still marker, captions, trip clock, waits from the preview", async ({ app: page }, info) => {
  test.setTimeout(240_000);
  const data = await creatorStart(page);
  const first = data.teams[0].legs[0];
  const total = 4 * data.teams[0].legs.length;
  const bar = page.locator("#move-bar");
  first.keys = [];
  data.teams[0].image = null;
  for (const l of data.teams[0].legs) delete l.waits;
  const markerAt = async (seconds: number) => {
    await stageIdle(page, () => scrubSeconds(page, seconds, total));
    const [x, y] = (await attr(page, "data-marker")).split(",").map(Number);
    return [x, y, Number(await attr(page, "data-zoom")), await attr(page, "data-center")] as const;
  };
  const runPreview = async (times: number[]) => {
    await loadProject(page, data);
    await play(page);
    const found = [];
    for (const t of times) found.push(await markerAt(t));
    await closePreview(page);
    return found;
  };
  const dist = (a: readonly any[], b: readonly any[]) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
  for (const l of data.teams[0].legs) l.camera = "fixed";
  const times = [1.0, 1.8, 2.0, 2.2, 3.98, 5.0];
  const plain = await runPreview(times);
  const old = await saveProject(page);
  expect(old.teams[0].legs.every((l: any) => l.waits.length === 0), "a file from before opens without waits").toBe(true);
  const plainTotal = (await page.locator("#time").innerText()).split("/")[1];
  first.waits = [{ at: 0.5, seconds: 1.5 }];
  const waited = await runPreview(times);
  const still = Math.max(...waited.slice(2, 4).map((b, i) => dist(waited[1 + i], b)));
  const moving = dist(plain[1], plain[3]);
  expect(still, `moved ${still.toFixed(2)} px during the wait, ${moving.toFixed(1)} px without it`).toBeLessThan(0.6);
  expect(moving).toBeGreaterThan(5);
  expect(dist(waited[0], plain[0]), "moves on faster before the wait").toBeGreaterThan(3);
  waited.slice(4).forEach((a, i) => expect(dist(a, plain[4 + i]), "arrives at the same moment").toBeLessThan(1.5));
  expect((await page.locator("#time").innerText()).split("/")[1], "the leg keeps its length").toBe(plainTotal);

  // A caption shows as a banner while the marker waits (1.25–2.75 s here; a banner stays at least 3 s).
  first.waits = [{ at: 0.5, seconds: 1.5, note: "Lunch in Lyon" }];
  await loadProject(page, data);
  await play(page);
  const banners: string[] = [];
  for (const t of [1.0, 1.5, 2.5, 4.5]) { await scrubSeconds(page, t, total); banners.push(await attr(page, "data-banner")); }
  expect(banners).toEqual(["", "Lunch in Lyon", "Lunch in Lyon", ""]);
  await page.click("#more-exports");
  const dl = page.waitForEvent("download");
  await page.locator("#exports-panel button", { hasText: "Markers (CSV)" }).click();
  const csvPath = info.outputPath("creator-wait-markers.csv");
  await (await dl).saveAs(csvPath);
  const [head, ...lines] = readFileSync(csvPath, "utf8").replace(/^\uFEFF/, "").trim().split(/\r?\n/);
  const cols = head.split(",");
  const rows = lines.map((l) => Object.fromEntries(cols.map((c, i) => [c, (l.split(",")[i] ?? "").replace(/^"|"$/g, "")]))).filter((r) => r.Kind === "wait");
  expect(rows).toHaveLength(1);
  expect(rows[0].Name).toBe("Lunch in Lyon");
  expect(Math.abs(Number(rows[0].Seconds) - 1.25)).toBeLessThan(0.05);
  await page.keyboard.press("Escape");
  await closePreview(page);

  // A camera move inside the wait: on a leg with waits, moves are at a share of its time.
  for (const l of data.teams[0].legs) l.camera = "auto";
  data.video.camera.damping = 0;
  first.keys = [{ at: 0.3, zoom: 10, angle: null, look: null }, { at: 0.6, zoom: 7, angle: null, look: null }];
  const during = await runPreview([1.8, 2.2]);
  expect(during[0][2] - during[1][2], "a camera move zooms while the marker waits").toBeGreaterThan(0.5);
  const bad = clone(data);
  bad.teams[0].legs[0].waits = [{ at: 2, seconds: 100, note: "   " + "x".repeat(80) }, { at: "x", seconds: 1 }, { at: 0.96, seconds: 1 }];
  await loadProject(page, bad);
  expect((await saveProject(page)).teams[0].legs[0].waits, "the reader keeps valid waits only, within range and apart").toEqual([{ at: 0.95, seconds: 30, note: "x".repeat(60) }]);

  // The trip-clock timeline hatches waits too, in trip minutes (09:00–10:00 a leg, 10 s of video per hour).
  const clock = clone(data);
  Object.assign(clock.timing, { mode: "clock", scale: 10, skipQuiet: false });
  clock.teams[0].legs.forEach((l: any, i: number) => Object.assign(l, { depart: 540 + 60 * i, arrive: 600 + 60 * i, easing: "ease", waits: [] }));
  clock.teams[0].legs[0].waits = [{ at: 0.5, seconds: 2, note: "Ferry" }];
  await loadProject(page, clock);
  const marks = page.locator("#timeline .timeline-clock .wait-mark");
  await marks.first().waitFor({ state: "attached" });
  const n = clock.teams[0].legs.length;
  const box = await marks.first().evaluate((e) => [parseFloat((e as HTMLElement).style.left), parseFloat((e as HTMLElement).style.width), getComputedStyle(e).position, e.getBoundingClientRect().width] as const);
  await expect(marks).toHaveCount(1);
  expect(Math.abs(box[0] - 2400 / (60 * n))).toBeLessThan(0.2);
  expect(Math.abs(box[1] - 1200 / (60 * n))).toBeLessThan(0.2);
  expect(box[2]).toBe("absolute");
  expect(box[3]).toBeGreaterThan(1);
  // With the trip clock, the caption shows during the wait too (4–6 s of video here).
  await play(page);
  await scrubSeconds(page, 2.0, 10 * n); const early = await attr(page, "data-banner");
  await scrubSeconds(page, 5.0, 10 * n); const inWait = await attr(page, "data-banner");
  await closePreview(page);
  expect([early, inWait]).toEqual(["", "Ferry"]);
  // The card says what the wait costs; how long the leg is comes from its times, so there is no way to make it longer.
  const timed = await openLeg(page, 0);
  await openLegPanel(timed, "Timing");
  await timed.locator(".leg-waits .card-line").click();
  await expect(timed.locator(".wait-cost")).toContainText("Comes out of the leg's 10\u00a0s: the marker does the way in 8\u00a0s");
  await expect(timed.locator(".wait-longer")).toBeHidden();
  first.waits = [];

  // Adding a wait at the moment on screen, with "Add at …" (the leg has two camera moves).
  await loadProject(page, data);
  await play(page);
  await scrubSeconds(page, 0.05, total);
  await expect(await addHere(page)).toContainText("only just set off");
  await expect(page.locator(".popover-add").getByRole("menuitem", { name: /^Wait/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await scrubSeconds(page, 1.0, total);
  await addHere(page, /^Wait 2 s/);
  await expect(page.locator(".leg.is-open .leg-waits .item-card > details")).toHaveAttribute("open", "");
  await expect(page.locator("#status")).toContainText("stayed where the marker is");
  const centerAt = async (s: number) => { await stageIdle(page, () => scrubSeconds(page, s, total)); return (await attr(page, "data-center")).split(",").map(Number); };
  const a = await centerAt(1.1), b = await centerAt(1.9);
  await closePreview(page); await settle(page);
  const added = (await saveProject(page)).teams[0].legs[0];
  expect(added.waits).toHaveLength(1);
  expect(Math.abs(added.waits[0].at - 0.156)).toBeLessThan(0.011);
  expect(added.waits[0].seconds).toBe(2);
  expect(Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]), "it stands still there").toBeLessThan(1e-4);
  expect(added.keys.map((k: any) => k.at), "the leg's camera moves were carried over to its time").not.toEqual([0.3, 0.6]);
  await expect(page.locator("#timeline .wait-mark")).toHaveCount(1);
  await page.click("#undo-button"); await settle(page);
  const undone = (await saveProject(page)).teams[0].legs[0];
  expect(undone.waits).toEqual([]);
  expect(undone.keys.map((k: any) => k.at)).toEqual([0.3, 0.6]);
  // The Moment bar, where the preview covers the editor.
  await page.setViewportSize(COVERED);
  await play(page);
  await scrubSeconds(page, 1.0, total);
  if (!(await bar.isVisible())) await page.click("#move-button");
  const adder = bar.locator(".wait-add");
  expect((await adder.innerText()).trim()).toBe("Wait 2 s");
  await adder.click();
  await expect(bar).toContainText("Wait 1 · leg 1 at");
  await expect(bar).toContainText("stayed where the marker is");
  // In the wait, its length and caption change in place.
  await bar.locator('button[aria-label="More How long wait 1 is"]').click();
  const note = bar.locator('input[aria-label="Caption of wait 1"]');
  await note.fill("Ferry ride"); await note.dispatchEvent("change");
  const banner = await attr(page, "data-banner");
  expect(await bar.innerText()).toContain("Wait 1 ·");
  await closePreview(page); await settle(page);
  const edited = (await saveProject(page)).teams[0].legs[0].waits;
  expect(edited).toHaveLength(1);
  expect(edited[0].seconds).toBe(2.5);
  expect(edited[0].note).toBe("Ferry ride");
  expect(banner).toBe("Ferry ride");
  await play(page);
  await scrubSeconds(page, 1.0, total);
  if (!(await bar.isVisible())) await page.click("#move-button");
  await bar.getByRole("button", { name: "Remove wait" }).click();
  await expect(bar.getByRole("button", { name: "Remove wait 1" })).toHaveCount(0);
  expect(await bar.innerText()).not.toContain("Wait 1 ·");
  await closePreview(page);
  expect((await saveProject(page)).teams[0].legs[0].waits).toEqual([]);

  // The wait spacing check in the preview accepts a gap of exactly 5 % (0.30 after 0.25 used to read "too close").
  const { cs, total: ctotal } = creatorDetourTrip(data);
  const ws = clone(cs);
  ws.teams[0].legs[0].waits = [{ at: 0.25, seconds: 0.5, note: "" }];
  await loadProject(page, ws);
  await play(page);
  let placed = false;
  for (let k = 0; k < 60; k++) {
    await scrubSeconds(page, 2.0 + k * 0.02, ctotal);
    if (!(await bar.isVisible())) await page.click("#move-button");
    const text = await bar.innerText();
    if ((await bar.locator(".wait-add").count()) && !text.includes("Too close") && !text.includes("Wait 1 ·") && !text.includes("Wait 2 ·")) { await bar.locator(".wait-add").click(); placed = true; break; }
  }
  await closePreview(page); await settle(page);
  const waitsNow = (await saveProject(page)).teams[0].legs[0].waits;
  expect(placed).toBe(true);
  expect(waitsNow).toHaveLength(2);
  expect(Math.abs(waitsNow[1].at - 0.30)).toBeLessThan(0.001);
});
