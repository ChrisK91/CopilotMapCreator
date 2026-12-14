import type * as maplibregl from "maplibre-gl";
import type { ExpressionSpecification, FilterSpecification, LayerSpecification, StyleSpecification } from "maplibre-gl";
import type { Route } from "../model/Route";
import type { LatLng, Leg, MapTheme, Stop } from "../model/types";

// Free vector tiles (OpenMapTiles schema), no key needed. See https://openfreemap.org
const TILES = "https://tiles.openfreemap.org/planet";
const GLYPHS = "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf";
// Public elevation tiles (AWS Open Data, Mapzen terrarium encoding) for hillshade.
const DEM = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";

export const ATTRIBUTION = "© OpenStreetMap contributors · © OpenMapTiles · OpenFreeMap";
export const DEM_ATTRIBUTION = "Terrain: Mapzen, AWS Open Data";

const REGULAR = ["Noto Sans Regular"];
const BOLD = ["Noto Sans Bold"];
const ITALIC = ["Noto Sans Italic"];
const NAME: ExpressionSpecification = ["coalesce", ["get", "name:en"], ["get", "name:latin"], ["get", "name"]];

const byZoom = (...stops: number[]): ExpressionSpecification =>
  ["interpolate", ["exponential", 1.5], ["zoom"], ...stops] as ExpressionSpecification;
const classIn = (...classes: string[]): FilterSpecification => ["in", ["get", "class"], ["literal", classes]];

/** The base map: land, water, parks, borders, roads, rail and place names. */
function baseLayers(theme: MapTheme): LayerSpecification[] {
  const { colors: c, show } = theme;
  const layers: LayerSpecification[] = [
    { id: "land", type: "background", paint: { "background-color": c.land } },
  ];
  if (show.parks) {
    layers.push(
      { id: "landcover", type: "fill", source: "omt", "source-layer": "landcover", filter: classIn("wood", "grass", "farmland"), paint: { "fill-color": c.park, "fill-opacity": 0.6 } },
      { id: "park", type: "fill", source: "omt", "source-layer": "park", paint: { "fill-color": c.park, "fill-opacity": 0.8 } },
    );
  }
  if (show.hillshade) {
    layers.push({
      id: "hillshade", type: "hillshade", source: "dem",
      paint: { "hillshade-exaggeration": 0.35, "hillshade-shadow-color": "rgba(0,0,0,0.3)", "hillshade-highlight-color": "rgba(255,255,255,0.2)" },
    });
  }
  layers.push(
    { id: "water", type: "fill", source: "omt", "source-layer": "water", paint: { "fill-color": c.water } },
    { id: "river", type: "line", source: "omt", "source-layer": "waterway", minzoom: 7, filter: classIn("river", "canal"), paint: { "line-color": c.water, "line-width": byZoom(7, 0.6, 14, 3) } },
  );
  if (show.borders) {
    layers.push(
      { id: "border-state", type: "line", source: "omt", "source-layer": "boundary", minzoom: 4, filter: ["all", ["==", ["get", "admin_level"], 4], ["!", ["to-boolean", ["get", "maritime"]]]], paint: { "line-color": c.border, "line-width": 0.7, "line-dasharray": [3, 2], "line-opacity": 0.6 } },
      { id: "border-country", type: "line", source: "omt", "source-layer": "boundary", filter: ["all", ["==", ["get", "admin_level"], 2], ["!", ["to-boolean", ["get", "maritime"]]]], paint: { "line-color": c.border, "line-width": byZoom(2, 0.8, 8, 1.6) } },
    );
  }
  if (show.roads) {
    layers.push(
      { id: "road-minor", type: "line", source: "omt", "source-layer": "transportation", minzoom: 11, filter: classIn("tertiary", "minor"), layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": c.road, "line-width": byZoom(11, 0.5, 16, 5) } },
      { id: "road-major", type: "line", source: "omt", "source-layer": "transportation", minzoom: 5, filter: classIn("motorway", "trunk", "primary", "secondary"), layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": c.road, "line-width": byZoom(5, 0.4, 10, 1.6, 16, 8) } },
    );
  }
  if (show.rail) {
    layers.push({ id: "rail", type: "line", source: "omt", "source-layer": "transportation", minzoom: 6, filter: classIn("rail", "transit"), paint: { "line-color": c.rail, "line-width": byZoom(6, 0.6, 14, 2) } });
  }
  return layers;
}

function labelLayers(theme: MapTheme): LayerSpecification[] {
  if (!theme.show.labels) return [];
  const { label, land, water } = theme.colors;
  const halo = { "text-color": label, "text-halo-color": land, "text-halo-width": 1.4 };
  return [
    { id: "label-water", type: "symbol", source: "omt", "source-layer": "water_name", layout: { "text-field": NAME, "text-font": ITALIC, "text-size": 12, "text-letter-spacing": 0.15 }, paint: { "text-color": label, "text-opacity": 0.6, "text-halo-color": water, "text-halo-width": 1 } },
    { id: "label-country", type: "symbol", source: "omt", "source-layer": "place", maxzoom: 8, filter: ["==", ["get", "class"], "country"], layout: { "text-field": NAME, "text-font": BOLD, "text-size": byZoom(2, 10, 6, 15), "text-transform": "uppercase", "text-letter-spacing": 0.12, "text-max-width": 8 }, paint: halo },
    { id: "label-city", type: "symbol", source: "omt", "source-layer": "place", minzoom: 4, filter: classIn("city", "town"), layout: { "text-field": NAME, "text-font": REGULAR, "text-size": byZoom(4, 10, 12, 16) }, paint: halo },
  ];
}

/** Layers for the trip itself. Their data comes from `routeData`, `stopData` and `travelerData`. */
function tripLayers(theme: MapTheme): LayerSpecification[] {
  // Opacity of the part of the route that is still ahead, set per feature.
  const opacity: ExpressionSpecification = ["get", "opacity"];
  const width: ExpressionSpecification = ["get", "width"];
  const lineLayer = (id: string, dash: number[] | null, cap: "butt" | "round"): LayerSpecification => ({
    id, type: "line", source: "route",
    filter: ["==", ["get", "line"], id.replace("route-", "")],
    layout: { "line-cap": cap, "line-join": "round" },
    paint: { "line-color": ["get", "color"], "line-width": width, "line-opacity": opacity, ...(dash ? { "line-dasharray": dash } : {}) },
  });
  return [
    { id: "route-casing", type: "line", source: "route", filter: ["==", ["get", "line"], "solid"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": theme.colors.land, "line-width": ["+", width, 3], "line-opacity": opacity } },
    lineLayer("route-solid", null, "round"),
    lineLayer("route-dashed", [2, 1.5], "butt"),
    lineLayer("route-dotted", [0, 2], "round"),
    ...labelLayers(theme),
    { id: "stops", type: "circle", source: "stops", paint: { "circle-radius": 6, "circle-color": "#ffffff", "circle-stroke-color": theme.colors.label, "circle-stroke-width": 2.5 } },
    { id: "stop-names", type: "symbol", source: "stops", filter: ["has", "title"], layout: { "text-field": ["get", "title"], "text-font": BOLD, "text-size": 14, "text-anchor": "left", "text-offset": [0.9, 0], "text-optional": true }, paint: { "text-color": theme.colors.label, "text-halo-color": theme.colors.land, "text-halo-width": 2 } },
    { id: "traveler", type: "symbol", source: "traveler", layout: { "icon-image": ["get", "image"], "icon-size": ["get", "size"], "icon-allow-overlap": true, "icon-ignore-placement": true } },
  ];
}

const emptyCollection = (): GeoJSON.FeatureCollection => ({ type: "FeatureCollection", features: [] });

export type TripData = Partial<Record<"route" | "stops" | "traveler", GeoJSON.FeatureCollection>>;

/**
 * The full map style. The current trip data is part of it, so switching styles
 * (which MapLibre does as a diff) never empties the route.
 */
export function buildStyle(theme: MapTheme, view: "flat" | "globe", data: TripData = {}): StyleSpecification {
  return {
    version: 8,
    projection: { type: view === "globe" ? "globe" : "mercator" },
    sky: { "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 0.8, 5, 0.6, 7, 0] },
    glyphs: GLYPHS,
    sources: {
      omt: { type: "vector", url: TILES, attribution: ATTRIBUTION },
      ...(theme.show.hillshade ? { dem: { type: "raster-dem", tiles: [DEM], tileSize: 256, maxzoom: 14, encoding: "terrarium", attribution: DEM_ATTRIBUTION } } : {}),
      route: { type: "geojson", data: data.route ?? emptyCollection() },
      stops: { type: "geojson", data: data.stops ?? emptyCollection() },
      traveler: { type: "geojson", data: data.traveler ?? emptyCollection() },
    },
    layers: [...baseLayers(theme), ...tripLayers(theme)],
  };
}

// --- Data for the trip layers --------------------------------------------

const line = (coordinates: LatLng[], properties: object): GeoJSON.Feature => ({
  type: "Feature",
  properties,
  geometry: { type: "LineString", coordinates: coordinates.map(([lat, lng]) => [lng, lat]) },
});

/** Route lines; with a progress the part ahead gets the "route ahead" opacity. */
export function routeData(legs: Leg[], route: Route, progress: number | null, ahead: "show" | "faint" | "hide"): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  const aheadOpacity = { show: 1, faint: 0.35, hide: 0 }[ahead];
  legs.forEach((leg, i) => {
    const from = route.legStarts[i];
    const to = route.legStarts[i + 1];
    if (from === undefined || to === undefined) return;
    const style = { color: leg.color, width: leg.width, line: leg.line, leg: i };
    const split = progress === null ? to : Math.max(from, Math.min(to, progress));
    if (split > from) features.push(line(route.between(from, split), { ...style, opacity: 1 }));
    if (to > split && aheadOpacity > 0) features.push(line(route.between(split, to), { ...style, opacity: aheadOpacity }));
  });
  return { type: "FeatureCollection", features };
}

export function stopData(stops: Stop[], withNames: boolean): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: stops.filter((stop) => stop.showMarker).map((stop) => ({
      type: "Feature",
      properties: withNames ? { title: stop.label ? `${stop.name} · ${stop.label}` : stop.name } : {},
      geometry: { type: "Point", coordinates: [stop.lng, stop.lat] },
    })),
  };
}

export function travelerData(point: LatLng | null, leg: Leg | undefined, size: number): GeoJSON.FeatureCollection {
  if (!point || !leg) return emptyCollection();
  return {
    type: "FeatureCollection",
    features: [{ type: "Feature", properties: { image: travelerImageId(leg), size }, geometry: { type: "Point", coordinates: [point[1], point[0]] } }],
  };
}

// --- Traveler icons ------------------------------------------------------
// Emoji can't be drawn by map fonts, so each icon is painted onto a small canvas once.

const travelerImageId = (leg: Leg) => `traveler|${leg.icon}|${leg.color}`;

export function enableTravelerImages(map: maplibregl.Map) {
  map.on("styleimagemissing", ({ id }) => {
    if (!id.startsWith("traveler|") || map.hasImage(id)) return;
    const [, icon, color] = id.split("|");
    const size = 96;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const context = canvas.getContext("2d")!;
    context.beginPath();
    context.arc(size / 2, size / 2, size / 2 - 5, 0, Math.PI * 2);
    context.fillStyle = color;
    context.fill();
    context.lineWidth = 6;
    context.strokeStyle = "#ffffff";
    context.stroke();
    context.font = `${size * 0.48}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`;
    context.fillStyle = "#ffffff";
    fillCentered(context, icon, size / 2, size / 2);
    map.addImage(id, context.getImageData(0, 0, size, size), { pixelRatio: 2 });
  });
}

/**
 * Draws text centered on its visible shape. Emoji fonts differ a lot in where they put the glyph
 * inside the text box, so "middle"/"center" alone leaves icons off center on some devices.
 */
export function fillCentered(context: CanvasRenderingContext2D, text: string, x: number, y: number) {
  context.textAlign = "left";
  context.textBaseline = "alphabetic";
  const box = context.measureText(text);
  const width = box.actualBoundingBoxLeft + box.actualBoundingBoxRight;
  const height = box.actualBoundingBoxAscent + box.actualBoundingBoxDescent;
  if (!width || !height) {
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(text, x, y);
    return;
  }
  context.fillText(text, x - width / 2 + box.actualBoundingBoxLeft, y + height / 2 - box.actualBoundingBoxDescent);
}

/** Text for the attribution line in the video. */
export const attributionFor = (theme: MapTheme) => (theme.show.hillshade ? `${ATTRIBUTION} · ${DEM_ATTRIBUTION}` : ATTRIBUTION);

