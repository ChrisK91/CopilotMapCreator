import { crossesSeam, wrappedLongitudeDelta } from "../model/geo";
import { behindGlobe } from "./EditorMap";
import { namesAtEdges } from "./edgeNames";
import { perspectiveScale, projectRaised, sightLine, type Camera, type FrameSize } from "../model/camera";
import { globeView, lineOnGlobe, raisedOnGlobe } from "../model/globe";
import type { LatLng } from "../model/types";
import * as maplibregl from "maplibre-gl";
import { TILE_SOURCES, type FailedTile } from "../model/tileGaps";
import { videoLooks, type LookMix } from "../model/looks";
import type { Project } from "../model/types";
import { styleExtras } from "../model/view3d";
import { flagsReady } from "./flags";
import { enableMapImages, iconCanvas, iconGeometry, iconSize, imagesReady, preloadImages } from "./images";
import { lookKeys } from "./ink";
import { FADE_LEVELS, behindMap, buildStyle, groundOnly, levelKey, namesOverTerrain, steadyTilt, videoTheme, type StopNamePlace, type SourceId, type TripData } from "./mapStyle";
import { drawOverlay, type MarkerLookOnScreen, type ScreenLine, type ScreenMarker } from "./overlay";
import type { FrameState } from "./scene";

/**
 * The video frame: a non-interactive map with the overlay canvas on top.
 * Preview draws into it live; export waits for each frame to finish loading and copies it.
 */

/** How far a marker on terrain may sit above or below the ground under it, in pixels. */
const STRAY_PX = 10;
/** A marker that goes behind the globe fades out over this many pixels. */
const HORIZON_FADE = 6;

export class Stage {
  readonly map: maplibregl.Map;
  private readonly overlay: HTMLCanvasElement;
  private width = 960;
  private height = 540;
  private data: TripData = {};
  private lookKey = "";
  private waiting = false;
  private last: FrameState | null = null;
  /** The video is on the globe (the map itself turns into the flat map close in). */
  private globe = false;
  /** How far up the camera's picture is moved (`Camera.shift`). */
  private shift = 0;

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
    namesOverTerrain(this.map);
    // The map counts a tile that failed as loaded, and one that doesn't exist (404) comes without an
    // error: so failures are noted here, also those from the preview before an export.
    this.map.on("error", (event) => {
      const { error, sourceId, tile } = event as maplibregl.ErrorEvent & { sourceId?: string; tile?: object };
      // As the map does itself while nobody listens for errors.
      console.error(error);
      const failed = tile ?? (sourceId && this.map.getSource(sourceId));
      if (failed) this.failed.add(failed);
    });
    // Where the first marker sits and how high the camera's centre is once the frame is drawn,
    // readable for checks (vertical steadiness on terrain).
    this.map.on("idle", () => {
      if (!this.last) return;
      const placed = this.placeMarkers(this.last);
      const first = placed[0];
      // The ground can arrive after the frame (a jump to a tilted view while paused): the marker goes with it.
      if (placed.length !== this.markers.length || placed.some(({ x, y }, i) => Math.hypot(x - this.markers[i].x, y - this.markers[i].y) > 0.5)) this.showMarkers(this.last, placed);
      this.root.dataset.marker = first ? `${first.x.toFixed(2)},${first.y.toFixed(2)}` : "";
      // Its icon name (shape and style) and a Dot's pulse, readable for checks.
      this.root.dataset.markerIcon = String(this.last.data.traveler.features[0]?.properties?.image ?? "");
      this.root.dataset.markerSize = first ? first.size.toFixed(1) : "";
      this.root.dataset.pulse = first?.pulse ? first.pulse.phase.toFixed(3) : "";
      // How far above its place on the map the first marker is drawn (a plane in its arc).
      const feature = this.last.data.traveler.features[0] as GeoJSON.Feature<GeoJSON.Point> | undefined;
      const place = feature && this.onGround([feature.geometry.coordinates[1], feature.geometry.coordinates[0]]);
      this.root.dataset.markerLift = first && place ? (place.y - first.y).toFixed(1) : "";
      this.root.dataset.elevation = this.map.getCenterElevation().toFixed(1);
      // How far the camera is above the terrain under it, and whether the map had to move it
      // (it raises a camera that would be inside a mountain by zooming out and tilting less).
      const { zoom, pitch } = this.view(this.last.camera);
      const [eye] = sightLine({ ...this.last.camera, center: [this.map.getCenter().lat, this.map.getCenter().lng], zoom: this.map.getZoom(), pitch: this.map.getPitch() }, { width: this.width, height: this.height, insetTop: 0, pitch: 0, bearing: 0 }, [1]);
      const ground = this.map.getTerrain() ? this.map.queryTerrainElevation([eye.point[1], eye.point[0]]) : null;
      this.root.dataset.clearance = ground !== null ? (this.map.getCenterElevation() + eye.above - ground).toFixed(0) : "";
      this.root.dataset.moved = String(Math.abs(this.map.getZoom() - zoom) > 0.01 || Math.abs(this.map.getPitch() - pitch) > 0.1);
      // Which frame all this is about: while the video plays, the map also comes to rest between its frames.
      this.root.dataset.idle = this.root.dataset.frame;
    });
    // Give the frame its default size right away; otherwise a 16:9 preview would stay 0 × 0.
    this.setSize(this.width, this.height);
  }

  /**
   * A second, unseen stage of the same size for "Smoother map detail": it draws a frame's map from
   * the tiles of the level before (`capDetail`), to lie under this one's. `destroy` it after use.
   */
  twin(): Stage {
    const root = document.createElement("div");
    root.className = "stage";
    root.setAttribute("aria-hidden", "true");
    root.style.position = "fixed";
    root.style.left = "-20000px";
    root.style.top = "0";
    document.body.append(root);
    const twin = new Stage(root);
    twin.setSize(this.width, this.height);
    twin.setPixelRatio(this.map.getPixelRatio());
    return twin;
  }

  /** Takes no tiles finer than those before `level` (the vector tiles and contour lines, whose new features fade). */
  capDetail(level: number) {
    for (const id of ["omt", "contours"]) {
      const source = this.map.getSource(id);
      if (source) (source as maplibregl.VectorTileSource).maxzoom = level - 1;
    }
  }

  destroy() {
    this.last = null;
    this.map.remove();
    this.root.remove();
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

  setLook(project: Project) {
    const { video } = project;
    // Route and markers alone ("plain", "key"): no map layers, no terrain.
    const themes = videoLooks(project).map((look) => videoTheme(look.theme, video.layers, video.keyColor));
    const extras = groundOnly(video.layers) ? { ...styleExtras(video), terrain: null, buildings: false } : styleExtras(video);
    this.names = { place: extras.stopNamePlace ?? "right", markerSize: extras.markerSize ?? 0 };
    this.root.style.background = this.last?.look && themes.length > 1 ? this.last.space : behindMap(themes[0], video.view);
    this.globe = video.view === "globe";
    // The moving marker is drawn on the overlay, never by the map: passing its data into the
    // style left a frozen copy on the map (most visible with a team's own marker).
    const style = buildStyle(themes, video.view, { ...this.data, traveler: undefined }, extras);
    // Unchanged looks are left alone (opening the preview asks every time); a restyle
    // carries the trip data of its moment, so the latest data is applied again after it.
    const key = JSON.stringify({ ...style, sources: Object.keys(style.sources) });
    if (key !== this.lookKey) {
      this.lookKey = key;
      this.map.setStyle(style, { diff: true });
      // A style with other state starts at that state's defaults.
      this.map.once("styledata", () => { this.applyData(); if (this.last) this.applyState(this.last); });
    }
    if (this.last) this.drawOverlay(this.last);
  }

  /** The camera as the map needs it: on the globe, a camera that rises with a plane is another view of the ground. */
  private view(camera: Camera): Camera {
    return this.globe ? raisedOnGlobe(camera, this.frameSize(camera), camera.elevation ?? 0) : camera;
  }

  private frameSize({ pitch, bearing }: Pick<Camera, "pitch" | "bearing">): FrameSize {
    return { width: this.width, height: this.height, insetTop: 0, pitch, bearing };
  }

  /** The camera the map has now, and on the globe where it puts things in the air. */
  private seen() {
    const { lat, lng } = this.map.getCenter();
    const camera: Camera = { center: [lat, lng], zoom: this.map.getZoom(), pitch: this.map.getPitch(), bearing: this.map.getBearing() };
    const size = this.frameSize(camera);
    return { camera, size, globe: this.globe ? globeView(camera, size) : null };
  }

  render(frame: FrameState) {
    this.last = frame;
    this.root.dataset.frame = String(Number(this.root.dataset.frame ?? 0) + 1);
    const late = preloadImages(frame.images, frame.photos);
    const camera = this.view(frame.camera);
    const { center, zoom, pitch, bearing } = camera;
    this.applyState(frame);
    if (frame.look) this.root.style.background = frame.space;
    // The exact zoom, readable for checks (the preview shows it rounded).
    this.root.dataset.zoom = zoom.toFixed(4);
    this.root.dataset.center = `${center[0].toFixed(6)},${center[1].toFixed(6)}`;
    this.root.dataset.bearing = bearing.toFixed(2);
    // The leaderboard and banner as text, readable for checks (the video draws them on a canvas).
    this.root.dataset.board = frame.overlay.leaderboard?.map((row) => `${row.name}:${row.value}`).join("|") ?? "";
    this.root.dataset.banner = frame.overlay.event?.text ?? "";
    // On terrain the scene gives a smoothed height for the point the camera looks at; without
    // one, the map puts it on the ground under the frame's middle (which jumps over ridges).
    const terrain = this.map.getTerrain();
    const elevation = camera.elevation !== undefined ? camera.elevation * (terrain ? terrain.exaggeration ?? 1 : 1) : undefined;
    if (this.map.getCenterClampedToGround() !== (elevation === undefined)) this.map.setCenterClampedToGround(elevation === undefined);
    // Room below or above moves the whole picture up or down. The map keeps its middle in the frame: so does the overlay.
    this.shift = Math.max(-this.height / 2, Math.min(this.height / 2, camera.shift ?? 0));
    const padding = { top: Math.max(0, -2 * this.shift), bottom: Math.max(0, 2 * this.shift), left: 0, right: 0 };
    this.map.jumpTo({ center: [center[1], center[0]], zoom, pitch, bearing, padding, ...(elevation !== undefined ? { elevation } : {}) });
    this.root.dataset.pitch = pitch.toFixed(2);
    // The trip's data last: where a stop's name hangs depends on the camera.
    this.data = this.withEdgeNames(frame.data);
    this.applyData();
    this.showMarkers(frame, this.placeMarkers(frame));
    // Paused on this frame (or after a jump) nothing else draws it again: a picture that comes late shows then.
    void late?.then(() => { if (this.last === frame) this.showMarkers(frame, this.placeMarkers(frame)); });
  }

  private names: { place: StopNamePlace; markerSize: number } = { place: "right", markerSize: 0 };

  /** Stops just outside the frame keep their names in view (`view/edgeNames.ts`). */
  private withEdgeNames(data: TripData): TripData {
    if (!data.stops) return data;
    const hidden = this.globe ? behindGlobe(this.map) : () => false;
    // The map draws text smaller further away: by how much, at a height on screen.
    const centre = this.map.project(this.map.getCenter()).y;
    const tilt = Math.tan((this.map.getPitch() * Math.PI) / 180) / (1.5 * this.height);
    const stops = namesAtEdges(data.stops, {
      width: this.width,
      height: this.height,
      project: ([lng, lat]) => (hidden([lat, lng]) ? null : this.onGround([lat, lng])),
      unproject: (x, y) => this.map.unproject([x, y]).toArray(),
      scale: (y) => 1 - (tilt * (centre - y)) / 2,
    }, this.names.place, this.names.markerSize);
    return { ...data, stops };
  }

  private showMarkers(frame: FrameState, markers: ScreenMarker[]) {
    this.markers = markers;
    // Where the first marker is drawn for this frame, readable for checks (scrubbing frame by frame).
    this.root.dataset.markerAt = markers[0] ? `${markers[0].x.toFixed(2)},${markers[0].y.toFixed(2)}` : "";
    this.drawOverlay(frame);
  }

  /** What changes in the style with the frame: only changed values are set. */
  private applyState({ levels, look }: Pick<FrameState, "levels" | "look">) {
    // Before the first style has loaded the map refuses; the style starts every level at 1,
    // and the frame's values are set as soon as it is there.
    if (!this.map.style?._loaded) {
      if (!this.fadePending) {
        this.fadePending = true;
        this.map.once("load", () => { this.fadePending = false; if (this.last) this.applyState(this.last); });
      }
      return;
    }
    // Which levels are fading, readable for checks (e.g. "9:0.42").
    this.root.dataset.levelFade = Object.entries(levels).map(([level, share]) => `${level}:${share.toFixed(2)}`).join(" ");
    // The share of each look, readable for checks.
    this.root.dataset.look = look?.shares.map((share) => share.toFixed(2)).join(" ") ?? "";
    const state = this.map.getGlobalState();
    if (look) this.mixLooks(look, state);
    // Features of new tile levels fade in (see `levelFades`).
    for (const level of FADE_LEVELS) {
      const value = Math.round((levels[level] ?? 1) * 1000) / 1000;
      if ((state[levelKey(level)] ?? 1) !== value) this.map.setGlobalStateProperty(levelKey(level), value);
    }
  }
  private fadePending = false;

  /** The looks' shares (`view/ink.ts`). A look the style doesn't have (yet) is left out: its restyle comes right after. */
  private mixLooks({ shares, names, soon }: LookMix, state: Record<string, unknown>) {
    shares.forEach((share, i) => {
      const keys = lookKeys(i);
      const values = { [keys.share]: share, [keys.names]: names[i], [keys.shown]: share > 0, [keys.soon]: soon[i] };
      for (const [key, value] of Object.entries(values)) if (key in state && state[key] !== value) this.map.setGlobalStateProperty(key, value);
    });
  }

  /** Moving markers for the overlay, placed by the map's own projection for this camera. */
  private markers: ScreenMarker[] = [];
  /**
   * Where a point `height` metres (as drawn, from sea level) up appears, in CSS pixels, for the
   * camera the map has now (it looks at a point at the map's center elevation).
   */
  private raised() {
    const { camera, size, globe } = this.seen();
    const base = this.map.getCenterElevation();
    return (point: LatLng, height: number): [number, number] | null => {
      if (globe) {
        const place = globe(point, height);
        return place && this.fromMiddle([place.x, place.y]);
      }
      const at = projectRaised(camera, point, size, height - base);
      return at && this.fromMiddle(at);
    };
  }

  /** Pixels from where the camera looks → CSS pixels. */
  private fromMiddle([x, y]: [number, number]): [number, number] {
    return [x + this.width / 2, y + this.height / 2 - this.shift];
  }

  /** Flights' arcs through the air, on the overlay. */
  private lines(frame: FrameState): ScreenLine[] {
    if (!frame.arcs.length) return [];
    const toScreen = this.raised();
    const { camera, globe } = this.seen();
    return frame.arcs.map((arc) => {
      const style = { color: arc.color, width: arc.width, line: arc.line, ahead: arc.ahead };
      const split = arc.travelled * (arc.points.length - 1);
      if (globe) {
        const line = lineOnGlobe(globe, arc.points, arc.heights, split);
        return { ...style, split: line.split, points: line.points.map((at) => at && this.fromMiddle(at)) };
      }
      // A gap where the arc leaves one side of the world and comes back in on the other, not a line across the frame.
      return { ...style, split, points: arc.points.map((point, i) => (i && crossesSeam(camera.center[1], arc.points[i - 1][1], point[1]) ? null : toScreen(point, arc.heights[i]))) };
    });
  }

  private placeMarkers(frame: FrameState): ScreenMarker[] {
    // On terrain, markers float a little above the ground, like the map's own symbols.
    const lift = this.map.getTerrain() ? 14 : 0;
    const toScreen = this.raised();
    const { camera, size, globe } = this.seen();
    const features = frame.data.traveler.features
      .map((feature) => feature as GeoJSON.Feature<GeoJSON.Point>)
      .sort((a, b) => (a.properties?.order ?? 0) - (b.properties?.order ?? 0));
    return features.flatMap((feature) => {
      const props = feature.properties ?? {};
      const [lng, lat] = feature.geometry.coordinates;
      const at = this.markerAt([lat, lng], props, toScreen);
      // Following perspective: smaller far away, larger close up (never extreme near the horizon).
      const there = globe?.([lat, lng], typeof props.altitude === "number" ? props.altitude : 0);
      const near = props.perspective ? Math.min(2.2, Math.max(0.4, globe ? there?.scale ?? 1 : perspectiveScale(camera, [lat, lng], size))) : 1;
      // Nothing shows through the planet.
      const shown = globe ? (there ? Math.max(0, 1 + there.clear / HORIZON_FADE) : 0) : 1;
      // Each look at its own size: shapes have canvases of their own (an arrow's is twice a round one's).
      const lookOf = (name: unknown): MarkerLookOnScreen | undefined => {
        const icon = name ? iconCanvas(String(name)) : null;
        return icon ? { icon, size: iconSize(String(name)) * (Number(props.size) || 1) * near, ...iconGeometry(String(name)) } : undefined;
      };
      const look = lookOf(props.image);
      if (!look) return [];
      const from = lookOf(props.imageFrom);
      return [{
        ...look, x: at.x, y: at.y - lift, ...(from ? { from, fade: Number(props.fade) } : {}),
        opacity: Number(props.opacity ?? 1) * shown, badge: String(props.badge ?? ""),
        ...(props.shadow ? { shadow: { tilt: frame.camera.pitch, opacity: Number(props.shadow) } } : {}),
        // The dot is this look or, while it fades, the one before.
        ...(typeof props.pulse === "number" ? { pulse: { phase: props.pulse, color: String(props.pulseColor), strength: Number(props.pulseStrength), size: Math.min(look.size, from?.size ?? Infinity) } } : {}),
      }];
    });
  }

  /**
   * A marker's place on screen: on the map, or in the air for a plane (`altitude`). On terrain
   * its height is the average ground height along its way (`trail`), so it doesn't bob with
   * every bump of the road; it never strays more than a few pixels from the ground.
   */
  private markerAt(point: LatLng, props: GeoJSON.GeoJsonProperties, toScreen: ReturnType<Stage["raised"]>): { x: number; y: number } {
    const ground = this.onGround(point, toScreen);
    if (typeof props?.altitude === "number") {
      const air = toScreen(point, props.altitude);
      return air ? { x: air[0], y: air[1] } : ground;
    }
    const trail = props?.trail as LatLng[] | undefined;
    if (!trail || !this.map.getTerrain()) return ground;
    const heights = trail.map(([la, ln]) => this.map.queryTerrainElevation([ln, la]));
    const here = this.map.queryTerrainElevation([point[1], point[0]]);
    const origin = props?.origin as LatLng;
    const atOrigin = origin ? this.map.queryTerrainElevation([origin[1], origin[0]]) : here;
    if (here === null || atOrigin === null || heights.some((height) => height === null)) return ground;
    const middle = (heights.length - 1) / 2;
    let sum = 0;
    let weights = 0;
    heights.forEach((height, i) => {
      const weight = 0.5 + 0.5 * Math.cos((Math.PI * (i - middle)) / (middle + 1));
      sum += height! * weight;
      weights += weight;
    });
    const shift = sum / weights - atOrigin;
    const a = toScreen(point, here);
    const b = toScreen(point, here + shift);
    if (!a || !b) return ground;
    // At most a few pixels off the ground, so it stays on its line.
    const dy = Math.max(-STRAY_PX, Math.min(STRAY_PX, b[1] - a[1]));
    const dx = Math.abs(b[1] - a[1]) > 0 ? (b[0] - a[0]) * (dy / (b[1] - a[1])) : 0;
    return { x: ground.x + dx, y: ground.y + dy };
  }

  /**
   * A place on the map, on screen. Without terrain the map projects every place at the height the
   * camera looks at, which is only the ground while it is 0 (a camera rising with a plane isn't).
   */
  private onGround(point: LatLng, toScreen = this.raised()): { x: number; y: number } {
    // The copy of the world the camera is over: the flat map puts a marker on the other side of the
    // date line a whole world away.
    const middle = this.map.getCenter().lng;
    const onMap = () => this.map.project([middle + wrappedLongitudeDelta(middle, point[1]), point[0]]);
    if (this.map.getTerrain() || !this.map.getCenterElevation()) return onMap();
    const at = toScreen(point, 0);
    return at ? { x: at[0], y: at[1] } : onMap();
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

  /** Tiles (and sources, whose list of tiles didn't come) that reported an error since they were last asked for. */
  private failed = new WeakSet<object>();

  /** The tiles of this frame that failed to load (once it has settled). */
  failedTiles(): FailedTile[] {
    return Object.keys(TILE_SOURCES).flatMap((source): FailedTile[] => {
      const manager = this.map.style?.tileManagers[source];
      if (!manager || (!manager.used && !manager.usedForTerrain)) return [];
      if (this.failed.has(manager.getSource())) return [{ source }];
      return manager._inViewTiles.getAllTiles()
        .filter((tile) => tile.state === "errored" && this.failed.has(tile))
        .map((tile) => ({ source, tile: { z: tile.tileID.canonical.z, x: tile.tileID.canonical.x, y: tile.tileID.canonical.y } }));
    });
  }

  /** Asks for these tiles again. */
  retryTiles(list: FailedTile[]) {
    for (const source of new Set(list.map((entry) => entry.source))) {
      const manager = this.map.style?.tileManagers[source];
      if (!manager) continue;
      const own = manager.getSource();
      if (this.failed.delete(own)) {
        (own as maplibregl.VectorTileSource).load(true);
        continue;
      }
      const tiles = list.flatMap((entry) => (entry.source === source && entry.tile ? [entry.tile] : []));
      for (const tile of manager._inViewTiles.getAllTiles()) {
        const { z, x, y } = tile.tileID.canonical;
        if (!tiles.some((one) => one.z === z && one.x === x && one.y === y)) continue;
        this.failed.delete(tile);
        // `refreshTiles` would mark a picture that never came as an old one, and drawing it without a texture
        // throws. Other kinds of tiles must not go this way: they would wait for a load that has ended.
        if (own.type === "raster" && tile.state === "errored") void manager._reloadTile(tile.tileID.key, "loading");
      }
      if (own.type !== "raster") this.map.refreshTiles(source, tiles);
    }
  }

  /** Copies the finished frame (background, map, overlay) onto a canvas of the export size. */
  composite(context: CanvasRenderingContext2D, scale: number, under?: { stage: Stage; share: number }) {
    const { canvas } = context;
    context.fillStyle = this.last?.space ?? "#000000";
    context.fillRect(0, 0, canvas.width, canvas.height);
    if (under) {
      // This map over the older one, as much as its new detail shows.
      context.drawImage(under.stage.map.getCanvas(), 0, 0, canvas.width, canvas.height);
      context.globalAlpha = under.share;
    }
    context.drawImage(this.map.getCanvas(), 0, 0, canvas.width, canvas.height);
    context.globalAlpha = 1;
    if (this.last) drawOverlay(context, canvas.width, canvas.height, scale, this.last.overlay, this.placeMarkers(this.last), this.lines(this.last));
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
    // Only changed data is handed over: each update makes the map process the source again and
    // draw once more, which made an exported frame draw about four times (slow on terrain).
    entries.forEach(([id, data], i) => {
      const source = sources[i];
      if (!source) return;
      const text = JSON.stringify(data);
      if (this.sent.get(source) === text) return;
      this.sent.set(source, text);
      source.setData(data);
    });
  }
  /** The data each source was last given (a new style makes new sources, so it starts empty). */
  private sent = new WeakMap<object, string>();

  private resizeOverlay() {
    const ratio = this.map.getPixelRatio();
    this.overlay.width = Math.round(this.width * ratio);
    this.overlay.height = Math.round(this.height * ratio);
    if (this.last) this.drawOverlay(this.last);
  }

  private drawOverlay(frame: FrameState) {
    const context = this.overlay.getContext("2d")!;
    context.clearRect(0, 0, this.overlay.width, this.overlay.height);
    drawOverlay(context, this.overlay.width, this.overlay.height, this.overlay.width / this.width, frame.overlay, this.markers, this.lines(frame));
  }
}
