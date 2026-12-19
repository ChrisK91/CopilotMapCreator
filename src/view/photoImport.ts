import { MODES, MODE_ORDER } from "../model/modes";
import type { PhotoStop } from "../model/photoTrip";
import type { LegMode } from "../model/types";
import { h } from "./dom";
import { icon } from "./icons";

// The review of a trip read from photos: proposed stops with a photo, name and time, how the
// trip went on between them, and a few options. Nothing is added before "Add".

export interface ReviewStop {
  stop: PhotoStop;
  chosen: boolean;
  name: string;
  /** The person typed a name, so a late place-name lookup doesn't replace it. */
  renamed: boolean;
  /** Which of the stop's photos is shown (position in `stop.photos`). */
  pick: number;
  /** Preview of the shown photo: a data URL, null if it can't be shown, undefined while loading. */
  preview: string | null | undefined;
  /** How the trip got here from the chosen stop before. */
  mode: LegMode;
  /** The person chose the mode, so it isn't guessed again. */
  modeSet: boolean;
}

export interface ReviewState {
  stops: ReviewStop[];
  /** Photos used and photos without location or time. */
  used: number;
  skipped: number;
  days: number;
  hasTrip: boolean;
  useClock: boolean;
  usePhotos: boolean;
  dayLabels: boolean;
  replace: boolean;
}

export interface ReviewActions {
  /** A stop was ticked or unticked (modes between stops are guessed again). */
  chosenChanged(index: number): void;
  /** Show the stop's next photo. */
  nextPhoto(index: number): void;
  apply(): void;
}

const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });

/** "Sat 14 Jun · 09:12–17:40" (wall-clock times where the photos were taken). */
function when(stop: PhotoStop) {
  const first = new Date(stop.firstLocal);
  const last = new Date(stop.lastLocal);
  const sameDay = first.toISOString().slice(0, 10) === last.toISOString().slice(0, 10);
  const span = stop.lastLocal - stop.firstLocal < 60000 ? timeFormat.format(first) : `${timeFormat.format(first)}–${sameDay ? "" : `${dayFormat.format(last)} `}${timeFormat.format(last)}`;
  return `${dayFormat.format(first)} · ${span}`;
}

/** Draws the review; returns a function that updates one row in place (name or photo arrived). */
export function renderPhotoReview(root: HTMLElement, state: ReviewState, actions: ReviewActions) {
  const rows = new Map<number, { name: HTMLInputElement; thumb: HTMLButtonElement }>();
  const chosen = state.stops.filter((item) => item.chosen).length;

  const items = state.stops.map((item, i) => {
    const firstChosen = state.stops.findIndex((other) => other.chosen) === i;
    const box = h("input", { type: "checkbox", checked: item.chosen, "aria-label": `Use stop ${i + 1}`,
      on: { change: () => { item.chosen = box.checked; actions.chosenChanged(i); } } });
    const name = h("input", { value: item.name, maxLength: 200, "aria-label": `Name of stop ${i + 1}`,
      on: { input: () => { item.name = name.value; item.renamed = true; } } });
    const thumb = h("button", {
      type: "button", class: "photo-pick", title: item.stop.photos.length > 1 ? "Show another photo from here" : "Photo from here",
      "aria-label": `Photo for stop ${i + 1}${item.stop.photos.length > 1 ? ", show another" : ""}`,
      on: { click: () => actions.nextPhoto(i) },
    });
    paintThumb(thumb, item);
    rows.set(i, { name, thumb });
    const mode = item.chosen && !firstChosen
      ? h("label", { class: "photo-mode" }, h("span", { class: "sr-only" }, `Travel to stop ${i + 1}`),
        (() => {
          const select = h("select", { on: { change: () => { item.mode = select.value as LegMode; item.modeSet = true; } } },
            ...MODE_ORDER.filter((mode) => mode !== "gpx").map((mode) => h("option", { value: mode, selected: item.mode === mode }, `${MODES[mode].icon} ${MODES[mode].label}`)));
          return select;
        })())
      : null;
    return h("li", { class: item.chosen ? "photo-stop" : "photo-stop is-off" },
      mode,
      h("div", { class: "photo-row" },
        box, thumb,
        h("div", { class: "photo-text" },
          name,
          h("span", { class: "hint" }, `${when(item.stop)} · ${item.stop.photos.length} photo${item.stop.photos.length === 1 ? "" : "s"}${item.stop.passing ? " · on the way?" : ""}`))));
  });

  const option = (key: "useClock" | "usePhotos" | "dayLabels", text: string) => {
    const box = h("input", { type: "checkbox", checked: state[key], on: { change: () => { state[key] = box.checked; } } });
    return h("label", { class: "switch" }, box, h("span", {}, text));
  };
  const where = state.hasTrip
    ? h("div", { class: "segmented segmented-small", role: "radiogroup", "aria-label": "Where the stops go" },
      ...([[false, "After the current trip"], [true, "Instead of the current trip"]] as const).map(([value, text]) => {
        const radio = h("input", { type: "radio", name: "photo-where", checked: state.replace === value, on: { change: () => { state.replace = value; } } });
        return h("label", {}, radio, h("span", {}, text));
      }))
    : null;

  const content: (HTMLElement | null)[] = [
    h("div", { class: "dialog-head" },
      h("h2", { id: "photos-title" }, "Trip from your photos"),
      h("button", { type: "button", class: "icon-button", "data-close": "", "aria-label": "Close" }, icon("close", 18))),
    h("p", { class: "hint" }, `${state.used} photo${state.used === 1 ? "" : "s"} grouped into ${state.stops.length} place${state.stops.length === 1 ? "" : "s"}${state.days > 1 ? ` over ${state.days} days` : ""}.${state.skipped ? ` ${state.skipped} without location or time were left out (messengers and some cloud services remove them; originals from the camera roll keep them).` : ""} Untick places you don't want; “on the way?” marks photos probably taken while travelling. Tap a photo to pick another one.`),
    h("ol", { class: "photo-stops" }, ...items),
    h("div", { class: "photo-options" },
      option("useClock", "Use the photo times (trip clock)"),
      option("usePhotos", "Show photos when the marker arrives"),
      state.days > 1 ? option("dayLabels", "Label stops with the day (Day 2, Day 3…)") : null,
      where),
    h("p", { class: "hint" }, "Your photos stay on this device. Only the location of each place is sent to OpenStreetMap's Nominatim, once, for its name."),
    h("div", { class: "parts-actions" },
      h("button", { type: "button", class: "button button-ghost", "data-close": "" }, "Cancel"),
      h("button", { type: "button", class: "button button-primary", disabled: chosen < 1, on: { click: actions.apply } }, `Add ${chosen} stop${chosen === 1 ? "" : "s"}`)),
  ];
  root.replaceChildren(...content.filter((element): element is HTMLElement => Boolean(element)));

  return (index: number) => {
    const row = rows.get(index);
    const item = state.stops[index];
    if (!row || !item) return;
    if (document.activeElement !== row.name && !item.renamed) row.name.value = item.name;
    paintThumb(row.thumb, item);
  };
}

function paintThumb(thumb: HTMLButtonElement, item: ReviewStop) {
  thumb.classList.toggle("is-loading", item.preview === undefined);
  thumb.style.backgroundImage = item.preview ? `url("${item.preview}")` : "";
  thumb.textContent = item.preview === null ? "📷" : "";
  if (item.stop.photos.length > 1) thumb.dataset.count = `${item.pick + 1}/${item.stop.photos.length}`;
}

/** What was found when no photo can be placed, so the dialog can say why. */
export interface PhotoProblem {
  files: number;
  withTime: number;
  withLocation: number;
  unreadable: number;
  /** A reading error, if there was one. */
  error: string | null;
}

/**
 * Shown instead of the review when no photo has both a location and a time: what was found,
 * the likely reason on this device, and how to get photos that work.
 */
export function renderPhotoProblem(root: HTMLElement, problem: PhotoProblem, pickAgain: () => void) {
  const android = /Android/i.test(navigator.userAgent);
  const apple = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
  const found = problem.error
    ? `These photos couldn't be read (${problem.error}).`
    : `Read ${problem.files} photo${problem.files === 1 ? "" : "s"}: ${problem.withTime} with a time, ${problem.withLocation} with a location${problem.unreadable ? `, ${problem.unreadable} not readable` : ""}.`;
  const why = problem.withLocation > 0 && problem.withTime === 0
    ? "The photos have a location but no time, so their order is unknown."
    : android
      ? "Android's photo picker removes the location from photos before it gives them to a website. It's a privacy rule of Android: the photos on your phone still have it. Pick the photos on a computer instead (copied from the phone, or downloaded as originals from Google Photos)."
      : apple
        ? "On iPhone and iPad, tap “Options” at the top of the photo picker, switch on “Location”, and pick the photos again."
        : "The location may have been removed (messengers and some cloud services do that), or the camera's location setting was off. Originals from the camera keep it.";
  root.replaceChildren(
    h("div", { class: "dialog-head" },
      h("h2", { id: "photos-title" }, problem.error ? "Photos couldn't be read" : "No locations in these photos"),
      h("button", { type: "button", class: "icon-button", "data-close": "", "aria-label": "Close" }, icon("close", 18))),
    h("p", { class: "photo-found" }, found),
    h("p", { class: "hint" }, why),
    h("div", { class: "parts-actions" },
      h("button", { type: "button", class: "button button-ghost", "data-close": "" }, "Close"),
      h("button", { type: "button", class: "button button-primary", on: { click: pickAgain } }, "Pick other photos")));
}
