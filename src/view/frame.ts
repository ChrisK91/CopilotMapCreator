import type { Route } from "../model/Route";
import type { LatLng, SectionSettings, Stop } from "../model/types";
import { tileWorldPosition, visibleMapTiles } from "../services/tiles";
import { continents } from "./continents";
import { drawGlobeTexture, type GlobeTexture } from "./globe";
import { drawWrappedText } from "./text";

/** Alles, was für ein Videobild gebraucht wird. */
export interface Scene {
  stops: Stop[];
  sections: (SectionSettings | undefined)[];
  route: Route;
  fractions: number[];
  markerPositions: LatLng[];
  headline: string;
  subtitle: string;
  stopLabels: boolean;
  follower: { icon: string; color: string; size: number } | null;
  globeTexture?: GlobeTexture;
}

export function drawFrame(context: CanvasRenderingContext2D, width: number, height: number, progress: number, view: string,
  camera: { center: LatLng; zoom: number }, scene: Scene, terrain: boolean, fullScreen: boolean): void {
  const { stops, route, fractions } = scene;
  const background = context.createLinearGradient(0, 0, width, height);
  background.addColorStop(0, "#10262b");
  background.addColorStop(1, "#17202a");
  context.fillStyle = background;
  context.fillRect(0, 0, width, height);

  const margin = fullScreen ? 0 : width * 0.075;
  const showHeadline = !fullScreen && scene.headline.trim();
  const showSubtitle = !fullScreen && scene.subtitle.trim();
  let headerBottom = fullScreen ? 0 : height * 0.06;
  if (showHeadline || showSubtitle) {
    let textY = height * 0.085;
    if (showHeadline) {
      const fontSize = Math.max(19, width * 0.027);
      context.fillStyle = "#e7eee9";
      context.font = `600 ${fontSize}px sans-serif`;
      const lineCount = drawWrappedText(context, scene.headline, margin, textY, width - margin * 2, fontSize * 1.12, 2);
      textY += lineCount * fontSize * 1.12 + height * 0.012;
    }
    if (showSubtitle) {
      const fontSize = Math.max(12, width * 0.012);
      context.fillStyle = "#a9ecce";
      context.font = `400 ${fontSize}px sans-serif`;
      const lineCount = drawWrappedText(context, scene.subtitle, margin, textY, width - margin * 2, fontSize * 1.25, 3);
      textY += lineCount * fontSize * 1.25;
    }
    headerBottom = Math.max(height * 0.21, textY + height * 0.025);
  }

  const left = fullScreen ? 0 : margin;
  const top = fullScreen ? 0 : headerBottom;
  const right = fullScreen ? width : width - margin;
  const bottom = fullScreen ? height : height * 0.85;
  const mapWidth = right - left;
  const mapHeight = bottom - top;
  let project: (point: LatLng) => [number, number] | null;
  let globeRadius: number;
  let visible: typeof project;

  if (view === "3d") {
    const cx = width / 2;
    const cy = top + mapHeight / 2;
    globeRadius = fullScreen
      ? (Math.hypot(width, height) / 2 + 2) * 1.12 ** ((camera ? camera.zoom : 4) - 2)
      : Math.min(mapWidth * 0.49, mapHeight * 0.7) * 1.12 ** ((camera ? camera.zoom : 4) - 4);
    const center: LatLng = camera ? camera.center : route.points[Math.floor(route.points.length / 2)] || [0, 0];
    const lat0 = center[0] * Math.PI / 180;
    const lon0 = center[1] * Math.PI / 180;
    project = ([lat, lng]) => {
      const phi = lat * Math.PI / 180;
      const delta = lng * Math.PI / 180 - lon0;
      const cosc = Math.sin(lat0) * Math.sin(phi) + Math.cos(lat0) * Math.cos(phi) * Math.cos(delta);
      if (cosc < 0) return null;
      return [
        cx + globeRadius * Math.cos(phi) * Math.sin(delta),
        cy - globeRadius * (Math.cos(lat0) * Math.sin(phi) - Math.sin(lat0) * Math.cos(phi) * Math.cos(delta))
      ];
    };
    context.save();
    context.beginPath();
    context.arc(cx, cy, globeRadius, 0, Math.PI * 2);
    context.clip();
    const globeFill = context.createRadialGradient(cx - globeRadius * 0.32, cy - globeRadius * 0.38, globeRadius * 0.05, cx, cy, globeRadius * 1.1);
    globeFill.addColorStop(0, "#23555a");
    globeFill.addColorStop(1, "#102a34");
    context.fillStyle = globeFill;
    context.fillRect(cx - globeRadius, cy - globeRadius, globeRadius * 2, globeRadius * 2);
    if (!drawGlobeTexture(context, cx, cy, globeRadius, camera || { center }, scene.globeTexture)) {
      for (const shape of continents) {
        context.beginPath();
        let started = false;
        shape.forEach(([lng, lat]) => {
          const point = project([lat, lng]);
          if (point) {
            if (!started) context.moveTo(...point); else context.lineTo(...point);
            started = true;
          } else {
            started = false;
          }
        });
        context.closePath();
        context.fillStyle = "#77a68d30";
        context.fill();
        context.strokeStyle = "#a9ecce52";
        context.stroke();
      }
    }
    context.strokeStyle = "#a9ecce30";
    context.lineWidth = Math.max(1, width * 0.0007);
    for (let lat = -60; lat <= 60; lat += 30) {
      context.beginPath();
      let open = false;
      for (let lng = -180; lng <= 180; lng += 3) {
        const point = project([lat, lng]);
        if (!point) { open = false; continue; }
        if (!open) context.moveTo(...point); else context.lineTo(...point);
        open = true;
      }
      context.stroke();
    }
    for (let lng = -150; lng <= 180; lng += 30) {
      context.beginPath();
      let open = false;
      for (let lat = -90; lat <= 90; lat += 3) {
        const point = project([lat, lng]);
        if (!point) { open = false; continue; }
        if (!open) context.moveTo(...point); else context.lineTo(...point);
        open = true;
      }
      context.stroke();
    }
    context.restore();
    context.beginPath();
    context.arc(cx, cy, globeRadius, 0, Math.PI * 2);
    context.strokeStyle = "#b1d5c373";
    context.lineWidth = Math.max(1, width * 0.001);
    context.stroke();
    visible = (point) => project(point);
  } else {
    const mapCenter: LatLng = camera ? camera.center : stops.length
      ? [stops[0].lat, stops[0].lng]
      : [0, 0];
    const zoom = camera ? camera.zoom : 4;
    const tileZoom = Math.max(0, Math.min(16, Math.floor(zoom)));
    const worldSize = 256 * 2 ** tileZoom;
    const centerWorld = tileWorldPosition(mapCenter[0], mapCenter[1], tileZoom);
    const scale = 2 ** (zoom - tileZoom);
    project = ([lat, lng]) => {
      const [worldX, worldY] = tileWorldPosition(lat, lng, tileZoom);
      let deltaX = worldX - centerWorld[0];
      while (deltaX > worldSize / 2) deltaX -= worldSize;
      while (deltaX < -worldSize / 2) deltaX += worldSize;
      return [
        left + mapWidth / 2 + deltaX * scale,
        top + mapHeight / 2 + (worldY - centerWorld[1]) * scale
      ];
    };
    context.save();
    context.beginPath();
    context.rect(left, top, mapWidth, mapHeight);
    context.clip();
    context.fillStyle = "#17232a";
    context.fillRect(left, top, mapWidth, mapHeight);
    context.strokeStyle = "#9dcdb21c";
    context.lineWidth = Math.max(1, width * 0.0006);
    for (const shape of continents) {
      context.beginPath();
      shape.forEach(([lng, lat], index) => {
        const point = project([lat, lng]);
        if (index === 0) context.moveTo(...point!); else context.lineTo(...point!);
      });
      context.closePath();
      context.fillStyle = "#72a18c18";
      context.fill();
      context.strokeStyle = "#a9ecce25";
      context.stroke();
    }
    const tileLayout = visibleMapTiles(camera || { center: mapCenter, zoom }, left, top, mapWidth, mapHeight, terrain);
    tileLayout.forEach(({ entry, x, y, size }) => {
      if (entry.image) context.drawImage(entry.image, x - 1, y - 1, size + 2, size + 2);
    });
    context.restore();
    visible = project;
  }

  if (view === "2d") {
    context.save();
    context.beginPath();
    context.rect(left, top, mapWidth, mapHeight);
    context.clip();
  }
  const strokePath = (coordinates: LatLng[], color: string, thickness: number, dash: number[] = []) => {
    context.beginPath();
    let penDown = false;
    coordinates.map(visible).forEach((point) => {
      if (!point) { penDown = false; return; }
      if (!penDown) { context.moveTo(...point); penDown = true; } else context.lineTo(...point);
    });
    context.strokeStyle = color;
    context.lineWidth = thickness;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.setLineDash(dash);
    context.stroke();
    context.setLineDash([]);
  };
  for (let i = 0; i < fractions.length - 1; i += 1) {
    const settings = scene.sections[i];
    const thickness = Math.max(2, width * 0.0018) * (Math.max(1, Math.min(12, Number(settings?.weight) || 4)) / 4);
    const dash = settings?.lineStyle === "dashed"
      ? [thickness * 3, thickness * 2]
      : settings?.lineStyle === "dotted" ? [1, thickness * 2] : [];
    strokePath(route.between(fractions[i], fractions[i + 1]), settings?.color || "#e89562", thickness, dash);
  }
  if (progress > 0) strokePath(route.between(0, progress), "#ffc38f", Math.max(3, width * 0.0026));

  const markerPositions = scene.markerPositions;
  stops.forEach((stop, index) => {
    const point = visible(markerPositions[index]);
    if (!point) return;
    const radius = Math.max(7, width * 0.006);
    context.beginPath();
    context.arc(point[0], point[1], radius, 0, Math.PI * 2);
    context.fillStyle = stop.color || "#a9ecce";
    context.fill();
    context.strokeStyle = "#e8eee9";
    context.lineWidth = Math.max(2, width * 0.0013);
    context.stroke();
    if (!fullScreen && scene.stopLabels) {
      context.fillStyle = "#e8eee9";
      context.font = `500 ${Math.max(12, width * 0.009)}px sans-serif`;
      context.fillText(`${stop.icon}  ${(stop.label || stop.name).slice(0, 24)}`, point[0] + radius * 1.6, point[1] - radius * 1.3);
      if (index === 0 || index === stops.length - 1) {
        context.fillStyle = "#a9ecce";
        context.font = `500 ${Math.max(9, width * 0.006)}px monospace`;
        context.fillText(index === 0 ? "START" : "FINISH", point[0] + radius * 1.6, point[1] + radius * 1.4);
      }
    }
  });

  const traveler = route.pointAt(progress);
  const travelerPoint = visible(traveler);
  if (scene.follower && travelerPoint) {
    const radius = Math.max(8, width * 0.007) * (scene.follower.size / 38);
    context.beginPath();
    context.arc(travelerPoint[0], travelerPoint[1], radius * 2.2, 0, Math.PI * 2);
    context.fillStyle = "#ffc38f25";
    context.fill();
    context.beginPath();
    context.arc(travelerPoint[0], travelerPoint[1], radius, 0, Math.PI * 2);
    context.fillStyle = scene.follower.color;
    context.fill();
    context.strokeStyle = "#fff1df";
    context.lineWidth = 2;
    context.stroke();
    context.fillStyle = "#17241f";
    context.font = `600 ${Math.max(10, width * 0.008)}px sans-serif`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(scene.follower.icon, travelerPoint[0], travelerPoint[1]);
    context.textAlign = "left";
    context.textBaseline = "alphabetic";
  }
  if (view === "2d") context.restore();

  const attribution = terrain
    ? "Map data © OpenStreetMap contributors, SRTM | Map style © OpenTopoMap (CC-BY-SA)"
    : "Map data © OpenStreetMap contributors";
  if (fullScreen) {
    const fontSize = Math.max(8, width * 0.0035);
    const padding = Math.max(3, fontSize * 0.45);
    const maxWidth = width * 0.7;
    context.font = `400 ${fontSize}px sans-serif`;
    const textWidth = Math.min(context.measureText(attribution).width, maxWidth);
    const creditWidth = textWidth + padding * 2;
    const creditHeight = fontSize + padding * 2;
    context.fillStyle = "#101a22cc";
    context.fillRect(width - creditWidth, height - creditHeight, creditWidth, creditHeight);
    context.fillStyle = "#e8eee9";
    context.textAlign = "right";
    context.fillText(attribution, width - padding, height - padding, maxWidth);
    context.textAlign = "left";
  } else {
    const barY = height * 0.91;
    context.fillStyle = "#a9ecce28";
    context.fillRect(margin, barY, width - margin * 2, Math.max(3, height * 0.003));
    context.fillStyle = "#a9ecce";
    context.fillRect(margin, barY, (width - margin * 2) * progress, Math.max(3, height * 0.003));
    context.fillStyle = "#dce5df";
    context.font = `400 ${Math.max(8, width * 0.005)}px sans-serif`;
    context.fillText(attribution, margin, height * 0.98, width - margin * 2);
  }
}
