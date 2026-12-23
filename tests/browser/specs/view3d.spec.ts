import { expect, test } from "../fixtures";
import { closePreview, exportTimeout, loadProject, openLeg, openPreview, routeReady, saveProject, scrubTo, setBound, settle, stageIdle, openLegPanel } from "../helpers";

// 3D: tilted and free views, angles in the video, turning with the route, per-leg angles, heights on terrain, flight arcs.
test("3D views, angles, turning, per-leg angle, smoothed heights, flight arcs", async ({ app: page }, info) => {
  test.setTimeout(240_000);
  await page.locator("text=Start from the demo").click();
  await routeReady(page);
  await page.click("#tab-style");
  const section = page.locator("details.view3d");
  expect(await section.evaluate((d: HTMLDetailsElement) => d.open)).toBe(false);
  await expect(section.locator("summary")).toContainText("2D");
  const readout = page.locator("#zoom-readout");
  expect((await readout.innerText()).split("·").length - 1).toBe(0);
  await section.locator("summary").click();
  await page.locator('input[name="view3d"][value="tilt"]').check({ force: true });
  // The map eases to the angle; without a GPU a frame can take a while, so wait for the readout.
  await expect(readout).toContainText("tilt 45°", { timeout: 8000 });
  await expect(readout).not.toContainText("turn");
  await expect(page.locator('input[data-bind="video.view3d.pitch"]')).toBeHidden();
  await expect(page.locator('input[data-bind="video.view3d.terrain"]')).toBeVisible();
  await page.locator('input[name="view3d"][value="free"]').check({ force: true });
  await expect(readout).toContainText("tilt 50°", { timeout: 8000 });
  await page.locator('input[data-bind="video.view3d.bearing"]').fill("30");
  await expect(readout).toContainText("turn 30°", { timeout: 8000 });
  await expect(readout).toContainText("tilt 50°");
  expect(await page.evaluate("document.documentElement.scrollHeight <= innerHeight")).toBe(true);

  // The video uses the angle; the opening tilts less. A still image with terrain finishes loading.
  await openPreview(page);
  await stageIdle(page, () => scrubTo(page, 0));
  const opening = await page.locator("#camera-zoom").innerText();
  await stageIdle(page, () => scrubTo(page, 400));
  const leg = await page.locator("#camera-zoom").innerText();
  expect(opening).toContain("tilt 40°");
  expect(leg).toContain("tilt 50°");
  expect(leg).toContain("turn 30°");
  const still = page.waitForEvent("download", { timeout: exportTimeout(2, 30, 0.9) });
  await page.click("#still-button");
  await (await still).saveAs(info.outputPath("3d-still.png"));
  await expect(page.locator("#export-status")).toContainText("Image saved");
  await closePreview(page);

  // Turn with the route: the camera faces the way the marker travels (Amsterdam → Berlin: east).
  await page.locator('input[name="view3d-turn"][value="route"]').check({ force: true });
  await openPreview(page);
  await stageIdle(page, () => scrubTo(page, 150));
  const east = await page.locator("#camera-zoom").innerText();
  await closePreview(page);
  const turned = east.includes("turn ") ? Number(east.split("turn ")[1].replace("°", "")) : 0;
  expect(turned, east).toBeGreaterThanOrEqual(60);
  expect(turned, east).toBeLessThanOrEqual(120);

  // Close in, the chase view turns with the road's general direction, not with every bend.
  await setBound(page, "video.camera.zoom", "12");
  await openPreview(page);
  const turns: number[] = await page.evaluate(() => {
    const scrubber = document.querySelector("#scrubber") as HTMLInputElement;
    const out: number[] = [];
    for (let v = 100; v <= 220; v++) {
      scrubber.value = String(v); scrubber.dispatchEvent(new Event("input"));
      const m = document.querySelector("#camera-zoom")!.textContent!.match(/turn (-?\d+)°/);
      out.push(m ? Number(m[1]) : 0);
    }
    return out;
  });
  await closePreview(page);
  const steps = turns.slice(1).map((b, i) => ((b - turns[i] + 540) % 360) - 180);
  const swings = steps.slice(1).filter((b, i) => steps[i] * b < 0 && Math.abs(steps[i]) >= 1 && Math.abs(b) >= 1).length;
  expect(Math.max(...steps.map(Math.abs)), "degrees per step").toBeLessThanOrEqual(3);
  expect(swings).toBe(0);
  await setBound(page, "video.camera.zoom", "6");
  await page.locator('input[name="view3d-turn"][value="fixed"]').check({ force: true });

  // A leg's own angle: shown on the map while the leg is open, edited by tilting the map.
  await page.click("#tab-route");
  await openLegPanel(await openLeg(page, 1), "Camera");
  await page.locator('select[aria-label="Camera angle of this leg"]').selectOption("own");
  const tilt = page.locator('input[aria-label="Tilt of this leg"]');
  await tilt.fill("20"); await tilt.blur();
  await expect(readout).toContainText("tilt 20°", { timeout: 8000 });
  await page.focus("#editor-map canvas");
  await page.keyboard.press("Shift+ArrowLeft");
  const legTurn = page.locator('input[aria-label="Turn of this leg"]');
  await expect(async () => { expect(await legTurn.inputValue()).not.toBe("30"); }).toPass({ timeout: 15000 });
  expect(await page.locator('input[data-bind="video.view3d.bearing"]').inputValue()).toBe("30");
  await page.keyboard.press("Escape");
  await expect(readout).toContainText("tilt 50°", { timeout: 8000 });
  await expect(readout).toContainText("turn 30°");
  await openPreview(page);
  await stageIdle(page, () => scrubTo(page, 400));
  await expect(page.locator("#camera-zoom")).toContainText("tilt 20°");
  await closePreview(page);

  // Heights on terrain: the camera glides over ridges instead of jumping with the ground under it.
  const heights = async (choice: string) => {
    await setBound(page, "video.camera.zoom", "11");
    await page.locator(`input[name="view3d-smoothing"][value="${choice}"]`).check({ force: true });
    await openPreview(page);
    const rows: [number, number, string | null][] = [];
    for (let v = 300; v <= 340; v += 2) {
      await stageIdle(page, () => scrubTo(page, v), 20000);
      const st = page.locator("#stage");
      rows.push([Number((await st.getAttribute("data-elevation")) ?? 0), Number((await st.getAttribute("data-clearance")) ?? 0), await st.getAttribute("data-moved")]);
    }
    await closePreview(page);
    return rows;
  };
  await page.click("#tab-style");
  await expect(page.locator('input[name="view3d-smoothing"][value="2"]')).toBeChecked();
  const ground = await heights("0");
  const smooth = await heights("2");
  const jump = (rows: typeof ground) => Math.max(...rows.slice(1).map((b, i) => Math.abs(b[0] - rows[i][0])));
  expect(jump(smooth), `smoothed ${jump(smooth)} m, ground ${jump(ground)} m`).toBeLessThan(0.4 * jump(ground));
  expect(Math.min(...smooth.map((r) => r[1]))).toBeGreaterThan(0);
  expect(smooth.every((r) => r[2] === "false")).toBe(true);
  await setBound(page, "video.camera.zoom", "6");

  // Flights fly in an arc in 3D: the plane is drawn above its place on the map.
  const trip = await saveProject(page);
  Object.assign(trip.teams[0].legs[0], { mode: "flight", track: null });
  Object.assign(trip.video.view3d, { mode: "tilt", terrain: false, arc: 0.15 });
  const planeLift = async (data: any, share = 0.5) => {
    await loadProject(page, data);
    await openPreview(page);
    const total = await page.evaluate(() => { const [a, b] = document.querySelector("#time")!.textContent!.split(" / ")[1].split(":"); return Number(a) * 60 + Number(b); });
    const mid = data.video.intro + data.teams[0].legs[0].duration * share;
    await stageIdle(page, () => scrubTo(page, Math.round((mid / total) * 1000)), 20000);
    const lift = Number((await page.locator("#stage").getAttribute("data-marker-lift")) ?? 0);
    const marker = (await page.locator("#stage").getAttribute("data-marker")) ?? "";
    await closePreview(page);
    return { lift, marker };
  };
  const high = await planeLift(trip);
  trip.video.view3d.arc = 0;
  const flat = await planeLift(trip);
  // On the globe the plane flies over the curved surface, and the app's own sums for it agree with where
  // the map draws the ground: as it takes off, away from the frame's middle (the whole leg in view).
  trip.video.view3d.arc = 0.15;
  trip.video.view = "globe";
  const globe = await planeLift(trip);
  trip.teams[0].legs[0].camera = "overview";
  const start = await planeLift(trip, 0.0005);
  const [gx, gy] = globe.marker.split(",").map(Number);
  expect(globe.lift, "px above its place on the globe").toBeGreaterThan(40);
  expect(Math.hypot(gx - 480, gy - 270), globe.marker).toBeLessThan(60);
  expect(Math.abs(start.lift), "px off the ground at take-off").toBeLessThan(1);
  expect(Math.hypot(Number(start.marker.split(",")[0]) - 480, Number(start.marker.split(",")[1]) - 270), start.marker).toBeGreaterThan(100);

  // The ending of a trip around the globe, frame by frame: out, then once around at one size, above the distance card.
  const world = structuredClone(trip);
  const places = [[52.5, 13.4], [35.7, 139.8], [37.8, -122.4], [52.5, 13.4]];
  world.stops = places.map(([lat, lng], i) => ({ ...trip.stops[0], id: `w${i}`, name: `W${i}`, lat, lng }));
  Object.assign(world.teams[0], { stopIds: world.stops.map((stop: any) => stop.id), legs: places.slice(1).map(() => ({ ...trip.teams[0].legs[0], camera: "auto", duration: 1, hold: 0, autoDuration: false })) });
  Object.assign(world.video, { intro: 1, outro: null, endHold: 0 });
  await loadProject(page, world);
  await openPreview(page);
  const ending = await page.evaluate(() => {
    const scrubber = document.querySelector("#scrubber") as HTMLInputElement, { dataset } = document.querySelector("#stage") as HTMLElement;
    return Array.from({ length: 201 }, (_, i) => {
      scrubber.value = String(400 + i * 3); scrubber.dispatchEvent(new Event("input"));
      return [...dataset.center!.split(","), dataset.zoom].map(Number);
    });
  });
  const spins = ending.slice(1).map(([, lng], i) => ((lng - ending[i][1] + 540) % 360) - 180);
  expect(Math.min(...spins), "never back").toBeGreaterThan(-0.01);
  expect(Math.max(...spins), "no jump over the date line").toBeLessThan(5);
  expect(spins.reduce((sum, step) => sum + step, 0)).toBeCloseTo(360, 0);
  expect(new Set(ending.slice(70).map(([lat, , zoom]) => `${lat} ${zoom}`)).size, "one height and size while it turns").toBe(1);
  await stageIdle(page, () => scrubTo(page, 1000), 20000);
  await expect(page.locator("#stage")).toHaveAttribute("data-moved", "false");
  const picture = (await page.locator("#stage").screenshot()).toString("base64");
  // Space at the left edge, in the globe's middle, and just above and beside the card, where the globe used to go on.
  const [space, globeMiddle, above] = await page.evaluate(async (data) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const g = new OffscreenCanvas(bmp.width, bmp.height).getContext("2d")!;
    g.drawImage(bmp, 0, 0);
    return [[20, 300], [480, 200], [480, 373]].map(([x, y]) => Array.from(g.getImageData((x / 960) * bmp.width, (y / 540) * bmp.height, 1, 1).data.slice(0, 3)));
  }, picture);
  const apart = (a: number[], b: number[]) => Math.max(...a.map((value, i) => Math.abs(value - b[i])));
  expect(apart(globeMiddle, space), `${globeMiddle} on ${space}`).toBeGreaterThan(40);
  expect(apart(above, space), `${above} on ${space}`).toBeLessThan(25);
  await closePreview(page);
  const [x, y] = high.marker.split(",").map(Number);
  expect(high.lift, "px above its place with an arc").toBeGreaterThan(40);
  expect(Math.abs(flat.lift)).toBeLessThan(2);
  expect(x).toBeGreaterThan(0); expect(x).toBeLessThan(960);
  expect(y).toBeGreaterThan(0); expect(y).toBeLessThan(540);

  await page.click("#tab-style");
  await page.locator('input[name="view3d"][value="2d"]').check({ force: true });
  await settle(page);
  await expect(readout).not.toContainText("·");
});
