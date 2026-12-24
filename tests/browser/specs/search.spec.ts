import { expect, test } from "../fixtures";
import { addStop, legAuto, legSeconds, openLeg, openLegPanel, pickSegment, routeReady, saveProject, settle, stopMenu, stopNames, threeStops } from "../helpers";

// Empty start, search, lists, stations, flights, reorder, remove with undo.
test("empty start, search and choices, lists, reorder, undo, stations, add after, flights", async ({ app: page, fakes }) => {
  const stops = page.locator(".stop");
  const search = async (text: string) => { await page.fill("#search-input", text); await page.press("#search-input", "Enter"); };

  // Empty start.
  await expect(page.locator(".start-option")).toHaveCount(4);
  await expect(page.locator("text=Start from the demo")).toBeVisible();
  await expect(page.locator("text=team race demo")).toHaveCount(0);
  await page.locator(".start-option", { hasText: "Search a place" }).click();
  expect(await page.evaluate("document.activeElement.id")).toBe("search-input");
  expect((await page.innerText("#tagline")).length).toBeGreaterThan(5);
  await expect(page.locator(".team-chips")).toHaveCount(0);
  expect((await page.locator(".team-more summary").innerText()).trim()).toMatch(/^Moving marker/);
  expect(await page.innerText("#zoom-readout")).toMatch(/^Zoom /);

  // Search shows choices when a name is ambiguous.
  await search("springfield");
  await page.locator(".result").first().waitFor();
  await expect(page.locator(".result")).toHaveCount(3);
  await expect(page.locator(".result").nth(1)).toContainText("Massachusetts");
  await page.locator(".result").nth(1).click();
  await expect(stops).toHaveCount(1);
  await expect(page.locator(".search-results")).toBeHidden();
  await expect(page.locator(".stop-name").first()).toHaveValue(/Springfield/);

  // Wrong place? Find the right one.
  await stopMenu(page, 0, "Find the right place");
  await expect(page.locator("#search-input")).toHaveValue("Springfield");
  await expect(page.locator("#search-form")).toHaveClass(/is-replacing/);
  await search("paris");
  await expect(page.locator(".stop-name").first()).toHaveValue("Paris");
  await expect(stops).toHaveCount(1);

  // Several places at once.
  await search("berlin; prague; vienna");
  await expect(stops).toHaveCount(4, { timeout: 15000 });
  expect(await stopNames(page)).toEqual(["Paris", "Berlin", "Prague", "Vienna"]);
  await search("berlin, prague");
  await page.locator(".result-list").waitFor();
  await expect(page.locator(".result-list")).toContainText("Add 2 stops");
  await page.keyboard.press("Escape");

  // Drag to reorder: Paris (first) below Prague.
  const hb = (await page.locator(".drag-handle").first().boundingBox())!;
  const target = (await stops.nth(2).boundingBox())!;
  await page.mouse.move(hb.x + 10, hb.y + 10);
  await page.mouse.down();
  await page.mouse.move(hb.x + 10, target.y + target.height / 2 + 5, { steps: 8 });
  await page.mouse.up();
  expect(await stopNames(page)).toEqual(["Berlin", "Prague", "Paris", "Vienna"]);

  // Remove with Undo in the status line.
  await stopMenu(page, 2, "Remove stop");
  await expect(page.locator("#status .link-button")).toBeVisible();
  await expect(stops).toHaveCount(3);
  await page.locator("#status .link-button").click();
  await expect(stops).toHaveCount(4);
  await stopMenu(page, 2, "Remove stop");
  await routeReady(page);
  const durations = [await legSeconds(page, 0), await legSeconds(page, 1)];
  expect(await legAuto(page, 0) && await legAuto(page, 1), "auto pace: legs get seconds from their distance").toBe(true);
  expect(durations[0]).not.toBe(durations[1]);

  // Stations: entrances and platforms fold into the station; real choices are listed with their kind.
  await search("wien hbf");
  await page.locator(".result").first().waitFor();
  expect(await page.locator(".result .kind").allInnerTexts()).toEqual(["Station", "Station"]);
  await expect(page.locator(".result").first()).toContainText("incl. 2 entrances");
  await page.locator(".result").nth(1).hover();
  await expect(page.locator(".pin-preview")).toHaveCount(1);
  await page.locator(".result").first().click();
  await expect(stops).toHaveCount(4);
  await expect(page.locator(".stop-name").nth(3)).toHaveValue("Wien Hauptbahnhof");
  await expect(page.locator(".pin-preview")).toHaveCount(0);

  // Add after a chosen stop. The split leg's circle stays with its first part, and so does the pause it brought.
  const split = await openLeg(page, 0);
  await openLegPanel(split, "Camera");
  await pickSegment(split, "Camera after arriving", "orbit");
  await settle(page);
  await stopMenu(page, 0, "Add stops after this");
  await expect(page.locator("#insert-chip")).toBeVisible();
  await expect(page.locator("#insert-chip")).toContainText("Berlin");
  await search("paris");
  await expect(stops).toHaveCount(5);
  expect((await stopNames(page)).slice(0, 3)).toEqual(["Berlin", "Paris", "Prague"]);
  await expect(page.locator(".leg")).toHaveCount(4);
  expect((await saveProject(page)).teams[0].legs.slice(0, 2).map((leg: any) => [leg.hold, leg.cameraStops.length])).toEqual([[5, 1], [0, 0]]);
  await page.locator("#insert-chip button").click();

  // Flights.
  await search("LH400");
  await page.locator(".result").first().waitFor();
  await expect(page.locator(".result").first()).toContainText("LH400");
  await expect(page.locator(".result").first()).toContainText("FRA");
  await page.locator(".result").first().hover();
  await expect(page.locator(".pin-preview")).toHaveCount(2);
  await page.locator(".result").first().click();
  await expect(stops).toHaveCount(7);
  await expect(page.locator(".stop-name").nth(6)).toHaveValue(/\(JFK\)/);
  await expect(page.locator(".leg-mode").last()).toHaveText("Flight");
  await expect(stops.nth(6).locator(".stop-sub")).toHaveText("✈ LH400");
  await search("FRA - JFK");
  await page.locator(".result").first().waitFor();
  await expect(page.locator(".result").first()).toContainText("FRA–JFK");
  await page.keyboard.press("Escape");

  // A town like Neu-Ulm is a place, not two airport codes (one search).
  const asked = () => fakes.requests.filter((u) => u.includes("nominatim"));
  const before = asked().length;
  await search("Neu-ulm");
  await page.waitForFunction("[...document.querySelectorAll('.stop-name')].some(e => e.value === 'Neu-Ulm')", undefined, { timeout: 8000 });
  expect(asked().slice(before).filter((u) => u.includes("search")), "A town like Neu-Ulm is a place, not two airport codes (one search)").toHaveLength(1);
  await page.keyboard.press("Escape");
});

test("three stops, routed, with a busy chip while waiting for servers", async ({ app: page }) => {
  await threeStops(page);
  await expect(page.locator(".leg")).toHaveCount(2);
  const seen: string[] = await page.evaluate("window.__busySeen");
  expect(seen.some((t) => t.includes("Routing")), String(seen.slice(0, 4))).toBe(true);
  expect(seen.some((t) => t.includes("Searching")), String(seen.slice(0, 4))).toBe(true);
  await settle(page);
});

test("a typed list goes in as one step; names not found stay in the box; Cancel keeps the list", async ({ app: page }) => {
  const stops = page.locator(".stop");
  const search = async (text: string) => { await page.fill("#search-input", text); await page.press("#search-input", "Enter"); };
  await search("berlin; nowhereville; prague");
  await expect(stops).toHaveCount(2, { timeout: 15000 });
  await expect(page.locator("#search-input")).toHaveValue("nowhereville");
  await expect(page.locator("#status")).toContainText("Not found: nowhereville");
  // Both places came in as one change: one Undo takes them out, one Redo brings them back.
  await settle(page);
  await page.click("#undo-button");
  await expect(stops).toHaveCount(0);
  await page.click("#redo-button");
  await expect(stops).toHaveCount(2);
  // A search that gave no answer is not "not found".
  await page.route(/nominatim.*q=vienna/, (route) => route.fulfill({ status: 503, body: "" }));
  await search("vienna; nowhereville");
  await expect(page.locator("#status")).toContainText("Not found: nowhereville. The search didn't answer for vienna: try again.", { timeout: 20000 });
  await expect(page.locator("#search-input")).toHaveValue("vienna; nowhereville");
  await page.unroute(/nominatim.*q=vienna/);
  // Cancel while the places are looked up: nothing is added and the whole list is back in the box.
  await search("vienna; rome; paris");
  // The chip lies beside the map's tools, not over them.
  const chip = (await page.locator("#map-busy").boundingBox())!, tools = (await page.locator(".map-tools").boundingBox())!;
  expect(chip.y).toBeGreaterThanOrEqual(tools.y + tools.height);
  await page.locator("#map-busy-cancel").click();
  await expect(page.locator("#search-input")).toHaveValue("vienna; rome; paris");
  await expect(page.locator("#map-busy")).toBeHidden();
  await expect(stops).toHaveCount(2);
});

test("a list can say how to travel; a name that fits several places asks first", async ({ app: page }) => {
  test.setTimeout(90_000);
  const search = async (text: string) => { await page.fill("#search-input", text); await page.press("#search-input", "Enter"); };
  // Modes, seconds and a pause after `·` or `@` belong to the leg into that stop; a clean list needs no review.
  await search("berlin; prague · rail 5s pause 2s; vienna @ flight");
  await expect(page.locator(".stop")).toHaveCount(3, { timeout: 20000 });
  await expect(page.locator("#search-results")).toBeHidden();
  const saved = await saveProject(page);
  const legs = saved.teams[0].legs;
  expect([legs[0].mode, legs[0].duration, legs[0].hold]).toEqual(["rail", 5, 2]);
  expect(legs[1].mode).toBe("flight");
  await settle(page);

  // "Springfield" is several places far apart: the list waits for a pick (one step to undo, as any list).
  await search("rome; springfield; paris");
  await expect(page.locator(".review-row")).toHaveCount(3, { timeout: 20000 });
  await expect(page.locator(".stop")).toHaveCount(3);
  // No mode on these lines: they travel like the leg before.
  await expect(page.locator(".review-mode")).toHaveText(["Leg into it: Flight", "Leg into it: Flight", "Leg into it: Flight"]);
  const pick = page.locator('select[aria-label="Which springfield?"]');
  await expect(pick.locator("option")).toHaveCount(3);
  // The arrow keys pick in the select (they don't jump to the buttons under it).
  await expect(pick).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(pick).toBeFocused();
  await pick.selectOption({ index: 1 });
  await page.locator(".review-actions .button", { hasText: "Add 3 stops" }).click();
  await expect(page.locator(".stop")).toHaveCount(6);
  await expect(page.locator("#search-input")).toBeFocused();
  await expect(page.locator(".stop-name").nth(4)).toHaveValue("Springfield");
  const after = await saveProject(page);
  expect(Math.round(after.stops.find((s: any) => s.name === "Springfield").lat)).toBe(42); // the second hit: Massachusetts

  // Closing the review any other way (Escape, a click on the map) loses nothing either.
  await search("springfield; london");
  await expect(page.locator(".review-row")).toHaveCount(2, { timeout: 20000 });
  await page.keyboard.press("Escape");
  await expect(page.locator(".review-row")).toHaveCount(0);
  await expect(page.locator("#search-input")).toHaveValue("springfield; london");

  // What is typed during the lookups stays, before what is left of the list.
  await search("nowhereville; rome");
  await page.fill("#search-input", "munich");
  await expect(page.locator(".stop")).toHaveCount(7, { timeout: 20000 });
  await expect(page.locator("#search-input")).toHaveValue("munich; nowhereville");

  // Cancel in the review adds nothing and gives the list back.
  await search("springfield; london");
  await expect(page.locator(".review-row")).toHaveCount(2, { timeout: 20000 });
  await page.locator(".review-actions .button", { hasText: "Cancel" }).click();
  await expect(page.locator(".stop")).toHaveCount(7);
  await expect(page.locator("#search-input")).toHaveValue("springfield; london");
});
