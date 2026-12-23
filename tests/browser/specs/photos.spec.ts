import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "../fixtures";
import { closePreview, legMode, loadProject, openPreview, openStop, saveProject, settle } from "../helpers";

const dir = (name: string) => { const root = join(fileURLToPath(new URL("../../fixtures/", import.meta.url)), name); return readdirSync(root).sort().map((f) => join(root, f)); };

test.describe("a trip from photos, in another time zone", () => {
  test.use({ timezoneId: "America/New_York" });
  test("places, local times, names, stops with day labels, a short video", async ({ app: page, fakes }) => {
    const lookups = () => fakes.requests.filter((u) => u.includes("/reverse")).length;
    const before = lookups();
    const chooser = page.waitForEvent("filechooser");
    await page.locator(".start-option", { hasText: "From your photos" }).click();
    await (await chooser).setFiles(dir("photos").filter((f) => f.endsWith(".jpg")));
    await page.locator("#photos-panel[open]").waitFor({ timeout: 15000 });
    await page.waitForFunction("[...document.querySelectorAll('.photo-text input')].every(i => !i.value.startsWith('Place'))", undefined, { timeout: 15000 });
    const rows = await page.locator(".photo-stop").allInnerTexts();
    expect(rows).toHaveLength(4);
    expect(await page.innerText("#photos-panel")).toContain("2 without location");
    expect(rows[0]).toMatch(/0?9:05/); // the local times on the photos
    const checked = await Promise.all((await page.locator(".photo-row input[type=checkbox]").all()).map((c) => c.isChecked()));
    expect(checked).toEqual([true, false, true, true]); // a single photo on the way starts unticked
    expect(rows[1]).toContain("on the way");
    const names = await Promise.all((await page.locator(".photo-text input").all()).map((i) => i.inputValue()));
    expect([names[0], names[2]]).toEqual(["Berlin", "Prague"]);
    expect(lookups() - before).toBe(4); // one lookup each
    await page.locator(".photo-pick").first().click();
    await settle(page);
    expect(await page.locator(".photo-pick").first().getAttribute("data-count")).toMatch(/^3\//);
    await page.locator(".photo-mode select").first().selectOption("rail");
    await page.locator("#photos-panel button", { hasText: "Add 3 stops" }).click();
    await expect(page.locator(".stop")).toHaveCount(3);
    await settle(page);
    const times = await page.locator(".leg-time").allInnerTexts();
    expect(await Promise.all((await page.locator(".stop-name").all()).map((n) => n.inputValue()))).toEqual(["Berlin", "Prague", "Vienna"]);
    expect(await page.locator(".stop-sub").allInnerTexts()).toEqual(["Day 1", "Day 2"]);
    expect(await legMode(page, 0)).toBe("Rail");
    expect(times[0]).toBe("11:55 → 15:30");
    expect(times[1]).toMatch(/12:20 \(\+1d\)$/); // an overnight stay is a wait, not a long drive
    expect(times[1]).toContain("(+1d) →");
    await openStop(page, 1);
    const thumbs = await page.locator(".stop.is-open .photo-thumb").count();
    expect(thumbs).toBeGreaterThanOrEqual(1);
    expect(thumbs).toBeLessThanOrEqual(3);
    await openPreview(page);
    const total = (await page.innerText("#time")).split("/")[1].trim();
    expect(total < "1:40", `the video stays short (${total})`).toBe(true);
    await closePreview(page);

    // More photos are an edit, not another trip: a map picture that shows up in the ending still does.
    const data = await saveProject(page);
    const length = async () => Number(await page.locator(".video-length input").first().inputValue());
    data.video.outro = 3;
    data.pictures = [{ id: "p", lat: 50, lng: 14, image: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", label: "", size: 1, appearAt: 0 }];
    await loadProject(page, data);
    await settle(page);
    const whole = await length();
    data.pictures[0].appearAt = Math.round((whole - 1) * 10) / 10;
    await loadProject(page, data);
    await settle(page);
    const more = page.waitForEvent("filechooser");
    await page.click("#menu summary");
    await page.click("#photos-item");
    await (await more).setFiles(dir("photos").filter((f) => f.endsWith(".jpg")));
    await page.locator("#photos-panel[open]").waitFor({ timeout: 15000 });
    await page.locator("#photos-panel button", { hasText: "Add 3 stops" }).click();
    await settle(page);
    const longer = await length();
    expect(longer).toBeGreaterThan(whole + 3);
    expect(Math.abs((await saveProject(page)).pictures[0].appearAt - (longer - 1))).toBeLessThan(0.2);
  });
});

test.describe("photos as Android's photo picker hands them over", () => {
  test.use({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Mobile Safari/537.36",
  });
  test("a dialog says what was found and why, and offers other photos", async ({ app: page }) => {
    const chooser = page.waitForEvent("filechooser");
    await page.locator(".start-option", { hasText: "From your photos" }).tap();
    await (await chooser).setFiles(dir("photos-android"));
    await page.locator("#photos-panel[open]").waitFor({ timeout: 15000 });
    const text = await page.innerText("#photos-panel");
    expect(text).toContain("2 with a time, 0 with a location");
    expect(text).toContain("Android's photo picker removes the location");
    await expect(page.locator("#photos-panel button", { hasText: "Pick other photos" })).toBeVisible();
  });
});
