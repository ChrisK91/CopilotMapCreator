import { onChange, store } from "../model/store";
import { DEFAULT_PRESET } from "../model/themes";
import { $, h } from "../view/dom";
import { icon } from "../view/icons";

// The four steps to a video, shown above the tabs until the first export (or until hidden):
// places → look → format → export. Each step says whether it is done and takes you there.

const KEY = "waypoint-slop:guide";
/** Fired by the player when a video or image was saved. */
export const EXPORTED_EVENT = "waypoint-exported";

interface GuideState { look: boolean; format: boolean; exported: boolean; hidden: boolean }

function load(): GuideState {
  try {
    return { look: false, format: false, exported: false, hidden: false, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return { look: false, format: false, exported: false, hidden: false };
  }
}

function save(state: GuideState) {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* shows again next visit */ }
}

export function setupGuide(go: { tab(index: number): void; search(): void; preview(): void }) {
  const root = $("#guide");
  let state = load();
  const set = (change: Partial<GuideState>) => {
    state = { ...state, ...change };
    save(state);
    draw();
  };

  function draw() {
    const project = store.project;
    const places = project.teams.some((team) => team.stopIds.length > 1);
    // A style picked or a format chosen in an earlier trip counts too: the person knows the way.
    const look = state.look || project.theme.preset !== DEFAULT_PRESET;
    const steps = [
      { id: "places", title: "Places", done: places, run: () => (places ? go.tab(0) : go.search()) },
      { id: "look", title: "Look", done: look, run: () => go.tab(1) },
      { id: "format", title: "Format", done: state.format, run: () => go.tab(2) },
      { id: "export", title: "Export", done: state.exported, run: () => (places ? go.preview() : go.search()) },
    ];
    root.hidden = state.hidden || state.exported;
    if (root.hidden) return;
    const current = steps.findIndex((step) => !step.done);
    root.replaceChildren(
      h("ol", { class: "guide-steps" }, ...steps.map((step, i) => h("li", {},
        h("button", {
          type: "button",
          class: `guide-step${step.done ? " is-done" : ""}${i === current ? " is-current" : ""}`,
          "aria-current": i === current ? "step" : undefined,
          "data-step": step.id,
          title: step.title,
          on: { click: step.run },
        }, h("span", { class: "guide-number", "aria-hidden": "true" }, step.done ? "✓" : String(i + 1)), h("span", { class: "guide-title" }, step.title),
        h("span", { class: "sr-only" }, step.done ? " (done)" : ""))))),
      h("button", {
        type: "button", class: "icon-button guide-close", title: "Hide the steps", "aria-label": "Hide the steps",
        on: { click: () => set({ hidden: true }) },
      }, icon("close", 18)));
  }

  // Look and Format are done once the person has been to their tab and gone on (to another tab or the
  // preview), not as soon as the tab opens: looking at a tab isn't choosing a style or a format.
  let current = document.body.dataset.tab ?? "route";
  const leave = () => {
    if (current === "style" && !state.look) set({ look: true });
    if (current === "video" && !state.format) set({ format: true });
  };
  window.addEventListener("tabchange", () => {
    leave();
    current = document.body.dataset.tab ?? "route";
  });
  $("#preview-button").addEventListener("click", leave);
  window.addEventListener(EXPORTED_EVENT, () => { if (!state.exported) set({ exported: true }); });
  onChange((change) => { if (change !== "geometry" && change !== "notes") draw(); });
  draw();
  return { show: () => set({ hidden: false, exported: false }) };
}
