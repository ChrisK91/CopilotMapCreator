/** WebM-Export. */
import { state, cameraForProgress } from "../model/state";
import { elements } from "../view/dom";
import { ui, animationTimeline, routeProgressAtTime } from "./context";
import { prepareGlobeTexture, prepareVisibleMapTiles, drawCanvasFrame } from "./scene";

let previousRecorder: MediaRecorder | undefined;
let exportRun = 0; // wird bei Abbruch erhöht und macht laufende Schleifen ungültig
let exportActive = false;

export async function exportVideo() {
  if (state.routeCoordinates.length < 2) return;
  if (!window.MediaRecorder || !elements.canvas.captureStream) {
    elements.exportStatus.textContent = "Video export is not supported in this browser. Try a recent version of Chrome or Firefox.";
    return;
  }
  if (exportActive) {
    elements.exportStatus.textContent = "An export is already in progress.";
    return;
  }

  exportActive = true;
  const run = ++exportRun;
  const [width, height] = elements.resolution.value.split("x").map(Number);
  const exportView = elements.mapView.value;
  const exportTerrain = elements.terrainToggle.checked;
  const exportFullScreen = elements.fullScreenExport.checked;
  const timeline = animationTimeline();
  const durationSeconds = timeline ? timeline.duration : Math.max(1, Math.min(60, Number(elements.duration.value) || 15));
  elements.exportButton.disabled = true;
  elements.exportStatus.textContent = "Loading map imagery…";
  let mapImageryReady = false;
  try {
    if (exportView === "3d") {
      mapImageryReady = Boolean(await prepareGlobeTexture(exportTerrain));
    } else {
      for (let time = 0; time < durationSeconds + 0.5; time += 0.5) {
        const camera = cameraForProgress(routeProgressAtTime(Math.min(time, durationSeconds), timeline));
        const ready = await prepareVisibleMapTiles(camera, width, height, exportTerrain, exportFullScreen);
        mapImageryReady ||= ready;
      }
    }
  } catch (error) {
    elements.exportStatus.textContent = `Map imagery failed to load: ${(error as Error).message || "using the fallback map"}`;
  }

  if (run !== exportRun) return; // Route wurde während des Ladens geändert

  const canvas = elements.canvas;
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { alpha: false })!;
  const stream = canvas.captureStream(30);
  const mimeType = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find((type) => MediaRecorder.isTypeSupported(type));
  if (!mimeType) {
    stream.getTracks().forEach((track) => track.stop());
    elements.exportStatus.textContent = "This browser cannot encode WebM video.";
    exportActive = false;
    elements.exportButton.disabled = false;
    return;
  }

  const chunks: Blob[] = [];
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: width >= 3840 ? 18000000 : width >= 1920 ? 8000000 : 4500000 });
  } catch (_error) {
    stream.getTracks().forEach((track) => track.stop());
    elements.exportStatus.textContent = "Could not start the video encoder in this browser.";
    exportActive = false;
    elements.exportButton.disabled = false;
    return;
  }
  previousRecorder = recorder;
  elements.exportStatus.textContent = mapImageryReady
    ? "Recording your route… keep this tab open."
    : "Map tiles unavailable; recording with the fallback map.";
  recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
  recorder.onerror = () => {
    exportActive = false;
    stream.getTracks().forEach((track) => track.stop());
    elements.exportButton.disabled = false;
    elements.exportStatus.textContent = "Video export failed. Please try again at a lower resolution.";
  };
  recorder.onstop = () => {
    stream.getTracks().forEach((track) => track.stop());
    if (run !== exportRun) {
      elements.exportButton.disabled = state.routeCoordinates.length < 2;
      return; // abgebrochen: nichts herunterladen
    }
    exportActive = false;
    const blob = new Blob(chunks, { type: "video/webm" });
    if (blob.size) {
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `waypoint-route-${new Date().toISOString().slice(0, 10)}.webm`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      elements.exportStatus.textContent = mapImageryReady
        ? `Your ${width >= 3840 ? "4K" : width >= 1920 ? "1080p" : "720p"} WebM video is ready.`
        : "Video ready; map imagery was unavailable, so the fallback map was used.";
    } else {
      elements.exportStatus.textContent = "No video data was recorded. Please try again.";
    }
    elements.exportButton.disabled = state.routeCoordinates.length < 2;
  };

  const start = performance.now();
  recorder.start(250);
  const render = (now: number) => {
    if (run !== exportRun) return;
    const elapsedSeconds = Math.min(durationSeconds, (now - start) / 1000);
    const progress = routeProgressAtTime(elapsedSeconds, timeline);
    drawCanvasFrame(context, width, height, progress, exportView, cameraForProgress(progress), exportTerrain, exportFullScreen);
    if (ui.playhead && timeline) ui.playhead.value = String(Math.round(elapsedSeconds / durationSeconds * 1000));
    const elapsedProgress = elapsedSeconds / durationSeconds;
    elements.exportStatus.textContent = `Recording your route… ${Math.round(elapsedProgress * 100)}%`;
    if (elapsedSeconds < durationSeconds && recorder.state === "recording") {
      requestAnimationFrame(render);
    } else if (recorder.state === "recording") {
      recorder.stop();
    }
  };
  requestAnimationFrame(render);
}


/** Bricht einen laufenden Export ab (z. B. weil die Route geändert wurde). */
export function cancelExport() {
  if (!exportActive) return;
  exportRun += 1;
  exportActive = false;
  if (previousRecorder?.state === "recording") previousRecorder.stop();
  elements.exportStatus.textContent = "Export cancelled because the route changed.";
}
