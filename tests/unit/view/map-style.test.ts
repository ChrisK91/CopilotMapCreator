import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { featureFilter, latest, normalizePropertyExpression, validateStyleMin, type StylePropertyExpression } from "@maplibre/maplibre-gl-style-spec";
import { LAYER_IDS, PRESETS, defaultTheme, pictureSteps, themeFromPreset, withStreetMap } from "../../../src/model/themes";
import { greatCirclePath } from "../../../src/model/geo";
import { defaultLeg } from "../../../src/model/modes";
import { createStop, emptyProject, legKey } from "../../../src/model/project";
import { Route } from "../../../src/model/Route";
import type { LatLng } from "../../../src/model/types";
import { contourMetres, type ContourSpacing } from "../../../src/model/contours";
import { FADE_LEVELS, attributionFor, buildStyle, namesOverTerrain, routeData, steadyTilt, travelerData, videoTheme, type TravelerMark } from "../../../src/view/mapStyle";
import { lookKeys } from "../../../src/view/ink";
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
      expect(layer.filter).toEqual(["all", ["has", "title"], ["!", ["has", "edge"]]]);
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

// The map styles of finished videos must not change by accident. After a deliberate change to an existing
// style: `UPDATE_GOLDEN=1 npm test -- map-style`.
describe("the styles so far", () => {
  const GOLDEN = "tests/fixtures/contract/map-styles.json";
  const SO_FAR = ["atlas", "journal", "pop", "night", "mono", "pastel", "outdoor", "rail", "blueprint", "ink"];
  const LAYERS_SO_FAR = [
    "water", "coastline", "rivers", "parks", "ground", "urban", "buildings", "hillshade", "contours", "roadsMajor", "roadsMinor", "paths", "rail", "ferries",
    "borders", "regions", "countryNames", "cityNames", "townNames", "districtNames", "streetNames", "stationNames", "airports", "peaks", "waterNames",
  ] as const;

  it("build exactly the same map as before, to the last value", () => {
    const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);
    const built = Object.fromEntries(SO_FAR.flatMap((preset) => {
      const every = themeFromPreset(preset);
      for (const [i, id] of LAYERS_SO_FAR.entries()) Object.assign(every.layers[id], { show: true, until: i % 3 ? null : 9 });
      every.effects = { glow: true, casing: true, routeOnTop: true };
      return [
        ...(["minimal", "balanced", "detailed"] as const).map((detail) => [`${preset} ${detail}`, hash(buildStyle(themeFromPreset(preset, detail), "flat"))]),
        [`${preset} every layer`, hash(buildStyle(every, "flat"))],
        [`${preset} 3D`, hash(buildStyle(every, "flat", {}, { terrain: 1.5, buildings: true, stopNamePlace: "auto", markerSize: 1 }))],
        [`${preset} plain globe`, hash(buildStyle(videoTheme(every, "plain"), "globe"))],
      ];
    }));
    if (process.env.UPDATE_GOLDEN) writeFileSync(GOLDEN, `${JSON.stringify(built, null, 1)}\n`);
    expect(built).toEqual(JSON.parse(readFileSync(GOLDEN, "utf8")));
  });
});

describe("3D terrain that holds still while the camera turns", () => {
  it("the height tiles of the terrain keep MapLibre's own choice, which fits its mesh", () => {
    const sources = new Map<string, object>();
    const set: string[] = [];
    let changed = () => {};
    let projection: { type: string } | undefined;
    steadyTilt({
      on: (_: string, apply: () => void) => { changed = apply; },
      getSource: (id: string) => sources.get(id) ?? sources.set(id, {}).get(id),
      setSourceTileLodParams: (_: number, __: number, id: string) => set.push(id),
      getProjection: () => projection,
    } as any);
    changed();
    expect(set).toEqual(expect.arrayContaining(["omt", "dem", "contours"]));
    expect(set).not.toContain("terrain");

    // On the globe the tiles change at the whole zoom level, as the fades do.
    projection = { type: "globe" };
    changed();
    const omt = sources.get("omt") as { calculateTileZoom: (zoom: number, distance: number) => number };
    expect(omt.calculateTileZoom(7.9, 3)).toBe(7.9);
    expect(sources.get("terrain")).toBeUndefined();
  });

  it("the light of the hill shading stays on the ground", () => {
    for (const light of ["all", "side"] as const) {
      const theme = themeFromPreset("relief");
      theme.layers.hillshade.light = light;
      const layer = buildStyle(theme, "flat").layers.find(({ id }) => id === "hillshade") as any;
      expect(layer.paint["hillshade-illumination-anchor"], light).toBe("map");
    }
  });
});

describe("names on 3D terrain", () => {
  it("are not lifted by meters, which MapLibre works out per tile: they dropped when a tile changed level", () => {
    const layers = buildStyle(defaultTheme(), "flat", undefined, { terrain: { exaggeration: 1 }, buildings: false }).layers;
    expect(layers.filter((layer: any) => layer.layout?.["symbol-height-offset"] !== undefined)).toEqual([]);
  });

  it("are never hidden behind hills: the depth test gets an all-white picture", () => {
    const uploaded: number[][] = [];
    const white = { texture: "white", update: (image: { data: Uint8Array }) => uploaded.push([...image.data]) };
    const terrain = { _emptyDepthTexture: white, getTerrainData: () => ({ depthTexture: "hills" }) };
    const events: Record<string, () => void> = {};
    namesOverTerrain({ terrain, on: (event: string, apply: () => void) => { events[event] = apply; } } as any);
    events.styledata();
    events.terrain();
    expect([terrain.getTerrainData(), terrain.getTerrainData()]).toEqual([{ depthTexture: "white" }, { depthTexture: "white" }]);
    expect(uploaded).toEqual([[255, 255, 255, 255]]);
    // These are MapLibre's own names, not part of its interface: a new version has to keep them.
    const source = readFileSync("node_modules/maplibre-gl/src/render/terrain.ts", "utf8");
    expect(source).toContain("_emptyDepthTexture: Texture;");
    expect(source).toContain("depthTexture: (this._fboDepthTexture || this._emptyDepthTexture).texture");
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

describe("the Relief style", () => {
  const theme = themeFromPreset("relief");
  const style = buildStyle(theme, "flat");
  const find = (id: string) => style.layers.find((layer) => layer.id === id) as any;

  it("colors the land by height under everything else; the sea stays the water's, and low land is no sea", () => {
    const ids = style.layers.map((layer) => layer.id);
    expect(ids.slice(0, 2)).toEqual(["land", "heightColors"]);
    expect(ids).toEqual(expect.arrayContaining(["ground-ice", "contours-200", "hillshade", "water"]));
    const [, , input, ...stops] = find("heightColors").paint["color-relief-color"];
    expect(input).toEqual(["elevation"]);
    // Nothing below 0: polders keep the lowlands' color, and the seabed lies under the water.
    expect(stops.filter((_: unknown, i: number) => i % 2 === 0)).toEqual([0, 600, 1650, 3000]);
    expect(stops[1]).not.toBe(theme.layers.water.color);
    expect(find("water").paint["fill-opacity"]).toBe(1);
    // Only this style has the many lights; the switch in any other draws the old shading.
    expect(Object.keys(PRESETS).filter((id) => themeFromPreset(id).layers.hillshade.light === "all")).toEqual(["relief"]);
    expect(find("hillshade").paint["hillshade-method"]).toBe("multidirectional");
  });

  it("names and the route's outline stay readable on every height", () => {
    const light = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .reduce((sum, c, i) => sum + (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4) * [0.2126, 0.7152, 0.0722][i], 0);
    const contrast = (a: string, b: string) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
    const { color, colors } = theme.layers.heightColors;
    const label = theme.layers.cityNames.color;
    for (const ground of [color, ...Object.values(colors!), theme.land]) expect(contrast(label, ground)).toBeGreaterThan(7);
    // The halo is lighter than the darkest ground, so it still lifts names off shaded slopes.
    for (const ground of [color, ...Object.values(colors!)]) expect(light(theme.land)).toBeGreaterThanOrEqual(light(ground) - 0.05);
  });

  it("the height colors alone load the height tiles and are credited; plain and key videos have neither", () => {
    const only = themeFromPreset("relief");
    only.layers.hillshade.show = only.layers.contours.show = false;
    expect(buildStyle(only, "flat").sources.dem).toBeDefined();
    expect(attributionFor(only)).toContain("Mapzen");
    for (const layers of ["plain", "key"] as const) {
      const bare = videoTheme(theme, layers);
      expect(Object.keys(buildStyle(bare, "flat").sources)).not.toContain("dem");
      expect(attributionFor(bare)).not.toContain("Mapzen");
    }
  });
});

describe("the Satellite style", () => {
  const built = (change: (theme: ReturnType<typeof defaultTheme>) => void = () => {}, theme = themeFromPreset("satellite")) => {
    change(theme);
    const style = buildStyle(theme, "flat");
    expect(validateStyleMin(style)).toEqual([]);
    const ids = style.layers.map((layer) => layer.id);
    return { theme, style, ids, find: (id: string) => style.layers.find((layer) => layer.id === id) as any };
  };

  it("one layer over the street map and under route and names, that loads nothing past the fade; no other style has it", () => {
    const { style, ids, find } = built();
    expect(ids.filter((id) => id.startsWith("satellite"))).toHaveLength(1);
    const pictures = ids.indexOf("satellite");
    for (const id of ["water", "rivers", "roadsMajor", "rail"]) expect(ids.indexOf(id)).toBeLessThan(pictures);
    for (const id of ["borders", "regions", "route-casing", "cityNames"]) expect(ids.indexOf(id)).toBeGreaterThan(pictures);
    expect(find("satellite")).toMatchObject({ maxzoom: 13.5, paint: { "raster-fade-duration": 0 } });
    expect(find("satellite").paint["raster-opacity"].slice(-2)).toEqual([13.5, 0]);
    expect((style.sources.satellite as any).tiles[0]).toContain("/s2cloudless_3857/");
    const swapped = built(({ layers }) => Object.assign(layers.satellite.imagery!, { roads: true, borders: false })).ids;
    expect(swapped.indexOf("roadsMajor")).toBeGreaterThan(swapped.indexOf("satellite"));
    expect(swapped.indexOf("borders")).toBeLessThan(swapped.indexOf("satellite"));
    for (const id of Object.keys(PRESETS).filter((preset) => preset !== "satellite")) expect(buildStyle(themeFromPreset(id), "flat").sources.satellite).toBeUndefined();
  });

  it("the fade follows its zoom, length, curve and strength, and may never come", () => {
    const steps = (settings: object, imagery = {}) => {
      const { satellite } = themeFromPreset("satellite").layers;
      return pictureSteps({ ...satellite, ...settings, imagery: { ...satellite.imagery!, ...imagery } });
    };
    expect(steps({ until: null, opacity: 0.8 })).toEqual([[0, 0.8]]);
    expect(steps({ until: 10 }, { curve: "linear", fade: 2 })).toEqual([[10, 1], [12, 0]]);
    expect(steps({ until: 10, opacity: 0.8 }, { fade: 2 }).find(([zoom]) => zoom === 11)![1]).toBeCloseTo(0.4);
    for (const fade of [0.25, 1, 5]) for (const curve of ["ease", "linear"]) for (const minZoom of [0, 0.5, 6]) for (const until of [null, 3, 18]) {
      const zooms = steps({ minZoom, until }, { fade, curve }).map(([zoom]) => zoom);
      expect(zooms.every((zoom, i) => !i || zoom > zooms[i - 1])).toBe(true);
      built(({ layers }) => { Object.assign(layers.satellite, { minZoom, until }); Object.assign(layers.satellite.imagery!, { fade, curve }); }, withStreetMap(themeFromPreset("satellite"), "atlas"));
    }
  });

  it("names, their outline and the route's change color where the street map takes over, never halfway to grey", () => {
    // The matching street map has the pictures' own white names: nothing to change.
    expect(built().find("cityNames").paint["text-color"]).toBe("#ffffff");
    const { theme, find } = built(undefined, withStreetMap(themeFromPreset("satellite"), "atlas"));
    const { land, layers: { cityNames, satellite } } = theme;
    const outline = satellite.colors!.outline;
    // Half of the pictures is left at 12.75: the change takes a tenth of a zoom level around it.
    const near = (stops: unknown[]) => stops.map((stop) => (typeof stop === "number" ? Math.round(stop * 100) / 100 : stop));
    for (const id of ["cityNames", "stop-names"]) {
      expect(near(find(id).paint["text-color"].slice(3))).toEqual([12.7, "#ffffff", 12.8, cityNames.color]);
      expect(near(find(id).paint["text-halo-color"].slice(3))).toEqual([12.7, outline, 12.8, land]);
    }
    expect(near(find("route-casing").paint["line-color"].slice(3))).toEqual([12.7, outline, 12.8, land]);
    // Pictures too faint to hide the street map leave its colors alone.
    expect(built(({ layers }) => { layers.satellite.opacity = 0.4; }, theme).find("cityNames").paint["text-color"]).toBe(cityNames.color);
  });

  it("the pictures are credited on a line of their own; plain and key videos have neither", () => {
    const { theme } = built();
    expect(attributionFor(theme).split("\n")[1]).toBe("EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016)");
    for (const layers of ["plain", "key", "overlay"] as const) {
      const bare = videoTheme(theme, layers);
      expect(buildStyle(bare, "flat").sources.satellite).toBeUndefined();
      expect(attributionFor(bare)).not.toContain("EOX");
    }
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

describe("several looks in one style", () => {
  const every = () => {
    const theme = themeFromPreset("pop", "detailed");
    for (const id of LAYER_IDS) theme.layers[id].show = true;
    Object.assign(theme.layers.contours, { spacing: "close" });
    Object.assign(theme.layers.hillshade, { light: "all" });
    Object.assign(theme.layers.satellite.imagery!, { roads: true, borders: false });
    return theme;
  };
  const hills = themeFromPreset("outdoor", "detailed");
  hills.layers.heightColors.show = true;
  const looks = [themeFromPreset("rail"), themeFromPreset("satellite"), every(), hills, { ...themeFromPreset("dark"), effects: { casing: false, glow: true, routeOnTop: false } }];
  const mixed = buildStyle(looks, "flat");
  const stateOf = (shares: number[]) => Object.fromEntries([...FADE_LEVELS.map((level) => [`level${level}`, 1]),
    ...shares.flatMap((share, i) => { const keys = lookKeys(i); return [[keys.share, share], [keys.names, share], [keys.shown, share > 0], [keys.soon, share > 0]]; })]);
  const feature = { type: 2 as const, properties: { width: 4, opacity: 1, color: "#123456", ele: 1000, radius: 5 } };
  const compiled = new Map<object, Map<object, Record<string, StylePropertyExpression>>>();
  const valueOf = (layer: any, key: string, zoom: number, state: object) => {
    if (!compiled.has(state)) compiled.set(state, new Map());
    const known = compiled.get(state)!;
    if (!known.has(layer)) known.set(layer, {});
    const spec = (latest as any)[`paint_${layer.type}`][key];
    const value = (known.get(layer)![key] ??= normalizePropertyExpression(layer.paint?.[key] ?? spec.default, key, spec, state as any)).evaluate({ zoom } as any, feature as any) as any;
    const text = (one: any) => (typeof one === "number" ? Number(one.toFixed(4)) : one?.r !== undefined ? [one.r, one.g, one.b, one.a].map((c) => Math.round(c * 1000) / 1000) : Array.isArray(one?.values) ? one.values.map(text) : one);
    return text(value);
  };
  const shown = (layer: any, zoom: number, state: Record<string, unknown>) => zoom >= (layer.minzoom ?? 0) && zoom < (layer.maxzoom ?? 25)
    && (typeof layer.layout?.visibility !== "object" || layer.layout.visibility[1].slice(1).some((is: any) => state[is[1][1]] === true));
  const STRENGTH = /^(fill|line|text|circle|raster|color-relief)-opacity$|exaggeration/;

  it("is a valid style, and no value of a feature hangs on the shares (that would load the tiles again)", () => {
    expect(validateStyleMin(mixed)).toEqual([]);
    for (const layer of mixed.layers as any[]) for (const [key, value] of Object.entries({ ...layer.paint, ...layer.layout, filter: layer.filter })) {
      const text = JSON.stringify(value) ?? "";
      if (/"(look|names|shown|soon)\d/.test(text)) expect([layer.id, key, /"(get|has)"/.test(text)]).toEqual([layer.id, key, false]);
    }
  });

  it("shows each look exactly as it is alone, at every zoom, when it is the only one", () => {
    looks.forEach((look, i) => {
      const state = stateOf(looks.map((_, k) => Number(k === i)));
      const alone = buildStyle(look, "flat").layers as any[];
      for (let zoom = 0.25; zoom < 19; zoom += 0.25) {
        // Which layers show something, and what: each kind of a layer that looks can't share stands for the one it is.
        const drawn = (layers: any[]) => Object.fromEntries(layers.filter((layer) => layer.id !== "route-glow").flatMap((layer) => {
          if (!shown(layer, zoom, state)) return [];
          const values = Object.fromEntries(Object.keys(layer.paint ?? {}).map((key) => [key, valueOf(layer, key, zoom, state)]));
          const strength = Object.entries(values).filter(([key]) => STRENGTH.test(key));
          if (strength.length && strength.every(([, value]) => value === 0)) return [];
          if (values["line-color"]?.[3] === 0) return [];
          return [[layer.id.replace(/^(heightColors|hillshade)-\d$/, "$1").replace(/^contours-[a-z]+/, "contours").replace("-top", ""), values]];
        }));
        expect([zoom, drawn(mixed.layers)]).toEqual([zoom, drawn(alone)]);
      }
    });
  });

  it("halfway, colors and strengths lie between, and height colors let nothing under them through", () => {
    const state = stateOf([0, 0, 0.5, 0.5, 0]);
    const find = (id: string) => mixed.layers.find((layer) => layer.id === id) as any;
    const [a, b] = [looks[2], looks[3]].map((look) => parseInt(look.layers.water.color.slice(1, 3), 16) / 255);
    expect(valueOf(find("water"), "fill-color", 10, state)[0]).toBeCloseTo((a + b) / 2, 2);
    // The upper one half, the lower one fully under it.
    const reliefs = mixed.layers.filter((layer) => layer.type === "color-relief");
    expect(reliefs).toHaveLength(2);
    const [under, over] = reliefs.map((layer) => valueOf(layer, "color-relief-opacity", 10, state));
    const [first, second] = [looks[2], looks[3]].map((look) => look.layers.heightColors.opacity);
    expect(1 - (1 - under) * (1 - over)).toBeCloseTo((first + second) / 2, 2);
  });

  it("pictures, heights and contour lines load only while their look is near; names give way to none unseen", () => {
    const only = (i: number) => stateOf(looks.map((_, k) => Number(k === i)));
    const loading = (i: number) => [...new Set((mixed.layers as any[]).filter((layer) => shown(layer, 10, only(i))).map((layer) => layer.source))].filter((id) => ["dem", "satellite", "contours", "contours-close", "contours-normal"].includes(id)).sort();
    expect(loading(0)).toEqual([]);
    expect(loading(1)).toEqual(["satellite"]);
    expect(loading(2)).toEqual(["contours", "dem", "satellite"]);
    expect(loading(3)).toContain("dem");
    expect(attributionFor(looks)).toContain("EOX");
  });
});
