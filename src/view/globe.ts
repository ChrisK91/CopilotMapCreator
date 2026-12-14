import { tileWorldPosition } from "../services/tiles";
import type { LatLng } from "../model/types";

export interface GlobeTexture {
  canvas: HTMLCanvasElement;
  pixels: ImageData;
}

let globeRenderCanvas: HTMLCanvasElement | null = null;

export function drawGlobeTexture(context: CanvasRenderingContext2D, cx: number, cy: number, radius: number, camera: { center: LatLng }, texture: GlobeTexture | undefined) {
  if (!texture) return false;
  const size = Math.max(256, Math.min(texture.canvas.width, Math.ceil(radius * 2)));
  if (!globeRenderCanvas) globeRenderCanvas = document.createElement("canvas");
  if (globeRenderCanvas.width !== size || globeRenderCanvas.height !== size) {
    globeRenderCanvas.width = globeRenderCanvas.height = size;
  }
  const globeContext = globeRenderCanvas.getContext("2d", { willReadFrequently: true })!;
  const image = globeContext.createImageData(size, size);
  const pixels = texture.pixels.data;
  const sourceSize = texture.canvas.width;
  const lat0 = camera.center[0] * Math.PI / 180;
  const lon0 = camera.center[1] * Math.PI / 180;
  const half = size / 2;

  for (let y = 0; y < size; y += 1) {
    const ny = 1 - (y + 0.5) / half;
    for (let x = 0; x < size; x += 1) {
      const nx = (x + 0.5) / half - 1;
      const radiusSquared = nx * nx + ny * ny;
      if (radiusSquared > 1) continue;

      const depth = Math.sqrt(1 - radiusSquared);
      const latitude = Math.asin(ny * Math.cos(lat0) + depth * Math.sin(lat0));
      const longitude = lon0 + Math.atan2(nx, depth * Math.cos(lat0) - ny * Math.sin(lat0));
      const [worldX, worldY] = tileWorldPosition(latitude * 180 / Math.PI, longitude * 180 / Math.PI, 2);
      const sourceX = ((Math.floor(worldX) % sourceSize) + sourceSize) % sourceSize;
      const sourceY = Math.max(0, Math.min(sourceSize - 1, Math.floor(worldY)));
      const sourceIndex = (sourceY * sourceSize + sourceX) * 4;
      const targetIndex = (y * size + x) * 4;
      const light = 0.62 + 0.38 * Math.max(0, (nx * -0.35) + (ny * 0.45) + (depth * 0.75));
      image.data[targetIndex] = pixels[sourceIndex] * light;
      image.data[targetIndex + 1] = pixels[sourceIndex + 1] * light;
      image.data[targetIndex + 2] = pixels[sourceIndex + 2] * light;
      image.data[targetIndex + 3] = 255;
    }
  }

  globeContext.putImageData(image, 0, 0);
  context.save();
  context.beginPath();
  context.arc(cx, cy, radius, 0, Math.PI * 2);
  context.clip();
  context.drawImage(globeRenderCanvas, cx - radius, cy - radius, radius * 2, radius * 2);
  context.restore();
  return true;
}

