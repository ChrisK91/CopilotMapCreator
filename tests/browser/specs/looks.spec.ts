import { themeFromPreset } from "../../../src/model/themes";
import { serializeProject } from "../../../src/model/project";
import { demo } from "../../fixtures/demo";
import { expect, test } from "../fixtures";
import { addHere, countPixels, loadProject, openLeg, openPreview, saveProject, scrubTo, setBound, settle, stageIdle } from "../helpers";

const RED = "r > 200 && g < 60 && b < 60";
const BLUE = "b > 230 && r < 40 && g < 100";

test("a leg's look fades in as it starts: colors, satellite pictures only near their leg, and a changed look at once", async ({ app: page, fakes }) => {
  const project = demo("solo");
  project.video.lookChange.seconds = 1;
  project.video.outro = 1;
  const total = project.video.intro + 4 * project.teams[0].legs.length + 1;
  const red = themeFromPreset("mono");
  red.land = "#ff0000";
  for (const layer of Object.values(red.layers)) layer.show = false;
  project.looks = [{ id: "red", name: "Red", theme: red }, { id: "space", name: "Space", theme: themeFromPreset("satellite") }];
  Object.assign(project.teams[0].legs[1], { look: "red" });
  Object.assign(project.teams[0].legs[3], { look: "space" });
  await loadProject(page, serializeProject(project));
  await openPreview(page);
  const stage = page.locator("#stage");
  const at = async (seconds: number) => {
    await stageIdle(page, () => scrubTo(page, (seconds / total) * 1000));
    return stage.screenshot();
  };
  const start = project.video.intro;
  const plain = await countPixels(page, await at(start + 2), RED);
  expect(plain).toBeLessThan(2000);
  await expect(stage).toHaveAttribute("data-look", "1.00 0.00 0.00");
  expect(await countPixels(page, await at(start + 7), RED), "the leg shows its look").toBeGreaterThan(100_000);
  expect(fakes.imagery, "no picture is asked for before its leg is near").toEqual([]);
  expect(await countPixels(page, await at(start + 15), BLUE), "the satellite pictures cover the map").toBeGreaterThan(100_000);

  // Changing a look while the video shows redraws it at once.
  await at(start + 7);
  await openLeg(page, 1);
  await page.locator(".look-edit:visible").click();
  await stageIdle(page, () => setBound(page, "theme.land", "#00ff00"));
  await expect.poll(async () => countPixels(page, await stage.screenshot(), "g > 200 && r < 60 && b < 60"), "the changed look shows").toBeGreaterThan(100_000);
});

test("a leg gets a look from its card; Map style changes that look alone; trying others leaves none behind", async ({ app: page }) => {
  await loadProject(page, serializeProject(demo("solo")));
  // The map shows a leg's look on its card, also after the look of a moment was picked.
  await addHere(page, /^Map look/);
  await page.locator(".popover").getByRole("menuitem", { name: /^Mono/ }).click();
  await page.click("#tab-route");
  const leg = await openLeg(page, 1);
  const select = leg.locator(".leg-look select");
  await select.selectOption({ label: "Blueprint" });
  await expect.poll(async () => countPixels(page, await page.locator(".map-stage").screenshot(), "b > r + 50 && r < 40 && b < 120"), "the map shows the leg's look").toBeGreaterThan(100_000);
  await leg.locator(".leg-look .inherit-back").first().click();
  await page.click("#tab-video");
  await page.getByRole("button", { name: "Remove map look 1" }).click();
  await page.click("#tab-route");
  await expect(select).toHaveClass(/is-inherited/);
  await expect(leg.locator(".look-change")).toBeHidden();
  await expect(page.locator(".look-bar")).toHaveCount(0);
  for (const label of ["Night", "Pop", "Journal", "Mono", "Pastel", "Satellite"]) await select.selectOption({ label });
  await expect(page.locator("#status")).toContainText("a free service with limits");
  await leg.locator(".look-change summary").click();
  await leg.locator(".look-change").getByRole("button", { name: "More Fades in" }).click();
  await expect(leg.locator(".look-change .more-value")).toHaveText("fades in 2 s");
  // The leg after it changes back to the video's look, and says so.
  await expect((await openLeg(page, 2)).locator(".look-change")).toBeVisible();
  await openLeg(page, 1);
  await leg.locator(".look-edit").click();
  await expect(page.locator(".look-chip")).toHaveText(["Video", "Satellite", "＋ Look"]);
  await expect(page.locator("#look-hint")).toContainText("You are changing “Satellite”. It shows on leg 2.");
  await expect(page.locator("#style-panel .view3d")).toHaveCount(0);
  await setBound(page, "theme.land", "#123456");
  await settle(page);
  await page.locator('.look-chip[data-look="main"]').click();
  await expect(page.locator('[data-bind="theme.land"]')).not.toHaveValue("#123456");
  await page.locator("#tab-video").click();
  await page.locator("#ending-section > summary").click();
  await page.locator("#end-look select").selectOption({ label: "Video (Atlas)" });
  await expect(page.locator('[data-summary="ending"]')).toContainText("look Atlas");
  await settle(page);
  const saved = await saveProject(page);
  expect(saved.looks.map((look: any) => [look.name, look.theme.land])).toEqual([["Satellite", "#123456"]]);
  expect(saved.theme.land).not.toBe("#123456");
  expect(saved.teams[0].legs[1]).toMatchObject({ look: saved.looks[0].id, lookChange: { seconds: 2 } });
  expect(saved.video.endLook).toBe("main");

  // Deleted with its legs' choice, and back with Undo.
  await page.locator("#tab-style").click();
  await page.locator('.look-chip[data-look="look1"], .look-chip >> text=Satellite').first().click();
  await page.getByRole("button", { name: "Delete look" }).click();
  await expect(page.locator(".look-bar")).toHaveCount(0);
  await page.locator("#status .link-button").click();
  await expect(page.locator(".look-chip")).toHaveCount(3);

  // A file that lost a look says so and shows the video's.
  saved.looks = [];
  await loadProject(page, saved);
  await expect(page.locator("#status")).toContainText("One map look is missing in it");
  // What to expect of the pictures was said the first time only.
  await page.click("#tab-route");
  await (await openLeg(page, 1)).locator(".leg-look select").selectOption({ label: "Satellite" });
  await expect(leg.locator(".leg-look select")).not.toHaveClass(/is-inherited/);
  await settle(page);
  await expect(page.locator("#status")).toContainText("One map look is missing in it");
});

test("a look from a moment on: added at the play head, moved in the close-up, kept at its place, given back to the legs, undone", async ({ app: page }) => {
  const project = demo("solo");
  project.video.lookChange.seconds = 1;
  project.video.outro = 1;
  project.video.endLook = "main";
  const { intro } = project.video;
  const total = intro + 4 * project.teams[0].legs.length + 1;
  const to = (seconds: number) => stageIdle(page, () => scrubTo(page, (seconds / total) * 1000));
  const menu = page.locator(".popover");
  await loadProject(page, serializeProject(project));
  await openPreview(page);
  const looks = page.locator("#timeline .timeline-looks"), marks = looks.locator('.tl-mark[data-kind="look"]'), rows = page.locator("#look-list .look-row");
  await expect(looks).toBeHidden();
  // Leg 2 starts 4 s after the opening: a look from its middle on.
  await to(intro + 6);
  await addHere(page, /^Map look/);
  await expect(menu.locator(".popover-item", { hasText: "Back to" })).toHaveCount(0);
  await menu.getByRole("menuitem", { name: /^Night/ }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toHaveClass(/is-picked/);
  await expect(marks).toHaveCount(1);
  // It holds until the ending, which has a look of its own.
  const [end, bar] = await looks.evaluate((lane) => [lane.querySelector(".look-hold")!.getBoundingClientRect().right, lane.getBoundingClientRect()] as const);
  expect(Math.abs(end - bar.left - ((total - 1) / total) * bar.width)).toBeLessThan(2);
  // The picture goes on to where it has faded in, and Add still finds it there.
  await expect(page.locator("#stage")).toHaveAttribute("data-look", "0.00 1.00");
  await expect((await addHere(page)).getByRole("menuitem", { name: /^Map look/ })).toContainText("Here already");
  await page.keyboard.press("Escape");
  await to(intro + 8);
  // Back to the legs' looks, at once; its row says so and has the seconds.
  await to(intro + 10);
  await addHere(page, /^Map look/);
  await menu.locator(".popover-item", { hasText: "Back to the legs' looks" }).click();
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1).locator("select")).toHaveValue("");
  await rows.nth(1).locator(".look-change summary").click();
  await rows.nth(1).getByRole("spinbutton", { name: "Fades in" }).fill("0");
  await rows.nth(1).getByRole("spinbutton", { name: "Fades in" }).blur();
  await to(intro + 10.1);
  await expect(page.locator("#stage")).toHaveAttribute("data-look", "1.00 0.00");
  // An exact time, and the close-up's lane, where the arrow keys move it.
  const from = rows.first().locator(".stepper-input").first();
  await from.fill(String(intro + 5.7));
  await from.blur();
  if (await page.locator("#leg-closeup").isHidden()) await page.click("#closeup-button");
  await page.locator("#timeline .segment").nth(1).click();
  const item = page.locator('#leg-closeup [data-lane="looks"] .lane-item').first();
  await item.focus();
  await page.keyboard.press("Shift+ArrowRight");
  await settle(page);
  const moments = async () => (await saveProject(page)).video.lookMoments;
  const moved = await moments();
  expect(moved[0].at).toBeGreaterThan(intro + 5.7);
  expect(moved[1]).toMatchObject({ look: null, lookChange: { seconds: 0 } });
  // A longer leg before them takes them along.
  await setBound(page, "video.intro", intro + 2);
  await settle(page);
  expect((await moments()).map((moment: any) => moment.at)).toEqual(moved.map((moment: any) => moment.at + 2));
  await page.locator("#undo-button").click();
  await settle(page);
  expect(await moments()).toEqual(moved);
  // Removed, the look nobody changed goes with it.
  await page.click("#tab-video");
  await page.getByRole("button", { name: "Remove map look 2" }).click();
  await page.getByRole("button", { name: "Remove map look 1" }).click();
  await expect(looks).toBeHidden();
  await settle(page);
  expect((await saveProject(page)).looks).toEqual([]);
});

test("night look after dark: one switch on the trip clock, its hours and its look, and the night in the video", async ({ app: page }) => {
  const project = demo("solo");
  Object.assign(project.timing, { mode: "clock", scale: 1, skipQuiet: false });
  Object.assign(project.video, { intro: 0, outro: 0 });
  project.teams[0].legs.forEach((leg, i) => Object.assign(leg, { depart: 960 + i * 360, arrive: 960 + i * 360 + 300 }));
  await loadProject(page, serializeProject(project));
  await page.click("#tab-video");
  await page.locator("#timing-section > summary").click();
  await expect(page.locator("#night-more")).toBeHidden();
  await page.getByText("Night look after dark").click();
  await expect(page.locator("#night-more .more-value")).toHaveText("20:00–06:00 · Night");
  await expect(page.locator('[data-summary="timing"]')).toHaveText("Trip clock · night look");
  const night = page.locator("#timeline .look-hold.is-night");
  await expect(night).toHaveCount(1);
  await openPreview(page);
  // 16:00 to 15:00 the next day, an hour a second: 1:00 is at 9 s.
  await stageIdle(page, () => scrubTo(page, (9 / 23) * 1000));
  await expect(page.locator("#stage")).toHaveAttribute("data-look", "0.00 1.00");
  await stageIdle(page, () => scrubTo(page, (18 / 23) * 1000));
  await expect(page.locator("#stage")).toHaveAttribute("data-look", "1.00 0.00");
  // A look of the third leg (4:00 to 9:00) shows from 6:00 on only: its card says so, and nothing where it isn't covered.
  await page.click("#tab-route");
  const [third, second] = [await openLeg(page, 2), page.locator(".leg").nth(1)];
  await expect(third.locator("[data-look-hidden]")).toBeHidden();
  await third.locator(".leg-look select").selectOption({ label: "Mono" });
  await expect(third.locator("[data-look-hidden]")).toHaveText("Shows only in part: the night look covers the rest (Video tab).");
  await openLeg(page, 1);
  await second.locator(".leg-look select").selectOption({ label: "Mono" });
  await expect(second.locator("[data-look-hidden]")).toHaveText("Doesn't show: the night look covers it (Video tab).");
  await second.locator(".leg-look .inherit-back").first().click();
  // The look from a moment on has the time of day beside its seconds, in its row and in Map style.
  await stageIdle(page, () => scrubTo(page, (18 / 23) * 1000));
  await addHere(page, /^Map look/);
  await page.locator(".popover").getByRole("menuitemradio", { name: "Mono" }).click();
  const time = page.locator("#look-list .clock-at");
  await expect(time).toHaveText("10:00");
  await page.locator("#look-list .look-edit").click();
  await expect(page.locator("#look-hint")).toContainText("from 0:18.0 (10:00) on");
  await page.click("#tab-video");
  await page.getByRole("button", { name: "Remove map look 1" }).click();
  await page.click("#tab-route");
  await (await openLeg(page, 2)).locator(".leg-look .inherit-back").first().click();
  await page.click("#tab-video");
  await page.locator("#night-more > summary").click();
  await page.getByLabel("The night begins at").fill("10:00");
  await page.getByLabel("The night ends at").fill("10:30");
  await page.getByLabel("The night ends at").blur();
  await expect(night).toHaveCount(0);
  await expect(page.locator("#night-field .hint")).toContainText("no night long enough");
  await page.getByText("Night look after dark").click();
  await settle(page);
  expect(await saveProject(page)).toMatchObject({ looks: [], video: { night: { on: false, from: 600, until: 630 } } });
});
