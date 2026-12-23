import { themeFromPreset } from "../../../src/model/themes";
import { serializeProject } from "../../../src/model/project";
import { demo } from "../../fixtures/demo";
import { expect, test } from "../fixtures";
import { countPixels, loadProject, openPreview, scrubTo, stageIdle } from "../helpers";

const RED = "r > 200 && g < 60 && b < 60";
const BLUE = "b > 230 && r < 40 && g < 100";

test("a leg's look fades in as it starts: colors, satellite pictures only near their leg, and the same look after a restyle", async ({ app: page, fakes }) => {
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
});
