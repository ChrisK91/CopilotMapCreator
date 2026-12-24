import { addLook, isAutoName, isUsed, lookById, lookChangeOf, MAIN_LOOK, MAX_LOOKS, MAX_LOOK_OFFSET, MAX_LOOK_SECONDS, type HiddenLook } from "../model/looks";
import { nameOf, PRESETS, themeFromPreset } from "../model/themes";
import type { Leg, LookChange, LookMoment, MapTheme, Project } from "../model/types";
import { CURVE_INFO, curveChip } from "./curvePicker";
import { $, h, setStatus, stepper } from "./dom";
import { icon } from "./icons";
import { playhead } from "../model/playhead";
import { firstTime } from "./tips";

// "Map look": the choice of a look for a leg, a moment, the night or the ending, and how the map goes over to it. A style that is
// picked here becomes a look of the video (the same one is used again); Map style then shows it for fine-tuning.

/** What the choices need from the editor. */
export interface LookActions {
  project(): Project;
  /** The styles saved in this browser. */
  savedStyles(): { name: string; theme: MapTheme }[];
  /** Opens a look in the Map style tab (none: where the preview covers it). */
  editLook?(id: string): void;
}

export const STYLE = "style:";
export const SAVED = "saved:";
/** The theme of a style, as a look of this video: with the detail level the video has. */
export function styleTheme(project: Project, saved: { name: string; theme: MapTheme }[], key: string): MapTheme | null {
  if (!key.startsWith(SAVED)) return PRESETS[key] ? themeFromPreset(key, project.theme.detail) : null;
  const style = saved.find(({ name }) => key === SAVED + name);
  return style ? { ...structuredClone(style.theme), preset: key } : null;
}

/** Whether a theme is a style as it is, not changed. */
export const isStyle = (project: Project, saved: { name: string; theme: MapTheme }[], key: string, theme: MapTheme) => JSON.stringify(theme) === JSON.stringify(styleTheme(project, saved, key));

/** Takes looks away that nothing shows and nobody has changed or renamed: trying one style after another leaves none behind. */
export function dropUntouched({ project, savedStyles }: LookActions) {
  const trip = project();
  trip.looks = trip.looks.filter((look) => isUsed(trip, look.id) || !isAutoName(look.name, look.theme) || !isStyle(trip, savedStyles(), look.theme.preset, look.theme));
}

/** The id of what was picked: a look's own, or that of the look a style ("style:…") becomes; null: none, or no room for another look. */
export function pickedLook(value: string, { project, savedStyles }: LookActions): string | null {
  if (!value.startsWith(STYLE)) return value || null;
  const theme = styleTheme(project(), savedStyles(), value.slice(STYLE.length));
  return (theme && addLook(project(), nameOf(theme), theme)?.id) ?? null;
}

/**
 * What to expect of the satellite pictures, the first time a look with them is picked away from the Map style tab (which
 * always says it). Short: the status line has room for two lines. Where the preview covers that one, the preview's says it.
 */
export function sayPictureLimits(project: Project, id: string | null) {
  if (!lookById(project, id)?.theme.layers.satellite.show || !firstTime("satellite-pictures")) return;
  const text = "Satellite pictures are from a free service with limits: some may be missing when it's busy.";
  if (playhead.covers) $("#export-status").textContent = text;
  else setStatus(text);
}

/**
 * The choice of a look, muted while it has none of its own (`none`: what shows then), with a way back and one to
 * the Map style tab. `main`: the video's look can be chosen too, where none means something else. `plain`: none is
 * a choice like the others (`none` as null: there is no such choice).
 */
export function lookSelect(options: { label: string; none: (() => string) | null; main?: boolean; plain?: boolean; get(): string | null; set(id: string | null): void }, actions: LookActions) {
  const { project, savedStyles } = actions;
  const select = h("select", { "aria-label": options.label, on: { change: () => choose(select.value) } });
  const back = h("button", { type: "button", class: "stepper-button inherit-back", title: "Back to the video's setting", "aria-label": `${options.label}: use the video's setting`, on: { click: () => choose("") } }, "↺");
  const edit = h("button", { type: "button", class: "icon-button look-edit", title: "Change this look in Map style", "aria-label": "Change this look in Map style", on: { click: () => actions.editLook?.(options.get()!) } }, icon("palette", 18));
  const choose = (value: string) => {
    options.set(pickedLook(value, actions) ?? (value ? options.get() : null));
    dropUntouched(actions);
    refresh();
    sayPictureLimits(project(), options.get());
  };
  let shown = "";
  const refresh = () => {
    const { looks, theme } = project();
    const now = options.get();
    const full = looks.length >= MAX_LOOKS;
    const option = (value: string, text: string) => h("option", { value }, text);
    const groups = {
      looks: looks.map((look) => [look.id, look.name]),
      styles: full ? [] : [...Object.entries(PRESETS).map(([id, preset]) => [STYLE + id, preset.label]), ...savedStyles().map(({ name }) => [`${STYLE}${SAVED}${name}`, `${name} (my style)`])],
    };
    const first = [...(options.none ? [["", options.none()]] : []), ...(options.main ? [[MAIN_LOOK, `Video (${nameOf(theme)})`]] : [])];
    const key = JSON.stringify([first, groups]);
    if (key !== shown) {
      shown = key;
      const group = (label: string, list: string[][]) => (list.length ? h("optgroup", { label }, ...list.map(([value, text]) => option(value, text))) : null);
      select.replaceChildren(...[...first.map(([value, text]) => option(value, text)), group("Looks of this video", groups.looks), group("Styles", groups.styles),
        full ? h("option", { disabled: true }, `${MAX_LOOKS} more looks at most: delete one in Map style`) : null].filter((node) => node !== null));
    }
    select.value = now ?? "";
    select.classList.toggle("is-inherited", !now && !options.plain);
    back.hidden = !now || options.plain === true;
    edit.hidden = !actions.editLook || !lookById(project(), now);
  };
  refresh();
  return Object.assign(h("div", { class: "inherit-field look-field" }, select, edit, back), { refresh });
}

const changeWords = ({ seconds, offset }: LookChange) =>
  `${seconds ? `fades in ${seconds} s` : "at once"}${offset ? `, ${Math.abs(offset)} s ${offset > 0 ? "after" : "before"} the start` : ""}`;

/** How the map goes over to the look of a leg (or a moment: it has no start), folded away: seconds, curve and start, each the video's until it is touched. */
export function lookChangeFold(leg: Pick<Leg, "lookChange"> | Pick<LookMoment, "lookChange">, open: boolean, toggled: (open: boolean) => void, changed: () => void, { project }: Pick<LookActions, "project">, moment = false) {
  const value = h("span", { class: "more-value" });
  const set = (part: Partial<LookChange>) => {
    const next = { ...leg.lookChange, ...part };
    for (const key of Object.keys(next) as (keyof LookChange)[]) if (next[key] === undefined) delete next[key];
    leg.lookChange = Object.keys(next).length ? next : null;
    refresh();
    changed();
  };
  const row = (key: "seconds" | "offset", label: string, min: number, max: number, words: (value: number) => string) => {
    const field = stepper({ value: lookChangeOf(leg, project().video)[key], min, max, step: 0.5, unit: "s", label, describe: words, onChange: (next) => set({ [key]: next }) });
    const back = h("button", { type: "button", class: "stepper-button inherit-back", title: "Back to the video's setting", "aria-label": `${label}: use the video's setting`, on: { click: () => set({ [key]: undefined }) } }, "↺");
    const draw = () => {
      const own = leg.lookChange?.[key] !== undefined;
      field.classList.toggle("is-inherited", !own);
      back.hidden = own ? false : true;
      field.setValue(lookChangeOf(leg, project().video)[key]);
    };
    return { element: h("div", { class: "field field-row" }, h("span", { class: "field-label" }, label), h("span", { class: "look-value" }, field, back)), draw };
  };
  const takes = row("seconds", "Fades in", 0, MAX_LOOK_SECONDS, (seconds) => (seconds ? "" : "at once"));
  const starts = row("offset", "Starts", -MAX_LOOK_OFFSET, MAX_LOOK_OFFSET, (offset) => (offset > 0 ? "after the start" : offset < 0 ? "before the start" : "with the leg"));
  const curve = curveChip({
    label: "Curve of the fade", title: `How the map goes over to this ${moment ? "" : "leg's "}look`,
    get: () => leg.lookChange?.curve ?? null, set: (picked) => set({ curve: picked ?? undefined }),
    inherit: () => ({ label: `Video (${CURVE_INFO[project().video.lookChange.curve].label})`, curve: project().video.lookChange.curve }),
  });
  const refresh = () => {
    const change = lookChangeOf(leg, project().video);
    value.textContent = changeWords(moment ? { ...change, offset: 0 } : change);
    takes.draw();
    starts.draw();
    curve.sync();
  };
  const fold = h("details", { class: "more look-change", open, on: { toggle: () => toggled(fold.open) } },
    h("summary", {}, "Look change ", value), takes.element, h("div", { class: "field field-row" }, h("span", { class: "field-label" }, "Curve"), curve), moment ? "" : starts.element);
  refresh();
  return Object.assign(fold, { refresh });
}

/** What a leg card says when a moment or the night covers the look chosen there (all of it or a part); "" when nothing does. */
export function hiddenWords(hidden: HiddenLook | null, at: (seconds: number) => string): string {
  if (!hidden) return "";
  const { all, night, moments } = hidden;
  const from = moments.length > 2 ? `${moments.length} map looks from a moment on` : moments.length ? `the map look${moments.length > 1 ? "s" : ""} from ${moments.map((moment) => at(moment.at)).join(" and ")} on` : "";
  const who = [night ? "the night look" : "", from].filter(Boolean).join(" and ");
  const cover = moments.length + Number(night) > 1 ? "cover" : "covers";
  return `${all ? "Doesn't show" : "Shows only in part"}: ${who} ${cover} ${all ? "it" : "the rest"} (Video tab).`;
}

/** When a change begins, after its seconds ("0.5 s before the leg starts"). */
export const startWords = (offset: number) => (offset > 0 ? "after the leg starts" : offset < 0 ? "before the leg starts" : "as the leg starts");
