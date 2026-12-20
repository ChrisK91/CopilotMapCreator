import type { Page } from "@playwright/test";

/** Waits until the page has nothing left to do: no routing or search under way, no debounce before an undo step
 *  (`<html data-pending>` is 0), the chip over the map hidden, and two animation frames painted. */
export async function settle(page: Page, timeout = 5000) {
  await page.waitForFunction("(document.documentElement.dataset.pending || '0') === '0' && (document.querySelector('#map-busy')?.hidden ?? true)", undefined, { timeout }).catch(() => {});
  await page.evaluate("new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))");
}

/** Waits for "Route ready" in the status line (the fake routers answer at once). */
export const routeReady = (page: Page, timeout = 8000) => page.waitForFunction("document.querySelector('#status').textContent.includes('Route ready')", undefined, { timeout });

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
  await page.waitForFunction((b) => (document.querySelector("#scrubber") as HTMLElement).dataset.time !== b, before, { timeout: 5000 }).catch(() => {});
};

/** Opens leg `i` in the list (a click on a leg that is open would close it) and returns it. */
export async function openLeg(page: Page, i: number) {
  const leg = page.locator(".leg").nth(i);
  if (!((await leg.getAttribute("class")) ?? "").includes("is-open")) await leg.locator(".leg-summary").click();
  return leg;
}

/** Sets a data-bind input that may sit in a closed section. */
export const setBound = (page: Page, key: string, value: string | number) =>
  page.evaluate(([k, v]) => { const e = document.querySelector(`[data-bind="${k}"]`) as HTMLInputElement; e.value = v; e.dispatchEvent(new Event("change", { bubbles: true })); }, [key, String(value)]);

/** Runs an action that redraws the video frame and waits until the frame has finished drawing. */
export async function stageIdle(page: Page, action: () => Promise<unknown>, timeout = 3000) {
  const before = (await page.locator("#stage").getAttribute("data-idle")) ?? "0";
  await action();
  await page.waitForFunction((b) => ((document.querySelector("#stage") as HTMLElement).dataset.idle || "0") !== b, before, { timeout }).catch(() => {});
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
  await page.waitForFunction((r) => { const s = document.querySelector("#status")!.textContent!; return ((s.includes("Opened") && (!r || s.includes("Route ready"))) || s.includes("Routing failed")) && (document.querySelector("#map-busy") as HTMLElement).hidden; }, routed, { timeout });
}
