import { formatClock, type Timeline } from "../model/clock";
import { addLook, lookById, lookWords, MAX_LOOKS, nightTimes, noMap } from "../model/looks";
import { PRESETS } from "../model/themes";
import { notify, store } from "../model/store";
import type { LookMoment } from "../model/types";
import { $, drop, h, removeButton, setStatus, stepper } from "../view/dom";
import { forgetCard, itemId, openCard, pickedItem, VIDEO } from "../view/itemCard";
import { timeOfDay } from "../view/timelineMarks";
import { dropUntouched, lookChangeFold, lookSelect, styleTheme, type LookActions } from "../view/lookField";

// The Video tab's part of the changing looks: the list of the looks at a moment (added in the timeline) and, on the
// trip clock, "Night look after dark" with its hours and its look.

const NIGHT = "night";
/** "20:00" → minutes after midnight, or null. */
const minutesOf = (text: string) => { const [, h, m] = /^(\d\d):(\d\d)/.exec(text) ?? []; return h === undefined ? null : Number(h) * 60 + Number(m); };

export function setupLookMoments(actions: LookActions, timeline: () => Timeline) {
  const project = () => store.project;
  const changed = () => notify("look");

  // --- Looks at a moment ---

  const list = $("#look-list");
  /** The rows' folds that are open. */
  const open = new WeakSet<LookMoment>();
  let drawn: { items: LookMoment[]; refresh: (() => void)[] } = { items: [], refresh: [] };

  function row(item: LookMoment, i: number) {
    const { video } = project();
    const when = stepper({ value: item.at, min: 0, max: 100000, step: 0.5, grid: 0.1, unit: "s", label: `Time of map look ${i + 1} (seconds into the video)`, onChange: (value) => {
      item.at = Math.round(value * 10) / 10;
      // Past another one it takes that one's place in the list.
      video.lookMoments.sort((a, b) => a.at - b.at);
      openCard(VIDEO, "look", video.lookMoments.indexOf(item));
      changed();
    } });
    /** On the trip clock: the time of day beside the seconds. */
    const time = h("span", { class: "mini-label clock-at" });
    const look = lookSelect({ label: `Map look ${i + 1}`, none: () => "The legs' looks", main: true, plain: true, get: () => item.look, set: (id) => { item.look = id; changed(); } }, actions);
    const fold = lookChangeFold(item, open.has(item), (now) => { if (now) open.add(item); else open.delete(item); }, changed, actions, true);
    const element = h("div", { class: "switch-row look-row", on: { focusin: () => openCard(VIDEO, "look", video.lookMoments.indexOf(item)) } },
      h("span", { class: "mini-label" }, "From"), when, time,
      h("span", { class: "keep-together" }, look, removeButton(`Remove map look ${i + 1}`, () => {
        drop(video.lookMoments, item);
        forgetCard(VIDEO);
        dropUntouched(actions);
        changed();
        (list.querySelector<HTMLElement>(".look-row input") ?? $("#add-button")).focus({ preventScroll: true });
      })), fold);
    // One at the very start is simply there.
    const refresh = () => { when.setValue(item.at); time.textContent = timeOfDay(timeline(), item.at); look.refresh(); fold.refresh(); fold.hidden = item.at <= 0; };
    refresh();
    return { element, refresh };
  }

  const hint = h("p", { class: "hint" });
  function drawList() {
    const { lookMoments, endLook } = project().video;
    list.hidden = !lookMoments.length;
    if (lookMoments.length !== drawn.items.length || lookMoments.some((item, i) => item !== drawn.items[i])) {
      // Drawn again only when the list is another one, so the keyboard stays on what it changes.
      const at = list.contains(document.activeElement) ? drawn.items.findIndex((_, i) => list.querySelectorAll(".look-row")[i]?.contains(document.activeElement)) : -1;
      const held = drawn.items[at];
      const rows = lookMoments.map(row);
      drawn = { items: [...lookMoments], refresh: rows.map(({ refresh }) => refresh) };
      list.replaceChildren(...(rows.length ? [h("span", { class: "field-label" }, "Map looks during the video"), ...rows.map(({ element }) => element), hint] : []));
      rows[lookMoments.indexOf(held)]?.element.querySelector<HTMLElement>("input")?.focus({ preventScroll: true });
    } else for (const refresh of drawn.refresh) refresh();
    hint.textContent = noMap(project().video) ? "They don't show: the video has no map (Export → Layers)."
      : `Each one holds until the next, over the looks of the legs and the night.${endLook ? " The ending has its own." : ""}`;
    mark();
  }
  /** The picked one is marked, as on the timeline. */
  const mark = () => list.querySelectorAll(".look-row").forEach((element, i) => element.classList.toggle("is-picked", pickedItem(VIDEO) === itemId("look", i)));

  // --- The night ---

  const night = () => project().video.night;
  /** The look the night had, else a new one in the Night style; null without room for it. */
  function nightLook() {
    const trip = project();
    const theme = styleTheme(trip, [], NIGHT)!;
    return (lookById(trip, night().look) ?? trip.looks.find((look) => look.theme.preset === NIGHT) ?? addLook(trip, PRESETS[NIGHT].label, theme))?.id ?? null;
  }
  const box = h("input", { type: "checkbox", id: "night-look", on: { change: () => {
    if (box.checked) {
      const look = nightLook();
      if (!look) setStatus(`The video already has ${MAX_LOOKS} more looks: delete one in Map style to add one for the night.`);
      Object.assign(night(), { on: look !== null, look });
    } else {
      night().on = false;
      dropUntouched(actions);
    }
    changed();
  } } }) as HTMLInputElement;
  const hour = (key: "from" | "until", label: string) => {
    const input = h("input", { type: "time", "aria-label": label, on: { change: () => {
      const minutes = minutesOf(input.value);
      if (minutes !== null) night()[key] = minutes;
      changed();
    } } }) as HTMLInputElement;
    return input;
  };
  const [from, until] = [hour("from", "The night begins at"), hour("until", "The night ends at")];
  const look = lookSelect({ label: "Map look of the night", none: null, plain: true, get: () => night().look, set: (id) => { night().look = id; changed(); } }, actions);
  const value = h("span", { class: "more-value" });
  const said = h("p", { class: "hint", role: "status" });
  const fold = h("details", { class: "more", id: "night-more" }, h("summary", {}, "Hours & look ", value),
    h("div", { class: "field" }, h("span", { class: "field-label" }, "Hours"), h("span", { class: "night-hours" }, from, h("span", {}, "to"), until)),
    h("div", { class: "field field-row" }, h("span", { class: "field-label" }, "Map look"), look));
  $("#night-field").append(h("label", { class: "switch" }, box, h("span", {}, "Night look after dark")), said, fold);

  function drawNight() {
    const trip = project();
    const state = night();
    box.checked = state.on;
    fold.hidden = !state.on;
    from.value = formatClock(state.from);
    until.value = formatClock(state.until);
    look.refresh();
    value.textContent = `${formatClock(state.from)}–${formatClock(state.until)} · ${lookWords(trip, state.look)}`;
    // Without a night to show the switch would seem broken.
    said.textContent = !state.on || trip.timing.mode !== "clock" || !trip.teams.some((team) => team.legs.length) ? ""
      : noMap(trip.video) ? "It doesn't show: the video has no map (Export → Layers)."
      : nightTimes(trip, timeline()).length ? "" : "The trip has no night long enough to see at this video speed.";
    said.hidden = !said.textContent;
  }

  return { draw: () => { drawList(); drawNight(); }, mark };
}
