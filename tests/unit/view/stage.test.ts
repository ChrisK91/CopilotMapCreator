// @vitest-environment happy-dom
import { beforeAll, expect, it, vi } from "vitest";
import { themeFromPreset } from "../../../src/model/themes";
import { lookKeys } from "../../../src/view/ink";
import { straightTrip } from "../../fixtures/trip";
import { trip } from "../helpers/frames";

const shown = vi.hoisted(() => ({ drawn: 0, late: null as Promise<void> | null }));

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
    /** Where the ground is on screen, and what the map says once it has come to rest. */
    ground = { x: 0, y: 0 };
    project() { return this.ground; }
    idle = () => {};
    on(event: string, run: () => void) { if (event === "idle") this.idle = run; }
  }
  return { Map, addProtocol: () => {} };
});
// An icon without a real canvas.
vi.mock("../../../src/view/images", async (original) => ({ ...await original<object>(), iconCanvas: () => document.createElement("canvas"), preloadImages: () => shown.late }));
vi.mock("../../../src/view/overlay", () => ({ drawOverlay: () => { shown.drawn += 1; } }));

beforeAll(() => { HTMLCanvasElement.prototype.getContext = (() => ({ clearRect() {}, setTransform() {} })) as never; });

it("a restyle keeps the looks and the levels of the frame that shows", async () => {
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

it("the marker goes with ground that arrives after its frame", async () => {
  const { Stage } = await import("../../../src/view/Stage");
  const { project } = straightTrip([4, 4]);
  const stage = new Stage(document.createElement("div"));
  const map = stage.map as unknown as { ground: { x: number; y: number }; idle: () => void };
  map.ground = { x: 100, y: 300 };
  stage.render(trip(project).frame(5));
  expect(stage.root.dataset.markerAt).toBe("100.00,300.00");
  // A jump to a tilted view while paused: its terrain comes in now, and no other frame is drawn after it.
  map.ground = { x: 100, y: 185 };
  map.idle();
  expect(stage.root.dataset.markerAt).toBe("100.00,185.00");
});

it("a paused frame is drawn again when its photo is decoded, a frame that is gone isn't", async () => {
  const { Stage } = await import("../../../src/view/Stage");
  const { project } = straightTrip([4, 4]);
  const stage = new Stage(document.createElement("div"));
  const t = trip(project);
  const ready: (() => void)[] = [];
  const render = (at: number) => { shown.late = new Promise((resolve) => ready.push(resolve)); stage.render(t.frame(at)); };
  render(1); render(2);
  const before = shown.drawn;
  ready[0](); await Promise.resolve(); await Promise.resolve();
  expect(shown.drawn, "the first frame is gone").toBe(before);
  ready[1](); await shown.late; await Promise.resolve();
  expect(shown.drawn).toBe(before + 1);
  shown.late = null;
});
