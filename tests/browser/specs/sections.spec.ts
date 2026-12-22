import { expect, test } from "../fixtures";
import { loadProject, openLeg, openPreview, saveProject, settle, stopMenu } from "../helpers";

// Sections: named parts of the trip, the export cuts the person made in the list.
const PLACES: [string, number, number][] = [["Berlin", 52.52, 13.4], ["Dresden", 51.05, 13.74], ["Prague", 50.08, 14.43], ["Vienna", 48.21, 16.37], ["Salzburg", 47.8, 13.04], ["Munich", 48.14, 11.58]];
const trip = () => ({
  format: "waypoint-slop-project", version: 3,
  stops: PLACES.map(([name, lat, lng], i) => ({ id: `s${i}`, name, lat, lng })),
  teams: [{ id: "t1", name: "Me", stopIds: PLACES.map((_, i) => `s${i}`), legs: PLACES.slice(1).map(() => ({ mode: "road", duration: 6 })) }],
});

test("sections: made in the list, named, folded, joined with Undo, kept in files, names on the parts", async ({ app: page }) => {
  test.setTimeout(120_000);
  await loadProject(page, trip());
  // Simple first: a trip without sections has no headers.
  await expect(page.locator(".section-head")).toHaveCount(0);

  // A section starts at a stop: the first section appears with it, and the new one is ready to be named.
  await stopMenu(page, 2, "Start a new section here");
  const heads = page.locator(".section-head");
  await expect(heads).toHaveCount(2);
  await expect(heads.nth(1).locator(".section-name")).toBeFocused();
  await expect(page.locator(".timeline-section")).toHaveText(["Section 1", "Section 2"]);
  await page.keyboard.type("Mountains");
  await page.keyboard.press("Tab");
  await heads.nth(0).locator(".section-name").fill("Coast and cities");
  await heads.nth(0).locator(".section-name").blur();
  // The header sits between the stop where the section begins and the leg out of it.
  expect(await heads.nth(1).evaluate((el) => [el.previousElementSibling?.querySelector<HTMLInputElement>(".stop-name")?.value, el.nextElementSibling?.className.split(" ")[0]])).toEqual(["Prague", "leg"]);
  await expect(heads.nth(1).locator(".section-info")).toContainText("Prague → Munich");
  // The header follows a stop's new name and a leg's new length.
  await page.locator(".stop-name").nth(5).fill("München");
  await page.locator(".stop-name").nth(5).blur();
  await expect(heads.nth(1).locator(".section-info")).toContainText("Prague → München · 4 stops · 0:18");
  const last = await openLeg(page, 4);
  await last.locator('.leg-info input[aria-label="Pause at end"]').fill("2");
  await last.locator('.leg-info input[aria-label="Pause at end"]').blur();
  await expect(heads.nth(1).locator(".section-info")).toContainText("0:20");
  await stopMenu(page, 4, "Start a new section here");
  await expect(heads).toHaveCount(3);
  await expect(heads.nth(2).locator(".section-name")).toBeFocused();
  await page.keyboard.type("Alps");
  await page.keyboard.press("Tab");

  // [ and ] move between the headers.
  await page.locator(".stop-badge").first().focus();
  await page.keyboard.press("]");
  await expect(heads.nth(0).locator(".section-fold")).toBeFocused();
  await page.keyboard.press("]");
  await expect(heads.nth(1).locator(".section-fold")).toBeFocused();
  await page.keyboard.press("[");
  await expect(heads.nth(0).locator(".section-fold")).toBeFocused();

  // Fold: the section's rows go (its picture row tells its legs), opening one of them unfolds it.
  await expect(page.locator(".stop:visible")).toHaveCount(6);
  await heads.nth(1).locator(".section-fold").click();
  await expect(page.locator(".stop:visible")).toHaveCount(4);
  await expect(heads.nth(1)).toHaveClass(/is-folded/);
  // From a header's menu all sections fold, and unfold again.
  await heads.nth(1).locator('button[title="More actions"]').click();
  await page.locator(".popover-item", { hasText: "Fold all sections" }).click();
  await expect(page.locator(".stop:visible")).toHaveCount(0);
  await heads.nth(1).locator('button[title="More actions"]').click();
  await page.locator(".popover-item", { hasText: "Unfold all sections" }).click();
  await expect(page.locator(".stop:visible")).toHaveCount(6);

  // Joining takes the cut and the name away, and says so with Undo.
  await settle(page); // the names are their own undo steps before the join is one
  await heads.nth(1).locator('button[title="More actions"]').click();
  await page.locator(".popover-item", { hasText: "Join with section 1" }).click();
  await expect(heads).toHaveCount(2);
  await expect(page.locator("#status")).toContainText("Joined “Mountains”");
  await page.locator("#status .link-button").click();
  await expect(heads).toHaveCount(3);
  await expect(heads.nth(1).locator(".section-name")).toHaveValue("Mountains");

  // "Watch from here" opens the preview where the section begins (its second: after the 6 s of the first leg).
  await heads.nth(1).locator('button[title="More actions"]').click();
  await page.locator(".popover-item", { hasText: "Watch from here" }).click();
  await expect(page.locator("#player")).toBeVisible();
  expect(Number((await page.locator("#scrubber").getAttribute("data-time")) ?? "0")).toBeGreaterThan(5);
  await page.click("#close-player");

  // Files keep the sections, with their names, and the parts are named after them.
  const saved = await saveProject(page);
  expect(Object.values(saved.video.sections).map((s: any) => s.name).sort()).toEqual(["Alps", "Coast and cities", "Mountains"]);
  expect(saved.video.cuts).toHaveLength(2);
  await loadProject(page, saved);
  await expect(heads).toHaveCount(3);
  await expect(heads.nth(2).locator(".section-name")).toHaveValue("Alps");
  await openPreview(page);
  await page.click("#parts-button");
  await expect(page.locator(".part-row .part-name")).toHaveCount(3);
  expect(await page.locator(".part-row .part-name").evaluateAll((els) => els.map((e) => e.firstChild?.textContent))).toEqual(["Coast and cities", "Mountains", "Alps"]);
  // The cuts of named sections are changed in the list, not by a tick; there are no automatic cuts to remove.
  await expect(page.locator("#parts-panel .cut-list input:disabled")).toHaveCount(2);
  await expect(page.locator("#parts-panel button", { hasText: /One video again|Remove automatic/ })).toHaveCount(0);
  // Splitting automatically leaves the sections as they are.
  await page.locator("#parts-panel .stepper-input").fill("10");
  await page.locator("#parts-panel .stepper-input").blur();
  await page.locator("#parts-panel button", { hasText: "Split automatically" }).click();
  await page.keyboard.press("Escape");
  await page.click("#close-player");
  const split = await saveProject(page);
  expect(Object.values(split.video.sections).map((s: any) => s.name).sort()).toEqual(["Alps", "Coast and cities", "Mountains"]);
  await expect(heads).toHaveCount(3);
});

test("day labels are offered as sections once, and a trip made of them keeps its names", async ({ app: page }) => {
  const data = trip();
  const labels = ["Day 1", "", "Day 2", "", "Day 3", ""];
  data.stops.forEach((stop: any, i) => { stop.label = labels[i]; });
  await loadProject(page, data);
  await expect(page.locator(".section-head")).toHaveCount(0);
  await page.locator("#tip button", { hasText: "Make sections" }).click();
  const names = page.locator(".section-name");
  await expect(names).toHaveCount(3);
  expect(await names.evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value))).toEqual(["Day 1", "Day 2", "Day 3"]);
  await expect(page.locator("#status")).toContainText("Made 3 sections");
  await expect(page.locator("#tip button", { hasText: "Make sections" })).toHaveCount(0);
});

test("section titles: a card as the team leaves, off by default, named bands on the timeline, kept in files", async ({ app: page }) => {
  test.setTimeout(120_000);
  const data = { ...trip(), video: { headline: "A long summer through the middle of Europe" } };
  await loadProject(page, data);
  await stopMenu(page, 2, "Start a new section here");
  // The new header's name is focused a frame later: typing before that was lost on a slow machine.
  await expect(page.locator(".section-head").nth(1).locator(".section-name")).toBeFocused();
  await page.keyboard.type("Mountains");
  await page.keyboard.press("Tab");
  const heads = page.locator(".section-head");
  await heads.nth(0).locator(".section-name").fill("Cities");
  await heads.nth(0).locator(".section-name").blur();
  await settle(page);

  // The names are on the journey bar, one band per section.
  await expect(page.locator(".timeline-section")).toHaveText(["1 · Cities", "2 · Mountains"]);

  // Off by default: no card in the video. The switch is in the header's menu and says so in the header.
  const cardPixels = () => page.evaluate(() => {
    const canvas = document.querySelector<HTMLCanvasElement>("#stage .stage-overlay")!;
    // Inside the card, away from its text: near its right edge (the headline ends before it), a little below its top (the card is 380 × 96 at the 540 px short side).
    const u = Math.min(canvas.width, canvas.height) / 540;
    const x = Math.round(canvas.width / 2 + 170 * u), y = Math.round(canvas.height * 0.14 + 8 * u);
    const [r, g, b, a] = canvas.getContext("2d")!.getImageData(x, y, 1, 1).data;
    // The video's title, top left: it reaches under the card, so it steps aside while the card is up.
    const headline = canvas.getContext("2d")!.getImageData(Math.round(28 * u), Math.round(47 * u), 1, 1).data[3] > 200;
    return { dark: a > 200 && r < 60 && g < 60 && b < 60, headline };
  });
  const watch = async () => {
    await heads.nth(1).locator('button[title="More actions"]').click();
    await page.locator(".popover-item", { hasText: "Watch from here" }).click();
    await expect(page.locator("#player")).toBeVisible();
  };
  /** Scrubs to `seconds` after the section's departure (the player opens half a second before it). */
  const scrubAfter = (seconds: number) => page.evaluate((after) => {
    const s = document.querySelector<HTMLInputElement>("#scrubber")!;
    const now = Number(s.dataset.time ?? 0), value = Number(s.value);
    const total = now / (value / 1000);
    s.value = String(Math.round(((now + 0.5 + after) / total) * 1000));
    s.dispatchEvent(new Event("input"));
  }, seconds);
  await watch();
  await scrubAfter(1);
  await settle(page);
  expect((await cardPixels()).dark).toBe(false);
  await page.click("#close-player");

  await heads.nth(1).locator('button[title="More actions"]').click();
  await page.locator(".popover-item", { hasText: "Show as title in the video" }).click();
  await expect(heads.nth(1).locator(".section-info")).toContainText("title card");
  // The keyboard goes on at the header.
  await expect(heads.nth(1).locator('button[title="More actions"]')).toBeFocused();
  await settle(page);
  await watch();
  await scrubAfter(1);
  await settle(page);
  expect(await cardPixels(), "the card is on screen one second after the team leaves, alone").toEqual({ dark: true, headline: false });
  await scrubAfter(4);
  await settle(page);
  expect(await cardPixels(), "and gone after 2.5 s").toEqual({ dark: false, headline: true });
  await page.click("#close-player");

  // The card is a setting of the section: Undo takes it back, Redo and the file keep it.
  await page.locator("#undo-button").click();
  await expect(heads.nth(1).locator(".section-info")).not.toContainText("title card");
  await page.locator("#redo-button").click();
  await expect(heads.nth(1).locator(".section-info")).toContainText("title card");
  const saved = await saveProject(page);
  expect(Object.values(saved.video.sections).filter((s: any) => s.title)).toHaveLength(1);
  await loadProject(page, saved);
  await expect(heads.nth(1).locator(".section-info")).toContainText("title card");
});

test("sections of two teams: made in the list of the team they follow, which can change under Export in parts", async ({ app: page }) => {
  const data = trip() as any;
  data.teams.push({ id: "t2", name: "Blue", stopIds: ["s0", "s2", "s5"], legs: [{ mode: "rail", duration: 6 }, { mode: "rail", duration: 6 }] });
  await loadProject(page, data);
  await stopMenu(page, 2, "Start a new section here");
  const heads = page.locator(".section-head");
  await expect(heads).toHaveCount(2);
  const offered = async (i: number) => {
    await page.locator(".stop").nth(i).locator('button[title="More actions"]').click();
    const count = await page.locator(".popover-item", { hasText: "Start a new section here" }).count();
    await page.keyboard.press("Escape");
    return count;
  };
  expect(await offered(2), "a section begins here already").toBe(0);
  expect(await offered(3)).toBe(1);
  await page.locator(".team-chip", { hasText: "Blue" }).click();
  await expect(page.locator(".section-note")).toContainText("Sections follow Me");
  await page.locator(".section-note button").click();
  await expect(page.locator("#parts-panel .parts-team")).toBeFocused();
  await page.keyboard.press("Escape");
  await page.click("#close-player");
  expect(await offered(1), "Blue's list shows no headers").toBe(0);
  // Its trip can't be edited as text while another team shares its stops: the dialog says why.
  await page.click("#menu summary");
  await page.click("#plan-item");
  await expect(page.locator(".plan-mode")).toContainText("another team uses some of its stops");
  await page.keyboard.press("Escape");
  await openPreview(page);
  await page.click("#parts-button");
  await page.locator("#parts-panel select").selectOption({ label: "Blue" });
  await page.keyboard.press("Escape");
  await page.click("#close-player");
  await expect(page.locator(".section-note")).toHaveCount(0);
  await expect(heads).toHaveCount(2);
  // On a phone its buttons are as big as a thumb needs.
  await page.setViewportSize({ width: 390, height: 844 });
  for (const button of await heads.nth(1).locator("button").all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});
