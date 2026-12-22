import { expect, test } from "../fixtures";
import { cameraSample, fixedLegs, frameJumps } from "../camera";
import { loadProject, openPreview, routeReady, saveProject, teamsOn } from "../helpers";

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const place = { look: "place", center: [48.5, 15.5], zoom: 8, pitch: 0, bearing: 0, name: "Wachau" };
const play = async (page: any) => { await openPreview(page); await page.click("#play-button"); };

// Camera detours (zoom on the marker) and circling a stop: what needs the marker's place on screen. The frames of the
// camera itself (hold, jumps, chase cam, parts) are checked in tests/unit/view/camera-detours.test.ts.
test("detours: zoom keeps the marker, circling keeps it put, chase cam, timeline band", async ({ app: page }) => {
  test.setTimeout(240_000);
  await page.locator("text=Start from the demo").click();
  await routeReady(page);
  const stops = fixedLegs(await saveProject(page), 6, 0);
  Object.assign(stops.video, { intro: 0, outro: 0, headline: "", subtitle: "", legCaption: false, progressBar: false });
  Object.assign(stops.video.camera, { zoom: 10, maxSpeed: 0, damping: 0, lookAhead: 0, offsetX: 0, offsetY: 0 });
  stops.video.traveler.smooth = 0;
  Object.assign(stops.video.view3d, { mode: "2d", turn: "fixed", terrain: false });
  const legs = stops.teams[0].legs;
  for (const l of legs) Object.assign(l, { easing: "linear", waits: [], keys: [], cameraStops: [] });
  const total = 6 * legs.length;
  const sample = (times: number[], t = total) => cameraSample(page, times, t);

  // "Zoom in for a moment": the camera zooms in about the marker, so the marker stays where the route camera has it.
  const bare = clone(stops);
  for (const l of bare.teams[0].legs) delete l.cameraStops;
  const zoomed = clone(stops);
  zoomed.teams[0].legs[0].cameraStops = [{ at: 0.6, hold: 2, flyIn: 1.5, flyOut: 1.5, view: { look: "marker", zoomBy: 2 } }];
  await loadProject(page, zoomed);
  await play(page);
  const ztimes = Array.from({ length: 22 }, (_, i) => 3.5 + 0.25 * i);
  const zf = await sample(ztimes);
  await page.click("#close-player");
  await loadProject(page, bare);
  await play(page);
  const zb = await sample(ztimes);
  await page.click("#close-player");
  let miss = 0, rise = -Infinity;
  zf.forEach((a, i) => { const b = zb[i]; rise = Math.max(rise, a.zoom - b.zoom); if (a.marker && b.marker) miss = Math.max(miss, Math.hypot(a.marker[0] - b.marker[0], a.marker[1] - b.marker[1])); });
  expect(Math.abs(rise - 2), `zoom +${rise.toFixed(2)}`).toBeLessThan(0.01);
  expect(miss, "marker off by px").toBeLessThan(1.5);

  // Circling the stop (orbit): on arrival at stop 2 (6 s; pause 10 s) the camera flies there in 0.5 s, turns over an 8 s hold
  // (6.5-14.5 s) and flies back. The bearing comes from start + turn * ease, never from a blend, so it can't flip.
  const orbit = async (turnBy: number, o: { hold?: number; pause?: number; times?: number[]; extra?: (p: any) => void } = {}) => {
    const { hold = 8, pause = 10, times = Array.from({ length: 146 }, (_, i) => 5.5 + 0.1 * i), extra } = o;
    const p = clone(stops);
    Object.assign(p.video.view3d, { mode: "free", pitch: 50, bearing: 0, turn: "fixed" });
    extra?.(p);
    p.teams[0].legs[0].hold = pause;
    p.teams[0].legs[0].cameraStops = [{ at: 1, hold, flyIn: 0.5, flyOut: 2, view: { look: "stop", turnBy } }];
    await loadProject(page, p);
    await play(page);
    const frames = await sample(times, total + pause);
    await page.click("#close-player");
    return { times, frames };
  };
  const circle = await orbit(90);
  const marks = circle.frames.filter((f, i) => i < circle.times.length - 1 && circle.times[i] > 6.55 && circle.times[i] < 14.45 && f.marker).map((f) => f.marker!);
  const spread = marks.length ? Math.max(...marks.map((m) => Math.hypot(m[0] - marks[0][0], m[1] - marks[0][1]))) : 999;
  expect(marks.length, `spread ${spread.toFixed(2)} px`).toBeGreaterThan(60);
  expect(spread, "the marker stays put in the frame").toBeLessThan(3);

  // The timeline band of the half circle shows the way back as it plays (4 s, though the stop says 2).
  const o180 = clone(stops);
  Object.assign(o180.video.view3d, { mode: "free", pitch: 50, bearing: 0, turn: "fixed" });
  Object.assign(o180.teams[0].legs[0], { hold: 10, cameraStops: [{ at: 1, hold: 8, flyIn: 0.5, flyOut: 2, view: { look: "stop", turnBy: 180 } }] });
  await loadProject(page, o180);
  const band = page.locator("#timeline .stop-mark").first();
  const style = (await band.getAttribute("style")) ?? "";
  const title = ((await band.getAttribute("aria-label")) ?? "").replace(/\u00a0/g, " ");
  expect(style).toContain("--out: 32.0%");
  expect(title).toContain("back in 4 s");
  expect(title).toContain("circles the stop 180°");

  // Chase cam, the marker low in the frame: the camera circles about the marker's place on screen, so the short flight
  // there doesn't pull the marker to the middle (0.05 s steps).
  const cts = Array.from({ length: 40 }, (_, i) => 5.5 + 0.05 * i);
  const chase = await orbit(90, { hold: 4, pause: 6, times: cts, extra: (p) => { Object.assign(p.video.view3d, { pitch: 60, turn: "route" }); p.video.camera.offsetY = 0.25; } });
  const onScreen = chase.frames.filter((f, i) => cts[i] >= 5.95 && cts[i] <= 7.0 && f.marker).map((f) => f.marker!);
  const slide = onScreen.length ? Math.max(...onScreen.map((m) => Math.hypot(m[0] - onScreen[0][0], m[1] - onScreen[0][1]))) : 999;
  expect(onScreen.length).toBeGreaterThan(15);
  expect(slide, "marker moved px").toBeLessThan(6);
  expect(frameJumps(chase.frames)).toEqual([]);
});

// Every team in view (race demo): cost only; the camera's behaviour is in tests/unit/view/camera-detours.test.ts.
test("detours: four stops keep scrubbing under three times as slow", async ({ app: page }) => {
  await teamsOn(page);
  await page.locator("text=Or start from the team race demo").click();
  await routeReady(page);
  const race = fixedLegs(await saveProject(page), 6, 0);
  Object.assign(race.video.camera, { zoom: 10, maxSpeed: 0 });
  Object.assign(race.video, { follow: "all", switches: [], intro: 0, outro: 0, news: "note" });
  const frameCost = async (project: unknown) => {
    await loadProject(page, project);
    await play(page);
    const cost = await page.evaluate((n) => {
      const s = document.querySelector("#scrubber") as HTMLInputElement; const t0 = performance.now();
      for (let i = 0; i < n; i++) { s.value = String(100 + i * 17); s.dispatchEvent(new Event("input")); }
      return performance.now() - t0;
    }, 40);
    await page.click("#close-player");
    return cost;
  };
  const four = clone(race);
  four.video.follow = race.teams[0].id;
  Object.assign(four.teams[0].legs[0], { easing: "linear", waits: [] });
  four.teams[0].legs[0].cameraStops = [0.2, 0.4, 0.6, 0.8].map((at, k) => ({ at, hold: 2, flyIn: 1.5, flyOut: 1.5, view: k % 2 ? place : { look: "marker", zoomBy: 2 } }));
  const none = clone(four);
  none.teams[0].legs[0].cameraStops = [];
  await frameCost(none);
  // CI runs another test alongside, which can stall either measurement: the cheapest of a few turns counts.
  let base = Infinity, withStops = Infinity;
  for (let turn = 0; turn < 3; turn++) {
    base = Math.min(base, await frameCost(none));
    withStops = Math.min(withStops, await frameCost(four));
  }
  expect(withStops, `${base.toFixed(0)} ms without, ${withStops.toFixed(0)} ms with four stops (40 frames)`).toBeLessThan(3 * base);
});
