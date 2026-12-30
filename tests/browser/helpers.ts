import { png } from "./fakes/dem";
import { execFileSync } from "node:child_process";
import type { Locator, Page } from "@playwright/test";

// The waits below are for signals in the page. Their deadlines stretch like the config's own on a slow
// machine (E2E_SLOW, set in CI), or a busy runner fails a test that was only slow.
const slow = Number(process.env.E2E_SLOW ?? 1);

/** Waits until the page has nothing left to do: no routing or search under way, no debounce before an undo step
 *  (`<html data-pending>` is 0), the chip over the map hidden, and two animation frames painted. */
export async function settle(page: Page, timeout = 5000) {
  await page.waitForFunction("(document.documentElement.dataset.pending || '0') === '0' && (document.querySelector('#map-busy')?.hidden ?? true)", undefined, { timeout: timeout * slow }).catch(() => {});
  await page.evaluate("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))");
}

/** Waits for "Route ready" in the status line (the fake routers answer at once). */
export const routeReady = (page: Page, timeout = 8000) => page.waitForFunction("document.querySelector('#status').textContent.includes('Route ready')", undefined, { timeout: timeout * slow });

/** Turns the teams switch on in the ⋯ menu. */
export async function teamsOn(page: Page) {
  await page.click("#menu summary");
  await page.locator("#teams-switch").check({ force: true });
  if (await page.evaluate("document.querySelector('#menu').open")) await page.click("#menu summary");
}

/** Starts a new project from the menu (the empty start screen). */
export async function newProject(page: Page) {
  await page.click("#menu summary");
  await page.click("#new-project");
  await settle(page);
}

export const openPreview = async (page: Page) => {
  const before = (await page.locator("#scrubber").getAttribute("data-time")) ?? "";
  await page.click("#preview-button");
  await page.waitForFunction((b) => (document.querySelector("#scrubber") as HTMLElement).dataset.time !== b, before, { timeout: 5000 * slow }).catch(() => {});
};

/** From the video back to the map: *Map* in the dock, or × in a phone's preview. */
export const closePreview = async (page: Page) => {
  const close = page.locator("#close-player");
  if (await close.isVisible()) await close.click();
  else await page.locator("#view-map").check({ force: true });
};

/** A window in which the preview covers the editor, as on a phone: there an item picked on the bar has its card (`#phone-card`) under it. */
export const COVERED = { width: 760, height: 900 };
export const COMPUTER = { width: 1440, height: 900 };

/** Opens "Add at …" under the map or the video (where the preview covers the editor: "Add") and returns its menu; with `name`, picks that entry. */
export async function addHere(page: Page, name?: string | RegExp) {
  const menu = page.locator(".popover-add");
  if (!(await menu.count())) await page.click("#add-button");
  if (name) await menu.getByRole("menuitem", { name }).click();
  return menu;
}

/** Opens leg `i` in the list (a click on a leg that is open would close it) and returns it. */
export async function openLeg(page: Page, i: number) {
  const leg = page.locator(".leg").nth(i);
  if (!((await leg.getAttribute("class")) ?? "").includes("is-open")) await leg.locator(".leg-summary").click();
  return leg;
}

/**
 * Opens a leg's settings drawer (the "All settings" button) and, with `tab`, its tab: Look, Camera, Timing or
 * Teams. Without a tab it stays on the one the drawer shows. Returns the drawer's details (`.leg-details`).
 */
export async function openLegPanel(leg: Locator, tab?: string) {
  const details = leg.locator(".leg-details");
  if (!(await details.isVisible())) await leg.locator(".leg-more-button").click();
  if (tab) await leg.locator(`.drawer-tab[data-tab="${tab}"]`).click();
  return details;
}

/** Picks a choice of a segmented control in the drawer, by its group's name and the choice's value. */
export const pickSegment = (scope: Locator, label: string, value: string) =>
  scope.locator(`[role=radiogroup][aria-label="${label}"] input[value="${value}"]`).check({ force: true });
/** The value a segmented control shows. */
export const segmentValue = (scope: Locator, label: string) => scope.locator(`[role=radiogroup][aria-label="${label}"] input:checked`);
/** Opens card `k` of a group of cards (`.camera-moves`, `.camera-stops`, `.leg-waits`), if there is one and it is closed. */
export async function openItemCard(group: Locator, k = 0) {
  const card = group.locator(".item-card > details").nth(k);
  if ((await card.count()) && !(await card.evaluate((d: HTMLDetailsElement) => d.open))) await card.locator(":scope > summary").click();
}

/** Sets a data-bind input that may sit in a closed section. */
export const setBound = (page: Page, key: string, value: string | number) =>
  page.evaluate(([k, v]) => { const e = document.querySelector(`[data-bind="${k}"]`) as HTMLInputElement; e.value = v; e.dispatchEvent(new Event("change", { bubbles: true })); }, [key, String(value)]);

/**
 * Runs an action that redraws the video frame and waits until that frame has finished drawing. The preview plays as it
 * opens, so a frame from before the action may finish after it was looked at: only the newest frame's own end counts.
 */
export async function stageIdle(page: Page, action: () => Promise<unknown>, timeout = 3000) {
  const before = (await page.locator("#stage").getAttribute("data-frame")) ?? "";
  await action();
  await page.waitForFunction((b) => { const { frame = "", idle } = (document.querySelector("#stage") as HTMLElement).dataset; return frame !== b && idle === frame; }, before, { timeout: timeout * slow }).catch(() => {});
  await page.evaluate("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))");
}

export const openStop = async (page: Page, i: number) => {
  const stop = page.locator(".stop").nth(i);
  if (!((await stop.getAttribute("class")) ?? "").includes("is-open")) await stop.locator(".stop-badge").click();
  return stop;
};
export const legMode = async (page: Page, i: number) => (await page.locator(".leg").nth(i).locator(".leg-mode").innerText()).trim();
/** "m:ss" to seconds. */
export const seconds = (text: string) => Number(text.split(":")[0]) * 60 + Number(text.split(":")[1]);

/** Saves the project through the menu and returns the file's JSON. */
export async function saveProject(page: Page): Promise<any> {
  const download = page.waitForEvent("download");
  await page.click("#menu summary");
  await page.click("#save-project");
  const path = await (await download).path();
  return JSON.parse((await import("node:fs")).readFileSync(path!, "utf8"));
}

/** Opens a project (an object) as if the person picked its file, and waits until it is open and its route drawn. */
export async function loadProject(page: Page, data: unknown, timeout = 5000) {
  await page.evaluate("document.querySelector('#status').textContent = ''");
  await page.setInputFiles("#project-file", { name: "f.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) });
  const routed = (data as any).teams?.some((t: any) => t.legs?.length) ?? false;
  await page.waitForFunction((r) => { const s = document.querySelector("#status")!.textContent!; return ((s.includes("Opened") && (!r || s.includes("Route ready"))) || s.includes("is the one that is open") || s.includes("Routing failed")) && (document.querySelector("#map-busy") as HTMLElement).hidden; }, routed, { timeout: timeout * slow });
}

/** Searches for a place and waits until the list has `count` stops. */
export async function addStop(page: Page, name: string, count: number) {
  await page.fill("#search-input", name);
  await page.press("#search-input", "Enter");
  await page.waitForFunction((n) => document.querySelectorAll(".stop").length === n, count, { timeout: 8000 * slow });
}

/** Picks a travel mode on leg `i`. */
export async function setMode(page: Page, i: number, mode: string, tap = false) {
  const leg = await openLeg(page, i);
  const button = leg.locator(`.mode[aria-label="${mode}"]`);
  await (tap ? button.tap() : button.click());
}

/** A solid magenta picture as a data URL: the marker the pixel checks look for. */
export const MAGENTA_MARKER = () => {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#ff00ff";
  ctx.fillRect(0, 0, 64, 64);
  return canvas.toDataURL("image/png");
};

/** How many pixels of two PNG pictures differ by more than `threshold` (0–255) in lightness. */
export function differingPixels(page: Page, a: Buffer, b: Buffer, threshold = 40): Promise<number> {
  return page.evaluate(async ([x, y, limit]) => {
    const load = (data: string) => new Promise<ImageData>((resolve) => {
      const img = new Image();
      img.onload = () => { const c = document.createElement("canvas"); c.width = img.width; c.height = img.height; const ctx = c.getContext("2d")!; ctx.drawImage(img, 0, 0); resolve(ctx.getImageData(0, 0, img.width, img.height)); };
      img.src = `data:image/png;base64,${data}`;
    });
    const [p, q] = await Promise.all([load(x as string), load(y as string)]);
    if (p.width !== q.width || p.height !== q.height) return p.width * p.height;
    let n = 0;
    for (let i = 0; i < p.data.length; i += 4) {
      const lp = 0.299 * p.data[i] + 0.587 * p.data[i + 1] + 0.114 * p.data[i + 2], lq = 0.299 * q.data[i] + 0.587 * q.data[i + 1] + 0.114 * q.data[i + 2];
      if (Math.abs(lp - lq) > (limit as number)) n += 1;
    }
    return n;
  }, [a.toString("base64"), b.toString("base64"), threshold] as const);
}

/** Berlin, Prague and Vienna as three stops, routed. */
export async function threeStops(page: Page) {
  for (const [i, name] of ["berlin", "prague", "vienna"].entries()) await addStop(page, name, i + 1);
  await routeReady(page);
}

/** Picks an item of stop `i`'s "More actions" menu. */
export async function stopMenu(page: Page, i: number, label: string) {
  await page.locator(".stop").nth(i).locator('button[title="More actions"]').click();
  await page.locator(".popover-item", { hasText: label }).first().click();
}

/** Waits for the status line to say the route is ready (or, with `orFailed`, that it failed). */
export const statusSays = (page: Page, text: string, timeout = 10000) => page.waitForFunction((t) => document.querySelector("#status")!.textContent!.includes(t), text, { timeout: timeout * slow });

export const legSeconds = async (page: Page, i: number) => Number((await page.locator(".leg").nth(i).locator(".leg-time").innerText()).split(" s")[0]);
export const legAuto = async (page: Page, i: number) => !(await page.locator(".leg").nth(i).locator(".leg-time").innerText()).includes("✎");
export const stopNames = (page: Page) => page.locator(".stop-name").evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));

const SLOW = Number(process.env.E2E_SLOW ?? 1);
/** Milliseconds to wait for an export of this many seconds of video: 10 s plus a quarter second a frame
 *  (perFrame 0.9 for 3D with terrain). A hang then fails in a minute, not in five. */
export const exportTimeout = (seconds: number, fps = 30, perFrame = 0.25) => Math.round((10 + seconds * fps * perFrame) * 1000 * SLOW);

/** Codec, size, duration and frame count of a video file (needs ffprobe). */
export function ffprobe(path: string) {
  const out = execFileSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,width,height,nb_frames:format=duration", "-of", "json", path], { encoding: "utf8" });
  const data = JSON.parse(out);
  const s = data.streams[0];
  return { codec: s.codec_name as string, width: s.width as number, height: s.height as number, duration: Number(data.format.duration), frames: Number(s.nb_frames ?? 0) };
}

/** Moves the preview's position slider (0–1000) as a drag would. */
export const scrubTo = (page: Page, value: number) =>
  page.evaluate((v) => { const s = document.querySelector("#scrubber") as HTMLInputElement; s.value = String(v); s.dispatchEvent(new Event("input")); }, value);

/** Clicks Export and saves the download to the test's output folder; returns its path. */
export async function exportTo(page: Page, path: string, timeout: number, button = "#export-button") {
  const download = page.waitForEvent("download", { timeout });
  await page.click(button);
  await (await download).saveAs(path);
  return path;
}

/** A 400 × 300 picture of one colour, as a PNG file's bytes (for photo uploads). */
export function solidPng(r: number, g: number, b: number): Buffer {
  const rgb = new Uint8Array(400 * 300 * 3);
  for (let i = 0; i < rgb.length; i += 3) { rgb[i] = r; rgb[i + 1] = g; rgb[i + 2] = b; }
  return png(400, 300, rgb);
}

/** A GPX track of 80 points winding north-east through the Alps. */
export const GPX = `<gpx><trk><name>Alpine hike</name><trkseg>${Array.from({ length: 80 }, (_, i) => `<trkpt lat="${47.3 + i * 0.004}" lon="${11.4 + i * 0.006 + 0.01 * Math.sin(i / 4)}"/>`).join("")}</trkseg></trk></gpx>`;

/** Waits until the editor map has stopped moving: its zoom readout unchanged for about a second.
 *  Opening a stop or leg flies the map there; reading or copying its view before it lands gets a half-way value. */
export async function mapSettled(page: Page, timeout = 10000) {
  await page.evaluate("window.__settle = { t: null, n: 0 }");
  await page.waitForFunction(() => {
    const t = document.querySelector("#zoom-readout")!.textContent, w = (window as any).__settle;
    if (w.t === t) w.n++; else { w.t = t; w.n = 0; }
    return w.n >= 10;
  }, undefined, { polling: 100, timeout: timeout * slow }).catch(() => {});
}

/** Counts pixels of a PNG (decoded in the page) that match a test on [r, g, b]. */
export function countPixels(page: Page, image: Buffer, test: string): Promise<number> {
  return page.evaluate(async ([b64, src]) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const c = new OffscreenCanvas(bmp.width, bmp.height); const g = c.getContext("2d")!;
    g.drawImage(bmp, 0, 0);
    const d = g.getImageData(0, 0, bmp.width, bmp.height).data;
    const f = new Function("r", "g", "b", `return ${src}`) as (r: number, g: number, b: number) => boolean;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (f(d[i], d[i + 1], d[i + 2])) n++;
    return n;
  }, [image.toString("base64"), test] as const);
}
