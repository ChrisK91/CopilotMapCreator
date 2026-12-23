import { describe, expect, it } from "vitest";
import { featureFilter, validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { LAYER_IDS, PRESETS, defaultTheme, themeFromPreset } from "../../../src/model/themes";
import { greatCirclePath } from "../../../src/model/geo";
import { defaultLeg } from "../../../src/model/modes";
import { createStop, emptyProject, legKey } from "../../../src/model/project";
import { Route } from "../../../src/model/Route";
import type { LatLng } from "../../../src/model/types";
import { contourMetres, type ContourSpacing } from "../../../src/model/contours";
import { FADE_LEVELS, attributionFor, buildStyle, routeData, travelerData, videoTheme, type TravelerMark } from "../../../src/view/mapStyle";
import { trip, turn } from "../helpers/frames";

describe("named stops and the map's own place names", () => {
  it("an invisible blocker above the map's names hides the one that would sit under a stop", () => {
    for (const routeOnTop of [false, true]) {
      const theme = defaultTheme();
      theme.effects.routeOnTop = routeOnTop;
      const layers = buildStyle(theme, "flat").layers;
      const ids = layers.map((layer) => layer.id);
      // Symbols higher up are placed first: above every place name, below the stop names.
      const blocker = ids.indexOf("stop-clear");
      const cities = ids.findIndex((id) => id.startsWith("cityNames"));
      expect(cities).toBeGreaterThanOrEqual(0);
      expect(blocker).toBeGreaterThan(cities);
      expect(blocker).toBeLessThan(ids.indexOf("stop-names"));
      const layer = layers[blocker] as any;
      // Invisible, only for named stops, and it must take up room.
      expect(layer.paint["text-opacity"]).toBe(0);
      expect(layer.filter).toEqual(["has", "title"]);
      expect(layer.layout["text-ignore-placement"]).toBeUndefined();
    }
  });
});

describe("the map's layers", () => {
  /** A zoom curve's value: a number, or linear steps between its stops. */
  const at = (curve: any, zoom: number): number => {
    if (typeof curve === "number") return curve;
    const stops = curve.slice(3);
    for (let i = 0; i < stops.length; i += 2) {
      if (zoom <= stops[i]) return i ? stops[i - 1] + ((stops[i + 1] - stops[i - 1]) * (zoom - stops[i - 2])) / (stops[i] - stops[i - 2]) : stops[1];
    }
    return stops.at(-1);
  };

  it("every layer of every style is valid, with and without an end zoom", () => {
    for (const preset of Object.keys(PRESETS)) {
      for (const span of [null, 0.5, 1, 1.5, 3, 5]) {
        const theme = themeFromPreset(preset, "detailed");
        for (const id of LAYER_IDS) Object.assign(theme.layers[id], { show: true, until: span === null ? null : theme.layers[id].minZoom + span });
        expect(validateStyleMin(buildStyle(theme, "flat"))).toEqual([]);
      }
    }
  });

  it("a layer with an end zoom fades out over the level after it, also one that starts at full strength", () => {
    const theme = defaultTheme();
    for (const id of ["water", "hillshade", "rivers"] as const) Object.assign(theme.layers[id], { show: true, minZoom: 4, until: 6, opacity: 1 });
    const layers = buildStyle(theme, "flat").layers as any[];
    const find = (id: string) => layers.find((layer) => layer.id === id);
    for (const id of ["water", "hillshade", "rivers"]) expect([find(id).minzoom, find(id).maxzoom]).toEqual([4, 7]);
    expect([4, 6, 6.5, 7].map((zoom) => at(find("water").paint["fill-opacity"], zoom))).toEqual([1, 1, 0.5, 0]);
    expect([4, 5, 6, 6.5, 7].map((zoom) => at(find("rivers").paint["line-opacity"], zoom))).toEqual([0, 1, 1, 0.5, 0]);
    // Shading takes three levels to grow: it turns back where it is.
    expect(at(find("hillshade").paint["hillshade-exaggeration"], 6)).toBeCloseTo((0.7 * 2) / 3);
  });

  it("peaks leave out cliffs and nameless points; ground that arrives with level 7 fades in, glaciers are there before", () => {
    const layers = buildStyle(themeFromPreset("outdoor"), "flat").layers as any[];
    const peaks = layers.filter((layer) => layer["source-layer"] === "mountain_peak");
    expect(peaks).toHaveLength(1);
    expect(JSON.stringify(peaks[0].filter)).toBe(JSON.stringify(["all", ["in", ["get", "class"], ["literal", ["peak", "volcano"]]], ["has", "name"]]));
    const ground = layers.filter((layer) => layer.id.startsWith("ground"));
    expect(ground.map((layer) => layer.id)).toEqual(["ground-wetland-l7", "ground-sand-l7", "ground-rock-l7", "ground-ice"]);
    // Global state never meets feature data: that would reload the tiles.
    for (const layer of [...ground, ...peaks]) {
      const opacity = JSON.stringify(layer.paint["fill-opacity"] ?? layer.paint["text-opacity"]);
      expect(opacity.includes("level7")).toBe(layer.id.endsWith("-l7"));
      expect(opacity).not.toContain('"get"');
    }
  });
});

describe("contour lines", () => {
  const lines = (theme = themeFromPreset("outdoor")) => (buildStyle(theme, "flat").layers as any[]).filter((layer) => layer.source === "contours");

  it("a tile level only adds lines, and exactly those it adds fade in with it", () => {
    for (const spacing of ["wide", "normal", "close"] as ContourSpacing[]) {
      const theme = themeFromPreset("outdoor");
      theme.layers.contours.spacing = spacing;
      const layers = lines(theme);
      const { maxzoom } = buildStyle(theme, "flat").sources.contours as any;
      for (let level = 9; level <= maxzoom; level += 1) {
        const [before, now] = [contourMetres(level - 1, spacing), contourMetres(level, spacing)];
        expect(before % now).toBe(0);
        for (let ele = -400; ele <= 2000; ele += now) {
          const holds = (filter: any): boolean => featureFilter(filter, { projection: "mercator" } as any).filter({ zoom: level } as any, { type: 2, properties: { ele } } as any);
          const drawn = layers.filter((layer) => holds(layer.filter));
          // Every line once; the one at sea level is the shore, drawn by the water.
          expect(drawn).toHaveLength(ele === 0 ? 0 : 1);
          if (ele === 0) continue;
          const fades = /"level(\d+)"/.exec(JSON.stringify(drawn[0].paint["line-opacity"]))?.[1];
          if (ele % before) expect(Number(fades)).toBe(level);
          else expect(Number(fades ?? 0)).toBeLessThan(level);
          if (fades) expect(FADE_LEVELS).toContain(Number(fades));
        }
      }
      // Global state never meets feature data: that would reload the tiles.
      for (const layer of layers) expect(JSON.stringify(layer.paint["line-opacity"])).not.toContain('"get"');
    }
  });

  it("lie under the water, are credited, and leave plain and key videos alone", () => {
    const theme = themeFromPreset("outdoor");
    theme.layers.hillshade.show = false;
    const ids = buildStyle(theme, "flat").layers.map((layer) => layer.id);
    expect(Math.max(...lines(theme).map((layer) => ids.indexOf(layer.id)))).toBeLessThan(ids.indexOf("water"));
    expect(attributionFor(theme)).toContain("Mapzen");
    const plain = videoTheme(theme, "key");
    expect(buildStyle(plain, "flat").sources.contours).toBeUndefined();
    expect(attributionFor(plain)).not.toContain("Mapzen");
  });

  it("no change of the look is ever half done in an exported frame", () => {
    expect(buildStyle(defaultTheme(), "flat").transition).toEqual({ duration: 0, delay: 0 });
  });
});

describe("a flight across the date line", () => {
  it("is drawn the short way, flown and ahead, never back round the world", () => {
    for (const [from, to] of [[[34.4, 135.2], [37.8, -122.4]], [[37.8, -122.4], [34.4, 135.2]]] as LatLng[][]) {
      const project = emptyProject();
      const stops = [createStop("From", ...from), createStop("To", ...to)];
      project.stops = stops;
      Object.assign(project.teams[0], { stopIds: stops.map((s) => s.id), legs: [defaultLeg("flight")] });
      const routes = [new Route([greatCirclePath([from, to])])];
      for (const share of [0.2, 0.9]) {
        const { features } = routeData(project, routes, new Map([[legKey(project.teams[0], 0), share]]), "faint");
        expect(features).toHaveLength(2);
        for (const { geometry } of features) {
          const lngs = (geometry as GeoJSON.LineString).coordinates.map((c) => c[0]);
          expect(Math.max(...lngs.slice(1).map((lng, i) => Math.abs(lng - lngs[i])))).toBeLessThan(10);
        }
      }
    }
  });

  it("the arrow keeps pointing the way it flies, eastwards and westwards, with a fixed and a turning camera", () => {
    for (const [turning, steady] of [["fixed", 0], ["route", 0], ["fixed", 0.5]] as const) {
      for (const [from, to] of [[[34.4, 135.2], [37.8, -122.4]], [[37.8, -122.4], [34.4, 135.2]]] as LatLng[][]) {
        const project = emptyProject();
        const stops = [createStop("From", ...from), createStop("To", ...to)];
        project.stops = stops;
        Object.assign(project.teams[0], { stopIds: stops.map((s) => s.id), legs: [{ ...defaultLeg("flight"), duration: 4, autoDuration: false }] });
        Object.assign(project.video, { intro: 0, outro: 0 });
        project.video.traveler.shape = "arrow";
        project.video.view3d.turn = turning;
        project.video.traveler.steady = steady;
        const headings = trip(project).sweep(0.2, 3.8, 1 / 30).map(({ frame }) => Number(/:h(\d+)/.exec(frame.data.traveler.features[0].properties!.image)![1]));
        expect(headings.length).toBeGreaterThan(100);
        expect(Math.max(...headings.slice(1).map((heading, i) => Math.abs(turn(headings[i], heading))))).toBeLessThan(10);
      }
    }
  });

  it("two teams on either side of it meet like anywhere else", () => {
    const mark = (lng: number): TravelerMark => ({ point: [0, lng], icon: "A", color: "#ff0000", image: null });
    const places = (lngs: number[], centre: number) => travelerData(lngs.map(mark), 1, { center: [0, centre], zoom: 8, pitch: 0, bearing: 0 }, "combine").features
      .map((feature) => (feature.geometry as GeoJSON.Point).coordinates[0]);
    const inland = places([-0.05, 0.05], 0);
    expect(inland).toHaveLength(3);
    const across = places([179.95, -179.95], -179.98);
    expect(across).toHaveLength(3);
    across.forEach((lng, i) => expect(turn(180, lng)).toBeCloseTo(inland[i], 6));
  });
});
