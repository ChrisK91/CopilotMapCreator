import { LAYERS, LAYER_IDS, PRESETS, swatchOf, themeFromPreset, type Detail, type LayerId } from "../model/themes";
import type { MapTheme } from "../model/types";
import { h } from "./dom";

// The Map style tab. Up top: a gallery of styles, a detail level and the label language, enough
// for most people. Below, folded away: every layer with its switch, color, strength and a zoom
// ruler that shows from which zoom it appears and where the map is right now.
// Inputs use data-bind, so changes go straight into the project and the map redraws.

export interface StylePanelActions {
  choosePreset(id: string): void;
  chooseDetail(detail: Detail): void;
  /** Applies a saved style. */
  chooseSaved(index: number): void;
  saveStyle(): void;
  deleteSaved(index: number): void;
  /** Downloads the current look (no index) or a saved style as a style file. */
  exportStyle(index?: number): void;
  importStyle(): void;
  /** Shares a link that adds the current look to the receiver's styles. */
  shareStyle(): void;
  /** Zooms the editor map to where a layer is fully visible. */
  showLayer(id: LayerId): void;
  /** Back to the chosen style and detail level, dropping fine-tuning. */
  reset(): void;
}

export interface SavedStyle {
  name: string;
  theme: MapTheme;
}

const MAX_ZOOM = 18;
const pct = (zoom: number) => `${(zoom / MAX_ZOOM) * 100}%`;

/** A tiny map drawn from a look's colors: land, sea, park, town, roads, rail, a border and a route. */
function thumbnail(theme: MapTheme) {
  const c = swatchOf(theme);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 120 72");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = `
    <rect width="120" height="72" fill="${c.land}"/>
    <path d="M0 50 C18 44 26 58 44 72 L0 72Z M84 0 C80 14 96 22 120 20 L120 0Z" fill="${c.water}"/>
    <path d="M58 8 C70 4 78 14 72 22 C66 30 52 24 58 8Z" fill="${c.park}"/>
    <rect x="76" y="40" width="18" height="12" rx="3" fill="${c.urban}"/>
    <path d="M0 30 L46 34 L120 46" stroke="${c.road}" stroke-width="2.4" fill="none"/>
    <path d="M30 0 L52 40 L64 72" stroke="${c.rail}" stroke-width="1.6" fill="none" stroke-dasharray="4 2"/>
    <path d="M100 72 L90 30 L104 0" stroke="${c.border}" stroke-width="1" fill="none" stroke-dasharray="3 2"/>
    ${c.glow ? `<path d="M14 58 C34 40 60 50 84 46" stroke="#e4572e" stroke-width="9" opacity="0.35" fill="none" stroke-linecap="round"/>` : ""}
    <path d="M14 58 C34 40 60 50 84 46" stroke="#e4572e" stroke-width="3.4" fill="none" stroke-linecap="round"/>
    <circle cx="14" cy="58" r="3.4" fill="#fff" stroke="${c.label}" stroke-width="1.6"/>
    <circle cx="84" cy="46" r="3.4" fill="#fff" stroke="${c.label}" stroke-width="1.6"/>
    <rect x="22" y="14" width="22" height="4" rx="2" fill="${c.label}" opacity="0.75"/>`;
  return svg;
}

/** Whether the look still matches its style and detail level exactly. */
export function isCustomized(theme: MapTheme): boolean {
  if (!PRESETS[theme.preset]) return false;
  const base = themeFromPreset(theme.preset, theme.detail);
  base.labels.language = theme.labels.language;
  return JSON.stringify({ ...base, preset: 0 }) !== JSON.stringify({ ...theme, preset: 0 });
}

function gallery(theme: MapTheme, saved: SavedStyle[], actions: StylePanelActions) {
  const card = (key: string, look: MapTheme, name: string, use: string, selected: boolean, onClick: () => void, onDelete?: () => void, onExport?: () => void) =>
    h("div", { class: "style-card-wrap" },
      h("button", { type: "button", class: "style-card", role: "radio", "aria-checked": String(selected), "data-style": key, on: { click: onClick } },
        thumbnail(look),
        h("span", { class: "style-name" }, name),
        h("span", { class: "style-use" }, use)),
      onDelete ? h("button", { type: "button", class: "icon-button style-delete", title: `Delete ${name}`, "aria-label": `Delete saved style ${name}`, on: { click: onDelete } }, "×") : null,
      onExport ? h("button", { type: "button", class: "icon-button style-export", title: `Export ${name} as a file`, "aria-label": `Export saved style ${name}`, on: { click: onExport } }, "↓") : null);
  const presets = Object.entries(PRESETS).map(([id, preset]) =>
    card(id, themeFromPreset(id), preset.label, preset.use, theme.preset === id, () => actions.choosePreset(id)));
  const mine = saved.map((style, i) =>
    card(`saved-${i}`, style.theme, style.name, "My style", theme.preset === `saved:${style.name}`, () => actions.chooseSaved(i), () => actions.deleteSaved(i), () => actions.exportStyle(i)));
  return h("div", {},
    h("div", { class: "style-gallery", role: "radiogroup", "aria-label": "Map style" }, ...presets, ...mine),
    h("div", { class: "style-actions" },
      h("button", { type: "button", class: "button button-small button-ghost", title: "Add a style from a .waypoint-style.json file", on: { click: actions.importStyle } }, "↑ Import style"),
      h("button", { type: "button", class: "button button-small button-ghost", title: "Download this look as a style file", on: { click: () => actions.exportStyle() } }, "↓ Export"),
      h("button", { type: "button", class: "button button-small button-ghost", title: "Copy a link that adds this look to someone else's styles", on: { click: actions.shareStyle } }, "🔗 Share style")));
}

/** One layer: switch, color, the zoom ruler (its slider sets "from zoom") and more settings. */
function layerRow(theme: MapTheme, id: LayerId, actions: StylePanelActions) {
  const info = LAYERS[id];
  const setting = theme.layers[id];
  const [min, max] = info.zoomRange;
  const bind = (key: string) => `theme.layers.${id}.${key}`;
  const ruler = h("input", {
    type: "range", class: "zoom-ruler", min, max, step: 0.5, value: setting.minZoom, "data-bind": bind("minZoom"),
    "aria-label": `${info.label} from zoom`, title: "Drag to choose from which zoom it appears",
  });
  // All rulers share one 0–18 scale; the slider covers only this layer's allowed range.
  ruler.style.left = pct(min);
  ruler.style.width = pct(max - min);
  const wrap = h("div", { class: "ruler-wrap" }, h("span", { class: "ruler-band" }), ruler, h("span", { class: "zoom-now", "aria-hidden": "true" }));
  // The band shows where the layer is visible: from "from zoom" up, or until it gives way.
  const value = h("span", { class: "zoom-value" });
  const paintRuler = () => {
    wrap.style.setProperty("--from", pct(Number(ruler.value)));
    wrap.style.setProperty("--until", pct(info.until ? info.until + 1 : MAX_ZOOM));
    value.textContent = `z${ruler.value}`;
  };
  ruler.addEventListener("input", paintRuler);
  paintRuler();
  const moreButton = h("button", {
    type: "button", class: "layer-more", "aria-expanded": String(openRows.has(id)), "aria-controls": `more-${id}`, "aria-label": `More for ${info.label}`,
    on: { click: () => {
      const open = !openRows.has(id);
      if (open) openRows.add(id); else openRows.delete(id);
      moreButton.setAttribute("aria-expanded", String(open));
      (moreButton.parentElement!.querySelector(".layer-more-body") as HTMLElement).hidden = !open;
    } },
  }, value);
  return h("li", { class: "layer-row", "data-layer": id, style: `--layer-from: ${setting.minZoom}` },
    h("label", { class: "layer-toggle" },
      h("input", { type: "checkbox", checked: setting.show, "data-bind": bind("show") }),
      h("span", {}, info.label)),
    h("input", { type: "color", class: "layer-color", value: setting.color, "data-bind": bind("color"), "aria-label": `${info.label} color` }),
    wrap,
    moreButton,
    h("div", { class: "layer-more-body", id: `more-${id}`, hidden: !openRows.has(id) },
        h("label", { class: "mini-field" }, "Strength",
          h("input", { type: "range", min: 0.1, max: 1, step: 0.05, value: setting.opacity, "data-bind": bind("opacity") })),
        h("button", { type: "button", class: "button button-small button-ghost", on: { click: () => actions.showLayer(id) } }, "⌖ Zoom map here"),
        info.hint ? h("span", { class: "hint" }, info.hint) : null));
}
/** Rows whose extra settings are open (kept across redraws). */
const openRows = new Set<LayerId>();

export function renderStylePanel(root: HTMLElement, theme: MapTheme, view: "flat" | "globe", saved: SavedStyle[], actions: StylePanelActions) {
  const customized = isCustomized(theme);
  const groups = new Map<string, LayerId[]>();
  for (const id of LAYER_IDS) groups.set(LAYERS[id].group, [...(groups.get(LAYERS[id].group) ?? []), id]);
  const detail = (value: Detail, label: string, hint: string) => h("label", { title: hint },
    h("input", { type: "radio", name: "detail", value, checked: theme.detail === value, on: { change: () => actions.chooseDetail(value) } }),
    h("span", {}, label));

  const fineTune = h("details", { class: "more more-section fine-tune", id: "fine-tune", open: fineTuneOpen },
    h("summary", {}, "Fine-tune every layer"),
    h("p", { class: "hint" }, "Switch layers on or off, pick their colors, and drag a ruler to choose from which zoom level they appear. The line on each ruler is the map's zoom right now."),
    h("div", { class: "layer-row ruler-head", "aria-hidden": "true" },
      h("span", { class: "ruler-head-label" }, "Layer"), h("span", {}, ""),
      h("div", { class: "ruler-scale" }, ...[0, 3, 6, 9, 12, 15, 18].map((zoom) => h("span", { style: `left: ${pct(zoom)}` }, String(zoom)))),
      h("span", { class: "ruler-head-label" }, "zoom")),
    ...[...groups].map(([group, ids]) => h("div", { class: "layer-group" },
      h("h3", {}, group),
      h("ul", { class: "layer-list" }, ...ids.map((id) => layerRow(theme, id, actions))))),
    h("div", { class: "layer-group" },
      h("h3", {}, "Base & text"),
      h("div", { class: "colors" },
        h("label", { class: "color" }, h("input", { type: "color", value: theme.land, "data-bind": "theme.land" }), h("span", {}, "Land")),
        h("label", { class: "color" }, h("input", { type: "color", value: theme.space, "data-bind": "theme.space" }), h("span", {}, "Space (globe)"))),
      h("label", { class: "field field-row" }, h("span", { class: "field-label" }, "Text size"),
        h("input", { type: "range", min: 0.8, max: 1.5, step: 0.05, value: theme.labels.size, "data-bind": "theme.labels.size" }))),
    h("div", { class: "layer-group" },
      h("h3", {}, "Route"),
      h("div", { class: "switches" },
        h("label", { class: "switch" }, h("input", { type: "checkbox", checked: theme.effects.glow, "data-bind": "theme.effects.glow" }), h("span", {}, "Glow")),
        h("label", { class: "switch" }, h("input", { type: "checkbox", checked: theme.effects.casing, "data-bind": "theme.effects.casing" }), h("span", {}, "Outline")))),
    h("div", { class: "inline-form" },
      h("button", { type: "button", class: "button button-small", on: { click: actions.saveStyle } }, "☆ Save as my style"),
      customized ? h("button", { type: "button", class: "button button-small button-ghost", on: { click: actions.reset } }, "↺ Back to the style") : null));
  fineTune.addEventListener("toggle", () => { fineTuneOpen = fineTune.open; });

  root.replaceChildren(
    h("h2", {}, "Style"),
    gallery(theme, saved, actions),
    h("div", { class: "detail-head" },
      h("h2", {}, "Detail"),
      customized ? h("span", { class: "pill pill-soft", id: "customized" }, "Fine-tuned") : null),
    h("div", { class: "segmented", role: "radiogroup", "aria-label": "Detail" },
      detail("minimal", "Minimal", "Coastlines, borders and big names only. The route stands out most."),
      detail("balanced", "Balanced", "Rivers, parks, main roads and towns."),
      detail("detailed", "Detailed", "Everything, including small roads, stations, districts and streets when zoomed in.")),
    h("h2", {}, "Place names"),
    h("div", { class: "segmented", role: "radiogroup", "aria-label": "Place names" },
      ...([["local", "Local (Wien)"], ["english", "English (Vienna)"], ["both", "Both"]] as const).map(([value, label]) =>
        h("label", {}, h("input", { type: "radio", name: "language", value, checked: theme.labels.language === value, "data-bind": "theme.labels.language" }), h("span", {}, label)))),
    h("h2", {}, "Projection"),
    h("div", { class: "segmented", role: "radiogroup", "aria-label": "Projection" },
      h("label", {}, h("input", { type: "radio", name: "view", value: "flat", checked: view === "flat", "data-bind": "video.view" }), h("span", {}, "Flat map")),
      h("label", {}, h("input", { type: "radio", name: "view", value: "globe", checked: view === "globe", "data-bind": "video.view" }), h("span", {}, "Globe"))),
    fineTune,
  );
}

let fineTuneOpen = false;

/** Marks rulers and dims layers that are not visible at the map's current zoom. */
export function showMapZoom(root: HTMLElement, zoom: number, theme: MapTheme) {
  root.style.setProperty("--map-zoom", pct(Math.min(MAX_ZOOM, zoom)));
  root.querySelectorAll<HTMLElement>("[data-layer]").forEach((row) => {
    const id = row.dataset.layer as LayerId;
    const layer = theme.layers[id];
    const until = LAYERS[id].until;
    row.classList.toggle("is-hidden-here", !layer.show || zoom < layer.minZoom || (until !== undefined && zoom > until + 1));
  });
}
