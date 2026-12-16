import * as maplibregl from "maplibre-gl";
import type { MapTheme, VideoSettings } from "../model/types";
import { styleExtras } from "../model/view3d";
import { flagsReady } from "./flags";
import { enableMapImages, iconCanvas, iconSize, imagesReady, preloadImages } from "./images";
import { FADE_LEVELS, buildStyle, groundOnly, levelKey, steadyTilt, videoTheme, type SourceId, type TripData } from "./mapStyle";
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
  private lookKey = "";
  private waiting = false;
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

  setLook(mapTheme: MapTheme, video: VideoSettings) {
    // Route and markers alone ("plain", "key"): no map layers, no terrain.
    const theme = videoTheme(mapTheme, video.layers, video.keyColor);
    const extras = groundOnly(video.layers) ? { ...styleExtras(video), terrain: null, buildings: false } : styleExtras(video);
    this.root.style.background = theme.space;
    // The moving marker is drawn on the overlay, never by the map: passing its data into the
    // style left a frozen copy on the map (most visible with a team's own marker).
    const style = buildStyle(theme, video.view, { ...this.data, traveler: undefined }, extras);
    // Unchanged looks are left alone (opening the preview asks every time); a restyle
    // carries the trip data of its moment, so the latest data is applied again after it.
    const key = JSON.stringify({ ...style, sources: Object.keys(style.sources) });
    if (key !== this.lookKey) {
      this.lookKey = key;
      this.map.setStyle(style, { diff: true });
      this.map.once("styledata", () => this.applyData());
    }
    if (this.last) this.drawOverlay(this.last);
  }

  render(frame: FrameState) {
    this.last = frame;
    preloadImages(frame.images);
    this.data = frame.data;
    this.applyData();
    const { center, zoom, pitch, bearing } = frame.camera;
    this.fadeLevels(frame.levels);
    // The exact zoom, readable for checks (the preview shows it rounded).
    this.root.dataset.zoom = zoom.toFixed(4);
    this.root.dataset.center = `${center[0].toFixed(6)},${center[1].toFixed(6)}`;
    // The leaderboard and banner as text, readable for checks (the video draws them on a canvas).
    this.root.dataset.board = frame.overlay.leaderboard?.map((row) => `${row.name}:${row.value}`).join("|") ?? "";
    this.root.dataset.banner = frame.overlay.event?.text ?? "";
    this.map.jumpTo({ center: [center[1], center[0]], zoom, pitch, bearing });
    this.markers = this.placeMarkers(frame);
    this.drawOverlay(frame);
  }

  /** Fades the features of new tile levels (see `levelFades`); only changed values are set. */
  private fadeLevels(levels: Record<number, number>) {
    // Before the first style has loaded the map refuses; the style starts every level at 1,
    // and the frame's values are set as soon as it is there.
    if (!this.map.style?._loaded) {
      if (!this.fadePending) {
        this.fadePending = true;
        this.map.once("load", () => { this.fadePending = false; if (this.last) this.fadeLevels(this.last.levels); });
      }
      return;
    }
    // Which levels are fading, readable for checks (e.g. "9:0.42").
    this.root.dataset.levelFade = Object.entries(levels).map(([level, share]) => `${level}:${share.toFixed(2)}`).join(" ");
    const state = this.map.getGlobalState();
    for (const level of FADE_LEVELS) {
      const value = Math.round((levels[level] ?? 1) * 1000) / 1000;
      if ((state[levelKey(level)] ?? 1) !== value) this.map.setGlobalStateProperty(levelKey(level), value);
    }
  }
  private fadePending = false;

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
    // Waits only until the trip's sources exist. isStyleLoaded() is also false while a source
    // is still busy with the previous frame's data, and the "styledata" it then waited for
    // may never come: the route stayed as it was (seen after reopening the preview).
    const entries = (Object.entries(this.data) as [SourceId, GeoJSON.FeatureCollection][])
      // The moving marker is drawn on the overlay instead (see placeMarkers).
      .filter(([id]) => id !== "traveler");
    const sources = entries.map(([id]) => this.map.getSource(id) as maplibregl.GeoJSONSource | undefined);
    // A source that isn't there yet (a new style still loading) gets its data once it is.
    if (sources.some((source) => !source) && !this.waiting) {
      this.waiting = true;
      this.map.once("styledata", () => { this.waiting = false; this.applyData(); });
    }
    entries.forEach(([, data], i) => sources[i]?.setData(data));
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
