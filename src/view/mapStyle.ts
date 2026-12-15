import type { ExpressionSpecification, FilterSpecification, LayerSpecification, StyleSpecification } from "maplibre-gl";
import type { Camera } from "../model/camera";
import { legKey, stopById } from "../model/project";
import type { Route } from "../model/Route";
import type { LatLng, MapPicture, MapTheme, Overlap, Project } from "../model/types";
import { combinedIcon, pictureIcon, stopIcon, travelerIcon } from "./images";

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
const LOCAL_NAME: ExpressionSpecification = ["coalesce", ["get", "name"], ["get", "name:latin"]];

const byZoom = (...stops: number[]): ExpressionSpecification =>
  ["interpolate", ["exponential", 1.5], ["zoom"], ...stops] as ExpressionSpecification;
const classIn = (...classes: string[]): FilterSpecification => ["in", ["get", "class"], ["literal", classes]];

/**
 * Opacity that fades in over one zoom level from `from` (and out again above `until`),
 * so layers blend in while zooming instead of popping up.
 */
const fadeIn = (from: number, to = 1, until?: number): ExpressionSpecification =>
  (until === undefined
    ? ["interpolate", ["linear"], ["zoom"], from, 0, from + 1, to]
    : ["interpolate", ["linear"], ["zoom"], from, 0, from + 1, to, until, to, until + 1, 0]) as ExpressionSpecification;

/** The base map: land, water, parks, borders, roads and rail. */
function baseLayers(theme: MapTheme): LayerSpecification[] {
  const { colors: c, show } = theme;
  const layers: LayerSpecification[] = [
    { id: "land", type: "background", paint: { "background-color": c.land } },
  ];
  if (show.parks) {
    layers.push(
      { id: "landcover", type: "fill", source: "omt", "source-layer": "landcover", filter: classIn("wood", "grass", "farmland"), paint: { "fill-color": c.park, "fill-opacity": ["interpolate", ["linear"], ["zoom"], 3, 0, 5, 0.6] } },
      { id: "park", type: "fill", source: "omt", "source-layer": "park", paint: { "fill-color": c.park, "fill-opacity": ["interpolate", ["linear"], ["zoom"], 5, 0, 7, 0.8] } },
    );
  }
  if (show.hillshade) {
    layers.push({
      id: "hillshade", type: "hillshade", source: "dem",
      paint: {
        // Shading grows in gently; at continent scale it would only look like noise.
        "hillshade-exaggeration": ["interpolate", ["linear"], ["zoom"], 2, 0.05, 6, 0.35],
        "hillshade-shadow-color": "rgba(0,0,0,0.3)",
        "hillshade-highlight-color": "rgba(255,255,255,0.2)",
      },
    });
  }
  layers.push(
    { id: "water", type: "fill", source: "omt", "source-layer": "water", paint: { "fill-color": c.water } },
    { id: "river", type: "line", source: "omt", "source-layer": "waterway", minzoom: 7, filter: classIn("river", "canal"), paint: { "line-color": c.water, "line-width": byZoom(7, 0.6, 14, 3), "line-opacity": fadeIn(7) } },
  );
  if (show.borders) {
    layers.push(
      { id: "border-state", type: "line", source: "omt", "source-layer": "boundary", minzoom: 4, filter: ["all", ["==", ["get", "admin_level"], 4], ["!", ["to-boolean", ["get", "maritime"]]]], paint: { "line-color": c.border, "line-width": 0.7, "line-dasharray": [3, 2], "line-opacity": fadeIn(4, 0.6) } },
      { id: "border-country", type: "line", source: "omt", "source-layer": "boundary", filter: ["all", ["==", ["get", "admin_level"], 2], ["!", ["to-boolean", ["get", "maritime"]]]], paint: { "line-color": c.border, "line-width": byZoom(2, 0.8, 8, 1.6) } },
    );
  }
  if (show.roads) {
    layers.push(
      { id: "road-minor", type: "line", source: "omt", "source-layer": "transportation", minzoom: 11, filter: classIn("tertiary", "minor", "service"), layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": c.road, "line-width": byZoom(11, 0.5, 16, 5), "line-opacity": fadeIn(11) } },
      { id: "road-major", type: "line", source: "omt", "source-layer": "transportation", minzoom: 5, filter: classIn("motorway", "trunk", "primary", "secondary"), layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": c.road, "line-width": byZoom(5, 0.4, 10, 1.6, 16, 8), "line-opacity": fadeIn(5) } },
    );
  }
  if (show.rail) {
    layers.push({ id: "rail", type: "line", source: "omt", "source-layer": "transportation", minzoom: 6, filter: classIn("rail", "transit"), paint: { "line-color": c.rail, "line-width": byZoom(6, 0.6, 14, 2), "line-opacity": fadeIn(6) } });
  }
  return layers;
}

function labelLayers(theme: MapTheme): LayerSpecification[] {
  const { colors: c, show, labelZoom } = theme;
  const halo = { "text-color": c.label, "text-halo-color": c.land, "text-halo-width": 1.4 };
  const layers: LayerSpecification[] = [];
  if (show.streetNames) {
    const from = labelZoom.streets;
    layers.push({
      id: "label-street", type: "symbol", source: "omt", "source-layer": "transportation_name", minzoom: from,
      filter: ["!", ["in", ["get", "class"], ["literal", ["rail", "transit", "ferry"]]]],
      layout: { "symbol-placement": "line", "text-field": LOCAL_NAME, "text-font": REGULAR, "text-size": byZoom(from, 10, 18, 14), "text-max-angle": 30 },
      paint: { ...halo, "text-opacity": fadeIn(from) },
    });
  }
  if (show.districtNames) {
    const from = labelZoom.districts;
    layers.push({
      id: "label-district", type: "symbol", source: "omt", "source-layer": "place", minzoom: from,
      filter: classIn("suburb", "quarter", "neighbourhood"),
      layout: { "text-field": LOCAL_NAME, "text-font": BOLD, "text-size": byZoom(from, 10, 16, 13), "text-transform": "uppercase", "text-letter-spacing": 0.1, "text-max-width": 7 },
      paint: { ...halo, "text-color": c.border, "text-opacity": fadeIn(from, 0.9) },
    });
  }
  if (show.labels) {
    layers.push(
      { id: "label-water", type: "symbol", source: "omt", "source-layer": "water_name", layout: { "text-field": NAME, "text-font": ITALIC, "text-size": 12, "text-letter-spacing": 0.15 }, paint: { "text-color": c.label, "text-opacity": 0.6, "text-halo-color": c.water, "text-halo-width": 1 } },
      { id: "label-country", type: "symbol", source: "omt", "source-layer": "place", maxzoom: 8, filter: ["==", ["get", "class"], "country"], layout: { "text-field": NAME, "text-font": BOLD, "text-size": byZoom(2, 10, 6, 15), "text-transform": "uppercase", "text-letter-spacing": 0.12, "text-max-width": 8 }, paint: { ...halo, "text-opacity": ["interpolate", ["linear"], ["zoom"], 6.5, 1, 7.5, 0] } },
      { id: "label-city", type: "symbol", source: "omt", "source-layer": "place", minzoom: 4, filter: classIn("city", "town"), layout: { "text-field": NAME, "text-font": REGULAR, "text-size": byZoom(4, 10, 12, 16) }, paint: { ...halo, "text-opacity": fadeIn(4) } },
    );
  }
  return layers;
}

/** Layers for the trip itself. Their data comes from the functions below. */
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
  const always = { "icon-allow-overlap": true, "icon-ignore-placement": true };
  return [
    { id: "route-casing", type: "line", source: "route", filter: ["==", ["get", "line"], "solid"], layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": theme.colors.land, "line-width": ["+", width, 3], "line-opacity": opacity } },
    lineLayer("route-solid", null, "round"),
    lineLayer("route-dashed", [2, 1.5], "butt"),
    lineLayer("route-dotted", [0, 2], "round"),
    ...labelLayers(theme),
    { id: "stops", type: "circle", source: "stops", filter: ["!", ["has", "icon"]], paint: { "circle-radius": 6, "circle-color": "#ffffff", "circle-stroke-color": theme.colors.label, "circle-stroke-width": 2.5 } },
    { id: "stop-images", type: "symbol", source: "stops", filter: ["has", "icon"], layout: { "icon-image": ["get", "icon"], ...always } },
    { id: "stop-names", type: "symbol", source: "stops", filter: ["has", "title"], layout: { "text-field": ["get", "title"], "text-font": BOLD, "text-size": 14, "text-anchor": "left", "text-offset": ["case", ["has", "icon"], ["literal", [1.6, 0]], ["literal", [0.9, 0]]], "text-optional": true }, paint: { "text-color": theme.colors.label, "text-halo-color": theme.colors.land, "text-halo-width": 2 } },
    {
      id: "pictures", type: "symbol", source: "pictures",
      layout: {
        "icon-image": ["get", "icon"], "icon-size": ["get", "size"], "icon-anchor": "bottom", ...always,
        "text-field": ["get", "label"], "text-font": BOLD, "text-size": 13, "text-anchor": "top", "text-offset": [0, 0.3], "text-optional": true,
      },
      paint: { "icon-opacity": ["get", "opacity"], "text-opacity": ["get", "opacity"], "text-color": theme.colors.label, "text-halo-color": theme.colors.land, "text-halo-width": 2 },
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
      pictures: { type: "geojson", data: data.pictures ?? emptyCollection() },
      traveler: { type: "geojson", data: data.traveler ?? emptyCollection() },
      pulses: { type: "geojson", data: data.pulses ?? emptyCollection() },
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

const point = ([lat, lng]: LatLng, properties: object): GeoJSON.Feature => ({
  type: "Feature",
  properties,
  geometry: { type: "Point", coordinates: [lng, lat] },
});

/**
 * Route lines of all teams. A stretch that several teams share is drawn once, so the
 * line visibly splits where they go separate ways.
 * `travelled` gives, per leg key, the share already covered (for the video); null draws
 * everything as travelled (editor). `highlight` dims the other teams in the editor.
 */
export function routeData(
  project: Project, routes: Route[], travelled: Map<string, number> | null,
  ahead: "show" | "faint" | "hide", highlight: number | null = null,
): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  const aheadOpacity = { show: 1, faint: 0.35, hide: 0 }[ahead];
  const drawn = new Set<string>();
  project.teams.forEach((team, t) => {
    const route = routes[t];
    if (!route) return;
    const dim = highlight !== null && highlight !== t ? 0.45 : 1;
    team.legs.forEach((leg, i) => {
      const key = legKey(team, i);
      if (drawn.has(key)) return;
      drawn.add(key);
      const from = route.legStarts[i];
      const to = route.legStarts[i + 1];
      if (from === undefined || to === undefined) return;
      const style = { color: leg.color, width: leg.width, line: leg.line, leg: i, team: t };
      const share = travelled ? travelled.get(key) ?? 0 : 1;
      const split = from + (to - from) * share;
      if (split > from) features.push(line(route.between(from, split), { ...style, opacity: dim }));
      if (to > split && aheadOpacity > 0) features.push(line(route.between(split, to), { ...style, opacity: aheadOpacity * dim }));
    });
  });
  return { type: "FeatureCollection", features };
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
  const toPixel = ([lat, lng]: LatLng): [number, number] => {
    const sin = Math.sin((lat * Math.PI) / 180);
    return [((lng + 180) / 360) * scale, (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale];
  };
  const toLatLng = ([x, y]: [number, number]): LatLng => {
    const n = Math.PI - (2 * Math.PI * y) / scale;
    return [(180 / Math.PI) * Math.atan(Math.sinh(n)), (x / scale) * 360 - 180];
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
    image: travelerIcon(mark.icon, mark.color, mark.image),
    size,
    opacity: opacity[i],
    badge: [mark.badge, grouped[i] ? `+${grouped[i]}` : ""].filter(Boolean).join("  "),
    // Fading markers sink below the ones they join.
    order: opacity[i],
  }));
  return { type: "FeatureCollection", features: [...features, ...combined] };
}

/** The stop at the start and end of a team's leg, for captions. */
export const legEnds = (project: Project, teamIndex: number, legIndex: number) => {
  const team = project.teams[teamIndex];
  return [stopById(project, team.stopIds[legIndex]), stopById(project, team.stopIds[legIndex + 1])] as const;
};

/** Text for the attribution line in the video. */
export const attributionFor = (theme: MapTheme) => (theme.show.hillshade ? `${ATTRIBUTION} · ${DEM_ATTRIBUTION}` : ATTRIBUTION);
