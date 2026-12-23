import type { LatLng } from "../model/types";

// Ground heights for the 3D camera, read from the same terrain tiles the map draws (terrarium
// encoding). The map itself only knows the heights of the tiles it has loaded for the current
// view, at whatever detail they arrived in, so the camera's height jumped as tiles came and went.
// These tiles are read at one fixed level, so a height at a place is the same in preview and
// export, and the camera can be smoothed over time with heights from moments that aren't on
// screen yet. Tiles are fetched when a height is first asked for and kept for the session; one that
// failed counts as "no heights" until it is asked for again (`retryHeights`).

export const DEM = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";
/** About 200 m per sample in central Europe: plenty for a camera that is smoothed over seconds. */
const LEVEL = 9;
const SIZE = 256;
/** At most this many tiles are kept (128 kB each). */
const KEEP = 160;

const tiles = new Map<string, Int16Array | null>();
const loading = new Map<string, Promise<void>>();
/** Tiles that exist but didn't arrive (offline, a busy server); in `tiles` they are null meanwhile. */
const failed = new Set<string>();

const tileKey = (x: number, y: number) => `${x}/${y}`;

/** Fractional tile coordinates of a place at `LEVEL`. */
function tileXY([lat, lng]: LatLng): [number, number] {
  const n = 2 ** LEVEL;
  const clamped = Math.max(-85.05, Math.min(85.05, lat));
  const x = ((((lng + 180) / 360) % 1) + 1) % 1 * n;
  const s = Math.sin((clamped * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n;
  return [x, y];
}

async function fetchTile(x: number, y: number): Promise<void> {
  const key = tileKey(x, y);
  try {
    const response = await fetch(DEM.replace("{z}", String(LEVEL)).replace("{x}", String(x)).replace("{y}", String(y)));
    if (response.status === 404) {
      // No such tile: there are no heights here, which is no failure.
      tiles.set(key, null);
      return;
    }
    if (!response.ok) throw new Error(String(response.status));
    const bitmap = await createImageBitmap(await response.blob());
    const canvas = new OffscreenCanvas(SIZE, SIZE);
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    context.drawImage(bitmap, 0, 0, SIZE, SIZE);
    bitmap.close();
    const { data } = context.getImageData(0, 0, SIZE, SIZE);
    const heights = new Int16Array(SIZE * SIZE);
    for (let i = 0; i < heights.length; i++) {
      const height = data[i * 4] * 256 + data[i * 4 + 1] + data[i * 4 + 2] / 256 - 32768;
      heights[i] = Math.max(-11000, Math.min(9000, Math.round(height)));
    }
    tiles.set(key, heights);
  } catch {
    // No heights for now: the camera keeps the map's own rule there.
    tiles.set(key, null);
    failed.add(key);
  } finally {
    loading.delete(key);
    while (tiles.size > KEEP) {
      const oldest = tiles.keys().next().value!;
      tiles.delete(oldest);
      failed.delete(oldest);
    }
  }
}

/** Heights at one tile pixel, or undefined while its tile isn't there (it is asked for then). */
function sample(x: number, y: number): number | null | undefined {
  const n = 2 ** LEVEL;
  const tx = ((Math.floor(x / SIZE) % n) + n) % n;
  const ty = Math.floor(y / SIZE);
  if (ty < 0 || ty >= n) return null;
  const key = tileKey(tx, ty);
  const heights = tiles.get(key);
  if (heights === undefined) {
    if (!loading.has(key)) loading.set(key, fetchTile(tx, ty));
    return undefined;
  }
  if (heights === null) return null;
  const px = Math.min(SIZE - 1, Math.max(0, Math.floor(x) - Math.floor(x / SIZE) * SIZE));
  const py = Math.min(SIZE - 1, Math.max(0, Math.floor(y) - ty * SIZE));
  return heights[py * SIZE + px];
}

/**
 * The ground height at a place in metres (without the map's height factor), smoothly
 * interpolated between samples; null where there is no height data, undefined while it loads.
 */
export function groundAt(point: LatLng): number | null | undefined {
  const [tx, ty] = tileXY(point);
  const x = tx * SIZE - 0.5;
  const y = ty * SIZE - 0.5;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const corners = [sample(x0, y0), sample(x0 + 1, y0), sample(x0, y0 + 1), sample(x0 + 1, y0 + 1)];
  if (corners.some((value) => value === undefined)) return undefined;
  if (corners.some((value) => value === null)) return null;
  const [a, b, c, d] = corners as number[];
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

/** Whether a place has no height only because its tile failed to load. */
export function heightFailed(point: LatLng): boolean {
  if (!failed.size) return false;
  const n = 2 ** LEVEL;
  const [tx, ty] = tileXY(point).map((value) => value * SIZE - 0.5);
  return [[0, 0], [1, 0], [0, 1], [1, 1]].some(([dx, dy]) => {
    const x = Math.floor((Math.floor(tx) + dx) / SIZE);
    return failed.has(tileKey(((x % n) + n) % n, Math.floor((Math.floor(ty) + dy) / SIZE)));
  });
}

/** The height tiles that failed to load. */
export const failedHeights = () => [...failed].map((key) => {
  const [x, y] = key.split("/").map(Number);
  return { z: LEVEL, x, y };
});

/** Forgets that these tiles failed: they are asked for again when a height there is needed. */
export function retryHeights(list = failedHeights()) {
  for (const { x, y } of list) {
    const key = tileKey(x, y);
    if (failed.delete(key)) tiles.delete(key);
  }
}

/** Resolves once every height tile asked for so far has arrived (or failed); null if none is loading. */
export function heightsLoading(): Promise<void> | null {
  return loading.size ? Promise.all(loading.values()).then(() => undefined) : null;
}
