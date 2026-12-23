import { expect, test } from "@playwright/test";
import { settle } from "../helpers";

// design.html: the toolkit lists the tokens, text contrast meets WCAG AA, switches look like toggles.
// (The stylesheet's own rules are unit tests: tests/unit/design.test.ts.)
test("the toolkit lists the tokens and its contrast pairs meet WCAG AA in both themes", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/design.html");
  await page.locator("#ds-contrast .ds-pair").first().waitFor();
  expect(await page.locator("#ds-colours .ds-swatch").count()).toBeGreaterThanOrEqual(20);
  expect(await page.locator("#ds-type .ds-type").count()).toBe(9);
  for (const theme of ["light", "dark"]) {
    await page.locator(`input[name="ds-theme"][value="${theme}"] + span`).click();
    const pairs = await page.$$eval("#ds-contrast .ds-pair", (els) => els.map((e) => [(e as HTMLElement).dataset.pair, Number((e as HTMLElement).dataset.ratio), Number((e as HTMLElement).dataset.need)] as const));
    expect(pairs.length, theme).toBeGreaterThanOrEqual(10);
    expect(pairs.filter(([, ratio, need]) => ratio < need).map(([name, ratio, need]) => `${name} ${ratio}:1 (needs ${need})`), theme).toEqual([]);
  }
});

test("a switch is drawn as a toggle: its knob and track change when it is switched", async ({ page }) => {
  await page.goto("/design.html");
  await page.locator(".switch input").first().waitFor({ state: "attached" });
  const sw = page.locator(".switch input").first();
  const look = () => sw.evaluate((i: HTMLInputElement) => {
    const c = getComputedStyle(i), k = getComputedStyle(i, "::before"), r = i.getBoundingClientRect();
    return { appearance: c.appearance, width: r.width, height: r.height, track: c.backgroundColor, knob: k.transform, checked: i.checked };
  });
  const before = await look();
  await sw.click();
  expect(before.appearance).toBe("none");
  expect(before.width).toBeGreaterThan(before.height + 8);
  // The track fades to its new colour: wait for it instead of sleeping.
  await expect.poll(async () => (await look()).track).not.toBe(before.track);
  await settle(page);
  const after = await look();
  expect(after.knob).not.toBe(before.knob);
  expect(after.checked).not.toBe(before.checked);
});
