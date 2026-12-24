import type { ContourSpacing } from "./contours";
import { ease } from "./easing";
import type { Easing, MapTheme } from "./types";

// The map look. Simple use: pick a style and a detail level. Fine-tuning: every layer has its
// own switch, color, strength and the zoom level from which it appears.

export type LayerId =
  | "water" | "coastline" | "rivers" | "parks" | "ground" | "urban" | "buildings" | "heightColors" | "hillshade" | "contours" | "satellite"
  | "roadsMajor" | "roadsMinor" | "paths" | "rail" | "ferries" | "borders" | "regions"
  | "countryNames" | "cityNames" | "townNames" | "districtNames" | "streetNames" | "stationNames" | "airports" | "peaks" | "waterNames";

/** Where the light of the hill shading comes from. "all" brings out ridges and valleys whichever way they run. */
export const HILL_LIGHTS = { side: "From one side", all: "From all sides" } as const;
export type HillLight = keyof typeof HILL_LIGHTS;

/** The height (metres) at which the height colors reach the last one. */
export const TOP_RANGE: [number, number] = [500, 6000];

export interface LayerSetting {
  show: boolean;
  color: string;
  /** Zoom level from which the layer fades in (over one level). */
  minZoom: number;
  /** Zoom level from which the layer fades out again (over one level); null: it stays. Read it with `untilOf`. */
  until: number | null;
  /** 0..1 */
  opacity: number;
  /**
   * Layers with several colors: the others, by the name the panel shows. Natural ground: ice, sand and
   * wetland (`color` is rock). Height colors: hills, mountains and summits (`color` is the lowlands).
   * Satellite: what lies on the pictures, the outline of names and route and the lines (`color` is the names).
   */
  colors?: Record<string, string>;
  /** Height colors only: metres from which the ground has the summits' color. */
  top?: number;
  /** Hill shading only. */
  light?: HillLight;
  /** Contour lines only: how close they lie. */
  spacing?: ContourSpacing;
  /** Satellite only. */
  imagery?: Imagery;
}

/** How the satellite pictures and the street map share the zoom levels. `until` is where the pictures start to fade. */
export interface Imagery {
  /** Zoom levels the fade takes. */
  fade: number;
  curve: Easing;
  /** What stays visible on the pictures. */
  roads: boolean;
  borders: boolean;
  /** The style the street map under them was last taken from; "" for a look from before the pictures. */
  under: string;
}

/** Zoom levels the fade between the pictures and the street map can take. */
export const FADE_RANGE: [number, number] = [0.25, 5];

/** The end of the zoom scale in the Style tab. */
export const MAX_ZOOM = 18;

export type Detail = "minimal" | "balanced" | "detailed";

interface LayerInfo {
  label: string;
  group: "Land & water" | "Roads & railways" | "Borders" | "Names";
  /** Allowed range for "from zoom". */
  zoomRange: [number, number];
  /** Zoom from which the layer disappears again unless the look says otherwise (country names give way to cities). */
  until?: number;
  /** What the layer's own color paints, when it has more colors than one. */
  colorLabel?: string;
  hint?: string;
}

/** Every layer, in drawing order within its group. The panel and the map style both use this list. */
export const LAYERS: Record<LayerId, LayerInfo> = {
  water: { label: "Seas & lakes", group: "Land & water", zoomRange: [0, 6] },
  coastline: { label: "Coastlines", group: "Land & water", zoomRange: [0, 12], hint: "A thin line along every shore, like printed maps." },
  rivers: { label: "Rivers & canals", group: "Land & water", zoomRange: [4, 14] },
  parks: { label: "Parks & forests", group: "Land & water", zoomRange: [2, 14] },
  ground: { label: "Natural ground", group: "Land & water", zoomRange: [0, 13], colorLabel: "Rock", hint: "Glaciers, rock, sand and wetland. The color above is rock." },
  urban: { label: "Built-up areas", group: "Land & water", zoomRange: [5, 14], hint: "Shows where towns and cities are." },
  buildings: { label: "Buildings", group: "Land & water", zoomRange: [13, 17], hint: "Only at street level." },
  heightColors: { label: "Height colors", group: "Land & water", zoomRange: [0, 10], colorLabel: "Lowlands", hint: "Colors the land by its height. The color above is the lowlands; a lower summit height suits hills. Elevation data from Mapzen / AWS Open Data." },
  hillshade: { label: "Hill shading", group: "Land & water", zoomRange: [0, 10], hint: "Elevation data from Mapzen / AWS Open Data." },
  contours: { label: "Contour lines", group: "Land & water", zoomRange: [9, 15], hint: "Lines of equal height: every 200 m, and down to every 10 m close up. Closer suits hills and flat country." },
  satellite: { label: "Satellite pictures", group: "Land & water", zoomRange: [0, 10], colorLabel: "Names on them", hint: "The street map lies under them: it shows close up, where the pictures get blurry, and wherever one is missing. The color above is for the names on them." },
  roadsMajor: { label: "Main roads", group: "Roads & railways", zoomRange: [3, 12] },
  roadsMinor: { label: "Small roads", group: "Roads & railways", zoomRange: [9, 16] },
  paths: { label: "Paths & trails", group: "Roads & railways", zoomRange: [12, 17], hint: "Footpaths and cycle paths. Only close up." },
  rail: { label: "Railways", group: "Roads & railways", zoomRange: [4, 14] },
  ferries: { label: "Ferries", group: "Roads & railways", zoomRange: [4, 14] },
  borders: { label: "Country borders", group: "Borders", zoomRange: [0, 8] },
  regions: { label: "Regions & states", group: "Borders", zoomRange: [2, 10] },
  countryNames: { label: "Countries", group: "Names", zoomRange: [0, 5], until: 7 },
  cityNames: { label: "Cities", group: "Names", zoomRange: [2, 10] },
  townNames: { label: "Towns & villages", group: "Names", zoomRange: [6, 14] },
  districtNames: { label: "Districts", group: "Names", zoomRange: [8, 16] },
  streetNames: { label: "Streets", group: "Names", zoomRange: [10, 18] },
  stationNames: { label: "Train stations", group: "Names", zoomRange: [6, 16], hint: "A dot and the name of each station." },
  airports: { label: "Airports", group: "Names", zoomRange: [4, 14] },
  peaks: { label: "Mountain peaks", group: "Names", zoomRange: [7, 16], hint: "Name and height in metres. The highest come first." },
  waterNames: { label: "Seas & lakes", group: "Names", zoomRange: [0, 12] },
};

export const LAYER_IDS = Object.keys(LAYERS) as LayerId[];

/** "From zoom" per detail level; null = hidden. */
const DETAIL: Record<LayerId, [number | null, number | null, number | null]> = {
  water: [0, 0, 0],
  coastline: [null, null, null],
  rivers: [null, 7, 6],
  parks: [null, 5, 4],
  ground: [null, null, 0],
  urban: [null, null, 8],
  buildings: [null, null, 14],
  heightColors: [null, null, null],
  hillshade: [null, null, null],
  contours: [null, null, null],
  // No question of detail: only the style or its own switch turns them on (applyDetail leaves them alone).
  satellite: [null, null, null],
  roadsMajor: [null, 6, 5],
  roadsMinor: [null, 12, 11],
  // Only the Outdoor style shows paths: in towns they are a thicket.
  paths: [null, null, null],
  rail: [null, null, 7],
  ferries: [null, null, 7],
  borders: [0, 0, 0],
  regions: [null, 5, 4],
  countryNames: [0, 0, 0],
  cityNames: [4, 4, 4],
  townNames: [null, 9, 8],
  districtNames: [null, null, 11],
  streetNames: [null, null, 14],
  stationNames: [null, null, 11],
  airports: [null, 8, 7],
  peaks: [null, null, 10],
  waterNames: [null, 2, 1],
};
const DETAILS: Detail[] = ["minimal", "balanced", "detailed"];

interface Palette {
  land: string; water: string; park: string; urban: string; building: string;
  road: string; minor: string; rail: string; border: string; label: string; space: string; shade: string;
  ice: string; rock: string; sand: string; wetland: string;
  heights?: [string, string, string, string];
}

/** The colors by height: lowlands, hills, mountains, summits. A style without its own takes them from its ground. */
const heightsOf = (p: Palette) => p.heights ?? [p.park, p.sand, blend(p.rock, p.shade, 0.15), p.ice];

interface Preset {
  label: string;
  /** Who it's for, shown under the name. */
  use: string;
  palette: Palette;
  detail: Detail;
  /** Layers this style turns on (or moves) whatever the detail level: "from zoom". */
  extra?: Partial<Record<LayerId, number>>;
  /** Strengths of its own. */
  strength?: Partial<Record<LayerId, number>>;
  light?: HillLight;
  glow?: boolean;
  labelSize?: number;
  /** Line under the route in the base color, so it stands out (off on dark styles with glow). */
  casing?: boolean;
}

/** On the satellite pictures: names, their outline (and the route's), roads and borders. */
const ON_PICTURES = { names: "#ffffff", outline: "#0e1712", lines: "#f1e6bd" };

/** Styles for different uses. Each sets colors, a detail level and a few touches of its own. */
export const PRESETS: Record<string, Preset> = {
  atlas: {
    label: "Atlas", use: "Any trip", detail: "balanced",
    palette: { land: "#f3ede2", water: "#a9cfe8", park: "#d5e6c5", urban: "#ebe2d3", building: "#ddd2c1", road: "#ffffff", minor: "#ffffff", rail: "#9a8f80", border: "#b39b86", label: "#4b4237", space: "#0d1620", shade: "#5c4b37", ice: "#e9f3f8", rock: "#ddd5c8", sand: "#f6e5b6", wetland: "#c6ddcf" },
  },
  journal: {
    label: "Journal", use: "Travel blogs", detail: "balanced", extra: { coastline: 0 },
    palette: { land: "#efe3c8", water: "#c9d6cf", park: "#d8dcb5", urban: "#e6d6b6", building: "#d9c7a4", road: "#f8f0dc", minor: "#f8f0dc", rail: "#8c7457", border: "#a0805b", label: "#4a3a28", space: "#2b2218", shade: "#6e5638", ice: "#eaeee4", rock: "#dccdae", sand: "#f3dfa6", wetland: "#cbd7bf" },
  },
  pop: {
    label: "Pop", use: "YouTube & show videos", detail: "balanced", labelSize: 1.1,
    palette: { land: "#fff4c7", water: "#53c5ef", park: "#b8e68a", urban: "#ffe7a3", building: "#f5d98a", road: "#ffd166", minor: "#fff0b8", rail: "#ef476f", border: "#e07a5f", label: "#1d3557", space: "#102a43", shade: "#7a5c1e", ice: "#f0fbff", rock: "#ead9ae", sand: "#ffe08a", wetland: "#a2dfb9" },
  },
  night: {
    label: "Night", use: "Reels & stories", detail: "balanced", glow: true,
    palette: { land: "#1d2731", water: "#0f1820", park: "#223428", urban: "#253240", building: "#2e3c4a", road: "#34424f", minor: "#2b3743", rail: "#56606b", border: "#5b6b78", label: "#c8d3dc", space: "#05080c", shade: "#000000", ice: "#384959", rock: "#29313a", sand: "#36342f", wetland: "#1c3537" },
  },
  mono: {
    label: "Mono", use: "Presentations", detail: "minimal",
    palette: { land: "#f2f2f0", water: "#d6dadd", park: "#e6e7e3", urban: "#e8e8e6", building: "#dcdcda", road: "#ffffff", minor: "#ffffff", rail: "#9b9b9b", border: "#a8a8a8", label: "#3a3a3a", space: "#1a1a1a", shade: "#444444", ice: "#fcfcfc", rock: "#e2e2e0", sand: "#ebebe6", wetland: "#dce1e0" },
  },
  pastel: {
    label: "Pastel", use: "Lifestyle & Instagram", detail: "minimal", extra: { parks: 5, rivers: 7 },
    palette: { land: "#fbf1ec", water: "#bfe3ec", park: "#d9f0d3", urban: "#f6e4dc", building: "#efd6cc", road: "#ffffff", minor: "#ffffff", rail: "#d8a7b1", border: "#e3b5a4", label: "#6d5a72", space: "#2d2438", shade: "#8a6c7a", ice: "#eff7fb", rock: "#ecdfdc", sand: "#fbe7c6", wetland: "#cfe9e0" },
  },
  outdoor: {
    label: "Outdoor", use: "Hiking & cycling", detail: "detailed", extra: { hillshade: 0, contours: 9, roadsMinor: 10, peaks: 8, paths: 12 },
    palette: { land: "#eef0e2", water: "#9ec9e2", park: "#c4dcae", urban: "#e3e0d2", building: "#d6d1bf", road: "#ffffff", minor: "#fbfaf4", rail: "#8a7f6f", border: "#a58e7a", label: "#3d4a32", space: "#14201a", shade: "#3c4a2c", ice: "#e6f3fa", rock: "#dad6cb", sand: "#f1e2b4", wetland: "#b3d6ca" },
  },
  relief: {
    label: "Relief", use: "Mountains & road trips", detail: "balanced", light: "all",
    extra: { heightColors: 0, hillshade: 0, contours: 9, ground: 0, peaks: 8 }, strength: { hillshade: 0.8, parks: 0.35, ground: 0.6, contours: 0.45 },
    // Land is only the paper around the route and the names: the ground has the height colors, all light, so both stay readable.
    palette: { land: "#f8f5ea", water: "#93c3df", park: "#9cc48a", urban: "#e8ddd0", building: "#d9cbb8", road: "#fffdf7", minor: "#fffdf7", rail: "#7d7266", border: "#8c5f4c", label: "#33291f", space: "#12181c", shade: "#474458", ice: "#dbeffa", rock: "#d8cbbb", sand: "#f3e3b3", wetland: "#b4d5c3", heights: ["#c5dcae", "#ece9c0", "#dfc49c", "#f6f3ef"] },
  },
  satellite: {
    label: "Satellite", use: "Nature & flights", detail: "balanced", extra: { satellite: 0, urban: 10, rail: 11, streetNames: 14, buildings: 14, peaks: 10 },
    // The street map close up: in the pictures' own colors, so nothing flashes where they give way and names stay white.
    palette: { land: "#3d4634", water: "#1c3a4f", park: "#2f3f2a", urban: "#494a3d", building: "#5f5e50", road: "#aaa287", minor: "#6e6c59", rail: "#b9b2a0", border: "#f1e6bd", label: "#ffffff", space: "#04070b", shade: "#0b100a", ice: "#c3ced3", rock: "#5b574b", sand: "#84795a", wetland: "#33483f" },
  },
  rail: {
    label: "Rail", use: "Train trips", detail: "minimal", extra: { rail: 4, stationNames: 9, rivers: 7, townNames: 9 },
    palette: { land: "#f4f2ee", water: "#cfe0ea", park: "#e7ecdf", urban: "#ebe8e2", building: "#e0ddd6", road: "#ffffff", minor: "#ffffff", rail: "#3b3f46", border: "#b9aea1", label: "#2f3338", space: "#16191d", shade: "#55524c", ice: "#ebf4f9", rock: "#e1ddd6", sand: "#f1e8cf", wetland: "#d3e2dc" },
  },
  blueprint: {
    label: "Blueprint", use: "Nerdy & technical", detail: "balanced", extra: { rail: 5, coastline: 0 }, glow: true,
    palette: { land: "#0f3a66", water: "#0b2d50", park: "#134270", urban: "#16487a", building: "#1d5288", road: "#4f7fb3", minor: "#3b6a9e", rail: "#d7e6f5", border: "#8fb4da", label: "#eaf3fc", space: "#06192e", shade: "#000814", ice: "#2a5f93", rock: "#184a7a", sand: "#265a80", wetland: "#0f4a6c" },
  },
  ink: {
    label: "Ink", use: "Print & posters", detail: "minimal", extra: { coastline: 0, rivers: 6 },
    palette: { land: "#ffffff", water: "#ffffff", park: "#ffffff", urban: "#f1f1f1", building: "#e4e4e4", road: "#d0d0d0", minor: "#e2e2e2", rail: "#111111", border: "#111111", label: "#111111", space: "#000000", shade: "#000000", ice: "#f7f7f7", rock: "#e9e9e9", sand: "#f2f2f2", wetland: "#eeeeee" },
  },
};

/** Mixes two #rrggbb colors (share of `b`). */
export function blend(a: string, b: string, share: number) {
  const parse = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const [x, y] = [parse(a), parse(b)];
  if (x.some(Number.isNaN) || y.some(Number.isNaN)) return a;
  return `#${x.map((value, i) => Math.round(value + (y[i] - value) * share).toString(16).padStart(2, "0")).join("")}`;
}

/** The color each layer takes from a style's palette. */
function colorFor(id: LayerId, p: Palette): string {
  switch (id) {
    case "water": case "rivers": return p.water;
    case "coastline": return p.border;
    case "parks": return p.park;
    case "ground": return p.rock;
    case "urban": return p.urban;
    case "buildings": return p.building;
    case "heightColors": return heightsOf(p)[0];
    case "hillshade": return p.shade;
    case "contours": return blend(p.border, p.label, 0.35);
    case "satellite": return ON_PICTURES.names;
    case "roadsMajor": return p.road;
    case "roadsMinor": return p.minor;
    case "paths": return blend(p.border, p.label, 0.3);
    case "rail": return p.rail;
    case "ferries": return blend(p.water, p.label, 0.45);
    case "borders": case "regions": return p.border;
    case "districtNames": return p.border;
    default: return p.label;
  }
}

const OPACITY: Partial<Record<LayerId, number>> = { regions: 0.6, urban: 0.8, hillshade: 0.5, contours: 0.75, districtNames: 0.9, waterNames: 0.7, ferries: 0.7 };

/** Where a layer starts to fade out, or undefined if it stays: never before it has faded in. */
export const untilOf = ({ minZoom, until }: LayerSetting) => (until === null ? undefined : Math.max(until, minZoom + 1));
/** The zoom from which nothing of a layer is left, or undefined if it stays. */
export function goneFrom(layer: LayerSetting) {
  const until = untilOf(layer);
  return until === undefined ? undefined : until + (layer.imagery?.fade ?? 1);
}

/** How strongly the satellite pictures cover the street map over the zoom: steps from zoom to strength, straight in between. */
export function pictureSteps(layer: LayerSetting): [zoom: number, strength: number][] {
  const { minZoom, opacity } = layer;
  const { fade, curve } = layer.imagery!;
  const until = untilOf(layer);
  const parts = curve === "linear" ? 1 : 10;
  const steps: [number, number][] = [];
  const change = (from: number, length: number, share: (t: number) => number) => {
    for (let i = 0; i <= parts; i += 1) {
      const zoom = from + (length * i) / parts;
      if (steps.length && zoom <= steps.at(-1)![0]) continue;
      steps.push([zoom, opacity * share(ease(curve, i / parts))]);
    }
  };
  // From the first level on they are simply there.
  if (minZoom > 0) change(minZoom, Math.min(fade, (until ?? Infinity) - minZoom), (t) => t);
  if (until !== undefined) change(until, fade, (t) => 1 - t);
  return steps.length ? steps : [[0, opacity]];
}

/** Shows and hides layers for a detail level; colors stay as they are. A style's own extras stay on. */
export function applyDetail(theme: MapTheme, detail: Detail) {
  const level = DETAILS.indexOf(detail);
  const extra = PRESETS[theme.layers.satellite.imagery!.under || theme.preset]?.extra ?? {};
  theme.detail = detail;
  for (const id of LAYER_IDS) {
    if (id === "satellite") continue;
    const from = extra[id] ?? DETAIL[id][level];
    theme.layers[id].show = from !== null;
    if (from !== null) theme.layers[id].minZoom = from;
    theme.layers[id].until = LAYERS[id].until ?? null;
  }
}

/** A complete look from a style, at its own detail level unless one is given. */
export function themeFromPreset(id: string, detail?: Detail): MapTheme {
  const preset = PRESETS[id] ?? PRESETS.atlas;
  const heights = heightsOf(preset.palette);
  const layers = Object.fromEntries(LAYER_IDS.map((layer) => [layer, {
    show: false,
    color: colorFor(layer, preset.palette),
    minZoom: LAYERS[layer].zoomRange[0],
    until: LAYERS[layer].until ?? null,
    opacity: preset.strength?.[layer] ?? OPACITY[layer] ?? 1,
    ...(layer === "ground" ? { colors: { ice: preset.palette.ice, sand: preset.palette.sand, wetland: preset.palette.wetland } } : {}),
    ...(layer === "heightColors" ? { colors: { hills: heights[1], mountains: heights[2], summits: heights[3] }, top: 3000 } : {}),
    ...(layer === "hillshade" ? { light: preset.light ?? "side" } : {}),
    ...(layer === "contours" ? { spacing: "normal" as const } : {}),
    ...(layer === "satellite" ? {
      show: preset.extra?.satellite !== undefined, until: 12,
      colors: { outline: ON_PICTURES.outline, lines: ON_PICTURES.lines },
      imagery: { fade: 1.5, curve: "ease" as const, roads: false, borders: true, under: PRESETS[id] ? id : "atlas" },
    } : {}),
  }])) as Record<LayerId, LayerSetting>;
  const theme: MapTheme = {
    preset: PRESETS[id] ? id : "atlas",
    detail: preset.detail,
    land: preset.palette.land,
    space: preset.palette.space,
    layers,
    labels: { language: "english", lang: "en", size: preset.labelSize ?? 1 },
    effects: { glow: preset.glow ?? false, casing: preset.casing ?? !preset.glow, routeOnTop: false },
  };
  applyDetail(theme, detail ?? preset.detail);
  return theme;
}

/** Whether the look differs from its style and detail level. */
export function isCustomized(theme: MapTheme): boolean {
  if (!PRESETS[theme.preset]) return false;
  const base = themeFromPreset(theme.preset, theme.detail);
  base.labels.language = theme.labels.language;
  base.labels.lang = theme.labels.lang;
  return JSON.stringify({ ...base, preset: 0 }) !== JSON.stringify({ ...theme, preset: 0 });
}

/** What a look is called: its saved style's name, or its style's ("My Rail" once fine-tuned). */
export function nameOf(theme: MapTheme): string {
  if (theme.preset.startsWith("saved:")) return theme.preset.slice(6);
  const label = PRESETS[theme.preset]?.label;
  return label ? (isCustomized(theme) ? `My ${label}` : label) : "My style";
}

/** The look with another style's street map (its layers and colors) under the satellite pictures. */
export function withStreetMap(theme: MapTheme, id: string): MapTheme {
  const { land, layers } = themeFromPreset(id, theme.detail);
  const { satellite } = theme.layers;
  return { ...theme, land, layers: { ...layers, satellite: { ...satellite, imagery: { ...satellite.imagery!, under: id } } } };
}

/** The style a new trip starts with. */
export const DEFAULT_PRESET = "atlas";
export const defaultTheme = () => themeFromPreset(DEFAULT_PRESET);

/** A few colors that sum up a look, for the style previews. */
/**
 * Languages for translated place names (OpenMapTiles name:xx). Only scripts the map font is
 * known to cover (Latin, Greek, Cyrillic), so no name turns into empty boxes.
 */
export const LABEL_LANGUAGES: [code: string, name: string][] = [
  ["en", "English"], ["de", "German"], ["fr", "French"], ["es", "Spanish"], ["it", "Italian"], ["nl", "Dutch"],
  ["pt", "Portuguese"], ["pl", "Polish"], ["cs", "Czech"], ["sk", "Slovak"], ["sl", "Slovenian"], ["hr", "Croatian"],
  ["hu", "Hungarian"], ["ro", "Romanian"], ["sv", "Swedish"], ["da", "Danish"], ["no", "Norwegian"], ["fi", "Finnish"],
  ["tr", "Turkish"], ["el", "Greek"], ["ru", "Russian"], ["uk", "Ukrainian"],
];
export const languageName = (code: string) => LABEL_LANGUAGES.find(([candidate]) => candidate === code)?.[1] ?? "English";

export const swatchOf = (theme: MapTheme) => ({
  land: theme.layers.heightColors.show ? theme.layers.heightColors.color : theme.land,
  /** The mountains' colors, where the land is colored by height. */
  heights: theme.layers.heightColors.show ? theme.layers.heightColors.colors! : null,
  /** Satellite pictures lie over it. */
  pictures: theme.layers.satellite.show,
  water: theme.layers.water.color,
  park: theme.layers.parks.color,
  urban: theme.layers.urban.color,
  road: theme.layers.roadsMajor.color,
  rail: theme.layers.rail.color,
  border: theme.layers.borders.color,
  label: theme.layers.cityNames.color,
  glow: theme.effects.glow,
});
