import { expect, test } from "../fixtures";
import { closePreview, exportTimeout, ffprobe, GPX, legAuto, legMode, legSeconds, loadProject, openLeg, openPreview, openStop, routeReady, saveProject, seconds, setBound, settle, solidPng, stageIdle, stopMenu } from "../helpers";

// Solo demo: opening, ending, arrival photo, export in parts, pace, credits, GPX, old and invalid files, globe.
test("demo, arrival photo, opening and ending, parts export, even pace, GPX, old and invalid files, globe", async ({ app: page }, info) => {
  await page.click("#menu summary");
  await page.click("#new-project");
  await page.click("#tab-route");
  await page.click("text=Start from the demo");
  await routeReady(page);
  await settle(page);
  await expect(page.locator(".stop")).toHaveCount(5);
  expect(await page.locator(".team-chip:not(.team-add)").count()).toBeLessThanOrEqual(1);
  expect(await legAuto(page, 0), "auto pace").toBe(true);

  await page.click("#menu summary");
  await page.locator("#photos-switch").check();
  await page.keyboard.press("Escape");
  await openStop(page, 1);
  const chooser = page.waitForEvent("filechooser");
  await page.locator(".stop").nth(1).getByRole("button", { name: "Add photos" }).click();
  await (await chooser).setFiles([{ name: "berlin.png", mimeType: "image/png", buffer: solidPng(0xdd, 0x55, 0xaa) }]);
  await expect(page.locator(".photo-thumb")).toHaveCount(1);
  await expect(page.locator("#status"), "a photo brings its pause").toContainText("Added a pause of 2.5 s, so that the photos are seen.");

  const leg0 = await legSeconds(page, 0);
  let legsTotal = 0;
  for (let i = 0; i < 4; i += 1) legsTotal += await legSeconds(page, i);
  await openPreview(page);
  const total = 2 + legsTotal + 2.5 + 3; // opening, legs, the photo's pause, ending
  const shown = (await page.innerText("#time")).split("/")[1].trim();
  expect(shown, "video includes opening and ending").toBe(`${Math.floor(total / 60)}:${String(Math.round(total % 60)).padStart(2, "0")}`);
  await stageIdle(page, () => page.locator("#scrubber").fill(String(Math.floor((1000 * 0.3) / total))));
  await page.locator("#scrubber").fill(String(Math.floor((1000 * (2 + leg0 + 0.8)) / total)));
  await settle(page);
  await stageIdle(page, () => page.locator("#scrubber").fill("995"));
  await expect(page.locator("#share-video")).toBeHidden(); // no share button without phone sharing

  // Without the photo its pause is gone too (and the parts below are as long as their legs).
  await closePreview(page);
  await page.click("#tab-route");
  await openStop(page, 1);
  await page.locator(".stop").nth(1).locator(".photo-thumb button").click();
  await expect(page.locator("#status")).toContainText("The pause of 2.5 s is gone too.");
  await openPreview(page);

  // Export in parts.
  await page.evaluate(() => { const s = document.querySelector('select[data-bind="video.quality"]') as HTMLSelectElement; s.value = "720"; s.dispatchEvent(new Event("change", { bubbles: true })); });
  await setBound(page, "timing.paceFactor", 0.5); // shorter legs: shorter parts to export
  await page.click("#parts-button");
  const length = page.locator("#parts-panel .stepper-input");
  await length.fill("10");
  await length.blur();
  await page.locator("#parts-panel button", { hasText: "Split automatically" }).click();
  await settle(page);
  const lengths = (await page.locator(".part-row").allInnerTexts()).map((r) => r.split("\n")[2]);
  expect(lengths.length).toBeGreaterThanOrEqual(3);
  expect(lengths.every((l) => seconds(l) <= 10), `none too long: ${lengths}`).toBe(true);
  const download = page.waitForEvent("download", { timeout: exportTimeout(11) });
  await page.locator(".part-row").first().locator("button", { hasText: "Export" }).click();
  const dl = await download;
  const file = info.outputPath("part1.mp4");
  await dl.saveAs(file);
  const video = ffprobe(file);
  expect(dl.suggestedFilename()).toContain("part-1-of-");
  expect(Math.abs(video.duration - seconds(lengths[0]) - 1), "a part exports as its own short MP4").toBeLessThan(1.2);
  await page.waitForFunction("document.querySelector('#export-status').textContent.startsWith('Done')", undefined, { timeout: 10000 });
  await page.selectOption("#part-select", "1");
  expect((await page.innerText("#time")).endsWith(lengths[1])).toBe(true);
  await expect(page.locator("#export-button")).toContainText("Export part 2");
  await stageIdle(page, () => page.locator("#scrubber").fill("60"));
  await page.click("#parts-button");
  await page.locator("#parts-panel button", { hasText: "One video again" }).click();
  await page.keyboard.press("Escape");
  await expect(page.locator("#part-select")).toBeHidden();
  await expect(page.locator("#export-button")).toHaveText("Export MP4");
  await closePreview(page);
  await setBound(page, "timing.paceFactor", 1);
  await page.click("#tab-video");
  await page.locator('input[name="pace"][value="even"]').check({ force: true });
  await page.click("#tab-route");
  const times = new Set<number>();
  for (let i = 0; i < 4; i += 1) times.add(await legSeconds(page, i));
  expect(times.size, "even pace gives every auto leg the same time").toBe(1);
  await page.click("#menu summary");
  await page.locator("#photos-switch").uncheck();
  await page.keyboard.press("Escape");

  // A GPX trip appends stops and a GPX leg.
  await page.setInputFiles("#gpx-trip", { name: "hike.gpx", mimeType: "application/gpx+xml", buffer: Buffer.from(GPX) });
  await expect(page.locator(".stop")).toHaveCount(7);
  await expect(page.locator(".leg-mode").last()).toHaveText("GPX");
  // Its ends are called after the file until a tap looks them up; Undo takes the names back.
  await page.locator("#status").getByRole("button", { name: "Name the places" }).click();
  await expect(page.locator("#status")).toContainText("Named 2 places.");
  await expect(page.locator(".stop-name").last()).not.toHaveValue("Alpine hike end");
  await page.locator("#status").getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".stop-name").last()).toHaveValue("Alpine hike end");
  // The way down begins 3 m from there: it goes on from that stop. Undo takes back only the join; without its start stop the track stays.
  await settle(page);
  const [lat, lon] = [47.3 + 79 * 0.004 + 3 / 111195, 11.4 + 79 * 0.006 + 0.01 * Math.sin(79 / 4)];
  const down = `<gpx><trk><name>Way down</name><trkseg><trkpt lat="${lat}" lon="${lon}"/><trkpt lat="47.55" lon="11.95"/></trkseg></trk></gpx>`;
  await page.setInputFiles("#gpx-trip", [{ name: "down.gpx", mimeType: "application/gpx+xml", buffer: Buffer.from(down) }]);
  await expect(page.locator(".stop")).toHaveCount(8);
  await routeReady(page);
  await expect(page.locator("#status")).toContainText("Joined to Alpine hike end (3 m apart).");
  const lastModes = async (n: number) => (await page.locator(".leg-mode").allInnerTexts()).slice(-n);
  expect(await lastModes(2)).toEqual(["GPX", "GPX"]);
  await page.locator("#status").getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".stop")).toHaveCount(9);
  expect(await lastModes(3)).toEqual(["GPX", "Free", "GPX"]);
  await stopMenu(page, 7, "Remove stop");
  await expect(page.locator(".stop")).toHaveCount(8);
  expect(await lastModes(2)).toEqual(["GPX", "GPX"]);
  await expect(page.locator("#status")).not.toContainText("straight line");
  // Without the stop where they meet, the two are one track.
  await stopMenu(page, 6, "Remove stop");
  await expect(page.locator("#status")).toContainText("The GPX tracks before and after it are one leg now.");
  await expect(page.locator("#status")).not.toContainText("went with it");
  expect(await lastModes(1)).toEqual(["GPX"]);
  for (let i = 0; i < 3; i += 1) { await page.click("#undo-button"); await settle(page); }
  await expect(page.locator(".stop")).toHaveCount(7);
  // The autosave refers to the photo and the track once they are stored; a reload has both, and so does Undo after it.
  await page.click("#menu summary");
  await page.locator("#photos-switch").check();
  await page.keyboard.press("Escape");
  await openStop(page, 1);
  const again = page.waitForEvent("filechooser");
  await page.locator(".stop").nth(1).getByRole("button", { name: "Add photos" }).click();
  await (await again).setFiles([{ name: "berlin.png", mimeType: "image/png", buffer: solidPng(0xdd, 0x55, 0xaa) }]);
  await expect(page.locator(".photo-thumb")).toHaveCount(1);
  await settle(page);
  const pieces = async () => { const { stops, teams } = await saveProject(page); return [stops.map((stop: any) => stop.photos), teams[0].legs.map((leg: any) => leg.track)]; };
  const before = await pieces();
  expect([before[0].flat().length, before[1].filter(Boolean).length], "a photo and a track").toEqual([1, 1]);
  await page.waitForFunction(() => { const text = localStorage.getItem("waypoint-slop:autosave2"); return text !== null && !text.includes("data:image") && localStorage.getItem("waypoint-slop:autosave") === null; }, undefined, { timeout: 5000 });
  await page.reload();
  await expect(page.locator(".stop")).toHaveCount(7);
  await expect(page.locator("#status")).toContainText(/Welcome back|Route ready/);
  await settle(page);
  expect(await pieces()).toEqual(before);
  await stopMenu(page, 6, "Remove stop");
  await expect(page.locator(".stop")).toHaveCount(6);
  await page.click("#undo-button");
  await expect(page.locator(".stop")).toHaveCount(7);
  expect(await pieces()).toEqual(before);
  // Too many for the trip: how many would fit, and which file can't be read.
  const many = Array.from({ length: 97 }, (_, i) => ({ id: `s${i}`, name: `S${i}`, lat: 45 + i * 0.05, lng: 8 }));
  await loadProject(page, { format: "waypoint-slop-project", version: 3, stops: many, teams: [{ id: "t", name: "T", stopIds: many.map((s) => s.id), legs: many.slice(1).map(() => ({ mode: "line", duration: 1 })) }] }, 15000);
  const gpxFile = (name: string, text: string) => ({ name, mimeType: "application/gpx+xml", buffer: Buffer.from(text) });
  await page.setInputFiles("#gpx-trip", [gpxFile("a.gpx", down), gpxFile("b.gpx", down), gpxFile("bad.gpx", "<gpx>")]);
  await expect(page.locator("#status")).toContainText("only 1 of these 2 tracks would fit. bad.gpx: This file is not valid GPX.");

  // A version 1 project opens (mode, timing, style kept).
  const v1 = {
    format: "waypoint-slop-project", version: 1,
    stops: [{ id: "a", name: "Paris", lat: 48.857, lng: 2.352, icon: "🚆", label: "", color: "#a9ecce" }, { id: "b", name: "Berlin", lat: 52.52, lng: 13.405, icon: "🚆", label: "Night train", color: "#a9ecce" }],
    newStop: { icon: "🚆", label: "" }, routeMode: "rail", importedTrack: null,
    segments: [{ from: "a", to: "b", settings: { mode: "follow", place: "", lat: null, lng: null, duration: 9, defaultDuration: false, zoom: 5, easing: "linear", freezeMode: "hold", freezeDuration: 3, color: "#123456", lineStyle: "dashed", weight: 6 } }],
    video: { resolution: "1920x1080", duration: 15, mapView: "3d", showExportHeadline: true, exportHeadline: "Old project", followStopMarkers: false, showFollowMarker: true, followMarkerIcon: "✦", followMarkerColor: "#ffc38f", followMarkerSize: 38, terrain: false },
  };
  await page.setInputFiles("#project-file", { name: "old.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(v1)) });
  await expect(page.locator(".stop")).toHaveCount(2);
  await settle(page);
  expect(await legMode(page, 0)).toBe("Rail");
  expect(await legSeconds(page, 0)).toBe(9);
  await expect(page.locator('input[value="globe"]')).toBeChecked();
  await expect(page.locator('input[data-bind="video.headline"]')).toHaveValue("Old project");

  // An invalid project is rejected.
  await page.setInputFiles("#project-file", { name: "bad.json", mimeType: "application/json", buffer: Buffer.from('{"format":"other"}') });
  await expect(page.locator("#status")).toContainText("not a valid");
  await settle(page);
  await openPreview(page);
  await stageIdle(page, () => page.locator("#scrubber").fill("300"));
  await closePreview(page);
});

test("naming places: an Undo in between keeps the names, a new trip ends the lookups without a word", async ({ app: page, context }) => {
  await page.setInputFiles("#gpx-trip", { name: "hike.gpx", mimeType: "application/gpx+xml", buffer: Buffer.from(GPX) });
  await expect(page.locator(".stop")).toHaveCount(2);
  await routeReady(page);
  let asked = 0;
  let answer = () => {};
  await context.route("**/reverse?**", async (route) => {
    asked += 1;
    await new Promise<void>((go) => { answer = go; });
    await route.fulfill({ json: { name: `Place ${asked}` } });
  });
  const start = async () => {
    await openLeg(page, 0);
    await page.locator(".leg.is-open").getByRole("button", { name: "Name the places" }).click();
  };
  const label = page.locator(".stop-label");
  await openStop(page, 0);
  await label.fill("Edit");
  await label.press("Enter");
  await settle(page);
  await start();
  await expect.poll(() => asked).toBe(1);
  await page.click("#undo-button");
  answer();
  await expect.poll(() => asked).toBe(2);
  answer();
  await expect(page.locator("#status")).toContainText("Named 2 places.");
  await expect(page.locator(".stop-name").last()).toHaveValue("Place 2");

  await page.click("#undo-button");
  await settle(page);
  await start();
  await expect.poll(() => asked).toBe(3);
  await page.click("#menu summary");
  await page.click("#new-project");
  await expect(page.locator(".start-title")).toBeVisible();
  answer();
  // (Longer than the pause between two lookups.)
  await page.waitForTimeout(1500);
  expect(asked).toBe(3);
  await expect(page.locator("#status")).toContainText("Started a new trip.");
  await expect(page.locator("#map-busy")).toBeHidden();
});
