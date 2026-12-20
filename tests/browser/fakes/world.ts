import geojsonvt from "geojson-vt";
import vtpbf from "vt-pbf";

const TileIndex = geojsonvt as unknown as new (data: FeatureCollection, options: object) => { getTile(z: number, x: number, y: number): object | null };
import type { Feature, FeatureCollection, Geometry } from "geojson";

// A small made-up world as vector tiles (OpenMapTiles layer names), cut and encoded here from plain GeoJSON.
const box = (w: number, s: number, e: number, n: number): Geometry => ({ type: "Polygon", coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] });
const line = (...points: number[][]): Geometry => ({ type: "LineString", coordinates: points });

const WORLD: Record<string, [Geometry, Record<string, string | number>][]> = {
  water: [box(-30, 35, -6, 62), box(-5, 53, 8.5, 61), box(3, 30, 20, 42.5), box(10.5, 54.3, 24, 61), box(12.5, 41, 19, 45.5)].map((g) => [g, {}]),
  landcover: [[box(11, 47, 14, 48.6), { class: "wood" }], [box(14.5, 49.5, 16.5, 50.5), { class: "grass" }]],
  boundary: [
    [line([6.5, 44], [6.5, 54]), { admin_level: 2, maritime: 0 }],
    [line([6.5, 50.5], [12.5, 50.5], [15, 51], [19, 50]), { admin_level: 2, maritime: 0 }],
    [line([13, 50.4], [13.5, 48.6], [17, 48.7]), { admin_level: 2, maritime: 0 }],
    [line([9, 47.5], [13, 47.6], [16, 47]), { admin_level: 2, maritime: 0 }],
  ],
  transportation: [
    [line([13.4, 52.5], [13.7, 51.0], [14.4, 50.1], [16.4, 48.2]), { class: "motorway" }],
    [line([2.35, 48.85], [8.7, 50.1], [13.4, 52.5]), { class: "motorway" }],
    [line([13.4, 52.5], [12.4, 51.3], [14.4, 50.1]), { class: "rail" }],
    [line([14.4, 50.1], [15.5, 49.2], [16.4, 48.2]), { class: "rail" }],
  ],
};

const indexes = Object.entries(WORLD).map(([name, items]) => {
  const collection: FeatureCollection = { type: "FeatureCollection", features: items.map(([geometry, properties]): Feature => ({ type: "Feature", geometry, properties })) };
  return [name, new TileIndex(collection, { maxZoom: 14, buffer: 64, tolerance: 0 })] as const;
});

const cache = new Map<string, Buffer>();
/** The protobuf tile at z/x/y: empty (zero bytes) where the world has nothing. */
export function tile(z: number, x: number, y: number): Buffer {
  const key = `${z}/${x}/${y}`;
  let body = cache.get(key);
  if (!body) {
    const layers: Record<string, object> = {};
    for (const [name, index] of indexes) {
      const t = index.getTile(z, x, y);
      if (t) layers[name] = t;
    }
    body = Object.keys(layers).length ? Buffer.from(vtpbf.fromGeojsonVt(layers, { version: 2 })) : Buffer.alloc(0);
    cache.set(key, body);
  }
  return body;
}
