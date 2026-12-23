// Where the video stands and what the picture area shows: shared by the dock (which moves it), the editor
// map (the ring at the play head) and the keys. Editing state, so it isn't saved with the trip.

/** What a picture shows, as a view of the camera (the zoom of the video's frame). */
export interface PictureView { center: [number, number]; zoom: number; pitch: number; bearing: number }
/** The two pictures as the camera sees them: the editor sets how to ask the map, the dock what the video shows. */
export const pictures = { map: (): PictureView | null => null, video: null as PictureView | null };
/** What the picture area shows now ("Use this view", a detour that holds a view): the map inside the video's frame, or the video. */
export const pictureView = () => (playhead.view === "video" ? pictures.video : pictures.map());

export const playhead = {
  /** Seconds of the whole video (also while a part is previewed). */
  time: 0,
  /** The picture area shows the editor map or the video. */
  view: "map" as "map" | "video",
  /** The video is being rendered: nothing may be edited until it is done. */
  rendering: false,
  /** A phone's preview covers the editor. */
  covers: false,
};

/** The editor can't be reached: no shortcuts, no dropped photos. */
export const editorBlocked = () => playhead.rendering || playhead.covers;

const listeners = new Set<() => void>();
export function onPlayhead(listener: () => void) {
  listeners.add(listener);
}
export function setPlayhead(change: Partial<typeof playhead>) {
  Object.assign(playhead, change);
  listeners.forEach((listener) => listener());
}
