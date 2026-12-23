import { readStyle, readTheme, serializeStyle } from "../model/project";
import { notify, store } from "../model/store";
import { LAYERS, PRESETS, applyDetail, languageName, themeFromPreset, untilOf, withStreetMap } from "../model/themes";
import type { MapTheme } from "../model/types";
import { $, download, h, setStatus } from "../view/dom";
import type { EditorMap } from "../view/EditorMap";
import { isCustomized, VIEW3D_EVENT, renderStylePanel, showMapZoom, showStyleHints, type SavedStyle } from "../view/stylePanel";
import { decompress, linkTo } from "./links";

// The Map style tab: styles, detail level, fine-tuning and saved styles.
// Saved styles are kept in this browser, so they work across trips.

const SAVED_KEY = "waypoint-slop:styles";
const MAX_SAVED = 24;
const MAX_STYLE_BYTES = 200_000;
const LINK_PREFIX = "#style=";

function readSaved(): SavedStyle[] {
  try {
    const list = JSON.parse(localStorage.getItem(SAVED_KEY) ?? "[]");
    if (!Array.isArray(list)) return [];
    // Saved styles go through the same checks as project files.
    return list.slice(0, MAX_SAVED).flatMap((item) =>
      typeof item?.name === "string" && item.theme ? [{ name: item.name.slice(0, 30), theme: readTheme(item.theme) }] : []);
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

  /** A file-friendly name: "My Pop" → "my-pop". */
  const slug = (name: string) => name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "style";
  /** The current look's name: a saved style's, a built-in style's, or "My style". */
  const currentName = () => {
    const preset = theme().preset;
    if (preset.startsWith("saved:")) return preset.slice(6);
    return PRESETS[preset] ? (isCustomized(theme()) ? `My ${PRESETS[preset].label}` : PRESETS[preset].label) : "My style";
  };

  /** Adds a style to "my styles" (replacing one of the same name) and uses it. */
  function addAndApply(name: string, look: MapTheme) {
    const list = [...saved.filter((style) => style.name !== name), { name, theme: structuredClone(look) }].slice(-MAX_SAVED);
    if (writeSaved(list)) saved = list;
    setTheme({ ...structuredClone(look), preset: `saved:${name}` });
  }

  const styleJson = (name: string, look: MapTheme) => JSON.stringify(serializeStyle(name, look), null, 2);

  function exportStyle(index?: number) {
    const style = index === undefined ? { name: currentName(), theme: theme() } : saved[index];
    if (!style) return;
    download(new Blob([styleJson(style.name, style.theme)], { type: "application/json" }), `${slug(style.name)}.waypoint-style.json`);
    setStatus(`Exported “${style.name}”. Import it in the Map style tab on any device.`);
  }

  function importStyle() {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        if (file.size > MAX_STYLE_BYTES) throw new Error("Style files are small; this one is too big to be one.");
        const style = readStyle(JSON.parse(await file.text()));
        addAndApply(style.name, style.theme);
        setStatus(`Imported “${style.name}” and added it to your styles.`);
      } catch (error) {
        setStatus(error instanceof SyntaxError ? "This file is not valid JSON." : (error as Error).message);
      }
    });
    input.click();
  }

  async function shareStyle() {
    const name = currentName();
    try {
      const url = await linkTo("style", JSON.stringify(serializeStyle(name, theme())));
      if (navigator.share && navigator.maxTouchPoints > 0) await navigator.share({ title: `Map style: ${name}`, url });
      else {
        await navigator.clipboard.writeText(url);
        setStatus(`Link to “${name}” copied. Opening it adds the style to the other person's styles; their trip stays as it is.`);
      }
    } catch (error) {
      if ((error as Error).name === "AbortError") return;
      exportStyle();
    }
  }

  /** A style link: adds the style to "my styles" and uses it, then cleans the address. */
  async function openStyleFromLink() {
    if (!location.hash.startsWith(LINK_PREFIX)) return;
    try {
      const style = readStyle(JSON.parse(await decompress(location.hash.slice(LINK_PREFIX.length), MAX_STYLE_BYTES)));
      addAndApply(style.name, style.theme);
      setStatus(`Added the shared style “${style.name}” to your styles and applied it.`);
    } catch {
      setStatus("This link doesn't contain a valid map style. It may have been cut off.");
    }
    history.replaceState(null, "", location.pathname + location.search);
  }

  const setTheme = (next: MapTheme) => {
    store.project.theme = next;
    draw();
    notify("look");
  };

  function draw() {
    renderStylePanel(root, theme(), store.project.video, saved, {
      choosePreset(id) {
        // The place-name language is a personal choice, so it carries over.
        const next = themeFromPreset(id);
        next.labels.language = theme().labels.language;
        next.labels.lang = theme().labels.lang;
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
        addAndApply(name, theme());
        setStatus(`Saved “${name}”. It's in your styles on this browser; Export or Share to use it elsewhere.`);
      },
      exportStyle,
      importStyle,
      shareStyle,
      deleteSaved(index) {
        const [removed] = saved.splice(index, 1);
        writeSaved(saved);
        draw();
        if (removed) setStatus(`Deleted the style “${removed.name}”.`);
      },
      showLayer(id) {
        const [min] = LAYERS[id].zoomRange;
        const until = untilOf(theme().layers[id]);
        // The satellite pictures at their sharpest, right where the street map begins to show.
        const target = id === "satellite" ? until ?? 12 : Math.min(Math.max(min, theme().layers[id].minZoom) + 1.5, until ?? Infinity);
        if (!theme().layers[id].show) {
          theme().layers[id].show = true;
          draw();
          notify("look");
        }
        editorMap.map.easeTo({ zoom: Math.min(17, target), duration: 900 });
      },
      chooseStreetMap(id) {
        setTheme(withStreetMap(theme(), id));
        root.querySelector<HTMLElement>("#street-map")?.focus({ preventScroll: true });
      },
      showTerrain() {
        // Through the 3D section's own controls, so everything that depends on them follows.
        const { mode, terrain } = store.project.video.view3d;
        if (!terrain) root.querySelector<HTMLInputElement>('[data-bind="video.view3d.terrain"]')!.click();
        if (mode === "2d") root.querySelector<HTMLInputElement>('input[name="view3d"][value="tilt"]')!.click();
        // The button is gone now: the focus goes on to the style it belongs to.
        root.querySelector<HTMLElement>('.style-card[aria-checked="true"]')?.focus({ preventScroll: true });
        setStatus("3D terrain is on (3D view, below). Exports take several times longer with it.", true);
      },
      reset() {
        const next = themeFromPreset(theme().preset, theme().detail);
        next.labels.language = theme().labels.language;
        next.labels.lang = theme().labels.lang;
        setTheme(next);
      },
    });
    showMapZoom(root, zoomNow(), theme());
  }

  editorMap.map.on("zoom", () => showMapZoom(root, zoomNow(), theme()));

  /** After a fine-tuning input: keep focus (no redraw), just update the marks. */
  function changed() {
    showMapZoom(root, zoomNow(), theme());
    // The middle place-name choice is named after the chosen language.
    const translatedLabel = root.querySelector('input[name="language"][value="english"] + span');
    if (translatedLabel) translatedLabel.textContent = languageName(theme().labels.lang);
    const customized = isCustomized(theme());
    const pill = root.querySelector("#customized");
    if (customized && !pill) root.querySelector(".detail-head")?.append(h("span", { class: "pill pill-soft", id: "customized" }, "Fine-tuned"));
    if (!customized) pill?.remove();
  }

  const hints = () => showStyleHints(root, theme(), store.project.video);
  root.addEventListener("change", () => requestAnimationFrame(hints));
  document.addEventListener(VIEW3D_EVENT, hints);

  openStyleFromLink();
  window.addEventListener("hashchange", openStyleFromLink);
  return { draw, changed };
}
