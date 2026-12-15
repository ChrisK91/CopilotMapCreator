import * as maplibregl from "maplibre-gl";
import type { MapTheme, VideoSettings } from "../model/types";
import { styleExtras } from "../model/view3d";
import { flagsReady } from "./flags";
import { enableMapImages, iconCanvas, iconSize, imagesReady, preloadImages } from "./images";
import { buildStyle, steadyTilt, type SourceId, type TripData } from "./mapStyle";
import { drawOverlay, type ScreenMarker } from "./overlay";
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
      maxPitch: 75,
    });
    enableMapImages(this.map);
    steadyTilt(this.map);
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

  setLook(theme: MapTheme, video: VideoSettings) {
    this.root.style.background = theme.space;
    this.map.setStyle(buildStyle(theme, video.view, this.data, styleExtras(video)), { diff: true });
    if (this.last) this.drawOverlay(this.last);
  }

  render(frame: FrameState) {
    this.last = frame;
    preloadImages(frame.images);
    this.data = frame.data;
    this.applyData();
    const { center, zoom, pitch, bearing } = frame.camera;
    this.map.jumpTo({ center: [center[1], center[0]], zoom, pitch, bearing });
    this.markers = this.placeMarkers(frame);
    this.drawOverlay(frame);
  }

  /** Moving markers for the overlay, placed by the map's own projection for this camera. */
  private markers: ScreenMarker[] = [];
  private placeMarkers(frame: FrameState): ScreenMarker[] {
    // On terrain, markers float a little above the ground, like the map's own symbols.
    const lift = this.map.getTerrain() ? 14 : 0;
    const features = frame.data.traveler.features
      .map((feature) => feature as GeoJSON.Feature<GeoJSON.Point>)
      .sort((a, b) => (a.properties?.order ?? 0) - (b.properties?.order ?? 0));
    return features.flatMap((feature) => {
      const props = feature.properties ?? {};
      const icon = iconCanvas(String(props.image));
      if (!icon) return [];
      const [lng, lat] = feature.geometry.coordinates;
      const at = this.map.project([lng, lat]);
      const from = props.imageFrom ? iconCanvas(String(props.imageFrom)) ?? undefined : undefined;
      return [{
        x: at.x, y: at.y - lift, icon, from, fade: from ? Number(props.fade) : undefined,
        size: iconSize(String(props.image)) * (Number(props.size) || 1), opacity: Number(props.opacity ?? 1), badge: String(props.badge ?? ""),
      }];
    });
  }

  /** Resolves once the map has drawn everything for the current frame (false after a timeout). */
  async settle(timeoutMs = 8000): Promise<boolean> {
    await flagsReady();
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
    if (this.last) drawOverlay(context, canvas.width, canvas.height, scale, this.last.overlay, this.placeMarkers(this.last));
  }

  private applyData() {
    if (!this.map.isStyleLoaded()) {
      this.map.once("styledata", () => this.applyData());
      return;
    }
    for (const [id, data] of Object.entries(this.data) as [SourceId, GeoJSON.FeatureCollection][]) {
      // The moving marker is drawn on the overlay instead (see placeMarkers).
      if (id === "traveler") continue;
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
    drawOverlay(context, this.overlay.width, this.overlay.height, this.overlay.width / this.width, frame.overlay, this.markers);
  }
}
