import { readFileSync, statSync } from "node:fs";
import { expect, test } from "../fixtures";
import { addStop, legMode, openLeg, openPreview, routeReady, saveProject, setMode, settle, stageIdle } from "../helpers";

// Request batching, share links, teams (split, ride along, meet, delete), autosave, dark mode.
test("batching, share link, teams, ride along, meet, delete, follow, still, autosave, dark", async ({ app: page, context, fakes }, info) => {
  await addStop(page, "berlin", 1);
  await addStop(page, "prague", 2);
  await routeReady(page);
  const saved = await saveProject(page);

  // Batching: a fresh 4-leg road trip is one request, not four.
  const trip = JSON.parse(JSON.stringify(saved));
  trip.pictures = [];
  trip.stops = [0, 1, 2, 3, 4].map((i) => ({ ...trip.stops[0], id: `s${i}`, name: `S${i}`, lat: 50 + i * 0.3, lng: 8 + i * 0.4, showMarker: true, image: null }));
  trip.teams = [{ ...trip.teams[0], stopIds: [0, 1, 2, 3, 4].map((i) => `s${i}`), legs: [0, 1, 2, 3].map(() => ({ ...trip.teams[0].legs[0], mode: "road", track: null })) }];
  const before = fakes.requests.length;
  await page.evaluate("document.querySelector('#status').textContent = ''");
  await page.setInputFiles("#project-file", { name: "trip.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(trip)) });
  await routeReady(page);
  const routed = fakes.requests.slice(before).filter((u) => u.includes("/route/v1/"));
  expect(routed, "requests").toHaveLength(1);
  expect(routed[0].split(";").length - 1).toBe(4);
  await expect(page.locator("#itinerary .hint-warn")).toHaveCount(0);

  // A share link opens the same trip.
  await page.click("#share-project");
  await page.waitForFunction("document.querySelector('#status').textContent.includes('Link copied')", undefined, { timeout: 5000 });
  const link: string = await page.evaluate("navigator.clipboard.readText()");
  const other = await context.newPage();
  await other.goto(link);
  await other.waitForFunction("document.querySelectorAll('.stop').length === 5", undefined, { timeout: 8000 });
  expect(other.url()).not.toContain("#trip=");
  await expect(other.locator(".stop-name").nth(4)).toHaveValue("S4");
  await other.close();

  // Teams: switch on, add one that starts together, give it its own stop.
  await page.click("#menu summary");
  await page.locator("#teams-switch").check();
  await page.keyboard.press("Escape");
  await expect(page.locator(".team-chip")).toHaveCount(2);
  await page.locator(".team-add").click();
  await expect(page.locator(".team-chip:not(.team-add)")).toHaveCount(2);
  await expect(page.locator(".stop")).toHaveCount(1);
  await expect(page.locator(".stop")).toContainText("Shared with");
  await addStop(page, "vienna", 2);
  await settle(page);
  await routeReady(page);
  await expect(page.locator(".timeline-row")).toHaveCount(2);
  await expect(page.locator(".leg")).toHaveCount(1);
  await page.locator(".team-add").click();
  await page.locator(".team-add").click();
  await expect(page.locator(".team-chip:not(.team-add)")).toHaveCount(4);
  await page.locator(".team-chip", { hasText: "Team Red" }).click();
  await openLeg(page, 0);
  const more = page.locator(".leg").first().locator(".leg-more");
  if (!(await more.evaluate((d: HTMLDetailsElement) => d.open))) await more.locator(":scope > summary").click();
  const overlap = page.locator(".leg").first().locator("select", { has: page.locator('option[value="combine"]') });
  await overlap.selectOption("combine");
  await settle(page);
  await expect(overlap).toHaveValue("combine"); // each leg can choose how teams' markers meet
  await expect(page.locator("#overlap-field")).toHaveCount(1);
  await page.locator(".team-chip", { hasText: "Team Purple" }).click();
  const names = (await page.locator(".team-chip:not(.team-add)").allInnerTexts()).map((t) => t.trim());
  expect(names.slice(0, 4)).toEqual(["Team Red", "Team Blue", "Team Green", "Team Purple"]);

  // Ride along: Team Purple starts at S0 (shared with Team Red) and rides with it to S2.
  await page.locator(".join select").selectOption({ label: "Ride with Team Red to S2" });
  await page.locator(".join button").click();
  await settle(page);
  await expect(page.locator(".stop")).toHaveCount(3);
  await expect(page.locator(".timeline-row.is-active .segment.is-together")).toHaveCount(2);
  // Editing a shared stretch keeps it one line: Team Red's first leg follows.
  await setMode(page, 0, "Walk");
  await settle(page);
  await page.locator(".team-chip", { hasText: "Team Red" }).click();
  expect(await legMode(page, 0)).toBe("Walk");
  await setMode(page, 0, "Road");
  await settle(page);

  // Meet: Team Blue (S0 → Vienna) meets Team Red at S4 afterwards.
  await page.locator(".team-chip", { hasText: "Team Blue" }).click();
  await page.locator(".join select").selectOption({ label: "Meet Team Red at S4" });
  await page.locator(".join button").click();
  await settle(page);
  await expect(page.locator(".stop")).toHaveCount(3);
  await expect(page.locator(".stop").nth(2)).toContainText("Shared with Team Red");
  expect(await page.locator(".timeline-row.is-active .segment.meets").count()).toBeGreaterThanOrEqual(1);
  await routeReady(page);
  await page.locator(".team-chip", { hasText: "Team Purple" }).click();
  // New teams open their settings; open them only if they were closed since.
  if (!(await page.evaluate("document.getElementById('team-settings').open"))) await page.locator(".team-more summary").click();
  await page.locator(".team-more button", { hasText: "Delete" }).click();
  await expect(page.locator(".team-chip:not(.team-add)")).toHaveCount(3);
  await page.click("#undo-button");
  await expect(page.locator(".team-chip:not(.team-add)")).toHaveCount(4);
  await page.click("#tab-video");
  await expect(page.locator("#follow-field")).toBeVisible();
  await expect(page.locator("#follow-select option")).toHaveCount(5);
  await page.click("#tab-route");
  await openPreview(page);
  await expect(page.locator("#player-follow")).toBeVisible();
  await expect(page.locator("#player-follow option")).toHaveCount(5);
  await stageIdle(page, () => page.locator("#scrubber").fill("700"));
  await page.locator("#player-follow").selectOption({ label: "Follow: Team Blue" });
  await settle(page);
  await page.locator("#player-follow").selectOption("all");
  const download = page.waitForEvent("download", { timeout: 30000 });
  await page.click("#still-button");
  const still = info.outputPath("teams-still.png");
  await (await download).saveAs(still);
  expect(statSync(still).size, "still image with several teams").toBeGreaterThan(10000);
  expect(readFileSync(still).subarray(1, 4).toString()).toBe("PNG");
  await page.click("#close-player");

  // Autosave: a reload keeps the trip.
  await page.reload();
  await page.locator("#editor-map canvas").waitFor({ state: "attached" });
  await settle(page);
  await expect(page.locator(".team-chip:not(.team-add)")).toHaveCount(4);
  expect(await page.locator(".stop").count()).toBeGreaterThanOrEqual(1);
  await page.click("#menu summary");
  await page.click("#new-project");

  // Dark appearance.
  await page.click("#menu summary");
  await page.locator('input[name="appearance"][value="dark"]').check({ force: true });
  await page.keyboard.press("Escape");
  expect(await page.evaluate("document.documentElement.dataset.theme")).toBe("dark");
  expect(await page.evaluate("getComputedStyle(document.body).backgroundColor")).toBe("rgb(23, 22, 20)");
  await page.click("text=Or start from the team race demo");
  await routeReady(page);
  await settle(page);
  await page.click("#menu summary");
  await page.locator('input[name="appearance"][value="light"]').check({ force: true });
  await page.keyboard.press("Escape");
});
