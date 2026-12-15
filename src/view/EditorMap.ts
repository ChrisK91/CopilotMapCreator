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
}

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
      if (!this.editing) return;
      const { lat, lng } = event.lngLat.wrap();
      const hit = this.map.queryRenderedFeatures(event.point, { layers: ROUTE_LAYERS.filter((id) => this.map.getLayer(id)) })[0];
      if (hit && typeof hit.properties.leg === "number") this.handlers.insertStop(hit.properties.team, hit.properties.leg, lat, lng);
      else this.handlers.addStop(lat, lng);
    });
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
        element.title = `${stop.name} (${other.name}). In edit mode, tap to add it to ${team.name}.`;
        element.addEventListener("click", (event) => {
          if (!this.editing) return;
          event.stopPropagation();
          this.handlers.joinStop(stop.id);
        });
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
      add(element, [stop.lat, stop.lng], (lat, lng) => this.handlers.moveStop(stop.id, lat, lng));
    }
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
