import { test } from "../fixtures";
import { closePreview, openLeg, routeReady, scrubTo, settle, stageIdle, teamsOn, newProject, openLegPanel } from "../helpers";

// Screenshots for UX reviews (desktop and phone, light and dark): empty start, demo, open leg, tabs, preview, team race.
// On demand: it asserts almost nothing. Run it with E2E_SCREENS=1 (`E2E_SCREENS=1 npm run test:browser -- screens`); the
// pictures go to test-results/ (CI: the "Screens" workflow input uploads them).
test.skip(!process.env.E2E_SCREENS, "on demand: set E2E_SCREENS=1");

for (const [label, options] of [
  ["desktop", { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 }],
  ["phone", { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true }],
] as const) {
  for (const scheme of ["light", "dark"] as const) {
    test.describe(`${label} ${scheme}`, () => {
      test.use({ ...options, colorScheme: scheme });
      test("screens", async ({ app: page }, info) => {
        test.setTimeout(120_000);
        const shot = (name: string) => page.screenshot({ path: info.outputPath(`screens-${label}-${scheme}-${name}.png`) });
        await shot("1-empty");
        await page.locator(".start-option", { hasText: "Start from the demo" }).click();
        await routeReady(page); await settle(page);
        await shot("2-demo");
        const leg = await openLeg(page, 1);
        await openLegPanel(leg);
        await shot("3-open-leg");
        await page.locator("#tab-style").click(); await settle(page);
        await shot("4-style");
        await page.locator("#tab-video").click(); await settle(page);
        await shot("5-video");
        await page.locator("#preview-button").click(); await settle(page);
        await stageIdle(page, () => scrubTo(page, 400));
        await shot("6-preview");
        // What can go at that moment: the Moment bar on a phone, "Add at …" and the close-up on a computer.
        const phone = await page.locator("#move-button").isVisible();
        if (!phone) await page.locator("#closeup-button").click();
        await page.locator(phone ? "#move-button" : "#add-button").click();
        await shot("6b-moment");
        if (!phone) { await page.keyboard.press("Escape"); await page.locator("#closeup-button").click(); }
        await closePreview(page);
        await page.locator("#tab-route").click();
        await teamsOn(page);
        await newProject(page);
        await page.locator("text=Or start from the team race demo").click();
        await routeReady(page); await settle(page);
        await shot("7-team-race");
      });
    });
  }
}
