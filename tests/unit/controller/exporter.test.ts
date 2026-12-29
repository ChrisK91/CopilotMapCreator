import { expect, it, vi } from "vitest";
import { exportStill, exportVideo, freezeTrip } from "../../../src/controller/exporter";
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

// The export stops as it starts to write: only what comes before is of interest.
vi.mock("mediabunny", () => {
  class Any { addVideoTrack() {} async start() { throw new Error("far enough"); } async cancel() {} }
  return { BufferTarget: Any, CanvasSource: Any, Mp4OutputFormat: Any, Output: Any, Quality: Any, getFirstEncodableVideoCodec: async () => "avc" };
});

it.each(["still", "video"])("a photo that couldn't be decoded gets another chance as a %s is made", async (kind) => {
  const { decodedImage, preloadImages } = await import("../../../src/view/images");
  const photo = `data:image/webp;base64,${kind}`;
  let broken = true;
  vi.stubGlobal("Image", class { async decode() { if (broken) throw new Error("no memory"); } });
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => ({}), toBlob: (done: (blob: object) => void) => done({}) }) });
  await preloadImages([photo], [photo]);
  broken = false;
  expect(preloadImages([photo], [photo]), "not with every frame").toBeNull();
  const { project, routes, paths } = straightTrip([4, 6]);
  const stage = { map: { getPixelRatio: () => 1 }, setPixelRatio() {}, render() {}, settle: async () => true, failedTiles: () => [], composite() {} } as never;
  if (kind === "still") await exportStill(stage, { project, routes, paths }, 1);
  else await expect(exportVideo(stage, { project, routes, paths }, () => {}, new AbortController().signal)).rejects.toThrow("far enough");
  await preloadImages([photo], [photo]);
  expect(decodedImage(photo)).toBeTruthy();
  vi.unstubAllGlobals();
});
