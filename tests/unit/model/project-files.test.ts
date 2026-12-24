import { describe, expect, it } from "vitest";
import { exampleProject } from "../../../src/model/example";
import { FORMAT, MAX_STOPS, MAX_TEAMS, readProject, readStyle, serializeProject, serializeStyle, moveStopInTeam, removeStopFromTeam, createStop, emptyProject, joinOptions, STYLE_FORMAT } from "../../../src/model/project";
import { addTracks, joinTracks } from "../../../src/model/gpx";
import type { Team } from "../../../src/model/types";
import { PRESETS, defaultTheme, themeFromPreset, untilOf, withStreetMap, type LayerId } from "../../../src/model/themes";

const stop = (id: string, name: string, lat = 50, lng = 8) => ({ id, name, lat, lng });
const file = (extra: object = {}) => ({
  format: FORMAT,
  version: 3,
  stops: [stop("a", "A"), stop("b", "B", 50, 9), stop("c", "C", 50, 10)],
  teams: [{ id: "team-1", name: "Bears", stopIds: ["a", "b", "c"], legs: [{ mode: "rail", duration: 4 }, { mode: "walk", duration: 8 }] }],
  ...extra,
});

describe("reading project files", () => {
  it("rejects anything that is not a project of a known version", () => {
    for (const bad of [null, undefined, 5, "text", {}, { format: "other" }, { format: FORMAT }, { format: FORMAT, version: 9 }]) expect(() => readProject(bad)).toThrow(/not a valid Waypoint Slop project/);
  });

  it("rejects too many stops or teams, and a file without teams", () => {
    const many = Array.from({ length: MAX_STOPS + 1 }, (_, i) => stop(`s${i}`, `S${i}`));
    expect(() => readProject(file({ stops: many }))).toThrow();
    expect(() => readProject(file({ teams: [] }))).toThrow();
    expect(() => readProject(file({ teams: Array.from({ length: MAX_TEAMS + 1 }, () => ({ stopIds: [] })) }))).toThrow();
  });

  it("a zoom at the end of a leg becomes a camera move on arrival, which keeps its place among moves that are close", () => {
    const legs = [{ mode: "rail", zoomEnd: 9, keys: [{ at: 0.4, zoom: 7, look: { name: "Peak", lat: 47, lng: 11 } }, { at: 0.2, zoom: 6 }] }, { mode: "walk", keys: [{ at: 1, zoom: 12, seconds: 3 }, { at: 0.995, zoom: 5 }] }];
    const [first, second] = readProject(file({ teams: [{ id: "team-1", name: "Bears", stopIds: ["a", "b", "c"], legs }] })).teams[0].legs;
    expect(first.keys.map(({ at, zoom, seconds }) => [at, zoom, seconds])).toEqual([[0.2, 6, undefined], [0.4, 7, undefined], [1, 9, undefined]]);
    expect(first.keys[2].look?.name).toBe("Peak"); // the camera doesn't swing back to the marker
    expect(second.keys.map(({ at, zoom }) => [at, zoom])).toEqual([[0.99, 5], [1, 12]]);
  });

  it("opens a version 3 file: stops get new ids, teams follow them, legs read their settings", () => {
    const project = readProject(file());
    expect(project.stops.map((s) => s.name)).toEqual(["A", "B", "C"]);
    expect(project.stops.map((s) => s.id)).not.toContain("a");
    const team = project.teams[0];
    expect(team.stopIds).toEqual(project.stops.map((s) => s.id));
    expect(team.legs.map((l) => [l.mode, l.duration])).toEqual([["rail", 4], ["walk", 8]]);
    expect(team.name).toBe("Bears");
  });

  it("keeps working with broken values: unknown modes, out-of-range numbers and bad colours fall back to defaults", () => {
    const project = readProject(file({
      teams: [{ name: "x".repeat(200), color: "red-ish", stopIds: ["a", "b", "ghost"], legs: [{ mode: "teleport", duration: -5 }] }],
      video: { fps: 1000, aspect: "7:3" },
    }));
    const team = project.teams[0];
    expect(team.name.length).toBeLessThanOrEqual(40);
    expect(team.color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(team.stopIds).toHaveLength(2); // the unknown stop is dropped
    expect(team.legs).toHaveLength(1);
    expect(team.legs[0].mode).not.toBe("teleport");
    expect(team.legs[0].duration).toBeGreaterThan(0);
    expect(project.video.fps).toBeLessThanOrEqual(60);
    expect(["16:9", "9:16", "1:1", "4:5"]).toContain(project.video.aspect);
  });

  // Never lose user work silently: cuts (the split into parts) refer to stop ids, which are renewed on loading.
  it("cuts for parts follow the stops' new ids, and cuts at unknown stops are dropped", () => {
    const project = readProject(file({ video: { cuts: ["b", "nobody"] } }));
    expect(project.video.cuts).toEqual([project.stops[1].id]);
  });

  it("a follow target or switch for a team that isn't there keeps everyone in view", () => {
    const project = readProject(file({ video: { follow: "team-9", switches: [{ at: 5, follow: "team-1" }, { at: 9, follow: "team-9" }] } }));
    expect(project.video.follow).toBe("all");
    expect(project.video.switches.map((s) => s.follow)).toEqual(["team-1", "all"]);
  });

  it("stops no team uses are pruned", () => {
    const project = readProject(file({ stops: [...file().stops, stop("lost", "Nowhere")] }));
    expect(project.stops.map((s) => s.name)).toEqual(["A", "B", "C"]);
  });

  it("opens a version 2 file (one route) as one team", () => {
    const project = readProject({ format: FORMAT, version: 2, stops: [stop("a", "A"), stop("b", "B")], legs: [{ mode: "bike", duration: 5 }] });
    expect(project.teams).toHaveLength(1);
    expect(project.teams[0].legs[0]).toMatchObject({ mode: "bike", duration: 5 });
  });

  it("converts a version 1 file: one route mode for the trip, per-segment settings, old video fields", () => {
    const project = readProject({
      format: FORMAT, version: 1, routeMode: "cycle",
      stops: [stop("a", "A"), stop("b", "B"), stop("c", "C")],
      segments: [{ settings: { duration: 7, easing: "linear" } }, { settings: { freezeMode: "hold", freezeDuration: 2 } }],
      video: { resolution: "1920x1080", exportHeadline: "Old project", showExportHeadline: true, mapView: "3d" },
    });
    expect(project.teams[0].legs.map((l) => l.mode)).toEqual(["bike", "bike"]);
    expect(project.teams[0].legs[0]).toMatchObject({ duration: 7, easing: "linear" });
    expect(project.teams[0].legs[1].hold).toBe(2);
    expect(project.video.headline).toBe("Old project");
    expect(project.video.quality).toBe(1080);
  });
});

describe("saving", () => {
  it("a saved project has its format and version and is independent of the live one", () => {
    const project = exampleProject("race");
    const saved = serializeProject(project);
    expect(saved).toMatchObject({ format: FORMAT, version: 3 });
    saved.stops[0].name = "changed";
    expect(project.stops[0].name).not.toBe("changed");
  });

  it("styles save and load as their own file, and a project file is not taken as a style", () => {
    const theme = defaultTheme();
    const { name, theme: again } = readStyle(JSON.parse(JSON.stringify(serializeStyle("My Pop", theme))));
    expect(name).toBe("My Pop");
    expect(again).toEqual(theme);
    expect(() => readStyle({ format: FORMAT, version: 3 })).toThrow(/not a Waypoint Slop style/);
    expect(serializeStyle("x", theme)).toMatchObject({ format: STYLE_FORMAT });
  });
});

describe("map layers a file doesn't have", () => {
  const added: LayerId[] = ["heightColors", "contours", "satellite", "ground", "paths", "ferries", "peaks"];
  /** A look saved before these layers and the "until" zoom existed. */
  const older = (preset: string) => {
    const theme = JSON.parse(JSON.stringify(themeFromPreset(preset, "detailed")));
    for (const id of added) delete theme.layers[id];
    for (const layer of Object.values<any>(theme.layers)) delete layer.until;
    return theme;
  };

  it("stay off in saved trips and styles, while a new look follows its style", () => {
    expect(added.filter((id) => themeFromPreset("outdoor").layers[id].show || themeFromPreset("relief").layers[id].show || themeFromPreset("satellite").layers[id].show)).toEqual(added);
    for (const preset of Object.keys(PRESETS)) {
      const theme = older(preset);
      const read = [
        readProject({ ...JSON.parse(JSON.stringify(serializeProject(emptyProject()))), theme }).theme,
        readStyle({ format: STYLE_FORMAT, version: 1, name: "Old", theme }).theme,
        // The oldest looks: eight colors and a few switches.
        readStyle({ format: STYLE_FORMAT, version: 1, name: "Oldest", theme: { preset, colors: {}, show: {} } }).theme,
      ];
      for (const { layers } of read) {
        expect(added.filter((id) => layers[id].show)).toEqual([]);
        expect(layers.countryNames.until).toBe(7);
        expect(layers.roadsMajor.until).toBeNull();
      }
      expect(read[0].layers.rail.show).toBe(true);
    }
  });

  it("the satellite pictures' fade, what lies on them and the street map under them survive a file, and bad ones don't", () => {
    let theme = themeFromPreset("satellite");
    Object.assign(theme.layers.satellite, { until: null, opacity: 0.6 });
    Object.assign(theme.layers.satellite.imagery!, { fade: 3, curve: "linear", roads: true, borders: false });
    theme = withStreetMap(theme, "ink");
    expect([theme.preset, theme.land, theme.layers.satellite.until]).toEqual(["satellite", PRESETS.ink.palette.land, null]);
    const again = readStyle(JSON.parse(JSON.stringify(serializeStyle("x", theme)))).theme;
    expect(JSON.stringify(again)).toBe(JSON.stringify(theme));
    const read = (satellite: unknown, preset = "satellite") => readStyle({ format: STYLE_FORMAT, version: 1, name: "x", theme: { preset, layers: { satellite } } }).theme.layers.satellite;
    expect(read({ show: true, until: "x", imagery: { fade: 99, curve: "x", roads: 1, under: "x" } })).toMatchObject({ until: 12, imagery: { fade: 5, curve: "ease", roads: false, borders: true, under: "satellite" } });
    // A saved style from before the pictures: its street map is its own.
    expect(read(undefined, "saved:Mine")).toMatchObject({ show: false, imagery: { under: "" } });
  });

  it("a layer's end zoom, colors, spacing, light and summit height survive a file, and bad ones don't", () => {
    const theme = themeFromPreset("relief");
    theme.layers.heightColors.colors!.summits = "#654321";
    theme.layers.heightColors.top = 1200;
    theme.layers.hillshade.light = "side";
    theme.layers.roadsMajor.until = 9.5;
    theme.layers.countryNames.until = null;
    theme.layers.ground.colors!.ice = "#123456";
    theme.layers.contours.spacing = "close";
    const again = readStyle(JSON.parse(JSON.stringify(serializeStyle("x", theme)))).theme;
    // The same text too: the Style tab compares it to tell a fine-tuned look.
    expect(JSON.stringify(again)).toBe(JSON.stringify(theme));
    const bad = readStyle({ format: STYLE_FORMAT, version: 1, name: "x", theme: { preset: "outdoor", layers: { rail: { until: 99 }, peaks: { until: "x" }, ground: { colors: { ice: "red" } }, contours: { spacing: "x" }, heightColors: { top: 20, colors: 1 }, hillshade: { light: "x" } } } }).theme.layers;
    expect([bad.rail.until, bad.peaks.until, bad.ground.colors!.ice, bad.contours.spacing]).toEqual([18, null, PRESETS.outdoor.palette.ice, "normal"]);
    expect([bad.heightColors.top, bad.heightColors.colors, bad.hillshade.light]).toEqual([500, themeFromPreset("outdoor").layers.heightColors.colors, "side"]);
    // Never gone before it has faded in.
    expect(untilOf({ ...theme.layers.rail, minZoom: 12, until: 5 })).toBe(13);
  });
});

describe("editing the stops of a team", () => {
  function trip(n: number) {
    const project = emptyProject();
    project.stops = Array.from({ length: n }, (_, i) => createStop(`S${i}`, 50, 8 + i));
    project.teams[0].stopIds = project.stops.map((s) => s.id);
    return project;
  }
  it("moving a stop keeps the legs list one shorter than the stops", () => {
    const project = trip(4);
    const team = project.teams[0];
    team.legs = [1, 2, 3].map((d) => ({ ...(readProject(file()).teams[0].legs[0]), duration: d }));
    const names = () => team.stopIds.map((id) => project.stops.find((s) => s.id === id)!.name);
    moveStopInTeam(team, 0, 2);
    expect(names()).toEqual(["S1", "S2", "S0", "S3"]);
    expect(team.legs).toHaveLength(3);
  });
  it("removing a stop merges its legs", () => {
    const project = trip(4);
    const team = project.teams[0];
    team.legs = [1, 2, 3].map((d) => ({ ...(readProject(file()).teams[0].legs[0]), duration: d }));
    removeStopFromTeam(team, 1);
    expect(team.stopIds).toHaveLength(3);
    expect(team.legs).toHaveLength(2);
  });

  // Two GPX files whose ends meet: A, up to B, 3 m by a free leg to C, down to D.
  const M = 1 / 111195; // a metre of latitude
  function hike(gap = 3, tracks = ["Up", "Down"]) {
    const project = emptyProject();
    const team = project.teams[0];
    const starts = addTracks(project, team, [
      { name: tracks[0], points: [[47, 11], [47.02, 11.01]], time: null },
      { name: tracks[1], points: [[47.02 + gap * M, 11.01], [47.05, 11.02]], time: null },
    ]);
    return { project, team, starts, names: () => team.stopIds.map((id) => project.stops.find((s) => s.id === id)!.name) };
  }
  const modes = (team: Team) => team.legs.map((leg) => (leg.track ? "track" : leg.mode));
  it("between two GPX files, removing either stop keeps both tracks", () => {
    for (const index of [1, 2]) {
      const { project, team } = hike();
      Object.assign(team.legs[0], { hold: 1 });
      Object.assign(team.legs[1], { hold: 4, event: "Summit", cameraStops: [{ at: 0.5, hold: 2, flyIn: 1, flyOut: 1, view: { look: "marker", zoomBy: 2 } }] });
      Object.assign(team.legs[2], { depart: 600 });
      expect(removeStopFromTeam(team, index, project.stops)).toEqual({ track: false, lost: ["1 camera detour"] });
      expect(modes(team)).toEqual(["track", "track"]);
      expect(team.legs[0]).toMatchObject({ hold: 4, event: "Summit" });
      expect(team.legs[1].depart).toBe(600);
    }
  });
  it("what happens at a stop that stays counts first, and its points and arrival move along", () => {
    const award = (at: number, value: number) => ({ at, value, note: "" });
    for (const showMarker of [true, false]) {
      const { project, team } = hike();
      project.stops[1].showMarker = showMarker;
      Object.assign(team.legs[0], { event: showMarker ? "Hut" : "", shot: showMarker ? { kind: "trip", name: "", bounds: null } : null, points: [award(0.5, 1)], arrive: 600 });
      Object.assign(team.legs[1], { event: "Summit", shot: { kind: "area", name: "Top", bounds: [46, 10, 48, 12] }, points: [award(0.2, 5)], arrive: 610 });
      expect(removeStopFromTeam(team, 1, project.stops).lost).toEqual(showMarker ? ["a camera step", "an event"] : []);
      expect(team.legs[0]).toMatchObject({ event: "Summit", shot: { name: "Top" }, points: [award(0.5, 1), award(1, 5)], arrive: 610 });
    }
  });
  it("a circle's speed, motion and the pause it made are kept, and only valid ones are read", () => {
    const { project, team } = hike();
    const circle = (view: object) => ({ at: 1, hold: 2, flyIn: 0.5, flyOut: 2, view: { look: "stop", turnBy: 90, ...view } });
    const read = (stop: object) => { team.legs[0].cameraStops = [stop as never]; return readProject(JSON.parse(JSON.stringify(serializeProject(project)))).teams[0].legs[0].cameraStops[0]; };
    const full = circle({ speed: 90, curve: "snappy" });
    expect(read(full)).toEqual(full);
    expect(read(circle({ speed: 900, curve: "wild" }))).toEqual(circle({ speed: 90 }));
    expect(read(circle({}))).toEqual(circle({}));
    Object.assign(team.legs[0], { hold: 4.5, autoPause: { own: 1, given: 4.5 }, waits: [{ at: 0.5, seconds: 4, note: "", auto: { own: 2, given: 4 } }] });
    const again = () => readProject(JSON.parse(JSON.stringify(serializeProject(project)))).teams[0].legs[0];
    expect(again()).toMatchObject({ autoPause: { own: 1, given: 4.5 }, waits: [{ auto: { own: 2, given: 4 } }] });
    Object.assign(team.legs[0], { autoPause: { own: "1" } });
    expect("autoPause" in again()).toBe(false);
  });
  it("a circle at the summit isn't joined by the camera step of the short leg", () => {
    const { project, team } = hike();
    team.legs[0].cameraStops = [{ at: 1, hold: 2, flyIn: 0.5, flyOut: 2, view: { look: "stop", turnBy: 90 } }];
    team.legs[1].shot = { kind: "trip", name: "", bounds: null };
    expect(removeStopFromTeam(team, 1, project.stops).lost).toEqual(["a camera step"]);
    expect(team.legs[0].shot).toBeNull();
  });
  it("a track that starts elsewhere is dropped, and says so", () => {
    const { project, team } = hike(80);
    expect(removeStopFromTeam(team, 2, project.stops).track).toBe(true);
    expect(modes(team)).toEqual(["track", "line"]);
  });
  it("the leg that leads to a bend point stays with it", () => {
    const { project, team } = hike();
    project.stops[2].showMarker = false;
    expect(removeStopFromTeam(team, 1, project.stops).lost).toEqual(["a GPX track"]);
    expect(modes(team)).toEqual(["line", "track"]);
  });
  it("moving a detour out from between two GPX files keeps the track after it", () => {
    const { project, team, names } = hike();
    const hut = createStop("Hut", 47.2, 11.2);
    project.stops.push(hut);
    // A, B, Hut, C, D without C: the way down starts at the hut's leg end.
    team.stopIds = [project.stops[0].id, project.stops[1].id, hut.id, project.stops[3].id];
    expect(moveStopInTeam(team, 2, 3, project.stops)).toBe(0);
    expect(names()).toEqual(["Up start", "Up end", "Down end", "Hut"]);
    expect(modes(team)).toEqual(["track", "track", "line"]);
    // The leg that goes to another stop as well keeps nothing.
    expect(moveStopInTeam(team, 1, 0, project.stops)).toBe(2);
  });
  it("tracks of the same name don't give two stops the same name, joined or not, imported together or one by one", () => {
    const joined = (tracks: string[], change: (hike_: ReturnType<typeof hike>) => void = () => {}) => {
      const both = hike(3, tracks);
      change(both);
      joinTracks(both.project, both.team, both.starts);
      return both;
    };
    expect(hike(900, ["Hike", "Hike"]).names()).toEqual(["Hike start", "Hike end", "Hike 2 start", "Hike 2 end"]);
    const { project, team, names } = joined(["Hike", "Hike"]);
    expect(names()).toEqual(["Hike start", "Hike stop", "Hike end"]);
    joinTracks(project, team, addTracks(project, team, [{ name: "Hike", points: [[47.05, 11.02], [47.09, 11.05]], time: null }]));
    expect(names()).toEqual(["Hike start", "Hike stop", "Hike stop 2", "Hike end"]);
    // Other names are kept as they are, the person's too.
    expect(joined(["Day 1", "Day 2"]).names()).toEqual(["Day 1 start", "Day 1 end", "Day 2 end"]);
    expect(joined(["Hike", "Hike"], (both) => { both.project.stops[1].name = "Hut"; }).names()).toEqual(["Hike start", "Hut", "Hike 2 end"]);
  });
  it("a GPX file that begins where the trip ends leaves from that stop (within 50 m)", () => {
    const near = hike(3);
    expect(joinTracks(near.project, near.team, near.starts)).toEqual([{ to: near.project.stops[1], metres: 3 }]);
    expect(near.names()).toEqual(["Up start", "Up end", "Down end"]);
    expect(modes(near.team)).toEqual(["track", "track"]);
    // The way down leaves from the stop itself, where the marker waits.
    const pin = near.project.stops[1];
    expect(near.team.legs[1].track!.slice(0, 2)).toEqual([[pin.lat, pin.lng], [47.02 + 3 * M, 11.01]]);
    expect(near.project.stops).toHaveLength(3);
    const far = hike(80);
    expect(joinTracks(far.project, far.team, far.starts)).toEqual([]);
    expect(modes(far.team)).toEqual(["track", "line", "track"]);
  });
  it("offers nothing to join in a one-team trip", () => {
    const project = trip(3);
    expect(joinOptions(project, project.teams[0])).toEqual([]);
  });
});

describe("the video's zoom", () => {
  it("is automatic in a new trip; files from before keep a number", () => {
    expect(emptyProject().video.camera.zoom).toBeNull();
    expect(readProject(serializeProject(emptyProject())).video.camera.zoom).toBeNull();
    expect(readProject(file()).video.camera.zoom).toBe(6);
    expect(readProject(file({ video: { camera: { zoom: 9 } } })).video.camera.zoom).toBe(9);
  });
});
