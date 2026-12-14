import type * as Leaflet from "leaflet";
import type { LatLng, Stop } from "../model/types";

declare const L: typeof Leaflet;

export interface LineStyle { points: LatLng[]; color: string; weight: number; style: string; }
export interface MarkerStyle { icon: string; color: string; size: number; }

function icon(text: string, className: string, color: string, size: number) {
  const element = document.createElement("span");
  element.textContent = text;
  element.style.setProperty("--marker-color", color);
  element.style.setProperty("--marker-size", `${size}px`);
  return L.divIcon({ className, html: element, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
}

const stopIcon = (stop: Stop) => icon(stop.icon, "route-stop-marker", stop.color || "#a9ecce", 30);

function stopTitle(stop: Stop) {
  const element = document.createElement("span");
  element.textContent = stop.label ? `${stop.name} · ${stop.label}` : stop.name;
  return element;
}

function tileLayer(url: string, maxZoom: number) {
  return L.tileLayer(url, { maxZoom, keepBuffer: 6, updateWhenIdle: false, updateWhenZooming: false });
}

/** Die interaktive Leaflet-Karte. */
export class MapView {
  private readonly map: Leaflet.Map;
  private readonly street = tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", 19);
  private readonly terrain = tileLayer("https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", 17);
  private active = this.street;
  private lines: Leaflet.Polyline[] = [];
  private markers: Leaflet.Marker[] = [];
  private follower: Leaflet.Marker | null = null;

  constructor(id: string, isEditing: () => boolean, onPoint: (lat: number, lng: number) => void) {
    this.map = L.map(id, { zoomControl: false, preferCanvas: true, fadeAnimation: false }).setView([25, 0], 2);
    this.street.addTo(this.map);
    L.control.zoom({ position: "bottomright" }).addTo(this.map);
    const resize = () => this.map.invalidateSize({ pan: false });
    this.map.whenReady(() => requestAnimationFrame(resize));
    window.addEventListener("resize", resize);
    const container = this.map.getContainer();
    container.addEventListener("keydown", (event) => {
      if (!isEditing() || event.target !== container || event.key !== "Enter") return;
      event.preventDefault();
      const { lat, lng } = this.map.getCenter();
      onPoint(lat, lng);
    });
    this.map.on("click", (event: Leaflet.LeafletMouseEvent) => {
      if (isEditing()) onPoint(event.latlng.lat, event.latlng.lng);
    });
  }

  setView(center: LatLng, zoom: number, options?: Leaflet.ZoomPanOptions) {
    this.map.setView(center, zoom, options);
  }

  fit(points: LatLng[], animate: boolean) {
    this.map.fitBounds(L.latLngBounds(points), { padding: [55, 55], maxZoom: 12, animate });
  }

  setTerrain(enabled: boolean) {
    this.map.removeLayer(this.active);
    this.active = enabled ? this.terrain : this.street;
    this.active.addTo(this.map);
  }

  setEditing(enabled: boolean) {
    this.map.getContainer().classList.toggle("route-editing", enabled);
    this.markers.forEach((marker) => marker.dragging?.[enabled ? "enable" : "disable"]());
  }

  drawLines(lines: LineStyle[]) {
    this.lines.forEach((line) => line.remove());
    this.lines = lines.map(({ points, color, weight, style }) => L.polyline(points, {
      color,
      weight,
      opacity: 0.9,
      dashArray: style === "dashed" ? `${weight * 3} ${weight * 2}` : style === "dotted" ? `1 ${weight * 2}` : undefined,
      lineCap: style === "dotted" ? "round" : "butt",
      lineJoin: "round",
    }).addTo(this.map));
  }

  setStops(stops: Stop[], positions: LatLng[], editing: boolean, onDrag: (index: number, lat: number, lng: number) => void) {
    this.markers.forEach((marker) => marker.remove());
    this.hideFollower();
    this.markers = stops.map((stop, index) => {
      const marker = L.marker(positions[index], { icon: stopIcon(stop), draggable: editing, autoPan: true })
        .bindTooltip(stopTitle(stop), { direction: "top", offset: [0, -9] })
        .addTo(this.map);
      marker.on("dragend", () => {
        const { lat, lng } = marker.getLatLng();
        onDrag(index, lat, lng);
      });
      return marker;
    });
  }

  updateStop(index: number, stop: Stop) {
    this.markers[index]?.setIcon(stopIcon(stop)).setTooltipContent(stopTitle(stop));
  }

  setStopPositions(positions: LatLng[]) {
    positions.forEach((position, index) => this.markers[index]?.setLatLng(position));
  }

  showFollower(position: LatLng, style: MarkerStyle) {
    const markerIcon = icon(style.icon, "moving-route-marker", style.color, style.size);
    this.follower ??= L.marker(position, { icon: markerIcon, interactive: false }).addTo(this.map);
    this.follower.setLatLng(position).setIcon(markerIcon);
  }

  hideFollower() {
    this.follower?.remove();
    this.follower = null;
  }

  /** Wartet, bis die Kacheln geladen sind (false nach 5 s). */
  waitForTiles(): Promise<boolean> {
    const layer = this.active;
    return new Promise((resolve) => {
      let requested = false;
      const onStart = () => { requested = true; };
      const finish = (ready: boolean) => {
        clearTimeout(idle);
        clearTimeout(limit);
        layer.off("tileloadstart", onStart);
        layer.off("load", onLoad);
        resolve(ready);
      };
      const onLoad = () => finish(true);
      const idle = setTimeout(() => { if (!requested) finish(true); }, 500);
      const limit = setTimeout(() => finish(false), 5000);
      layer.on("tileloadstart", onStart);
      layer.on("load", onLoad);
    });
  }
}
