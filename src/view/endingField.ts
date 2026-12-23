import { endingSeconds, endingTurns, FAST_TURN, goesAround, TURNING_SECONDS } from "../model/ending";
import { pictures, playhead } from "../model/playhead";
import type { Project, VideoSettings } from "../model/types";
import { h } from "./dom";

// "Ending shows": the choice, its words and what it writes, the same in the Video tab and on a phone's Ending card.

type Shows = VideoSettings["endShows"];
const NAMES: Record<Shows, string> = { auto: "Automatic", turn: "Turning globe", view: "The map's view", stop: "The last stop" };

/**
 * Fills the select. The globe's own choice can only be made there, but stays shown when the map is made flat. The map's
 * view can be chosen once there is one: saved, or on screen to be taken. On a phone the preview's card covers the map.
 */
export function drawEndingChoice(select: HTMLSelectElement, { video }: Project, card = false) {
  if (!select.options.length) select.append(...Object.entries(NAMES).map(([value, name]) => new Option(name, value)));
  const [, turn, view] = Array.from(select.options);
  turn.disabled = video.view !== "globe";
  turn.text = turn.disabled ? "Turning globe (globe only)" : NAMES.turn;
  view.disabled = !video.endView && !mapShown();
  view.text = !view.disabled ? NAMES.view : card ? "The map's view (set it in the Video tab)" : "The map's view (show the map first)";
  select.value = video.endShows;
}

/** Whether the map is on screen, so that its view can be taken: nobody saves a view unseen. */
export const mapShown = () => playhead.view === "map" && pictures.map() !== null;

/** Ends the video on what the map shows inside the video's frame now. False: the map isn't on screen. */
export function takeEndView({ video }: Project): boolean {
  const view = mapShown() ? pictures.map() : null;
  if (!view) return false;
  const { center, zoom, pitch, bearing } = view;
  video.endView = { name: "Your view", center: [center[0], center[1]], zoom, pitch, bearing };
  video.endShows = "view";
  return true;
}

/** Writes the choice; "The map's view" goes back to the one saved before, and takes one only when there is none. */
export function chooseEnding(project: Project, shows: Shows): boolean {
  if (shows === "view" && !project.video.endView) return takeEndView(project);
  project.video.endShows = shows;
  return true;
}

/** What the ending shows, in a few words for the folded section ("" for the whole trip, as always). */
export const endingWords = (project: Project) =>
  (endingTurns(project) ? " with the globe turning" : { auto: "", turn: "", view: " on your view", stop: " at the last stop" }[project.video.endShows]);

/** The line under the choice, only where it says something new; an ending too short for a turn comes with its remedy. */
export function endingHint(project: Project, fixed: () => void, card = false): (string | HTMLElement)[] {
  const { endShows, outro, view } = project.video;
  const seconds = endingSeconds(project);
  if (!seconds) return endShows === "auto" ? [] : ["Needs an ending: set its seconds."];
  const automatic = () => h("button", { type: "button", class: "link-button", on: { click: () => { project.video.outro = null; fixed(); } } }, `Use automatic (${TURNING_SECONDS} s)`);
  const fast = outro !== null && outro < FAST_TURN;
  if (endShows === "auto") {
    if (!goesAround(project)) return [];
    return fast ? [`The trip goes around the globe, but ${seconds} s is too short to turn it. `, automatic()] : ["The trip goes around the globe, so it turns once at the end."];
  }
  if (endShows === "turn") {
    if (view !== "globe") return ["Only the globe turns. The flat map shows the whole trip."];
    return fast ? [`The globe turns once in ${seconds} s, which is hard to watch. `, automatic()] : [];
  }
  if (endShows !== "view") return [];
  return [card ? "The map's view you chose. Change it in the Video tab." : "What the map showed inside the video frame when you chose it."];
}
