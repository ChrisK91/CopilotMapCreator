import { expect, test } from "../fixtures";
import { routeReady } from "../helpers";

// The map's control bar (desktop): tilting or turning by hand switches the video to Free 3D.
test("control bar tilts and turns the editor map and switches to Free 3D", async ({ app: page }) => {
  await page.locator("text=Start from the demo").click();
  await routeReady(page);
  const readout = page.locator("#zoom-readout");
  expect(await readout.innerText()).not.toContain("tilt");
  await page.click('button[aria-label="Tilt up"]');
  await expect(readout).toContainText("tilt 10°", { timeout: 8000 });
  await page.click('button[aria-label="Turn right"]');
  await expect(readout).toContainText("turn 15°", { timeout: 8000 });
  await page.click("#tab-style");
  await expect(page.locator('input[name="view3d"][value="free"]')).toBeChecked();
  await expect(page.locator('input[data-bind="video.view3d.bearing"]')).toHaveValue("15");
  await page.click('button[aria-label="Tilt down"]');
  await expect(readout).not.toContainText("tilt", { timeout: 8000 });
});
