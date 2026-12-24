import type * as maplibregl from "maplibre-gl";
import type contour from "maplibre-contour";
import { CONTOUR_SCHEME, contourMetres, type ContourSpacing } from "../model/contours";
import { DEM } from "./elevation";

// Contour lines, worked out in the browser from the height tiles that hill shading uses. The map
// asks for vector tiles under a scheme of its own; the library (and its worker) loads with the
// first of them, so a map without contours costs nothing.

/**
 * Finer height tiles exist (to 15), but hold little more than interpolation in most places, and
 * would only make lines ragged. One tile (13 m a pixel in central Europe) also serves four contour tiles of 14.
 */
const MAX_LEVEL = 13;
/** Kept for both maps (preview and editor), about 0.4 MB each: a steeply tilted frame needs over 100, as each contour tile looks at its neighbours too. */
const KEEP = 150;

type Heights = InstanceType<typeof contour.DemSource>["manager"];
let heights: Promise<Heights> | null = null;

const load = () => (heights ??= import("maplibre-contour").then(({ default: library }) =>
  // sparse: where a tile doesn't exist (404) the next coarser one is used. Any other error fails the tile.
  new library.DemSource({ url: DEM, encoding: "terrarium", maxzoom: MAX_LEVEL, cacheSize: KEEP, sparse: true, worker: true }).manager,
).catch((error) => {
  // Offline, say: the next tile tries again.
  heights = null;
  throw error;
}));

/** Answers the map's requests for contour tiles. A failed one rejects, so the export asks again and reports it. */
export const contourTile: maplibregl.AddProtocolAction = async ({ url }, abort) => {
  const [spacing, z, x, y] = url.slice(CONTOUR_SCHEME.length + 3).split("/");
  const manager = await load();
  abort.signal.throwIfAborted();
  const metres = contourMetres(Number(z), spacing as ContourSpacing);
  const { arrayBuffer } = await manager.fetchContourTile(Number(z), Number(x), Number(y), { levels: [metres] }, abort);
  return { data: arrayBuffer };
};
