import { expect, test } from "../fixtures";
import { closePreview, loadProject, openLeg, openPreview, saveProject, scrubTo, settle, stageIdle, stopMenu, threeStops, openLegPanel } from "../helpers";

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const at450 = (page: any) => stageIdle(page, () => scrubTo(page, 450));

/** The overlay's pixels around the marker: opaque ones under it and to its left (the shape's body sits above a pin's tip, right of a flag's pole). */
const below = (page: any) => page.evaluate(() => {
  const stage = document.querySelector("#stage") as HTMLElement, canvas = stage.querySelector("canvas.stage-overlay") as HTMLCanvasElement;
  const [mx, my] = stage.dataset.marker!.split(",").map(Number);
  const k = canvas.width / stage.clientWidth, ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const count = (x0: number, y0: number, x1: number, y1: number) => { const d = ctx.getImageData(Math.round(x0 * k), Math.round(y0 * k), Math.max(1, Math.round((x1 - x0) * k)), Math.max(1, Math.round((y1 - y0) * k))).data; let c = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 40) c++; return c; };
  return { below: count(mx - 30, my + 6, mx + 30, my + 40), left: count(mx - 60, my - 20, mx - 10, my + 4) };
});
/** Waits until the overlay shows the marker: under load the first frame can still lack its icon. */
const drawn = (page: any) => page.waitForFunction(() => {
  const stage = document.querySelector("#stage") as HTMLElement, canvas = stage.querySelector("canvas.stage-overlay") as HTMLCanvasElement | null;
  if (!stage.dataset.marker || !canvas) return false;
  const [mx, my] = stage.dataset.marker.split(",").map(Number), k = canvas.width / stage.clientWidth;
  const d = canvas.getContext("2d", { willReadFrequently: true })!.getImageData(Math.round((mx - 40) * k), Math.round((my - 60) * k), Math.round(80 * k), Math.round(110 * k)).data;
  let c = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 40) c++; return c > 100;
}, undefined, { timeout: 8000 }).catch(() => {});

// Marker shapes: the picker, where each shape stands on the map, the ring colour, the picture section.
test("shapes: the picker, where each shape stands, the picture section", async ({ app: page }) => {
  test.setTimeout(150_000);
  await threeStops(page);
  await page.click("#tab-video");
  const names = await page.locator("#marker-shapes .shape-button").evaluateAll((bs) => bs.map((b) => (b as HTMLElement).dataset.shape + (b.getAttribute("aria-checked") === "true" ? "*" : "")));
  expect(names).toEqual(["round*", "pin", "tile", "flag", "arrow", "dot", "float"]);
  await page.locator("#marker-shapes .shape-preview").first().waitFor({ state: "attached" });
  await expect(page.locator("#marker-shapes canvas")).toHaveCount(7);
  const measure = async (shape: string | null) => {
    if (shape) await page.locator(`#marker-shapes [data-shape=${shape}]`).click();
    await openPreview(page);
    await at450(page); await drawn(page);
    const m = await below(page);
    return m;
  };
  const round = await measure(null);
  await closePreview(page);
  const pin = await measure("pin");
  expect(round.below, `round ${round.below}, pin ${pin.below}`).toBeGreaterThan(150);
  expect(pin.below).toBeLessThan(25);
  await closePreview(page);
  const flag = await measure("flag");
  expect(flag.left, `round ${round.left}, flag ${flag.left}`).toBeLessThan(25);
  expect(round.left).toBeGreaterThan(80);
  await closePreview(page);
  // Float hovers; a flat view keeps it round.
  await page.locator("#marker-shapes [data-shape=float]").click();
  expect(((await page.innerText("#status")) + (await page.innerText("#marker-shape-hint"))).toLowerCase()).toContain("tilted");
  await openPreview(page);
  await at450(page); await drawn(page);
  const flatFloat = await below(page);
  expect(Math.abs(flatFloat.below - round.below), `round ${round.below}, float ${flatFloat.below}`).toBeLessThan(40);
  await closePreview(page);
  // A leg can have its own shape; the video's stays for the others.
  await page.locator("#marker-shapes [data-shape=round]").click();
  await page.click("#tab-route");
  await page.locator("#itinerary .leg").first().click();
  await openLegPanel(page.locator("#itinerary .leg").first());
  await expect(page.locator("#itinerary .leg").first().locator("select").filter({ has: page.locator("option", { hasText: "Video (Round)" }) })).toHaveCount(1);
  // A team with a picture: the ring switch and the picture section appear.
  await page.click("#tab-video");
  await expect(page.locator("#marker-ring-field")).toBeHidden();
  await page.locator("#marker-shapes [data-shape=round]").click();
  const data = await saveProject(page);
  data.teams[0].image = await page.evaluate(() => {
    const c = document.createElement("canvas"); c.width = c.height = 128; const g = c.getContext("2d")!;
    const sky = g.createLinearGradient(0, 0, 0, 128); sky.addColorStop(0, "#5aa0ff"); sky.addColorStop(1, "#bfe0ff"); g.fillStyle = sky; g.fillRect(0, 0, 128, 128);
    g.fillStyle = "#f4f4f4"; g.beginPath(); g.moveTo(10, 120); g.lineTo(64, 20); g.lineTo(118, 120); g.closePath(); g.fill();
    g.fillStyle = "#e4572e"; g.fillRect(0, 100, 128, 28); return c.toDataURL("image/png");
  });
  data.video.view3d.mode = "tilt";
  await loadProject(page, data);
  await page.click("#tab-video");
  await expect(page.locator("#marker-ring-field")).toBeVisible();
  await expect(page.locator("#marker-ring")).toBeChecked();
  // The picture section: zoom and move which part of the picture shows.
  await page.click("#tab-route");
  const settings = page.locator("#team-settings");
  if (!(await settings.evaluate((e: HTMLDetailsElement) => e.open))) await settings.locator("summary").first().click();
  const section = settings.locator(".crop-section");
  await expect(section).toHaveCount(1);
  await section.locator("summary").click();
  const preview = () => section.locator("canvas.crop-preview").evaluate((c) => (c as HTMLCanvasElement).toDataURL());
  await section.locator("button", { hasText: "Reset" }).click(); await settle(page);
  const before = await preview();
  await section.locator("input[type=range]").evaluate((e: HTMLInputElement) => { e.value = "2"; e.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(page);
  const zoomed = await preview();
  await section.locator('button[aria-label="Move the picture left"]').click(); await settle(page);
  const moved = await preview();
  await section.locator("button", { hasText: "Reset" }).click(); await settle(page);
  expect(zoomed, "zooming changes the part shown").not.toBe(before);
  expect(moved, "moving changes it").not.toBe(zoomed);
  expect(await preview(), "Reset brings it back").toBe(before);
});

// Arrow, pulsing Dot, shape per team, the marker's fine-tuning, old files, perspective, "from this leg on".
test("shapes: arrow, dot, team shape, fine-tuning, old files, from this leg on", async ({ app: page }) => {
  test.setTimeout(240_000);
  await threeStops(page);
  await page.click("#tab-video");
  const scrub = (value: number, wait = 3000) => stageIdle(page, () => scrubTo(page, value), wait);
  /** The marker's point, the middle of the opaque pixels around it, and how many sit right at the point. */
  const ink = () => page.evaluate(() => {
    const stage = document.querySelector("#stage") as HTMLElement, canvas = stage.querySelector("canvas.stage-overlay") as HTMLCanvasElement;
    const [mx, my] = stage.dataset.marker!.split(",").map(Number);
    const k = canvas.width / stage.clientWidth, g = canvas.getContext("2d", { willReadFrequently: true })!;
    const R = 60, x0 = Math.round((mx - R) * k), y0 = Math.round((my - R) * k), w = Math.round(2 * R * k);
    const d = g.getImageData(x0, y0, w, w).data; let sx = 0, sy = 0, n = 0, near = 0, faint = 0;
    for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) faint += d[(j * w + i) * 4 + 3] / 255;
    for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) if (d[(j * w + i) * 4 + 3] > 120) { const x = (x0 + i) / k, y = (y0 + j) / k; sx += x; sy += y; n++; if (Math.hypot(x - mx, y - my) < 4) near++; }
    return { mx, my, cx: n ? sx / n : mx, cy: n ? sy / n : my, n, near, faint, icon: stage.dataset.markerIcon!, pulse: stage.dataset.pulse! };
  });
  const center = async () => ((await page.locator("#stage").getAttribute("data-center")) ?? "").split(",").map(Number);
  const heading = (icon: string) => Number(icon.split(":h").at(-1));
  const diff = (x: number, y: number) => Math.abs((((x - y + 180) % 360) + 360) % 360 - 180);
  // "Arrow turns" shows in the fine-tuning only while an arrow is used, and is steady in a new trip.
  const turns = page.locator("#marker-steady");
  const tuning = page.locator("#marker-fine > summary");
  await tuning.click();
  await expect(turns).toBeHidden();
  await page.locator("#marker-shapes [data-shape=arrow]").click();
  await expect(turns).toHaveValue("0.5");
  await turns.selectOption("0");
  await expect(tuning).toContainText("arrow follows every bend");
  expect((await saveProject(page)).video.traveler.steady).toBe(0);
  await turns.selectOption("0.5");
  await tuning.click();
  await openPreview(page);
  const results: number[][] = [];
  for (const value of [300, 700]) {
    await scrub(value - 8); const a = await center();
    await scrub(value + 8); const b = await ink(); const c = await center();
    const lat = (a[0] * Math.PI) / 180;
    const travel = (Math.atan2((c[1] - a[1]) * Math.cos(lat), c[0] - a[0]) * 180) / Math.PI;
    const h = heading(b.icon);
    const body = (Math.atan2(b.cy - b.my, b.cx - b.mx) * 180) / Math.PI; // screen angle, 0 = right, 90 = down
    results.push([Math.round(diff(h, travel)), Math.round(diff(body, h + 90)), b.near]);
  }
  expect(results.every(([h, body, near]) => h < 25 && body < 25 && near > 0), JSON.stringify(results)).toBe(true);
  // Turning the camera turns the arrow on screen with the route.
  const heads: number[] = [];
  for (const bearing of [0, 90]) {
    await closePreview(page);
    const data = await saveProject(page);
    Object.assign(data.video.view3d, { mode: "free", pitch: 0, bearing, turn: "fixed", terrain: false });
    await loadProject(page, data);
    await openPreview(page);
    await scrub(296); // the first frames after loading still settle the new view; read the second scrub's frame
    await scrub(300);
    heads.push(heading((await ink()).icon));
  }
  expect(Math.abs((((heads[0] - heads[1]) % 360) + 360) % 360 - 90), String(heads)).toBeLessThanOrEqual(6);
  await closePreview(page);
  // Dot: a ring pulses from it, in time with the video.
  await page.locator("#marker-shapes [data-shape=dot]").click();
  await expect(page.locator("#marker-pulse-field")).toBeVisible();
  await expect(page.locator("#marker-pulse-field input")).toBeChecked();
  await openPreview(page);
  await scrub(450); const on1 = await ink();
  await scrub(460); const on2 = await ink();
  await closePreview(page);
  await page.locator("#marker-pulse-field input").uncheck();
  await openPreview(page);
  await scrub(450); const off1 = await ink();
  await closePreview(page);
  expect(on1.pulse).not.toBe("");
  expect(on2.pulse).not.toBe("");
  expect(on1.pulse).not.toBe(on2.pulse);
  expect(off1.pulse).toBe("");
  expect(on1.faint, `ink ${on1.faint} vs ${off1.faint}`).toBeGreaterThan(off1.faint + 20);
  await page.locator("#marker-pulse-field input").check();
  // Shape per team: the team's own beats the video's, a leg's own beats the team's.
  await page.locator("#marker-shapes [data-shape=round]").click();
  await page.click("#tab-route");
  const settings = page.locator("#team-settings");
  if (!(await settings.evaluate((e: HTMLDetailsElement) => e.open))) await settings.locator("summary").first().click();
  let teamShape = settings.locator("select.team-shape");
  await expect(teamShape).toHaveCount(1);
  expect(await teamShape.locator("option").first().textContent()).toContain("Video (Round)");
  await teamShape.selectOption("pin"); await settle(page);
  await openPreview(page); await scrub(300);
  const teamIcon = (await ink()).icon;
  await closePreview(page);
  let leg = await openLeg(page, 0);
  await openLegPanel(leg);
  const legShape = leg.locator("select").filter({ has: page.locator("option", { hasText: "Team (Pin)" }) });
  await expect(legShape).toHaveCount(1);
  await legShape.selectOption("flag"); await settle(page);
  await openPreview(page); await scrub(150);
  const legIcon = (await ink()).icon; await scrub(800); const laterIcon = (await ink()).icon;
  await closePreview(page);
  expect(teamIcon).toContain("|pin:");
  expect(legIcon).toContain("|flag:");
  expect(laterIcon).toContain("|pin:");
  await legShape.selectOption("auto");
  if (!(await settings.evaluate((e: HTMLDetailsElement) => e.open))) await settings.locator("summary").first().click(); // opening a leg may fold the team settings
  teamShape = page.locator("#team-settings select.team-shape"); await teamShape.selectOption("auto");
  // The marker's fine-tuning: every control changes the picture; Reset brings it back.
  const mark = page.locator("#team-settings .mark-input");
  await mark.fill("🦊"); await mark.press("Enter"); await settle(page);
  await page.click("#tab-video");
  const fine = page.locator("#marker-fine");
  expect(await fine.evaluate((e: HTMLDetailsElement) => e.open)).toBe(false);
  await expect(fine.locator("summary")).toContainText("Standard");
  await fine.locator("summary").click();
  const preview = () => page.locator("#marker-fine-preview canvas").evaluate((c) => (c as HTMLCanvasElement).toDataURL());
  const bind = (key: string, value: string | number) => page.evaluate(([k, v]) => { const e = document.querySelector(`[data-bind="video.traveler.${k}"]`) as HTMLInputElement; e.value = String(v); e.dispatchEvent(new Event("change", { bubbles: true })); }, [key, value]);
  const base = await preview();
  const seen: Record<string, string> = {};
  for (const [key, value, reset] of [["border", "1.8", 1], ["icon", "0.7", 1], ["iconX", "0.6", 0], ["iconY", "-0.6", 0], ["badge", "tl", "auto"], ["badgeSize", "1.5", 1]] as const) {
    await bind(key, value);
    seen[key] = await preview();
    await bind(key, reset);
  }
  expect(Object.values(seen).every((v) => v !== base), "each control changes the marker").toBe(true);
  expect(new Set(Object.values(seen)).size).toBe(6);
  await bind("badge", "auto");
  await page.locator("#marker-shapes [data-shape=round]").click();
  await bind("border", "1.6"); await bind("shadowOpacity", "0.5");
  await expect(fine.locator("summary")).toContainText("Custom");
  await page.click("#marker-fine-reset"); await settle(page);
  const saved = (await saveProject(page)).video.traveler;
  expect(await preview()).toBe(base);
  expect(saved.border).toBe(1);
  expect(saved.shadowOpacity).toBe(0.26);
  await expect(fine.locator("summary")).toContainText("Standard");
  // A shape that changes between two legs: neither look is drawn at the other's size on the way (a round marker grew to twice its size).
  const changing = await saveProject(page);
  const [round, arrow] = changing.teams[0].legs;
  Object.assign(round, { markerShape: "round", hold: 0, duration: 4, autoDuration: false });
  Object.assign(arrow, { markerShape: "arrow", hold: 0, duration: 4, autoDuration: false });
  await loadProject(page, changing);
  await openPreview(page);
  const length = await page.locator("#scrubber").evaluate((e: HTMLInputElement) => { const [m, s] = document.querySelector("#time")!.textContent!.split(" / ")[1].split(":"); e.step = "any"; return Number(m) * 60 + Number(s); });
  const inks: number[] = [];
  for (const after of [-0.1, 0.02, 0.1, 0.2, 0.3, 0.4, 0.48, 0.6]) { await scrub(((changing.video.intro + 4 + after) / length) * 1000); inks.push((await ink()).n); }
  await closePreview(page);
  expect(Math.max(...inks), `the marker's pixels while it changes: ${inks}`).toBeLessThan(1.4 * Math.max(inks[0], inks.at(-1)!));
  // Old files: no shape, ring or fine values: the round marker from before, without a style key.
  const old = await saveProject(page);
  old.video.traveler = { show: true, size: 1 };
  for (const team of old.teams) { delete team.markerShape; delete team.imageCrop; for (const l of team.legs) delete l.markerShape; }
  await loadProject(page, old);
  await openPreview(page); await scrub(300);
  const oldIcon = (await ink()).icon;
  await closePreview(page);
  const again = await saveProject(page);
  const t = again.video.traveler;
  // Perspective: tilted, with the marker low in the frame (closer), its size follows the view when asked.
  const sized = await saveProject(page);
  sized.video.view3d.mode = "tilt";
  Object.assign(sized.video.camera, { offsetY: 0.3, mode: "follow", lookAhead: 0 });
  const sizeAt = async (on: boolean) => {
    sized.video.traveler.perspective = on;
    await loadProject(page, sized);
    await page.click("#tab-video");
    const checked = await page.locator('input[data-bind="video.traveler.perspective"]').isChecked();
    await openPreview(page); await scrub(300);
    const value = Number(await page.locator("#stage").getAttribute("data-marker-size"));
    await closePreview(page);
    return { value, checked };
  };
  const flat = await sizeAt(false), near = await sizeAt(true);
  expect(flat.checked).toBe(false);
  expect(near.checked).toBe(true);
  expect(near.value, `${flat.value} vs ${near.value}`).toBeGreaterThan(flat.value * 1.08);
  expect(oldIcon.split("|")).toHaveLength(4);
  expect(t).toMatchObject({ shape: "round", ring: "classic", pulse: false, badge: "auto", steady: 0 });
  expect(again.teams[0].markerShape).toBe("auto");
  // "From this leg on": a leg's shape for it and every later leg, in one undo step.
  const four = await saveProject(page);
  const team = four.teams[0];
  const last = four.stops.find((x: any) => x.id === team.stopIds.at(-1));
  const extra = { ...last, id: "extra-stop", name: "Extra", lat: last.lat + 0.05, lng: last.lng + 0.05 };
  four.stops.push(extra); team.stopIds.push(extra.id); team.legs.push(clone(team.legs.at(-1)));
  for (const l of team.legs) l.markerShape = "auto";
  await loadProject(page, four);
  await page.click("#tab-route");
  const shapeFrom = async (i: number) => {
    const l = await openLeg(page, i);
    await openLegPanel(l);
    return l.locator(".shape-from-field");
  };
  const shapesNow = async () => (await saveProject(page)).teams[0].legs.map((l: any) => l.markerShape);
  let field = await shapeFrom(1);
  await field.locator("select").selectOption("pin"); await settle(page);
  const button = field.locator("button.shape-from");
  await expect(button).toHaveText("Use for this and all later legs");
  await expect(button).toHaveAttribute("title", /Later legs keep this shape/);
  await button.click(); await settle(page);
  expect(await shapesNow()).toEqual(["auto", "pin", "pin"]);
  await page.click("#undo-button"); await settle(page);
  expect(await shapesNow()).toEqual(["auto", "pin", "auto"]);
  await expect((await shapeFrom(2)).locator("button.shape-from")).toHaveCount(0);
  expect(await page.locator(".leg").nth(2).locator(".leg-details select:has(option[value=pin])").count()).toBeGreaterThanOrEqual(1);
  // From the middle of a run (stop 2 is a bend point): the run's earlier part changes too.
  await stopMenu(page, 1, "Hide marker"); await settle(page);
  field = await shapeFrom(1);
  await field.locator("select").selectOption("flag");
  await field.locator("button.shape-from").click(); await settle(page);
  expect(await shapesNow()).toEqual(["flag", "flag", "flag"]);
  field = await shapeFrom(1);
  await field.locator("select").selectOption("auto");
  await expect(field.locator("button.shape-from")).toHaveText("Video setting for this and later legs");
  await field.locator("button.shape-from").click(); await settle(page);
  expect(await shapesNow()).toEqual(["auto", "auto", "auto"]);
});
