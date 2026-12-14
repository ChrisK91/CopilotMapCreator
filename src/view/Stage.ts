import * as maplibregl from "maplibre-gl";
import type { MapTheme } from "../model/types";
import { enableMapImages, imagesReady, preloadImages } from "./images";
import { buildStyle, type SourceId, type TripData } from "./mapStyle";
import { drawOverlay } from "./overlay";
import type { FrameState } from "./scene";

/**
 * The video frame: a non-interactive map with the overlay canvas on top.
 * Preview draws into it live; export waits for each frame to finish loading and copies it.
 */
export class Stage {
  readonly map: maplibregl.Map;
  private readonly overlay: HTMLCanvasElement;
  private width = 960;
  private height = 540;
  private data: TripData = {};
  private last: FrameState | null = null;

  constructor(readonly root: HTMLElement) {
    const mapElement = document.createElement("div");
    mapElement.className = "stage-map";
    this.overlay = document.createElement("canvas");
    this.overlay.className = "stage-overlay";
    root.append(mapElement, this.overlay);
    this.map = new maplibregl.Map({
      container: mapElement,
      interactive: false,
      attributionControl: false,
      // Labels appear at once instead of fading in, so every exported frame is complete.
      fadeDuration: 0,
      // Lets export copy the map image after it has been drawn.
      canvasContextAttributes: { preserveDrawingBuffer: true },
      style: { version: 8, sources: {}, layers: [] },
    });
    enableMapImages(this.map);
    // Give the frame its default size right away; otherwise a 16:9 preview would stay 0 × 0.
    this.setSize(this.width, this.height);
  }

  get frameWidth() { return this.width; }
  get frameHeight() { return this.height; }

  setSize(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.root.style.width = `${width}px`;
    this.root.style.height = `${height}px`;
    this.map.resize();
    this.resizeOverlay();
  }

  setPixelRatio(ratio: number) {
    this.map.setPixelRatio(ratio);
    this.resizeOverlay();
  }

  setLook(theme: MapTheme, view: "flat" | "globe") {
    this.root.style.background = theme.colors.space;
    this.map.setStyle(buildStyle(theme, view, this.data), { diff: true });
    if (this.last) this.drawOverlay(this.last);
  }

  render(frame: FrameState) {
    this.last = frame;
    preloadImages(frame.images);
    this.data = frame.data;
    this.applyData();
    this.map.jumpTo({ center: [frame.camera.center[1], frame.camera.center[0]], zoom: frame.camera.zoom });
    this.drawOverlay(frame);
  }

  /** Resolves once the map has drawn everything for the current frame (false after a timeout). */
  async settle(timeoutMs = 8000): Promise<boolean> {
    await imagesReady();
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), timeoutMs);
      this.map.once("idle", () => {
        clearTimeout(timer);
        resolve(true);
      });
      this.map.triggerRepaint();
    });
  }

  /** Copies the finished frame (background, map, overlay) onto a canvas of the export size. */
  composite(context: CanvasRenderingContext2D, scale: number) {
    const { canvas } = context;
    context.fillStyle = this.last?.space ?? "#000000";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(this.map.getCanvas(), 0, 0, canvas.width, canvas.height);
    if (this.last) drawOverlay(context, canvas.width, canvas.height, scale, this.last.overlay);
  }

  private applyData() {
    if (!this.map.isStyleLoaded()) {
      this.map.once("styledata", () => this.applyData());
      return;
    }
    for (const [id, data] of Object.entries(this.data) as [SourceId, GeoJSON.FeatureCollection][]) {
      (this.map.getSource(id) as maplibregl.GeoJSONSource | undefined)?.setData(data);
    }
  }

  private resizeOverlay() {
    const ratio = this.map.getPixelRatio();
    this.overlay.width = Math.round(this.width * ratio);
    this.overlay.height = Math.round(this.height * ratio);
    if (this.last) this.drawOverlay(this.last);
  }

  private drawOverlay(frame: FrameState) {
    const context = this.overlay.getContext("2d")!;
    context.clearRect(0, 0, this.overlay.width, this.overlay.height);
    drawOverlay(context, this.overlay.width, this.overlay.height, this.overlay.width / this.width, frame.overlay);
  }
}
