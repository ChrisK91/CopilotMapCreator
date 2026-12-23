import type * as maplibregl from "maplibre-gl";
import type { ExpressionSpecification, FilterSpecification, LayerSpecification, StyleSpecification, SymbolLayerSpecification } from "maplibre-gl";
import type { Camera } from "../model/camera";
import { acrossDateLine, normalizeLongitude, wrappedLongitudeDelta } from "../model/geo";
import { contourSteps, contourTiles } from "../model/contours";
import { legKey, stopById } from "../model/project";
import type { Route } from "../model/Route";
import { TILE_SOURCES } from "../model/tileGaps";
import { blend, goneFrom, pictureSteps, untilOf, type LayerId, type LayerSetting } from "../model/themes";
import type { LatLng, MapPicture, MapTheme, Overlap, Project, VideoLayers, VideoSettings } from "../model/types";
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

const byZoom = (...stops: number[]): ExpressionSpecification =>
  ["interpolate", ["exponential", 1.5], ["zoom"], ...stops] as ExpressionSpecification;
const classIn = (...classes: string[]): FilterSpecification => ["in", ["get", "class"], ["literal", classes]];

/**
 * A value over the zoom: it grows to `to` over `rise` levels from `from` and, with `until`, falls
 * back to 0 over the level after that. Layers blend in and out while zooming instead of popping up.
 */
function zoomCurve(from: number, rise: number, to: number, until?: number): number | ExpressionSpecification {
  const grown = rise && until !== undefined && until < from + rise ? (until - from) / rise : 1;
  const stops = [
    ...(rise ? [from, 0] : []),
    ...(rise && grown === 1 ? [from + rise, to] : []),
    ...(until !== undefined ? [...(rise && until === from + rise ? [] : [until, to * grown]), until + 1, 0] : []),
  ];
  return stops.length ? ["interpolate", ["linear"], ["zoom"], ...stops] as ExpressionSpecification : to;
}

const stepped = (steps: [number, number][]): number | ExpressionSpecification =>
  (steps.length > 1 ? ["interpolate", ["linear"], ["zoom"], ...steps.flat()] as ExpressionSpecification : steps[0][1]);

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
  cityNames: [[6, rankIn(7, 7)], [7, rankIn(8, 99)]],
  townNames: [
    [7, ["all", isClass("town"), rankIn(8, 14)]],
    [8, ["all", isClass("village"), rankIn(11, 14)]],
    [9, rankIn(15, 18)],
    [10, ["all", isClass("village"), rankIn(19, 22)]],
  ],
};

/** A map layer, split by the tile level its features come with. */
function withLevels(layer: LayerSpecification): LayerSpecification[] {
  const groups = LEVEL_GROUPS[layer.id];
  return groups ? byLevel(layer, groups) : [layer];
}

/** A layer without id and zooms; those come from the layer settings. */
type LayerBody = Record<string, unknown>;

/**
 * The one way colors, strengths and zooms get from the look into the map's layers. Each is asked for as
 * "this of a look" and never read from the theme in place, so that two looks can later be mixed here
 * alone (TODO.md, "A look per leg"): a color as steps over a global-state value, a strength as one zoom
 * curve whose stops mix both looks. With satellite pictures a color is a zoom curve too (`tone`): the
 * mix goes into its stops, as the zoom must stay outermost. Neither may depend on the feature, or every step reloads the tiles.
 * What can't mix is not in here: text size, font, language, line widths and which features show.
 */
interface Ink {
  /** Whether a layer is drawn at all. */
  shows(id: LayerId): boolean;
  /** The zooms a layer is drawn at. */
  zooms(id: LayerId): { minzoom: number; maxzoom?: number };
  /** A color, or a list where the map takes one per light. */
  color<T extends string | string[]>(of: (look: MapTheme) => T): T;
  /** The color of a layer's names, or of its lines, on whatever lies under them at each zoom. */
  name(id: LayerId): Tone;
  line(id: LayerId): Tone;
  /** What sets names and route off from the ground: the land's color (or `of`), on satellite pictures their own outline. */
  paper(of?: (look: MapTheme) => string): Tone;
  /** A layer's strength over the zoom: `share` of its setting, grown over `rise` levels (0: at once), then out from "until". */
  strength(id: LayerId, share?: number, rise?: number): number | ExpressionSpecification;
}

type Tone = string | ExpressionSpecification;

/**
 * Half the zoom levels a color takes to change where satellite pictures and street map swap places.
 * Short, as white names with a dark outline turn into dark ones with a light outline: halfway both are grey.
 */
const TURN = 0.05;

/** One color where the satellite pictures cover more than half of the street map, another where they don't. */
function tone(pictures: LayerSetting, on: string, off: string): Tone {
  if (!pictures.show || on === off) return off;
  const steps = pictureSteps(pictures);
  const colorAt = (strength: number) => (strength > 0.5 ? on : off);
  const stops: (number | string)[] = [];
  steps.slice(1).forEach(([zoom, strength], i) => {
    const [before, was] = steps[i];
    if (colorAt(was) === colorAt(strength)) return;
    const turn = before + ((zoom - before) * (0.5 - was)) / (strength - was);
    stops.push(turn - TURN, colorAt(was), turn + TURN, colorAt(strength));
  });
  return stops.length ? ["interpolate", ["linear"], ["zoom"], ...stops] as ExpressionSpecification : colorAt(steps[0][1]);
}

/** The layers that can stay visible on satellite pictures, by the switch that says so. */
const ON_TOP: Partial<Record<LayerId, "roads" | "borders">> = { paths: "roads", roadsMinor: "roads", roadsMajor: "roads", rail: "roads", ferries: "roads", regions: "borders", borders: "borders" };
const onTop = ({ layers: { satellite } }: MapTheme, id: LayerId) => ON_TOP[id] !== undefined && satellite.show && satellite.imagery![ON_TOP[id]];

function inkOf(look: MapTheme): Ink {
  const L = look.layers;
  return {
    shows: (id) => L[id].show,
    zooms: (id) => {
      const gone = goneFrom(L[id]);
      return { minzoom: L[id].minZoom, ...(gone === undefined ? {} : { maxzoom: gone }) };
    },
    color: (of) => of(look),
    name: (id) => tone(L.satellite, L.satellite.color, L[id].color),
    line: (id) => (onTop(look, id) ? tone(L.satellite, L.satellite.colors!.lines, L[id].color) : L[id].color),
    paper: (of = ({ land }) => land) => tone(L.satellite, L.satellite.colors!.outline, of(look)),
    strength: (id, share = 1, rise = 1) => (id === "satellite" ? stepped(pictureSteps(L[id])) : zoomCurve(L[id].minZoom, rise, L[id].opacity * share, untilOf(L[id]))),
  };
}

/**
 * Contour lines: a layer for each spacing (finest at the bottom), so the lines a tile level adds
 * fade in with it. Which lines are major depends on their height alone, and lines only get wider
 * with the zoom, so none changes when finer ones come in between.
 */
function contourLayers(setting: LayerSetting, ink: Ink): LayerSpecification[] {
  const steps = contourSteps(setting.spacing);
  const last = steps.at(-1)!.level + 1;
  const every = (metres: number): ExpressionSpecification => ["==", ["%", ["get", "ele"], metres], 0];
  const layer = (metres: number, filter: FilterSpecification, width: unknown) => ({
    id: `contours-${metres}`, type: "line", source: "contours", "source-layer": "contours", ...ink.zooms("contours"), filter,
    layout: { "line-join": "round" }, paint: { "line-color": ink.color((look) => look.layers.contours.color), "line-width": width, "line-opacity": ink.strength("contours") },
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

/**
 * Hill shading. "From all sides" can't be mixed with "From one side": the method is no color or
 * strength. Two such looks need a layer each, with the strength of the other at 0.
 */
function hillPaint(light: LayerSetting["light"], ink: Ink) {
  if (light !== "all") {
    return {
      "hillshade-exaggeration": ink.strength("hillshade", 0.7, 3),
      "hillshade-shadow-color": ink.color((look) => look.layers.hillshade.color), "hillshade-highlight-color": "rgba(255,255,255,0.18)",
    };
  }
  return {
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
 * without global state, so two looks with other colors need a layer each.
 */
function heightRamp({ color, colors, top }: LayerSetting): ExpressionSpecification {
  const { hills, mountains, summits } = colors!;
  return ["interpolate", ["linear"], ["elevation"], 0, color, Math.round(top! * 0.2), hills, Math.round(top! * 0.55), mountains, top!, summits];
}

/**
 * The map below the route, built from the look's layer settings. Every layer starts at its
 * "from zoom" and fades in over one level; hidden layers are left out entirely.
 */
function mapLayers(theme: MapTheme, ink: Ink): LayerSpecification[] {
  const from = (id: LayerId) => theme.layers[id].minZoom;
  const color = (id: LayerId) => ink.color((look) => look.layers[id].color);
  const layers: LayerSpecification[] = [{ id: "land", type: "background", paint: { "background-color": ink.color((look) => look.land) } }];
  const add = (id: LayerId, layer: LayerBody, suffix = "") => {
    if (ink.shows(id)) layers.push(...withLevels({ ...layer, id: id + suffix, ...ink.zooms(id) } as LayerSpecification));
  };

  // Land and water. Heights come first: they are the ground everything else lies on.
  add("heightColors", { type: "color-relief", source: "dem", paint: { "color-relief-color": heightRamp(theme.layers.heightColors), "color-relief-opacity": ink.strength("heightColors") } });
  add("urban", { type: "fill", source: "omt", "source-layer": "landuse", filter: classIn("residential", "commercial", "industrial", "retail", "suburb", "neighbourhood"), paint: { "fill-color": color("urban"), "fill-opacity": ink.strength("urban") } });
  add("parks", { type: "fill", source: "omt", "source-layer": "landcover", filter: classIn("wood", "grass"), paint: { "fill-color": color("parks"), "fill-opacity": ink.strength("parks", 0.75) } });
  add("parks", { type: "fill", source: "omt", "source-layer": "park", paint: { "fill-color": color("parks"), "fill-opacity": ink.strength("parks") } }, "-areas");
  // Over the parks: a glacier in a national park is still white. A layer per class, so no color depends on the feature.
  for (const kind of ["wetland", "sand", "rock", "ice"] as const) {
    add("ground", { type: "fill", source: "omt", "source-layer": "landcover", filter: classIn(kind), paint: { "fill-color": ink.color(({ layers: { ground } }) => (kind === "rock" ? ground.color : ground.colors![kind])), "fill-opacity": ink.strength("ground") } }, `-${kind}`);
  }
  // Shading grows in gently; at continent scale it would only look like noise.
  add("hillshade", { type: "hillshade", source: "dem", paint: hillPaint(theme.layers.hillshade.light, ink) });
  // Below the water, which hides the seabed's lines.
  if (ink.shows("contours")) layers.push(...contourLayers(theme.layers.contours, ink));
  add("water", { type: "fill", source: "omt", "source-layer": "water", paint: { "fill-color": color("water"), "fill-opacity": ink.strength("water", 1, 0) } });
  add("coastline", { type: "line", source: "omt", "source-layer": "water", paint: { "line-color": color("coastline"), "line-width": byZoom(from("coastline"), 0.6, 12, 1.6), "line-opacity": ink.strength("coastline") } });
  add("rivers", { type: "line", source: "omt", "source-layer": "waterway", filter: classIn("river", "canal"), paint: { "line-color": color("rivers"), "line-width": byZoom(from("rivers"), 0.6, 14, 3), "line-opacity": ink.strength("rivers") } });
  add("buildings", { type: "fill", source: "omt", "source-layer": "building", paint: { "fill-color": color("buildings"), "fill-opacity": ink.strength("buildings") } });

  // Borders, roads, rail. On satellite pictures the ones chosen for it stay visible.
  const pictures = layers.length;
  add("regions", { type: "line", source: "omt", "source-layer": "boundary", filter: ["all", ["==", ["get", "admin_level"], 4], ["!", ["to-boolean", ["get", "maritime"]]]], paint: { "line-color": ink.line("regions"), "line-width": 0.8, "line-dasharray": [3, 2], "line-opacity": ink.strength("regions") } });
  // Platforms and corridors are parts of buildings, not ways across the land.
  add("paths", { type: "line", source: "omt", "source-layer": "transportation", filter: ["all", classIn("path"), ["!", ["in", ["get", "subclass"], ["literal", ["platform", "corridor"]]]]], paint: { "line-color": ink.line("paths"), "line-width": byZoom(12, 0.7, 17, 2), "line-dasharray": [3, 1.5], "line-opacity": ink.strength("paths") } });
  add("roadsMinor", { type: "line", source: "omt", "source-layer": "transportation", filter: classIn("tertiary", "minor", "service"), layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ink.line("roadsMinor"), "line-width": byZoom(from("roadsMinor"), 0.5, 16, 5), "line-opacity": ink.strength("roadsMinor") } });
  add("roadsMajor", { type: "line", source: "omt", "source-layer": "transportation", filter: classIn("motorway", "trunk", "primary", "secondary"), layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ink.line("roadsMajor"), "line-width": byZoom(from("roadsMajor"), 0.4, 10, 1.6, 16, 8), "line-opacity": ink.strength("roadsMajor") } });
  add("rail", { type: "line", source: "omt", "source-layer": "transportation", filter: classIn("rail", "transit"), paint: { "line-color": ink.line("rail"), "line-width": byZoom(from("rail"), 0.7, 14, 2.4), "line-opacity": ink.strength("rail") } });
  add("ferries", { type: "line", source: "omt", "source-layer": "transportation", filter: classIn("ferry"), paint: { "line-color": ink.line("ferries"), "line-width": byZoom(4, 0.7, 14, 1.6), "line-dasharray": [4, 3], "line-opacity": ink.strength("ferries") } });
  add("borders", { type: "line", source: "omt", "source-layer": "boundary", filter: ["all", ["==", ["get", "admin_level"], 2], ["!", ["to-boolean", ["get", "maritime"]]]], paint: { "line-color": ink.line("borders"), "line-width": byZoom(2, 0.8, 8, 1.6), "line-opacity": ink.strength("borders", 1, 0) } });
  // The pictures lie over the street map, so it shows where one is missing. Nothing is loaded from where they are gone.
  if (ink.shows("satellite")) {
    const above = (layer: LayerSpecification) => onTop(theme, layer.id.split("-")[0] as LayerId);
    const lines = layers.splice(pictures);
    layers.push(
      ...lines.filter((layer) => !above(layer)),
      { id: "satellite", type: "raster", source: "satellite", ...ink.zooms("satellite"), paint: { "raster-opacity": ink.strength("satellite"), "raster-fade-duration": 0 } },
      ...lines.filter(above),
    );
  }
  return layers;
}

/** Names go above the route so they stay readable. */
function nameLayers(theme: MapTheme, ink: Ink): LayerSpecification[] {
  const from = (id: LayerId) => theme.layers[id].minZoom;
  const color = ink.name;
  const land = ink.paper();
  const k = theme.labels.size;
  const size = (id: LayerId, small: number, big: number) => byZoom(from(id), small * k, from(id) + 8, big * k);
  const name = nameIn(theme.labels);
  const text = (id: LayerId) => ({ "text-color": color(id), "text-halo-color": land, "text-halo-width": 1.4, "text-opacity": ink.strength(id) });
  const layers: LayerSpecification[] = [];
  const add = (id: LayerId, layer: LayerBody, suffix = "") => {
    if (ink.shows(id)) layers.push(...withLevels({ ...layer, id: id + suffix, ...ink.zooms(id) } as LayerSpecification));
  };
  add("waterNames", { type: "symbol", source: "omt", "source-layer": "water_name", layout: { "text-field": name, "text-font": ITALIC, "text-size": 12 * k, "text-letter-spacing": 0.15, "text-max-width": 8 }, paint: { ...text("waterNames"), "text-halo-color": ink.paper((look) => look.layers.water.color) } });
  add("streetNames", { type: "symbol", source: "omt", "source-layer": "transportation_name", filter: ["!", ["in", ["get", "class"], ["literal", ["rail", "transit", "ferry"]]]], layout: { "symbol-placement": "line", "text-field": LOCAL, "text-font": REGULAR, "text-size": size("streetNames", 10, 14), "text-max-angle": 30 }, paint: text("streetNames") });
  add("districtNames", { type: "symbol", source: "omt", "source-layer": "place", filter: classIn("suburb", "quarter", "neighbourhood"), layout: { "text-field": LOCAL, "text-font": BOLD, "text-size": size("districtNames", 10, 13), "text-transform": "uppercase", "text-letter-spacing": 0.1, "text-max-width": 7 }, paint: text("districtNames") });
  // Peaks: a triangle on the spot, the name and the height below. All one text, so nothing shows half; the highest are placed first.
  const height: ExpressionSpecification = ["case", ["has", "ele"], ["concat", "\n", ["to-string", ["get", "ele"]], " m"], ""];
  add("peaks", { type: "symbol", source: "omt", "source-layer": "mountain_peak", filter: ["all", classIn("peak", "volcano"), ["has", "name"]], layout: { "text-field": ["format", "▲\n", { "font-scale": 0.9 }, name, {}, height, { "font-scale": 0.85 }], "text-font": REGULAR, "text-size": size("peaks", 10, 13), "text-anchor": "top", "text-offset": [0, -0.5], "text-line-height": 1.1, "text-max-width": 8, "text-padding": 6, "symbol-sort-key": ["-", 0, ["to-number", ["get", "ele"], 0]] }, paint: text("peaks") });
  // Stations and airports: a dot with the name next to it.
  const stations: FilterSpecification = ["all", ["==", ["get", "class"], "railway"], ["in", ["get", "subclass"], ["literal", ["station", "halt"]]]];
  add("stationNames", { type: "circle", source: "omt", "source-layer": "poi", filter: stations, paint: { "circle-radius": byZoom(from("stationNames"), 2.5, 14, 5), "circle-color": land, "circle-stroke-color": ink.name(theme.layers.rail.show ? "rail" : "stationNames"), "circle-stroke-width": 1.8, "circle-opacity": ink.strength("stationNames"), "circle-stroke-opacity": ink.strength("stationNames") } }, "-dots");
  add("stationNames", { type: "symbol", source: "omt", "source-layer": "poi", filter: stations, layout: { "text-field": name, "text-font": REGULAR, "text-size": size("stationNames", 10, 13), "text-anchor": "left", "text-offset": [0.7, 0], "text-optional": true }, paint: text("stationNames") });
  add("airports", { type: "circle", source: "omt", "source-layer": "aerodrome_label", paint: { "circle-radius": 4, "circle-color": color("airports"), "circle-stroke-color": land, "circle-stroke-width": 1.5, "circle-opacity": ink.strength("airports"), "circle-stroke-opacity": ink.strength("airports") } }, "-dots");
  add("airports", { type: "symbol", source: "omt", "source-layer": "aerodrome_label", layout: { "text-field": name, "text-font": ITALIC, "text-size": size("airports", 10, 13), "text-anchor": "left", "text-offset": [0.7, 0], "text-optional": true }, paint: text("airports") });
  add("townNames", { type: "symbol", source: "omt", "source-layer": "place", filter: classIn("town", "village"), layout: { "text-field": name, "text-font": REGULAR, "text-size": size("townNames", 10, 14) }, paint: text("townNames") });
  add("cityNames", { type: "symbol", source: "omt", "source-layer": "place", filter: ["==", ["get", "class"], "city"], layout: { "text-field": name, "text-font": REGULAR, "text-size": size("cityNames", 11, 17) }, paint: text("cityNames") });
  add("countryNames", { type: "symbol", source: "omt", "source-layer": "place", filter: ["==", ["get", "class"], "country"], layout: { "text-field": name, "text-font": BOLD, "text-size": size("countryNames", 10, 16), "text-transform": "uppercase", "text-letter-spacing": 0.12, "text-max-width": 8 }, paint: text("countryNames") });
  return layers;
}

/** Layers for the trip itself. Their data comes from the functions below. */
function tripLayers(theme: MapTheme, ink: Ink, extras: Look3D): LayerSpecification[] {
  // Stop names use the city name color.
  const text = ink.name("cityNames");
  const land = ink.paper();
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
    ...(theme.effects.glow ? [{ id: "route-glow", type: "line", source: "route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ["get", "color"], "line-width": ["+", width, 12], "line-blur": 10, "line-opacity": ["*", 0.55, opacity] } } as LayerSpecification] : []),
    ...(theme.effects.casing ? [{ id: "route-casing", type: "line", source: "route", filter: ["==", ["get", "line"], "solid"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": land, "line-width": ["+", width, 3], "line-opacity": opacity } } as LayerSpecification] : []),
    // Layer order: the map's place names lie over the route, unless the route should be on top.
    ...(theme.effects.routeOnTop ? nameLayers(theme, ink) : []),
    lineLayer("route-solid", null, "round"),
    lineLayer("route-dashed", [2, 1.5], "butt"),
    lineLayer("route-dotted", [0, 2], "round"),
    ...(theme.effects.routeOnTop ? [] : nameLayers(theme, ink)),
    // Invisible, only for label placement: it keeps the map's own place name from showing half
    // hidden under a named stop, a second time beside the stop's name. Stop names lie above it
    // (placed first), so it never hides them.
    { id: "stop-clear", type: "symbol", source: "stops", filter: ["has", "title"], layout: { "text-field": "MM", "text-font": BOLD, "text-size": 16, "text-padding": 8, "text-allow-overlap": true }, paint: { "text-opacity": 0 } },
    { id: "stops", type: "circle", source: "stops", filter: ["!", ["has", "icon"]], paint: { "circle-radius": 6, "circle-color": "#ffffff", "circle-stroke-color": text, "circle-stroke-width": 2.5 } },
    { id: "stop-images", type: "symbol", source: "stops", filter: ["has", "icon"], layout: { "icon-image": ["get", "icon"], ...always } },
    { id: "stop-names", type: "symbol", source: "stops", filter: ["has", "title"], layout: { "text-field": ["get", "title"], "text-font": BOLD, "text-size": STOP_TEXT, ...stopNameLayout(extras.stopNamePlace ?? "right", extras.markerSize ?? 0), "text-optional": true }, paint: { "text-color": text, "text-halo-color": land, "text-halo-width": 2 } },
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

/**
 * The full map style. The current trip data is part of it, so switching styles
 * (which MapLibre does as a diff) never empties the route.
 */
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

export function buildStyle(theme: MapTheme, view: "flat" | "globe", data: TripData = {}, look3d: Look3D = FLAT): StyleSpecification {
  const terrain = look3d.terrain !== null;
  const ink = inkOf(theme);
  const trip = tripLayers(theme, ink, look3d);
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
    state: Object.fromEntries(FADE_LEVELS.map((level) => [levelKey(level), { default: 1 }])),
    sources: {
      omt: { type: "vector", url: TILES, attribution: ATTRIBUTION },
      ...(theme.layers.hillshade.show || theme.layers.heightColors.show ? { dem: { type: "raster-dem", tiles: [DEM], tileSize: 256, maxzoom: 14, encoding: "terrarium", attribution: DEM_ATTRIBUTION } } : {}),
      ...(theme.layers.contours.show ? { contours: { type: "vector", tiles: [contourTiles(theme.layers.contours.spacing)], maxzoom: contourSteps(theme.layers.contours.spacing).at(-1)!.level, attribution: DEM_ATTRIBUTION } } : {}),
      ...(theme.layers.satellite.show ? { satellite: { type: "raster", tiles: [IMAGERY], tileSize: IMAGERY_TILE, maxzoom: IMAGERY_LEVEL, attribution: IMAGERY_ATTRIBUTION } } : {}),
      route: { type: "geojson", data: data.route ?? emptyCollection() },
      stops: { type: "geojson", data: data.stops ?? emptyCollection() },
      pictures: { type: "geojson", data: data.pictures ?? emptyCollection() },
      traveler: { type: "geojson", data: data.traveler ?? emptyCollection() },
      pulses: { type: "geojson", data: data.pulses ?? emptyCollection() },
      // Its own source: MapLibre advises against sharing one elevation source for shading and terrain.
      ...(terrain ? { terrain: { type: "raster-dem", tiles: [DEM], tileSize: 256, maxzoom: 14, encoding: "terrarium", attribution: DEM_ATTRIBUTION } } : {}),
    },
    layers: [
      ...mapLayers(theme, ink),
      ...(look3d.buildings ? [buildings3d(ink)] : []),
      // On terrain, markers and names float a little above the ground instead of being cut by slopes.
      ...(terrain ? trip.map(liftSymbol) : trip),
    ],
  };
}

/**
 * Tilted maps show coarser tiles towards the horizon (MapLibre's default allows 4 zoom levels on
 * screen). Coarse tiles lack small lakes and many names, so they popped in and names switched as
 * the camera moved. Fewer levels (and room for more tiles) keeps the distance closer to the
 * detail of the foreground. Sources are recreated with styles, so this is set after each change.
 */
export function steadyTilt(map: maplibregl.Map) {
  // Only for sources not seen before: setting it also updates the style, which would loop.
  const done = new WeakSet<object>();
  const apply = () => {
    for (const id of Object.keys(TILE_SOURCES)) {
      // Pictures have nothing that pops in: MapLibre's own choice loads up to half as many and keeps the foreground sharper.
      if (id === "satellite") continue;
      const source = map.getSource(id);
      if (!source || done.has(source)) continue;
      done.add(source);
      map.setSourceTileLodParams(2, 6, id);
    }
  };
  map.on("styledata", apply);
}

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
const STOP_TEXT = 14;

/**
 * Where a stop's name sits. It keeps clear of the stop's own picture and of the moving marker
 * (drawn on the overlay, so the map can't see it): the marker is 48 px × its size across, and it
 * covered the start of the name when it arrived (e.g. "raha hl.n." for Praha hl.n.).
 */
function stopNameLayout(place: NonNullable<Look3D["stopNamePlace"]>, markerSize: number): SymbolLayerSpecification["layout"] {
  const marker = markerSize ? (24 * markerSize + 5) / STOP_TEXT : 0;
  const gap: ExpressionSpecification = ["case", ["has", "icon"], Math.max(1.6, marker), Math.max(0.9, marker)];
  if (place === "auto") {
    return { "text-variable-anchor": ["left", "right", "bottom", "top"], "text-radial-offset": gap };
  }
  const [anchor, dx, dy] = ({ right: ["left", 1, 0], left: ["right", -1, 0], above: ["bottom", 0, -1], below: ["top", 0, 1] } as const)[place];
  const offset = (distance: number): ExpressionSpecification => ["literal", [dx * distance, dy * distance]];
  return { "text-anchor": anchor, "text-offset": ["case", ["has", "icon"], offset(Math.max(1.6, marker)), offset(Math.max(0.9, marker))] };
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

/** About 14 screen pixels at every zoom, in meters (map units at the equator, 512 px tiles). */
const LIFT: ExpressionSpecification = ["interpolate", ["linear"], ["zoom"],
  ...Array.from({ length: 23 }, (_, zoom) => [zoom, (14 * 78271.5) / 2 ** zoom]).flat()] as ExpressionSpecification;

function liftSymbol(layer: LayerSpecification): LayerSpecification {
  if (layer.type !== "symbol") return layer;
  return { ...layer, layout: { ...layer.layout, "symbol-height-offset": LIFT } } as LayerSpecification;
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
      const style = { color: leg.color, width: picked ? leg.width + 4 : leg.width, line: leg.line, leg: i, team: t, picked };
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
 * and the satellite pictures on a line of their own.
 */
export const attributionFor = (theme: MapTheme, terrain = false) =>
  (usesHeights(theme) || terrain ? `${ATTRIBUTION} · ${DEM_ATTRIBUTION}` : ATTRIBUTION) + (theme.layers.satellite.show ? `\n${IMAGERY_ATTRIBUTION}` : "");
