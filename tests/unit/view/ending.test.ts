import { describe, expect, it } from "vitest";
import { buildTimeline } from "../../../src/model/clock";
import { CARD_HEIGHT, CARD_RAISE, endingSeconds, FRAME_PAD, TURNING_SECONDS, turned } from "../../../src/model/ending";
import { angleBetween, discRadius, globeView } from "../../../src/model/globe";
import { defaultLeg } from "../../../src/model/modes";
import { videoParts } from "../../../src/model/parts";
import { pictures, playhead } from "../../../src/model/playhead";
import { createStop, emptyProject, readProject, serializeProject } from "../../../src/model/project";
import { autoLength, lengthOf, setLength } from "../../../src/model/timelineEdit";
import type { Aspect, LatLng, Project } from "../../../src/model/types";
import { chooseEnding, takeEndView } from "../../../src/view/endingField";
import { frameSize } from "../../../src/view/scene";
import { trip, turn } from "../helpers/frames";

// The opening and the ending on the globe: which side they show, how large, and the turn of a trip that goes around.

const BERLIN: LatLng = [52.5, 13.4];
const TOKYO: LatLng = [35.7, 139.8];
const FRISCO: LatLng = [37.8, -122.4];
const SYDNEY: LatLng = [-33.9, 151.2];
const AROUND = [BERLIN, TOKYO, FRISCO, BERLIN];
const SECONDS = 2;

/** Flights from place to place, 2 s each, with a 2 s opening, in the tilted globe view. */
function flights(places: LatLng[], video: Partial<Project["video"]> = {}): Project {
  const project = emptyProject();
  project.stops = places.map(([lat, lng], i) => createStop(`Stop ${i}`, lat, lng));
  const [team] = project.teams;
  team.stopIds = project.stops.map((stop) => stop.id);
  team.legs = places.slice(1).map(() => ({ ...defaultLeg("flight", SECONDS), hold: 0, autoDuration: false }));
  Object.assign(project.video, { view: "globe", intro: 2, headline: "Round the world", subtitle: "Three flights" }, video);
  project.video.view3d.mode = "tilt";
  return project;
}
/** The cameras of the ending, a frame at a time, from when it begins. */
function ending(project: Project, step = 1 / 30) {
  const { sweep, duration } = trip(project);
  return sweep(duration - endingSeconds(project), duration, step).map(({ frame }) => frame.camera);
}
/** How far east the camera goes in all, and its largest step (degrees; the short way each time). */
const goes = (cameras: { center: LatLng }[]) => {
  const steps = cameras.slice(1).map((camera, i) => turn(cameras[i].center[1], camera.center[1]));
  return { east: steps.reduce((sum, step) => sum + step, 0), steps, most: Math.max(...steps.map(Math.abs)) };
};
const cardTop = (height: number) => height - FRAME_PAD - CARD_RAISE - CARD_HEIGHT;

describe("the ending of a trip around the globe", () => {
  it("flies out, then turns the globe exactly once the way the trip goes, in one place and size, and stops at home", () => {
    for (const [places, way] of [[AROUND, 1], [[...AROUND].reverse(), -1]] as const) {
      const cameras = ending(flights([...places]));
      expect(cameras.length).toBe(TURNING_SECONDS * 30 + 1);
      const out = cameras.findIndex((camera) => camera.pitch === 0);
      expect(out / 30, "seconds to fly out").toBeGreaterThan(1);
      expect(out / 30).toBeLessThan(2);
      const still = cameras.slice(out);
      for (const { zoom, center, shift, bearing } of still) expect([zoom, center[0], shift, bearing]).toEqual([still[0].zoom, still[0].center[0], still[0].shift, 0]);
      const { east, steps, most } = goes(cameras);
      expect(east * way, "degrees in all, home to home").toBeCloseTo(360, 6);
      expect(steps.every((step) => step * way > -1e-6), "never back").toBe(true);
      expect(most, "degrees in a frame, over the date line too").toBeLessThan(4.5);
      // It picks up speed and slows down again.
      for (const edge of [steps.slice(0, 20), steps.slice(-20)]) expect(Math.max(...edge.map(Math.abs))).toBeLessThan(0.6);
      expect(cameras.at(-1)!.center[1]).toBeCloseTo(BERLIN[1], 6);
    }
    expect([turned(-1), turned(0), turned(0.5), turned(1), turned(2)]).toEqual([0, 0, 0.5, 1, 1]);
  });

  it("depends on the time alone: any order of frames, a part of the whole trip, and the turn's own share of a longer ending", () => {
    const project = flights(AROUND);
    const forward = trip(project);
    const times = [0.5, 1.2, 2.9, 4.4, 6].map((after) => forward.duration - 6 + after);
    const want = times.map((at) => forward.frame(at).camera);
    const back = trip(project);
    expect([...times].reverse().map((at) => back.frame(at).camera).reverse()).toEqual(want);
    const [part] = videoParts(project, forward.routes, forward.paths);
    // (While it flies out, the route's own camera still settles in the whole video, on the flat map too.)
    times.forEach((at, i) => i > 1 && expect(turn(forward.frame(at, part).camera.center[1], want[i].center[1])).toBeCloseTo(0, 6));
    project.video.outro = 10;
    expect(goes(ending(project)).east).toBeCloseTo(360, 6);
  });

  it("a trip that ends elsewhere stops on the side that shows most of it, and never goes back and forth on the way", () => {
    // The last stop is ahead of that side, behind it, or about half the world away: all in one direction.
    for (const last of [100, 160, 175, -170, -160, -150]) for (const way of [1, -1]) {
      const cameras = ending(flights(([[10, -100], [0, -20], [0, 60], [5, last]] as LatLng[]).map(([lat, lng]) => [lat, lng * way])));
      const { steps, most, east } = goes(cameras);
      expect(steps.every((step) => step * way > -1e-6), `${last * way}`).toBe(true);
      expect(most, `${last}`).toBeLessThan(25);
      // With the half of the planet in view at both ends, every side comes past.
      expect(east * way, `${last}`).toBeGreaterThan(180);
      const middle = cameras.at(-1)!.center[1] * way;
      expect(middle, `${last}`).toBeGreaterThan(-10);
      expect(middle, `${last}`).toBeLessThan(60);
    }
  });

  it("the opening shows the whole planet from the side of the first stop, and doesn't turn", () => {
    const { frame } = trip(flights([SYDNEY, FRISCO, BERLIN, SYDNEY]));
    const { center, pitch } = frame(0).camera;
    expect(pitch).toBe(0);
    expect(angleBetween(center, SYDNEY)).toBeLessThan(1);
    expect(frame(0.6).camera.center).toEqual(center);
  });
});

describe("the size of the globe", () => {
  it("the whole planet stands above the distance card and clear of the title, in every shape of frame", () => {
    for (const aspect of ["16:9", "9:16", "1:1", "4:5"] as Aspect[]) for (const stats of [true, false]) {
      const project = flights(AROUND, { aspect, stats });
      const size = frameSize(project);
      const { center, zoom, shift } = ending(project).at(-1)!;
      const radius = discRadius(zoom, center[0], size);
      const middle = size.height / 2 - shift!;
      expect(middle + radius, `${aspect} above the card`).toBeLessThanOrEqual(stats ? cardTop(size.height) - 8 : size.height - 15);
      expect(middle - radius, aspect).toBeGreaterThanOrEqual(15);
      expect(size.width / 2 - radius, aspect).toBeGreaterThanOrEqual(15);
      // "Round the world" ends about 230 px from the left and 97 px from the top.
      expect(Math.hypot(Math.max(0, size.width / 2 - 230), Math.max(0, middle - 97)), `${aspect} beside or below the title`).toBeGreaterThan(radius);
      expect(radius * 2, `${aspect} not small`).toBeGreaterThan(250);
    }
  });

  it("a trip across the far north is seen from above it: in view, and the map's middle stays in the frame", () => {
    const [tromso, barrow, helsinki, fairbanks]: LatLng[] = [[69.6, 18.9], [71.3, -156.8], [60.2, 24.9], [64.8, -147.7]];
    // The last one is too wide for a view from there; without a card it needs no room either.
    for (const places of [[tromso, barrow], [helsinki, fairbanks], [[-54.8, -68.3], [-77.8, 166.7]], [[45, -100], [80, 80], [45, 80]]] as LatLng[][]) {
      for (const aspect of ["16:9", "9:16"] as Aspect[]) {
        const project = flights(places, { aspect });
        const { frames, duration, routes } = trip(project);
        const size = frameSize(project);
        for (const { camera } of frames([0, duration])) {
          if (places.length === 2) expect(Math.abs(camera.center[0]), "above it").toBeGreaterThan(65);
          // MapLibre moves the picture by half the frame at most; beyond that the marker came loose from the map.
          expect(Math.abs(camera.shift ?? 0), `${places[0]} ${aspect}`).toBeLessThanOrEqual(size.height / 2);
          for (const at of routes[0].points.map(globeView(camera, size))) {
            expect(at!.clear, "in front").toBe(0);
            expect(Math.abs(at!.x)).toBeLessThan(size.width / 2);
            expect(Math.abs(at!.y - (camera.shift ?? 0))).toBeLessThan(size.height / 2);
          }
        }
      }
    }
  });

  it("a trip on one side stands still there, all of it in view; a small one is framed as on the flat map", () => {
    for (const places of [[FRISCO, [40.7, -74]], [TOKYO, FRISCO], [[51.5, -0.1], [40.7, -74]], [BERLIN, [14, 100]]] as LatLng[][]) {
      const project = flights(places);
      expect(endingSeconds(project)).toBe(3);
      const { frames, duration, routes } = trip(project);
      const [first, last] = frames([duration - 1, duration]).map(({ camera }) => camera);
      expect(last).toEqual(first);
      expect(last.pitch).toBe(0);
      const size = frameSize(project);
      for (const at of routes[0].points.map(globeView(last, size))) {
        expect(at!.clear, "in front").toBe(0);
        expect(Math.abs(at!.x)).toBeLessThan(size.width / 2 - 20);
        expect(size.height / 2 + at!.y - last.shift!).toBeGreaterThan(size.height * 0.18);
        expect(size.height / 2 + at!.y - last.shift!).toBeLessThan(cardTop(size.height));
      }
      // Where both sides of the planet show, it stands above the card; else it fills the frame like a map.
      const radius = discRadius(last.zoom, last.center[0], size);
      if (radius * 2 < size.width) expect(size.height / 2 - last.shift! + radius).toBeLessThan(cardTop(size.height));
    }
    const small = flights([BERLIN, [48.1, 11.6], [50.1, 14.4]]);
    const onGlobe = trip(small);
    const cameras = onGlobe.frames([0, onGlobe.duration]).map(({ camera }) => camera);
    small.video.view = "flat";
    const flat = trip(small);
    expect(cameras).toEqual(flat.frames([0, flat.duration]).map(({ camera }) => camera));
    expect(cameras[1].pitch).toBe(40);
  });
});

describe("the ending's length and choice", () => {
  it("automatic: 6 s when the globe turns, else 3 s; seconds set by hand stay until they are made automatic again", () => {
    const project = flights(AROUND);
    const { routes, paths } = trip(project);
    const total = () => buildTimeline(project, routes, paths).duration - 2 - 3 * SECONDS;
    expect(total()).toBe(TURNING_SECONDS);
    project.video.view = "flat";
    expect(total()).toBe(3);
    project.video.endShows = "turn";
    expect(total(), "the flat map can't turn").toBe(3);
    project.video.view = "globe";
    for (const [shows, seconds] of [["stop", 3], ["turn", 6], ["auto", 6]] as const) {
      project.video.endShows = shows;
      expect(total(), shows).toBe(seconds);
    }
    expect(setLength(project, { kind: "ending" }, 4)).toBe(true);
    expect([project.video.outro, total()]).toEqual([4, 4]);
    autoLength(project, { kind: "ending" });
    expect([project.video.outro, lengthOf(project, { kind: "ending" })]).toEqual([null, 6]);
    // A moved stop changes it at once.
    Object.assign(project.stops[1], { lat: 48, lng: 11 });
    Object.assign(project.stops[2], { lat: 47, lng: 9 });
    expect(endingSeconds(project)).toBe(3);
  });

  it("a few seconds set for an ending that stood still don't become a whirl: the whole globe stands still, until the turn is chosen", () => {
    for (const outro of [0.5, 3]) {
      const project = flights(AROUND, { outro });
      const late = ending(project, outro / 60).slice(45);
      const { zoom, shift, center } = ending(flights(AROUND)).at(-1)!;
      expect(late.at(-1)).toMatchObject({ zoom, shift });
      expect(turn(late.at(-1)!.center[1], center[1])).toBeCloseTo(0, 6);
      expect(new Set(late.map(({ center }) => center[1])).size, "still").toBe(1);
      project.video.endShows = "turn";
      expect(goes(ending(project, outro / 60)).east).toBeCloseTo(360, 6);
    }
  });

  it("the map's view is taken once, and only while the map shows; choosing it again goes back to it", () => {
    const { video } = flights(AROUND);
    const project = { video } as Project;
    const map = { center: [47, 8] as LatLng, zoom: 6, pitch: 0, bearing: 0 };
    try {
      expect(chooseEnding(project, "view"), "no map yet").toBe(false);
      pictures.map = () => map;
      playhead.view = "video";
      expect(chooseEnding(project, "view"), "the map is behind the video").toBe(false);
      expect([video.endShows, video.endView]).toEqual(["auto", null]);
      playhead.view = "map";
      expect(chooseEnding(project, "view")).toBe(true);
      expect(video).toMatchObject({ endShows: "view", endView: map });
      chooseEnding(project, "auto");
      map.zoom = 9;
      playhead.view = "video";
      expect(chooseEnding(project, "view")).toBe(true);
      expect(video).toMatchObject({ endShows: "view", endView: { zoom: 6 } });
      playhead.view = "map";
      expect(takeEndView(project)).toBe(true);
      expect(video.endView).toMatchObject({ zoom: 9 });
    } finally {
      playhead.view = "map";
      pictures.map = () => null;
    }
  });

  it("each part decides for its own stretch", () => {
    const project = flights([BERLIN, [48.1, 11.6], TOKYO, FRISCO, BERLIN]);
    project.video.cuts = [project.stops[1].id];
    const { routes, paths, frame } = trip(project);
    const parts = videoParts(project, routes, paths);
    expect(parts.map((part) => part.outro)).toEqual([3, 6]);
    const over = (part: (typeof parts)[number], from: number) => Array.from({ length: 120 }, (_, i) => frame(part.intro + part.end - part.start + from + (i / 119) * (part.outro - from), part).camera);
    expect(goes(over(parts[0], 1.9)).east).toBe(0);
    expect(goes(over(parts[1], 0)).most).toBeGreaterThan(1);
  });

  it("ends on the view chosen on the map or on the last stop, with the distance card, on the flat map too", () => {
    const view = { name: "Your view", center: [47, 8] as LatLng, zoom: 6, pitch: 0, bearing: 20 };
    for (const map of ["globe", "flat"] as const) {
      const project = flights([BERLIN, TOKYO], { view: map, endShows: "view", endView: view });
      project.video.view3d.mode = "free";
      const end = () => { const { frame, duration } = trip(project); return frame(duration); };
      expect(end().camera).toMatchObject({ center: [47, 8], zoom: 6, bearing: 20 });
      expect(end().overlay.stats?.opacity).toBe(1);
      project.video.endShows = "stop";
      expect(angleBetween(end().camera.center, TOKYO)).toBeLessThan(0.01);
      expect(end().camera.zoom).toBeGreaterThanOrEqual(10);
      expect(end().overlay.stats?.opacity).toBe(1);
    }
    // Any trip can turn when asked to.
    expect(goes(ending(flights([BERLIN, [48.1, 11.6]], { endShows: "turn" }))).most).toBeGreaterThan(2);
  });

  it("a file keeps the choice and the automatic length; old and broken ones give what they always did", () => {
    const view = { name: "Home", center: [47, 8] as LatLng, zoom: 6, pitch: 10, bearing: 20 };
    const read = (video: object) => { const file = JSON.parse(JSON.stringify(serializeProject(flights(AROUND)))); const data = typeof file === "string" ? JSON.parse(file) : file; data.video = { ...data.video, ...video }; return readProject(data).video; };
    expect(read({})).toMatchObject({ outro: null, endShows: "auto", endView: null });
    expect(read({ endShows: "view", endView: view, outro: 4 })).toMatchObject({ outro: 4, endShows: "view", endView: view });
    expect(read({ outro: undefined, endShows: undefined })).toMatchObject({ outro: 0, endShows: "auto" });
    expect(read({ outro: 2.5 }).outro).toBe(2.5);
    expect(read({ outro: "long", endShows: "sideways" })).toMatchObject({ outro: 0, endShows: "auto" });
    expect(read({ endShows: "view", endView: { center: [400, 8] } })).toMatchObject({ endShows: "auto", endView: null });
  });
});
