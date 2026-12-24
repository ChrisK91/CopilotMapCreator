import { describe, expect, it } from "vitest";
import { toWorld } from "../../../src/model/camera";
import { applyPreset, CAMERA_PRESETS } from "../../../src/model/cameraPresets";
import { applyPace } from "../../../src/model/pace";
import { videoParts } from "../../../src/model/parts";
import { createStop } from "../../../src/model/project";
import { setSectionTitle, startSection } from "../../../src/model/sections";
import type { LatLng, Leg, Project } from "../../../src/model/types";
import { demo } from "../../fixtures/demo";
import { routed } from "../../fixtures/routed";
import { framePx, scrubTime, trip, turn } from "../helpers/frames";

// The camera, frame by frame. These checks used to scrub the preview in a browser (load the trip, open the preview,
// move the scrubber, read the stage's zoom, centre and bearing); a frame is a function of the project, so they ask
// describeFrame directly. the `camera-steady` browser spec still checks that the preview shows what describeFrame says (the contract check).

/** A two-stop trip along 11° E with one GPX leg (a road that swings left and right), the way the browser tests build it. */
function serpentine(track: LatLng[], extra: Partial<Leg> = {}): Project {
  const project = demo("solo");
  const team = project.teams[0];
  team.stopIds = team.stopIds.slice(0, 2);
  const [a, b] = team.stopIds.map((id) => project.stops.find((stop) => stop.id === id)!);
  Object.assign(a, { lat: 47.0, lng: 11.0 });
  Object.assign(b, { lat: 47.3, lng: 11.0 });
  team.legs = [Object.assign(team.legs[0], { mode: "gpx", track, duration: 20, autoDuration: false, hold: 0, camera: "auto", zoom: null, keys: [], shot: null, event: "" }, extra)];
  Object.assign(project.video, { intro: 0, outro: 0 });
  Object.assign(project.video.camera, { mode: "follow", zoom: 12, lookAhead: 0, offsetX: 0, offsetY: 0, maxSpeed: 0 });
  return project;
}
const wave = (amplitude: number, waves: number) => Array.from({ length: 401 }, (_, i): LatLng => [47.0 + (i * 0.3) / 400, 11.0 + amplitude * Math.sin((i / 400) * 2 * Math.PI * waves)]);

describe("every team in view", () => {
  it("a camera step shows its area while all teams stay in view", () => {
    const project = demo("race");
    Object.assign(project.video, { intro: 0, outro: 0, follow: "all" });
    Object.assign(project.video.camera, { zoom: 10, maxSpeed: 0 });
    Object.assign(project.teams[0].legs[0], { hold: 3, shot: { kind: "area", name: "Mallorca", bounds: [39.3, 2.3, 39.95, 3.5] } });
    const t = trip(project);
    const [arriving, shot] = t.frames([3.9, 5.5]).map((frame) => frame.camera.zoom);
    expect(shot).toBeLessThan(arriving - 1);
  });
});

describe("tile levels", () => {
  const project = demo("solo");
  Object.assign(project.video, { intro: 3, introHold: 0, outro: 0, headline: "", subtitle: "" });
  Object.assign(project.video.camera, { zoom: 10, maxSpeed: 0 });
  const samples = trip(project).sweep(0, 3, 0.05).map(({ at, frame }) => ({ at, zoom: frame.camera.zoom, fades: frame.levels }));

  it("new features fade in after the camera zooms into their level", () => {
    const after = samples.filter((s) => s.zoom >= 9.0 && s.zoom < 9.6).map((s) => s.fades[9] ?? 1);
    expect(after.length).toBeGreaterThan(0);
    expect(Math.min(...after)).toBeLessThan(0.5);
    expect(Math.max(...after)).toBeGreaterThan(Math.min(...after));
  });

  it("the fade is gradual, not a jump", () => {
    // Only levels on screen in both frames count: below a level, its features aren't drawn at all.
    const steps = samples.slice(1).flatMap((b, i) => {
      const a = samples[i];
      return Array.from({ length: 8 }, (_, k) => k + 6).filter((level) => level <= Math.min(a.zoom, b.zoom) - 0.05).map((level) => Math.abs((b.fades[level] ?? 1) - (a.fades[level] ?? 1)));
    });
    expect(Math.max(...steps)).toBeLessThan(0.6);
  });

  it("a camera that stays on one level fades nothing", () => {
    const settled = trip(project).frame(5);
    expect(settled.camera.zoom).toBeCloseTo(10, 1);
    expect(settled.levels).toEqual({});
  });
});

describe("fast legs", () => {
  // Guard: "A fast leg's zoom wavering across a tile level". Close follow on the demo used to give 9.02, 8.98, 9.02 …
  it("the zoom doesn't waver across a tile level", () => {
    const project = demo("solo");
    project.teams[0].legs.forEach((leg) => Object.assign(leg, { autoDuration: true, camera: "auto", zoom: null }));
    applyPreset(project.video, CAMERA_PRESETS.find((preset) => preset.id === "close")!);
    Object.assign(project.video, { intro: 0, outro: 0 });
    const { paths } = routed(project);
    applyPace(project, paths);
    const t = trip(project);
    const zooms = Array.from({ length: 251 }, (_, k) => t.frame(scrubTime(k * 4, t.duration)).camera.zoom);
    // Back and forth: the level changes and changes back within 8 s of video.
    const changes = zooms.flatMap((zoom, i) => (i > 0 && Math.floor(zoom + 1e-6) !== Math.floor(zooms[i - 1] + 1e-6) ? [i] : []));
    const step = t.duration / 250;
    const wavers = changes.slice(1).filter((b, k) => (b - changes[k]) * step < 8 && Math.floor(zooms[changes[k] - 1] + 1e-6) === Math.floor(zooms[b] + 1e-6)).length;
    expect(wavers, `${changes.length} level changes in ${t.duration.toFixed(0)} s`).toBeLessThanOrEqual(1);
  });

  /** A flight of 4000 km at zoom 10, then a drive of 7 km (or `change`d): every frame of it. */
  const landing = (pause: number, curve: Leg["easing"] = "ease", change: (legs: Leg[], end: { lat: number; lng: number }, project: Project) => void = () => {}) => {
    const project = serpentine([]);
    const team = project.teams[0];
    const [a, b] = team.stopIds.map((id) => project.stops.find((stop) => stop.id === id)!);
    const c = createStop("C", 25.05, 55.05);
    project.stops.push(c);
    Object.assign(a, { lat: 50, lng: 8 });
    Object.assign(b, { lat: 25, lng: 55 });
    team.stopIds.push(c.id);
    team.legs = [{ ...team.legs[0], mode: "flight", track: null, zoom: 10, duration: 10, hold: pause, easing: curve }, { ...team.legs[0], mode: "road", track: null, zoom: 12, duration: 4 }];
    project.video.camera.maxSpeed = 480;
    change(team.legs, c, project);
    const t = trip(project);
    const cameras = t.sweep(0, t.duration, 1 / 30).map(({ frame }) => frame.camera);
    const rush = cameras.slice(1).map((camera, i) => Math.abs(camera.zoom - cameras[i].zoom) * 30);
    /** The furthest the map moves on the screen from one frame to the next. */
    const scroll = Math.max(...cameras.slice(1).map(({ zoom, center }, i) => {
      const [[x, y], [fromX, fromY]] = [toWorld(center), toWorld(cameras[i].center)];
      return 512 * 2 ** zoom * Math.hypot(x - fromX, y - fromY);
    }));
    return { cameras, scroll, at: (time: number) => cameras[Math.round(time * 30)].zoom, rush: Math.max(...rush), jolt: Math.max(...rush.slice(1).map((step, i) => Math.abs(step - rush[i]))) };
  };
  it("a fast leg lands on the zoom that was set when a much slower one follows, without a rush", () => {
    const { at, rush, jolt } = landing(3);
    expect(at(5)).toBeLessThan(6);
    expect(Math.abs(at(10.2) - 10)).toBeLessThan(0.5);
    expect(at(11)).toBeCloseTo(at(10.9), 3); // the pause holds it
    expect(rush).toBeLessThan(5);
    expect(jolt).toBeLessThan(1);
    // Without a pause, and at a steady pace (where the limit stays until the marker has arrived), too.
    for (const other of [landing(0), landing(3, "linear")]) {
      expect(other.rush).toBeLessThan(5.5);
      expect(other.jolt).toBeLessThan(1.2);
    }
  });

  it("from the whole of a fast leg straight to a close, slow one, the camera takes its time", () => {
    for (const curve of ["ease", "linear"] as const) {
      const { rush, jolt } = landing(0, curve, ([flight]) => { flight.camera = "overview"; });
      expect(rush, curve).toBeLessThan(5);
      expect(jolt, curve).toBeLessThan(1);
    }
  });

  it("straight from a flight into a walk, the map doesn't race", () => {
    const { scroll } = landing(0, "ease", ([flight, walk], end, project) => {
      Object.assign(end, { lat: 25.007, lng: 55.006 });
      Object.assign(walk, { mode: "line", zoom: null });
      flight.zoom = null;
      project.video.camera.zoom = null;
    });
    // The limit is 16 px a frame; landing may take it a little further.
    expect(scroll).toBeLessThan(24);
  });

  it("a very steady camera lands without a kink and holds in the pause", () => {
    const { cameras, rush, jolt } = landing(4, "ease", (_, __, project) => { project.video.camera.damping = 2.5; });
    expect(rush).toBeLessThan(5);
    expect(jolt).toBeLessThan(1);
    const [arrived, later] = [cameras[10.3 * 30], cameras[12 * 30 - 1]].map(({ center }) => toWorld(center));
    expect(512 * 2 ** 10 * Math.hypot(later[0] - arrived[0], later[1] - arrived[1])).toBeLessThan(4);
  });

  it("pauses between legs of the same pace keep the zoom", () => {
    const project = demo("solo");
    project.teams[0].legs.forEach((leg) => Object.assign(leg, { autoDuration: true, camera: "auto", zoom: null, hold: 3 }));
    applyPreset(project.video, CAMERA_PRESETS.find((preset) => preset.id === "close")!);
    Object.assign(project.video, { intro: 0, outro: 0 });
    applyPace(project, routed(project).paths);
    const t = trip(project);
    const zooms = t.sweep(0, t.duration, 1 / 30).map(({ frame }) => frame.camera.zoom);
    expect(zooms.filter((zoom, i) => i > 0 && Math.floor(zoom + 1e-6) !== Math.floor(zooms[i - 1] + 1e-6)).length).toBeLessThanOrEqual(3);
    expect(Math.max(...zooms.slice(1).map((zoom, i) => Math.abs(zoom - zooms[i]) * 30))).toBeLessThan(1);
  });

  it("a close camera zooms out on a fast leg, unless the zoom is kept", () => {
    const project = demo("solo");
    Object.assign(project.video, { intro: 0, outro: 0, headline: "", subtitle: "" });
    Object.assign(project.video.camera, { zoom: 12, maxSpeed: 480 });
    expect(trip(project).frame(2).camera.zoom).toBeLessThan(9);
    project.video.camera.maxSpeed = 0;
    expect(trip(project).frame(2).camera.zoom).toBeCloseTo(12, 1);
  });
});

describe("opening", () => {
  it("the overview holds as long as chosen before the flight in", () => {
    const project = demo("solo");
    Object.assign(project.video, { intro: 2, introHold: 0.7, outro: 0, headline: "", subtitle: "" });
    Object.assign(project.video.camera, { zoom: 12, maxSpeed: 0 });
    const holding = trip(project).frame(1).camera.zoom;
    project.video.introHold = 0;
    const flying = trip(project).frame(1).camera.zoom;
    expect(flying).toBeGreaterThan(holding + 1);
  });

  describe("start view", () => {
    const view = { name: "Your view", center: [47.0, 8.0] as LatLng, zoom: 9, pitch: 0, bearing: 90 };
    const open = (startView: typeof view | null, extra: (project: Project) => void = () => {}) => {
      const project = demo("solo");
      Object.assign(project.video, { intro: 2, introHold: 0.35, outro: 0, startView, headline: "", subtitle: "" });
      Object.assign(project.video.camera, { zoom: 12, maxSpeed: 0 });
      extra(project);
      return trip(project);
    };

    it("the first frame shows the chosen view (flat video: north up), the whole trip without one", () => {
      const first = open(view).frame(0).camera;
      expect(first.center[0]).toBeCloseTo(47, 2);
      expect(first.center[1]).toBeCloseTo(8, 2);
      expect(first.zoom).toBeCloseTo(9, 2);
      expect(Math.abs(first.bearing)).toBeLessThan(1);
      const whole = open(null).frame(0).camera;
      expect(Math.abs(whole.zoom - 9)).toBeGreaterThan(0.5);
      expect(Math.abs(whole.bearing)).toBeLessThan(1);
    });

    it("turns the start bearing and the fly-in goes one way round (Free 3D, turning with the route)", () => {
      const t = open({ ...view, bearing: 170, pitch: 50 }, (project) => Object.assign(project.video.view3d, { mode: "free", pitch: 60, bearing: 0, turn: "route", terrain: false }));
      const bearings = Array.from({ length: 21 }, (_, i) => t.frame(0.1 * i).camera.bearing);
    const steps = bearings.slice(1).map((b, i) => turn(bearings[i], b));
      expect(Math.abs(turn(bearings[0], 170))).toBeLessThan(1);
      expect(Math.max(...steps) * Math.min(...steps)).toBeGreaterThanOrEqual(-1);
      expect(Math.max(...steps.map(Math.abs))).toBeLessThan(30);
    });

    it("in a flat video the start view is flat and north up", () => {
      expect(Math.abs(open({ ...view, bearing: 120 }).frame(0).camera.bearing)).toBeLessThan(1);
    });
  });
});

describe("damping", () => {
  it("a very steady camera sways far less on a serpentine", () => {
    const sway = (damping: number) => {
      const project = serpentine(wave(0.027, 22));
      project.video.camera.damping = damping;
      const t = trip(project);
      const xs = Array.from({ length: 141 }, (_, i) => t.frame(scrubTime(150 + i * 5, t.duration)).camera.center[1]);
      return xs.slice(1).reduce((sum, x, i) => sum + Math.abs(x - xs[i]), 0);
    };
    const [normal, steady] = [sway(0), sway(2.5)];
    expect(steady, `${normal.toFixed(4)}° normal`).toBeLessThan(normal * 0.35);
  });
});

describe("turning with the route", () => {
  // Guard: "A half-circle blend keeps its way round". A road south that swings a little, then a leg back north: the
  // blend between them turns half a circle, and the wobbling heading must not flip the way round.
  it("a half-circle blend to the next leg turns smoothly", () => {
    const project = serpentine(wave(0.01, 2.5));
    const team = project.teams[0];
    const c = createStop("C", 47.3, 11.06);
    project.stops.push(c);
    const [a, b] = team.stopIds.map((id) => project.stops.find((stop) => stop.id === id)!);
    Object.assign(a, { lat: 47.3, lng: 11.0 });
    Object.assign(b, { lat: 47.0, lng: 11.0 });
    team.stopIds = [a.id, b.id, c.id];
    const south = Array.from({ length: 401 }, (_, i): LatLng => [47.3 - (i * 0.3) / 400, 11.0 + 0.01 * Math.sin((i / 400) * 2 * Math.PI * 2.5)]);
    const north = Array.from({ length: 101 }, (_, i): LatLng => [47.0 + (i * 0.3) / 100, 11.0 + (0.06 * i) / 100]);
    team.legs = [{ ...team.legs[0], track: south, duration: 10 }, { ...team.legs[0], track: north, duration: 10 }];
    Object.assign(project.video.camera, { damping: 0, blend: 0.3 });
    Object.assign(project.video.view3d, { mode: "free", pitch: 50, bearing: 0, turn: "route", terrain: false });
    const t = trip(project);
    const bearings = Array.from({ length: 95 }, (_, i) => t.frame(scrubTime(330 + i * 2, t.duration)).camera.bearing);
    const steps = bearings.slice(1).map((bearing, i) => Math.abs(turn(bearings[i], bearing)));
    const total = Math.abs(bearings.slice(1).reduce((sum, bearing, i) => sum + turn(bearings[i], bearing), 0));
    expect(Math.max(...steps), `turned ${total.toFixed(0)}°`).toBeLessThan(25);
    expect(total).toBeGreaterThan(120);
  });

  // The heading passed the opposite of where the move turns to, and the way round flipped: up to 180° in one frame.
  it("a camera move that turns keeps its way round while the road turns, flowing or not", () => {
    const ring = (degrees: number) => Array.from({ length: 401 }, (_, i): LatLng => { const a = ((i / 400) * degrees * Math.PI) / 180; return [47 + 0.1 * Math.sin(a), 11 + 0.15 * (1 - Math.cos(a))]; });
    for (const degrees of [200, 330]) for (const bearing of [-90, 90, 170]) for (const [flowing, timed] of [[false, {}], [true, {}], [false, { seconds: 6, anchor: "end" as const }]] as const) {
      const track = ring(degrees);
      const project = serpentine(track, { keys: [{ at: 0.8, zoom: null, angle: { pitch: 30, bearing }, look: null, ...timed }] });
      project.teams[0].stopIds.forEach((id, i) => Object.assign(project.stops.find((stop) => stop.id === id)!, { lat: track[i * 400][0], lng: track[i * 400][1] }));
      project.video.camera.flowing = flowing;
      Object.assign(project.video.view3d, { mode: "free", pitch: 50, bearing: 0, turn: "route", terrain: false });
      const t = trip(project);
      const bearings = t.sweep(0, t.duration, 1 / 30).map(({ frame }) => frame.camera.bearing);
      expect(Math.max(...bearings.slice(1).map((b, i) => Math.abs(turn(bearings[i], b)))), `${degrees}° road, to ${bearing}°${flowing ? ", flowing" : ""}${"seconds" in timed ? ", 6 s" : ""}`).toBeLessThan(6);
      expect(Math.abs(turn(bearings.at(-1)!, bearing))).toBeLessThan(0.1);
    }
  });

  // Right at a stop, rounding put "the start of the next leg" at the end of the last one: 2 zoom levels off, in one frame.
  it("legs with their own zoom and turn go over without a jump, whatever the pause between them", () => {
    const project = serpentine([]);
    const team = project.teams[0];
    const spots: LatLng[] = [[47, 11], [47.3, 11.4], [47.2, 11.9], [47.6, 11.5], [44, 20]];
    project.stops = spots.map(([lat, lng], i) => createStop(`S${i}`, lat, lng));
    team.stopIds = project.stops.map((stop) => stop.id);
    const base = { ...team.legs[0], mode: "road" as const, track: null };
    const angle = (bearing: number | "route") => ({ pitch: 40, bearing });
    team.legs = [{ ...base, duration: 3, hold: 1.9 }, { ...base, duration: 3, hold: 2, zoom: 14, angle: angle(200) }, { ...base, duration: 12, hold: 1.9, zoom: 9, angle: angle("route") }, { ...base, mode: "flight", duration: 12, angle: angle(90) }];
    Object.assign(project.video.camera, { zoom: 11, maxSpeed: 480 });
    Object.assign(project.video.view3d, { mode: "free", pitch: 50, bearing: 30, turn: "fixed", terrain: false });
    const t = trip(project);
    const cameras = t.sweep(0, t.duration, 1 / 30).map(({ frame }) => frame.camera);
    const jolt = (step: (a: (typeof cameras)[0], b: (typeof cameras)[0]) => number) => {
      const steps = cameras.slice(1).map((camera, i) => step(cameras[i], camera));
      return Math.max(...steps.slice(1).map((value, i) => Math.abs(value - steps[i])));
    };
    expect(jolt((a, b) => b.zoom - a.zoom)).toBeLessThan(0.1);
    expect(jolt((a, b) => turn(a.bearing, b.bearing))).toBeLessThan(3);
  });

  // Up a path and down the same one: what was just before the top and just after it are opposite directions, and the
  // heading across it flipped by 145° in one frame.
  it("at the top of a way there and back the camera swings round", () => {
    const up = Array.from({ length: 201 }, (_, i): LatLng => [47.0 + (i * 0.02) / 200, 11.0 + 0.001 * Math.sin((i / 200) * 9)]);
    const down = [...up].reverse();
    const steps = (legs: LatLng[][], pause: number) => {
      const project = serpentine(up);
      const team = project.teams[0];
      const [a, b] = team.stopIds.map((id) => project.stops.find((stop) => stop.id === id)!);
      const c = createStop("C", 47.0, 11.0);
      project.stops.push(c);
      Object.assign(a, { lat: 47.0, lng: 11.0 });
      Object.assign(b, legs.length > 1 ? { lat: up[200][0], lng: up[200][1] } : { lat: 47.0, lng: 11.0 });
      if (legs.length > 1) team.stopIds.push(c.id);
      team.legs = legs.map((track, i) => ({ ...team.legs[0], track, duration: legs.length > 1 ? 6 : 12, hold: i ? 0 : pause }));
      Object.assign(project.video.camera, { zoom: 15, maxSpeed: 480 });
      Object.assign(project.video.view3d, { mode: "free", pitch: 50, bearing: 0, turn: "route", terrain: false });
      const t = trip(project);
      const bearings = t.sweep(0, t.duration, 1 / 30).map(({ frame }) => frame.camera.bearing);
      return bearings.slice(1).map((bearing, i) => Math.abs(turn(bearings[i], bearing)));
    };
    for (const pause of [0, 0.3, 3]) expect(Math.max(...steps([up, down], pause)), `pause ${pause}`).toBeLessThan(8);
    expect(Math.max(...steps([[...up, ...down.slice(1)]], 0)), "in one track").toBeLessThan(8);
  });
});

describe("camera moves", () => {
  it("the zoom changes where the move is", () => {
    const project = demo("solo", 4, 0);
    Object.assign(project.video, { intro: 0, outro: 0 });
    Object.assign(project.video.camera, { zoom: 10, maxSpeed: 0 });
    project.teams[0].legs[0].keys = [{ at: 0.5, zoom: 7, angle: null, look: null }];
    const [early, late] = trip(project).frames([0.3, 3.0]).map((frame) => frame.camera.zoom);
    expect(early).toBeCloseTo(10, 0);
    expect(late).toBeCloseTo(7, 0);
  });
});

describe("title cards in a part", () => {
  it("the part chip shows during the part's opening and gives way to the section's card", () => {
    const project = demo("solo");
    Object.assign(project.video, { intro: 2, outro: 2, partIntro: true, partLabel: true });
    const start = project.teams[0].stopIds[1];
    startSection(project, start);
    setSectionTitle(project, start, true);
    const t = trip(project);
    const part = videoParts(project, t.routes, t.paths)[1];
    const [opening, leaving] = t.frames([1, 3], part).map((frame) => frame.overlay);
    expect(opening.toast?.text).toContain("Part 2/");
    expect(opening.title ?? null).toBeNull();
    expect(leaving.title?.opacity).toBe(1);
    expect(leaving.toast).toBeNull();
    // The card changes no timing: the parts are as long as without it.
    const length = part.end - part.start;
    setSectionTitle(project, start, false);
    const plain = videoParts(project, t.routes, t.paths)[1];
    expect(plain.end - plain.start).toBeCloseTo(length, 6);
  });
});

describe("nothing to snap or breathe for", () => {
  const zooms = (t: ReturnType<typeof trip>) => {
    const list = t.sweep(0, t.duration, 1 / 30).map(({ frame }) => frame.camera.zoom);
    const rates = list.slice(1).map((zoom, i) => 30 * (zoom - list[i]));
    return { list, fastest: Math.max(...rates.map(Math.abs)), kink: Math.max(...rates.slice(1).map((rate, i) => Math.abs(rate - rates[i]))) };
  };
  /** A flight of 4 s straight into a short drive. */
  const landing = (easing: Leg["easing"], hold: number, camera: Leg["camera"] = "overview", first: Leg["camera"] = "follow", limit = 480) => {
    const project = demo("solo");
    const team = project.teams[0];
    team.stopIds = team.stopIds.slice(0, 3);
    team.stopIds.forEach((id, i) => Object.assign(project.stops.find((stop) => stop.id === id)!, [{ lat: 25.25, lng: 55.36 }, { lat: -4.67, lng: 55.52 }, { lat: -4.62, lng: 55.45 }][i]));
    const plain = { autoDuration: false, zoom: null, keys: [], waits: [], cameraStops: [], shot: null, event: "" };
    team.legs = [Object.assign(team.legs[0], plain, { mode: "flight", duration: 4, easing, hold, camera: first }), Object.assign(team.legs[1], plain, { mode: "road", duration: 5, hold: 0, camera })];
    Object.assign(project.video, { intro: 0, outro: 0 });
    Object.assign(project.video.camera, { zoom: 10, lookAhead: 0, offsetX: 0, offsetY: 0, maxSpeed: limit });
    return trip(project);
  };

  it("a fast leg straight into a close whole leg goes on moving in as that leg begins", () => {
    for (const easing of ["linear", "ease"] as const) for (const hold of [0, 1]) {
      const t = landing(easing, hold);
      const { list, fastest, kink } = zooms(t);
      expect(fastest, `${easing}, ${hold} s`).toBeLessThan(9);
      expect(kink, `${easing}, ${hold} s`).toBeLessThan(4);
      // It is there after two seconds, and stands still from then on.
      const after = list.slice(Math.round(30 * (4 + Math.max(hold, 2) + 0.1)));
      expect(Math.max(...after) - Math.min(...after)).toBeLessThan(1e-6);
    }
  });

  it("from a whole fast leg into another close view, or without a speed limit into a following one, too", () => {
    for (const [camera, limit] of [["overview", 480], ["fixed", 480], ["follow", 0]] as const) for (const easing of ["linear", "ease"] as const) for (const hold of [0, 1]) {
      const { fastest, kink } = zooms(landing(easing, hold, camera, "overview", limit));
      expect(fastest, `${camera}, ${easing}, ${hold} s`).toBeLessThan(11);
      expect(kink, `${camera}, ${easing}, ${hold} s`).toBeLessThan(2);
    }
  });

  it("a very steady camera doesn't zoom out at sharp bends", () => {
    const corners = Array.from({ length: 601 }, (_, i): LatLng => [47 + (i * 0.05) / 600, 11 + 0.4 * (Math.abs(((i / 200) % 1) - 0.5) * 4 - 1)]);
    const make = (damping: number) => {
      const project = serpentine(corners, { duration: 16 });
      Object.assign(project.stops.find((stop) => stop.id === project.teams[0].stopIds[0])!, { lat: corners[0][0], lng: corners[0][1] });
      Object.assign(project.stops.find((stop) => stop.id === project.teams[0].stopIds[1])!, { lat: corners[600][0], lng: corners[600][1] });
      applyPreset(project.video, CAMERA_PRESETS.find((preset) => preset.id === "close")!);
      Object.assign(project.video, { aspect: "9:16" });
      project.video.camera.damping = damping;
      return zooms(trip(project)).list;
    };
    const [plain, steady] = [make(0), make(2.5)];
    expect(Math.max(...plain.map((zoom, i) => Math.abs(zoom - steady[i])))).toBeLessThan(0.1);
  });

  it("from a whole leg or a fixed place a steadied camera moves on to where the next leg begins, without a speed limit too", () => {
    for (const camera of ["overview", "fixed"] as const) {
      // One way in two halves, cut at the top of a bend: the average there is off the marker.
      const way = wave(0.03, 1.5);
      const project = serpentine(way.slice(0, 201), { duration: 6, camera });
      const team = project.teams[0];
      const end = createStop("End", ...way[400]);
      project.stops.push(end);
      team.stopIds.push(end.id);
      Object.assign(project.stops.find((stop) => stop.id === team.stopIds[1])!, { lat: way[200][0], lng: way[200][1] });
      team.legs.push({ ...structuredClone(team.legs[0]), track: way.slice(200), camera: "follow" });
      project.video.camera.damping = 2.5;
      const [before, at, after] = trip(project).frames([6 - 1 / 30, 6 + 1e-4, 6 + 1 / 30]).map((frame) => frame.camera);
      expect(framePx(before, at), camera).toBeLessThan(2 * framePx(at, after));
    }
  });
});
