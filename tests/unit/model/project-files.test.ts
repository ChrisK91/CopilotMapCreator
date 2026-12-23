import { describe, expect, it } from "vitest";
import { exampleProject } from "../../../src/model/example";
import { FORMAT, MAX_STOPS, MAX_TEAMS, readProject, readStyle, serializeProject, serializeStyle, moveStopInTeam, removeStopFromTeam, createStop, emptyProject, joinOptions, STYLE_FORMAT } from "../../../src/model/project";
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
