import type { Page } from "@playwright/test";
import { deflateRawSync } from "node:zlib";
import { expect, test } from "../fixtures";
import { loadProject, MAGENTA_MARKER, newProject, saveProject, settle } from "../helpers";

const link = (trip: unknown) => `/#trip=${deflateRawSync(JSON.stringify(trip)).toString("base64url")}`;
const trip = (names: string[], photos: string[] = []) => ({
  format: "waypoint-slop-project", version: 3,
  stops: names.map((name, i) => ({ id: name, name, lat: 50 + i, lng: 10 + i, photos: i ? [] : photos })),
  teams: [{ id: "t", name: "T", stopIds: names, legs: names.slice(1).map(() => ({ mode: "line" })) }],
});
const names = (page: Page) => page.locator(".stop-name").evaluateAll((all) => all.map((input) => (input as HTMLInputElement).value));
const photos = async (page: Page) => (await saveProject(page)).stops.map((stop: any) => stop.photos.length);

/** Opens the app anew at this address (another page in between: with only a new hash the page would stay). */
async function visit(page: Page, address: string) {
  await page.goto("about:blank");
  await page.goto(address);
  await expect(page.locator(".stop").first()).toBeVisible();
  await settle(page);
}

/** The trip of the app, with a photo that is stored once and referred to, and an edit (its file still has an unedited one). */
async function withPhoto(page: Page) {
  await loadProject(page, trip(["Mine", "To"], [await page.evaluate(MAGENTA_MARKER)]));
  await page.locator(".stop-name").last().fill("Too");
  await page.locator(".stop-name").last().press("Enter");
  await settle(page);
  await page.waitForFunction(() => localStorage.getItem("waypoint-slop:autosave2")?.includes("blob:"));
}

async function openVersion(page: Page) {
  await page.click("#menu summary");
  await page.click("#history-item");
  const version = page.locator("#history-panel .version-list li");
  await expect(version).toHaveCount(1);
  await expect(version).toContainText("Before the shared trip: Mine – Too");
  await version.getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.locator("#history-panel")).toBeHidden();
  await settle(page);
}

test("a broken link leaves the trip and its photo, also after a reload", async ({ app: page }) => {
  await withPhoto(page);
  await visit(page, "/#trip=broken");
  await expect(page.locator("#status")).toContainText("doesn't contain a valid trip");
  expect(page.url()).not.toContain("#");
  await visit(page, "/");
  expect(await names(page)).toEqual(["Mine", "Too"]);
  expect(await photos(page)).toEqual([1, 0]);
});

test("a shared trip leaves the last one as a version with its photo", async ({ app: page }) => {
  await withPhoto(page);
  await visit(page, link(trip(["Theirs", "Other"])));
  await expect(page.locator("#status")).toContainText("Your trip is under History & versions.");
  expect(await names(page)).toEqual(["Theirs", "Other"]);
  await visit(page, "/");
  expect(await names(page)).toEqual(["Theirs", "Other"]);
  await openVersion(page);
  expect(await names(page)).toEqual(["Mine", "Too"]);
  expect(await photos(page)).toEqual([1, 0]);
  // A link opened while the app is open does the same.
  await page.goto(link(trip(["Third", "Trip"])));
  await expect.poll(() => names(page)).toEqual(["Third", "Trip"]);
  await expect(page.locator("#status")).toContainText("Your trip is under History & versions.");
  expect(page.url()).not.toContain("#");
  await page.click("#menu summary");
  await page.click("#history-item");
  // That trip is a version already: it isn't kept twice.
  await expect(page.locator("#history-panel .version-list li")).toHaveCount(1);
  await page.keyboard.press("Escape");

  // A new trip over an edited one: that is kept, and a reload brings back neither it nor the link.
  await page.locator(".stop-name").last().fill("Edited");
  await page.locator(".stop-name").last().press("Enter");
  await newProject(page);
  await expect(page.locator("#status")).toContainText("Started a new trip. Your trip is under History & versions.");
  await page.reload();
  await expect(page.locator(".start-title")).toBeVisible();
  await settle(page);
  expect(await names(page)).toEqual([]);
  await page.click("#menu summary");
  await page.click("#history-item");
  await expect(page.locator("#history-panel .version-name b")).toHaveText(["Before a new trip: Third – Edited", "Before the shared trip: Mine – Too"]);
});
