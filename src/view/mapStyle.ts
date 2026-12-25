import type * as maplibregl from "maplibre-gl";
import type { ExpressionSpecification, FilterSpecification, LayerSpecification, StyleSpecification, SymbolLayerSpecification } from "maplibre-gl";
import type { Camera } from "../model/camera";
import { acrossDateLine, normalizeLongitude, wrappedLongitudeDelta } from "../model/geo";
import { contourSteps, contourTiles } from "../model/contours";
import { legKey, stopById } from "../model/project";
import type { Route } from "../model/Route";
import { TILE_SOURCES } from "../model/tileGaps";
import { blend, type LayerId, type LayerSetting } from "../model/themes";
import type { LatLng, MapPicture, MapTheme, Overlap, Project, VideoLayers, VideoSettings } from "../model/types";
import { byZoom, Ink, lookState, onTop, stacked } from "./ink";
import { combinedIcon, pictureIcon, stopIcon, travelerIcon } from "./images";

// Free vector tiles (OpenMapTiles schema), no key needed. See https://openfreemap.org
const TILES = "https://tiles.openfreemap.org/planet";
const GLYPHS = "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf";
// Public elevation tiles (AWS Open Data, Mapzen terrarium encoding) for hillshade.
const DEM = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";

export const ATTRIBUTION = "© OpenStreetMap contributors · © OpenMapTiles · OpenFreeMap";
export const DEM_ATTRIBUTION = "Terrain: Mapzen, AWS Open Data";
// EOxCloudless 2016, made from Sentinel-2 pictures (CC BY 4.0). A free service with a fair-use policy
// and rate limits. Later years are for non-commercial use only: don't switch to them.
const IMAGERY = "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg";
/** As EOX asks for it (https://cloudless.eox.at/documentation/faq): visible in every picture and video. */
export const IMAGERY_ATTRIBUTION = "EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016)";

/**
 * CSS pixels a 256 px tile stands for: at each zoom it is drawn at 128 to 256. In 1080p a pixel of the pictures
 * then covers 1 to 2 of the video, against 1.4 to 2.8 with the usual 256, which looked soft. It takes twice as
 * many tiles; 128 would take four times as many.
 */
const IMAGERY_TILE = 181;
/** The finest level loaded: about 13 m a pixel in central Europe (the pictures have 10). The next has four times the tiles and hardly more to see. */
const IMAGERY_LEVEL = 13;

const REGULAR = ["Noto Sans Regular"];
const BOLD = ["Noto Sans Bold"];
const ITALIC = ["Noto Sans Italic"];
const LOCAL: ExpressionSpecification = ["coalesce", ["get", "name"], ["get", "name:latin"]];
/**
 * Place names in the chosen language, or the local name where there is none. English also
 * falls back to the Latin spelling. "both" adds the translated name below when it differs.
 */
function translated(lang: string): ExpressionSpecification {
  return lang === "en"
    ? ["coalesce", ["get", "name:en"], ["get", "name:latin"], ["get", "name"]]
    : ["coalesce", ["get", `name:${lang}`], ["get", "name"], ["get", "name:latin"]];
}
function nameIn({ language, lang }: MapTheme["labels"]): ExpressionSpecification {
  if (language === "local") return LOCAL;
  if (language === "english") return translated(lang);
  const key = `name:${lang}`;
  return ["case",
    ["all", ["has", key], ["!=", ["get", key], ["get", "name"]]],
    ["concat", ["get", "name"], "\n", ["get", key]],
    LOCAL];
}

const classIn = (...classes: string[]): FilterSpecification => ["in", ["get", "class"], ["literal", classes]];

/**
 * Tile levels that bring new features. Vector tiles switch to the next level at every whole zoom,
 * and each level adds whole classes of features at once (secondary roads at 9, minor roads at 12,
 * small villages at 8 to 10, measured on OpenFreeMap's tiles). Without help they all pop in during
 * a single frame. Their layers' opacity is multiplied by `["global-state", "level<n>"]`, which the
 * video sets from the camera's zoom over time (`levelFades` in `view/scene.ts`): features fade in
 * after the camera crosses into their level and fade out before it leaves. Editor maps keep the
 * default of 1, and a settled camera looks the same as without it.
 */
export const FADE_LEVELS = [6, 7, 8, 9, 10, 11, 12, 13, 14, 15] as const;
export const levelKey = (level: number) => `level${level}`;

/** Multiplies an opacity (a value or a zoom curve) by its tile level's fade. MapLibre wants the zoom outermost. */
function atLevel(opacity: unknown, level: number): unknown {
  const fade = ["global-state", levelKey(level)];
  if (Array.isArray(opacity) && opacity[0] === "interpolate" && opacity[2][0] === "zoom") {
    return [...opacity.slice(0, 3), ...opacity.slice(3).map((value, i) => (i % 2 ? ["*", value, fade] : value))];
  }
  return ["*", opacity, fade];
}

const OPACITY = ["fill-opacity", "line-opacity", "text-opacity", "icon-opacity", "circle-opacity", "circle-stroke-opacity"];

/**
 * Splits a layer into the features that come with later tile levels (`groups`: level and filter)
 * and the rest. The later groups lie below and are placed after the rest, so names keep their
 * priority. Each group's opacity follows its level's fade (at once: the style has no transitions).
 */
function byLevel(layer: LayerSpecification, groups: [number, ExpressionSpecification | null][]): LayerSpecification[] {
  const base = (layer as { filter?: FilterSpecification }).filter;
  const join = (filter: ExpressionSpecification | null): FilterSpecification | undefined =>
    (filter === null ? base : base ? ["all", base, filter] : filter) as FilterSpecification | undefined;
  // A group without a filter is the whole layer: nothing is left for the rest.
  const whole = groups.some(([, filter]) => filter === null);
  const rest = ["!", ["any", ...groups.map(([, filter]) => filter)]] as ExpressionSpecification;
  const sorted = [...groups].sort((a, b) => b[0] - a[0]);
  return [
    ...sorted.map(([level, filter]) => {
      const paint: Record<string, unknown> = { ...(layer as { paint?: Record<string, unknown> }).paint };
      for (const key of OPACITY) {
        if (key in paint) paint[key] = atLevel(paint[key], level);
      }
      return { ...layer, id: `${layer.id}-l${level}`, filter: join(filter), paint } as LayerSpecification;
    }),
    ...(whole ? [] : [{ ...layer, filter: join(rest) } as LayerSpecification]),
  ];
}

const rankIn = (low: number, high: number): ExpressionSpecification => ["all", [">=", ["to-number", ["get", "rank"], 0], low], ["<=", ["to-number", ["get", "rank"], 0], high]] as ExpressionSpecification;
const isClass = (...classes: string[]): ExpressionSpecification => ["in", ["get", "class"], ["literal", classes]];

/** Which features of a layer first come with which tile level (OpenMapTiles, measured). */
const LEVEL_GROUPS: Record<string, [number, ExpressionSpecification | null][]> = {
  // Woods and grass come all at once at 7 (park areas earlier).
  parks: [[7, null]],
  // Glaciers are there from 0; the other ground comes at 7.
  "ground-rock": [[7, null]],
  "ground-sand": [[7, null]],
  "ground-wetland": [[7, null]],
  roadsMajor: [[7, isClass("primary")], [9, isClass("secondary")]],
  roadsMinor: [[11, isClass("tertiary")], [12, isClass("minor")], [13, isClass("service")]],
  // A few long trails are there at 12, the network comes at 13. (Ferries come a few at a time.)
  paths: [[13, null]],
  rail: [[8, isClass("rail")], [11, isClass("transit")]],
  rivers: [[12, isClass("canal")]],
  "stationNames-dots": [[12, null]],
  stationNames: [[12, null]],
  "airports-dots": [[8, isClass("international")], [10, ["!", isClass("international")]]],
  airports: [[8, isClass("international")], [10, ["!", isClass("international")]]],
  // Later levels add lower peaks, but nothing in the tiles tells new from old.
  peaks: [[7, null]],
  // Straits (sounds and channels) come as a batch of small names at 8; only the largest seas earlier.
  waterNames: [[8, isClass("strait")]],
  // Names by rank bands whose members all arrive with that level (a few change rank and dip briefly).
  cityNames: [[6, rankIn(7, 7)], [7, rankIn(8, 11)], [8, rankIn(12, 99)]],
  townNames: [
    [7, ["all", isClass("town"), rankIn(8, 14)]],
    [8, ["all", isClass("village"), rankIn(11, 14)]],
    [9, rankIn(15, 18)],
    [10, ["all", isClass("village"), rankIn(19, 22)]],
  ],
};

/** A map layer, split by the tile level its features come with. */
function withLevels(layer: LayerSpecification, kind = layer.id): LayerSpecification[] {
  const groups = LEVEL_GROUPS[kind];
  return groups ? byLevel(layer, groups) : [layer];
}

/** A layer without id and zooms; those come from the layer settings. */
type LayerBody = Record<string, unknown>;

/**
 * Contour lines: a layer for each spacing (finest at the bottom), so the lines a tile level adds
 * fade in with it. Which lines are major depends on their height alone, and lines only get wider
 * with the zoom, so none changes when finer ones come in between.
 */
function contourLayers(setting: LayerSetting, ink: Ink, source: string): LayerSpecification[] {
  const steps = contourSteps(setting.spacing);
  const last = steps.at(-1)!.level + 1;
  const every = (metres: number): ExpressionSpecification => ["==", ["%", ["get", "ele"], metres], 0];
  const layer = (metres: number, filter: FilterSpecification, width: unknown) => ({
    id: `${source}-${metres}`, type: "line", source, "source-layer": "contours", ...ink.zooms("contours"), filter,
    layout: { "line-join": "round", ...ink.visible("contours", "tiles") }, paint: { "line-color": ink.color((look) => look.layers.contours.color), "line-width": width, "line-opacity": ink.strength("contours") },
  }) as LayerSpecification;
  const major = (rest: number, thousands: number) => ["case", every(1000), thousands, rest];
  return steps.flatMap(({ metres, level }, i) => (i
    ? byLevel(layer(metres, ["all", every(metres), ["!", every(steps[i - 1].metres)]], byZoom(level, 0.6, last, metres === 100 ? 1.5 : 0.7)), [[level, null]])
    // Not the line at 0: it is a noisy copy of the shore.
    : [layer(metres, ["all", every(metres), ["!=", ["get", "ele"], 0]], ["interpolate", ["linear"], ["zoom"], 9, major(0.6, 1.2), last, major(1.6, 2.2)])]
  )).reverse();
}

/** Where the lights of "From all sides" stand, how strongly each shades. Mostly from the top left: lit from below, mountains look like valleys. */
const LIGHTS: [direction: number, alpha: string][] = [[315, "ff"], [270, "99"], [0, "99"], [45, "55"]];

/** The source of contour lines with this spacing: looks can differ in it, and each has tiles of its own. */
const contourSource = (setting: LayerSetting, i: number) => (i ? `contours-${setting.spacing}` : "contours");

/** Hill shading. "From all sides" can't be mixed with "From one side" (the method is no color or strength): looks that differ in it get a layer each. */
function hillPaint(light: LayerSetting["light"], ink: Ink) {
  // The light stays on the ground, like a sun. Turning with the camera (MapLibre's default), it flipped
  // the shading of 3D terrain: tiles keep the light of the angle they were last drawn at.
  const fixed = { "hillshade-illumination-anchor": "map" };
  if (light !== "all") {
    return {
      ...fixed,
      "hillshade-exaggeration": ink.strength("hillshade", 0.7, 3),
      // A list of one: MapLibre takes no sum of colors here.
      "hillshade-shadow-color": ink.color((look) => [look.layers.hillshade.color]), "hillshade-highlight-color": "rgba(255,255,255,0.18)",
    };
  }
  return {
    ...fixed,
    "hillshade-method": "multidirectional",
    "hillshade-exaggeration": ink.strength("hillshade", 0.45, 3),
    "hillshade-illumination-direction": LIGHTS.map(([direction]) => direction),
    // At 30° flat ground gets neither shade nor light.
    "hillshade-illumination-altitude": LIGHTS.map(() => 30),
    "hillshade-shadow-color": ink.color((look) => LIGHTS.map(([, alpha]) => look.layers.hillshade.color + alpha)),
    "hillshade-highlight-color": LIGHTS.map(([, alpha]) => `#ffffff${alpha}`),
  };
}

/**
 * Colors by height: lowlands from sea level, then hills, mountains and summits. Below sea level it stays
 * the lowlands' color, as there is land there too; the sea is the water layer's. MapLibre reads this ramp
 * without global state, so looks with other colors get a layer each.
 */
function heightRamp({ color, colors, top }: LayerSetting): ExpressionSpecification {
  const { hills, mountains, summits } = colors!;
  return ["interpolate", ["linear"], ["elevation"], 0, color, Math.round(top! * 0.2), hills, Math.round(top! * 0.55), mountains, top!, summits];
}

/**
 * The map below the route, built from the layer settings of the video's looks. Every layer starts at its
 * "from zoom" and fades in over one level; layers no look shows are left out entirely.
 */
function mapLayers(ink: Ink): LayerSpecification[] {
  const color = (id: LayerId) => ink.color((look) => look.layers[id].color);
  const layers: LayerSpecification[] = [{ id: "land", type: "background", paint: { "background-color": ink.color((look) => look.land) } }];
  const add = (id: LayerId, layer: LayerBody, suffix = "") => {
    if (ink.shows(id)) layers.push(...withLevels({ ...layer, id: id + suffix, ...ink.zooms(id) } as LayerSpecification));
  };
  /** A layer from the height tiles, one for each kind the looks have. */
  const heights = (id: LayerId, type: string, paints: { ink: Ink; paint: object }[]) => paints.forEach(({ ink, paint }, i) => {
    const layout = ink.visible(id, "tiles");
    layers.push({ type, source: "dem", paint, id: i ? `${id}-${i + 1}` : id, ...ink.zooms(id), ...(layout.visibility ? { layout } : {}) } as LayerSpecification);
  });

  // Land and water. Heights come first: they are the ground everything else lies on.
  const ramps = ink.split("heightColors", heightRamp);
  const cover = stacked(ramps.map((kind) => kind.ink.strength("heightColors")));
  heights("heightColors", "color-relief", ramps.map((kind, i) => ({ ink: kind.ink, paint: { "color-relief-color": heightRamp(kind.setting), "color-relief-opacity": cover[i] } })));
  if (ink.shows("urban")) add("urban", { type: "fill", source: "omt", "source-layer": "landuse", filter: classIn("residential", "commercial", "industrial", "retail", "suburb", "neighbourhood"), paint: { "fill-color": color("urban"), "fill-opacity": ink.strength("urban") } });
  if (ink.shows("parks")) {
    add("parks", { type: "fill", source: "omt", "source-layer": "landcover", filter: classIn("wood", "grass"), paint: { "fill-color": color("parks"), "fill-opacity": ink.strength("parks", 0.75) } });
    add("parks", { type: "fill", source: "omt", "source-layer": "park", paint: { "fill-color": color("parks"), "fill-opacity": ink.strength("parks") } }, "-areas");
  }
  // Over the parks: a glacier in a national park is still white. A layer per class, so no color depends on the feature.
  for (const kind of ink.shows("ground") ? ["wetland", "sand", "rock", "ice"] as const : []) {
    add("ground", { type: "fill", source: "omt", "source-layer": "landcover", filter: classIn(kind), paint: { "fill-color": ink.color(({ layers: { ground } }) => (kind === "rock" ? ground.color : ground.colors![kind])), "fill-opacity": ink.strength("ground") } }, `-${kind}`);
  }
  // Shading grows in gently; at continent scale it would only look like noise.
  heights("hillshade", "hillshade", ink.split("hillshade", ({ light }) => light === "all").map((kind) => ({ ink: kind.ink, paint: hillPaint(kind.setting.light, kind.ink) })));
  // Below the water, which hides the seabed's lines.
  ink.split("contours", ({ spacing }) => spacing).forEach((kind, i) => layers.push(...contourLayers(kind.setting, kind.ink, contourSource(kind.setting, i))));
  if (ink.shows("water")) add("water", { type: "fill", source: "omt", "source-layer": "water", paint: { "fill-color": color("water"), "fill-opacity": ink.strength("water", 1, 0) } });
  if (ink.shows("coastline")) add("coastline", { type: "line", source: "omt", "source-layer": "water", paint: { "line-color": color("coastline"), "line-width": ink.width("coastline", (from) => [from, 0.6, 12, 1.6]), "line-opacity": ink.strength("coastline") } });
  if (ink.shows("rivers")) add("rivers", { type: "line", source: "omt", "source-layer": "waterway", filter: classIn("river", "canal"), paint: { "line-color": color("rivers"), "line-width": ink.width("rivers", (from) => [from, 0.6, 14, 3]), "line-opacity": ink.strength("rivers") } });
  if (ink.shows("buildings")) add("buildings", { type: "fill", source: "omt", "source-layer": "building", paint: { "fill-color": color("buildings"), "fill-opacity": ink.strength("buildings") } });

  // Borders, roads, rail. On satellite pictures the ones chosen for it stay visible.
  const [under, over]: LayerSpecification[][] = [[], []];
  const pictures = ink.shows("satellite");
  /** Looks that differ in what lies on the pictures get a layer on either side; one without pictures takes any side there is. */
  const line = (id: LayerId, layer: (ink: Ink) => LayerBody) => {
    const on = ink.only((look) => onTop(look, id));
    const off = ink.only((look) => look.layers.satellite.show && !onTop(look, id));
    const both = on.shows(id) && off.shows(id);
    const sides = !pictures ? [{ ink, to: under, id: id as string }] : both
      ? [{ ink: ink.only((look) => !onTop(look, id)), to: under, id: id as string }, { ink: on, to: over, id: `${id}-top` }]
      : [{ ink, to: on.shows(id) ? over : under, id: id as string }];
    for (const side of sides) if (side.ink.shows(id)) side.to.push(...withLevels({ ...layer(side.ink), id: side.id, ...side.ink.zooms(id) } as LayerSpecification, id));
  };
  line("regions", (ink) => ({ type: "line", source: "omt", "source-layer": "boundary", filter: ["all", ["==", ["get", "admin_level"], 4], ["!", ["to-boolean", ["get", "maritime"]]]], paint: { "line-color": ink.line("regions"), "line-width": 0.8, "line-dasharray": [3, 2], "line-opacity": ink.strength("regions") } }));
  // Platforms and corridors are parts of buildings, not ways across the land.
  line("paths", (ink) => ({ type: "line", source: "omt", "source-layer": "transportation", filter: ["all", classIn("path"), ["!", ["in", ["get", "subclass"], ["literal", ["platform", "corridor"]]]]], paint: { "line-color": ink.line("paths"), "line-width": byZoom(12, 0.7, 17, 2), "line-dasharray": [3, 1.5], "line-opacity": ink.strength("paths") } }));
  line("roadsMinor", (ink) => ({ type: "line", source: "omt", "source-layer": "transportation", filter: classIn("tertiary", "minor", "service"), layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ink.line("roadsMinor"), "line-width": ink.width("roadsMinor", (from) => [from, 0.5, 16, 5]), "line-opacity": ink.strength("roadsMinor") } }));
  line("roadsMajor", (ink) => ({ type: "line", source: "omt", "source-layer": "transportation", filter: classIn("motorway", "trunk", "primary", "secondary"), layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ink.line("roadsMajor"), "line-width": ink.width("roadsMajor", (from) => [from, 0.4, 10, 1.6, 16, 8]), "line-opacity": ink.strength("roadsMajor") } }));
  line("rail", (ink) => ({ type: "line", source: "omt", "source-layer": "transportation", filter: classIn("rail", "transit"), paint: { "line-color": ink.line("rail"), "line-width": ink.width("rail", (from) => [from, 0.7, 14, 2.4]), "line-opacity": ink.strength("rail") } }));
  line("ferries", (ink) => ({ type: "line", source: "omt", "source-layer": "transportation", filter: classIn("ferry"), paint: { "line-color": ink.line("ferries"), "line-width": byZoom(4, 0.7, 14, 1.6), "line-dasharray": [4, 3], "line-opacity": ink.strength("ferries") } }));
  line("borders", (ink) => ({ type: "line", source: "omt", "source-layer": "boundary", filter: ["all", ["==", ["get", "admin_level"], 2], ["!", ["to-boolean", ["get", "maritime"]]]], paint: { "line-color": ink.line("borders"), "line-width": byZoom(2, 0.8, 8, 1.6), "line-opacity": ink.strength("borders", 1, 0) } }));
  layers.push(...under);
  // The pictures lie over the street map, so it shows where one is missing. Nothing is loaded from where they are gone.
  if (pictures) {
    const layout = ink.visible("satellite", "tiles");
    layers.push({ id: "satellite", type: "raster", source: "satellite", ...ink.zooms("satellite"), ...(layout.visibility ? { layout } : {}), paint: { "raster-opacity": ink.strength("satellite"), "raster-fade-duration": 0 } } as LayerSpecification);
  }
  layers.push(...over);
  return layers;
}

/**
 * Names go above the route so they stay readable. Each is there once and changes its color with the look: a second
 * set for another look would double them. So their size, font and language are one look's (`words`).
 */
function nameLayers(words: MapTheme, ink: Ink): LayerSpecification[] {
  const from = (id: LayerId) => words.layers[id].minZoom;
  const color = (id: LayerId) => ink.name(id);
  const land = ink.paper();
  const k = words.labels.size;
  const size = (id: LayerId, small: number, big: number) => byZoom(from(id), small * k, from(id) + 8, big * k);
  const name = nameIn(words.labels);
  const text = (id: LayerId) => ({ "text-color": color(id), "text-halo-color": land, "text-halo-width": 1.4, "text-opacity": ink.strength(id) });
  const layers: LayerSpecification[] = [];
  const add = (id: LayerId, layer: LayerBody & { type: string; layout?: object }, suffix = "") => {
    if (!ink.shows(id)) return;
    const hidden = layer.type === "symbol" ? ink.visible(id, "names") : {};
    layers.push(...withLevels({ ...layer, ...(hidden.visibility ? { layout: { ...layer.layout, ...hidden } } : {}), id: id + suffix, ...ink.zooms(id) } as LayerSpecification));
  };
  add("waterNames", { type: "symbol", source: "omt", "source-layer": "water_name", layout: { "text-field": name, "text-font": ITALIC, "text-size": 12 * k, "text-letter-spacing": 0.15, "text-max-width": 8 }, paint: { ...text("waterNames"), "text-halo-color": ink.paper((look) => look.layers.water.color) } });
  add("streetNames", { type: "symbol", source: "omt", "source-layer": "transportation_name", filter: ["!", ["in", ["get", "class"], ["literal", ["rail", "transit", "ferry"]]]], layout: { "symbol-placement": "line", "text-field": LOCAL, "text-font": REGULAR, "text-size": size("streetNames", 10, 14), "text-max-angle": 30 }, paint: text("streetNames") });
  add("districtNames", { type: "symbol", source: "omt", "source-layer": "place", filter: classIn("suburb", "quarter", "neighbourhood"), layout: { "text-field": LOCAL, "text-font": BOLD, "text-size": size("districtNames", 10, 13), "text-transform": "uppercase", "text-letter-spacing": 0.1, "text-max-width": 7 }, paint: text("districtNames") });
  // Peaks: a triangle on the spot, the name and the height below. All one text, so nothing shows half; the highest are placed first.
  const height: ExpressionSpecification = ["case", ["has", "ele"], ["concat", "\n", ["to-string", ["get", "ele"]], " m"], ""];
  add("peaks", { type: "symbol", source: "omt", "source-layer": "mountain_peak", filter: ["all", classIn("peak", "volcano"), ["has", "name"]], layout: { "text-field": ["format", "▲\n", { "font-scale": 0.9 }, name, {}, height, { "font-scale": 0.85 }], "text-font": REGULAR, "text-size": size("peaks", 10, 13), "text-anchor": "top", "text-offset": [0, -0.5], "text-line-height": 1.1, "text-max-width": 8, "text-padding": 6, "symbol-sort-key": ["-", 0, ["to-number", ["get", "ele"], 0]] }, paint: text("peaks") });
  // Stations and airports: a dot with the name next to it.
  const stations: FilterSpecification = ["all", ["==", ["get", "class"], "railway"], ["in", ["get", "subclass"], ["literal", ["station", "halt"]]]];
  add("stationNames", { type: "circle", source: "omt", "source-layer": "poi", filter: stations, paint: { "circle-radius": ink.width("stationNames", (first) => [first, 2.5, 14, 5]), "circle-color": land, "circle-stroke-color": ink.name((look) => (look.layers.rail.show ? "rail" : "stationNames")), "circle-stroke-width": 1.8, "circle-opacity": ink.strength("stationNames"), "circle-stroke-opacity": ink.strength("stationNames") } }, "-dots");
  add("stationNames", { type: "symbol", source: "omt", "source-layer": "poi", filter: stations, layout: { "text-field": name, "text-font": REGULAR, "text-size": size("stationNames", 10, 13), "text-anchor": "left", "text-offset": [0.7, 0], "text-optional": true }, paint: text("stationNames") });
  add("airports", { type: "circle", source: "omt", "source-layer": "aerodrome_label", paint: { "circle-radius": 4, "circle-color": color("airports"), "circle-stroke-color": land, "circle-stroke-width": 1.5, "circle-opacity": ink.strength("airports"), "circle-stroke-opacity": ink.strength("airports") } }, "-dots");
  add("airports", { type: "symbol", source: "omt", "source-layer": "aerodrome_label", layout: { "text-field": name, "text-font": ITALIC, "text-size": size("airports", 10, 13), "text-anchor": "left", "text-offset": [0.7, 0], "text-optional": true }, paint: text("airports") });
  add("townNames", { type: "symbol", source: "omt", "source-layer": "place", filter: classIn("town", "village"), layout: { "text-field": name, "text-font": REGULAR, "text-size": size("townNames", 10, 14) }, paint: text("townNames") });
  add("cityNames", { type: "symbol", source: "omt", "source-layer": "place", filter: ["==", ["get", "class"], "city"], layout: { "text-field": name, "text-font": REGULAR, "text-size": size("cityNames", 11, 17) }, paint: text("cityNames") });
  add("countryNames", { type: "symbol", source: "omt", "source-layer": "place", filter: ["==", ["get", "class"], "country"], layout: { "text-field": name, "text-font": BOLD, "text-size": size("countryNames", 10, 16), "text-transform": "uppercase", "text-letter-spacing": 0.12, "text-max-width": 8 }, paint: text("countryNames") });
  return layers;
}

/** Layers for the trip itself. Their data comes from the functions below. */
function tripLayers(looks: MapTheme[], words: MapTheme, ink: Ink, extras: Look3D): LayerSpecification[] {
  // Stop names use the city name color.
  const text = ink.name("cityNames");
  const land = ink.paper();
  const casing = ink.casing();
  const glows = looks.filter((look) => look.effects.glow).length;
  // Opacity of the part of the route that is still ahead, set per feature.
  const opacity: ExpressionSpecification = ["get", "opacity"];
  const width: ExpressionSpecification = ["get", "width"];
  const lineLayer = (id: string, dash: number[] | null, cap: "butt" | "round"): LayerSpecification => ({
    id, type: "line", source: "route",
    filter: ["==", ["get", "line"], id.replace("route-", "")],
    layout: { "line-cap": cap, "line-join": "round" },
    paint: { "line-color": ["get", "color"], "line-width": width, "line-opacity": opacity, ...(dash ? { "line-dasharray": dash } : {}) },
  });
  const always = { "icon-allow-overlap": true, "icon-ignore-placement": true };
  return [
    // Optional glow under the route, then a thin outline in the land color, then the line itself.
    // The glow's strength comes with each leg too, so where only some looks have one, their share is in the data (`routeData`).
    ...(glows ? [{ id: "route-glow", type: "line", source: "route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": ["+", width, 12], "line-blur": 10, "line-opacity": glows < looks.length ? ["*", 0.55, opacity, ["coalesce", ["get", "glow"], 1]] : ["*", 0.55, opacity] } } as LayerSpecification] : []),
    ...(casing ? [{ id: "route-casing", type: "line", source: "route", filter: ["==", ["get", "line"], "solid"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": casing, "line-width": ["+", width, 3], "line-opacity": opacity } } as LayerSpecification] : []),
    // Layer order: the map's place names lie over the route, unless the route should be on top.
    ...(words.effects.routeOnTop ? nameLayers(words, ink) : []),
    lineLayer("route-solid", null, "round"),
    lineLayer("route-dashed", [2, 1.5], "butt"),
    lineLayer("route-dotted", [0, 2], "round"),
    ...(words.effects.routeOnTop ? [] : nameLayers(words, ink)),
    // Invisible, only for label placement: it keeps the map's own place name from showing half
    // hidden under a named stop, a second time beside the stop's name. Stop names lie above it
    // (placed first), so it never hides them.
    { id: "stop-clear", type: "symbol", source: "stops", filter: ["all", ["has", "title"], ["!", ["has", "edge"]]], layout: { "text-field": "MM", "text-font": BOLD, "text-size": 16, "text-padding": 8, "text-allow-overlap": true }, paint: { "text-opacity": 0 } },
    { id: "stops", type: "circle", source: "stops", filter: ["all", ["!", ["has", "icon"]], ["!", ["has", "edge"]]], paint: { "circle-radius": 6, "circle-color": "#ffffff", "circle-stroke-color": text, "circle-stroke-width": 2.5 } },
    { id: "stop-images", type: "symbol", source: "stops", filter: ["has", "icon"], layout: { "icon-image": ["get", "icon"], ...always } },
    { id: "stop-names", type: "symbol", source: "stops", filter: ["all", ["has", "title"], ["!", ["has", "edge"]]], layout: { "text-field": ["get", "title"], "text-font": BOLD, "text-size": STOP_TEXT, ...stopNameLayout(extras.stopNamePlace ?? "right", extras.markerSize ?? 0), "text-optional": true }, paint: { "text-color": text, "text-halo-color": land, "text-halo-width": 2 } },
    // A name whose stop is just outside the frame (`view/edgeNames.ts`).
    { id: "stop-names-edge", type: "symbol", source: "stops", filter: ["has", "edge"], layout: { "text-field": ["get", "title"], "text-font": BOLD, "text-size": STOP_TEXT, "text-anchor": ["get", "anchor"], "text-offset": ["get", "offset"] }, paint: { "text-color": text, "text-halo-color": land, "text-halo-width": 2 } },
    {
      id: "pictures", type: "symbol", source: "pictures",
      layout: {
        "icon-image": ["get", "icon"], "icon-size": ["get", "size"], "icon-anchor": "bottom", ...always,
        "text-field": ["get", "label"], "text-font": BOLD, "text-size": 13, "text-anchor": "top", "text-offset": [0, 0.3], "text-optional": true,
      },
      paint: { "icon-opacity": ["get", "opacity"], "text-opacity": ["get", "opacity"], "text-color": text, "text-halo-color": land, "text-halo-width": 2 },
    },
    { id: "pulses", type: "circle", source: "pulses", paint: { "circle-radius": ["get", "radius"], "circle-opacity": 0, "circle-stroke-width": 5, "circle-stroke-color": ["get", "color"], "circle-stroke-opacity": ["get", "opacity"] } },
    {
      id: "traveler", type: "symbol", source: "traveler",
      layout: {
        "icon-image": ["get", "image"], "icon-size": ["get", "size"], ...always,
        "symbol-sort-key": ["get", "order"],
        // Waiting badge above the marker ("⏸ 25 min"), trip clock only.
        "text-field": ["get", "badge"], "text-font": BOLD, "text-size": 12, "text-anchor": "bottom",
        "text-offset": ["literal", [0, -2.2]], "text-allow-overlap": true, "text-ignore-placement": true,
      },
      paint: { "icon-opacity": ["get", "opacity"], "text-opacity": ["get", "opacity"], "text-color": "#ffffff", "text-halo-color": "#161512", "text-halo-width": 3 },
    },
  ];
}

const emptyCollection = (): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features: [] });

export type SourceId = "route" | "stops" | "traveler" | "pictures" | "pulses";
export type TripData = Partial<Record<SourceId, GeoJSON.FeatureCollection>>;

/** Chroma-key green (the broadcast "keying green"), for compositing in a video editor. */
export const KEY_GREEN = "#00b140";

/** The video shows no map: route and markers alone ("plain", "key"), or only the text ("overlay"). */
export const groundOnly = (layers: VideoLayers) => layers === "plain" || layers === "key" || layers === "overlay";

/**
 * The look the video uses: the map's own, or, for "plain" and "key", no map layers at all on the
 * land colour or on keying green, so the route and markers can be laid over other footage.
 */
export function videoTheme(theme: MapTheme, layers: VideoLayers, keyColor = KEY_GREEN): MapTheme {
  if (!groundOnly(layers)) return theme;
  const ground = layers === "plain" ? theme.land : keyColor;
  const hidden = Object.fromEntries(Object.entries(theme.layers).map(([id, layer]) => [id, { ...layer, show: false }])) as MapTheme["layers"];
  return { ...theme, land: ground, space: ground, layers: hidden };
}

/**
 * The full map style. The current trip data is part of it, so switching styles
 * (which MapLibre does as a diff) never empties the route.
 * `look`: the look, or every look of the video (`videoLooks`), mixed by the shares the Stage sets (`view/ink.ts`).
 * `words`: the look that sets size, font, language and place of the names, when it is another one.
 */
export function buildStyle(look: MapTheme | MapTheme[], view: "flat" | "globe", data: TripData = {}, look3d: Look3D = FLAT, words?: MapTheme): StyleSpecification {
  const looks = Array.isArray(look) ? look : [look];
  const terrain = look3d.terrain !== null;
  const ink = new Ink(looks);
  const trip = tripLayers(looks, words ?? looks[0], ink, look3d);
  const contours = ink.split("contours", ({ spacing }) => spacing).map(({ setting }, i) => [contourSource(setting, i),
    { type: "vector", tiles: [contourTiles(setting.spacing)], maxzoom: contourSteps(setting.spacing).at(-1)!.level, attribution: DEM_ATTRIBUTION }]);
  return {
    version: 8,
    projection: { type: view === "globe" ? "globe" : "mercator" },
    // The sky shows once the map is tilted: a light tint of the water color, hazy at the horizon.
    sky: {
      "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 0.8, 5, 0.6, 7, 0],
      "sky-color": ink.color((look) => blend(look.layers.water.color, "#ffffff", 0.35)),
      "horizon-color": ink.color((look) => blend(look.land, "#ffffff", 0.45)),
      "fog-color": ink.color((look) => look.land),
      "sky-horizon-blend": 0.6,
      "horizon-fog-blend": 0.7,
      "fog-ground-blend": 0.6,
    },
    ...(terrain ? { terrain: { source: "terrain", exaggeration: look3d.terrain! } } : {}),
    glyphs: GLYPHS,
    // Every change shows at once: an exported frame must never be caught halfway through one.
    transition: { duration: 0, delay: 0 },
    // Every tile level's fade starts fully shown (see FADE_LEVELS).
    state: { ...Object.fromEntries(FADE_LEVELS.map((level) => [levelKey(level), { default: 1 }])), ...lookState(looks.length) } as StyleSpecification["state"],
    sources: {
      omt: { type: "vector", url: TILES, attribution: ATTRIBUTION },
      ...(ink.shows("hillshade") || ink.shows("heightColors") ? { dem: { type: "raster-dem", tiles: [DEM], tileSize: 256, maxzoom: 14, encoding: "terrarium", attribution: DEM_ATTRIBUTION } } : {}),
      ...Object.fromEntries(contours),
      ...(ink.shows("satellite") ? { satellite: { type: "raster", tiles: [IMAGERY], tileSize: IMAGERY_TILE, maxzoom: IMAGERY_LEVEL, attribution: IMAGERY_ATTRIBUTION } } : {}),
      route: { type: "geojson", data: data.route ?? emptyCollection() },
      stops: { type: "geojson", data: data.stops ?? emptyCollection() },
      pictures: { type: "geojson", data: data.pictures ?? emptyCollection() },
      traveler: { type: "geojson", data: data.traveler ?? emptyCollection() },
      pulses: { type: "geojson", data: data.pulses ?? emptyCollection() },
      // Its own source: MapLibre advises against sharing one elevation source for shading and terrain.
      ...(terrain ? { terrain: { type: "raster-dem", tiles: [DEM], tileSize: 256, maxzoom: 14, encoding: "terrarium", attribution: DEM_ATTRIBUTION } } : {}),
    },
    layers: [
      ...mapLayers(ink),
      ...(look3d.buildings ? [buildings3d(ink)] : []),
      ...trip,
    ],
  };
}

/**
 * Tilted maps show coarser tiles towards the horizon (MapLibre's default allows 4 zoom levels on
 * screen). Coarse tiles lack small lakes and many names, so they popped in and names switched as
 * the camera moved. Fewer levels (and room for more tiles) keeps the distance closer to the
 * detail of the foreground. Sources are recreated with styles, so this is set after each change.
 *
 * Not for the 3D terrain: MapLibre picks the tiles of its mesh without this setting, so the height
 * tiles didn't fit them, parts fell back to very coarse heights and the ground jumped as the camera
 * turned.
 *
 * On the globe MapLibre would take the next level's tiles before the whole zoom level, the sooner
 * the more tilted: their features showed, went again as their fade began at the whole level, and
 * faded in. There the tiles change at the whole level, with the fades.
 */
export function steadyTilt(map: maplibregl.Map) {
  // Only for sources not seen before: setting it also updates the style, which would loop.
  const done = new WeakMap<object, boolean>();
  const apply = () => {
    const globe = map.getProjection()?.type === "globe";
    for (const id of Object.keys(TILE_SOURCES)) {
      // Pictures have nothing that pops in: MapLibre's own choice loads up to half as many and keeps the foreground sharper.
      if (id === "satellite" || id === "terrain") continue;
      const source = map.getSource(id);
      if (!source || done.get(source) === globe) continue;
      done.set(source, globe);
      if (globe) source.calculateTileZoom = (zoom: number) => zoom;
      else map.setSourceTileLodParams(2, 6, id);
    }
  };
  map.on("styledata", apply);
}

/**
 * On terrain, names and pictures are never hidden behind hills. MapLibre hides a symbol whose
 * spot fails a test against a picture of the terrain's depth. Its own way around that, lifting
 * symbols by meters (`symbol-height-offset`), is worked out once per map tile: names dropped by
 * several pixels in one frame whenever a tile was swapped for another level. So the test gets an
 * all-white picture instead: nothing is ever in front.
 */
export function namesOverTerrain(map: maplibregl.Map) {
  const done = new WeakSet<object>();
  const apply = () => {
    const terrain = map.terrain;
    if (!terrain || done.has(terrain)) return;
    done.add(terrain);
    const original = terrain.getTerrainData.bind(terrain);
    let white = false;
    terrain.getTerrainData = (tile) => {
      const data = original(tile);
      // Made by the call above; MapLibre uses it until it has drawn a depth picture.
      if (!white) terrain._emptyDepthTexture.update({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) } as Parameters<typeof terrain._emptyDepthTexture.update>[0], { premultiply: false });
      white = true;
      data.depthTexture = terrain._emptyDepthTexture.texture;
      return data;
    };
  };
  map.on("terrain", apply);
  map.on("styledata", apply);
}

/**
 * The color behind the map: space around the globe. A flat map fills the frame, but tilted terrain can miss a pixel at
 * its top edge, a dark line there in a single frame: in the land's color nobody sees it.
 */
export const behindMap = (look: MapTheme, view: VideoSettings["view"]) => (view === "globe" ? look.space : look.land);

/**
 * What the video settings add to the style: terrain (its exaggeration, or null), extruded
 * buildings, and where stop names sit (`markerSize`: the moving marker's size, 0 = none).
 */
export interface Look3D {
  terrain: number | null;
  buildings: boolean;
  stopNamePlace?: VideoSettings["stopNamePlace"];
  markerSize?: number;
}
const FLAT: Look3D = { terrain: null, buildings: false };

/** Stop name text size (px); offsets below are in ems of it. */
export const STOP_TEXT = 14;

export type StopNamePlace = VideoSettings["stopNamePlace"];

/** A stop name's anchor and offset (ems) beside its spot, clear of the stop's picture and of the moving marker. */
export function stopNameOffset(place: Exclude<StopNamePlace, "auto">, picture: boolean, markerSize: number) {
  const marker = markerSize ? (24 * markerSize + 5) / STOP_TEXT : 0;
  const distance = Math.max(picture ? 1.6 : 0.9, marker);
  const [anchor, dx, dy] = ({ right: ["left", 1, 0], left: ["right", -1, 0], above: ["bottom", 0, -1], below: ["top", 0, 1] } as const)[place];
  return { anchor, offset: [dx * distance, dy * distance] as [number, number] };
}

/**
 * Where a stop's name sits. It keeps clear of the stop's own picture and of the moving marker
 * (drawn on the overlay, so the map can't see it): the marker is 48 px × its size across, and it
 * covered the start of the name when it arrived (e.g. "raha hl.n." for Praha hl.n.).
 */
function stopNameLayout(place: StopNamePlace, markerSize: number): SymbolLayerSpecification["layout"] {
  const marker = markerSize ? (24 * markerSize + 5) / STOP_TEXT : 0;
  if (place === "auto") {
    const gap: ExpressionSpecification = ["case", ["has", "icon"], Math.max(1.6, marker), Math.max(0.9, marker)];
    return { "text-variable-anchor": ["left", "right", "bottom", "top"], "text-radial-offset": gap };
  }
  const offset = (picture: boolean): ExpressionSpecification => ["literal", stopNameOffset(place, picture, markerSize).offset];
  return { "text-anchor": stopNameOffset(place, false, markerSize).anchor, "text-offset": ["case", ["has", "icon"], offset(true), offset(false)] };
}

/** Buildings as blocks at street level, in the style's building color. */
function buildings3d(ink: Ink): LayerSpecification {
  return {
    id: "buildings-3d", type: "fill-extrusion", source: "omt", "source-layer": "building", minzoom: 14,
    paint: {
      "fill-extrusion-color": ink.color((look) => look.layers.buildings.color),
      "fill-extrusion-height": ["coalesce", ["get", "render_height"], 8],
      "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
      "fill-extrusion-opacity": ["interpolate", ["linear"], ["zoom"], 14, 0, 14.5, 0.9],
    },
  };
}

// --- Data for the trip layers --------------------------------------------

const line = (coordinates: LatLng[], properties: object): GeoJSON.Feature => ({
  type: "Feature",
  properties,
  geometry: { type: "LineString", coordinates: acrossDateLine(coordinates).map(([lat, lng]) => [lng, lat]) },
});

const point = ([lat, lng]: LatLng, properties: object): GeoJSON.Feature => ({
  type: "Feature",
  properties,
  geometry: { type: "Point", coordinates: [lng, lat] },
});

/**
 * Route lines of all teams. A stretch that several teams share is drawn once, so the
 * line visibly splits where they go separate ways.
 * `travelled` gives, per leg key, the share already covered (for the video); null draws
 * everything as travelled (editor). `highlight` dims the other teams in the editor;
 * `selectedLeg` (a leg key) is drawn wider and the rest fainter.
 */
export function routeData(
  project: Project, routes: Route[], travelled: Map<string, number> | null,
  ahead: "show" | "faint" | "hide", highlight: number | null = null, selectedLeg: string | null = null,
  /** 3D video: flights fly in an arc drawn over the map; their line on the ground is a faint shadow. */
  airborne = false,
  /** How strongly the glow shows, where only some of the video's looks have one. */
  glow?: number,
): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  const aheadOpacity = { show: 1, faint: 0.35, hide: 0 }[ahead];
  const drawn = new Set<string>();
  project.teams.forEach((team, t) => {
    const route = routes[t];
    if (!route) return;
    team.legs.forEach((leg, i) => {
      const key = legKey(team, i);
      if (drawn.has(key)) return;
      drawn.add(key);
      const from = route.legStarts[i];
      const to = route.legStarts[i + 1];
      if (from === undefined || to === undefined) return;
      const picked = selectedLeg === key;
      const style = { color: leg.color, width: picked ? leg.width + 4 : leg.width, line: leg.line, leg: i, team: t, picked, ...(glow === undefined ? {} : { glow }) };
      const dim = (highlight !== null && highlight !== t ? 0.45 : 1) * (selectedLeg && !picked ? 0.5 : 1) * (airborne && leg.mode === "flight" ? 0.3 : 1);
      const share = travelled ? travelled.get(key) ?? 0 : 1;
      const split = from + (to - from) * share;
      if (split > from) features.push(line(route.between(from, split), { ...style, opacity: dim }));
      if (to > split && aheadOpacity > 0) features.push(line(route.between(split, to), { ...style, opacity: aheadOpacity * dim }));
    });
  });
  // The selected leg is drawn last, so it lies on top.
  const top = features.filter((feature) => feature.properties!.picked);
  return { type: "FeatureCollection", features: [...features.filter((feature) => !feature.properties!.picked), ...top] };
}

/** Stops of all teams that show a marker. */
export function stopData(project: Project, withNames: boolean): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: project.stops.filter((stop) => stop.showMarker).map((stop) => point([stop.lat, stop.lng], {
      ...(withNames ? { title: stop.label ? `${stop.name} · ${stop.label}` : stop.name } : {}),
      ...(stop.image ? { icon: stopIcon(stop.image) } : {}),
    })),
  };
}

/** Pictures on the map. With a time they fade in at `appearAt`; without, all are shown. */
export function pictureData(pictures: MapPicture[], time: number | null): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: pictures.map((picture) => {
      const opacity = time === null || picture.appearAt <= 0 ? 1 : Math.max(0, Math.min(1, (time - picture.appearAt) / 0.6 + 1));
      return point([picture.lat, picture.lng], { icon: pictureIcon(picture.image), size: picture.size, label: picture.label, opacity });
    }).filter((feature) => feature.properties!.opacity > 0),
  };
}

export interface TravelerMark {
  point: LatLng;
  icon: string;
  color: string;
  image: string | null;
  /** Small text above the marker, e.g. how long the team waits. */
  badge?: string;
  /** The team's current leg setting for meeting other markers. */
  overlap?: Overlap | "auto";
  /** Travel mode for the small badge (when the team has its own marker), or "". */
  mode?: string;
  /** Shape and ring of the marker (see `styleKey`), "" for the classic round one. */
  style?: string;
  /** A shadow on the ground in tilted views: how dark it is (0 or missing: none). */
  shadow?: number;
  /** A Dot's pulse: where its ring is (0..1), its colour, and how strongly it shows while the marker turns into a Dot or out of one. */
  pulse?: { phase: number; color: string; strength: number };
  /** Its size follows perspective in tilted views. */
  perspective?: boolean;
  /** The look of the leg before, fading out (share of the new look: `fade`). */
  from?: { icon: string; color: string; image: string | null; mode?: string; style?: string };
  fade?: number;
  /** A plane's height (metres as drawn, from sea level): it is drawn in the air, not on the map. */
  altitude?: number;
  /** On terrain: where the marker is just before and after, whose ground heights it averages. */
  trail?: LatLng[];
}

const smoothstep = (x: number) => {
  const t = Math.max(0, Math.min(1, x));
  return t * t * (3 - 2 * t);
};

/**
 * Moving markers. When teams come close, their markers change smoothly with the distance on
 * screen, so they never jump. Per pair of teams, the earlier team's leg setting decides (unless it
 * is "auto"), then the later team's, then the video setting:
 * - "group": the later marker slides into the earlier one and fades; the leader shows "+n".
 * - "side": the markers glide apart and travel next to each other.
 * - "combine": the markers slide together and melt into one round marker with a slice per team;
 *   a team's slice grows as it comes closer.
 * The order is fixed by team, so markers never swap places.
 */
export function travelerData(marks: TravelerMark[], size: number, camera: Camera | null, overlap: Overlap = "side"): GeoJSON.FeatureCollection {
  const spacing = 44 * size;
  const scale = camera ? 512 * 2 ** camera.zoom : 0;
  // Longitudes around the camera, so markers on both sides of the date line are neighbours.
  const middleLng = camera?.center[1] ?? 0;
  const toPixel = ([lat, place]: LatLng): [number, number] => {
    const lng = middleLng + wrappedLongitudeDelta(middleLng, place);
    const sin = Math.sin((lat * Math.PI) / 180);
    return [((lng + 180) / 360) * scale, (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale];
  };
  const toLatLng = ([x, y]: [number, number]): LatLng => {
    const n = Math.PI - (2 * Math.PI * y) / scale;
    return [(180 / Math.PI) * Math.atan(Math.sinh(n)), normalizeLongitude((x / scale) * 360 - 180)];
  };
  const count = marks.length;
  const pixels = marks.map((mark) => toPixel(mark.point));
  // How strongly two markers interact: 0 when far apart, 1 when on top of each other.
  const closeness = (i: number, j: number) =>
    camera ? smoothstep(1 - Math.hypot(pixels[i][0] - pixels[j][0], pixels[i][1] - pixels[j][1]) / (spacing * 1.6)) : 0;
  const modeOf = (i: number, j: number): Overlap => {
    const [a, b] = i < j ? [marks[i], marks[j]] : [marks[j], marks[i]];
    return (a.overlap && a.overlap !== "auto" ? a.overlap : b.overlap && b.overlap !== "auto" ? b.overlap : overlap);
  };

  const position = pixels.map(([x, y]) => [x, y] as [number, number]);
  const opacity = marks.map(() => 1);
  const grouped = marks.map(() => 0);

  // Side by side: each close pair pushes the earlier team left and the later one right.
  for (let i = 0; i < count; i += 1) {
    for (let j = 0; j < count; j += 1) {
      if (i !== j && modeOf(i, j) === "side") position[i][0] += (j < i ? 1 : -1) * (spacing / 2) * closeness(i, j);
    }
  }

  // Group: later markers slide into the earliest close marker and fade out.
  for (let i = 0; i < count; i += 1) {
    for (let j = 0; j < i; j += 1) {
      if (modeOf(i, j) !== "group") continue;
      const w = closeness(i, j);
      if (w <= 0) continue;
      position[i][0] += (pixels[j][0] - position[i][0]) * w;
      position[i][1] += (pixels[j][1] - position[i][1]) * w;
      opacity[i] = Math.min(opacity[i], 1 - w);
      if (w > 0.5) grouped[j] += 1;
    }
  }

  // Combine: clusters of close markers melt into one marker at their weighted middle.
  const weight = marks.map(() => 0);
  const parent = marks.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])));
  for (let i = 0; i < count; i += 1) {
    for (let j = i + 1; j < count; j += 1) {
      if (modeOf(i, j) !== "combine") continue;
      const w = closeness(i, j);
      if (w <= 0) continue;
      weight[i] = Math.max(weight[i], w);
      weight[j] = Math.max(weight[j], w);
      parent[root(j)] = root(i);
    }
  }
  const combined: GeoJSON.Feature[] = [];
  const clusters = new Map<number, number[]>();
  marks.forEach((_, i) => { if (weight[i] > 0) clusters.set(root(i), [...(clusters.get(root(i)) ?? []), i]); });
  for (const members of clusters.values()) {
    const total = members.reduce((sum, i) => sum + weight[i], 0);
    const middle: [number, number] = [
      members.reduce((sum, i) => sum + pixels[i][0] * weight[i], 0) / total,
      members.reduce((sum, i) => sum + pixels[i][1] * weight[i], 0) / total,
    ];
    for (const i of members) {
      position[i][0] += (middle[0] - position[i][0]) * weight[i];
      position[i][1] += (middle[1] - position[i][1]) * weight[i];
      opacity[i] = Math.min(opacity[i], 1 - weight[i]);
    }
    const strength = Math.max(...members.map((i) => weight[i]));
    combined.push(point(toLatLng(middle), {
      image: combinedIcon(members.map((i) => ({ ...marks[i], share: weight[i] }))),
      size,
      opacity: strength,
      badge: members.map((i) => marks[i].badge).filter(Boolean).join("  "),
      order: 2 + strength,
    }));
  }

  const features = marks.map((mark, i) => point(camera ? toLatLng(position[i]) : mark.point, {
    image: travelerIcon(mark.icon, mark.color, mark.image, mark.mode, mark.style),
    ...(mark.from && (mark.fade ?? 1) < 1 ? { imageFrom: travelerIcon(mark.from.icon, mark.from.color, mark.from.image, mark.from.mode, mark.from.style), fade: mark.fade } : {}),
    ...(mark.shadow ? { shadow: mark.shadow } : {}),
    ...(mark.pulse !== undefined ? { pulse: mark.pulse.phase, pulseColor: mark.pulse.color, pulseStrength: mark.pulse.strength } : {}),
    ...(mark.perspective ? { perspective: 1 } : {}),
    size,
    opacity: opacity[i],
    badge: [mark.badge, grouped[i] ? `+${grouped[i]}` : ""].filter(Boolean).join("  "),
    // Fading markers sink below the ones they join.
    order: opacity[i],
    ...(mark.altitude !== undefined ? { altitude: mark.altitude } : {}),
    ...(mark.trail ? { trail: mark.trail, origin: mark.point } : {}),
  }));
  return { type: "FeatureCollection", features: [...features, ...combined] };
}

/** The stop at the start and end of a team's leg, for captions. */
export const legEnds = (project: Project, teamIndex: number, legIndex: number) => {
  const team = project.teams[teamIndex];
  return [stopById(project, team.stopIds[legIndex]), stopById(project, team.stopIds[legIndex + 1])] as const;
};

const usesHeights = ({ layers }: MapTheme) => layers.hillshade.show || layers.heightColors.show || layers.contours.show;

/**
 * Credits for the video: map data, elevation data whenever hill shading, height colors, contour lines or terrain use it,
 * and the satellite pictures on a line of their own. Of several looks, everything one of them uses.
 */
export const attributionFor = (look: MapTheme | MapTheme[], terrain = false) => {
  const looks = Array.isArray(look) ? look : [look];
  return (looks.some(usesHeights) || terrain ? `${ATTRIBUTION} · ${DEM_ATTRIBUTION}` : ATTRIBUTION) + (looks.some((one) => one.layers.satellite.show) ? `\n${IMAGERY_ATTRIBUTION}` : "");
};
