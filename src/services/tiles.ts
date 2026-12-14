import type { LatLng } from "../model/types";

export interface TileEntry {
  image: HTMLImageElement | null;
  promise: Promise<HTMLImageElement | null>;
  settled: boolean;
}

const exportTileCache = new Map<string, TileEntry>();

export function tileWorldPosition(lat: number, lng: number, zoom: number): [number, number] {
  const worldSize = 256 * 2 ** zoom;
  const latitude = Math.max(-85.05112878, Math.min(85.05112878, lat)) * Math.PI / 180;
  return [
    (lng + 180) / 360 * worldSize,
    (1 - Math.asinh(Math.tan(latitude)) / Math.PI) / 2 * worldSize
  ];
}

export function exportTileUrl(zoom: number, x: number, y: number, terrain: boolean) {
  const tileCount = 2 ** zoom;
  const wrappedX = ((x % tileCount) + tileCount) % tileCount;
  const host = terrain ? "a.tile.opentopomap.org" : "tile.openstreetmap.org";
  return `https://${host}/${zoom}/${wrappedX}/${y}.png`;
}

export function requestExportTile(zoom: number, x: number, y: number, terrain: boolean): TileEntry | null {
  const tileCount = 2 ** zoom;
  if (y < 0 || y >= tileCount) return null;
  const url = exportTileUrl(zoom, x, y, terrain);
  if (exportTileCache.has(url)) {
    const cached = exportTileCache.get(url)!;
    exportTileCache.delete(url);
    exportTileCache.set(url, cached);
    return cached;
  }
  if (exportTileCache.size >= 1200) {
    const oldestSettled = Array.from(exportTileCache.entries()).find(([, entry]) => entry.settled);
    if (oldestSettled) exportTileCache.delete(oldestSettled[0]);
    else return null;
  }

  const image = new Image();
  image.crossOrigin = "anonymous";
  const entry = { image: null, settled: false } as unknown as TileEntry;
  entry.promise = new Promise<HTMLImageElement | null>((resolve) => {
    image.onload = () => {
      entry.image = image;
      entry.settled = true;
      resolve(image);
    };
    image.onerror = () => {
      entry.settled = true;
      resolve(null);
    };
  });
  exportTileCache.set(url, entry);
  image.src = url;
  return entry;
}

export function visibleMapTiles(camera: { center: LatLng; zoom: number }, left: number, top: number, width: number, height: number, terrain: boolean) {
  const zoom = Math.max(0, Math.min(16, Math.floor(camera.zoom)));
  const center = tileWorldPosition(camera.center[0], camera.center[1], zoom);
  const scale = 2 ** (camera.zoom - zoom);
  const halfWidth = width / (2 * scale);
  const halfHeight = height / (2 * scale);
  const firstX = Math.floor((center[0] - halfWidth) / 256);
  const lastX = Math.floor((center[0] + halfWidth) / 256);
  const firstY = Math.max(0, Math.floor((center[1] - halfHeight) / 256));
  const lastY = Math.min(2 ** zoom - 1, Math.floor((center[1] + halfHeight) / 256));
  const tiles: { entry: TileEntry; x: number; y: number; size: number }[] = [];

  for (let x = firstX; x <= lastX; x += 1) {
    for (let y = firstY; y <= lastY; y += 1) {
      const entry = requestExportTile(zoom, x, y, terrain);
      if (!entry) continue;
      tiles.push({
        entry,
        x: left + (x * 256 - center[0]) * scale + width / 2,
        y: top + (y * 256 - center[1]) * scale + height / 2,
        size: 256 * scale
      });
    }
  }

  return tiles;
}

export function waitForTiles(entries: TileEntry[], timeout = 6000) {
  return new Promise<(HTMLImageElement | null)[]>((resolve) => {
    const timer = setTimeout(() => resolve([]), timeout);
    Promise.all(entries.map((entry) => entry.promise)).then((images) => {
      clearTimeout(timer);
      resolve(images);
    });
  });
}

