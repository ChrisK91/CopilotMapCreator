import { readProject, serializeProject } from "../model/project";
import { notify, store } from "../model/store";
import { LAYERS, PRESETS, applyDetail, themeFromPreset } from "../model/themes";
import type { MapTheme } from "../model/types";
import { $, h, setStatus } from "../view/dom";
import type { EditorMap } from "../view/EditorMap";
import { isCustomized, renderStylePanel, showMapZoom, type SavedStyle } from "../view/stylePanel";

// The Map style tab: styles, detail level, fine-tuning and saved styles.
// Saved styles are kept in this browser, so they work across trips.

const SAVED_KEY = "waypoint-slop:styles";
const MAX_SAVED = 12;

function readSaved(): SavedStyle[] {
  try {
    const list = JSON.parse(localStorage.getItem(SAVED_KEY) ?? "[]");
    if (!Array.isArray(list)) return [];
    // Saved styles go through the same checks as project files.
    return list.slice(0, MAX_SAVED).flatMap((item) => {
      if (typeof item?.name !== "string") return [];
      const project = readProject({ ...serializeProject(store.project), theme: item.theme });
      return [{ name: item.name.slice(0, 30), theme: project.theme }];
    });
  } catch {
    return [];
  }
}

function writeSaved(list: SavedStyle[]) {
  try {
    localStorage.setItem(SAVED_KEY, JSON.stringify(list));
    return true;
  } catch {
    setStatus("Your browser didn't allow saving the style.");
    return false;
  }
}

export function setupStyle(editorMap: EditorMap) {
  const root = $("#style-panel");
  const theme = () => store.project.theme;
  let saved = readSaved();
  const zoomNow = () => editorMap.map.getZoom();

  const setTheme = (next: MapTheme) => {
    store.project.theme = next;
    draw();
    notify("look");
  };

  function draw() {
    renderStylePanel(root, theme(), store.project.video.view, saved, {
      choosePreset(id) {
        // The place-name language is a personal choice, so it carries over.
        const next = themeFromPreset(id);
        next.labels.language = theme().labels.language;
        setTheme(next);
      },
      chooseDetail(detail) {
        applyDetail(theme(), detail);
        draw();
        notify("look");
      },
      chooseSaved(index) {
        const style = saved[index];
        if (style) setTheme({ ...structuredClone(style.theme), preset: `saved:${style.name}` });
      },
      saveStyle() {
        const suggestion = PRESETS[theme().preset] ? `My ${PRESETS[theme().preset].label}` : "My style";
        const name = window.prompt("Name for this style:", suggestion)?.trim().slice(0, 30);
        if (!name) return;
        const list = [...saved.filter((style) => style.name !== name), { name, theme: structuredClone(theme()) }].slice(-MAX_SAVED);
        if (!writeSaved(list)) return;
        saved = list;
        theme().preset = `saved:${name}`;
        draw();
        setStatus(`Saved “${name}”. It's in the style list on this browser.`);
      },
      deleteSaved(index) {
        const [removed] = saved.splice(index, 1);
        writeSaved(saved);
        draw();
        if (removed) setStatus(`Deleted the style “${removed.name}”.`);
      },
      showLayer(id) {
        const [min] = LAYERS[id].zoomRange;
        const target = Math.max(min, theme().layers[id].minZoom) + 1.5;
        if (!theme().layers[id].show) {
          theme().layers[id].show = true;
          draw();
          notify("look");
        }
        editorMap.map.easeTo({ zoom: Math.min(17, target), duration: 900 });
      },
      reset() {
        const next = themeFromPreset(theme().preset, theme().detail);
        next.labels.language = theme().labels.language;
        setTheme(next);
      },
    });
    showMapZoom(root, zoomNow(), theme());
  }

  editorMap.map.on("zoom", () => showMapZoom(root, zoomNow(), theme()));

  /** After a fine-tuning input: keep focus (no redraw), just update the marks. */
  function changed() {
    showMapZoom(root, zoomNow(), theme());
    const customized = isCustomized(theme());
    const pill = root.querySelector("#customized");
    if (customized && !pill) root.querySelector(".detail-head")?.append(h("span", { class: "pill pill-soft", id: "customized" }, "Fine-tuned"));
    if (!customized) pill?.remove();
  }

  return { draw, changed };
}
