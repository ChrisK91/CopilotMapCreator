import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "../fixtures";
import { fixedLegs } from "../camera";
import { loadProject, openLeg, openPreview, routeReady, saveProject, scrubTo, stageIdle, teamsOn } from "../helpers";

const contract = (name: string) => JSON.parse(readFileSync(fileURLToPath(new URL(`../../fixtures/contract/${name}`, import.meta.url)), "utf8"));

// Video camera: every team in view, damping, marker path, the preview contract.
test("every team in view: the leg and the Video tab say which settings count", async ({ app: page }) => {
  await teamsOn(page);
  await page.locator("text=Or start from the team race demo").click();
  await routeReady(page);
  const data = fixedLegs(await saveProject(page));
  Object.assign(data.video, { intro: 0, outro: 0, follow: "all" });
  Object.assign(data.video.camera, { zoom: 10, maxSpeed: 0 });
  Object.assign(data.teams[0].legs[0], { hold: 3, shot: { kind: "area", name: "Mallorca", bounds: [39.3, 2.3, 39.95, 3.5] } });
  await loadProject(page, data);
  await page.click("#tab-route");
  const leg = await openLeg(page, 0);
  if (!(await leg.locator(".leg-details").isVisible())) await leg.locator(".leg-more > summary").click();
  await expect(leg).toContainText("keeps every team in view");
  await page.click("#tab-video");
  await expect(page.locator("#follow-hint")).toBeVisible();
});

test("damping, marker path and the preview contract", async ({ app: page }) => {
  test.setTimeout(180_000);
  await page.locator("text=Start from the demo").click();
  await routeReady(page);
  const data = await saveProject(page);
  const team = data.teams[0];
  team.stopIds = team.stopIds.slice(0, 2);
  const a = data.stops.find((s: any) => s.id === team.stopIds[0]), b = data.stops.find((s: any) => s.id === team.stopIds[1]);
  Object.assign(a, { lat: 47.0, lng: 11.0 }); Object.assign(b, { lat: 47.3, lng: 11.0 });
  // A road that swings 2 km left and right every 1.5 km.
  const track = Array.from({ length: 401 }, (_, i) => [47.0 + (i * 0.3) / 400, 11.0 + 0.027 * Math.sin((i / 400) * 2 * Math.PI * 22)]);
  const leg = team.legs[0];
  team.legs = [leg];
  Object.assign(leg, { mode: "gpx", track, duration: 20, autoDuration: false, hold: 0, camera: "auto", zoom: null, keys: [], zoomEnd: null, shot: null, event: "" });
  Object.assign(data.video, { intro: 0, outro: 0 });
  Object.assign(data.video.camera, { mode: "follow", zoom: 12, lookAhead: 0, offsetX: 0, offsetY: 0, maxSpeed: 0, damping: 2.5 });
  await loadProject(page, data);
  await page.click("#tab-video");
  const section = page.locator("#camera-section");
  if (!(await section.evaluate((d: HTMLDetailsElement) => d.open))) await section.locator("summary").click();
  await expect(page.locator('[data-summary="camera"]')).toContainText("very steady");

  // Marker path: on the serpentine the marker rounds off the bends, and still stops exactly on the stops.
  const wiggly = Array.from({ length: 401 }, (_, i) => [47.0 + (i * 0.3) / 400, 11.0 + 0.0027 * Math.sin((i / 400) * 2 * Math.PI * 22)]);
  const swung = data.teams[0].legs[0].track;
  data.teams[0].legs[0].track = wiggly;
  const markerPath = async (smooth: number) => {
    data.video.traveler.smooth = smooth;
    data.video.camera.damping = 2.5;
    await loadProject(page, data);
    await openPreview(page); await page.click("#play-button");
    const markerAt = async (k: number): Promise<[number, number]> => {
      await stageIdle(page, () => scrubTo(page, k));
      const [x, y] = ((await page.locator("#stage").getAttribute("data-marker")) ?? "").split(",").map(Number);
      return [x, y];
    };
    const xs: number[] = [];
    for (let k = 300; k < 400; k += 2) xs.push((await markerAt(k))[0]);
    const end = await markerAt(1000);
    await page.click("#close-player");
    return { range: Math.max(...xs) - Math.min(...xs), end };
  };
  const exact = await markerPath(0);
  const smooth = await markerPath(70);
  expect(smooth.range, `sideways swing ${exact.range.toFixed(0)} px exact, ${smooth.range.toFixed(0)} px very smooth`).toBeLessThan(exact.range * 0.6);
  expect(Math.abs(exact.end[0] - smooth.end[0])).toBeLessThan(1.5);
  expect(Math.abs(exact.end[1] - smooth.end[1])).toBeLessThan(1.5);
  await page.click("#tab-video");
  const route = page.locator("#route-section");
  if (!(await route.evaluate((d: HTMLDetailsElement) => d.open))) await route.locator("summary").click();
  await expect(page.locator('[data-summary="route"]')).toContainText("marker very smooth");
  data.teams[0].legs[0].track = swung;

  // The preview contract: the stage shows the camera describeFrame gives (tests/unit/view/contract.test.ts
  // checks describeFrame against the same golden file).
  await loadProject(page, contract("project.json"));
  const golden = contract("golden.json");
  await openPreview(page); await page.click("#play-button");
  const off: unknown[] = [];
  for (const g of golden) {
    await stageIdle(page, () => scrubTo(page, g.position));
    const st = page.locator("#stage");
    const [lat, lng] = ((await st.getAttribute("data-center")) ?? "").split(",").map(Number);
    const [zoom, bearing, pitch] = await Promise.all(["data-zoom", "data-bearing", "data-pitch"].map(async (k) => Number(await st.getAttribute(k))));
    if (Math.abs(zoom - g.zoom) > 2e-3 || Math.abs(lat - g.center[0]) > 1e-4 || Math.abs(lng - g.center[1]) > 1e-4 || Math.abs(bearing - g.bearing) > 0.1 || Math.abs(pitch - g.pitch) > 0.1) off.push([g.position, [zoom, lat, lng, bearing, pitch], g]);
  }
  await page.click("#close-player");
  expect(off.slice(0, 2), "the stage shows the camera describeFrame gives").toEqual([]);
});
