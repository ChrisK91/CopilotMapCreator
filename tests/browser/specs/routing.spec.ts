import { DEMO_PATHS, expect, test } from "../fixtures";
import { closePreview, legMode, setMode, settle, statusSays, stopMenu, threeStops } from "../helpers";

// Modes, rail snapping and splitting, request reuse, failures and retries.
test("modes, rail snapping, reuse, reload, splitting a long rail leg, failures and retries", async ({ app: page, fakes }) => {
  const routing = () => fakes.requests.filter((u) => u.includes("brouter") || u.includes("route/v1") || u.includes("overpass")).length;
  const noWarning = () => expect(page.locator("#itinerary .hint-warn")).toHaveCount(0);
  await threeStops(page);
  await setMode(page, 1, "Rail");
  await settle(page);
  await statusSays(page, "Route ready");
  expect(await legMode(page, 1)).toBe("Rail");
  const lastBrouter = fakes.requests.filter((u) => u.includes("brouter")).at(-1)!;
  expect(fakes.requests.some((u) => u.includes("overpass")), "rail stops snap to nearby stations first").toBe(true);
  expect(lastBrouter).toContain("16.383");
  expect(lastBrouter).toContain("profile=rail");

  // Switching modes back and forth reuses routed legs.
  const before = fakes.requests.length;
  await setMode(page, 1, "Road");
  await settle(page);
  await statusSays(page, "Route ready");
  await setMode(page, 1, "Rail");
  await settle(page);
  await statusSays(page, "Route ready");
  expect(fakes.requests.length - before, "new requests").toBe(0);
  await noWarning();

  // Routed legs are kept in the browser: after a reload the same trip needs no routing request.
  await settle(page);
  const asked = routing();
  await page.reload();
  await page.locator("#editor-map canvas").waitFor({ state: "attached" });
  await page.waitForFunction("document.querySelectorAll('.leg').length == 2 && !document.querySelector('.leg-flag.is-busy')", undefined, { timeout: 10000 });
  await settle(page);
  expect(routing() - asked, "Routed legs are kept in the browser: a reload asks no router").toBe(0);
  await noWarning();

  // A rail leg the server can't route in one go is split at a station in the middle; a busy server cuts the first search short.
  fakes.rail.km = 150;
  fakes.rail.flaky = 1;
  const mark = fakes.requests.length;
  await setMode(page, 0, "Rail");
  await settle(page);
  await page.waitForFunction("document.querySelector('#status').textContent.includes('Route ready') || document.querySelector('#status').textContent.includes('failed')", undefined, { timeout: 30000 });
  const brouter = fakes.requests.slice(mark).filter((u) => u.includes("brouter"));
  await noWarning();
  expect(brouter.length, "BRouter requests").toBeGreaterThanOrEqual(4);
  expect(brouter[0]).toBe(brouter[1]); // retried
  expect(await page.innerText("#status")).toContain("Route ready");
  fakes.rail.km = null;
  await setMode(page, 0, "Road");
  await statusSays(page, "Route ready");

  await stopMenu(page, 1, "Hide marker");
  expect(await page.locator(".stop").nth(1).getAttribute("class")).toContain("stop-hidden");
  await stopMenu(page, 1, "Show marker");

  // Failed routing falls back to a straight line with a note, and the leg row and the trip check flag it.
  fakes.failRoutes.add("routed-foot"); // walking routes are not cached yet, so this request fails
  await setMode(page, 1, "Walk");
  await page.locator("#itinerary .hint-warn").waitFor({ timeout: 30000 });
  expect(await page.innerText("#itinerary .hint-warn")).toContain("straight line");
  expect(await page.innerText("#status")).toContain("Trying again");
  const flag = page.locator(".leg").nth(1).locator(".leg-flag");
  await expect(flag).toContainText("straight");
  // A second attempt is still to come: the preview says so, and Export waits for the route.
  await page.click("#preview-button");
  await expect(page.locator("#export-status")).toContainText("Still routing 1 leg");
  await page.click("#export-button");
  await expect(page.locator("#export-status")).toContainText("Waiting for the route");
  await page.click("#export-button");
  await expect(page.locator("#export-button")).toHaveText("Export MP4");
  await closePreview(page);
  await expect(page.locator("#trip-check.is-warn")).toBeVisible();
  await expect(flag.locator("svg.icon")).toHaveCount(1);
  expect(await flag.innerText()).not.toContain("⚠");
  await page.click("#trip-check");
  await expect(page.locator(".popover")).toContainText("Prague → Vienna is a straight line");
  await page.keyboard.press("Escape");
  fakes.failRoutes.delete("routed-foot");
  await page.locator("#itinerary .hint-warn [data-retry]").click(); // “Try again” routes the failed leg
  await statusSays(page, "Route ready", 15000);
  await noWarning();
  fakes.failRoutes.add("routed-foot");
  await setMode(page, 1, "Rail");
  await statusSays(page, "Route ready", 15000);
  fakes.failRoutes.clear();
  await setMode(page, 1, "Rail");
  await settle(page);
  await statusSays(page, "Route ready");
});

// The demo's routes come with the app, so a first visit asks no routing server.
test("the demo trips are routed without asking any server", async ({ app: page, fakes }) => {
  await page.context().unroute(DEMO_PATHS);
  await page.locator("text=Start from the demo").click();
  await statusSays(page, "Route ready");
  await expect(page.locator(".leg")).toHaveCount(4);
  expect(fakes.requests.filter((u) => u.includes("brouter") || u.includes("route/v1") || u.includes("overpass"))).toEqual([]);
});
