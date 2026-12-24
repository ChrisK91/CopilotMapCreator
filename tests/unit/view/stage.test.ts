// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { themeFromPreset } from "../../../src/model/themes";
import { lookKeys } from "../../../src/view/ink";
import { straightTrip } from "../../fixtures/trip";
import { trip } from "../helpers/frames";

// A map that has only what a restyle does to the global state: a new style starts at its own defaults, and says so later.
vi.mock("maplibre-gl", () => {
  class Map {
    style = { _loaded: true };
    state: Record<string, unknown> = {};
    waiting: (() => void)[] = [];
    constructor() { return new Proxy(this, { get: (target, key) => (key in target ? Reflect.get(target, key) : () => undefined) }); }
    setStyle(style: { state: Record<string, { default: unknown }> }) { this.state = Object.fromEntries(Object.entries(style.state).map(([key, value]) => [key, value.default])); }
    once(event: string, run: () => void) { if (event === "styledata") this.waiting.push(run); }
    getGlobalState() { return { ...this.state }; }
    setGlobalStateProperty(key: string, value: unknown) { this.state[key] = value; }
    getCenter() { return { lat: 50, lng: 8 }; }
    getZoom() { return 5; }
    getPitch() { return 0; }
    getBearing() { return 0; }
    getCenterElevation() { return 0; }
    project() { return { x: 0, y: 0 }; }
  }
  return { Map, addProtocol: () => {} };
});
vi.mock("../../../src/view/overlay", () => ({ drawOverlay: () => {} }));

it("a restyle keeps the looks and the levels of the frame that shows", async () => {
  HTMLCanvasElement.prototype.getContext = (() => ({ clearRect() {}, setTransform() {} })) as never;
  const { Stage } = await import("../../../src/view/Stage");
  const { project, team } = straightTrip([4, 4]);
  project.video.intro = 0;
  project.looks = [{ id: "rail", name: "Rail", theme: themeFromPreset("rail") }];
  team.legs[1].look = "rail";
  const stage = new Stage(document.createElement("div"));
  const map = stage.map as unknown as { state: Record<string, unknown>; waiting: (() => void)[] };
  stage.setLook(project);
  const frame = trip(project).frame(4.75);
  expect(frame.look!.shares).toEqual([0.5, 0.5]);
  // Without the marker, whose icon needs a real canvas.
  stage.render({ ...frame, data: { ...frame.data, traveler: { type: "FeatureCollection", features: [] } }, levels: { ...frame.levels, 9: 0.25 } });
  const shown = { ...map.state };
  expect(shown[lookKeys(1).share]).toBe(0.5);
  // A change of the style: no other frame is drawn after it.
  project.looks[0].theme.land = "#123456";
  stage.setLook(project);
  expect(map.state[lookKeys(1).share], "the style starts at its own state").not.toBe(0.5);
  map.waiting.forEach((run) => run());
  expect(map.state).toEqual(shown);
});
