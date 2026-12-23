import { themeFromPreset } from "../../../src/model/themes";
import { serializeProject } from "../../../src/model/project";
import { demo } from "../../fixtures/demo";
import { expect, test } from "../fixtures";
import { countPixels, loadProject, openLeg, openPreview, saveProject, scrubTo, setBound, settle, stageIdle } from "../helpers";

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
  const leg = await openLeg(page, 1);
  const select = leg.locator(".leg-look select");
  await expect(select).toHaveClass(/is-inherited/);
  await expect(leg.locator(".look-change")).toBeHidden();
  await expect(page.locator(".look-bar")).toHaveCount(0);
  for (const label of ["Night", "Pop", "Journal", "Mono", "Pastel", "Satellite"]) await select.selectOption({ label });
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
});
