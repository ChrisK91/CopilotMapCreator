/** Vorschau auf Karte oder Globus. */
import { stops, state, pointOnRoute, cameraForProgress } from "../model/state";
import { elements } from "../view/dom";
import { ui, setRouteMessage, animationTimeline, routeProgressAtTime, displayStopPosition, stopMarkerPositions, followerStyle } from "./context";
import { prepareGlobeTexture, drawCanvasFrame } from "./scene";

let animationFrame = 0;

let previewRequest = 0;

let previewPreparing = false;

export function updateRouteMarkers(progress: number) {
  if (elements.followStopMarkers.checked) ui.map?.setStopPositions(stopMarkerPositions(progress));
}

export function updateFollowMarker(progress: number) {
  ui.progress = progress;
  if (!elements.showFollowMarker.checked) ui.map?.hideFollower();
  else ui.map?.showFollower(pointOnRoute(progress), followerStyle());
}

export function stopPreview(updateLabel = true) {
  previewRequest += 1;
  previewPreparing = false;
  if (animationFrame) cancelAnimationFrame(animationFrame);
  animationFrame = 0;
  elements.previewStage.hidden = true;
  ui.map?.hideFollower();
  ui.progress = 0;
  if (ui.playhead) ui.playhead.value = "0";
  ui.map?.setStopPositions(stops.map(displayStopPosition));
  if (updateLabel) elements.previewButton.innerHTML = '<span aria-hidden="true">▶</span> Preview route';
}

export async function previewRoute() {
  if (animationFrame || previewPreparing) {
    stopPreview();
    return;
  }
  if (!ui.map || state.routeCoordinates.length < 2) return;
  const timeline = animationTimeline();
  const duration = (timeline ? timeline.duration : Math.max(1, Number(elements.duration.value) || 15)) * 1000;
  elements.previewButton.innerHTML = '<span aria-hidden="true">■</span> Stop preview';
  if (elements.mapView.value === "3d") {
    const requestId = ++previewRequest;
    previewPreparing = true;
    try {
      await prepareGlobeTexture(elements.terrainToggle.checked);
    } catch (error) {
      setRouteMessage(`Globe map imagery failed to load: ${(error as Error).message || "using the fallback globe"}`);
    }
    if (requestId !== previewRequest) return;
    previewPreparing = false;
    const start = performance.now();
    elements.previewStage.hidden = false; // sichtbar machen, sonst ist clientWidth 0
    const canvas = elements.previewCanvas;
    canvas.width = Math.max(720, Math.round(canvas.clientWidth * Math.min(window.devicePixelRatio || 1, 2)));
    canvas.height = Math.max(405, Math.round(canvas.clientHeight * Math.min(window.devicePixelRatio || 1, 2)));
    const context = canvas.getContext("2d", { alpha: false })!;
    const renderGlobe = (now: number) => {
      const elapsed = Math.min(duration / 1000, (now - start) / 1000);
      const progress = routeProgressAtTime(elapsed, timeline);
      drawCanvasFrame(context, canvas.width, canvas.height, progress, "3d", cameraForProgress(progress));
      if (ui.playhead && timeline) ui.playhead.value = String(Math.round(elapsed / (duration / 1000) * 1000));
      if (elapsed < duration / 1000) {
        animationFrame = requestAnimationFrame(renderGlobe);
      } else {
        stopPreview();
      }
    };
    animationFrame = requestAnimationFrame(renderGlobe);
    return;
  }
  previewPreparing = true;
  const requestId = ++previewRequest;
  const firstCamera = cameraForProgress(0);
  const tilesReady = ui.map.waitForTiles();
  ui.map.setView(firstCamera.center, firstCamera.zoom, { animate: false });
  const mapReady = await tilesReady;
  if (requestId !== previewRequest) return;
  previewPreparing = false;
  if (!mapReady) setRouteMessage("Map tiles are still loading; preview will continue.");
  const start = performance.now();
  let previousCameraLeg = -1;
  let lastCameraUpdate = 0;
  const tick = (now: number) => {
    const elapsed = Math.min(duration / 1000, (now - start) / 1000);
    const progress = routeProgressAtTime(elapsed, timeline);
    const camera = cameraForProgress(progress);
    updateFollowMarker(progress);
    updateRouteMarkers(progress);
    if (camera.legIndex !== previousCameraLeg || now - lastCameraUpdate >= 120) {
      ui.map?.setView(camera.center, camera.zoom, { animate: true, duration: 0.2, easeLinearity: 0.2 });
      lastCameraUpdate = now;
    }
    previousCameraLeg = camera.legIndex;
    if (ui.playhead && timeline) ui.playhead.value = String(Math.round(elapsed / (duration / 1000) * 1000));
    if (elapsed < duration / 1000) {
      animationFrame = requestAnimationFrame(tick);
    } else {
      stopPreview();
    }
  };
  animationFrame = requestAnimationFrame(tick);
}
