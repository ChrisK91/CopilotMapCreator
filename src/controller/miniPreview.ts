import { buildTimeline } from "../model/clock";
import { onChange, store } from "../model/store";
import { $ } from "../view/dom";
import { describeFrame, frameSize } from "../view/scene";
import { Stage } from "../view/Stage";

// A small copy of the video that loops in a corner of the map while you edit, so a change can be
// seen in the video without opening the preview. Off by default (it is a second map to draw);
// the choice is remembered in this browser.

const KEY = "waypoint-slop:mini-preview";
/** Width of the small video on screen (CSS px); the height follows the format. */
const WIDTH = 260;
/** It doesn't need every frame: 20 per second keep it smooth enough and the editor quick. */
const FRAME_MS = 50;

export function setupMiniPreview() {
  const box = $("#mini-preview");
  const button = $<HTMLButtonElement>("#mini-button");
  const player = $("#player");
  let stage: Stage | null = null;
  let on = localStorage.getItem(KEY) === "on";
  let frameRequest = 0;
  let started = performance.now();
  let lastDrawn = 0;
  let lookChanged = true;

  const ready = () => store.project.teams.some((team, t) => team.legs.length > 0 && store.routes[t] && !store.routes[t].isEmpty);
  const visible = () => on && ready() && player.hidden && !document.hidden;

  function layout() {
    if (!stage) return;
    const { width, height } = frameSize(store.project);
    if (stage.frameWidth !== width || stage.frameHeight !== height) stage.setSize(width, height);
    const scale = WIDTH / width;
    stage.root.style.transform = `scale(${scale})`;
    box.style.width = `${WIDTH}px`;
    box.style.height = `${Math.round(height * scale)}px`;
    stage.setPixelRatio(Math.max(0.5, Math.min(1.5, devicePixelRatio * scale)));
  }

  function tick(now: number) {
    frameRequest = requestAnimationFrame(tick);
    if (!stage || now - lastDrawn < FRAME_MS) return;
    lastDrawn = now;
    if (lookChanged) {
      stage.setLook(store.project.theme, store.project.video);
      layout();
      lookChanged = false;
    }
    const duration = buildTimeline(store.project, store.routes, store.paths).duration;
    if (!duration) return;
    // Loops, with a short rest on the last frame.
    const at = ((now - started) / 1000) % (duration + 1.5);
    stage.render(describeFrame(store.project, store.routes, store.paths, Math.min(at, duration)));
  }

  function update() {
    button.setAttribute("aria-pressed", String(on));
    const show = visible();
    box.hidden = !show;
    cancelAnimationFrame(frameRequest);
    if (!show) return;
    if (!stage) stage = new Stage($("#mini-stage"));
    lookChanged = true;
    frameRequest = requestAnimationFrame(tick);
  }

  button.addEventListener("click", () => {
    on = !on;
    try { localStorage.setItem(KEY, on ? "on" : "off"); } catch { /* not remembered */ }
    started = performance.now();
    update();
  });
  // Clicking the small video opens the full preview.
  box.addEventListener("click", (event) => {
    if ((event.target as HTMLElement).closest("button")) return;
    $<HTMLButtonElement>("#preview-button").click();
  });
  $("#mini-close").addEventListener("click", () => button.click());
  document.addEventListener("visibilitychange", update);
  // The preview takes over while it is open, and the small one carries on after it closes.
  new MutationObserver(update).observe(player, { attributes: true, attributeFilter: ["hidden"] });
  onChange((change) => {
    if (change === "look" || change === "load" || change === "history" || change === "stops" || change === "team") lookChanged = true;
    if (change === "load") started = performance.now();
    if (box.hidden === visible()) update();
  });
  update();
}
