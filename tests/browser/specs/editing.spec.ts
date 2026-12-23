import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, test } from "../fixtures";
import { addHere, addStop, closePreview, COMPUTER, COVERED, loadProject, openLeg, openPreview, routeReady, saveProject, scrubTo, setBound, settle, openLegPanel, openItemCard } from "../helpers";

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const timecode = (path: string) => {
  const out = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_tag_string:stream_tags=timecode", "-of", "json", path], { encoding: "utf8" });
  return JSON.parse(out).streams.map((s: any) => [s.codec_tag_string, s.tags?.timecode]);
};
/** Moves the preview to a time in seconds. */
const scrub = async (page: Page, seconds: number) => {
  const total = await page.evaluate(() => { const [a, b] = document.querySelector("#time")!.textContent!.split(" / ")[1].split(":"); return Number(a) * 60 + Number(b); });
  await scrubTo(page, Math.round((seconds / total) * 1000));
};
const centerLng = async (page: Page) => Number(((await page.locator("#stage").getAttribute("data-center")) ?? "").split(",")[1]);
const attr = async (page: Page, name: string) => (await page.locator("#stage").getAttribute(name)) ?? "";
const play = async (page: Page) => { await openPreview(page); await page.click("#play-button"); };

// For video editors: follow switches, perspectives, timecode, markers and chapters, pictures at every arrival,
// text-only video on a key colour, points scoring, news.
test("editing: follow switches, perspectives, timecode, markers, points, news", async ({ app: page }, info) => {
  test.setTimeout(300_000);
  for (const [i, name] of ["berlin", "prague", "vienna", "paris"].entries()) await addStop(page, name, i + 1);
  await routeReady(page);
  const trip = await saveProject(page);
  const one = trip.teams[0];
  const ids: string[] = one.stopIds;
  for (const leg of one.legs) Object.assign(leg, { duration: 3, autoDuration: false, hold: 0, camera: "follow", zoom: 7 });
  const a = { ...one, stopIds: ids.slice(0, 3), legs: one.legs.slice(0, 2), name: "Team A" };
  const b = { ...one, id: "tb", name: "Team B", color: "#2255cc", stopIds: [ids[0], ids[3]], legs: [{ ...one.legs[0] }] };
  trip.teams = [a, b];
  Object.assign(trip.video, { intro: 1, outro: 1, stats: false, follow: a.id, endHold: 0, leaderboard: true });
  await loadProject(page, trip); await routeReady(page);

  // Follow switches: at the play head, with "Add at …".
  await play(page);
  await scrub(page, 4.5); const followingA = await centerLng(page);
  await scrub(page, 1.5);
  await addHere(page, /^Camera follows/);
  await page.getByRole("menuitemradio", { name: "Team B" }).click();
  await addHere(page, /^Camera switch at/);
  await expect(page.getByRole("menuitemradio", { name: "Team B" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("menuitem", { name: "Remove this switch" })).toHaveCount(1);
  await page.keyboard.press("Escape");
  // Where the preview covers the editor, a tap on the switch opens its card.
  await page.setViewportSize(COVERED);
  const bar = page.locator("#phone-card");
  if (!(await page.locator("#close-player").isVisible())) await play(page);
  await page.locator('#timeline .tl-mark[data-kind="follow"]').click();
  await expect(bar).toContainText("Camera switch");
  await expect(bar.locator(".phone-time")).toHaveText("0:01.5");
  await expect(bar.locator('select[aria-label="The camera follows from here"] option:checked')).toHaveText("Team B");
  await expect(bar.getByRole("button", { name: "Remove switch" })).toHaveCount(1);
  await page.setViewportSize(COMPUTER);
  await scrub(page, 4.5); const followingB = await centerLng(page);
  expect(followingA, "lng following A").toBeGreaterThan(13.8);
  expect(followingB, "lng after the switch").toBeLessThan(12.5);
  await closePreview(page);
  expect(await page.locator(".switch-mark").count()).toBeGreaterThanOrEqual(1);
  await page.click("#tab-video");
  await expect(page.locator("#switch-list .switch-row")).toHaveCount(1);
  await expect(page.locator("#switch-list")).toBeVisible();

  // Perspectives and timecode: the same stretch from two cameras, both with the same timecode.
  await setBound(page, "video.timecode", "hour");
  expect(await page.locator("#export-section .summary-value").innerText()).toContain("timecode");
  await play(page);
  await scrub(page, 2); await page.locator("#player").press("i");
  await scrub(page, 2.5); await page.locator("#player").press("o");
  await page.click("#more-exports");
  const panel = page.locator("#exports-panel");
  const labels = await panel.locator(".switch").allInnerTexts();
  expect(labels).toHaveLength(4);
  expect(labels[0]).toContain("1 switch");
  expect(await panel.innerText()).toContain("0:02.0–0:02.5");
  await panel.locator("label", { hasText: "This video" }).locator("input").check();
  await panel.locator("label", { hasText: "Following Team A" }).locator("input").uncheck();
  await panel.locator("label", { hasText: "Everyone in view" }).locator("input").uncheck();
  const files: string[] = [];
  const saves: Promise<void>[] = [];
  page.on("download", (d) => { files.push(d.suggestedFilename()); saves.push(d.saveAs(info.outputPath(`editing-${d.suggestedFilename()}`))); });
  await panel.locator("button", { hasText: "Export 2 videos" }).click();
  await expect(page.locator("#export-status")).toContainText("Done", { timeout: 120_000 });
  await Promise.all(saves);
  await settle(page);
  const mp4s = files.filter((f) => f.endsWith(".mp4"));
  expect(mp4s).toHaveLength(2);
  expect(mp4s.some((f) => f.includes("team-b"))).toBe(true);
  for (const f of mp4s) expect(JSON.stringify(timecode(info.outputPath(`editing-${f}`))), f).toContain('["tmcd","01:00:02:00"]');
  const data = await saveProject(page);
  expect(data.video.switches).toHaveLength(1);
  expect(data.video.follow).toBe(a.id);
  page.removeAllListeners("download");

  // Markers and chapters.
  await page.click("#clear-range");
  await page.click("#more-exports");
  const csvDl = page.waitForEvent("download");
  await panel.locator("button", { hasText: "Markers (CSV)" }).click();
  const csvPath = info.outputPath("editing-markers.csv");
  await (await csvDl).saveAs(csvPath);
  const csv = (path: string) => {
    const [head, ...lines] = readFileSync(path, "utf8").replace(/^\uFEFF/, "").trim().split(/\r?\n/);
    const cols = head.split(",");
    return lines.map((l) => { const cells = l.match(/("([^"]|"")*"|[^,]*)(,|$)/g)!.map((c) => c.replace(/,$/, "").replace(/^"|"$/g, "").replace(/""/g, '"')); return Object.fromEntries(cols.map((c, i) => [c, cells[i]])) as Record<string, string>; });
  };
  const rows = csv(csvPath);
  const kinds = rows.map((r) => r.Kind);
  expect(kinds.filter((k) => k === "arrival")).toHaveLength(3);
  expect(kinds).toContain("switch");
  expect(kinds).toContain("ending");
  expect(rows[0].Timecode).toBe("01:00:00:00");
  expect(rows.some((r) => r.Name.includes("Team B arrives"))).toBe(true);
  const arrival = rows.find((r) => r.Kind === "arrival")!;
  expect(Math.abs(Number(arrival.Seconds) - 4)).toBeLessThan(0.05);
  expect(arrival.Timecode).toBe("01:00:04:00");
  await panel.locator("button", { hasText: "YouTube chapters" }).click();
  await expect(panel.locator("#exports-status")).toContainText("at least three chapters");

  // Pictures at every arrival, in one ZIP.
  const zipDl = page.waitForEvent("download", { timeout: 30000 });
  await panel.locator("button", { hasText: "Pictures at every arrival" }).click();
  const zipPath = info.outputPath("editing-arrivals.zip");
  await (await zipDl).saveAs(zipPath);
  const listing = execFileSync("python3", ["-I", "-c", "import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);print(chr(10).join(n+'|'+z.read(n)[:8].hex() for n in z.namelist()))", zipPath], { encoding: "utf8" }).trim().split("\n");
  expect(listing).toHaveLength(3);
  expect(listing.every((l) => l.endsWith("|89504e470d0a1a0a"))).toBe(true);
  expect(listing[0]).toContain("arrives");
  await page.keyboard.press("Escape"); await closePreview(page);

  // Camera stops play with the team the camera follows; the markers CSV lists the ones that play.
  const stopped = clone(data);
  stopped.video.switches = [];
  stopped.teams[0].legs[0].cameraStops = [{ at: 0.5, hold: 3, flyIn: 1, flyOut: 1, view: { look: "place", center: [40.0, 0.0], zoom: 6, name: "Somewhere" } }];
  await loadProject(page, stopped);
  await play(page);
  await scrub(page, 4.0); const atStop = await attr(page, "data-center");
  await page.locator("#player-follow").selectOption(stopped.teams[1].id);
  await scrub(page, 4.0); const other = await attr(page, "data-center");
  await page.locator("#player-follow").selectOption(stopped.teams[0].id);
  expect(atStop.startsWith("40.000000,0.000000"), `${atStop} / ${other}`).toBe(true);
  expect(other.startsWith("40.000000")).toBe(false);
  await page.click("#more-exports");
  const stopCsv = page.waitForEvent("download");
  await panel.locator("button", { hasText: "Markers (CSV)" }).click();
  const stopCsvPath = info.outputPath("editing-stop-markers.csv");
  await (await stopCsv).saveAs(stopCsvPath);
  const stopRows = csv(stopCsvPath).filter((r) => r.Kind === "stop");
  expect(stopRows).toHaveLength(1);
  expect(stopRows[0].Name).toContain("Camera detour: Somewhere");
  expect(Math.abs(Number(stopRows[0].Seconds) - 2.5)).toBeLessThan(0.05);
  await page.keyboard.press("Escape"); await closePreview(page);

  // Chapters on a longer trip: the first at 0:00, then the followed team's arrivals.
  const long = clone(data);
  for (const team of long.teams) for (const leg of team.legs) leg.duration = 15;
  long.video.switches = []; long.video.outro = 12;
  await loadProject(page, long); await routeReady(page);
  await play(page);
  await page.click("#more-exports");
  const chapDl = page.waitForEvent("download");
  await panel.locator("button", { hasText: "YouTube chapters" }).click();
  const chapPath = info.outputPath("editing-chapters.txt");
  await (await chapDl).saveAs(chapPath);
  const chapters = readFileSync(chapPath, "utf8").trim().split(/\r?\n/);
  expect(chapters, chapters.join(" | ")).toHaveLength(3);
  expect(chapters[0].startsWith("0:00 ")).toBe(true);
  expect(chapters[1].startsWith("0:16 ")).toBe(true);
  await page.keyboard.press("Escape"); await closePreview(page);

  // Text only, on a key colour: the cards without the map.
  const short = clone(data);
  Object.assign(short.video, { layers: "overlay", keyColor: "#0047bb", headline: "Overlay title", switches: [] });
  await loadProject(page, short); await routeReady(page);
  await page.click("#tab-video");
  expect(await page.locator("#key-color-field").evaluate((e) => (e as HTMLElement).hidden)).toBe(false);
  await play(page);
  await scrub(page, 3); await settle(page);
  const stillDl = page.waitForEvent("download", { timeout: 20000 });
  await page.click("#still-button");
  const stillPath = info.outputPath("editing-overlay.png");
  await (await stillDl).saveAs(stillPath);
  const pix = await page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = new OffscreenCanvas(bmp.width, bmp.height); const g = c.getContext("2d")!; g.drawImage(bmp, 0, 0);
    const w = bmp.width, h = bmp.height;
    const at = (x: number, y: number) => Array.from(g.getImageData(x, y, 1, 1).data.slice(0, 3));
    let dark = 0;
    for (let y = 0; y < h / 4; y += 4) for (let x = 0; x < w / 2; x += 4) if (at(x, y).reduce((p, q) => p + q, 0) < 120) dark++;
    return { corners: [at(w - 20, Math.floor(h / 2)), at(Math.floor(w / 2), Math.floor(h / 2)), at(20, Math.floor(h / 2))], dark };
  }, readFileSync(stillPath).toString("base64"));
  for (const [r, g, bl] of pix.corners) { expect(Math.abs(r)).toBeLessThan(20); expect(Math.abs(g - 71)).toBeLessThan(20); expect(Math.abs(bl - 187)).toBeLessThan(20); }
  expect(pix.dark, "dark pixels").toBeGreaterThan(50);
  await closePreview(page);

  // Points scoring: switched on in the Video tab, given in a leg's settings and in the preview.
  const pts = clone(data);
  pts.video.switches = [];
  await loadProject(page, pts); await routeReady(page);
  await page.click("#tab-video");
  await expect(page.locator("#points-field")).toBeVisible();
  await expect(page.locator("#points-switch")).not.toBeChecked();
  await page.locator("#points-switch").check({ force: true });
  await expect(page.locator("#points-hint")).toBeVisible();
  // The News and Teams close together hints say what the chosen option does, not every option.
  const before = await page.evaluate("[document.querySelector('input[name=news]:checked').value, document.querySelector('input[name=overlap]:checked').value]") as string[];
  await page.evaluate("document.querySelector('input[name=news][value=note]').click()");
  const newsHint = await page.evaluate("document.querySelector('#news-hint').textContent") as string;
  expect(newsHint).toContain("Meanwhile");
  expect(newsHint).not.toContain("flies over");
  expect(newsHint).not.toContain("Show all");
  await page.evaluate("document.querySelector('input[name=overlap][value=group]').click()");
  const over = await page.innerText("#overlap-hint");
  await expect(page.locator("#overlap-hint")).toBeVisible();
  expect(over).toContain("+1");
  expect(over).not.toContain("next to each other");
  await page.evaluate(([n, o]) => { (document.querySelector(`input[name=news][value=${n}]`) as HTMLElement).click(); (document.querySelector(`input[name=overlap][value=${o}]`) as HTMLElement).click(); }, before);
  await page.click("#tab-route");
  await page.locator(".team-chip", { hasText: "Team B" }).first().click();
  const leg = await openLeg(page, 0);
  await openLegPanel(leg, "Teams");
  await leg.locator("button", { hasText: "Add points" }).click();
  const row = leg.locator(".award-row").first();
  await row.locator('input[aria-label="Points of award 1"]').fill("5"); await row.locator('input[aria-label="Points of award 1"]').dispatchEvent("change");
  await row.locator("input[type=text]").fill("Challenge won"); await row.locator("input[type=text]").dispatchEvent("change");
  // Stepping down from +1 gives a penalty (not a deleted row); × removes the award on its own row after a re-sort.
  await leg.locator("button", { hasText: "Add points" }).click();
  const second = leg.locator(".award-row").nth(1);
  await second.locator('button[aria-label="Less Points of award 2"]').click();
  await expect(leg.locator(".award-row")).toHaveCount(2);
  await expect(second.locator('input[aria-label="Points of award 2"]')).toHaveValue("-1");
  const note2 = second.locator("input[type=text]"); await note2.fill("B"); await note2.dispatchEvent("change");
  const when2 = second.locator('input[aria-label^="When award 2"]'); await when2.fill("50"); await when2.dispatchEvent("change");
  const rowB = await page.evaluate("[...document.querySelectorAll('.leg.is-open .award-row')].findIndex(r => r.querySelector('input[type=text]').value === 'B')") as number;
  await leg.locator(".award-row").nth(rowB).locator('button[aria-label^="Remove award"]').click();
  expect(await page.evaluate("[...document.querySelectorAll('.leg.is-open .award-row input[type=text]')].map(i => i.value)")).toEqual(["Challenge won"]);
  await play(page);
  await scrub(page, 4.3);
  const board = await attr(page, "data-board");
  expect(board.startsWith("Team B:🏁 5"), board).toBe(true);
  expect(board).toContain("Team A:0");
  expect(await attr(page, "data-banner")).toContain("Team B +5 · Challenge won");
  await scrub(page, 2.5);
  // On a computer: the points panel of "Add at …".
  await addHere(page, /^Points/);
  const panelRow = page.getByRole("dialog", { name: /^Points at/ });
  await panelRow.locator('select[aria-label="Team that gets the points"]').selectOption({ label: "Team A" });
  await panelRow.locator('input[aria-label="Points to give"]').fill("3"); await panelRow.locator('input[aria-label="Points to give"]').press("Tab");
  await panelRow.getByRole("button", { name: "Give points", exact: true }).click();
  await panelRow.getByRole("button", { name: "Remove +3" }).click();
  await expect(panelRow.getByRole("button", { name: "Remove +3" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.setViewportSize(COVERED);
  if (!(await page.locator("#close-player").isVisible())) await play(page);
  await scrub(page, 2.5);
  await addHere(page, /^Points/);
  await panelRow.locator('select[aria-label="Team that gets the points"]').selectOption({ label: "Team A" });
  const step = panelRow.locator('input[aria-label="Points to give"]');
  await panelRow.locator('button[aria-label="Less Points to give"]').click();
  await expect(step).toHaveValue(/^\d$/);
  await step.fill("7"); await step.dispatchEvent("change");
  await panelRow.getByRole("button", { name: "Give points", exact: true }).click();
  await expect(panelRow.getByRole("button", { name: "Remove +7" })).toHaveCount(1);
  await page.keyboard.press("Escape");
  // On the bar (its team's) the points have a card.
  await page.locator('#timeline .timeline-strip .tl-mark[data-kind="points"][aria-label*="+5"]').click();
  const award = page.locator('#phone-card input[aria-label="Points given here"]');
  await expect(award).toHaveValue("5");
  await page.locator('#phone-card button[aria-label="Less Points given here"]').click();
  await expect(award).toHaveValue("4");
  await page.locator('#phone-card button[aria-label="More Points given here"]').click();
  await expect(award).toHaveValue("5");
  await scrub(page, 6.5);
  const board2 = await attr(page, "data-board");
  expect(board2.startsWith("Team A:"), board2).toBe(true);
  expect(board2.split("|")[0]).toContain(":7");
  await closePreview(page);
  await page.setViewportSize(COMPUTER);
  const withPoints = await saveProject(page);
  const given = withPoints.teams.flatMap((t: any) => t.legs.flatMap((l: any) => l.points));
  expect(given.map((p: any) => p.value).sort()).toEqual([5, 7]);
  expect(withPoints.video.points).toBeTruthy();
  await page.click("#tab-video"); await page.locator("#points-switch").uncheck({ force: true });
  await play(page); await scrub(page, 2.5);
  expect(await attr(page, "data-board")).toContain("%");
  await closePreview(page);

  // Who the camera follows decides whether an open leg's camera stops play.
  const fl = clone(pts);
  fl.teams[0].legs[0].cameraStops = [{ at: 0.5, hold: 2, flyIn: 1.5, flyOut: 1.5, view: { look: "marker", zoomBy: 2 } }];
  fl.video.follow = fl.teams[0].id;
  await loadProject(page, fl); await page.click("#tab-route");
  await page.locator(".team-chip", { hasText: "Team A" }).first().click();
  const followFold = async () => {
    const l = await openLeg(page, 0);
    await openLegPanel(l, "Camera");
    const fold = l.locator(".camera-stops");
    await openItemCard(fold);
    return fold;
  };
  const beforeFollow = await (await followFold()).innerText();
  await page.click("#tab-video"); await page.locator("#follow-select").selectOption({ label: "Team B" });
  await page.click("#tab-route");
  const afterFollow = await (await followFold()).innerText();
  expect(beforeFollow).not.toContain("Doesn't play");
  expect(afterFollow).toContain("Doesn't play: the camera follows Team B");

  // News belongs to the team on screen: the camera flies to Team B for its event and back.
  const news = clone(trip);
  news.teams[1].legs[0].event = "Lost the tickets";
  news.teams[1].legs[0].hold = 2;
  for (const l of news.teams[0].legs) l.duration = 5;
  Object.assign(news.video, { follow: news.teams[0].id, switches: [], points: false, news: "visit" });
  await loadProject(page, news); await routeReady(page);
  await page.click("#tab-video");
  await expect(page.locator("#news-field")).toBeVisible();
  await expect(page.locator('input[name="news"][value="visit"]')).toBeChecked();
  await play(page);
  await scrub(page, 1.5); const beforeVisit = await centerLng(page);
  await scrub(page, 4.6); const visiting = await centerLng(page); const banner = await attr(page, "data-banner");
  expect(beforeVisit).toBeGreaterThan(12);
  expect(visiting, "at the event").toBeLessThan(5);
  expect(banner).toBe("Lost the tickets");
  await scrub(page, 9.5);
  expect(await centerLng(page), "back").toBeGreaterThan(12);
  await closePreview(page);
  await page.locator('input[name="news"][value="note"]').check({ force: true });
  await play(page);
  await scrub(page, 4.6);
  expect(await centerLng(page)).toBeGreaterThan(12);
  expect(await attr(page, "data-banner")).toBe("Meanwhile · Team B: Lost the tickets");
  await closePreview(page);
  // A long wait doesn't keep the banner on screen: at most 6 s.
  news.teams[1].legs[0].hold = 10;
  news.video.news = "note";
  await loadProject(page, news); await routeReady(page);
  await play(page);
  await scrub(page, 9.5); const early = await attr(page, "data-banner");
  await scrub(page, 10.6); const late = await attr(page, "data-banner");
  expect(early).toContain("Lost the tickets");
  expect(late).toBe("");
  await closePreview(page);
  // A captioned wait along another team's leg is news too: visited, or a short note.
  const paused = clone(news);
  Object.assign(paused.teams[1].legs[0], { event: "", hold: 0, duration: 8, easing: "ease", waits: [{ at: 0.6, seconds: 2, note: "Coffee stop" }] });
  paused.video.news = "visit";
  await loadProject(page, paused); await routeReady(page);
  await play(page);
  await scrub(page, 4.9);
  expect(await centerLng(page)).toBeLessThan(10);
  expect(await attr(page, "data-banner")).toBe("Coffee stop");
  await closePreview(page);
  paused.video.news = "note";
  await loadProject(page, paused); await routeReady(page);
  await play(page);
  await scrub(page, 4.9);
  expect(await centerLng(page)).toBeGreaterThan(12);
  expect(await attr(page, "data-banner")).toBe("Meanwhile · Team B: Coffee stop");
  await closePreview(page);
  // A switch made while the camera is still flying over starts from where the camera is: no jump.
  const quick = clone(trip);
  Object.assign(quick.video, { follow: a.id, switches: [{ at: 2.0, follow: "tb" }, { at: 2.5, follow: a.id }], news: "note" });
  await loadProject(page, quick); await routeReady(page);
  await play(page);
  const lngs: number[] = [];
  for (const at of [2.4, 2.45, 2.55, 2.6]) { await scrub(page, at); lngs.push(await centerLng(page)); }
  const steps = [0, 1, 2].map((i) => Math.abs(lngs[i + 1] - lngs[i]));
  expect(steps[1], `a switch during a fly-over doesn't jump: lng ${lngs.map((x) => x.toFixed(2))}`).toBeLessThan(3 * Math.max(steps[0], steps[2], 0.02));
});
