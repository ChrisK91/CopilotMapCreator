import { expect, test } from "../fixtures";
import { addHere, closePreview, COMPUTER, COVERED, loadProject, mapSettled, openLeg, openLegPanel, openPreview, pickSegment, routeReady, saveProject, settle, stopMenu } from "../helpers";

/** One file up a path and down the same one, with heights: the summit is half way. */
const up = Array.from({ length: 60 }, (_, i) => ({ lat: 47.3 + i * 0.002, lon: 11.4 + i * 0.001, ele: 900 + i * 20 }));
const HIKE = `<gpx><trk><name>Hike</name><trkseg>${[...up, ...up.slice(0, -1).reverse()].map(({ lat, lon, ele }) => `<trkpt lat="${lat}" lon="${lon}"><ele>${ele}</ele></trkpt>`).join("")}</trkseg></trk></gpx>`;
const track = { name: "hike.gpx", mimeType: "application/gpx+xml", buffer: Buffer.from(HIKE) };

test("a stop on a GPX track: from the leg's card on a phone, at the play head, and on the map; its camera for later legs", async ({ app: page }) => {
  test.setTimeout(120_000);
  // On a phone: the summit is one tap in the leg's card, and the circle there another.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.setInputFiles("#gpx-trip", track);
  await routeReady(page);
  await settle(page);
  const whole = await saveProject(page);
  let leg = await openLeg(page, 0);
  await leg.getByRole("button", { name: "Make a stop on the track" }).click();
  await expect(page.getByRole("menuitem", { name: /^Highest point/ })).toBeVisible();
  await page.getByRole("menuitem", { name: /^Highest point/ }).click();
  await settle(page);
  await expect(page.locator("#status")).toContainText("Highest point is a stop on the track now: add a pause, a photo or a circle there (Camera → After arriving).");
  await expect(page.locator("#status")).toContainText(/The video is [\d.]+ s longer now/);
  let [first, second] = (await saveProject(page)).teams[0].legs;
  expect([first.mode, second.mode]).toEqual(["gpx", "gpx"]);
  expect(first.track.at(-1)[0]).toBeCloseTo(up.at(-1)!.lat, 4);
  expect(second.track[0]).toEqual(first.track.at(-1));
  // The camera stays as near as it was.
  expect(first.zoom).toBe(second.zoom);
  leg = page.locator(".leg.is-open");
  await openLegPanel(leg, "Camera");
  await pickSegment(leg, "Camera after arriving", "orbit");
  await settle(page);
  [first] = (await saveProject(page)).teams[0].legs;
  expect(first.cameraStops).toMatchObject([{ at: 1, view: { look: "stop" } }]);
  expect(first.hold).toBeGreaterThan(4);
  // One undo step each.
  await page.click("#undo-button"); await settle(page);
  await page.click("#undo-button"); await settle(page);
  expect((await saveProject(page)).teams).toEqual(whole.teams.map((team: object) => expect.objectContaining({ legs: (team as any).legs })));

  // In a phone's preview: Add → Stop here, and the circle is offered next.
  await page.setViewportSize(COVERED);
  await openPreview(page);
  await page.locator("#scrubber").evaluate((s: HTMLInputElement) => { s.value = "450"; s.dispatchEvent(new Event("input")); });
  await addHere(page, /^Stop here/);
  await expect(page.locator("#phone-card")).toContainText("is a stop now");
  // Its place name arrives a moment later, also in what was said, and isn't an undo step of its own.
  await expect(page.locator("#phone-card")).not.toContainText(/Point \d/);
  await expect(page.locator("#status")).not.toContainText(/Point \d/);
  await addHere(page, /^Circle the stop/);
  await expect(page.locator("#phone-card")).toContainText("while the marker waits");
  await closePreview(page);
  await settle(page);
  expect((await saveProject(page)).teams[0].legs.map((item: any) => item.cameraStops.length)).toEqual([1, 0]);
  await page.click("#undo-button"); await settle(page);
  await page.click("#undo-button"); await settle(page);
  expect((await saveProject(page)).teams[0].legs).toHaveLength(1);

  // On the map: a stop where the track was clicked, on the pass that is open; other legs have no such entry.
  // (The trip is as it was: its file, opened again, says so.)
  await page.setViewportSize(COMPUTER);
  await loadProject(page, whole);
  await expect(page.locator("#status")).toHaveText("The trip in f.json is the one that is open.");
  leg = await openLeg(page, 0);
  await leg.getByRole("button", { name: "Make a stop on the track" }).click();
  await page.getByRole("menuitem", { name: /^Highest point/ }).click();
  await settle(page);
  await openLeg(page, 1);
  await mapSettled(page);
  const boxes = await page.locator(".pin").evaluateAll((pins) => pins.map((pin) => { const { x, y, width, height } = pin.getBoundingClientRect(); return [x + width / 2, y + height / 2]; }));
  const top = boxes.reduce((a, b) => (b[1] < a[1] ? b : a)), foot = boxes.reduce((a, b) => (b[1] > a[1] ? b : a));
  await page.mouse.click(foot[0] + (top[0] - foot[0]) * 0.5, foot[1] + (top[1] - foot[1]) * 0.5, { button: "right" });
  await expect(page.getByRole("menuitem", { name: /^Bend the route here/ })).toHaveCount(0);
  await page.getByRole("menuitem", { name: /^Make a stop here/ }).click();
  await settle(page);
  const legs = (await saveProject(page)).teams[0].legs;
  expect(legs).toHaveLength(3);
  expect(legs[0].track.at(-1)[0], "the way up is as it was").toBeCloseTo(up.at(-1)!.lat, 4);
  expect(legs[1].track.at(-1)[0]).toBeCloseTo(up[30].lat, 1);

  // Without that stop the way down is one leg again.
  await stopMenu(page, 2, "Remove stop");
  await expect(page.locator("#status")).toContainText("The GPX tracks before and after it are one leg now.");
  await settle(page);
  expect((await saveProject(page)).teams[0].legs).toHaveLength(2);
  await page.click("#undo-button");
  await settle(page);

  // With a circle there, its pause becomes a wait on the way: said after what was removed, all of it with Undo in sight.
  leg = await openLeg(page, 1);
  await openLegPanel(leg, "Camera");
  await pickSegment(leg, "Camera after arriving", "orbit");
  await settle(page);
  await stopMenu(page, 2, "Remove stop");
  await expect(page.locator("#status")).toContainText(/^Removed .+ The GPX tracks before and after it are one leg now\..* The wait .+\./);
  await settle(page);
  expect(await page.locator("#status .status-text").evaluate((text) => text.scrollHeight - text.clientHeight), "nothing is cut").toBeLessThanOrEqual(0);
  await expect(page.locator("#status").getByRole("button", { name: "Undo" })).toBeInViewport();
  await page.click("#undo-button"); await settle(page);
  await page.click("#undo-button"); await settle(page);

  // This leg's camera for the later ones that travel the same way.
  leg = await openLeg(page, 0);
  await openLegPanel(leg, "Camera");
  await pickSegment(leg, "View of this leg", "overview");
  await settle(page);
  await leg.getByRole("button", { name: "Use this camera for the 2 later GPX legs too" }).click();
  await settle(page);
  await expect(page.locator("#status")).toContainText("2 later GPX legs have this camera now.");
  expect((await saveProject(page)).teams[0].legs.map((item: any) => item.camera)).toEqual(["overview", "overview", "overview"]);
  await expect(leg.getByRole("button", { name: "The 2 later GPX legs have this camera too" })).toHaveAttribute("aria-disabled", "true");
  await page.click("#undo-button");
  await settle(page);
  expect((await saveProject(page)).teams[0].legs.map((item: any) => item.camera)).toEqual(["overview", "auto", "auto"]);

  // A full trip: the menu says why there is no other stop.
  const full = JSON.parse(JSON.stringify(whole)), [team] = full.teams;
  for (let i = full.stops.length; i < 100; i += 1) {
    full.stops.push({ id: `x${i}`, name: `X${i}`, lat: 47.3 + i * 0.01, lng: 11.6 });
    team.stopIds.push(`x${i}`);
    team.legs.push({ mode: "line", duration: 1 });
  }
  await loadProject(page, full, 15000);
  leg = await openLeg(page, 0);
  await leg.getByRole("button", { name: "Make a stop on the track" }).click();
  await expect(page.locator(".popover")).toContainText("A trip can have up to 100 stops.");
  await expect(page.getByRole("menuitem", { name: /^Highest point/ })).toHaveCount(0);
});
