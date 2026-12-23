import { expect, test as base, type Page } from "@playwright/test";
import { installFakes, newFakes, type Fakes } from "./fakes/api";

/** Console errors and uncaught exceptions of the page that are not just a fake server answering "down" on purpose. */
const harmless = (text: string) => text.includes("ERR_FAILED") || text.includes("net::") || text.includes("503") || text.includes("400 (Bad Request)");

/** The routes that come with the demo trips; `unroute` it to use them. */
export const DEMO_PATHS = "**/assets/examplePaths-*.js";

export const test = base.extend<{ fakes: Fakes; app: Page; errors: string[] }>({
  fakes: async ({}, use) => use(newFakes()),
  errors: async ({}, use) => use([]),
  /** The app, open on an empty project, with the fake servers behind it. */
  app: async ({ context, page, baseURL, fakes, errors }, use) => {
    await installFakes(context, fakes, baseURL!);
    // The page's visitor counter (index.html) never leaves the test.
    await context.route("https://analytics.chrisk91.me/**", (route) => route.fulfill({ contentType: "text/javascript", body: "" }));
    // The demo's shipped routes are real ones: tests route the demo in the fake world instead.
    await context.route(DEMO_PATHS, (route) => route.fulfill({ contentType: "text/javascript", body: "export default {};" }));
    // The chip over the map: what it said while the page waited for a server (window.__busySeen).
    await context.addInitScript(() => {
      (window as any).__busySeen = [];
      document.addEventListener("DOMContentLoaded", () => {
        const chip = document.querySelector("#map-busy");
        if (!chip) return; // not the app (design.html)
        new MutationObserver(() => { if (!(chip as HTMLElement).hidden) (window as any).__busySeen.push(chip.textContent); }).observe(chip, { attributes: true, childList: true, subtree: true });
      });
    });
    page.on("pageerror", (e) => errors.push(`pageerror: ${e}`));
    page.on("console", (m) => { if (m.type() === "error" && !harmless(m.text())) errors.push(`console: ${m.text()}`); });
    await page.goto("/");
    await page.locator("#editor-map canvas").waitFor({ state: "attached" });
    await use(page);
    expect(errors, "errors in the browser").toEqual([]);
  },
});
export { expect };
