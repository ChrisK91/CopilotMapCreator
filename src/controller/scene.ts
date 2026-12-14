/** Videobild zusammenstellen und zeichnen (Vorschau und Export). */
import { stops, cameraPlan, cameraKey, currentRoute, stopRouteFractions, type Camera } from "../model/state";
import { requestExportTile, visibleMapTiles, waitForTiles } from "../services/tiles";
import { elements } from "../view/dom";
import { drawFrame } from "../view/frame";
import { type GlobeTexture } from "../view/globe";
import { stopMarkerPositions, followerStyle } from "./context";

const globeTextureCache = new Map<string, Promise<GlobeTexture | null>>();

const loadedGlobeTextures = new Map<string, GlobeTexture>();

export async function prepareGlobeTexture(terrain: boolean) {
  const key = terrain ? "terrain" : "street";
  if (globeTextureCache.has(key)) {
    const texture = await globeTextureCache.get(key);
    if (texture) loadedGlobeTextures.set(key, texture);
    return texture;
  }

  const zoom = 2;
  const entries = [];
  for (let x = 0; x < 2 ** zoom; x += 1) {
    for (let y = 0; y < 2 ** zoom; y += 1) {
      const entry = requestExportTile(zoom, x, y, terrain);
      if (entry) entries.push({ entry, x, y });
    }
  }
  const texturePromise = (async () => {
    await waitForTiles(entries.map(({ entry }) => entry));
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 256 * 2 ** zoom;
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    context.fillStyle = "#17343a";
    context.fillRect(0, 0, canvas.width, canvas.height);
    let loaded = 0;
    entries.forEach(({ entry, x, y }) => {
      if (!entry.image) return;
      context.drawImage(entry.image, x * 256, y * 256);
      loaded += 1;
    });
    return loaded ? { canvas, pixels: context.getImageData(0, 0, canvas.width, canvas.height) } : null;
  })();
  globeTextureCache.set(key, texturePromise);
  const texture = await texturePromise;
  if (texture) loadedGlobeTextures.set(key, texture);
  return texture;
}

export async function prepareVisibleMapTiles(camera: Camera, width: number, height: number, terrain: boolean, fullScreen = elements.fullScreenExport.checked) {
  const left = fullScreen ? 0 : width * 0.075;
  const hasHeader = (elements.showExportHeadline.checked && elements.exportHeadline.value.trim()) ||
    (elements.showExportSubtitle.checked && elements.exportSubtitle.value.trim());
  const top = fullScreen ? 0 : height * (hasHeader ? 0.21 : 0.06);
  const mapWidth = fullScreen ? width : width - left * 2;
  const mapHeight = (fullScreen ? height : height * 0.85) - top;
  const tiles = visibleMapTiles(camera, left, top, mapWidth, mapHeight, terrain);
  await waitForTiles(tiles.map(({ entry }) => entry));
  return tiles.some(({ entry }) => Boolean(entry.image));
}

export function drawCanvasFrame(context: CanvasRenderingContext2D, width: number, height: number, progress: number, view: string, camera: Camera,
  terrain = elements.terrainToggle.checked, fullScreen = elements.fullScreenExport.checked) {
  drawFrame(context, width, height, progress, view, camera, {
    stops,
    sections: stops.slice(1).map((to, i) => cameraPlan.get(cameraKey(stops[i], to))),
    route: currentRoute(),
    fractions: stopRouteFractions(),
    markerPositions: stopMarkerPositions(progress),
    headline: elements.showExportHeadline.checked ? elements.exportHeadline.value : "",
    subtitle: elements.showExportSubtitle.checked ? elements.exportSubtitle.value : "",
    stopLabels: elements.showExportStopLabels.checked,
    follower: elements.showFollowMarker.checked ? followerStyle() : null,
    globeTexture: loadedGlobeTextures.get(terrain ? "terrain" : "street")
  }, terrain, fullScreen);
}
