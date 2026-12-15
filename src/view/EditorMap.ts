import * as maplibregl from "maplibre-gl";
import type { LatLng, MapPicture, MapTheme, Project } from "../model/types";
import { enableMapImages } from "./images";
import { ATTRIBUTION, buildStyle, type TripData } from "./mapStyle";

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
}

/** Something on the map: a stop (by id) or a team's leg. */
export type MapTarget = { kind: "stop"; stopId: string; teamIndex?: number } | { kind: "leg"; teamIndex: number; legIndex: number };

/** How long a finger has to rest on the map for the "add here" menu. */
const LONG_PRESS_MS = 550;

const ROUTE_LAYERS = ["route-solid", "route-dashed", "route-dotted"];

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
    });
    this.map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
    enableMapImages(this.map);
    // Start with the attribution folded into its (i) button so it doesn't cover small maps.
    this.map.once("load", () => container.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show"));
    const showZoom = () => { zoomLabel.textContent = `Zoom ${this.map.getZoom().toFixed(1)}`; };
    this.map.on("zoom", showZoom);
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
    const hit = this.map.queryRenderedFeatures([[x - 8, y - 8], [x + 8, y + 8]], { layers })[0];
    return hit && typeof hit.properties.leg === "number" ? { kind: "leg", teamIndex: hit.properties.team, legIndex: hit.properties.leg } : null;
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

  /** Restyles the map; several changes within one frame (dragging a slider) are drawn once. */
  setLook(theme: MapTheme, view: "flat" | "globe") {
    cancelAnimationFrame(this.pendingLook);
    this.pendingLook = requestAnimationFrame(() => this.map.setStyle(buildStyle(theme, view, this.data), { diff: true }));
  }

  setData(data: TripData) {
    Object.assign(this.data, data);
    this.applyData();
  }

  setEditing(editing: boolean) {
    this.editing = editing;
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
    if (marker && !this.map.getBounds().contains(marker.getLngLat())) this.map.easeTo({ center: marker.getLngLat(), duration: 500 });
  }

  /** Moves the map so these points are in view, if they aren't already. */
  reveal(points: LatLng[]) {
    if (!points.length) return;
    const bounds = this.map.getBounds();
    if (points.every(([lat, lng]) => bounds.contains([lng, lat]))) return;
    const target = new maplibregl.LngLatBounds();
    points.forEach(([lat, lng]) => target.extend([lng, lat]));
    this.map.fitBounds(target, { padding: 60, maxZoom: Math.max(this.map.getZoom(), 6), duration: 500 });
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
      const bounds = new maplibregl.LngLatBounds();
      points.forEach(([lat, lng]) => bounds.extend([lng, lat]));
      this.map.fitBounds(bounds, { padding: 80, maxZoom: 10, duration: 500 });
    }
  }

  fit(points: LatLng[], animate = true) {
    if (!points.length) return;
    const bounds = new maplibregl.LngLatBounds();
    points.forEach(([lat, lng]) => bounds.extend([lng, lat]));
    this.map.fitBounds(bounds, { padding: 60, maxZoom: 12, animate });
  }

  /** Where new pictures go: the middle of the visible map. */
  center(): LatLng {
    const { lat, lng } = this.map.getCenter().wrap();
    return [lat, lng];
  }

  private applyData() {
    if (!this.map.isStyleLoaded()) {
      this.map.once("styledata", () => this.applyData());
      return;
    }
    for (const [id, data] of Object.entries(this.data)) {
      (this.map.getSource(id) as maplibregl.GeoJSONSource | undefined)?.setData(data);
    }
  }
}

function pictureElement(picture: MapPicture) {
  const element = document.createElement("div");
  element.className = "map-picture";
  element.style.backgroundImage = `url("${picture.image}")`;
  element.style.setProperty("--size", String(picture.size));
  element.title = picture.label || "Picture";
  return element;
}
