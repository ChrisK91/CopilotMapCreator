import { expect, it, vi } from "vitest";
import { exportStill, freezeTrip } from "../../../src/controller/exporter";
import { store } from "../../../src/model/store";
import { TileGaps } from "../../../src/model/tileGaps";
import { straightTrip } from "../../fixtures/trip";

it("an export's trip stays as it was: an edit, a route written into the path lists or a new list doesn't reach it", () => {
  const { project, routes, paths } = straightTrip([4, 6]);
  Object.assign(store, { project, routes, paths });
  const trip = freezeTrip();
  const before = JSON.stringify([trip.project, trip.paths]);
  const route = trip.routes[0];
  project.teams[0].legs[0].duration = 20;
  paths[0][1] = [[0, 0], [1, 1]]; // as routing does when an answer arrives
  store.routes[0] = null as never;
  store.paths = [];
  expect(JSON.stringify([trip.project, trip.paths])).toBe(before);
  expect(trip.routes[0]).toBe(route);
});

it("the warning names a photo that couldn't be drawn", async () => {
  const { project, routes, paths } = straightTrip([4, 6]);
  project.stops[1].photos = ["data:image/webp;base64,broken"];
  project.teams[0].legs[0].hold = 3;
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => ({}), toBlob: (done: (blob: object) => void) => done({}) }) });
  const stage = { map: { getPixelRatio: () => 1 }, setPixelRatio() {}, render() {}, settle: async () => true, failedTiles: () => [], composite() {} };
  const said = async (time: number) => { const gaps = new TileGaps(); await exportStill(stage as never, { project, routes, paths }, time, null, gaps); return gaps.text(String); };
  expect(await said(5)).toBe("the photo “Stop 2”");
  expect(await said(2)).toBe("");
  vi.unstubAllGlobals();
});
