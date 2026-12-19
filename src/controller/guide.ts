import { onChange, store } from "../model/store";
import { DEFAULT_PRESET } from "../model/themes";
import { $, h } from "../view/dom";
import { icon } from "../view/icons";

// The four steps to a video, shown as numbered badges on the tabs until the first export (or until
// switched off): places (Route) → look (Map style) → format (Video) → export (the Preview button).
// A done step is ticked, the next one is in the accent colour.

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

export function setupGuide() {
  let state = load();
  // The ⋯ menu's "Steps to a video" switch: on shows them again (also after the first export), off hides them.
  const guideSwitch = $<HTMLInputElement>("#guide-switch");
  guideSwitch.addEventListener("change", () => set(guideSwitch.checked ? { hidden: false, exported: false } : { hidden: true }));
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
      { id: "places", target: "#tab-route", done: places },
      { id: "look", target: "#tab-style", done: look },
      { id: "format", target: "#tab-video", done: state.format },
      { id: "export", target: "#preview-button", done: state.exported },
    ];
    const hidden = state.hidden || state.exported;
    guideSwitch.checked = !hidden;
    document.querySelectorAll(".tab-step, .tab-step-text").forEach((element) => element.remove());
    document.body.classList.toggle("has-steps", !hidden);
    if (hidden) return;
    const current = steps.findIndex((step) => !step.done);
    steps.forEach((step, i) => {
      const target = $(step.target);
      // `data-guide-step`, not `data-step`: the steppers' listener picks up buttons with `data-step`.
      const badge = h("span", { class: `tab-step${step.done ? " is-done" : ""}${i === current ? " is-current" : ""}`, "aria-hidden": "true", "data-guide-step": step.id },
        step.done ? icon("check", 12) : String(i + 1));
      // After the tab's own words, so its name is read first.
      const words = h("span", { class: "sr-only tab-step-text" }, ` · step ${i + 1} of 4${step.done ? ", done" : i === current ? ", next" : ""}`);
      target.prepend(badge);
      target.append(words);
    });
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
  return {
    show: () => set({ hidden: false, exported: false }),
    hide: () => set({ hidden: true }),
    /** Whether the steps show (for the ⋯ menu's switch). */
    get shown() { return !(state.hidden || state.exported); },
  };
}
