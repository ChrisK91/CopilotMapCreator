// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { store } from "../../../src/model/store";
import type { LatLng } from "../../../src/model/types";
import { straightTrip } from "../../fixtures/trip";

const asked: ((paths: LatLng[][]) => void)[] = [];
vi.mock("../../../src/services/routing", async (original) => ({
  ...(await original<typeof import("../../../src/services/routing")>()),
  routeLegs: () => new Promise((resolve) => asked.push(resolve)),
}));

it("an answer for the trip before a change neither shows on the new trip nor replaces the change's note", async () => {
  vi.useFakeTimers();
  document.body.innerHTML = '<p id="status"></p><p id="map-busy" hidden><span id="map-busy-text"></span><button id="map-busy-cancel"></button></p>';
  const { scheduleRouting } = await import("../../../src/controller/routing");
  const { setStatus } = await import("../../../src/view/dom");
  const status = document.querySelector("#status")!;
  const open = () => {
    store.project = straightTrip([4]).project;
    scheduleRouting();
  };

  open();
  await vi.advanceTimersByTimeAsync(300);
  expect(status.textContent).toBe("Routing 1 leg…");
  open();
  setStatus("Opened trip.json.");
  asked[0]([[[1, 1], [2, 2]]]);
  await vi.advanceTimersByTimeAsync(0);
  expect(status.textContent, "the opened trip isn't routed yet").toBe("Opened trip.json.");
  expect(store.paths[0][0], "the old trip's route").not.toEqual([[1, 1], [2, 2]]);

  await vi.advanceTimersByTimeAsync(300);
  asked[1]([[[3, 3], [4, 4]]]);
  await vi.advanceTimersByTimeAsync(0);
  expect(status.textContent).toBe("Opened trip.json. Route ready.");
  expect(store.paths[0][0]).toEqual([[3, 3], [4, 4]]);
  expect(document.querySelector<HTMLElement>("#map-busy")!.hidden).toBe(true);
  vi.useRealTimers();
});
