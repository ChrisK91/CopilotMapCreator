import { CONTOUR_SPACINGS } from "../model/contours";
import { FADE_RANGE, HILL_LIGHTS, LABEL_LANGUAGES, LAYERS, LAYER_IDS, MAX_ZOOM, PRESETS, TOP_RANGE, goneFrom, isCustomized, languageName, swatchOf, themeFromPreset, untilOf, type Detail, type Imagery, type LayerId } from "../model/themes";
import { MAX_LOOKS, MAX_LOOK_OFFSET, MAX_LOOK_SECONDS } from "../model/looks";
import type { Easing, MapTheme, VideoSettings } from "../model/types";
import { EXAGGERATION_RANGE, HEIGHT_SMOOTHING, MAX_ARC, MAX_PITCH, TILT_PITCH, terrainOn, type View3DMode } from "../model/view3d";
import { curveChip } from "./curvePicker";
import { h } from "./dom";
import { startWords } from "./lookField";
import { icon } from "./icons";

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
  /** Puts another style's street map under the satellite pictures. */
  chooseStreetMap(id: string): void;
  /** Tilts the map and switches its 3D terrain on. */
  showTerrain(): void;
  /** Shows and changes another look of the video ("main": its own). */
  chooseLook(id: string): void;
  /** Adds a look: the menu of styles opens at the button. */
  addLook(button: HTMLElement): void;
  renameLook(): void;
  deleteLook(): void;
  /** Back to the chosen style and detail level, dropping fine-tuning. */
  reset(): void;
}

export interface SavedStyle {
  name: string;
  theme: MapTheme;
}

/** The looks of the video, its own first, and which of them the tab changes. */
export interface LookTabs {
  edited: string;
  list: { id: string; name: string; theme: MapTheme; where: string }[];
}

/**
 * Which look the tab changes, once the video has more than one. Everything under it belongs to that look, and what
 * they all share (place names, projection, 3D) only shows with the video's own.
 */
function lookBar({ edited, list }: LookTabs, video: VideoSettings, actions: StylePanelActions) {
  if (list.length < 2) return null;
  const now = list.find((look) => look.id === edited)!;
  const main = now === list[0];
  const change = video.lookChange;
  const value = h("span", { class: "more-value" });
  const seconds = h("input", { type: "range", min: 0, max: MAX_LOOK_SECONDS, step: 0.5, value: change.seconds, "data-bind": "video.lookChange.seconds", "aria-label": "Seconds a look takes to fade in" });
  const offset = h("input", { type: "range", min: -MAX_LOOK_OFFSET, max: MAX_LOOK_OFFSET, step: 0.5, value: change.offset, "data-bind": "video.lookChange.offset", "aria-label": "When a look starts to fade in" });
  const curve = h("input", { type: "hidden", value: change.curve, "data-bind": "video.lookChange.curve" });
  const [takes, starts] = [h("output", { class: "until-value" }), h("output", { class: "until-value" })];
  const show = () => {
    takes.textContent = Number(seconds.value) ? `${seconds.value} s` : "at once";
    const at = Number(offset.value);
    starts.textContent = `${at ? `${Math.abs(at)} s ` : ""}${startWords(at)}`;
    seconds.setAttribute("aria-valuetext", takes.textContent);
    offset.setAttribute("aria-valuetext", starts.textContent);
    value.textContent = `${takes.textContent}, ${starts.textContent}`;
  };
  for (const input of [seconds, offset]) for (const type of ["input", "bindsync"]) input.addEventListener(type, show);
  show();
  const chip = curveChip({
    label: "Curve of the fade", title: "How the map goes over from one look to the next",
    get: () => curve.value as Easing,
    set: (picked) => { curve.value = picked ?? "ease"; curve.dispatchEvent(new Event("change", { bubbles: true })); },
  });
  curve.addEventListener("bindsync", () => chip.sync());
  const fold = h("details", { class: "more", id: "look-change", open: lookChangeOpen },
    h("summary", {}, "Change between looks ", value),
    h("label", { class: "mini-field" }, h("span", {}, "Fades in ", takes), seconds),
    h("label", { class: "mini-field" }, h("span", {}, "Starts ", starts), offset),
    h("div", { class: "mini-field" }, "Curve", chip, curve),
    h("p", { class: "hint" }, "For every leg that has no change of its own."));
  fold.addEventListener("toggle", () => { lookChangeOpen = fold.open; });
  return h("div", { class: "look-bar" },
    h("h2", {}, "Look"),
    h("div", { class: "look-chips", role: "radiogroup", "aria-label": "Look to change" },
      ...list.map((look) => h("button", { type: "button", role: "radio", class: "look-chip", "aria-checked": String(look === now), "data-look": look.id, on: { click: () => actions.chooseLook(look.id) } },
        h("span", { class: "look-swatch", "aria-hidden": "true" }, thumbnail(look.theme)), h("span", {}, look === list[0] ? "Video" : look.name))),
      list.length <= MAX_LOOKS ? h("button", { type: "button", class: "look-chip look-add", title: "Add a look for legs or the ending", on: { click: (event: Event) => actions.addLook(event.currentTarget as HTMLElement) } }, h("span", {}, "＋ Look")) : null),
    h("p", { class: "hint", id: "look-hint", role: "status" }, main
      ? "You are changing the video's look. It shows wherever a leg or the ending has none of its own."
      : `You are changing “${now.name}”. ${now.where} Place names, text size, projection and 3D are the same in the whole video: change them with the video's look.`),
    main ? null : h("div", { class: "inline-form" },
      h("button", { type: "button", class: "button button-small button-ghost", on: { click: actions.renameLook } }, "Rename"),
      h("button", { type: "button", class: "button button-small button-ghost", on: { click: actions.deleteLook } }, icon("delete", 16), "Delete look")),
    fold);
}
let lookChangeOpen = false;

const pct = (zoom: number) => `${(zoom / MAX_ZOOM) * 100}%`;

/** Fields, woods and a snowy ridge: satellite pictures in a thumbnail, drawn so that a gallery loads nothing. */
const PICTURES = `<path d="M0 0H120V30C98 24 84 38 62 30 40 22 22 34 0 26Z" fill="#23361f"/>
    <path d="M96 52l16-5 6 12-15 6ZM70 58l13-3 4 11-14 4Z" fill="#6d7a45"/><path d="M50 50l14-4 5 9-15 5ZM24 38l12-3 3 8-12 3Z" fill="#55683a"/>
    <path d="M4 14 16 5 26 12 38 3 50 13 40 11 36 17 26 16 18 12Z" fill="#dfe3e0"/><path d="M4 14 18 12 26 16 36 17 50 13 38 23 22 21Z" fill="#7d705b"/>`;

/** A tiny map drawn from a look's colors: land, sea, park, town, roads, rail, a border and a route. */
export function thumbnail(theme: MapTheme) {
  const c = swatchOf(theme);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 120 72");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = `
    <rect width="120" height="72" fill="${c.land}"/>
    ${c.heights ? `<path d="M0 0 H92 C86 30 64 44 40 36 C24 32 12 40 0 38Z" fill="${c.heights.hills}"/>
    <path d="M10 0 H80 C70 22 50 28 34 20 C24 14 16 16 10 0Z" fill="${c.heights.mountains}"/><path d="M22 0 H50 C44 12 30 12 22 0Z" fill="${c.heights.summits}"/>` : ""}
    ${c.pictures ? PICTURES : ""}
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

function gallery(theme: MapTheme, saved: SavedStyle[], actions: StylePanelActions) {
  const card = (key: string, look: MapTheme, name: string, use: string, selected: boolean, onClick: () => void, onDelete?: () => void, onExport?: () => void) =>
    h("div", { class: "style-card-wrap" },
      h("button", { type: "button", class: "style-card", role: "radio", "aria-checked": String(selected), "data-style": key, on: { click: onClick } },
        thumbnail(look),
        h("span", { class: "style-name" }, name),
        h("span", { class: "style-use" }, use)),
      onDelete ? h("button", { type: "button", class: "icon-button style-delete", title: `Delete ${name}`, "aria-label": `Delete saved style ${name}`, on: { click: onDelete } }, icon("delete", 18)) : null,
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
  const until = h("input", {
    type: "range", min: min + 1, max: MAX_ZOOM, step: 0.5, value: setting.until ?? MAX_ZOOM, "data-bind": bind("until"), "data-end": "none",
    class: "until-zoom", "aria-label": setting.imagery ? "Street map from zoom" : `${info.label} until zoom`,
    title: setting.imagery ? "Drag to choose from which zoom the street map takes over; at the far end it never does" : "Drag to choose from which zoom it fades out again",
  });
  const untilValue = h("output", { class: "until-value" });
  const imagery = setting.imagery && imageryFields(theme, setting.imagery, bind("imagery"), () => paintRuler(), actions);
  const paintRuler = () => {
    wrap.style.setProperty("--from", pct(Number(ruler.value)));
    const now = { ...setting, ...(imagery ? { imagery: { ...setting.imagery!, fade: imagery.fade() } } : {}), minZoom: Number(ruler.value), until: until.value === until.max ? null : Number(until.value) };
    const end = untilOf(now);
    wrap.style.setProperty("--until", pct(Math.min(MAX_ZOOM, goneFrom(now) ?? MAX_ZOOM)));
    untilValue.textContent = end === undefined ? (setting.imagery ? "never" : "always") : `z${end}`;
    until.setAttribute("aria-valuetext", untilValue.textContent);
    value.textContent = `z${ruler.value}`;
  };
  for (const input of [ruler, until]) for (const type of ["input", "bindsync"]) input.addEventListener(type, paintRuler);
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
    h("input", { type: "color", class: "layer-color", value: setting.color, "data-bind": bind("color"), "aria-label": `${info.label} color${info.colorLabel ? ` (${info.colorLabel})` : ""}` }),
    wrap,
    moreButton,
    h("div", { class: "layer-more-body", id: `more-${id}`, hidden: !openRows.has(id) },
        h("label", { class: "mini-field" }, "Strength",
          h("input", { type: "range", min: 0.1, max: 1, step: 0.05, value: setting.opacity, "data-bind": bind("opacity") })),
        h("label", { class: "mini-field" }, h("span", {}, setting.imagery ? "Street map from " : "Until zoom ", untilValue), until),
        ...Object.entries(setting.colors ?? {}).map(([key, color]) => h("label", { class: "mini-field" }, key,
          h("input", { type: "color", class: "layer-color", value: color, "data-bind": bind(`colors.${key}`) }))),
        setting.top ? topField(setting.top, bind("top")) : null,
        setting.light ? h("label", { class: "mini-field" }, "Light",
          h("select", { "data-bind": bind("light"), "aria-label": `${info.label} light` },
            ...Object.entries(HILL_LIGHTS).map(([key, name]) => h("option", { value: key, selected: setting.light === key }, name)))) : null,
        setting.spacing ? h("label", { class: "mini-field" }, "Spacing",
          h("select", { "data-bind": bind("spacing"), "aria-label": `${info.label} spacing` },
            ...Object.entries(CONTOUR_SPACINGS).map(([key, name]) => h("option", { value: key, selected: setting.spacing === key }, name)))) : null,
        ...(imagery?.fields ?? []),
        h("button", { type: "button", class: "button button-small button-ghost", on: { click: () => actions.showLayer(id) } }, icon("my_location", 16), "Zoom map here"),
        info.hint ? h("span", { class: "hint" }, info.hint) : null));
}

/** How the satellite pictures give way to the street map, what stays visible on them and what lies under them. */
function imageryFields(theme: MapTheme, imagery: Imagery, bind: string, changed: () => void, actions: StylePanelActions) {
  const levels = h("output", { class: "until-value" });
  const fade = h("input", { type: "range", min: FADE_RANGE[0], max: FADE_RANGE[1], step: 0.25, value: imagery.fade, "data-bind": `${bind}.fade`, "aria-label": "Fade length (zoom levels)" });
  const show = () => {
    levels.textContent = `${fade.value} ${Number(fade.value) === 1 ? "level" : "levels"}`;
    fade.setAttribute("aria-valuetext", levels.textContent);
  };
  for (const type of ["input", "bindsync"]) fade.addEventListener(type, () => { show(); changed(); });
  show();
  const curve = h("input", { type: "hidden", value: imagery.curve, "data-bind": `${bind}.curve` });
  const chip = curveChip({
    label: "Fade curve", title: "How the pictures give way to the street map while the camera zooms",
    get: () => curve.value as Easing,
    set: (picked) => { curve.value = picked ?? "ease"; curve.dispatchEvent(new Event("change", { bubbles: true })); },
  });
  curve.addEventListener("bindsync", () => chip.sync());
  const own = theme.preset === "satellite" ? "satellite" : null;
  const names = [...(imagery.under ? [] : [["", "The style's own"]]), ...Object.entries(PRESETS).map(([id, preset]) => [id, id === "satellite" ? "Matching" : preset.label])];
  names.sort(([a], [b]) => Number(b === own) - Number(a === own));
  const onTop = (key: "roads" | "borders", label: string, title: string) => h("label", { class: "switch", title },
    h("input", { type: "checkbox", checked: imagery[key], "data-bind": `${bind}.${key}` }), h("span", {}, label));
  return { fade: () => Number(fade.value), fields: [
    h("label", { class: "mini-field" }, h("span", {}, "Fade over ", levels), fade),
    h("div", { class: "mini-field" }, "Fade curve", chip, curve),
    h("label", { class: "mini-field" }, "Street map style",
      h("select", { id: "street-map", on: { change: (event) => actions.chooseStreetMap((event.target as HTMLSelectElement).value) } },
        ...names.map(([id, name]) => h("option", { value: id, selected: imagery.under === id }, name)))),
    h("div", { class: "switches" }, onTop("borders", "Borders on top", "Countries and regions"), onTop("roads", "Roads on top", "Roads, railways, ferries and paths")),
  ] };
}

/** From which height the ground has the summits' color. */
function topField(top: number, bind: string) {
  const [min, max] = TOP_RANGE;
  const output = h("output", { class: "until-value" });
  const input = h("input", { type: "range", min, max, step: 100, value: top, "data-bind": bind, "aria-label": "Summits from (metres)" });
  const show = () => {
    output.textContent = `${input.value} m`;
    input.setAttribute("aria-valuetext", output.textContent);
  };
  for (const type of ["input", "bindsync"]) input.addEventListener(type, show);
  show();
  return h("label", { class: "mini-field" }, h("span", {}, "Summits from ", output), input);
}
/** Rows whose extra settings are open (kept across redraws). */
const openRows = new Set<LayerId>();

export function renderStylePanel(root: HTMLElement, theme: MapTheme, video: VideoSettings, saved: SavedStyle[], actions: StylePanelActions, looks: LookTabs) {
  const main = looks.edited === looks.list[0].id;
  const view = video.view;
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
      !main ? null : h("label", { class: "field field-row" }, h("span", { class: "field-label" }, "Text size"),
        h("input", { type: "range", min: 0.8, max: 1.5, step: 0.05, value: theme.labels.size, "data-bind": "theme.labels.size" }))),
    h("div", { class: "layer-group" },
      h("h3", {}, "Route"),
      h("div", { class: "switches" },
        h("label", { class: "switch" }, h("input", { type: "checkbox", checked: theme.effects.glow, "data-bind": "theme.effects.glow" }), h("span", {}, "Glow")),
        h("label", { class: "switch" }, h("input", { type: "checkbox", checked: theme.effects.casing, "data-bind": "theme.effects.casing" }), h("span", {}, "Outline")),
        !main ? null : h("label", { class: "switch" }, h("input", { type: "checkbox", checked: theme.effects.routeOnTop, "data-bind": "theme.effects.routeOnTop" }), h("span", {}, "Route over place names"))),
      !main ? null : h("p", { class: "hint" }, "Layer order: by default the map's place names lie over the route, so towns stay readable. Switch it on to keep the route unbroken.")),
    h("div", { class: "inline-form" },
      h("button", { type: "button", class: "button button-small", on: { click: actions.saveStyle } }, "☆ Save as my style"),
      customized ? h("button", { type: "button", class: "button button-small button-ghost", on: { click: actions.reset } }, "↺ Back to the style") : null));
  fineTune.addEventListener("toggle", () => { fineTuneOpen = fineTune.open; });
  // The toggle event comes later than the click: a redraw in between would shut the fold again.
  fineTune.querySelector("summary")?.addEventListener("click", () => { fineTuneOpen = !fineTune.open; });

  const nodes = [
    lookBar(looks, video, actions),
    h("h2", {}, "Style"),
    gallery(theme, saved, actions),
    h("p", { class: "hint", id: "terrain-hint" }, "Mountains can also stand up from the map. ",
      h("button", { type: "button", class: "link-button", on: { click: actions.showTerrain } }, "Show them in 3D")),
    h("p", { class: "hint", id: "satellite-hint" }, "Satellite pictures from 2016, from a free service with limits: when it is busy, some may be missing and the street map shows instead. It also takes over close up."),
    h("div", { class: "detail-head" },
      h("h2", {}, "Detail"),
      customized ? h("span", { class: "pill pill-soft", id: "customized" }, "Fine-tuned") : null),
    h("div", { class: "segmented", role: "radiogroup", "aria-label": "Detail" },
      detail("minimal", "Minimal", "Coastlines, borders and big names only. The route stands out most."),
      detail("balanced", "Balanced", "Rivers, parks, main roads and towns."),
      detail("detailed", "Detailed", "Everything, including glaciers, ferries, small roads, peaks, stations, districts and streets when zoomed in.")),
    ...(main ? [
    h("h2", {}, "Place names"),
    h("div", { class: "segmented", role: "radiogroup", "aria-label": "Place names" },
      ...([["local", "Local"], ["english", languageName(theme.labels.lang)], ["both", "Both"]] as const).map(([value, label]) =>
        h("label", {}, h("input", { type: "radio", name: "language", value, checked: theme.labels.language === value, "data-bind": "theme.labels.language" }), h("span", {}, label)))),
    h("label", { class: "field field-row label-lang" }, h("span", { class: "field-label" }, "Translate to"),
      h("select", { "data-bind": "theme.labels.lang", "aria-label": "Language of translated place names" },
        ...LABEL_LANGUAGES.map(([code, name]) => h("option", { value: code, selected: theme.labels.lang === code }, name)))),
    h("p", { class: "hint" }, "Local: names as written there (Wien). Translated: in the language you pick (Vienna, Wien, Vienne…), the local name where there is no translation. Both: local and translated."),
    h("h2", {}, "Projection"),
    h("div", { class: "segmented", role: "radiogroup", "aria-label": "Projection" },
      h("label", {}, h("input", { type: "radio", name: "view", value: "flat", checked: view === "flat", "data-bind": "video.view" }), h("span", {}, "Flat map")),
      h("label", {}, h("input", { type: "radio", name: "view", value: "globe", checked: view === "globe", "data-bind": "video.view" }), h("span", {}, "Globe"))),
    view3dSection(video)] : []),
    fineTune,
  ];
  root.replaceChildren(...nodes.filter((node) => node !== null));
  showStyleHints(root, theme, video);
}

/** What only some looks need to say. 3D terrain is no part of a style, so one that colors by height only offers it, while the flat map lies there without it. */
export function showStyleHints(root: HTMLElement, theme: MapTheme, video: VideoSettings) {
  root.querySelector<HTMLElement>("#satellite-hint")!.hidden = !theme.layers.satellite.show;
  root.querySelector<HTMLElement>("#terrain-hint")!.hidden = !root.querySelector(".view3d") || !theme.layers.heightColors.show || video.view === "globe" || terrainOn(video);
}

let view3dOpen = false;
/** Sent on `document` when the 3D settings change from outside the section. */
export const VIEW3D_EVENT = "view3dchange";
const MODE_NAMES: Record<View3DMode, string> = { "2d": "2D", tilt: "Tilted", free: "Free 3D" };

/**
 * "3D view": an extra in three steps. Only the controls of the chosen step show, so the
 * flat map stays as simple as before. Inputs are bound to `video.view3d` like other settings.
 */
function view3dSection(video: VideoSettings) {
  const v = video.view3d;
  const slider = (key: "pitch" | "bearing" | "exaggeration", label: string, min: number, max: number, step: number, unit: string) => {
    const output = h("output", { class: "slider-value" });
    const input = h("input", { type: "range", min, max, step, value: v[key], "data-bind": `video.view3d.${key}`, "aria-label": label });
    const show = () => { output.textContent = `${Number(input.value)}${unit}`; };
    input.addEventListener("input", show);
    show();
    return h("label", { class: "field field-row slider-row", "data-show": key === "exaggeration" ? "terrain" : "free", "data-unit": unit }, h("span", { class: "field-label" }, label), input, output);
  };
  const pill = h("span", { class: "pill pill-soft" });
  // Planes fly in an arc as high as a share of the flight's length.
  const arcOutput = h("output", { class: "slider-value" });
  const arcInput = h("input", { type: "range", min: 0, max: MAX_ARC, step: 0.01, value: v.arc, "data-bind": "video.view3d.arc", "aria-label": "Flight arc" });
  const showArc = () => { const value = Number(arcInput.value); arcOutput.textContent = value ? `${Math.round(value * 100)} %` : "Flat"; };
  arcInput.addEventListener("input", showArc);
  showArc();
  const arcSlider = h("label", { class: "field field-row slider-row arc-row", "data-show": "3d" }, h("span", { class: "field-label" }, "Flight arc"), arcInput, arcOutput);
  const section = h("details", { class: "more more-section view3d", open: view3dOpen },
    h("summary", {}, "3D view ", pill),
    h("div", { class: "segmented", role: "radiogroup", "aria-label": "3D view" },
      ...(["2d", "tilt", "free"] as const).map((mode) => h("label", {},
        h("input", { type: "radio", name: "view3d", value: mode, checked: v.mode === mode, "data-bind": "video.view3d.mode" }),
        h("span", {}, MODE_NAMES[mode])))),
    h("p", { class: "hint", "data-show": "2d" }, "Flat and north up, like a paper map."),
    h("p", { class: "hint", "data-show": "tilt" }, `Leans the map back by ${TILT_PITCH}°, north up. Pan and zoom as usual.`),
    h("p", { class: "hint", "data-show": "free" }, "Tilt and turn with the sliders or on the map (two fingers, the compass, Shift + arrows). Opening and ending tilt less."),
    slider("pitch", "Tilt", 0, MAX_PITCH, 1, "°"),
    h("div", { class: "segmented segmented-small", role: "radiogroup", "aria-label": "Camera turn", "data-show": "free" },
      ...([["fixed", "Fixed turn"], ["route", "Turn with the route"]] as const).map(([value, label]) => h("label", {},
        h("input", { type: "radio", name: "view3d-turn", value, checked: v.turn === value, "data-bind": "video.view3d.turn" }),
        h("span", {}, label)))),
    slider("bearing", "Turn", -180, 180, 1, "°"),
    h("p", { class: "hint", "data-show": "route" }, "Faces the way the marker travels. Turn sets the opening, ending, whole-leg and fixed views; a leg can have its own angle."),
    h("div", { class: "switches", "data-show": "3d" },
      h("label", { class: "switch" }, h("input", { type: "checkbox", checked: v.terrain, "data-bind": "video.view3d.terrain" }), h("span", {}, "Terrain")),
      h("label", { class: "switch" }, h("input", { type: "checkbox", checked: v.buildings, "data-bind": "video.view3d.buildings" }), h("span", {}, "3D buildings"))),
    slider("exaggeration", "Height", EXAGGERATION_RANGE[0], EXAGGERATION_RANGE[1], 0.1, "×"),
    h("div", { class: "field field-row", "data-show": "terrain" }, h("span", { class: "field-label", id: "height-smoothing-label" }, "Camera height"),
      h("div", { class: "segmented segmented-small", role: "radiogroup", "aria-labelledby": "height-smoothing-label" },
        ...HEIGHT_SMOOTHING.map(([value, label]) => h("label", {},
          h("input", { type: "radio", name: "view3d-smoothing", value, checked: v.smoothing === value, "data-bind": "video.view3d.smoothing", "data-type": "number" }),
          h("span", {}, label))))),
    h("p", { class: "hint", "data-show": "terrain" }, "Smooth and Smoother glide over ridges and valleys; Ground follows every bump."),
    arcSlider,
    h("p", { class: "hint", "data-show": "globe-terrain" }, "Terrain shows on the flat map only, not on the globe."),
    h("p", { class: "hint", "data-show": "3d" }, "Flight arc: how high planes fly (Flat: on the ground). Terrain and buildings make exports slower, especially on phones."));
  // Shows the controls of the chosen step (after the form binding has stored the change).
  const update = () => {
    const mode = video.view3d.mode;
    showArc();
    section.querySelectorAll<HTMLElement>(".slider-row:not(.arc-row)").forEach((row) => {
      const input = row.querySelector("input")!;
      row.querySelector("output")!.textContent = `${Number(input.value)}${row.dataset.unit}`;
    });
    pill.textContent = MODE_NAMES[mode];
    section.querySelectorAll<HTMLElement>("[data-show]").forEach((element) => {
      const key = element.dataset.show;
      element.hidden = !(key === mode
        || (key === "3d" && mode !== "2d")
        || (key === "route" && mode === "free" && video.view3d.turn === "route")
        || (key === "terrain" && mode !== "2d" && video.view3d.terrain && video.view !== "globe")
        || (key === "globe-terrain" && mode !== "2d" && video.view3d.terrain && video.view === "globe"));
    });
  };
  section.addEventListener("change", () => requestAnimationFrame(update));
  section.addEventListener("toggle", () => { view3dOpen = section.open; });
  // Angle changed on the map, or flat/globe switched: refresh (and stop listening once replaced).
  const onOutside = () => (section.isConnected ? requestAnimationFrame(update) : document.removeEventListener(VIEW3D_EVENT, onOutside));
  document.addEventListener(VIEW3D_EVENT, onOutside);
  update();
  return section;
}

let fineTuneOpen = false;

/** Marks rulers and dims layers that are not visible at the map's current zoom. */
export function showMapZoom(root: HTMLElement, zoom: number, theme: MapTheme) {
  root.style.setProperty("--map-zoom", pct(Math.min(MAX_ZOOM, zoom)));
  root.querySelectorAll<HTMLElement>("[data-layer]").forEach((row) => {
    const id = row.dataset.layer as LayerId;
    const layer = theme.layers[id];
    const gone = goneFrom(layer);
    row.classList.toggle("is-hidden-here", !layer.show || zoom < layer.minZoom || (gone !== undefined && zoom > gone));
  });
}
