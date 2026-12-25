import * as maplibregl from "maplibre-gl";
import { zoomName } from "../model/cameraPresets";
import { fitPoints, type Camera } from "../model/camera";
import { acrossDateLine, boxAround, boxToReveal } from "../model/geo";
import { globeView } from "../model/globe";
import type { LatLng, MapPicture, MapTheme, Project, VideoSettings } from "../model/types";
import { MAX_PITCH, styleExtras, type View3DMode } from "../model/view3d";
import { icon, type IconName } from "./icons";
import { enableMapImages } from "./images";
import { ATTRIBUTION, buildStyle, namesOverTerrain, steadyTilt, type TripData } from "./mapStyle";

export interface EditorMapHandlers {
  /** Click on empty map while editing. */
  addStop(lat: number, lng: number): void;
  /** Click on another team's stop while editing: the active team goes there too. */
  joinStop(stopId: string): void;
  /** Click on a team's route line while editing. */
  insertStop(teamIndex: number, legIndex: number, lat: number, lng: number): void;
  moveStop(stopId: string, lat: number, lng: number): void;
  movePicture(pictureId: string, lat: number, lng: number): void;
  /** Click on a stop of the active team, on a route line, or on empty map (null). */
  select(target: MapTarget | null): void;
  /** Right-click or long-press: what to add at this point (`near` = route line or stop under it). */
  menu(lat: number, lng: number, screen: { x: number; y: number }, near: MapTarget | null): void;
  /** Free 3D: the person tilted or turned the map; the video takes the same angle. */
  angleChanged(pitch: number, bearing: number): void;
}

/** Something on the map: a stop (by id) or a team's leg. */
export type MapTarget = { kind: "stop"; stopId: string; teamIndex?: number } | { kind: "leg"; teamIndex: number; legIndex: number; /** All the lines there, this one first. */ lines?: { teamIndex: number; legIndex: number }[] };

/** How long a finger has to rest on the map for the "add here" menu. */
const LONG_PRESS_MS = 550;

const ROUTE_LAYERS = ["route-solid", "route-dashed", "route-dotted"];

/** The stretch of the way the picked camera move takes, dotted over the route: only this map draws it, never the video's style. */
const STRETCH = "item-stretch";
const STRETCH_LAYERS = [
  { id: `${STRETCH}-line`, type: "line", source: STRETCH, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#161512", "line-width": 9 } },
  { id: `${STRETCH}-dots`, type: "line", source: STRETCH, layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#ffffff", "line-width": 4, "line-dasharray": [0, 2.2] } },
] satisfies maplibregl.LayerSpecification[];

/** Whether the planet hides a place on the editor map as it is now (never on a flat map, nor where the globe has become one). */
export function behindGlobe(map: maplibregl.Map): (at: LatLng) => boolean {
  if (map.getProjection()?.type !== "globe") return () => false;
  const { lat, lng } = map.getCenter();
  const { clientWidth: width, clientHeight: height } = map.getContainer();
  const [pitch, bearing] = [map.getPitch(), map.getBearing()];
  const view = globeView({ center: [lat, lng], zoom: map.getZoom(), pitch, bearing }, { width, height, insetTop: 0, pitch, bearing });
  return (at) => (view(at)?.clear ?? -1) < 0;
}

/** The interactive map in the editor: shows all routes and lets you place and drag stops and pictures. */
export class EditorMap {
  readonly map: maplibregl.Map;
  private markers: maplibregl.Marker[] = [];
  private editing = false;
  private data: TripData = {};

  constructor(container: HTMLElement, private readonly handlers: EditorMapHandlers, zoomLabel: HTMLElement) {
    this.map = new maplibregl.Map({
      container,
      style: { version: 8, sources: {}, layers: [] },
      center: [10, 45],
      zoom: 2.5,
      attributionControl: { compact: true, customAttribution: ATTRIBUTION },
      maxPitch: 75,
    });
    // Right mouse button is the "add here" menu, so MapLibre's right-drag (and Ctrl-drag) turning
    // is off. Turning and tilting go through two fingers, the control bar, Shift + arrows and the
    // sliders; each of them switches the video to Free 3D, so the map and the video never disagree.
    this.map.dragRotate.disable();
    this.map.touchPitch.enable();
    this.map.touchZoomRotate.enableRotation();
    this.map.keyboard.enableRotation();
    this.applyMode("2d");
    // A tilt or turn made by hand (not by the app) becomes the video's angle.
    this.map.on("moveend", (event) => {
      const byHand = (event as { originalEvent?: Event; byHand?: boolean }).originalEvent || (event as { byHand?: boolean }).byHand;
      if (!byHand) return;
      const pitch = Math.round(this.map.getPitch());
      const bearing = Math.round(this.map.getBearing());
      // Flat and north up in 2D or Tilted: a pan or zoom is no reason to leave that mode.
      if (this.mode !== "free" && pitch === 0 && bearing === 0) return;
      this.handlers.angleChanged(pitch, bearing);
    });
    enableMapImages(this.map);
    steadyTilt(this.map);
    namesOverTerrain(this.map);
    // Start with the attribution folded into its (i) button so it doesn't cover small maps.
    this.map.once("load", () => container.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show"));
    const showZoom = () => { zoomLabel.textContent = cameraLabel(this.map.getZoom(), this.map.getPitch(), this.map.getBearing()); };
    this.map.on("zoom", showZoom);
    this.map.on("pitch", showZoom);
    this.map.on("rotate", showZoom);
    // On phones the control bar is hidden, but a turned or tilted map still needs a way back: the compass shows then.
    const level = () => container.classList.toggle("map-level", this.map.getPitch() < 0.5 && Math.abs(this.map.getBearing()) < 0.5);
    this.map.on("move", level);
    level();
    showZoom();
    this.map.on("click", (event) => {
      const { lat, lng } = event.lngLat.wrap();
      const hit = this.legAt(event.point);
      if (!this.editing) {
        this.handlers.select(hit);
        return;
      }
      if (hit) this.handlers.insertStop(hit.teamIndex, hit.legIndex, lat, lng);
      else this.handlers.addStop(lat, lng);
    });

    // Right-click, or a long press on touch screens, opens "add a stop here".
    this.map.on("contextmenu", (event) => {
      event.preventDefault();
      this.openMenu(event.lngLat, event.point);
    });
    let pressTimer = 0;
    const cancelPress = () => clearTimeout(pressTimer);
    this.map.on("touchstart", (event) => {
      cancelPress();
      if (event.originalEvent.touches.length !== 1) return;
      const { lngLat, point } = event;
      pressTimer = window.setTimeout(() => this.openMenu(lngLat, point), LONG_PRESS_MS);
    });
    // While adding stops MapLibre's double-tap handler is off (a double tap adds stops), and it also
    // carried the two-finger tap that zooms out; this puts that tap back.
    let twoTap: { at: number; zoom: number; center: LatLng } | null = null;
    this.map.on("touchstart", (event) => {
      const fingers = event.originalEvent.touches.length;
      if (fingers === 2) twoTap = { at: performance.now(), zoom: this.map.getZoom(), center: [this.map.getCenter().lat, this.map.getCenter().lng] };
      else if (fingers > 2) twoTap = null;
    });
    this.map.on("touchend", (event) => {
      if (!twoTap || event.originalEvent.touches.length > 0) return;
      const tap = twoTap;
      twoTap = null;
      const center = this.map.getCenter();
      const still = Math.abs(this.map.getZoom() - tap.zoom) < 0.02 && Math.abs(center.lat - tap.center[0]) < 1e-6 && Math.abs(center.lng - tap.center[1]) < 1e-6;
      if (this.editing && still && performance.now() - tap.at < 300) this.map.zoomOut({ duration: 250 });
    });
    this.map.on("touchend", cancelPress);
    this.map.on("touchcancel", cancelPress);
    this.map.on("movestart", cancelPress);
    this.map.on("touchmove", (event) => {
      // Small finger wobble is fine; a real move is a pan.
      if (event.points.length !== 1) cancelPress();
    });

    // The map follows its box every frame while the phone sheet moves. MapLibre's own check
    // runs only every 50 ms; resizing clears the canvas, so it is redrawn right away, before
    // the browser paints. (Resizing a frame later and drawing after that showed empty frames.)
    new ResizeObserver(() => {
      this.map.resize();
      this.map.redraw();
    }).observe(container);
  }

  /** The route line under a point, with a few pixels of slack for fingers. */
  private legAt(point: maplibregl.PointLike): Extract<MapTarget, { kind: "leg" }> | null {
    const { x, y } = maplibregl.Point.convert(point);
    const layers = ROUTE_LAYERS.filter((id) => this.map.getLayer(id));
    if (!layers.length) return null;
    const lines = this.map.queryRenderedFeatures([[x - 8, y - 8], [x + 8, y + 8]], { layers })
      .filter(({ properties }) => typeof properties.leg === "number").map(({ properties }) => ({ teamIndex: properties.team as number, legIndex: properties.leg as number }));
    return lines.length ? { kind: "leg", ...lines[0], lines } : null;
  }

  private openMenu(lngLat: maplibregl.LngLat, point: maplibregl.Point) {
    const { lat, lng } = lngLat.wrap();
    const box = this.map.getContainer().getBoundingClientRect();
    this.handlers.menu(lat, lng, { x: box.left + point.x, y: box.top + point.y }, this.legAt(point));
  }

  /** Current zoom, rounded to half steps (the steps used in leg settings). */
  get zoom() {
    return Math.round(this.map.getZoom() * 2) / 2;
  }

  private pendingLook = 0;

  /**
   * Restyles the map; several changes within one frame (dragging a slider) are drawn once. `words`: the video's look,
   * which sets how names are written in every look.
   */
  setLook(theme: MapTheme, video: VideoSettings, words = theme) {
    cancelAnimationFrame(this.pendingLook);
    this.pendingLook = requestAnimationFrame(() => {
      const style = buildStyle(theme, video.view, this.data, styleExtras(video), words);
      this.map.getContainer().classList.toggle("is-globe", video.view === "globe");
      style.sources[STRETCH] = { type: "geojson", data: this.stretch };
      style.layers.push(...STRETCH_LAYERS);
      // Many video settings (follow, captions, pace) don't change the map: skip the restyle.
      const key = JSON.stringify({ ...style, sources: Object.keys(style.sources) });
      if (key === this.lookKey) return;
      this.lookKey = key;
      this.map.setStyle(style, { diff: true });
    });
  }

  private lookKey = "";
  private stretch: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

  /** The stretch of the way the picked camera move takes (empty: none). */
  showStretch(points: LatLng[]) {
    const coordinates = acrossDateLine(points).map(([lat, lng]) => [lng, lat]);
    const next: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: points.length > 1 ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates } }] : [] };
    if (JSON.stringify(next) === JSON.stringify(this.stretch)) return;
    this.stretch = next;
    // Each step of a drag comes by here: the route's own sources are left alone.
    const source = this.map.getSource(STRETCH) as maplibregl.GeoJSONSource | undefined;
    if (source) source.setData(next);
    else this.applyData();
  }

  private mode: View3DMode = "2d";
  private navigation: maplibregl.NavigationControl | null = null;
  private tiltBar: TiltControl | null = null;

  /** The map's tilt and turn right now (for "use the map's angle"). */
  get angle() {
    return { pitch: Math.round(this.map.getPitch()), bearing: Math.round(this.map.getBearing()) };
  }

  /**
   * Shows an angle: the video's, or the open leg's own one. 2D: flat and north up, no tilting
   * or turning. Tilted: the fixed tilt, no turning. Free: tilt and turn by hand (reported back).
   */
  showAngle(mode: View3DMode, pitch: number, bearing: number) {
    const modeChanged = mode !== this.mode;
    if (modeChanged) this.applyMode(mode);
    const close = Math.abs(this.map.getPitch() - pitch) < 0.5 && Math.abs(((this.map.getBearing() - bearing + 540) % 360) - 180) < 0.5;
    if (close) return;
    this.map.easeTo({ pitch, bearing, duration: modeChanged ? 700 : 250 });
  }

  /** The control bar: zoom, turn, tilt and the compass (click it to face north and level). */
  private applyMode(mode: View3DMode) {
    this.mode = mode;
    this.map.setMaxPitch(MAX_PITCH);
    if (this.navigation) this.map.removeControl(this.navigation);
    this.navigation = new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true });
    this.map.addControl(this.navigation, "bottom-right");
    if (!this.tiltBar) {
      this.tiltBar = new TiltControl(this.map);
      this.map.addControl(this.tiltBar, "bottom-right");
    }
  }

  /** The camera that shows these points at the map's current angle (the same framing as the video). */
  private cameraFor(points: LatLng[], maxZoom: number): Camera {
    const box = this.map.getContainer();
    return fitPoints(points, { width: box.clientWidth, height: box.clientHeight, insetTop: 0, pitch: this.map.getPitch(), bearing: this.map.getBearing() }, maxZoom);
  }

  setData(data: TripData) {
    Object.assign(this.data, data);
    this.applyData();
  }

  setEditing(editing: boolean) {
    this.editing = editing;
    // While placing stops a double tap (or double click) adds stops; it must not zoom as well.
    if (editing) this.map.doubleClickZoom.disable();
    else this.map.doubleClickZoom.enable();
    this.map.getCanvasContainer().classList.toggle("is-editing", editing);
    this.markers.forEach((marker) => marker.setDraggable(editing));
  }

  /**
   * Recreates the pins: the active team's stops are numbered (hidden ones are small hollow dots),
   * other teams' stops are small dots in their color, and pictures show as thumbnails.
   */
  setMarkers(project: Project, activeTeam: number) {
    this.markers.forEach((marker) => marker.remove());
    this.markers = [];
    this.pins.clear();
    const team = project.teams[activeTeam];
    const add = (element: HTMLElement, at: LatLng, onDrop: (lat: number, lng: number) => void) => {
      const marker = new maplibregl.Marker({ element, draggable: this.editing }).setLngLat([at[1], at[0]]).addTo(this.map);
      marker.on("dragend", () => {
        const { lat, lng } = marker.getLngLat().wrap();
        onDrop(lat, lng);
      });
      this.markers.push(marker);
    };

    for (const picture of project.pictures) add(pictureElement(picture), [picture.lat, picture.lng], (lat, lng) => this.handlers.movePicture(picture.id, lat, lng));

    project.teams.forEach((other) => {
      if (other === team) return;
      for (const id of other.stopIds) {
        if (team.stopIds.includes(id)) continue;
        const stop = project.stops.find((candidate) => candidate.id === id);
        if (!stop || !stop.showMarker) continue;
        const element = document.createElement("div");
        element.className = "pin pin-other";
        element.style.setProperty("--pin-color", other.color);
        element.title = `${stop.name} (${other.name}). Right-click or long-press to send ${team.name} there too.`;
        element.addEventListener("click", (event) => {
          event.stopPropagation();
          if (this.editing) this.handlers.joinStop(stop.id);
          else this.handlers.select({ kind: "stop", stopId: stop.id, teamIndex: project.teams.indexOf(other) });
        });
        this.pinMenu(element, { kind: "stop", stopId: stop.id, teamIndex: project.teams.indexOf(other) }, stop.lat, stop.lng);
        add(element, [stop.lat, stop.lng], (lat, lng) => this.handlers.moveStop(stop.id, lat, lng));
      }
    });

    let number = 0;
    for (const id of team.stopIds) {
      const stop = project.stops.find((candidate) => candidate.id === id);
      if (!stop) continue;
      const element = document.createElement("div");
      element.className = stop.showMarker ? "pin" : "pin pin-hidden";
      element.style.setProperty("--pin-color", team.color);
      if (stop.showMarker) {
        number += 1;
        if (stop.image) {
          element.classList.add("pin-image");
          element.style.backgroundImage = `url("${stop.image}")`;
        } else {
          element.textContent = String(number);
        }
      }
      element.title = stop.name;
      element.classList.toggle("is-selected", stop.id === this.selectedStop);
      element.addEventListener("click", (event) => {
        event.stopPropagation();
        this.handlers.select({ kind: "stop", stopId: stop.id });
      });
      this.pinMenu(element, { kind: "stop", stopId: stop.id, teamIndex: activeTeam }, stop.lat, stop.lng);
      this.pins.set(stop.id, element);
      add(element, [stop.lat, stop.lng], (lat, lng) => this.handlers.moveStop(stop.id, lat, lng));
    }
  }

  /** Right-click or long-press on a pin opens the map menu for that stop. */
  private pinMenu(element: HTMLElement, target: MapTarget, lat: number, lng: number) {
    element.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      event.stopPropagation();
      this.handlers.menu(lat, lng, { x: event.clientX, y: event.clientY }, target);
    });
  }

  private pins = new Map<string, HTMLElement>();
  private selectedStop: string | null = null;

  /** Rings the selected stop's pin and, if it is out of view, moves the map to it. */
  selectStop(stopId: string | null, reveal = false) {
    this.selectedStop = stopId;
    this.pins.forEach((element, id) => element.classList.toggle("is-selected", id === stopId));
    if (!reveal || !stopId) return;
    const pin = this.pins.get(stopId);
    const marker = this.markers.find((candidate) => candidate.getElement() === pin);
    if (!marker) return;
    const { lat, lng } = marker.getLngLat();
    if (!this.map.getBounds().contains([lng, lat]) || behindGlobe(this.map)([lat, lng])) this.map.easeTo({ center: marker.getLngLat(), duration: 500 });
  }

  /** Moves the map so these points are in view, if they aren't already. */
  reveal(points: LatLng[]) {
    if (!points.length) return;
    const bounds = this.map.getBounds();
    const box = boxToReveal(points, { west: bounds.getWest(), south: bounds.getSouth(), east: bounds.getEast(), north: bounds.getNorth() })
      ?? (points.some(behindGlobe(this.map)) ? boxAround(points) : null);
    if (!box) return;
    this.map.fitBounds([box.west, box.south, box.east, box.north], { padding: 60, maxZoom: Math.max(this.map.getZoom(), 6), duration: 500 });
  }

  private ring: maplibregl.Marker | null = null;

  /** The ring at the play head: where the marker is in the video at that moment (null: none). */
  showPlayhead(at: LatLng | null) {
    if (!at) {
      this.ring?.remove();
      this.ring = null;
      return;
    }
    if (!this.ring) {
      const element = document.createElement("div");
      element.className = "playhead-ring";
      element.setAttribute("aria-hidden", "true");
      this.ring = new maplibregl.Marker({ element }).setLngLat([at[1], at[0]]).addTo(this.map);
    } else this.ring.setLngLat([at[1], at[0]]);
  }

  private previewMarkers: maplibregl.Marker[] = [];

  /**
   * Shows search results on the map before they are added: a pulsing pin, and the map moves
   * so it's in view (not closer than city level, so the surroundings help recognise it).
   */
  preview(points: LatLng[] | null) {
    this.previewMarkers.forEach((marker) => marker.remove());
    this.previewMarkers = [];
    if (!points?.length) return;
    for (const [lat, lng] of points) {
      const element = document.createElement("div");
      element.className = "pin pin-preview";
      this.previewMarkers.push(new maplibregl.Marker({ element }).setLngLat([lng, lat]).addTo(this.map));
    }
    if (points.length === 1) {
      const [lat, lng] = points[0];
      this.map.easeTo({ center: [lng, lat], zoom: Math.max(this.map.getZoom(), 12), duration: 500 });
    } else {
      const { center, zoom } = this.cameraFor(points, 10);
      this.map.easeTo({ center: [center[1], center[0]], zoom, duration: 500 });
    }
  }

  fit(points: LatLng[], animate = true) {
    if (!points.length) return;
    const { center, zoom } = this.cameraFor(points, 12);
    this.map.easeTo({ center: [center[1], center[0]], zoom, duration: animate ? 600 : 0 });
  }

  /** Where new pictures go: the middle of the visible map. */
  center(): LatLng {
    const { lat, lng } = this.map.getCenter().wrap();
    return [lat, lng];
  }

  private waiting = false;

  private applyData() {
    // Waits only until the sources exist: isStyleLoaded() is also false while a source is busy
    // with earlier data, and the "styledata" it then waited for may never come.
    const entries = Object.entries({ ...this.data, [STRETCH]: this.stretch });
    const sources = entries.map(([id]) => this.map.getSource(id) as maplibregl.GeoJSONSource | undefined);
    // A source that isn't there yet (a new style still loading) gets its data once it is.
    if (sources.some((source) => !source) && !this.waiting) {
      this.waiting = true;
      this.map.once("styledata", () => { this.waiting = false; this.applyData(); });
    }
    entries.forEach(([, data], i) => sources[i]?.setData(data as GeoJSON.FeatureCollection));
  }
}

/** "Zoom 9.0 (Region)", and in 3D "Zoom 9.0 (Region) · tilt 45° · turn 30°". */
export function cameraLabel(zoom: number, pitch: number, bearing: number) {
  const parts = [`Zoom ${zoom.toFixed(1)} (${zoomName(zoom)})`];
  if (Math.round(pitch)) parts.push(`tilt ${Math.round(pitch)}°`);
  if (Math.round(bearing)) parts.push(`turn ${Math.round(bearing)}°`);
  return parts.join(" · ");
}

function pictureElement(picture: MapPicture) {
  const element = document.createElement("div");
  element.className = "map-picture";
  element.style.backgroundImage = `url("${picture.image}")`;
  element.style.setProperty("--size", String(picture.size));
  element.title = picture.label || "Picture";
  return element;
}


/** Control-bar buttons for tilt and turn (desktop; phones use two fingers). Their moves count as made by hand. */
class TiltControl implements maplibregl.IControl {
  private box = document.createElement("div");
  constructor(private readonly map: maplibregl.Map) {
    this.box.className = "maplibregl-ctrl maplibregl-ctrl-group map-angle-bar";
    const button = (label: string, name: IconName, move: () => maplibregl.EaseToOptions) => {
      const element = document.createElement("button");
      element.type = "button";
      element.title = element.ariaLabel = label;
      element.append(icon(name, 20));
      element.addEventListener("click", () => this.map.easeTo({ ...move(), duration: 250 }, { byHand: true }));
      this.box.append(element);
    };
    const tilt = (delta: number) => () => ({ pitch: Math.max(0, Math.min(MAX_PITCH, this.map.getPitch() + delta)) });
    const turn = (delta: number) => () => ({ bearing: this.map.getBearing() + delta });
    button("Tilt up", "expand_less", tilt(10));
    button("Tilt down", "expand_more", tilt(-10));
    button("Turn left", "rotate_left", turn(-15));
    button("Turn right", "rotate_right", turn(15));
  }
  onAdd() { return this.box; }
  onRemove() { this.box.remove(); }
}
