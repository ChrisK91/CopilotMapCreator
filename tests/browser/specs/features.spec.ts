import { expect, test } from "../fixtures";
import { addStop, legMode, loadProject, openLeg, openPreview, routeReady, saveProject, setBound, setMode, settle, stopMenu, teamsOn, threeStops } from "../helpers";

// Guided start, mini preview, history and versions, bend-point legs, video camera, teams extras.
test("guide badges, menu, undo, history and versions, reorder, bend points, video camera, mini preview", async ({ app: page }) => {
  const steps = () => page.locator(".tab-step[data-guide-step]").evaluateAll((bs) => bs.map((b) => `${(b as HTMLElement).dataset.guideStep}${b.classList.contains("is-done") ? "+" : "-"}`));
  expect(await steps(), "four steps on an empty trip, none done").toEqual(["places-", "look-", "format-", "export-"]);
  // The steps are badges on the tabs and the Preview button; each tab is read with its name first.
  const where = await page.evaluate(() => ({
    row: !!document.querySelector("#guide"),
    on: Array.from(document.querySelectorAll(".tab-step")).map((b) => b.parentElement!.id),
    current: document.querySelector(".tab-step.is-current")?.parentElement!.id,
    label: document.querySelector("#tab-route")!.textContent!.trim(),
  }));
  expect(where.row).toBe(false);
  expect(where.on).toEqual(["tab-route", "tab-style", "tab-video", "preview-button"]);
  expect(where.current).toBe("tab-route");
  expect(where.label).toMatch(/^1Route · step 1 of 4, next/);
  await threeStops(page);
  await page.click("#tab-style");
  expect(await steps(), "only opening Map style doesn't tick Look yet").toEqual(["places+", "look-", "format-", "export-"]);
  await page.click("#tab-video");
  expect(await steps(), "going on from Map style ticks Look").toEqual(["places+", "look+", "format-", "export-"]);
  await page.click("#tab-route");
  expect(await steps()).toEqual(["places+", "look+", "format+", "export-"]);

  // The ⋯ menu in groups; its "Steps to a video" switch hides the badges and brings them back.
  await page.click("#menu summary");
  const groups = (await page.locator("#menu .menu-label").allInnerTexts()).map((g) => g.toLowerCase());
  const guide = page.locator("#guide-switch");
  const wasOn = await guide.isChecked();
  await guide.uncheck();
  const hidden = await page.locator(".tab-step").count();
  await guide.check();
  const shown = await page.locator(".tab-step").count();
  await page.keyboard.press("Escape");
  const icons = await page.evaluate(() => ["#undo-button", "#redo-button", "#menu > summary"].every((s) => { const e = document.querySelector(s)!; return e.querySelector("svg.icon") && !/[↶↷⋯]/.test(e.textContent!); }));
  expect(groups).toEqual(["trip", "extras", "appearance"]);
  expect([wasOn, hidden, shown, icons]).toEqual([true, 0, 4, true]);
  await expect(page.locator("#guide-item")).toHaveCount(0);

  // Undo goes all the way back after routing (restored snapshots used to look like new edits).
  for (let i = 0; i < 3; i += 1) await page.click("#undo-button");
  expect(await page.locator("#itinerary .stop").count(), "Undo after routing steps back through every added stop").toBe(0);
  for (let i = 0; i < 3; i += 1) await page.click("#redo-button");
  await routeReady(page);

  // History list and named versions.
  const history = async () => {
    await page.click("#menu summary");
    await page.click("#history-item");
    await page.locator("#history-panel button.history-step").first().waitFor();
    return page.locator("#history-panel");
  };
  let panel = await history();
  expect(await panel.locator("button.history-step").count()).toBeGreaterThanOrEqual(3);
  await expect(panel).toContainText("Added a stop");
  await panel.locator("input").first().fill("Three cities");
  await panel.locator("button[type=submit]").click();
  await panel.locator(".version-list li").first().waitFor();
  await expect(panel.locator(".version-list")).toContainText("Three cities");
  await panel.locator("button.history-step").nth(1).click();
  await settle(page);
  await expect(page.locator("#itinerary .stop")).toHaveCount(1); // jumping back undoes two steps
  await panel.locator(".version-list button", { hasText: "Open" }).click();
  await settle(page);
  await expect(page.locator("#itinerary .stop")).toHaveCount(3);
  await expect(panel).toBeHidden();
  panel = await history();
  await panel.locator('.version-list button[aria-label^="Delete"]').click();
  await expect(panel.locator(".version-list li")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await routeReady(page);

  // Reordering: a stop keeps the leg that leads to it.
  await setMode(page, 1, "Rail");
  await routeReady(page);
  await page.locator(".drag-handle").nth(2).press("ArrowUp");
  await settle(page);
  const names = await Promise.all([0, 1, 2].map((i) => page.locator(".stop").nth(i).locator("input").first().inputValue()));
  expect(names[1]).toMatch(/^Vienna/);
  expect(await legMode(page, 0)).toBe("Rail");
  expect(await legMode(page, 1)).toBe("Road");
  await page.click("#undo-button");
  await routeReady(page);

  // Bend points: legs joined by a hidden stop act as one leg.
  await stopMenu(page, 1, "Hide marker");
  await routeReady(page);
  let leg = await openLeg(page, 0);
  const segments = await page.locator("#timeline .segment-name").allInnerTexts();
  await expect(leg).toContainText("Part of one leg from Berlin");
  await expect(leg.locator('input[aria-label="Pause at end"]')).toHaveCount(0);
  expect(segments.every((n) => n.includes("Vienna") || n.trim() === "2"), String(segments)).toBe(true);
  await setMode(page, 0, "Rail");
  expect(await legMode(page, 1)).toBe("Rail"); // changing the mode of one part changes the whole leg
  await stopMenu(page, 1, "Show marker");

  // Video-wide camera: legs say they use it; the folded section shows its value.
  await page.click("#tab-video");
  const summary = await page.locator("#camera-section .summary-value").innerText();
  await setBound(page, "video.camera.zoom", "9");
  expect(summary).toMatch(/^Follow/);
  await expect(page.locator("#camera-section .summary-value")).toContainText("zoom 9");
  await page.click("#tab-route");
  leg = await openLeg(page, 0);
  if (!(await leg.locator(".leg-more").evaluate((d: HTMLDetailsElement) => d.open))) await leg.locator(".leg-more > summary").click();
  await expect(leg).toContainText("Video setting: 9");
  await expect(leg.locator("select").nth(2)).toContainText("Video setting (");

  // Mini preview: off by default, hidden while the full preview is open.
  await expect(page.locator("#mini-preview")).toBeHidden();
  await page.click("#mini-button");
  await settle(page);
  await expect(page.locator("#mini-preview")).toBeVisible();
  expect(await page.locator("#mini-stage canvas").count()).toBeGreaterThanOrEqual(1);
  await openPreview(page);
  await expect(page.locator("#mini-preview")).toBeHidden();
  await expect(page.locator("#export-status")).toContainText("roughly");
  await page.click("#close-player");
  await page.click("#mini-close");
  await expect(page.locator("#mini-preview")).toBeHidden();
});

// Teams: notes for shared stops and splits, leaderboard switch, events.
test("shared stops, leaderboard, events", async ({ app: page }) => {
  await teamsOn(page);
  await page.locator("text=Or start from the team race demo").click();
  await routeReady(page);
  const stops = page.locator(".stop");
  let shared = -1;
  for (let i = 0; i < (await stops.count()); i += 1) if ((await stops.nth(i).innerText()).includes("Shared with")) { shared = i; break; }
  expect(shared).toBeGreaterThanOrEqual(0);
  await stops.nth(shared).locator('button[title="More actions"]').click();
  expect(await page.locator(".popover-item", { hasText: "Hide marker" }).innerText(), "hiding a shared stop says it hides it for the other team too").toContain("Also for");
  await page.keyboard.press("Escape");
  await page.click("#tab-video");
  await expect(page.locator("#leaderboard-field")).toBeVisible();
  await page.click("#tab-route");
  const leg = await openLeg(page, 0);
  if (!(await leg.locator(".leg-more").evaluate((d: HTMLDetailsElement) => d.open))) await leg.locator(".leg-more > summary").click();
  const event = leg.locator('input[aria-label^="Event"]');
  await event.fill("Challenge: eat a Sachertorte");
  await event.blur();
  await expect(page.locator(".leg").nth(0).locator(".leg-event")).toHaveCount(1);
  expect(Number(await leg.locator('input[aria-label="Pause at end"]').inputValue())).toBeGreaterThanOrEqual(2);
});

// A stop inside a shared stretch says the route splits there (a tiny two-team trip).
test("a stop inside a shared stretch says the route splits there", async ({ app: page }) => {
  await addStop(page, "berlin", 1);
  await addStop(page, "prague", 2);
  await routeReady(page);
  const trip = await saveProject(page);
  const one = trip.teams[0];
  for (const leg of one.legs) Object.assign(leg, { duration: 1, autoDuration: false, hold: 0 });
  trip.teams = [one, { ...one, id: "t2", name: "Team Blue", color: "#2255cc" }];
  Object.assign(trip.video, { intro: 0, outro: 0, stats: false, follow: one.id });
  await loadProject(page, trip);
  await stopMenu(page, 0, "Add stops after this");
  await page.fill("#search-input", "linz");
  await page.press("#search-input", "Enter");
  await page.waitForFunction("document.querySelector('#status').textContent.includes('straight on')", undefined, { timeout: 8000 });
  expect(await page.innerText("#status")).toContain("Team Blue still goes straight on");
  await page.click("#undo-button");
  await routeReady(page);
});

test("the ⋯ menu links to OpenStreetMap's donation page, in a new tab", async ({ app: page }) => {
  await page.click("#menu summary");
  const link = page.locator("#donate-osm");
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute("href", "https://supporting.openstreetmap.org/donate/");
  await expect(link).toHaveAttribute("target", "_blank");
  expect(await link.getAttribute("rel")).toContain("noopener");
});
