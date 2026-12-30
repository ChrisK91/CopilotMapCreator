import { dropArrivalZoom, zoomOnArrival } from "../model/laterCamera";
import { ACTIVITIES, legDefaults, MODES, MODE_ORDER } from "../model/modes";
import { freeKeyAt, insertKey, movePlay, newMoveAt, takeView } from "../model/cameraKeys";
import { zoomName } from "../model/cameraPresets";
import { MAX_AWARDS } from "../model/points";
import { editWaits, freeWaitAt, gaveLonger, longerBy, MAX_WAITS, nextWait, WAIT_NOTE, waitCost, waitWords } from "../model/waits";
import { waitMost } from "../model/timelineEdit";
import { onPlayhead, playhead, type PictureView } from "../model/playhead";
import { cleanMark, MAX_CAMERA_KEYS, MAX_STOP_PHOTOS, MAX_TEAMS, sharedWith, teamStops, type JoinOption } from "../model/project";
import { formatClock, type LegTimes } from "../model/clock";
import { MOVE_ON, projectDuration } from "../model/timeline";
import { endingSeconds } from "../model/ending";
import { cutCandidates, partTeam } from "../model/parts";
import { sectionsOf, type Section } from "../model/sections";
import type { Activity, CameraKey, CameraStop, Leg, LegMode, MapPicture, Project, Stop, Team, VideoCamera, VideoSettings } from "../model/types";
import { drop, h, previewCovers, removeButton, segmented, setStatus, stepper } from "./dom";
import { lookChangeFold, lookSelect, type LookActions } from "./lookField";
import { changesAt, lookById } from "../model/looks";
import { nameOf } from "../model/themes";
import { cardGroup, cardRow, cardSwitch, forgetCard, itemCard, openCard, type CardKind } from "./itemCard";
import type { ItemMoments } from "../model/itemMoment";
import { icon, type IconName } from "./icons";
import { legTimesText, videoClock } from "./timelineMarks";
import { flatNote, showWarning, stopsField } from "./stopsField";
import { MAX_CAMERA_STOPS, newOrbit } from "../model/cameraStops";
import { ownPause, type PauseFor } from "../model/pause";
import { MAX_PITCH } from "../model/view3d";
import { showMenu, type MenuItem } from "./popover";
import { CURVE_INFO, curveChip } from "./curvePicker";
import { moveOnField, type MoveOnNow } from "./moveOnField";
import { moveTiming } from "./moveTiming";
import { SHAPES, SHAPE_NAMES } from "./markerShape";
import { decodedImage } from "./images";
import { hasOwnMarker, markerLook, markerPreview, type MarkerSettings } from "./marker";
import { flagCode } from "./flags";

/** The stop or leg that is open in the list (and highlighted on the map). */
export type Selection = { kind: "stop" | "leg"; index: number } | null;

/** The zoom that was set and the one the speed limit shows instead; null when it shows as set. */
type ZoomShown = { wanted: number; shown: number } | null;

/** The link being typed for a photo. It lives outside the page: the list is drawn again when routes arrive. */
export interface LinkDraft { text: string; loading: boolean; problem: string }

export interface ItineraryActions {
  /** A stop or leg was opened (or the open one closed, `null`) in the list. */
  select(selection: Selection): void;
  /** `redraw` = pins or markers changed, otherwise only text. */
  stopChanged(redraw: boolean): void;
  removePhoto(stop: Stop, index: number): void;
  moveStop(from: number, to: number): void;
  /** Search again for a stop that landed in the wrong place. */
  findAgain(stop: Stop): void;
  /** New stops go in after this stop (search box shows where). */
  addAfter(index: number): void;
  choosePhoto(stop: Stop): void;
  /** Adds the copied picture; null where the browser has no way to ask for it. */
  pastePhoto: ((stop: Stop) => void) | null;
  /** A photo from a link: what is typed for the stop (null: its field is closed), and what can be done with it. */
  photoLink: { of(stop: Stop): LinkDraft | null; toggle(stop: Stop): void; close(): void; add(stop: Stop): void };
  /** The video's camera, which legs use unless they set their own. */
  videoCamera(): VideoCamera;
  /** The video's settings that legs can override besides the camera: teams close together, the 3D angle. */
  videoLegDefaults(): { overlap: VideoSettings["overlap"]; pitch: number; bearing: number; turn: "fixed" | "route" };
  /** Leg `index` is part of a longer leg with bend points: its first and last stop names, and whether it ends at a bend point. */
  runOf(index: number): { from: string; to: string; endsAtBend: boolean } | null;
  /** How many legs come after the run of leg `index` (legs joined at bend points). */
  legsAfter(index: number): number;
  /** Gives this leg's marker shape to it and every later leg of the active team (one undo step). */
  setShapeFrom(index: number): void;
  /** Names of the other teams that also stop here (a stop's look is shared with them). */
  otherTeamsAt(stopId: string): string[];
  /** The arrival photo feature is switched on (⋯ menu). */
  photosEnabled(): boolean;
  removeStop(index: number): void;
  chooseStopImage(stop: Stop): void;
  setMode(legIndex: number, mode: LegMode): void;
  /** `route` = the path must be recalculated, otherwise only the look changed. */
  legChanged(legIndex: number, route: boolean): void;
  /** Back to automatic seconds (a run of legs joined at bend points as a whole). */
  autoDuration(legIndex: number): void;
  loadGpx(legIndex: number, file: File): void;
  /** How the leg's GPX track was travelled. */
  setActivity(legIndex: number, activity: Activity | null): void;
  /** Names the leg's ends after the places there, or null when both have names of their own. */
  placesToName(legIndex: number): (() => void) | null;
  /** Where a stop can go on the leg's GPX track (or why none can): its highest or farthest place, and the play head. */
  trackStops(legIndex: number): { label: string; detail: string; add(): void }[] | string;
  /** Later legs that travel like this one: how many, and how many of them have another camera. */
  laterCameras(legIndex: number): { later: number; other: number };
  /** Gives them this leg's camera (one undo step). */
  useCameraLater(legIndex: number): void;
  findPlace(query: string): Promise<{ name: string; lat: number; lng: number }>;
  /** A place's area for a camera shot (e.g. "Mallorca"): its name and bounds. */
  findArea(query: string): Promise<{ name: string; bounds: [number, number, number, number] }>;
  /** Stop ⋯ menu: open the leg into this stop at its "after arriving" camera shot. */
  openShot(stopIndex: number): void;
  /** Zoom of the editor map, for "use the map's zoom". */
  mapZoom(): number;
  /** The zoom the video gives leg `index`: the video's, or the automatic one for its length. */
  videoZoom(index: number): number;
  /** Free 3D is on, so legs can have their own angle. */
  freeView(): boolean;
  /** Tilt and turn of the editor map, for "use the map's angle". */
  mapAngle(): { pitch: number; bearing: number };
  /** What the picture shows, for "Use this view": the map inside the video's frame (zoom as the video's) or the video; null without one. */
  pictureView(): PictureView | null;
  /** The name of the other team whose camera the video shows now: its view is none for this team's moves. Empty with the map, or when the camera is with this team or everyone. */
  viewOfOther(): string;
  /** The first leg of the run (legs joined at bend points) that leg `index` is part of. */
  runStart(index: number): number;
  /** The key of a leg's cards (its camera moves, detours and waits belong to its whole run). */
  cardKey(index: number): string;
  /** Where the video shows each of the leg's moves, detours and waits (video seconds, or null: it doesn't play). */
  moments(index: number): ItemMoments;
  /** Shows the video at a time, paused (phones: the preview, with the item's card under the bar). */
  editInPreview(time: number, leg: number, kind: CardKind, index: number): void;
  /** Plays a stretch of the video (seconds of the whole video). */
  playStretch(span: { from: number; to: number }): void;
  /** The leg's end stop, a starting place for a camera stop's view. */
  legPlace(index: number): { center: [number, number]; name: string };
  /** Per camera stop of the leg's run: video time, seconds a place view hides the marker, and why it doesn't play ("" = it does). */
  stopInfo(index: number): { start: number | null; away: number; skipped: string; room: number | null }[];
  /** The pause (or the trip clock's wait) at the end of leg `index`'s run, in video seconds; null without one. */
  stopPause(index: number): number | null;
  /** The zoom a new "Zoom on arrival" gets: the next leg's when that is closer, else two levels closer. */
  arrivalZoom(index: number): number;
  /** Where the leg is too fast for the zoom that was set: halfway, on arrival and at each camera move (the zoom set and the one that shows). */
  zoomShown(index: number): { leg: ZoomShown; arrival: ZoomShown; moves: ZoomShown[] };
  /** What is very fast about the leg's camera moves (per move, "" for nothing), and the words on what helps. */
  movesHaste(index: number): { words: string[]; fix: { label: string } | null };
  /** Does what helps (one undo step). */
  calmMoves(index: number): void;
  /** The camera's move on at the end of leg `index`'s run; null on the last leg. */
  movesOn(index: number): MoveOnNow | null;
  /** "Fast legs" of the Video tab: every zoom shows as it was set. */
  keepZooms(): void;
  /** After a change of camera detours: the pause or the wait follows (`fitCircle`; `grown`: the circle that needs more or less time now), and the status says so, with Undo. */
  fitCircle(index: number, grown: CameraStop | null): void;
  /** The pause at the end of leg `index`'s run follows what needs it (`fitPause`). Returns what to say. */
  fitPause(index: number, wants?: PauseFor): string;
  /** The video's 3D mode (circling a stop needs a tilted view). */
  viewMode(): "2d" | "tilt" | "free";
  /** A circle on arrival replaces a camera step at the end of the run: clears it, says so with Undo; "" when there was none. */
  replaceShot(index: number): string;
  loadExample(kind: "solo" | "race"): void;
  /** Empty trip: start by typing a place, or from a GPX file. */
  focusSearch(): void;
  importGpx(): void;
  /** Builds the trip from the location and time of photos. */
  fromPhotos(): void;
  /** Teams are switched on, so the race example is offered too. */
  teamsEnabled(): boolean;
  /** Several teams and the camera keeps all of them in view (not one team's legs). */
  followsAll(): boolean;
  /** Opens the choice of the team that sections and parts follow. */
  sectionTeam(): void;
  /** Points scoring is switched on (Video tab), so legs list their awards. */
  pointsOn(): boolean;
  /** The team whose list is shown, and whether there are several (for the marker hints). */
  markerTeam(): { team: Team; multi: boolean };
  /** The video's marker shape and ring for a leg (its own shape, else the video's). */
  markerOf(leg?: Pick<Leg, "markerShape">, team?: Team): MarkerSettings;
  /** Sections: parts of the trip the person names (they are the export cuts). Can one start at this stop? */
  canStartSection(stopId: string): boolean;
  startSection(stopId: string): void;
  renameSection(key: string, name: string): void;
  /** Takes away the cut that starts the section (the stops stay). */
  joinSection(key: string): void;
  /** Opens the preview where the section begins. */
  watchSection(key: string): void;
  setSectionTitle(key: string, on: boolean): void;
  /** Starts the section one stop earlier or later. */
  moveSection(key: string, step: -1 | 1): void;
  /** Ways to meet or ride along with another team from the end of this route. */
  joinOptions(): JoinOption[];
  join(option: JoinOption): void;
  /** Trip clock: the active team's leg times, or null in seconds mode. */
  schedule(): LegTimes[] | null;
  /** The video seconds the leg's run (legs joined at bend points) travels, for waits along it. */
  runSeconds(index: number): number;
  /** Makes a leg this many seconds longer (by hand from then on). */
  lengthen(index: number, seconds: number): void;
  /** The map looks a leg can show. */
  looks: LookActions;
  /** What the card of leg `index` says when a moment or the night covers its own look ("": nothing does). */
  hiddenLook(index: number): string;
  /** Trip clock: the fields of the times of leg `index` (of its run), and what a change of them did (controller/legTimes.ts). */
  legTimes(index: number): { element: HTMLElement; refresh(): void };
}

/** Routing state of each leg, shown as the note under its mode picker. */
export interface LegStates {
  pending: Set<number>;
  failed: Set<number>;
}

/** The leg ("team:index") whose settings drawer is open: it stays open across re-renders, until its leg closes. */
let openDrawer: string | null = null;
const drawerKey = (teamId: string, index: number) => `${teamId}:${index}`;
/** Opens a leg's settings drawer (on a tab) next time it is drawn. */
export const openLegSettings = (teamId: string, index: number, tab?: string) => {
  openDrawer = drawerKey(teamId, index);
  if (tab) drawerTab = tab;
};
/** Leaves the drawer closed next time the leg is drawn (to get at the card under it). */
export const closeLegSettings = () => { openDrawer = null; };

const formatTime = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;

/** A labelled control in the details panels. */
const field = (label: string, control: HTMLElement, wide = false) =>
  h("label", { class: wide ? "field field-wide" : "field" }, h("span", { class: "field-label" }, label), control);

/** The same for a group of controls (a segmented control names itself; a label can't hold several). */
const groupField = (label: string, control: HTMLElement, wide = false) =>
  h("div", { class: wide ? "field field-wide" : "field" }, h("span", { class: "field-label" }, label), control);

/** Marks a field the timeline's Edit can jump to. */
const editTarget = (name: string, element: HTMLElement) => { element.dataset.edit = name; return element; };

/** A <details> whose open state survives re-rendering. */
function remembered(set: Set<string>, key: string, summary: string | Node, ...content: HTMLElement[]) {
  const details = h("details", { class: "more", open: set.has(key) }, h("summary", {}, summary), ...content);
  details.addEventListener("toggle", () => (details.open ? set.add(key) : set.delete(key)));
  return details;
}

// --- One item open at a time --------------------------------------------------------
// Each stop and leg has a short row; its settings are built when it is opened. Opening one
// closes the one that was open, so the list stays short.

const bodies = new WeakMap<HTMLElement, () => HTMLElement>();

function openItem(list: HTMLElement, item: HTMLElement | null) {
  list.querySelectorAll<HTMLElement>(":scope > .is-open").forEach((other) => {
    if (other === item) return;
    other.classList.remove("is-open");
    other.querySelector(".item-body")?.replaceChildren();
    other.querySelector("[aria-expanded]")?.setAttribute("aria-expanded", "false");
  });
  if (!item) return;
  // An item in a folded section opens it again.
  if (item.hidden && item.dataset.section) setFolded(list, item.dataset.section, false);
  item.classList.add("is-open");
  item.querySelector("[aria-expanded]")?.setAttribute("aria-expanded", "true");
  const body = item.querySelector(".item-body");
  if (body && !body.childElementCount) body.append(bodies.get(item)!());
}

/** Click on a row: open it, or close it if it was open. Tells the editor what is open now. */
function toggle(item: HTMLElement, selection: Selection, actions: ItineraryActions) {
  const list = item.parentElement!;
  const opening = !item.classList.contains("is-open");
  // The drawer goes with its leg; opening the leg again shows the card.
  closeLegSettings();
  if (opening) openItem(list, item);
  else {
    item.classList.remove("is-open");
    item.querySelector(".item-body")?.replaceChildren();
    item.querySelector("[aria-expanded]")?.setAttribute("aria-expanded", "false");
  }
  actions.select(opening ? selection : null);
}

/** Clicks on the row itself (not on its fields and buttons) open and close it. */
const onRowClick = (item: HTMLElement, selection: Selection, actions: ItineraryActions) => (event: Event) => {
  if ((event.target as HTMLElement).closest("input, button, select, label, a, details, .item-body")) return;
  toggle(item, selection, actions);
};

// --- Stops ---------------------------------------------------------------------------

/** Stops are shared: hiding one hides it for every team that stops there, so say so. */
const sharedNote = (text: string, others: string[]) =>
  others.length ? `${text}. Also for ${others.length === 1 ? others[0] : `${others.length} other teams`}` : text;

function stopMenu(stop: Stop, index: number, count: number, actions: ItineraryActions) {
  return [
    index < count - 1 ? { icon: "＋", label: "Add stops after this", detail: "New stops go in here, not at the end", action: () => actions.addAfter(index) } : null,
    actions.canStartSection(stop.id) ? { icon: icon("content_cut", 18), label: "Start a new section here", detail: "Name a stretch of the trip; it is a part when you export in parts", action: () => actions.startSection(stop.id) } : null,
    { icon: "📍", label: "Find the right place", detail: "Wrong town? Search again; the stop moves", action: () => actions.findAgain(stop) },
    index > 0 ? { icon: icon("map", 18), label: "Show an area here…", detail: "The camera frames an island, a city… while the marker waits", action: () => actions.openShot(index) } : null,
    stop.showMarker
      ? { icon: "○", label: "Hide marker", detail: sharedNote("Make it a bend point: the route still passes here", actions.otherTeamsAt(stop.id)), action: () => { stop.showMarker = false; actions.stopChanged(true); } }
      : { icon: "◉", label: "Show marker", detail: sharedNote("Make it a numbered stop again", actions.otherTeamsAt(stop.id)), action: () => { stop.showMarker = true; actions.stopChanged(true); } },
    { icon: icon("delete", 18), label: "Remove stop", danger: true, action: () => actions.removeStop(index) },
  ].filter(Boolean) as Parameters<typeof showMenu>[1];
}

/** The settings of an open stop: label, marker picture and arrival photo. */
function stopBody(stop: Stop, index: number, count: number, actions: ItineraryActions) {
  const label = h("input", {
    class: "stop-label", value: stop.label, maxLength: 40, placeholder: "e.g. Overnight, Lunch, Hotel", "aria-label": `Label for ${stop.name}`,
    on: { change: () => { stop.label = label.value.trim(); actions.stopChanged(false); } },
  });
  if (!stop.showMarker) {
    return h("div", { class: "stop-options" },
      h("p", { class: "hint" }, "A bend point: the route passes here without a marker, a pause or a caption of its own."),
      h("div", { class: "inline-form" },
        h("button", { type: "button", class: "button button-small", on: { click: () => { stop.showMarker = true; actions.stopChanged(true); } } }, "◉ Make it a stop")));
  }
  const showPhoto = actions.photosEnabled() || stop.photos.length > 0;
  return h("div", { class: "stop-options" },
    h("label", { class: "field" }, h("span", { class: "field-label" }, "Label"), label),
    // The way to put a place into the middle of a long trip (the search box adds at the end).
    index < count - 1 ? h("div", { class: "inline-form" },
      h("button", { type: "button", class: "button button-small", on: { click: () => actions.addAfter(index) } }, "＋ Add stops after this"),
      h("span", { class: "hint" }, "New stops go in here, not at the end.")) : null,
    h("div", { class: "inline-form" },
      h("span", { class: "field-label" }, "Marker"),
      stop.image ? h("span", { class: "photo-thumb", style: `background-image: url("${stop.image}")`, "aria-hidden": "true" }) : null,
      h("button", { type: "button", class: "button button-small", on: { click: () => actions.chooseStopImage(stop) } }, stop.image ? "Change picture" : "Use a picture"),
      stop.image ? h("button", { type: "button", class: "button button-small button-ghost", on: { click: () => { stop.image = null; actions.stopChanged(true); } } }, "Remove") : null),
    showPhoto ? photoArea(stop, actions) : null,
  );
}

const photoAreas = new WeakMap<Element, () => HTMLElement>();

/** The arrival photos of an open stop, and the ways to add one: files, paste, a link (dropping here is in `controller/stopPhotos.ts`). */
function photoArea(stop: Stop, actions: ItineraryActions): HTMLElement {
  const full = stop.photos.length >= MAX_STOP_PHOTOS;
  const { pastePhoto, photoLink } = actions;
  const draft = full ? null : photoLink.of(stop);
  const way = (keep: string, words: string, run: () => void, props = {}) =>
    h("button", { type: "button", class: "button button-small", "data-keep": keep, on: { click: run }, ...props }, words);
  const area = h("div", { class: "field field-wide stop-photos" },
    h("span", { class: "field-label" }, stop.photos.length > 1 ? `Arrival photos (${stop.photos.length})` : "Arrival photos"),
    stop.photos.length ? h("div", { class: "inline-form photo-list" },
      ...stop.photos.map((photo, k) => h("span", { class: "photo-thumb photo-thumb-removable", style: `background-image: url("${photo}")` },
        h("button", {
          type: "button", class: "photo-remove", "data-keep": `remove-${k}`, "aria-label": `Remove photo ${k + 1}`, title: "Remove this photo",
          on: { click: () => actions.removePhoto(stop, k) },
        }, icon("delete", 14))))) : null,
    full ? null : h("div", { class: "inline-form photo-ways" },
      way("files", stop.photos.length ? "＋ Add photos" : "Add photos", () => actions.choosePhoto(stop)),
      pastePhoto ? way("paste", "Paste", () => pastePhoto(stop), { title: "Add the copied picture (Ctrl+V does it too)" }) : null,
      way("link", "From a link", () => photoLink.toggle(stop), { "aria-expanded": String(Boolean(draft)) })),
    // (The link's field has a hint of its own.)
    draft ? photoLinkForm(stop, draft, photoLink) : h("span", { class: "hint" }, stop.photos.length > 1
      ? "They pop up one after another when the marker arrives here (during its pause, if it has one)."
      : `Pops up in the video when the marker arrives here. Up to ${MAX_STOP_PHOTOS} photos make a short slideshow.`,
    full ? null : h("span", { class: "drop-hint" }, " You can also drop pictures here.")));
  photoAreas.set(area, () => photoArea(stop, actions));
  return area;
}

function photoLinkForm(stop: Stop, draft: LinkDraft, link: ItineraryActions["photoLink"]) {
  const field = h("input", {
    type: "text", inputMode: "url", autocapitalize: "off", value: draft.text, placeholder: "https://…", autocomplete: "off", spellcheck: false, "data-keep": "link-field",
    "aria-describedby": "photo-link-note", "aria-invalid": draft.problem ? "true" : null,
    on: { input: () => { draft.text = field.value; } },
  });
  return h("form", {
    class: "photo-link",
    on: {
      submit: (event: Event) => { event.preventDefault(); link.add(stop); },
      keydown: (event: KeyboardEvent) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        link.close();
      },
    },
  },
    h("label", { class: "field" }, h("span", { class: "field-label" }, "Link to a picture"), field),
    h("button", { type: "submit", class: "button button-small", "data-keep": "link-add", "aria-disabled": draft.loading ? "true" : null }, draft.loading ? "Loading…" : "Add"),
    h("p", { class: draft.problem ? "hint hint-warn" : "hint", id: "photo-link-note", role: draft.problem ? "alert" : null },
      draft.problem || "The address of the picture itself, not of its page."));
}

const lastRemove = (area: HTMLElement) => area.querySelector<HTMLElement>(".photo-thumb:last-child .photo-remove");

/** Notes where the keyboard is in the photo area, which is about to be built anew; returns how to go back there. */
function keepPhotoFocus(): () => void {
  const at = document.activeElement as HTMLElement | null;
  const keep = at?.closest(".stop-photos") ? at.dataset.keep : undefined;
  const caret = at instanceof HTMLInputElement ? [at.selectionStart, at.selectionEnd] : null;
  return () => {
    const area = keep && document.querySelector<HTMLElement>(".stop.is-open .stop-photos");
    if (!area) return;
    // After the last photo was removed: the one before it, else the first button. After the last that fits: that photo.
    const next = area.querySelector<HTMLElement>(`[data-keep="${keep}"]`) ?? lastRemove(area) ?? area.querySelector<HTMLElement>("[data-keep]");
    if (!next) return;
    next.focus({ preventScroll: true });
    if (caret && next instanceof HTMLInputElement) next.setSelectionRange(caret[0], caret[1]);
  };
}

/** Builds only the open stop's photo area anew. `focus`: where the keyboard goes on (`data-keep`), if it was there or nowhere, or `always`. */
export function refreshPhotoArea(focus = "", always = false) {
  const area = document.querySelector(".stop.is-open .stop-photos");
  if (!area) return;
  const at = document.activeElement;
  const here = always || !at || at === document.body || area.contains(at);
  const back = keepPhotoFocus();
  const next = photoAreas.get(area)!();
  area.replaceWith(next);
  if (!focus) back();
  else if (here) (next.querySelector<HTMLElement>(`[data-keep="${focus}"]`) ?? lastRemove(next))?.focus();
}

function stopItem(project: Project, team: Team, stop: Stop, index: number, number: number, actions: ItineraryActions) {
  const count = team.stopIds.length;
  const selection: Selection = { kind: "stop", index };
  const name = h("input", {
    class: "stop-name", value: stop.name, maxLength: 200, "aria-label": `Stop ${index + 1} name`,
    on: { change: () => { stop.name = name.value.trim() || stop.name; name.value = stop.name; actions.stopChanged(false); } },
  });
  const shared = sharedWith(project, team, stop.id);
  const badge = h("button", {
    type: "button", class: "stop-badge", "aria-expanded": "false", "aria-label": `Details of ${stop.name}`, title: "Details",
    on: { click: () => toggle(item, selection, actions) },
  }, stop.showMarker && !stop.image ? String(number) : "");
  if (stop.image && stop.showMarker) {
    badge.classList.add("stop-badge-image");
    badge.style.backgroundImage = `url("${stop.image}")`;
  }
  const subline = [stop.showMarker ? stop.label : "Bend point", shared.length ? `Shared with ${shared.map((other) => other.name).join(", ")}` : ""].filter(Boolean);
  const more: HTMLButtonElement = h("button", {
    type: "button", class: "icon-button", title: "More actions", "aria-label": `More actions for ${stop.name}`, "aria-haspopup": "menu",
    on: { click: () => showMenu(more, stopMenu(stop, index, count, actions), stop.name) },
  }, "⋯");
  const item = h("li", { class: stop.showMarker ? "stop" : "stop stop-hidden", "data-kind": "stop", "data-index": index },
    badge,
    h("div", { class: "stop-text" },
      name,
      subline.length ? h("span", { class: shared.length ? "stop-sub stop-shared" : "stop-sub" }, subline.join(" · ")) : null),
    h("div", { class: "stop-tools" }, more, dragHandle(stop, index, count, actions)),
    h("div", { class: "item-body stop-more" }),
  );
  bodies.set(item, () => stopBody(stop, index, count, actions));
  item.addEventListener("click", onRowClick(item, selection, actions));
  // Starting to rename a stop also selects it (and shows it on the map).
  name.addEventListener("focus", () => { if (!item.classList.contains("is-open")) toggle(item, selection, actions); });
  return item;
}

/**
 * The ⠿ handle: drag it to move the stop (mouse or touch); with the keyboard, arrow up/down.
 * While dragging, a line shows where the stop will land.
 */
function dragHandle(stop: Stop, index: number, count: number, actions: ItineraryActions) {
  const handle = h("button", {
    type: "button", class: "icon-button drag-handle", title: "Drag to reorder", "aria-label": `Move ${stop.name} (arrow keys)`,
    on: {
      keydown: (event: KeyboardEvent) => {
        const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
        if (!step || index + step < 0 || index + step >= count) return;
        event.preventDefault();
        actions.moveStop(index, index + step);
        requestAnimationFrame(() => document.querySelectorAll<HTMLButtonElement>(".drag-handle")[index + step]?.focus());
      },
      pointerdown: (event: PointerEvent) => {
        event.preventDefault();
        handle.setPointerCapture(event.pointerId);
        const item = handle.closest("li")!;
        const stops = Array.from(item.parentElement!.querySelectorAll<HTMLElement>(":scope > .stop"));
        item.classList.add("is-dragging");
        let target = index;
        const move = (moveEvent: PointerEvent) => {
          // The stop whose middle is nearest decides the new place.
          target = stops.reduce((best, element, i) => {
            const box = element.getBoundingClientRect();
            const distance = Math.abs(moveEvent.clientY - (box.top + box.height / 2));
            const bestBox = stops[best].getBoundingClientRect();
            return distance < Math.abs(moveEvent.clientY - (bestBox.top + bestBox.height / 2)) ? i : best;
          }, target);
          stops.forEach((element, i) => {
            element.classList.toggle("drop-before", i === target && target < index);
            element.classList.toggle("drop-after", i === target && target > index);
          });
        };
        const end = () => {
          handle.removeEventListener("pointermove", move);
          stops.forEach((element) => element.classList.remove("drop-before", "drop-after", "is-dragging"));
          if (target !== index) actions.moveStop(index, target);
        };
        handle.addEventListener("pointermove", move);
        handle.addEventListener("pointerup", end, { once: true });
        handle.addEventListener("pointercancel", end, { once: true });
      },
    },
  }, "⠿");
  return handle;
}

// --- Legs ----------------------------------------------------------------------------

/** How a GPX track was travelled, and a way to name its ends while they are called after the file. */
function activityField(leg: Leg, index: number, actions: ItineraryActions) {
  const select = h("select", { "aria-label": "Travelled by", on: { change: () => actions.setActivity(index, (select.value || null) as Activity | null) } },
    h("option", { value: "", selected: !leg.activity }, "Not said"),
    ...ACTIVITIES.map((activity) => h("option", { value: activity, selected: leg.activity === activity }, `${MODES[activity].icon} ${MODES[activity].label}`)));
  const name = actions.placesToName(index);
  return h("div", { class: "inline-form leg-activity" },
    h("span", { class: "field-label" }, "Travelled by"), select,
    name ? h("button", { type: "button", class: "button button-small", on: { click: name } }, "Name the places") : null);
}

function legDetails(leg: Leg, index: number, actions: ItineraryActions, lead?: Leg, drawValue: () => void = () => {}) {
  const look = () => { drawValue(); actions.legChanged(index, false); };
  const number = (key: "hold" | "width", label: string, min: number, max: number, step = 1, unit?: string) =>
    stepper({ value: leg[key], min, max, step, label, unit, onChange: (value) => { leg[key] = value; if (key === "hold") delete leg.autoPause; look(); } });
  const select = <K extends "overlap" | "markerShape">(key: K, options: [Leg[K], string][], after?: () => void) => {
    const element = h("select", { on: { change: () => { (leg as any)[key] = element.value; after?.(); look(); } } },
      ...options.map(([value, text]) => h("option", { value, selected: leg[key] === value }, text)));
    return element;
  };

  /**
   * A select whose first option is the video's (or team's) value: while it is that, it reads muted ("inherited"); once the
   * leg has its own value it reads plain, the field is marked (`is-own`, which puts a dot on its tab) and a ↺ goes back.
   */
  const inherits = <E extends HTMLSelectElement>(element: E) => {
    const back = h("button", {
      type: "button", class: "stepper-button inherit-back", title: "Back to the video's setting", "aria-label": "Use the video's setting",
      on: { click: () => { element.value = "auto"; element.dispatchEvent(new Event("change", { bubbles: true })); } },
    }, "↺");
    const wrap = h("div", { class: "inherit-field" }, element, back);
    const mark = () => {
      const own = element.value !== "auto";
      element.classList.toggle("is-inherited", !own);
      back.hidden = !own;
      wrap.classList.toggle("is-own", own);
    };
    element.addEventListener("change", mark);
    mark();
    return wrap;
  };

  const placeInput = h("input", { type: "search", placeholder: "Place to look at", value: leg.fixed?.name ?? "", maxLength: 100 });
  const placeStatus = h("span", { class: "hint", role: "status" }, leg.fixed ? "" : "Empty: middle of the leg. The camera stands still and zooms out if the whole leg wouldn't fit.");
  const placeForm = h("form", {
    class: "inline-form field-wide", hidden: leg.camera !== "fixed",
    on: {
      submit: async (event: Event) => {
        event.preventDefault();
        const query = placeInput.value.trim();
        if (!query) { leg.fixed = null; placeStatus.textContent = "Empty: middle of the leg."; look(); return; }
        placeStatus.textContent = "Searching…";
        try {
          leg.fixed = await actions.findPlace(query);
          placeInput.value = leg.fixed.name;
          placeStatus.textContent = "";
          look();
        } catch (error) {
          placeStatus.textContent = (error as Error).message;
        }
      },
    },
  }, placeInput, h("button", { type: "submit", class: "button button-small" }, "Set"), placeStatus);

  const emoji = h("input", { value: leg.icon, maxLength: 8, class: "emoji-input", "aria-label": "Marker emoji",
    on: { change: () => { leg.icon = emoji.value.trim() || legDefaults(leg).icon; emoji.value = leg.icon; look(); } } });
  const color = h("input", { type: "color", value: leg.color, "aria-label": "Line color", on: { input: () => { leg.color = color.value; look(); } } });
  const video = actions.videoCamera();
  const mode = () => (leg.camera === "auto" ? video.mode : leg.camera);
  // Zoom: the video's, muted, until it is touched; then the leg's own, with a way back.
  const videoZoom = () => actions.videoZoom(index);
  const zoomStepper = stepper({ value: leg.zoom ?? videoZoom(), min: 1, max: 18, step: 0.5, label: "Zoom",
    describe: (value) => (leg.zoom !== null ? zoomName(value) : `${video.zoom === null ? "Auto" : "Video"} (${zoomName(value)})`), onChange: (value) => setZoom(value) });
  zoomStepper.querySelector("output")?.removeAttribute("aria-hidden");
  const zoomBack = h("button", {
    type: "button", class: "stepper-button inherit-back", title: "Back to the video's zoom", "aria-label": "Use the video's zoom", on: { click: () => setZoom(null) },
  }, "↺");
  const zoomRow = h("div", { class: "inline-form zoom-row" }, zoomStepper,
    h("button", {
      type: "button", class: "button button-small button-ghost", title: "Use the zoom that the video frame shows on the map right now",
      on: { click: () => setZoom(actions.mapZoom()) },
    }, icon("my_location", 16), "Use map zoom"), zoomBack);
  const drawZoom = () => {
    zoomRow.classList.toggle("is-own", leg.zoom !== null);
    zoomStepper.classList.toggle("is-inherited", leg.zoom === null);
    zoomBack.hidden = leg.zoom === null;
    zoomStepper.setValue(leg.zoom ?? videoZoom());
  };
  const setZoom = (value: number | null) => { leg.zoom = value; drawZoom(); look(); };
  drawZoom();

  // Grouped by what they change: how the leg looks, what the camera does, and the timing.
  const group = (title: string, ...children: (HTMLElement | null | false)[]) =>
    h("div", { class: "detail-group" }, h("h3", {}, title), h("div", { class: "detail-grid" }, ...children));
  const moves = keysField(leg, index, actions, () => arrivalZoom?.draw());
  // Camera stops live on the first leg of a run (legs joined at bend points): edit that one.
  const leadIndex = actions.runStart(index);
  // "After arriving" can be a circle round the stop, which is a camera stop: each refreshes the other.
  let shot: (HTMLElement & { refresh: () => void }) | null = null;
  const endsAtBend = Boolean(actions.runOf(index)?.endsAtBend);
  const stops = stopsField(lead ?? leg, leadIndex, actions, () => shot?.refresh());
  const waits = waitsField(leg, index, actions, () => moves.refresh());
  const holdStepper = number("hold", "Pause at end", 0, 30, 0.5, "s");
  /** A circle sets the pause (not while a number is typed there). */
  const drawPause = () => { if (!holdStepper.contains(document.activeElement)) holdStepper.setValue(leg.hold); };
  // The pause is one of the three values most legs need (mode, duration, pause), so it sits beside the
  // duration above the fold, not in Timing.
  const pauseItem = actions.schedule() || endsAtBend ? null
    : editTarget("pause", h("div", { class: "leg-info-item" }, h("span", { class: "field-label" }, "Pause at end"), holdStepper));
  const eventItem = () => (endsAtBend ? null : editTarget("event", h("div", { class: "leg-info-item leg-info-wide" }, h("span", { class: "field-label" }, "Event at the end"), eventInput)));
  // A challenge, penalty or note: shown as a caption when the marker arrives. It needs a moment
  // on screen, so a leg without a pause gets one (seconds mode).
  const eventInput = h("input", {
    type: "text", value: leg.event, maxLength: 80, placeholder: "e.g. 🎯 Challenge: find a pretzel",
    "aria-label": "Event shown when the marker arrives at the end of this leg",
    on: { change: () => {
      leg.event = eventInput.value.trim();
      // The row's ⚑ shows at once (the list isn't rebuilt for small changes).
      const row = eventInput.closest(".leg");
      row?.querySelector(".leg-event")?.remove();
      if (leg.event) row?.querySelector(".leg-mode")?.after(h("span", { class: "leg-event", title: `Event: ${leg.event}` }, "⚑"));
      const said = actions.fitPause(index, leg.event ? "event" : undefined);
      if (said && !leg.event) setStatus(said, true);
      drawPause();
      look();
    } },
  });
  // (On the last leg of a run: a bend point is no arrival.)
  const arrivalZoom = endsAtBend ? null : arrivalZoomField(leg, index, actions, () => moves.refresh());
  const zoomSpeed = speedNote(actions, () => actions.zoomShown(index).leg);
  zoomSpeed.refresh();
  const zoomField = h("div", { class: "field field-wide", hidden: mode() === "overview" }, h("span", { class: "field-label" }, "Zoom"), zoomRow, zoomSpeed.element, arrivalZoom);
  const camera = segmented<Leg["camera"]>({ value: leg.camera, label: "View of this leg", inherited: "auto", choices: [
    { value: "auto", text: `Video (${video.mode === "follow" ? "follow" : "whole leg"})`, title: "The video's setting" },
    { value: "follow", text: "Follow", title: "Follow the marker" }, { value: "overview", text: "Whole leg", title: "Show the whole leg" },
    { value: "fixed", text: "Fixed place", title: "Look at a fixed place" }],
  onChange: (value) => {
    leg.camera = value;
    placeForm.hidden = leg.camera !== "fixed";
    arrivalZoom?.refresh();
    moves.refresh();
    // "Whole leg" fits the leg into the frame, so a zoom would do nothing there.
    zoomField.hidden = mode() === "overview";
    look();
  } });
  const flowing = segmented<"auto" | "on" | "off">({ value: leg.flowing === null ? "auto" : leg.flowing ? "on" : "off", label: "Flowing camera moves in this leg", inherited: "auto", choices: [
    { value: "auto", text: `Video (${video.flowing ? "on" : "off"})`, title: "The video's setting" },
    { value: "on", text: "On", title: "The camera glides from move to move" }, { value: "off", text: "Off", title: "The camera settles at every move" }],
  onChange: (value) => { leg.flowing = value === "auto" ? null : value === "on"; look(); } });
  const movesOn = endsAtBend ? null : moveOnField(leg, index, actions, look);
  const shapeSource = actions.markerTeam().team.markerShape !== "auto" ? "Team" : "Video";
  // "From this leg on": the shape (or the default) for every later leg too, in one go.
  const shapeFrom = h("button", { type: "button", class: "link-button shape-from", on: { click: () => actions.setShapeFrom(index) } });
  const drawShapeFrom = () => {
    shapeFrom.textContent = leg.markerShape === "auto" ? `${shapeSource} setting for this and later legs` : "Use for this and all later legs";
    const { team, multi } = actions.markerTeam();
    shapeFrom.title = leg.markerShape === "auto"
      ? `Later legs with their own shape go back to the ${shapeSource.toLowerCase()} setting${multi ? `, for ${team.name} only` : ""}.`
      : `Later legs keep this shape even if the ${shapeSource.toLowerCase()}'s shape changes${multi ? `; ${team.name} only` : ""}.`;
  };
  drawShapeFrom();
  const shapeField = (_leg: Leg, at: number, from: ItineraryActions, control: HTMLElement) => (from.legsAfter(at) > 0
    ? h("div", { class: "shape-from-field" }, control, shapeFrom) : control);
  const later = laterCameraButton(leg, index, actions);
  const root = h("div", { class: "leg-details" },
    group("Look",
      emojiField(emoji, actions),
      field("Color", color),
      field("Marker shape", shapeField(leg, index, actions, inherits(select("markerShape", [["auto", `${shapeSource} (${SHAPE_NAMES[actions.markerOf().shape]})`], ...SHAPES.map((shape): [Leg["markerShape"], string] => [shape, SHAPE_NAMES[shape]])], () => drawShapeFrom()))), true),
      groupField("Line", segmented<Leg["line"]>({ value: leg.line, label: "Line", choices: [{ value: "solid", text: "Solid" }, { value: "dashed", text: "Dashed" }, { value: "dotted", text: "Dotted" }], onChange: (value) => { leg.line = value; look(); } })),
      field("Width", number("width", "Width", 1, 12))),
    group("Camera",
      groupField("View", camera, true),
      placeForm,
      zoomField,
      movesOn,
      field("Camera motion", curveChip({
        label: "Camera motion for this leg", title: "How the camera speeds up and slows down in this leg: moves, detours, camera step and moving on",
        get: () => leg.curve, set: (curve) => { leg.curve = curve; look(); },
        inherit: () => ({ label: `Video (${CURVE_INFO[video.curve].label})`, curve: video.curve }),
      })),
      groupField("Flowing moves", flowing),
      moves,
      stops,
      // The tab's one hint. With every team in view, one leg can't steer the camera alone: say what still counts.
      h("p", { class: "hint field-wide" }, actions.followsAll()
        ? "The camera keeps every team in view: this leg's camera can widen the frame, its zoom is the closest it goes. Its tilt and turn apply when the camera follows this team (Video tab)."
        : `Moves change how the camera follows; detours take it away and bring it back. ${previewCovers() ? "Play on a card, or a tap on the bar in the preview, edits them as you watch." : "“Add at …” under the map puts one at the play head."}`),
      endsAtBend ? null : (shot = shotField(leg, index, lead ?? leg, leadIndex, actions, () => stops.refresh())),
      actions.freeView() ? angleFields(leg, index, actions, inherits) : null,
      later.element),
    group("Timing",
      field("Marker motion", curveChip({ label: "Marker motion", title: "How the marker speeds up and slows down along this leg", get: () => leg.easing, set: (curve) => { leg.easing = curve ?? "ease"; look(); } })),
      waits),
    actions.teamsEnabled() ? group("Teams",
      field("Teams close together", inherits(select("overlap", [["auto", `Video (${OVERLAP_NAMES[actions.videoLegDefaults().overlap]})`], ["group", OVERLAP_NAMES.group], ["side", OVERLAP_NAMES.side], ["combine", OVERLAP_NAMES.combine]])), true),
      actions.pointsOn() ? pointsField(leg, index, actions) : null) : null,
  );
  legRefreshers.add({ root, run: () => { stops.refreshNotes(); moves.refreshNotes(); waits.refreshNote(); zoomSpeed.refresh(); arrivalZoom?.refresh(); later.refresh(); movesOn?.refresh(); drawPause(); drawValue(); } });
  return Object.assign(root, { pauseItem, eventItem });
}

/** The open leg bodies, so a change to the leg's timing (or the video's) can update their notes in place. */
const legRefreshers = new Set<{ root: HTMLElement; run: () => void }>();
/** What depends on the picture that shows (the play head, *Map | Video*). */
const pictureWatchers = new Set<{ root: HTMLElement; run: () => void }>();
onPlayhead(() => { for (const entry of [...pictureWatchers]) if (entry.root.isConnected) entry.run(); else pictureWatchers.delete(entry); });
let refreshQueued = false;
/**
 * Brings the notes of the open leg up to date after anything that changes timing (Pause, Duration,
 * the ending, ...): camera stop and wait notes, and whether "Moves on" shows. It touches no row and no
 * input, so focus and scroll stay, runs at most once a frame, and never notifies (no loops).
 */
export function refreshOpenLegs() {
  if (refreshQueued || !legRefreshers.size) return;
  refreshQueued = true;
  requestAnimationFrame(() => {
    refreshQueued = false;
    for (const entry of [...legRefreshers]) {
      if (!entry.root.isConnected) legRefreshers.delete(entry);
      else if (!entry.root.closest(".leg:not(.is-open)")) entry.run();
    }
  });
}

/**
 * Points this team wins or loses on this leg (points scoring): when, how many and why. A list
 * that works with a thumb; "Add at …" (phones: Moment in the preview) places them at an exact moment.
 */
function pointsField(leg: Leg, index: number, actions: ItineraryActions) {
  const changed = () => actions.legChanged(index, false);
  const list = h("div", { class: "award-list" });
  const add = h("button", { type: "button", class: "button button-small" }, "＋ Add points");
  const draw = () => {
    add.hidden = leg.points.length >= MAX_AWARDS;
    list.replaceChildren(...leg.points.map((award, k) => {
      const when = stepper({
        value: Math.round(award.at * 100), min: 0, max: 100, step: 5, unit: "%", label: `When award ${k + 1} is given, in % of the leg`,
        describe: (value) => (value >= 100 ? "on arrival" : value <= 0 ? "at the start" : "on the way"),
        onChange: (value) => {
          // The list stays sorted by when: rows that swap places are drawn again (their numbers and handlers follow).
          const before = leg.points.indexOf(award);
          award.at = value / 100;
          leg.points.sort((a, b) => a.at - b.at);
          changed();
          if (leg.points.indexOf(award) !== before) draw();
        },
      });
      // Points are won or lost: 0 is not an award, so the stepper steps over it (remove an award with ×).
      const value = stepper({ value: award.value, min: -99, max: 99, label: `Points of award ${k + 1}`, describe: (points) => (points > 0 ? "won" : "lost"), skipZero: true,
        onChange: (points) => { award.value = points; changed(); } });
      const note = h("input", { type: "text", value: award.note, maxLength: 60, placeholder: "Why, e.g. Challenge won", "aria-label": `Note for award ${k + 1}`,
        on: { change: () => { award.note = note.value.trim(); changed(); } } });
      return h("div", { class: "award-row" }, when, value,
        h("span", { class: "keep-together" }, note,
          removeButton(`Remove award ${k + 1}`, () => { drop(leg.points, award); draw(); changed(); })));
    }));
  };
  add.addEventListener("click", () => {
    leg.points.push({ at: 1, value: 1, note: "" });
    draw();
    changed();
    list.querySelector<HTMLInputElement>(".award-row:last-child input[type=text]")?.focus();
  });
  draw();
  return h("div", { class: "field field-wide", "data-edit": "points" }, h("span", { class: "field-label" }, "Points"), list, add,
    h("p", { class: "hint" }, `Points this team wins or loses on this leg, shown in the leaderboard; a note shows as a banner. 100 % = on arrival. To place them at an exact moment, use ${previewCovers() ? "Add in the preview" : "“Add at …” under the map"}.`));
}

/**
 * The leg's emoji. With a team marker of its own, the emoji is no longer what moves on the map:
 * say what it still does (badge, list, timeline, caption), show the marker, and link to it.
 */
function emojiField(icon: HTMLInputElement, actions: ItineraryActions) {
  const { team, multi } = actions.markerTeam();
  if (!hasOwnMarker(team)) return field("Emoji", icon);
  const showSettings = () => {
    const settings = document.getElementById("team-settings") as HTMLDetailsElement | null;
    if (!settings) return;
    settings.open = true;
    settings.scrollIntoView({ block: "nearest", behavior: "smooth" });
    settings.querySelector<HTMLElement>(".marker-field input, .marker-field button")?.focus({ preventScroll: true });
  };
  const who = multi ? team.name : "The trip";
  return h("div", { class: "field field-wide emoji-field" },
    h("span", { class: "field-label" }, team.modeBadge ? "Emoji (badge)" : "Emoji"),
    h("div", { class: "inline-form" }, icon,
      h("span", { class: "emoji-marker-note" },
        markerPreview(markerLook(team, { icon: icon.value, color: team.color }, multi, actions.markerOf()), 30),
        h("span", { class: "hint" }, team.modeBadge
          ? `${who} has its own marker; this emoji is its small badge on this leg.`
          : `${who} has its own marker. This emoji shows in the list, timeline and caption.`,
        " ", h("button", { type: "button", class: "link-button", on: { click: showSettings } }, "Marker settings")))));
}

/** "Use this camera for the 3 later Flight legs"; not there without any, or while they and this leg have only the video's. */
function laterCameraButton(leg: Leg, index: number, actions: ItineraryActions) {
  const button = h("button", { type: "button", class: "link-button later-camera", title: "View, zoom, zoom on arrival, moving on, motion and angle. Their other camera moves, detours and camera steps stay.",
    on: { click: () => { if (button.getAttribute("aria-disabled") !== "true") actions.useCameraLater(index); } } });
  const element = h("div", { class: "field-wide later-camera-field" }, button);
  const refresh = () => {
    const { later, other } = actions.laterCameras(index);
    const legs = `${later === 1 ? "later" : `${later} later`} ${MODES[leg.mode].label} leg${later === 1 ? "" : "s"}`;
    element.hidden = !later || (!other && !button.textContent);
    button.setAttribute("aria-disabled", String(!other));
    if (later) button.textContent = other ? `Use this camera for the ${legs} too` : `The ${legs} ${later === 1 ? "has" : "have"} this camera too`;
    if (!other && element.hidden) button.textContent = "";
  };
  refresh();
  return { element, refresh };
}

/** "Too fast for zoom 10: shows 7.2", with the way out for every leg; hidden while the zoom shows. */
function speedNote(actions: ItineraryActions, get: () => { wanted: number; shown: number } | null) {
  const words = h("span");
  const element = h("p", { class: "hint speed-note", hidden: true }, words,
    h("button", { type: "button", class: "link-button", title: "Video tab → Fast legs", on: { click: () => actions.keepZooms() } }, "Keep my zoom for all legs"));
  const refresh = () => {
    const fast = get();
    element.hidden = !fast;
    if (fast) words.textContent = `Too fast for zoom ${fast.wanted}: shows ${fast.shown}. `;
  };
  return { element, refresh };
}

/** Follow camera: a zoom that is reached as the marker arrives, e.g. in on the airport: the camera move at 100 % of the leg. */
function arrivalZoomField(leg: Leg, index: number, actions: ItineraryActions, movesChanged: () => void) {
  const video = actions.videoCamera();
  const changed = () => { actions.legChanged(index, false); movesChanged(); };
  const current = () => zoomOnArrival(leg);
  const box = h("input", { type: "checkbox" });
  const controls = h("div", { class: "zoom-end" });
  const note = h("p", { class: "hint", hidden: true });
  const speed = speedNote(actions, () => (current() ? actions.zoomShown(index).arrival : null));
  const root = h("div", { class: "zoom-change" }, h("label", { class: "switch" }, box, h("span", {}, "Zoom on arrival")), controls, note, speed.element);
  const refresh = () => {
    root.hidden = (leg.camera === "auto" ? video.mode : leg.camera) !== "follow";
    const key = current();
    // Puts the dot on the tab, like a value of its own.
    root.classList.toggle("is-own", Boolean(key));
    const full = !key && leg.keys.length >= MAX_CAMERA_KEYS && !leg.keys.some((other) => other.at >= 1);
    // The next leg's camera begins to move on at the arrival with 2 s of pause (or what was set), before it with less.
    const next = key ? actions.movesOn(index) : null;
    const short = next && next.seconds > next.pause + 0.05 ? Math.round((leg.moveOn ?? MOVE_ON) * 10) / 10 : 0;
    note.textContent = full ? `This leg already has ${MAX_CAMERA_KEYS} camera moves: remove one first.`
      : short ? `The camera moves on before it is all there: ${actions.schedule() ? `wait longer here (${short} s of video)` : `pause ${short} s or more`}${leg.moveOn !== null ? ", or let it move on in less time" : ""}.` : "";
    note.hidden = !note.textContent;
    box.disabled = full;
    speed.refresh();
  };
  const draw = () => {
    const key = current();
    box.checked = Boolean(key);
    controls.hidden = !key;
    controls.replaceChildren(...(key ? [
      stepper({ value: key.zoom!, min: 1, max: 18, step: 0.5, label: "Zoom on arrival", describe: zoomName, onChange: (value) => { key.zoom = value; changed(); } }),
      h("span", { class: "mini-label" }, "takes"),
      moveTiming(key, "the zoom on arrival", changed).takes] : []));
    refresh();
  };
  box.addEventListener("change", () => {
    const key = current();
    let said = "";
    if (!box.checked) {
      dropArrivalZoom(leg);
      // The pause that came along goes too, as far as nothing else needs it.
      said = actions.fitPause(index);
      if (!said && leg.autoPause) said = `The pause of ${leg.hold} s stays for the ${leg.event ? "event" : "camera after arriving"}.`;
    } else {
      const zoom = actions.arrivalZoom(index);
      const there = leg.keys.find((other) => other.at >= 1);
      if (there) there.zoom = zoom;
      else leg.keys.push({ at: 1, zoom, angle: null, look: leg.keys.at(-1)?.look ?? null, seconds: 3, anchor: "end" });
      // It needs a moment to be seen before the camera moves on.
      said = actions.fitPause(index, "zoom");
    }
    // The cards of the other moves have new numbers.
    forgetCard(actions.cardKey(index));
    changed();
    draw();
    if (said) setStatus(said, true);
  });
  draw();
  return Object.assign(root, { refresh, draw });
}

/**
 * Camera moves along a following leg (keyframes): at a share of the leg, the camera eases to a
 * new zoom, a new angle (Free 3D) or a place to look at, from the move before; after the last
 * it holds. Each is a one-line card (`itemCard`) that opens its editor.
 */
function keysField(leg: Leg, index: number, actions: ItineraryActions, arrivalChanged: () => void) {
  const changed = () => { actions.legChanged(index, false); arrivalChanged(); };
  const video = actions.videoCamera();
  const follows = () => (leg.camera === "auto" ? video.mode : leg.camera) === "follow";
  const list = h("div", { class: "camera-keys" });
  const add = h("button", { type: "button", class: "button button-small", "aria-label": "Add a camera move" }, "＋ Add a move");
  const cardLeg = actions.cardKey(index);
  let cards: ReturnType<typeof keyRow>[] = [];
  let speeds: ReturnType<typeof speedNote>[] = [];
  /** "Turns 150° in 0.4 s: very fast. Spread the moves." */
  let hastes: HTMLElement[] = [];
  /** The cards' lines, and whether the video shows each: in place, so a stepper keeps its focus. */
  const refreshNotes = () => {
    if (!cards.length) return;
    const { moves } = actions.moments(index);
    const shown = actions.zoomShown(index).moves;
    const { words, fix } = actions.movesHaste(index);
    cards.forEach((card, k) => {
      card.refresh();
      card.canWatch(moves[k] != null);
      card.warn(Boolean(shown[k] || words[k]));
      showWarning(hastes[k], { text: words[k] && `${words[k]} `, ...(fix ? { fix: { words: fix.label, after: ".", run: () => { actions.calmMoves(index); draw(); arrivalChanged(); } } } : {}) });
    });
    speeds.forEach((speed) => speed.refresh());
  };
  const draw = () => {
    add.hidden = leg.keys.length >= MAX_CAMERA_KEYS;
    speeds = leg.keys.map((_, k) => speedNote(actions, () => actions.zoomShown(index).moves[k] ?? null));
    hastes = leg.keys.map(() => h("p", { class: "hint hint-warn move-haste", role: "status", hidden: true }));
    cards = leg.keys.map((key, k) => keyRow(key, k));
    list.replaceChildren(...cards);
    refreshNotes();
  };
  // With waits along the leg, moves are placed in its time, so one can happen while the marker waits.
  const inTime = () => (leg.waits.length ? " of the time" : "");
  const says = (key: CameraKey, k: number) => ({
    title: `Move ${k + 1} · ${key.at >= 1 ? "on arrival" : `${Math.round(key.at * 100)} %${inTime()}`}`,
    detail: [key.zoom !== null ? `zoom ${key.zoom} (${zoomName(key.zoom)})` : "", key.angle && actions.freeView() ? `tilt ${key.angle.pitch}°, turn ${key.angle.bearing}°` : "",
      key.look ? `looks at ${key.look.name}` : "", key.seconds ? `takes ${key.seconds} s` : ""].filter(Boolean).join(" · ") || "follows the marker",
  });
  /** Zoom the camera has just before `at` (for a new move's starting values). */
  const zoomBefore = (at: number) => [...leg.keys].reverse().find((key) => key.at <= at && key.zoom !== null)?.zoom ?? leg.zoom ?? actions.videoZoom(index);
  const keyRow = (key: CameraKey, k: number) => {
    const zoomBox = h("input", { type: "checkbox", checked: key.zoom !== null, "aria-label": `Move ${k + 1}: change the zoom` });
    const zoomStepper = stepper({ value: key.zoom ?? zoomBefore(key.at), min: 1, max: 18, step: 0.5, label: `Zoom of move ${k + 1}`, describe: zoomName, onChange: (value) => { key.zoom = value; changed(); } });
    zoomStepper.hidden = key.zoom === null;
    zoomBox.addEventListener("change", () => {
      key.zoom = zoomBox.checked ? Number((zoomStepper.querySelector("input") as HTMLInputElement).value) : null;
      zoomStepper.hidden = !zoomBox.checked;
      changed();
    });
    // What the camera looks at: the marker, or a place (searched like a fixed view's place).
    const target = segmented<"marker" | "place">({ value: key.look ? "place" : "marker", label: `Move ${k + 1}: the camera looks at`,
      choices: [{ value: "marker", text: "The marker" }, { value: "place", text: "A place…" }],
      onChange: (value) => {
        placeForm.hidden = value !== "place";
        if (value === "marker") { key.look = null; changed(); } else placeInput.focus();
      } });
    const placeInput = h("input", { type: "search", placeholder: "e.g. Neuschwanstein, Lake Bled", value: key.look?.name ?? "", maxLength: 100, "aria-label": `Move ${k + 1}: place to look at` });
    const placeStatus = h("span", { class: "hint", role: "status" }, key.look ? "" : "Search a place, or press Use this view to look at what you see: the camera turns to it and lets the marker go on.");
    const placeForm = h("form", {
      class: "inline-form", hidden: !key.look,
      on: { submit: async (event: Event) => {
        event.preventDefault();
        const query = placeInput.value.trim();
        if (!query) return;
        placeStatus.textContent = "Searching…";
        try {
          key.look = await actions.findPlace(query);
          placeInput.value = key.look.name;
          placeStatus.textContent = "";
          changed();
        } catch (error) {
          placeStatus.textContent = (error as Error).message;
        }
      } },
    }, placeInput, h("button", { type: "submit", class: "button button-small" }, "Set"), placeStatus);
    // Free 3D: the move can also tilt and turn, to what the picture shows.
    const angleRow = actions.freeView() ? (() => {
      const box = h("input", { type: "checkbox", checked: Boolean(key.angle), "aria-label": `Move ${k + 1}: change tilt and turn` });
      const value = h("span", { class: "hint" });
      const drawAngle = () => { value.textContent = key.angle ? `${key.angle.pitch}° tilt · ${key.angle.bearing}° turn` : "keeps its tilt and turn"; };
      drawAngle();
      box.addEventListener("change", () => {
        const { pitch, bearing } = (actions.viewOfOther() ? null : actions.pictureView()) ?? actions.mapAngle();
        key.angle = box.checked ? { pitch: Math.round(pitch), bearing: Math.round(bearing) } : null;
        drawAngle();
        changed();
      });
      return cardRow(cardSwitch(box, "Angle"), value);
    })() : null;
    // The one way to take a view: what the picture shows, the map or the video.
    const useView = h("button", { type: "button", class: "button button-small button-light move-view", title: `Take what the picture shows: its zoom${actions.freeView() ? ", tilt and turn" : ""}, and with "A place…" its middle`, on: { click: () => {
      const view = actions.pictureView();
      if (!view || actions.viewOfOther()) return;
      takeView(key, view, { free: actions.freeView(), looks: target.get() === "place" });
      changed();
      draw();
      list.querySelector<HTMLElement>(`[data-key="${k}"] .move-view`)?.focus({ preventScroll: true });
    } } }, icon("my_location", 18), "Use this view");
    const away = h("p", { class: "hint move-away", hidden: true });
    const drawAway = () => {
      const other = actions.viewOfOther();
      useView.disabled = Boolean(other);
      away.hidden = !other;
      const words = other ? `The video shows ${other} here: move the play head to where the camera is with this team to use its view.` : "";
      if (away.textContent !== words) away.textContent = words;
    };
    drawAway();
    pictureWatchers.add({ root: useView, run: drawAway });
    const play = h("button", { type: "button", class: "button button-small button-light move-play", title: "Play this move: the time it takes, with a beat before and after", on: { click: () => {
      const at = actions.moments(index).moves[k];
      if (at != null) actions.playStretch(movePlay(leg, key, actions.runSeconds(index), at));
    } } }, icon("play_arrow", 18), "Play this move");
    const atStepper = stepper({ value: Math.round(key.at * 100), min: 1, max: 100, step: 1, unit: "%", label: `Where move ${k + 1} is, in % of the leg${leg.waits.length ? "'s time" : ""}`,
      onChange: (value) => {
        // Moving past another move swaps their order; landing on one takes the next free step.
        key.at = freeKeyAt(leg.keys, value / 100, 0.01, key) ?? key.at;
        leg.keys.sort((a, b) => a.at - b.at);
        const now = leg.keys.indexOf(key);
        if (now !== k) openCard(cardLeg, "move", now);
        changed();
        if (now !== k) draw(); else atStepper.setValue(Math.round(key.at * 100));
      } });
    const timing = moveTiming(key, `move ${k + 1}`, changed);
    return itemCard({ leg: cardLeg, kind: "move", index: k, class: "camera-key", data: { "data-key": k }, says: () => says(key, k),
      watch: () => { const at = actions.moments(index).moves[k]; if (at != null) actions.editInPreview(at, index, "move", k); } },
      cardRow("At", [atStepper, leg.waits.length ? h("span", { class: "hint card-where moves-in-time", title: "This leg has waits: moves are placed in its time, so a move can happen while the marker waits." }, "of the leg's time") : null,
        removeButton(`Remove move ${k + 1}`, () => { leg.keys.splice(k, 1); forgetCard(cardLeg); changed(); draw(); }, "key-remove")]),
      cardRow(cardSwitch(zoomBox, "Zoom"), zoomStepper),
      speeds[k].element,
      hastes[k],
      cardRow("Looks at", [target, placeForm]),
      cardRow("Takes", timing.takes),
      cardRow("Timing", timing.anchors),
      angleRow,
      h("div", { class: "key-line move-tools" }, useView, play), away);
  };
  add.addEventListener("click", () => {
    // A new move goes where there is the most room, and zooms out a little, so it does something visible at once.
    const at = newMoveAt(leg.keys);
    if (at === null) return;
    insertKey(leg, at, { zoom: Math.max(1, zoomBefore(at) - 2), angle: null, look: [...leg.keys].reverse().find((key) => key.at <= at)?.look ?? null });
    openCard(cardLeg, "move", leg.keys.findIndex((key) => key.at === at));
    changed();
    draw();
  });
  const group = cardGroup("camera-moves", "Camera moves", add, list);
  // Moves only work while the leg follows the marker; switched to another view, they are kept
  // and the leg says so instead of hiding them.
  const idle = h("p", { class: "hint" });
  const wrapper = Object.assign(h("div", { class: "field field-wide" }, group, idle), {
    refreshNotes,
    refresh() {
      draw();
      group.hidden = !follows();
      idle.hidden = follows() || !leg.keys.length;
      idle.textContent = `This leg has ${leg.keys.length} camera move${leg.keys.length === 1 ? "" : "s"}; they work when it follows the marker.`;
      wrapper.hidden = group.hidden && idle.hidden;
    },
  });
  wrapper.refresh();
  return wrapper;
}

/**
 * Waits along the leg (expert): the marker stops on the way for some seconds while the video and
 * the camera go on. One-line cards, like camera moves.
 */
function waitsField(leg: Leg, index: number, actions: ItineraryActions, movesChanged: () => void) {
  const list = h("div", { class: "camera-keys wait-list" });
  const add = h("button", { type: "button", class: "button button-small" }, "＋ Add a wait");
  const cardLeg = actions.cardKey(index);
  let cards: ReturnType<typeof itemCard>[] = [];
  const note = h("p", { class: "hint" }, "The marker stops on the way while the video goes on, e.g. while a camera move looks at a castle. A caption shows as a banner.");
  /** Applies a change to the waits, carrying camera moves over when the first wait comes or the last goes. */
  const change = (edit: () => void, rows = true) => {
    editWaits(leg, edit, actions.runSeconds(index));
    actions.legChanged(index, false);
    draw(rows);
    movesChanged();
  };
  const draw = (rows = true) => {
    add.hidden = leg.waits.length >= MAX_WAITS;
    // The tab's one hint: what a wait is. With one, its card says where its time comes from.
    note.hidden = leg.waits.length > 0;
    if (rows) {
      costs = [];
      cards = leg.waits.map(waitRow);
      list.replaceChildren(...cards);
    }
    if (!cards.length) return;
    const { waits } = actions.moments(index);
    const { shortened } = waitCost(leg.waits, actions.runSeconds(index));
    cards.forEach((card, k) => { card.refresh(); card.canWatch(waits[k] != null); card.warn(shortened); });
    costs.forEach((cost) => cost());
  };
  let costs: (() => void)[] = [];
  /** What the wait does to the leg, and the way out for those who want the leg to get longer instead (not with the trip clock, whose times say how long a leg is). */
  const costLine = (k: number) => {
    const words = h("span");
    const longer = h("button", { type: "button", class: "link-button wait-longer", on: { click: () => {
      const by = longerBy(leg, actions.runSeconds(index));
      gaveLonger(leg, actions.runSeconds(index), by);
      actions.lengthen(index, by);
      // The list was drawn again: the keyboard goes on at the card.
      document.querySelector<HTMLElement>(".leg.is-open .leg-waits details[open] > summary")?.focus({ preventScroll: true });
    } } });
    costs.push(() => {
      words.textContent = `${waitWords(leg.waits, k, actions.runSeconds(index))} `;
      const by = longerBy(leg, actions.runSeconds(index));
      longer.hidden = by < 0.05 || Boolean(actions.schedule());
      longer.textContent = `Make the leg ${by}\u00a0s longer`;
    });
    return h("p", { class: "hint wait-cost" }, words, longer);
  };
  const waitRow = (wait: Leg["waits"][number], k: number) => itemCard({ leg: cardLeg, kind: "wait", index: k, class: "camera-key leg-wait", data: { "data-wait": k },
      says: () => ({ title: `Wait ${k + 1} · ${Math.round(wait.at * 100)} %`, detail: `${wait.seconds} s${wait.note ? ` · “${wait.note}”` : ""}` }),
      watch: () => { const at = actions.moments(index).waits[k]; if (at != null) actions.editInPreview(at, index, "wait", k); } },
      cardRow("At", [
        stepper({ value: Math.round(wait.at * 100), min: 5, max: 95, step: 5, unit: "%", label: `Where wait ${k + 1} is, in % of the way`,
          onChange: (value) => change(() => {
            // Two waits at the same place would be one: the next free step instead, on past the other one.
            wait.at = freeWaitAt(leg.waits, value / 100, value / 100 - wait.at, wait) ?? wait.at;
            openCard(cardLeg, "wait", leg.waits.filter((other) => other.at < wait.at).length);
          }) }),
        removeButton(`Remove wait ${k + 1}`, () => { forgetCard(cardLeg); change(() => { leg.waits.splice(k, 1); }); }, "key-remove")]),
      cardRow("Stays", stepper({ value: wait.seconds, min: 0.5, max: () => waitMost(leg.waits, leg.waits.indexOf(wait), actions.runSeconds(index)), step: 0.5, unit: "s", label: `How long wait ${k + 1} is`, onChange: (value) => { nextWait.seconds = value; change(() => { wait.seconds = value; delete wait.auto; }, false); } })),
      cardRow("Caption", (() => {
        // A caption shows as a banner while the marker waits ("Lunch in Lyon").
        const caption = h("input", { type: "text", class: "wait-note", maxLength: WAIT_NOTE, value: wait.note, placeholder: "Caption (optional)", "aria-label": `Caption of wait ${k + 1}`,
          on: { change: () => change(() => { wait.note = caption.value.trim().slice(0, WAIT_NOTE); }, false) } }) as HTMLInputElement;
        return caption;
      })()),
      costLine(k));
  add.addEventListener("click", () => {
    // A new wait goes halfway between the last one and the end of the way, at a free 5 % step.
    const last = leg.waits.at(-1)?.at ?? 0;
    const free = freeWaitAt(leg.waits, Math.min(0.95, Math.round(((last + 1) / 2) * 20) / 20), 1);
    if (free === null) return;
    openCard(cardLeg, "wait", leg.waits.filter((wait) => wait.at < free).length);
    change(() => { leg.waits.push({ at: free, seconds: nextWait.seconds, note: "" }); });
  });
  draw();
  return Object.assign(cardGroup("leg-waits", "Waits along the leg", add, list, note), { refreshNote: () => draw(false) });
}

/**
 * "After arriving": a camera-only step during the pause at the end of the leg (or the wait,
 * with the trip clock). The marker waits; the camera shows an area or the whole trip, then moves on.
 */
function shotField(leg: Leg, index: number, lead: Leg, leadIndex: number, actions: ItineraryActions, stopsChanged: () => void) {
  const clock = Boolean(actions.schedule());
  /** A circle on arrival (a camera stop at 100 % that looks at the stop). */
  const orbit = () => lead.cameraStops.find((stop) => stop.at >= 1 && stop.view.look === "stop");
  const current = (): "none" | "orbit" | "area" | "trip" => (leg.shot ? leg.shot.kind : orbit() ? "orbit" : "none");
  const kind = segmented<"none" | "orbit" | "area" | "trip">({ value: current(), label: "Camera after arriving", choices: [
    { value: "none", text: "Stay", title: "Stay on the marker" }, { value: "orbit", text: "Circle", title: "Circle the stop" },
    { value: "area", text: "Area…", title: "Show an area" }, { value: "trip", text: "Whole trip", title: "Show the whole trip" }], onChange: (value) => choose(value) });
  const input = h("input", { type: "search", placeholder: "e.g. Mallorca, Lake Garda, Vienna airport", value: leg.shot?.kind === "area" ? leg.shot.name : "", maxLength: 100, "aria-label": "Area to show" });
  const status = h("span", { class: "hint", role: "status" }, leg.shot?.kind === "area" ? "" : "Search a place: its whole area is shown (an island, a city, an airport).");
  const form = h("form", {
    class: "inline-form field-wide", hidden: leg.shot?.kind !== "area",
    on: { submit: async (event: Event) => {
      event.preventDefault();
      const query = input.value.trim();
      if (!query) return;
      status.textContent = "Searching…";
      try {
        const area = await actions.findArea(query);
        dropOrbit();
        leg.shot = { kind: "area", name: area.name, bounds: area.bounds };
        input.value = area.name;
        status.textContent = `Shows ${area.name}.`;
        stepChanged();
      } catch (error) {
        status.textContent = (error as Error).message;
      }
    } },
  }, input, h("button", { type: "submit", class: "button button-small" }, "Set"), status);
  /** No pause of the user's own: none, or one that something else brought. */
  const noPause = () => ownPause(leg) < 1;
  /** The camera step was set or taken away (and with it a circle): the pause follows. */
  const stepChanged = () => {
    // The run is kept in step from this leg, so it must carry the stops the run's first leg has now.
    if (leg !== lead) leg.cameraStops = structuredClone(lead.cameraStops);
    const had = leg.hold;
    const said = actions.fitPause(index, leg.shot ? "step" : undefined);
    actions.legChanged(index, leg.hold !== had);
    if (said) setStatus(said, true);
  };
  /** One choice at a time: a camera step and a circle in the same pause would both play. */
  const dropOrbit = () => {
    const circle = orbit();
    if (!circle) return false;
    drop(lead.cameraStops, circle);
    return true;
  };
  // The explanation only matters once a camera step or a circle is chosen.
  const explain = h("span", { class: "hint" });
  const flat = flatNote("span", "");
  // Only a warning while it shows (checks count warnings on the page).
  const note = h("span", { class: "hint", role: "status", hidden: true });
  const drawExplain = () => {
    const value = kind.get();
    flat.hidden = value !== "orbit" || actions.viewMode() !== "2d";
    explain.hidden = value === "none" || !flat.hidden;
    explain.textContent = value === "orbit"
      ? `The camera circles the stop while the marker waits${clock ? "" : " (it sets the pause)"}, then flies back. Camera detours (above) has how far and how fast it turns.`
      : clock ? "The camera shows it while the marker waits here, then moves on."
      : "The camera shows it during the pause at the end (3 s if there was none), then moves on.";
  };
  drawExplain();
  const choose = (value: "none" | "orbit" | "area" | "trip") => {
    form.hidden = value !== "area";
    note.hidden = true;
    note.classList.remove("hint-warn");
    drawExplain();
    if (value === "none") {
      leg.shot = null;
      const had = dropOrbit();
      stepChanged();
      if (had) stopsChanged();
      return;
    }
    if (value === "trip") { const had = dropOrbit(); leg.shot = { kind: "trip", name: "", bounds: null }; stepChanged(); if (had) stopsChanged(); return; }
    if (value === "orbit") {
      // On arrival: an existing stop there becomes the circle, else a new one (a leg has at most four).
      const pause = clock || !noPause() ? actions.stopPause(leadIndex) : null;
      const there = lead.cameraStops.find((stop) => stop.at >= 1);
      const circle = newOrbit(actions.viewMode(), pause);
      if (there) Object.assign(there, circle);
      else if (lead.cameraStops.length >= MAX_CAMERA_STOPS) {
        note.textContent = `This leg already has ${MAX_CAMERA_STOPS} camera detours: remove one under Camera detours first.`;
        note.hidden = false;
        note.classList.add("hint-warn");
        kind.setValue(current());
        drawExplain();
        return;
      } else lead.cameraStops.push(circle);
      lead.cameraStops.sort((a, b) => a.at - b.at);
      leg.shot = null;
      actions.fitCircle(leadIndex, there ?? circle);
      // The run is kept in step from this leg, so it must carry the stops the run's first leg has now.
      if (leg !== lead) leg.cameraStops = structuredClone(lead.cameraStops);
      actions.legChanged(index, false);
      stopsChanged();
      return;
    }
    input.focus();
  };
  const field = h("div", { class: "field field-wide shot-field", "data-shot": index },
    h("span", { class: "field-label" }, "After arriving"),
    kind,
    form,
    explain,
    flat,
    note);
  // Camera stops changed (e.g. the circle removed there): show what plays now.
  return Object.assign(field, { refresh: () => { if (kind.get() !== "area" || leg.shot) { kind.setValue(current()); form.hidden = kind.get() !== "area"; drawExplain(); } } });
}

/**
 * Free 3D: the leg's own tilt and turn, or the video's. While a leg with its own angle is open,
 * the editor map shows it and tilting or turning the map changes it.
 */
/** The video's tilt and turn in words, for the leg's "Video (…)": "tilt 50°, with the route". */
function videoAngleWords(actions: ItineraryActions) {
  const { pitch, bearing, turn } = actions.videoLegDefaults();
  return `tilt ${pitch}°, ${turn === "route" ? "with the route" : `turn ${bearing}°`}`;
}

function angleFields(leg: Leg, index: number, actions: ItineraryActions, inherits: (select: HTMLSelectElement) => HTMLElement) {
  const changed = () => actions.legChanged(index, false);
  const which = h("select", { "aria-label": "Camera angle of this leg" },
    h("option", { value: "auto", selected: !leg.angle }, `Video (${videoAngleWords(actions)})`),
    h("option", { value: "own", selected: Boolean(leg.angle) }, "Own angle"));
  const own = h("div", { class: "angle-fields field-wide", hidden: !leg.angle });
  const draw = () => {
    const angle = leg.angle;
    if (!angle) { own.replaceChildren(); return; }
    const turnKind = segmented<"fixed" | "route">({ value: angle.bearing === "route" ? "route" : "fixed", label: "Turn of this leg",
      choices: [{ value: "fixed", text: "Fixed" }, { value: "route", text: "With the route", title: "Faces the way the marker travels" }],
      onChange: (value) => {
        angle.bearing = value === "route" ? "route" : actions.mapAngle().bearing;
        draw();
        changed();
      } });
    own.replaceChildren(
      h("label", { class: "mini-field" }, "Tilt", stepper({ value: angle.pitch, min: 0, max: MAX_PITCH, step: 5, unit: "°", label: "Tilt of this leg", onChange: (value) => { angle.pitch = value; changed(); } })),
      h("div", { class: "mini-field" }, "Turn", turnKind),
      angle.bearing !== "route"
        ? h("label", { class: "mini-field" }, "Degrees", stepper({ value: angle.bearing, min: -180, max: 180, step: 5, unit: "°", label: "Turn of this leg", onChange: (value) => { angle.bearing = value; changed(); } }))
        : "",
      h("button", { type: "button", class: "button button-small button-ghost", title: "Take the tilt and turn the map shows now",
        on: { click: () => { const map = actions.mapAngle(); angle.pitch = map.pitch; if (angle.bearing !== "route") angle.bearing = map.bearing; draw(); changed(); } } }, icon("my_location", 16), "Use the map's angle"),
      h("span", { class: "hint" }, "While this leg is open, the map shows its angle; tilt or turn the map to change it."));
  };
  which.addEventListener("change", () => {
    leg.angle = which.value === "own" ? { ...actions.mapAngle() } : null;
    own.hidden = !leg.angle;
    draw();
    changed();
  });
  draw();
  return h("div", { class: "field field-wide" }, h("span", { class: "field-label" }, "Camera angle"), inherits(which), own);
}

function legNote(leg: Leg, index: number, states: LegStates): [text: string, kind: string] {
  if (states.pending.has(index)) return ["Waiting for the routing server…", "hint hint-busy"];
  if (states.failed.has(index)) return ["Routing failed, drawn as a straight line.", "hint hint-warn"];
  if (leg.mode === "gpx" && !leg.track) return ["Load a GPX track for this leg.", "hint"];
  return [MODES[leg.mode].hint, "hint"];
}

const OVERLAP_NAMES: Record<VideoSettings["overlap"], string> = { group: "Group (+1)", side: "Side by side", combine: "Combined marker" };
const CAMERA_WORDS: Record<Exclude<Leg["camera"], "auto">, string> = { follow: "follows the marker", overview: "whole leg", fixed: "fixed place" };
const EASING_WORDS: Record<string, string> = { linear: "steady pace", gentle: "gentle motion", snappy: "snappy motion", "ease-in": "slow start", "ease-out": "slow end" };

/**
 * The folded "All settings" value: what this leg sets itself instead of taking the video's
 * setting ("zoom 8.5 · dashed line · slows down"), or "video settings". Pause, other moves, detours, waits,
 * points and the camera step are on the row's pills, so they aren't repeated here.
 */
function legOwnSettings(leg: Leg, actions: ItineraryActions): string {
  const own = [
    leg.camera !== "auto" ? CAMERA_WORDS[leg.camera] : "",
    leg.zoom !== null ? `zoom ${leg.zoom}` : "",
    zoomOnArrival(leg) ? `zoom ${zoomOnArrival(leg)!.zoom} on arrival` : "",
    leg.angle && actions.freeView() ? "own angle" : "",
    leg.markerShape !== "auto" ? `${SHAPE_NAMES[leg.markerShape].toLowerCase()} marker` : "",
    leg.line !== "solid" ? `${leg.line} line` : "",
    EASING_WORDS[leg.easing] ?? "",
    leg.curve ? `${CURVE_INFO[leg.curve].label.toLowerCase()} camera` : "",
    leg.moveOn !== null ? `moves on in ${leg.moveOn} s` : leg.moveOnCurve || (leg.blend !== null && leg.hold < MOVE_ON) ? "own moving on" : "",
    leg.overlap !== "auto" && actions.teamsEnabled() ? OVERLAP_NAMES[leg.overlap].toLowerCase() : "",
  ].filter(Boolean);
  return own.length ? own.join(" · ") : "video settings";
}

/** One pill in a closed leg's row: an icon and a short word or number; `said` is the same in words. */
interface LegPill { kind: string; text: string; said: string; glyph?: IconName; warn?: boolean }

/** At most this many pills in a closed row, then "+n" (trip clock: its times take more of the row). */
const MAX_PILLS = 3;
const MAX_PILLS_CLOCK = 2;
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/**
 * What a closed leg's row shows about the leg, most important first: its routing state, the camera
 * step after it, points, the pause, camera detours, camera moves and waits. The ✎ of a duration set
 * by hand and the event ⚑ have their own places in the row.
 */
function legPills(leg: Leg, index: number, states: LegStates, actions: ItineraryActions): { pills: LegPill[]; busy: boolean; warn: boolean } {
  const pills: LegPill[] = [];
  const busy = states.pending.has(index);
  const failed = states.failed.has(index);
  const noTrack = leg.mode === "gpx" && !leg.track;
  if (busy) pills.push({ kind: "state", text: "routing…", said: "Waiting for the routing server" });
  else if (failed) pills.push({ kind: "state", text: "straight", said: "Routing failed, drawn as a straight line", glyph: "warning", warn: true });
  else if (noTrack) pills.push({ kind: "state", text: "no track", said: "No GPX track loaded", warn: true });
  if (leg.shot) {
    const name = leg.shot.kind === "trip" ? "whole trip" : leg.shot.name;
    pills.push({ kind: "step", text: name, said: `Camera step: ${name}`, glyph: "map" });
  }
  if (leg.points.length && actions.pointsOn()) {
    const total = leg.points.reduce((sum, award) => sum + award.value, 0);
    const text = `${total > 0 ? "+" : total < 0 ? "−" : "±"}${Math.abs(total)}`;
    pills.push({ kind: "points", text, said: `${total >= 0 ? "Wins" : "Loses"} ${plural(Math.abs(total), "point")}`, glyph: "emoji_events" });
  }
  if (!actions.schedule() && leg.hold > 0 && !actions.runOf(index)?.endsAtBend) {
    pills.push({ kind: "pause", text: `${leg.hold} s`, said: `Pause ${leg.hold} s at the end`, glyph: "pause" });
  }
  if (leg.cameraStops.length) pills.push({ kind: "detours", text: String(leg.cameraStops.length), said: plural(leg.cameraStops.length, "camera detour"), glyph: "alt_route" });
  if (leg.keys.length) pills.push({ kind: "moves", text: String(leg.keys.length), said: plural(leg.keys.length, "camera move"), glyph: "videocam" });
  if (leg.waits.length) pills.push({ kind: "waits", text: String(leg.waits.length), said: plural(leg.waits.length, "wait"), glyph: "hourglass_empty" });
  const look = lookById(actions.looks.project(), leg.look);
  if (look) pills.push({ kind: "look", text: look.name, said: `Map look: ${look.name}`, glyph: "palette" });
  return { pills, busy, warn: failed || noTrack };
}

/**
 * Draws a closed row's pills into its `.leg-flag` (one per row, `data-leg-flag`, is-busy / is-warn for
 * the routing state) and the sentence a screen reader hears (`.leg-said`, the row's description).
 * The pills are aria-hidden: the sentence says all of them, the "+n" ones included; so does the title.
 */
function drawLegFlag(flag: HTMLElement, leg: Leg, index: number, states: LegStates, actions: ItineraryActions) {
  const { pills, busy, warn } = legPills(leg, index, states, actions);
  const most = actions.schedule() ? MAX_PILLS_CLOCK : MAX_PILLS;
  const shown = pills.length > most ? pills.slice(0, most - 1) : pills;
  const rest = pills.length - shown.length;
  flag.className = `leg-flag${busy ? " is-busy" : ""}${warn ? " is-warn" : ""}`;
  flag.replaceChildren(...shown.map((pill) => h("span", { class: `leg-pill leg-pill-${pill.kind}${pill.warn ? " is-warn" : ""}` },
    ...(pill.glyph ? [icon(pill.glyph, 14)] : []), h("span", { class: "leg-pill-text" }, pill.text))),
  ...(rest ? [h("span", { class: "leg-pill leg-pill-more" }, `+${rest}`)] : []));
  const said = pills.map((pill) => pill.said).join(", ");
  flag.title = said;
  const sentence = flag.parentElement?.querySelector<HTMLElement>(".leg-said");
  if (sentence) sentence.textContent = said ? `${said}.` : "";
}

/** The actions the list was drawn with: closed rows redraw their pills after small changes (`updateLegNotes`). */
let listActions: ItineraryActions | null = null;

/** The settings of an open leg: how it travels, how long, and the rest folded away. */
function legBody(team: Team, leg: Leg, index: number, states: LegStates, actions: ItineraryActions, ends: () => string) {
  const modes = h("div", { class: "modes", role: "radiogroup", "aria-label": `Travel mode for leg ${index + 1}` },
    ...MODE_ORDER.map((mode) => h("button", {
      type: "button", role: "radio", class: "mode", title: MODES[mode].label,
      "aria-checked": String(leg.mode === mode), "aria-label": MODES[mode].label,
      on: { click: () => actions.setMode(index, mode) },
    }, h("span", { class: "mode-icon", "aria-hidden": "true" }, MODES[mode].icon), h("span", { class: "mode-name" }, MODES[mode].label))));
  const times = actions.schedule();
  const duration = times ? clockPanel(index, actions) : legDuration(leg, index, actions);
  const [note, noteClass] = legNote(leg, index, states);
  const gpxInput = h("input", { type: "file", accept: ".gpx,application/gpx+xml,application/xml,text/xml", class: "sr-only",
    on: { change: () => { const file = gpxInput.files?.[0]; if (file) actions.loadGpx(index, file); } } });
  const foldValue = h("span", { class: "more-value leg-more-value" });
  const drawFoldValue = () => { foldValue.textContent = legOwnSettings(leg, actions); };
  drawFoldValue();
  const body = legDetails(leg, index, actions, team.legs[actions.runStart(index)], drawFoldValue);
  const key = drawerKey(team.id, index);
  const run = actions.runOf(index);
  // The map's look on this leg, and how it changes where it does.
  const lookChanged = () => { refreshLook(); actions.legChanged(index, false); };
  const lookField = lookSelect({ label: "Map look", none: () => `Video (${nameOf(actions.looks.project().theme)})`, get: () => leg.look, set: (id) => { leg.look = id; lookChanged(); } }, actions.looks);
  const lookFold = lookChangeFold(leg, lookFoldOpen, (open) => { lookFoldOpen = open; }, lookChanged, actions.looks);
  const lookHidden = h("p", { class: "hint", "data-look-hidden": index });
  const refreshLook = () => {
    lookHidden.textContent = actions.hiddenLook(index);
    lookHidden.hidden = !lookHidden.textContent;
    lookField.refresh();
    lookFold.refresh();
    lookFold.hidden = !changesAt(team.legs, actions.runStart(index));
  };
  refreshLook();
  legRefreshers.add({ root: lookField, run: refreshLook });
  // Named by its stops: on phones the drawer covers the list that would tell which leg it is.
  const drawer = legDrawer(body, ends(), closeLegSettings);
  legRefreshers.add({ root: drawer, run: () => { drawer.querySelector(".drawer-title")!.textContent = ends(); } });
  const opener = h("button", {
    type: "button", class: "leg-more-button", "aria-haspopup": "dialog", "aria-expanded": String(openDrawer === key),
    on: { click: () => { openDrawer = key; drawer.show(); drawer.focusTab(); opener.setAttribute("aria-expanded", "true"); } },
  }, h("span", { class: "leg-more-title" }, "All settings", h("span", { class: "leg-more-arrow", "aria-hidden": "true" }, "›")), foldValue);
  drawer.onClose = () => { closeLegSettings(); opener.setAttribute("aria-expanded", "false"); opener.focus({ preventScroll: true }); };
  if (openDrawer === key) requestAnimationFrame(() => drawer.show());
  return h("div", { class: "leg-open" },
    modes,
    run ? h("p", { class: "hint leg-run-note" }, `Part of one leg from ${run.from} to ${run.to} through bend points: its look, camera and motion apply to all of it${run.endsAtBend ? ", and it pauses only at the end" : ""}.`) : null,
    h("p", { class: noteClass, "data-leg-note": index, role: "status" }, note, states.failed.has(index) ? " " : null, states.failed.has(index) ? retryButton() : null),
    leg.mode === "gpx" ? h("label", { class: "file-button" }, gpxInput, leg.track ? `GPX loaded (${leg.track.length} points) · replace` : "Load GPX track for this leg") : null,
    leg.mode === "gpx" && leg.track ? trackStopButton(index, actions) : null,
    leg.mode === "gpx" && leg.track ? activityField(leg, index, actions) : null,
    h("div", { class: "leg-info" }, h("div", { class: "leg-info-item" }, h("span", { class: "field-label" }, times ? "Times" : "Duration"), duration), body.pauseItem, body.eventItem(),
      editTarget("look", h("div", { class: "leg-info-item leg-look" }, h("span", { class: "field-label" }, "Map look"), lookField, lookHidden, lookFold))),
    opener,
    drawer,
  );
}

/**
 * "Make a stop on the track": the summit of a way up and down in one file. A menu, because a finger doesn't hit a summit
 * on the map: the track's highest (or farthest) place, and where the play head is.
 */
function trackStopButton(index: number, actions: ItineraryActions) {
  const button = h("button", { type: "button", class: "track-stop-button", "aria-haspopup": "menu", on: { click: () => {
    const places = actions.trackStops(index);
    if (typeof places === "string") return showMenu(button, [{ label: "", detail: places, icon: icon("info", 16) }], "Cuts this leg in two", { start: true });
    showMenu(button, [
      ...places.map(({ label, detail, add }): MenuItem => ({ label, detail, icon: icon("place", 18), action: add })),
      { label: "", detail: `Anywhere else: ${previewCovers() ? "stop the preview there, then Add → Stop here; or hold a finger on the track on the map" : "move the play head there, or right-click the track on the map"}.`, icon: icon("info", 16) },
    ], "Cuts this leg in two", { start: true });
  } } }, icon("place", 18), "Make a stop on the track");
  return button;
}

/** Whether the leg cards show how the look changes (kept for the next leg). */
let lookFoldOpen = false;

/** The open drawer moves when the picture changes between the map and the video. */
let placeDrawer = () => {};
let drawerView = playhead.view;
onPlayhead(() => {
  if (playhead.view === drawerView) return;
  drawerView = playhead.view;
  placeDrawer();
});

/** The tab the settings drawer was left on (kept for the next leg). */
let drawerTab = "Look";

/**
 * The settings drawer of the open leg: tabs Look | Camera | Timing (| Teams) over the leg's own settings.
 * It lives in the leg's body (so the leg's fields stay under their leg), but is drawn fixed: beside the list
 * over the map's edge when the screen is wide, over the list itself (with a Back button) when it is not.
 */
function legDrawer(details: HTMLElement, title: string, closed: () => void) {
  const groups = Array.from(details.querySelectorAll<HTMLElement>(":scope > .detail-group"));
  const names = groups.map((group) => group.querySelector("h3")!.textContent!);
  const tabs = h("div", { class: "drawer-tabs", role: "tablist" });
  const select = (name: string, focus = false) => {
    if (!names.includes(name)) name = names[0];
    drawerTab = name;
    groups.forEach((group, at) => { group.hidden = names[at] !== name; });
    tabs.querySelectorAll<HTMLElement>("[role=tab]").forEach((tab) => {
      const on = tab.dataset.tab === name;
      tab.setAttribute("aria-selected", String(on));
      tab.tabIndex = on ? 0 : -1;
      if (on && focus) tab.focus();
    });
  };
  const dots = () => tabs.querySelectorAll<HTMLElement>("[role=tab]").forEach((tab) => {
    const group = groups[names.indexOf(tab.dataset.tab!)];
    tab.classList.toggle("has-own", Boolean(group?.querySelector(".is-own")));
  });
  tabs.append(...names.map((name) => h("button", {
    type: "button", role: "tab", class: "drawer-tab", "data-tab": name, "aria-selected": "false",
    on: {
      click: () => select(name),
      keydown: (event: KeyboardEvent) => {
        const at = names.indexOf(name) + (event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0);
        if (at !== names.indexOf(name) && at >= 0 && at < names.length) { event.preventDefault(); select(names[at], true); }
      },
    },
  }, name)));
  const back = h("button", { type: "button", class: "button button-ghost drawer-back", on: { click: () => api.hide(true) } }, icon("chevron_left", 18), h("span", {}, "Back"));
  const root = h("div", { class: "leg-drawer", role: "dialog", "aria-label": `${title}: all settings`, hidden: true },
    h("div", { class: "drawer-head" }, back, h("strong", { class: "drawer-title" }, title)),
    tabs, details);
  const place = () => {
    const panel = document.querySelector(".panel")?.getBoundingClientRect();
    // On phones the sheet's handle stays free, to make the sheet (and the drawer with it) taller.
    const handle = document.querySelector("#sheet-handle")?.getBoundingClientRect();
    if (!panel) return;
    // The video and the close-up leave no room beside the list: then it lies over the list, as in a smaller window.
    const wide = window.innerWidth >= 1280 && playhead.view === "map" && !document.querySelector("#leg-closeup:not([hidden])");
    const width = wide ? Math.min(384, window.innerWidth - panel.right - 24) : panel.width;
    // Beside the list it stops above the timeline, so Play and the timeline stay in reach.
    // Over the list on a computer the status line stays in sight: its messages come with Undo.
    const top = handle?.height ? handle.bottom : wide ? panel.top : document.querySelector("#status")?.getBoundingClientRect().bottom ?? panel.top;
    // On phones what is said meanwhile stands under the drawer (styles.css).
    const said = document.querySelector<HTMLElement>("#status");
    const foot = handle?.height ? said?.offsetHeight ?? 0 : 0;
    const bottom = wide ? document.querySelector(".map-stage")?.getBoundingClientRect().bottom ?? panel.bottom : panel.bottom - foot;
    root.style.cssText = `left:${wide ? panel.right : panel.left}px;top:${top}px;width:${width}px;height:${bottom - top}px`;
    root.classList.toggle("is-overlay", wide);
  };
  // It follows the list and the map: the window, the phone's sheet or the timeline can change their size.
  const sizes = new ResizeObserver(() => { if (!root.isConnected) sizes.disconnect(); else if (!root.hidden) place(); });
  const api = Object.assign(root, {
    onClose: closed,
    show() {
      if (!root.isConnected) return;
      root.hidden = false;
      place();
      select(drawerTab);
      for (const element of Array.from(document.querySelectorAll(".panel, .map-stage, #leg-closeup, #status"))) sizes.observe(element);
      placeDrawer = () => { if (root.isConnected && !root.hidden) place(); };
    },
    /** The person opened it: the keyboard goes on in it, at its tab. What was said before has no place under it. */
    focusTab() { document.querySelector<HTMLElement>("#status")!.dataset.old = ""; tabs.querySelector<HTMLElement>("[aria-selected=true]")?.focus({ preventScroll: true }); },
    hide(focus: boolean) { root.hidden = true; sizes.disconnect(); if (focus) api.onClose(); else closed(); },
  });
  root.addEventListener("keydown", (event) => { if (event.key === "Escape" && !root.hidden) { event.stopPropagation(); api.hide(true); } });
  select(drawerTab);
  dots();
  details.addEventListener("change", dots);
  details.addEventListener("click", () => requestAnimationFrame(dots));
  return api;
}

function legItem(team: Team, leg: Leg, index: number, states: LegStates, actions: ItineraryActions, ends: () => string) {
  const selection: Selection = { kind: "leg", index };
  const times = actions.schedule();
  const flag = h("span", { class: "leg-flag", "data-leg-flag": index, "aria-hidden": "true" });
  const saidId = `leg-said-${team.id}-${index}`;
  const summary = h("button", {
    type: "button", class: "leg-summary", "aria-expanded": "false",
    "aria-label": `Leg ${index + 1}: ${MODES[leg.mode].label}. Change how it travels`, "aria-describedby": saidId,
  },
  h("span", { class: "leg-icon", "aria-hidden": "true" }, leg.icon),
  h("span", { class: "leg-mode" }, MODES[leg.mode].label),
  leg.event ? h("span", { class: "leg-event", title: `Event: ${leg.event}` }, "⚑") : null,
  flag,
  h("span", { class: "sr-only leg-said", id: saidId }),
  h("span", { class: "leg-time", "data-clock-summary": times ? index : undefined },
    times ? clockSummary(times, index) : `${leg.duration} s${leg.autoDuration ? "" : " ✎"}`),
  h("span", { class: "leg-chevron", "aria-hidden": "true" }, "›"));
  const item = h("li", { class: "leg", style: `--leg-color: ${leg.color}`, "data-leg": index, "data-kind": "leg", "data-index": index },
    h("span", { class: `leg-line leg-line-${leg.line}`, "aria-hidden": "true" }),
    h("div", { class: "leg-body" }, summary, h("div", { class: "item-body" })),
  );
  drawLegFlag(flag, leg, index, states, actions);
  summary.addEventListener("click", () => toggle(item, selection, actions));
  bodies.set(item, () => legBody(team, leg, index, states, actions, ends));
  return item;
}

// --- Sections ---------------------------------------------------------------------------
// A section is a named part of the trip: the stretch between two cuts for "Export in parts". Its header
// sits between the stop where it begins and the leg out of it. With no sections there are no headers.

/** Sections folded in the list ("team:key"): what is on screen, not part of the project or its undo history. */
const folded = new Set<string>();
const foldKey = (team: Team, key: string) => `${team.id}:${key}`;

/** Folds or unfolds a section: its rows are hidden, its header says so. */
function setFolded(list: HTMLElement, key: string, on: boolean) {
  if (on) folded.add(key);
  else folded.delete(key);
  for (const row of Array.from(list.children) as HTMLElement[]) {
    if (row.dataset.section === key) row.hidden = on;
    if (row.dataset.sectionHead === key) {
      row.classList.toggle("is-folded", on);
      row.querySelector(".section-fold")?.setAttribute("aria-expanded", String(!on));
    }
  }
}

/** A header's second line: from where to where, how many stops, how long. */
function sectionInfo(team: Team, section: Section, stops: Stop[], actions: ItineraryActions) {
  const seconds = actions.schedule() ? null : team.legs.slice(section.from, section.to).reduce((sum, leg) => sum + leg.duration + leg.hold, 0);
  const count = stops.slice(section.from, section.to + 1).filter((stop) => stop.showMarker).length;
  return [`${stops[section.from].name} → ${stops[section.to].name}`, `${count} ${count === 1 ? "stop" : "stops"}`,
    seconds === null ? "" : formatTime(seconds), section.title ? "🎬 title card" : ""].filter(Boolean).join(" · ");
}

/** The headers' second lines after a stop's name, a leg's seconds or a pause changed (the list stays as it is). */
export function updateSectionInfos(list: HTMLElement, project: Project, team: Team, actions: ItineraryActions) {
  if (partTeam(project) !== team) return;
  const infos = list.querySelectorAll<HTMLElement>(".section-info");
  const sections = infos.length ? sectionsOf(project) : [];
  if (infos.length === sections.length) sections.forEach((section, i) => { infos[i].textContent = sectionInfo(team, section, teamStops(project, team), actions); });
}

function sectionHead(project: Project, team: Team, section: Section, stops: Stop[], actions: ItineraryActions) {
  const key = foldKey(team, section.key);
  const legs = team.legs.slice(section.from, section.to);
  const name = h("input", {
    class: "section-name", value: section.name, maxLength: 40, placeholder: `Section ${section.number}`, "aria-label": `Name of section ${section.number}`,
    on: { change: () => actions.renameSection(section.key, name.value) },
  });
  const fold = h("button", {
    type: "button", class: "icon-button section-fold", "aria-expanded": String(!folded.has(key)), "aria-label": `Fold section ${section.number}`, title: "Fold or unfold this section",
    on: { click: () => setFolded(head.parentElement!, key, !folded.has(key)) },
  }, icon("expand_more", 20));
  const more: HTMLButtonElement = h("button", {
    type: "button", class: "icon-button", title: "More actions", "aria-label": `More actions for section ${section.number}`, "aria-haspopup": "menu",
    on: { click: () => {
      const places = cutCandidates(project);
      const at = places.findIndex(({ stop }) => stop.id === section.key);
      const free = (step: -1 | 1) => section.number > 1 && at >= 0 && places[at + step] && !project.video.cuts.includes(places[at + step].stop.id);
      const list = head.parentElement!;
      const heads = Array.from(list.children).filter((row) => (row as HTMLElement).dataset.sectionHead) as HTMLElement[];
      const allFolded = heads.every((row) => row.classList.contains("is-folded"));
      showMenu(more, [
        { icon: "🎬", label: section.title ? "Turn the title card off" : "Show as title in the video", detail: "A 2.5 s card with the name as the team leaves", action: () => actions.setSectionTitle(section.key, !section.title) },
        { icon: icon("play_arrow", 18), label: "Watch from here", detail: "Opens the preview where this section begins", action: () => actions.watchSection(section.key) },
        section.number > 1 ? { icon: icon("remove", 18), label: `Join with section ${section.number - 1}`, detail: "The stops stay; this section's name goes", action: () => actions.joinSection(section.key) } : null,
        free(-1) ? { icon: "↑", label: "Start one stop earlier", action: () => actions.moveSection(section.key, -1) } : null,
        free(1) ? { icon: "↓", label: "Start one stop later", action: () => actions.moveSection(section.key, 1) } : null,
        { icon: icon("expand_more", 18), label: allFolded ? "Unfold all sections" : "Fold all sections", action: () => heads.forEach((row) => setFolded(list, row.dataset.sectionHead!, !allFolded)) },
      ].filter(Boolean) as Parameters<typeof showMenu>[1], name.value || `Section ${section.number}`);
    } },
  }, "⋯");
  const head = h("li", { class: `section-head${folded.has(key) ? " is-folded" : ""}`, "data-section-head": key, "aria-label": `Section ${section.number}` },
    fold,
    h("span", { class: "section-number", "aria-hidden": "true" }, String(section.number)),
    name,
    more,
    h("span", { class: "section-info" }, sectionInfo(team, section, stops, actions)),
    // Folded, the legs are told by their pictures.
    h("span", { class: "section-icons", "aria-hidden": "true" }, legs.slice(0, 8).map((leg) => leg.icon).join("")));
  return head;
}

// --- The list ------------------------------------------------------------------------

/** A new, empty trip: three clear ways to start. */
function emptyState(project: Project, team: Team, actions: ItineraryActions) {
  if (project.teams.length > 1) {
    return h("li", { class: "empty" }, h("p", {}, `${team.name} has no stops yet. Search a place, or right-click (long-press) a stop of another team on the map to start there.`));
  }
  const option = (icon: string, title: string, text: string, onClick: () => void) =>
    h("button", { type: "button", class: "start-option", on: { click: onClick } },
      h("span", { class: "start-icon", "aria-hidden": "true" }, icon), h("b", {}, title), h("span", {}, text));
  return h("li", { class: "empty empty-start" },
    h("p", { class: "start-title" }, "Where does your trip go?"),
    h("div", { class: "start-options" },
      option("🔍", "Search a place", "Type a city, a station, a list like “Berlin; Prague” or a flight number.", actions.focusSearch),
      option("✦", "Start from the demo", "A ready-made trip to look at and change.", () => actions.loadExample("solo")),
      option("📷", "From your photos", "Pick holiday photos: where and when they were taken becomes the route.", actions.fromPhotos),
      option("⤒", "Import GPX", "Tracks from your watch, phone or a route planner.", actions.importGpx)),
    actions.teamsEnabled() ? h("button", { type: "button", class: "link-button", on: { click: () => actions.loadExample("race") } }, "Or start from the team race demo") : null,
    h("p", { class: "hint" }, "You can also right-click the map (long-press on phones) to put a stop right there."));
}

export function renderItinerary(list: HTMLElement, project: Project, team: Team, states: LegStates, actions: ItineraryActions, selected: Selection) {
  listActions = actions;
  // The drawer goes with its leg, however that was closed (Escape, another row, another team).
  if (selected?.kind !== "leg" || openDrawer !== drawerKey(team.id, selected.index)) closeLegSettings();
  const stops = teamStops(project, team);
  list.classList.toggle("is-empty", !stops.length);
  if (!stops.length) {
    list.replaceChildren(emptyState(project, team, actions));
    return;
  }
  let number = 0;
  const items: HTMLElement[] = [];
  // Sections (the cuts the person made as parts of the trip) belong to one team: headers show in its list.
  const owner = partTeam(project) === team;
  const sections = owner ? sectionsOf(project) : [];
  if (!owner && project.teams.length > 1 && sectionsOf(project).length) {
    items.push(h("li", { class: "section-note" }, `Sections follow ${partTeam(project).name}. `,
      h("button", { type: "button", class: "link-button", on: { click: () => actions.sectionTeam() } }, "Change")));
  }
  const rowOf = (row: HTMLElement, section: Section | undefined) => {
    if (!section) return row;
    const key = foldKey(team, section.key);
    row.dataset.section = key;
    row.hidden = folded.has(key);
    return row;
  };
  if (sections[0]) items.push(sectionHead(project, team, sections[0], stops, actions));
  stops.forEach((stop, i) => {
    if (stop.showMarker) number += 1;
    items.push(rowOf(stopItem(project, team, stop, i, number, actions), sections.find((section) => i >= section.from && i <= section.to)));
    // A section begins at the stop its team leaves: its header sits between that stop and the leg out of it.
    const begins = sections.find((section) => section.number > 1 && section.from === i);
    if (begins) items.push(sectionHead(project, team, begins, stops, actions));
    if (team.legs[i]) items.push(rowOf(legItem(team, team.legs[i], i, states, actions, () => `${stops[i].name} → ${stops[i + 1].name}`), sections.find((section) => i >= section.from && i < section.to)));
  });
  const join = joinControl(team, actions);
  if (join) items.push(join);
  const back = keepPhotoFocus();
  list.replaceChildren(...items);
  if (selected) openItem(list, list.querySelector<HTMLElement>(`:scope > [data-kind="${selected.kind}"][data-index="${selected.index}"]`));
  back();
}

/** "Meet Team 2 at Linz" / "Ride with Team 2 to Wien" at the end of a team's route. */
function joinControl(team: Team, actions: ItineraryActions) {
  const options = actions.joinOptions();
  if (!options.length) return null;
  const select = h("select", { "aria-label": `Join another team after ${team.name}'s last stop` },
    ...options.map((option, i) => h("option", { value: String(i) }, option.label)));
  return h("li", { class: "join" },
    h("span", { class: "join-icon", "aria-hidden": "true" }, "⇄"),
    h("div", { class: "join-body" },
      h("span", { class: "field-label" }, "Join another team"),
      h("div", { class: "inline-form" }, select,
        h("button", { type: "button", class: "button button-small", on: { click: () => actions.join(options[Number(select.value)]) } }, "Add")),
      h("span", { class: "hint" }, "Meet: go there on your own. Ride: follow their stops and legs from a stop you share, drawn as one line.")));
}

/** Seconds for a leg. "auto" means it follows the distance; changing it fixes it, ↺ goes back to auto. */
function legDuration(leg: Leg, index: number, actions: ItineraryActions) {
  const field = stepper({
    value: leg.duration, min: 1, max: 60, step: 0.5, unit: "s", label: `Duration of leg ${index + 1} in seconds`,
    onChange: (value) => {
      leg.duration = value;
      leg.autoDuration = false;
      field.querySelector(".leg-auto")?.remove();
      // The way back to automatic shows right away, not only after the list is redrawn.
      if (!field.querySelector(".stepper-reset")) field.append(reset());
      actions.legChanged(index, false);
    },
  });
  const reset = () => h("button", {
    type: "button", class: "stepper-button stepper-reset", title: "Back to automatic (by distance)", "aria-label": `Automatic duration for leg ${index + 1}`,
    on: { click: () => { actions.autoDuration(index); actions.legChanged(index, true); } },
  }, "↺");
  field.classList.add("leg-duration");
  // "auto" is a word about the value, not its unit: it sits after the box.
  if (leg.autoDuration) field.append(h("span", { class: "stepper-words leg-auto" }, "auto"));
  else field.append(reset());
  return field;
}

// --- Trip clock -------------------------------------------------------------------

const clockSummary = (schedule: LegTimes[], index: number) => `${schedule[index].conflict ? "⚠ " : ""}${legTimesText(schedule, index, index)}`;

/** The leave and arrive times of an open leg. */
function clockPanel(index: number, actions: ItineraryActions) {
  const field = actions.legTimes(index);
  legRefreshers.add({ root: field.element, run: field.refresh });
  field.element.dataset.clock = String(index);
  field.element.append(h("span", { class: "hint" }, "Times with ~ are estimated from distance and mode. Leaving later than the arrival before means waiting there."));
  return field.element;
}

/** Updates the times in the leg rows in place (estimates change when an earlier leg changes). */
export function updateLegTimes(list: HTMLElement, legs: Leg[], schedule: LegTimes[] | null) {
  list.querySelectorAll<HTMLElement>(".leg").forEach((element) => {
    const index = Number(element.dataset.leg);
    const leg = legs[index];
    const time = element.querySelector(".leg-time");
    if (!leg || !time) return;
    if (schedule) { if (schedule[index]) time.textContent = clockSummary(schedule, index); }
    else time.textContent = `${leg.duration} s${leg.autoDuration ? "" : " ✎"}`;
  });
}

/** "Try again" after a failed leg; handled by the editor (`data-retry`). */
const retryButton = () => h("button", { type: "button", class: "link-button", "data-retry": "" }, "Try again");

/** Updates only the leg notes and flags, so typing in the list isn't interrupted while routes come in. */
export function updateLegNotes(list: HTMLElement, legs: Leg[], states: LegStates) {
  list.querySelectorAll<HTMLElement>("[data-leg-note]").forEach((element) => {
    const index = Number(element.dataset.legNote);
    if (!legs[index]) return;
    const [text, kind] = legNote(legs[index], index, states);
    element.className = kind;
    element.replaceChildren(text);
    if (states.failed.has(index)) element.append(" ", retryButton());
  });
  list.querySelectorAll<HTMLElement>("[data-leg-flag]").forEach((element) => {
    const index = Number(element.dataset.legFlag);
    if (!legs[index] || !listActions) return;
    drawLegFlag(element, legs[index], index, states, listActions);
  });
}

/** "3 stops · 0:24" above the list: the team's stops, and the length of the video (trip clock: the team's times). */
export function renderSummary(summary: HTMLElement, project: Project, team: Team, schedule: LegTimes[] | null) {
  const stops = team.stopIds.length;
  const label = `${stops} stop${stops === 1 ? "" : "s"}`;
  if (!stops) summary.textContent = "No stops yet";
  else if (schedule?.length) summary.textContent = `${label} · ${formatClock(schedule[0].depart)}–${formatClock(schedule[schedule.length - 1].arrive)}`;
  else {
    // The whole video, opening and ending included, as in the dock: two different totals would be a riddle.
    const seconds = projectDuration(project);
    summary.textContent = seconds ? `${label} · ${videoClock(seconds + project.video.intro + endingSeconds(project))}` : label;
  }
}

// --- Teams ---------------------------------------------------------------------

export interface TeamActions {
  select(index: number): void;
  /** Adds a team that starts with the active team's first `shared` stops (0 = its own route). */
  add(shared: number): void;
  remove(index: number): void;
  changed(redraw: boolean): void;
  chooseImage(team: Team): void;
  /** The video's marker shape and ring for a leg (its own shape, else the video's). */
  markerOf(leg?: Pick<Leg, "markerShape">, team?: Team): MarkerSettings;
  /** Shows the timing settings (trip clock) in the video tab. */
  openTiming(): void;
}

const openTeam = new Set<string>();

/** Opens the team settings the next time the teams are drawn (e.g. right after adding a team). */
export const openTeamSettings = () => openTeam.add("team");

/** "Marker: 🦊", "Own picture" or "Marker: each leg's emoji", for the settings row. */
function markerSummary(team: Team) {
  if (team.image) return "Own picture";
  if (team.mark) return `Marker “${team.mark}”`;
  return "Marker: each leg's emoji";
}

/** Team chips above the itinerary, the active team's settings, and "add team". */
export function renderTeams(root: HTMLElement, below: HTMLElement, project: Project, active: number, enabled: boolean, actions: TeamActions) {
  const team = project.teams[active];
  const multi = project.teams.length > 1;
  // Each chip shows the team's marker as the video draws it, so a team is recognisable at a glance.
  const chips = project.teams.map((other, index) => h("button", {
    type: "button", class: "team-chip", role: "tab", "aria-selected": String(index === active), style: `--team-color: ${other.color}`,
    title: index === active ? `${other.name}: name, colour and marker` : `Show ${other.name}'s route`,
    "aria-expanded": index === active ? String(openTeam.has("team")) : null,
    on: { click: () => {
      if (index !== active) return actions.select(index);
      // Tapping the active team again opens (or closes) its settings.
      settings.open = !settings.open;
      if (settings.open) settings.scrollIntoView({ block: "nearest", behavior: "smooth" });
    } },
  }, markerPreview(markerLook(other, other.legs[0], multi, actions.markerOf(other.legs[0], other)), 22, "marker-preview team-marker"), other.name));

  const name = h("input", { value: team.name, maxLength: 40, "aria-label": "Team name",
    on: { change: () => { team.name = name.value.trim() || team.name; name.value = team.name; actions.changed(true); } } });
  const color = h("input", { type: "color", value: team.color, "aria-label": "Team color",
    on: { change: () => { team.color = color.value; actions.changed(true); } } });

  const stops = teamStops(project, team);
  const shareSelect = h("select", { "aria-label": "Where the new team starts" },
    h("option", { value: "0" }, "Its own route"),
    ...stops.map((stop, i) => h("option", { value: String(i + 1), selected: i === 0 }, i === 0 ? `Together from ${stop.name}` : `Together until ${stop.name}`)));
  const addForm = h("div", { class: "inline-form" },
    shareSelect,
    h("button", { type: "button", class: "button button-small", on: { click: () => actions.add(Number(shareSelect.value)) } }, "Add team"));

  // The row says what it holds and shows the marker, so it doesn't read as an empty extra.
  const summary = h("span", { class: "settings-summary" },
    markerPreview(markerLook(team, team.legs[0], multi, actions.markerOf(team.legs[0], team)), 28),
    h("span", { class: "settings-summary-text" },
      h("strong", {}, enabled ? team.name : "Moving marker"),
      h("span", {}, enabled ? `${markerSummary(team)} · name, colour, timing` : `${markerSummary(team)} · change it here`)));
  const settings = remembered(openTeam, "team", summary,
    h("div", { class: "team-settings" },
      enabled ? field("Name", name) : null,
      enabled ? field("Color", color) : null,
      markerFields(team, multi, actions),
      enabled && project.teams.length < MAX_TEAMS ? h("div", { class: "field field-wide" },
        h("span", { class: "field-label" }, "Another team"),
        addForm,
        h("span", { class: "hint" }, "Teams run at the same time, each with its own marker. Shared stops make the route split and join.")) : null,
      enabled ? h("div", { class: "field field-wide" },
        h("span", { class: "field-label" }, "Timing"),
        h("div", { class: "inline-form" },
          h("button", { type: "button", class: "button button-small", on: { click: actions.openTiming } }, project.timing.mode === "clock" ? "⏱ Trip clock is on · settings" : "⏱ Different start times & waits…")),
        h("span", { class: "hint" }, "With the trip clock, legs leave and arrive at times of day. Teams can start late, wait, take detours and meet when their times match.")) : null,
      multi ? h("button", { type: "button", class: "button button-small button-ghost field-wide danger", on: { click: () => actions.remove(active) } }, `Delete ${team.name}`) : null,
    ));
  settings.classList.add("team-more");
  settings.id = "team-settings";
  settings.addEventListener("toggle", () => root.querySelector(".team-chip[aria-expanded]")?.setAttribute("aria-expanded", String(settings.open)));
  const quickAdd = project.teams.length < MAX_TEAMS ? h("button", {
    type: "button", class: "team-chip team-add", title: `New team, starting together with ${team.name}`,
    on: { click: () => actions.add(Math.min(1, team.stopIds.length)) },
  }, "＋ Team") : null;
  // With teams, their settings sit under the team chips; travelling alone, the marker
  // settings are an extra below the list.
  root.replaceChildren(...(enabled ? [h("div", { class: "team-chips", "aria-label": "Teams" }, ...chips, quickAdd), settings] : []));
  root.hidden = !enabled;
  below.replaceChildren(...(enabled ? [] : [settings]));
}

const isWindows = () => /Windows/i.test(navigator.userAgent);

/**
 * What the moving marker shows: each leg's emoji (default), or the team's own letter, word,
 * emoji or flag, or a picture. With its own marker, a small badge can show the travel mode.
 */
function markerFields(team: Team, multi: boolean, actions: TeamActions) {
  const text = h("input", {
    value: team.mark, maxLength: 12, placeholder: "Leg emoji", class: "mark-input", "aria-label": "Marker text: a letter, word, emoji or flag",
    on: { change: () => { team.mark = cleanMark(text.value); text.value = team.mark; actions.changed(true); } },
  });
  const badge = h("input", { type: "checkbox", checked: team.modeBadge, on: { change: () => { team.modeBadge = badge.checked; actions.changed(true); } } });
  const own = hasOwnMarker(team);
  const flag = !team.image && flagCode(team.mark);
  // Flags inside longer text stay emoji; Windows shows those as two letters.
  const looseFlag = !team.image && !flag && /[\u{1F1E6}-\u{1F1FF}]/u.test(team.mark);
  const hint = team.image ? "The picture stays the same on every leg."
    : flag ? "Flags are drawn as a picture, so they look the same on every device and in the video."
    : looseFlag && isWindows() ? "Windows shows flags as two letters, also in videos exported here. Use the flag on its own (then it's drawn as a picture), or use a picture."
    : team.mark ? "Stays the same on every leg. Empty it to show each leg's emoji again."
    : "Empty: each leg's emoji (🚗, 🚆, ✈️…). Or something that stays the same: a letter, a word, an emoji or a flag (A, Anna, 🦊, 🇩🇪).";
  return h("div", { class: "field field-wide marker-field" },
    h("span", { class: "field-label" }, "Marker"),
    h("div", { class: "inline-form" },
      markerPreview(markerLook(team, team.legs[0], multi, actions.markerOf(team.legs[0], team)), 40, "marker-preview marker-preview-large"),
      team.image ? null : text,
      h("button", { type: "button", class: "button button-small", on: { click: () => actions.chooseImage(team) } }, team.image ? "Change picture" : "Use a picture"),
      team.image ? h("button", { type: "button", class: "button button-small button-ghost", on: { click: () => { team.image = null; actions.changed(true); } } }, "Remove") : null),
    h("span", { class: looseFlag && isWindows() ? "hint hint-warn" : "hint" }, hint),
    own ? h("label", { class: "switch" }, badge, h("span", {}, "Small badge with the travel mode (each leg's emoji)")) : null,
    shapeField(team, actions),
    team.image ? pictureSection(team, actions) : null);
}

/** The team's own marker shape (else the video's); a leg's own shape still wins. */
function shapeField(team: Team, actions: TeamActions) {
  const video = actions.markerOf(undefined, { ...team, markerShape: "auto" }).shape;
  const select = h("select", { "aria-label": "Marker shape of this team", class: "team-shape",
    on: { change: () => { team.markerShape = select.value as Team["markerShape"]; actions.changed(true); } } },
    h("option", { value: "auto", selected: team.markerShape === "auto" }, `Video (${SHAPE_NAMES[video]})`),
    ...SHAPES.map((shape) => h("option", { value: shape, selected: team.markerShape === shape }, SHAPE_NAMES[shape])));
  return h("label", { class: "field field-row" }, h("span", { class: "field-label" }, "Marker shape"), select);
}

/** How far the picture may be moved (shares of the marker's body) before the body would show an edge. */
function panLimit(team: Team) {
  const picture = team.image ? decodedImage(team.image) : undefined;
  const aspect = picture && picture.naturalHeight ? picture.naturalWidth / picture.naturalHeight : 1;
  return { x: Math.max(0, (team.imageCrop.zoom * Math.max(1, aspect) - 1) / 2), y: Math.max(0, (team.imageCrop.zoom * Math.max(1, 1 / aspect) - 1) / 2) };
}

/**
 * Which part of the picture shows in the marker: zoom, and move it by dragging the preview or
 * with the arrow buttons (so it works with a keyboard and on a phone too).
 */
function pictureSection(team: Team, actions: TeamActions) {
  const crop = team.imageCrop;
  const preview = h("div", { class: "crop-preview-box", title: "Drag to move the picture" });
  const readout = h("output", { class: "range-value" });
  const draw = () => {
    preview.replaceChildren(markerPreview(markerLook(team, team.legs[0], false, actions.markerOf(team.legs[0], team)), 96, "marker-preview crop-preview"));
    readout.textContent = `${crop.zoom.toFixed(2).replace(/0$/, "")}×`;
  };
  const apply = () => {
    const limit = panLimit(team);
    crop.x = Math.max(-limit.x, Math.min(limit.x, crop.x));
    crop.y = Math.max(-limit.y, Math.min(limit.y, crop.y));
    draw();
    actions.changed(false);
  };
  const zoom = h("input", { type: "range", min: "1", max: "3", step: "0.05", value: String(crop.zoom), "aria-label": "Picture zoom",
    on: { input: () => { crop.zoom = Number(zoom.value); apply(); } } });
  let drag: { x: number; y: number } | null = null;
  preview.addEventListener("pointerdown", (event) => { drag = { x: event.clientX, y: event.clientY }; preview.setPointerCapture(event.pointerId); });
  preview.addEventListener("pointermove", (event) => {
    if (!drag) return;
    // The picture follows the pointer; the body is about three quarters of the preview.
    crop.x += (event.clientX - drag.x) / 72;
    crop.y += (event.clientY - drag.y) / 72;
    drag = { x: event.clientX, y: event.clientY };
    apply();
  });
  preview.addEventListener("pointerup", () => { drag = null; });
  preview.addEventListener("pointercancel", () => { drag = null; });
  const nudge = (label: string, dx: number, dy: number) => h("button", { type: "button", class: "button button-small button-ghost", "aria-label": `Move the picture ${label}`,
    on: { click: () => { crop.x += dx; crop.y += dy; apply(); } } }, { left: "←", right: "→", up: "↑", down: "↓" }[label]!);
  const reset = h("button", { type: "button", class: "button button-small button-ghost", on: { click: () => { Object.assign(crop, { zoom: 1, x: 0, y: 0 }); zoom.value = "1"; apply(); } } }, "Reset");
  draw();
  return h("details", { class: "more crop-section" },
    h("summary", {}, "Picture section", h("span", { class: "hint" }, " · zoom and move")),
    h("div", { class: "crop-editor" }, preview,
      h("div", { class: "crop-controls" },
        h("label", { class: "field field-row range-row" }, h("span", { class: "field-label" }, "Zoom"), zoom, readout),
        h("div", { class: "inline-form" }, nudge("left", -0.05, 0), nudge("up", 0, -0.05), nudge("down", 0, 0.05), nudge("right", 0.05, 0), reset),
        h("p", { class: "hint" }, "Choose which part of the picture shows. Drag the marker, or use the arrows."))));
}

// --- Pictures on the map --------------------------------------------------------

export interface PictureActions {
  add(): void;
  remove(index: number): void;
  changed(redraw: boolean): void;
}

export function renderPictures(root: HTMLElement, pictures: MapPicture[], actions: PictureActions) {
  const items = pictures.map((picture, index) => {
    const label = h("input", { value: picture.label, maxLength: 60, placeholder: "Caption", "aria-label": `Caption of picture ${index + 1}`,
      on: { change: () => { picture.label = label.value.trim(); actions.changed(false); } } });
    return h("li", { class: "picture" },
      h("span", { class: "picture-thumb", style: `background-image: url("${picture.image}")`, "aria-hidden": "true" }),
      h("div", { class: "picture-fields" },
        label,
        h("div", { class: "picture-row" },
          h("label", { class: "mini-field" }, "Size", stepper({ value: picture.size, min: 0.5, max: 3, step: 0.25, unit: "×", label: "Picture size", onChange: (value) => { picture.size = value; actions.changed(true); } })),
          h("label", { class: "mini-field" }, "Appears at", stepper({ value: picture.appearAt, min: 0, max: 600, step: 0.5, unit: "s", label: "Second the picture appears", onChange: (value) => { picture.appearAt = value; actions.changed(false); } })))),
      removeButton(`Remove picture ${index + 1}`, () => actions.remove(index)),
    );
  });
  root.replaceChildren(
    h("ul", { class: "pictures" }, ...items),
    h("button", { type: "button", class: "button button-light button-small", on: { click: actions.add } }, "＋ Add a picture to the map"),
    h("p", { class: "hint" }, pictures.length
      ? "Drag pictures on the map in edit mode. \"Appears at\" 0 shows it from the start."
      : "Highlight sights or meeting points with your own pictures. New pictures land in the middle of the map."),
  );
}

export { formatTime };
