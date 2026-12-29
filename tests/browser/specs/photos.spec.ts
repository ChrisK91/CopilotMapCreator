import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { expect, test } from "../fixtures";
import type { Page } from "@playwright/test";
import { png } from "../fakes/dem";
import { closePreview, countPixels, legMode, loadProject, openPreview, openStop, saveProject, settle } from "../helpers";

const dir = (name: string) => { const root = join(fileURLToPath(new URL("../../fixtures/", import.meta.url)), name); return readdirSync(root).sort().map((f) => join(root, f)); };

/** The kind and long side of each picture (data URLs). */
const kinds = (page: Page, urls: string[]) => page.evaluate((all) => Promise.all(all.map(async (url) => {
  const { width, height } = await createImageBitmap(await (await fetch(url)).blob());
  return `${/^data:image\/(\w+)/.exec(url)![1]} ${Math.max(width, height)}`;
})), urls);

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
    // The chosen photos and the extra ones as large as they came, not as small as the previews.
    const added: string[] = data.stops.flatMap((stop: any) => stop.photos);
    expect(added.length).toBeGreaterThan(3);
    expect(new Set(await kinds(page, added))).toEqual(new Set(["webp 640"]));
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

test("arrival photos are kept at 1200 px, a marker picture at 256; a still at a late photo has it", async ({ app: page }) => {
  const colors = ["#808000", "#008080", "#800080", "#804000", "#004080", "#408000", "#ff00ff"];
  const photos: string[] = await page.evaluate((all) => all.map((color) => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 1200, height: 900 });
    const context = canvas.getContext("2d")!;
    context.fillStyle = color;
    context.fillRect(0, 0, 1200, 900);
    return canvas.toDataURL("image/webp", 0.85);
  }), colors);
  await loadProject(page, {
    format: "waypoint-slop-project", version: 3,
    stops: photos.map((photo, i) => ({ id: `s${i}`, name: `S${i}`, lat: 50, lng: 8 + i, photos: [photo] })),
    teams: [{ id: "t", name: "T", stopIds: photos.map((_, i) => `s${i}`), legs: photos.slice(1).map(() => ({ mode: "line", duration: 4, autoDuration: false, hold: 3 })) }],
    video: { intro: 0, outro: 0, quality: 720 },
  });
  await openPreview(page);
  await page.waitForFunction(() => Number((document.querySelector("#scrubber") as HTMLElement).dataset.time) < 8);
  // Straight to the last photo and save: nothing has decoded it yet, and that takes its time.
  const download = page.waitForEvent("download");
  await page.evaluate(() => {
    const { decode } = HTMLImageElement.prototype;
    HTMLImageElement.prototype.decode = async function () { await new Promise((done) => setTimeout(done, 2500)); return decode.call(this); };
    const scrubber = document.querySelector<HTMLInputElement>("#scrubber")!;
    scrubber.value = "965"; // 40.5 of 42 s
    scrubber.dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector<HTMLButtonElement>("#still-button")!.click();
  });
  const still = readFileSync((await (await download).path())!);
  expect(await countPixels(page, still, "r > 240 && g < 20 && b > 240"), "pixels of the photo").toBeGreaterThan(50_000);
  await closePreview(page);

  const big = png(2000, 1500, Uint8Array.from({ length: 2000 * 1500 * 3 }, (_, i) => (((i / 3) % 2000) >> 6) * 6 + ((i / 6000) >> 6) * 2));
  const choose = async (button: string) => {
    const chooser = page.waitForEvent("filechooser");
    await page.locator(".stop.is-open").getByRole("button", { name: button }).click();
    await (await chooser).setFiles({ name: "big.png", mimeType: "image/png", buffer: big });
  };
  await openStop(page, 1);
  await choose("Add photos");
  await expect(page.locator(".stop.is-open .photo-thumb")).toHaveCount(2);
  await choose("Use a picture");
  await expect(page.locator(".stop-badge-image")).toHaveCount(1);
  const { photos: [, photo], image } = (await saveProject(page)).stops[1];
  expect(await kinds(page, [photo, image])).toEqual(["webp 1200", "webp 256"]);
});

test("photos on their way to a stop survive an Undo, stay out of a shared trip, and a broken one doesn't stop the others", async ({ app: page }) => {
  const trip = (names: string[]) => ({
    format: "waypoint-slop-project", version: 3,
    stops: names.map((name, i) => ({ id: name, name, lat: 50 + i, lng: 10 + i, photos: [] })),
    teams: [{ id: "t", name: "T", stopIds: names, legs: names.slice(1).map(() => ({ mode: "line" })) }],
  });
  const link = `#trip=${deflateRawSync(JSON.stringify(trip(["Theirs", "Other"]))).toString("base64url")}`;
  // Reading a picture takes until `window.go()`.
  await page.evaluate(() => {
    const read = window.createImageBitmap.bind(window);
    let wait = Promise.resolve();
    Object.assign(window, { hold: () => { wait = new Promise((go) => Object.assign(window, { go })); } });
    window.createImageBitmap = (async (file: Blob) => { const data = await file.arrayBuffer(); await wait; return read(new Blob([data])); }) as never;
  });
  const hold = () => page.evaluate("window.hold()");
  const go = () => page.evaluate("window.go()");
  const good = readFileSync(dir("photos").find((file) => file.endsWith("berlin1.jpg"))!);
  const add = async (...files: string[]) => {
    const chooser = page.waitForEvent("filechooser");
    await page.locator(".stop.is-open").getByRole("button", { name: "Add photos" }).click();
    await (await chooser).setFiles(files.map((name) => ({ name, mimeType: "image/jpeg", buffer: name === "bad.jpg" ? Buffer.from("no picture") : good })));
  };
  const status = page.locator("#status");
  const photos = async () => (await saveProject(page)).stops.map((stop: any) => `${stop.name} ${stop.photos.length}`);
  await loadProject(page, trip(["Mine", "Too"]));
  await page.click("#menu summary");
  await page.locator("#photos-switch").check();
  await page.keyboard.press("Escape");
  await openStop(page, 1);
  await add("one.jpg", "bad.jpg", "two.jpg");
  await expect(status).toContainText("Not added: bad.jpg (can't be read).");
  expect(await photos()).toEqual(["Mine 0", "Too 2"]);

  // An Undo in between makes new stops of all: the photo finds its own.
  await openStop(page, 1);
  await hold();
  await add("late.jpg");
  await page.click("#undo-button");
  await go();
  await expect.poll(photos).toEqual(["Mine 0", "Too 1"]);

  // A shared trip in between: the photo isn't for that one.
  await openStop(page, 1);
  await hold();
  await add("late.jpg");
  await page.evaluate((hash) => { location.hash = hash; }, link);
  await expect(page.locator(".stop-name").first()).toHaveValue("Theirs");
  await go();
  await expect(status).toContainText("they weren't added");
  expect(await photos()).toEqual(["Theirs 0", "Other 0"]);

  // The same for the places of a trip from photos.
  const chooser = page.waitForEvent("filechooser");
  await page.click("#menu summary");
  await page.click("#photos-item");
  await (await chooser).setFiles(dir("photos").filter((file) => file.endsWith(".jpg")));
  await page.locator("#photos-panel[open]").waitFor({ timeout: 15000 });
  await page.waitForFunction("!document.querySelector('#photos-panel .is-loading')");
  await hold();
  await page.locator("#photos-panel button", { hasText: "Add 3 stops" }).click();
  await page.evaluate((hash) => { location.hash = hash; }, `#trip=${deflateRawSync(JSON.stringify(trip(["Third", "Trip"]))).toString("base64url")}`);
  await expect(page.locator(".stop-name").first()).toHaveValue("Third");
  await go();
  await expect(status).toContainText("weren't added");
  expect(await photos()).toEqual(["Third 0", "Trip 0"]);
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
