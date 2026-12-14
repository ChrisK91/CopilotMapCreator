import * as maplibregl from "maplibre-gl";
import type { LatLng, MapTheme, Stop } from "../model/types";
import { ATTRIBUTION, buildStyle, enableTravelerImages } from "./mapStyle";

export interface EditorMapHandlers {
  /** Click on empty map while editing. */
  addStop(lat: number, lng: number): void;
  /** Click on the route line of a leg while editing. */
  insertStop(legIndex: number, lat: number, lng: number): void;
  moveStop(index: number, lat: number, lng: number): void;
}

const ROUTE_LAYERS = ["route-solid", "route-dashed", "route-dotted"];

/** The interactive map in the editor: shows the whole route and lets you place and drag stops. */
export class EditorMap {
  readonly map: maplibregl.Map;
  private markers: maplibregl.Marker[] = [];
  private editing = false;
  private route: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

  constructor(container: HTMLElement, private readonly handlers: EditorMapHandlers) {
    this.map = new maplibregl.Map({
      container,
      style: { version: 8, sources: {}, layers: [] },
      center: [10, 45],
      zoom: 2.5,
      attributionControl: { compact: true, customAttribution: ATTRIBUTION },
    });
    this.map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
    enableTravelerImages(this.map);
    // Start with the attribution folded into its (i) button so it doesn't cover small maps.
    this.map.once("load", () => container.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show"));
    this.map.on("click", (event) => {
      if (!this.editing) return;
      const { lat, lng } = event.lngLat.wrap();
      const hit = this.map.queryRenderedFeatures(event.point, { layers: ROUTE_LAYERS.filter((id) => this.map.getLayer(id)) })[0];
      if (hit && typeof hit.properties.leg === "number") this.handlers.insertStop(hit.properties.leg, lat, lng);
      else this.handlers.addStop(lat, lng);
    });
  }

  setLook(theme: MapTheme, view: "flat" | "globe") {
    this.map.setStyle(buildStyle(theme, view, { route: this.route }), { diff: true });
  }

  setRoute(route: GeoJSON.FeatureCollection) {
    this.route = route;
    this.applyRoute();
  }

  setEditing(editing: boolean) {
    this.editing = editing;
    this.map.getCanvasContainer().classList.toggle("is-editing", editing);
    this.markers.forEach((marker) => marker.setDraggable(editing));
  }

  /** Recreates the stop pins. Hidden stops show as small hollow dots. */
  setStops(stops: Stop[]) {
    this.markers.forEach((marker) => marker.remove());
    let number = 0;
    this.markers = stops.map((stop, index) => {
      const element = document.createElement("div");
      element.className = stop.showMarker ? "pin" : "pin pin-hidden";
      if (stop.showMarker) element.textContent = String(++number);
      element.title = stop.name;
      const marker = new maplibregl.Marker({ element, draggable: this.editing })
        .setLngLat([stop.lng, stop.lat])
        .addTo(this.map);
      marker.on("dragend", () => {
        const { lat, lng } = marker.getLngLat().wrap();
        this.handlers.moveStop(index, lat, lng);
      });
      return marker;
    });
  }

  fit(points: LatLng[], animate = true) {
    if (!points.length) return;
    const bounds = new maplibregl.LngLatBounds();
    points.forEach(([lat, lng]) => bounds.extend([lng, lat]));
    this.map.fitBounds(bounds, { padding: 60, maxZoom: 12, animate });
  }

  private applyRoute() {
    const source = this.map.isStyleLoaded() ? this.map.getSource("route") as maplibregl.GeoJSONSource | undefined : undefined;
    if (source) source.setData(this.route);
    else this.map.once("styledata", () => this.applyRoute());
  }
}
