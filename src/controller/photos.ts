import { dayOf, groupPhotos, guessMode, middlePhoto, minutesOfDay } from "../model/photoTrip";
import { MAX_DAYS } from "../model/clock";
import { allPictures, MAX_IMAGE_LENGTH, MAX_STOPS } from "../model/project";
import { editorBlocked } from "../model/playhead";
import { store } from "../model/store";
import type { LegMode } from "../model/types";
import { placeNameAt } from "../services/geocoding";
import { PHOTO_SIDE } from "../services/encode";
import { photoPreview, readPhotos, type PhotoInfo } from "../services/photos";
import { $, h, setBusy, setStatus, takesText } from "../view/dom";
import { renderPhotoProblem, renderPhotoReview, type PhotoProblem, type ReviewState } from "../view/photoImport";

// A trip from photos: read where and when they were taken, group them into places, let the
// person check the result, then add it as stops. The photos stay in the browser; only the
// position of each place goes to Nominatim, once, for its name.

export interface PlannedStop {
  name: string;
  lat: number;
  lng: number;
  label: string;
  /** Arrival photos (data URLs, `PHOTO_SIDE`): the chosen one first. */
  photos: string[];
  /** Trip clock minutes (after midnight of the first day) of the first and last photo here. */
  arrive: number;
  depart: number;
  /** How the trip got here from the stop before. */
  mode: LegMode;
}

export interface PhotoPlan {
  stops: PlannedStop[];
  useClock: boolean;
  /** Replace the active team's route instead of adding after it. */
  replace: boolean;
}

export interface PhotoHandlers {
  /** The active team already has stops. */
  hasTrip(): boolean;
  apply(plan: PhotoPlan): void;
  /** What is dragged is over the open stop's photo area, or was dropped there: it is for that stop. */
  stopArea: { dragOver(event: DragEvent): boolean; dropped(event: DragEvent): boolean; dragLeft(): void };
}

/** Photos, and files whose type the phone didn't say (Android pickers sometimes don't): they are read and checked. Not a project file, which may have no type either. */
const isPhoto = (file: File) => !/\.json$/i.test(file.name) && (file.type.startsWith("image/") || file.type === "" || /\.(jpe?g|heic|heif)$/i.test(file.name));

export function setupPhotos(handlers: PhotoHandlers) {
  const dialog = $<HTMLDialogElement>("#photos-panel");
  const input = h("input", { type: "file", multiple: true, accept: "image/*,.heic,.heif", hidden: true });
  document.body.append(input);
  // Each reading gets a number; lookups of an earlier one stop when a new one starts or the dialog closes.
  let session = 0;

  dialog.addEventListener("click", (event) => {
    if (event.target === dialog || (event.target as HTMLElement).closest("[data-close]")) dialog.close();
  });
  dialog.addEventListener("close", () => { session += 1; });
  input.addEventListener("change", () => {
    const files = Array.from(input.files ?? []);
    input.value = "";
    if (files.length) start(files);
  });

  // Photos dropped anywhere on the editor start the same way, except on the open stop's photos. A dropped file never opens in place of the app, which
  // would lose the trip or the export under way; while the editor can't be used it does nothing.
  // Nor does a dropped link, wherever it lands; a text field takes it as text.
  const strayLink = ({ dataTransfer, target }: DragEvent) => dataTransfer !== null && dataTransfer.types.includes("text/uri-list") && !dataTransfer.types.includes("Files") && !takesText(target);
  window.addEventListener("dragover", (event) => {
    const files = event.dataTransfer?.types.includes("Files");
    if (handlers.stopArea.dragOver(event) || files) event.preventDefault();
    else if (strayLink(event)) {
      event.preventDefault();
      event.dataTransfer!.dropEffect = "none";
    }
  });
  window.addEventListener("dragleave", (event) => { if (!event.relatedTarget) handlers.stopArea.dragLeft(); });
  window.addEventListener("drop", (event) => {
    if (handlers.stopArea.dropped(event) || strayLink(event)) return event.preventDefault();
    if (!event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    const files = Array.from(event.dataTransfer.files).filter(isPhoto);
    if (files.length && !editorBlocked()) start(files);
  });

  /** No photo could be placed: the dialog says what was found and why, instead of nothing happening. */
  function showProblem(problem: PhotoProblem) {
    renderPhotoProblem(dialog, problem, () => {
      dialog.close();
      input.click();
    });
    if (!dialog.open) dialog.showModal();
    setStatus(problem.error ? "Photos couldn't be read." : "No locations in these photos; see the note.");
  }

  async function start(all: File[]) {
    const files = all.filter(isPhoto);
    if (!files.length) {
      showProblem({ files: all.length, withTime: 0, withLocation: 0, unreadable: all.length, error: "they aren't JPEG or HEIC photos" });
      return;
    }
    const current = ++session;
    setBusy("photos", `Reading ${files.length} photos…`);
    let reading;
    try {
      reading = await readPhotos(files, (done) => setBusy("photos", `Reading photos ${done}/${files.length}…`));
    } catch (error) {
      // Never fail silently: say what went wrong in the dialog.
      showProblem({ files: files.length, withTime: 0, withLocation: 0, unreadable: files.length, error: (error as Error).message || "unknown error" });
      return;
    } finally {
      setBusy("photos", "");
    }
    if (current !== session) return;
    const { photos, skipped } = reading;
    if (!photos.length) {
      showProblem({ files: files.length, withTime: reading.withTime, withLocation: reading.withLocation, unreadable: reading.unreadable, error: null });
      return;
    }
    const room = MAX_STOPS - store.project.stops.length;
    const groups = groupPhotos(photos).slice(0, Math.max(1, room));
    const days = new Set(photos.map((photo) => dayOf(photo.local))).size;
    // Another one opens over the dialog, or while the photos are made ready, with a shared link: they aren't for that one.
    const trip = store.project;
    const state: ReviewState = {
      stops: groups.map((stop, i) => ({
        stop, chosen: !stop.passing, name: `Place ${i + 1}`, renamed: false,
        pick: stop.photos.indexOf(middlePhoto(stop)), preview: undefined, mode: "road", modeSet: false,
      })),
      used: photos.length, skipped, days,
      hasTrip: handlers.hasTrip(),
      useClock: !handlers.hasTrip() || store.project.timing.mode === "clock",
      usePhotos: true,
      dayLabels: days > 1,
      replace: false,
    };
    guessModes(state, photos);

    let updateRow = (_index: number) => {};
    const draw = () => {
      updateRow = renderPhotoReview(dialog, state, {
        chosenChanged() {
          guessModes(state, photos);
          draw();
        },
        nextPhoto(index) {
          const item = state.stops[index];
          if (item.stop.photos.length < 2) return;
          item.pick = (item.pick + 1) % item.stop.photos.length;
          item.preview = undefined;
          updateRow(index);
          loadPreview(index);
        },
        async apply() {
          dialog.close();
          setBusy("photos", "Adding stops…");
          try {
            const planned = await plan(state, photos, (done, all) => setBusy("photos", `Preparing photos ${done}/${all}…`));
            if (store.project === trip) handlers.apply(planned);
            else setStatus("The trip changed while the photos were being prepared, so they weren't added. Choose them again from the ⋯ menu.");
          } finally {
            setBusy("photos", "");
          }
        },
      });
    };
    const loadPreview = async (index: number) => {
      const item = state.stops[index];
      const pick = item.pick;
      const preview = await photoPreview(photos[item.stop.photos[pick]].file);
      if (current !== session || item.pick !== pick) return;
      item.preview = preview;
      updateRow(index);
    };
    draw();
    dialog.showModal();

    // Previews and names arrive one after another; the chosen places first.
    const order = state.stops.map((_, i) => i).sort((a, b) => Number(state.stops[b].chosen) - Number(state.stops[a].chosen));
    (async () => {
      for (const index of order) {
        if (current !== session) return;
        await loadPreview(index);
      }
    })();
    for (const index of order) {
      if (current !== session) return;
      const item = state.stops[index];
      const name = await placeNameAt(item.stop.lat, item.stop.lng);
      if (current !== session) return;
      if (name && !item.renamed) {
        item.name = name;
        updateRow(index);
      }
    }
  }

  return {
    /** Opens the file picker for photos. */
    choose: () => input.click(),
  };
}

/** Minutes after midnight of the trip's first day, so later days stay later days. */
const clockMinutes = (local: number, firstDay: number) =>
  Math.min(MAX_DAYS * 1440 - 1, (dayOf(local) - firstDay) * 1440 + minutesOfDay(local));

/** Guesses how the trip went on between chosen places, unless the person picked it. */
function guessModes(state: ReviewState, photos: PhotoInfo[]) {
  let previous: ReviewState["stops"][number] | null = null;
  for (const item of state.stops) {
    if (!item.chosen) continue;
    if (previous && !item.modeSet) item.mode = guessMode(photos, previous.stop, item.stop);
    previous = item;
  }
}

/** Photos added per place besides the chosen one (a short slideshow). */
const EXTRA_PHOTOS = 2;

/** Room for all pictures of a project, so that its file stays under the 50 MB the app opens. */
const PICTURE_ROOM = 45 * 1024 * 1024;
/** No photo gets less than this: about 700 px. */
const LEAST_PHOTO = 60_000;

/** How long each of `count` new photos may be (`MAX_IMAGE_LENGTH` at most), next to the pictures that stay. */
function photoBudget(count: number, replace: boolean): number {
  const { stops, teams, pictures } = store.project;
  // The stops of the only team go when its route is replaced.
  const kept = allPictures({ stops: replace && teams.length === 1 ? [] : stops, teams, pictures });
  const room = PICTURE_ROOM - kept.reduce((sum, picture) => sum + picture.length, 0);
  return Math.max(LEAST_PHOTO, Math.min(MAX_IMAGE_LENGTH, Math.floor(room / Math.max(1, count))));
}

/** The stops to add, in order, with names, times, day labels and arrival photos. */
async function plan(state: ReviewState, photos: PhotoInfo[], onProgress: (done: number, all: number) => void): Promise<PhotoPlan> {
  const chosen = state.stops.filter((item) => item.chosen);
  const count = state.usePhotos ? chosen.reduce((sum, { stop }) => sum + Math.min(1 + EXTRA_PHOTOS, stop.photos.length), 0) : 0;
  const budget = photoBudget(count, state.replace);
  let done = 0;
  // Read again: the previews of the review are small.
  const sharp = (index: number) => {
    onProgress(done += 1, count);
    return photoPreview(photos[index].file, PHOTO_SIDE, budget);
  };
  const firstDay = chosen.length ? dayOf(chosen[0].stop.firstLocal) : 0;
  let lastDay = -1;
  const stops: PlannedStop[] = [];
  for (const item of chosen) {
    const day = dayOf(item.stop.firstLocal);
    const label = state.dayLabels && day !== lastDay ? `Day ${day - firstDay + 1}` : "";
    lastDay = day;
    const pictures: string[] = [];
    if (state.usePhotos) {
      // The chosen photo first, then up to two more from the place, spread over the visit.
      const picked = await sharp(item.stop.photos[item.pick]);
      if (picked) pictures.push(picked);
      const others = item.stop.photos.filter((_, k) => k !== item.pick);
      const extra = Math.min(EXTRA_PHOTOS, others.length);
      for (let k = 0; k < extra; k += 1) {
        const preview = await sharp(others[Math.floor(((k + 0.5) * others.length) / extra)]);
        if (preview) pictures.push(preview);
      }
    }
    stops.push({
      name: item.name.trim() || "Place", lat: item.stop.lat, lng: item.stop.lng, label, photos: pictures,
      arrive: clockMinutes(item.stop.firstLocal, firstDay), depart: clockMinutes(item.stop.lastLocal, firstDay), mode: item.mode,
    });
  }
  return { stops, useClock: state.useClock, replace: state.replace };
}
