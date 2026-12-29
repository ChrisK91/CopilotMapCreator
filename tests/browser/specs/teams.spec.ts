import { readFileSync, statSync } from "node:fs";
import { expect, test } from "../fixtures";
import { closePreview, addStop, legMode, loadProject, openLeg, openPreview, routeReady, saveProject, seconds, setMode, settle, stageIdle, teamsOn, openLegPanel } from "../helpers";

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
  // (The browser's last trip is this one too: the link brings the same, so nothing is replaced.)
  await expect(other.locator("#status")).toContainText("The shared trip is the one that is open.");
  await expect.poll(() => other.url()).not.toContain("#trip=");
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
  await openLegPanel(page.locator(".leg").first(), "Teams");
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
  await closePreview(page);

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

test("camera switches in the close-up: picked, dragged and by keyboard, one selection, no view of another team, a deleted team", async ({ app: page }) => {
  await teamsOn(page);
  await page.click("text=Or start from the team race demo");
  await routeReady(page);
  const data = await saveProject(page);
  const [red, blue] = data.teams;
  Object.assign(red.legs[1], { keys: [{ at: 0.5, zoom: 8, angle: null, look: null }], shot: { ...red.legs[1].shot, mode: "follow" } });
  await loadProject(page, data);
  if (await page.locator("#leg-closeup").isHidden()) await page.click("#closeup-button");
  await page.locator("#timeline .segment").nth(1).click();
  const closeup = page.locator("#leg-closeup"), lane = closeup.locator('[data-lane="camera"]');
  const [from, until] = await page.evaluate(() => { const s = document.querySelectorAll("#timeline .timeline-row.is-active .segment")[1].getBoundingClientRect(), t = document.querySelector("#timeline .timeline-track")!.getBoundingClientRect(); return [(s.left - t.left) / t.width, (s.right - t.left) / t.width]; });
  const length = seconds(await page.locator("#time-total").innerText());
  const early = Math.round((from + (until - from) * 0.3) * length * 10) / 10;
  Object.assign(data.video, { follow: red.id, switches: [{ at: early, follow: blue.id }] });
  await loadProject(page, data);
  await page.locator("#timeline .segment").nth(1).click();
  await settle(page);

  // Everything that is picked is this one thing: in the close-up, on the bar and in the list of the Video tab.
  await expect(lane.locator(".lane-item")).toHaveText(["Team Red", "Team Blue"]);
  const item = lane.locator('[data-key="follow:0"]'), row = page.locator("#switch-list .switch-row");
  await item.click();
  await expect(row).toBeVisible();
  await expect(row).toHaveClass(/is-picked/);
  // The teams' settings beside it have long names: none breaks into two lines.
  expect(await page.locator("#panel-video > .field > .field-label").evaluateAll((els) => els.filter((e) => (e as HTMLElement).offsetHeight > 24).map((e) => e.textContent))).toEqual([]);
  await expect(item).toHaveClass(/is-picked/);
  await expect(page.locator("#timeline .tl-mark.is-picked[data-kind=follow]")).toHaveCount(1);
  const at = async () => (await saveProject(page)).video.switches[0].at;
  const box = (await item.boundingBox())!;
  await page.mouse.move(box.x + 30, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 75, box.y + box.height / 2, { steps: 6 });
  await expect(closeup.locator(".closeup-held")).toContainText("Team Blue");
  await page.mouse.up();
  const dragged = await at();
  expect(dragged).toBeGreaterThan(early);
  await item.press("Shift+ArrowLeft");
  await expect(item).toBeFocused();
  expect(await at()).toBeCloseTo(dragged - 0.1, 5);
  await page.click("#undo-button");
  expect(await at()).toBe(dragged);
  await page.click("#undo-button");
  expect(await at()).toBe(early);
  // Another item: the switch isn't picked any more.
  await closeup.locator('[data-key="move:0"]').click();
  await expect(item).not.toHaveClass(/is-picked/);
  await expect(row).not.toHaveClass(/is-picked/);

  // Halfway the video shows Team Blue: its view is none for Team Red's move. The map's own view is.
  const use = page.locator(".leg.is-open .camera-key").getByRole("button", { name: "Use this view" });
  await expect(use).toBeEnabled();
  await page.locator("#view-video").check({ force: true });
  await expect(use).toBeDisabled();
  await expect(page.locator(".leg.is-open .move-away")).toContainText("The video shows Team Blue here");
  await page.locator("#view-map").check({ force: true });
  await expect(use).toBeEnabled();

  // A switch to a team that is deleted shows everyone from then on, as after opening the file again.
  await page.locator(".leg.is-open .drawer-back").click();
  await page.locator(".team-chip", { hasText: "Team Blue" }).click();
  if (!(await page.evaluate("document.getElementById('team-settings').open"))) await page.locator(".team-more summary").click();
  await page.locator(".team-more button", { hasText: "Delete" }).click();
  await expect(page.locator(".team-chip:not(.team-add)")).toHaveCount(1);
  expect((await saveProject(page)).video.switches.map((item: any) => item.follow)).not.toContain(blue.id);
});
