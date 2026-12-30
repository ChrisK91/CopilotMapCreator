import { editorBlocked } from "../model/playhead";
import { MAX_STOP_PHOTOS } from "../model/project";
import type { Stop } from "../model/types";
import { isLink, linkName, loadPicture, MAX_PICTURE_BYTES, pictureUrl } from "../services/pictureLink";
import { addStatus, setBusy, setStatus, takesText } from "../view/dom";
import { pickFiles, readPhoto } from "../view/images";
import { refreshPhotoArea, type LinkDraft } from "../view/itinerary";

// Photos for the open stop: chosen as files, pasted, dropped on its photo area, or from a link. All go through `add`.

/** Copied pictures come uncompressed from some programs. */
const MAX_COPIED_BYTES = 50 * 1024 * 1024;
/** Files named in one message; the others are counted. */
const MAX_NAMES = 5;

export interface StopPhotoHooks {
  /** The stop whose photo area is open and visible, if any. */
  openStop(): Stop | null;
  photosEnabled(): boolean;
  /** Finds the stop again after a wait (`keepStop`). */
  keep(stop: Stop): () => Stop | null;
  /** Photos were added to the stop; `said` goes in front of what that changed. */
  changed(stop: Stop, said: string): void;
}

interface OpenDraft extends LinkDraft { stop(): Stop | null; cancel: AbortController }

interface NamedPicture { name: string; data: Blob }
/** What wasn't added, the reason first: a phone's status line cuts long lists short. */
function notAdded(reason: string, names: string[]) {
  if (!names.length) return "";
  const some = names.slice(0, MAX_NAMES).map((name) => (name.length > 40 ? `${name.slice(0, 39)}…` : name)).join(", ");
  return `Not added, ${reason}: ${some}${names.length > MAX_NAMES ? ` and ${names.length - MAX_NAMES} more` : ""}.`;
}
const FULL = `a stop can have ${MAX_STOP_PHOTOS} photos`;

const named = (files: File[]): NamedPicture[] => files.map((data) => ({ name: data.name || "The picture", data }));

export function setupStopPhotos(hooks: StopPhotoHooks) {
  /**
   * Adds pictures to a stop, as many as fit, and returns what to say about those that weren't added. `read` is called
   * at once (a browser gives the clipboard only right after a tap) and may take its time: the trip can change meanwhile.
   * With `signal` aborted nothing is added.
   */
  async function add(stop: Stop, limit: number, read: () => Promise<NamedPicture[]> | NamedPicture[], signal?: AbortSignal): Promise<{ added: number; problem: string }> {
    const again = hooks.keep(stop);
    const pictures = await read();
    if (!pictures.length) return { added: 0, problem: "" };
    const room = () => MAX_STOP_PHOTOS - (again() ?? stop).photos.length;
    const ready: { name: string; image: string }[] = [];
    const big: string[] = [];
    const broken: string[] = [];
    const extra: string[] = [];
    // One at a time: decoded, a photo takes a lot of memory.
    for (const { name, data } of pictures) {
      if (ready.length >= room()) extra.push(name);
      else if (data.size > limit) big.push(name);
      else await readPhoto(data).then((image) => ready.push({ name, image }), () => broken.push(name));
    }
    if (signal?.aborted) return { added: 0, problem: "" };
    const now = again();
    if (!now) return { added: 0, problem: `The trip changed while the photos were being read, and ${stop.name} isn't in it any more: they weren't added.` };
    // More may have been added to it in the meantime.
    const fit = ready.splice(0, Math.max(0, room()));
    extra.unshift(...ready.map(({ name }) => name));
    if (fit.length) {
      now.photos.push(...fit.map(({ image }) => image));
      hooks.changed(now, `Added ${fit.length === 1 ? "a photo" : `${fit.length} photos`} to ${now.name}.`);
    }
    const problem = [notAdded("can't be read", broken), notAdded(`over ${limit / 1024 / 1024} MB`, big), notAdded(FULL, extra)].filter(Boolean).join(" ");
    return { added: fit.length, problem };
  }

  /** `add` for files and copied pictures: what goes wrong is said in the status line. */
  async function addPhotos(stop: Stop, limit: number, read: () => Promise<NamedPicture[]> | NamedPicture[]) {
    try {
      const { problem } = await add(stop, limit, read);
      if (problem) addStatus(problem);
    } catch (error) {
      setStatus((error as Error).message);
    }
  }

  // --- From a link ---

  let draft: OpenDraft | null = null;
  let loads = 0;
  const draftOf = (stop: Stop) => (draft && draft.stop() === stop ? draft : null);

  function openLink(stop: Stop, text = "") {
    // (One that is loading goes on.)
    draft = { text, loading: false, problem: "", stop: hooks.keep(stop), cancel: new AbortController() };
    refreshPhotoArea("link-field", true);
  }

  function closeLink() {
    draft?.cancel.abort();
    draft = null;
    refreshPhotoArea("link");
  }

  async function addLink(stop: Stop) {
    const mine = draftOf(stop);
    if (!mine || mine.loading) return;
    const done = (problem: string) => {
      if (mine.cancel.signal.aborted) return; // closed meanwhile
      mine.loading = false;
      mine.problem = problem;
      // Said at the field; in the status line if its stop isn't open any more.
      const shown = hooks.openStop();
      if (shown && draftOf(shown) === mine) refreshPhotoArea();
      else setStatus(problem);
    };
    let url: string;
    try {
      url = pictureUrl(mine.text);
    } catch (error) {
      return done((error as Error).message);
    }
    mine.loading = true;
    mine.problem = "";
    refreshPhotoArea();
    const busy = `photo-link-${loads += 1}`;
    setBusy(busy, "Loading the picture…", () => { mine.cancel.abort(); if (draft === mine) closeLink(); });
    try {
      const { added, problem } = await add(stop, MAX_PICTURE_BYTES, async () => [{ name: linkName(url), data: await loadPicture(url, mine.cancel.signal) }], mine.cancel.signal);
      if (!added) return done(problem);
      if (draft === mine) closeLink();
    } catch (error) {
      done((error as Error).message);
    } finally {
      setBusy(busy, "");
    }
  }

  // --- Paste ---

  /** The Paste button. The clipboard is asked for in the tap itself: Safari allows it only then. */
  function paste(stop: Stop) {
    const again = hooks.keep(stop);
    return addPhotos(stop, MAX_COPIED_BYTES, async () => {
      let items: ClipboardItem[];
      try {
        items = await navigator.clipboard.read();
      } catch (error) {
        throw new Error((error as Error).name === "NotAllowedError"
          ? "Nothing was pasted. Allow pasting, or use Add photos."
          : "The clipboard can't be read here. Use Add photos.");
      }
      const pictures: NamedPicture[] = [];
      for (const item of items) {
        const type = item.types.find((name) => name.startsWith("image/"));
        if (type) pictures.push({ name: "The copied picture", data: await item.getType(type) });
      }
      if (pictures.length) return pictures;
      const words = items.find((item) => item.types.includes("text/plain"));
      const text = words ? await (await words.getType("text/plain")).text() : "";
      const now = again();
      if (!isLink(text) || !now) throw new Error("There is no picture to paste. Copy one first.");
      openLink(now, text.trim());
      setStatus("You copied a link. Press Add to load its picture.");
      return [];
    });
  }

  document.addEventListener("paste", (event) => {
    if (event.defaultPrevented || editorBlocked() || document.querySelector("dialog[open]")) return;
    // Fields keep what is pasted into them; only the link's field takes a picture, when there is no text with it.
    const inLink = (event.target as Element | null)?.closest?.(".photo-link") && !event.clipboardData?.types.includes("text/plain");
    if (takesText(event.target) && !inLink) return;
    // Only here and now: the clipboard's files are gone after the event.
    const files = Array.from(event.clipboardData?.files ?? []).filter((file) => file.type.startsWith("image/"));
    if (!files.length) return;
    event.preventDefault();
    const stop = hooks.openStop();
    if (stop) void addPhotos(stop, MAX_COPIED_BYTES, () => named(files));
    else setStatus(hooks.photosEnabled() ? "Open a stop first, then paste the picture." : "Arrival photos is off. Switch it on in the ⋯ menu, open a stop and paste again.");
  });

  // --- Dropping on the photo area. The window's own handler (`controller/photos.ts`) asks here first. ---

  /** The photo area a drag is over, if it carries files or a link. */
  function areaOf({ target, dataTransfer }: DragEvent): HTMLElement | null {
    const types = dataTransfer?.types ?? [];
    if (editorBlocked() || !(types.includes("Files") || types.includes("text/uri-list"))) return null;
    return (target as Element | null)?.closest?.<HTMLElement>(".stop-photos") ?? null;
  }

  const highlight = (area: HTMLElement | null) => {
    document.querySelectorAll(".stop-photos.is-drop").forEach((other) => { if (other !== area) other.classList.remove("is-drop"); });
    area?.classList.add("is-drop");
  };

  /** True: what is dragged can be dropped here, on the stop's photos. */
  function dragOver(event: DragEvent): boolean {
    const area = areaOf(event);
    highlight(area);
    return area !== null;
  }

  /** True: what was dropped is for the stop. */
  function dropped(event: DragEvent): boolean {
    const area = areaOf(event);
    highlight(null);
    const stop = area && hooks.openStop();
    if (!stop) return false;
    const files = Array.from(event.dataTransfer!.files);
    if (files.length) {
      void addPhotos(stop, MAX_PICTURE_BYTES, () => named(files));
      return true;
    }
    const link = event.dataTransfer!.getData("text/uri-list").split(/\r?\n/).find((line) => line && !line.startsWith("#")) ?? "";
    if (stop.photos.length >= MAX_STOP_PHOTOS) setStatus(`Not added, ${FULL}.`);
    else if (isLink(link) || /^data:image\//i.test(link)) openLink(stop, link);
    else setStatus("This link can't be used.");
    return true;
  }

  return {
    choose: (stop: Stop) => addPhotos(stop, MAX_PICTURE_BYTES, async () => named(await pickFiles())),
    /** Null where the browser can't hand over the clipboard on a tap. */
    paste: typeof navigator.clipboard?.read === "function" ? (stop: Stop) => void paste(stop) : null,
    link: {
      of: (stop: Stop): LinkDraft | null => draftOf(stop),
      toggle: (stop: Stop) => (draftOf(stop) ? closeLink() : openLink(stop)),
      close: closeLink,
      add: (stop: Stop) => void addLink(stop),
    },
    dragOver,
    dropped,
    dragLeft: () => highlight(null),
  };
}
