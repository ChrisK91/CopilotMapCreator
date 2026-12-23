import { endingSeconds, endingTurns, FAST_TURN, TURNING_SECONDS } from "../model/ending";
import { pictures } from "../model/playhead";
import type { Project, VideoSettings } from "../model/types";
import { h } from "./dom";

// "Ending shows": the choice, its words and what it writes, the same in the Video tab and on a phone's Ending card.

type Shows = VideoSettings["endShows"];
const NAMES: Record<Shows, string> = { auto: "Automatic", turn: "Turning globe", view: "The map's view", stop: "The last stop" };

/** Fills the select. The globe's own choice can only be made there, but stays shown when the map is made flat. */
export function drawEndingChoice(select: HTMLSelectElement, { video }: Project) {
  if (!select.options.length) select.append(...Object.entries(NAMES).map(([value, name]) => new Option(name, value)));
  const turn = select.options[1];
  turn.disabled = video.view !== "globe";
  turn.text = turn.disabled ? "Turning globe (globe only)" : NAMES.turn;
  select.value = video.endShows;
}

/** Writes the choice; "The map's view" takes what the map shows inside the video's frame now. False: the map shows nothing yet. */
export function chooseEnding({ video }: Project, shows: Shows): boolean {
  if (shows === "view") {
    const view = pictures.map();
    if (!view) return false;
    const { center, zoom, pitch, bearing } = view;
    video.endView = { name: "Your view", center: [center[0], center[1]], zoom, pitch, bearing };
  }
  video.endShows = shows;
  return true;
}

/** What the ending shows, in a few words for the folded section ("" for the whole trip, as always). */
export const endingWords = (project: Project) =>
  (endingTurns(project) ? " with the globe turning" : { auto: "", turn: "", view: " on your view", stop: " at the last stop" }[project.video.endShows]);

/** The line under the choice, only where it says something new; a turn that is too fast comes with its remedy. */
export function endingHint(project: Project, fixed: () => void): (string | HTMLElement)[] {
  const { endShows, outro, view } = project.video;
  const seconds = endingSeconds(project);
  if (!seconds) return endShows === "auto" ? [] : ["Needs an ending: set its seconds."];
  if (endingTurns(project)) {
    if (outro !== null && seconds < FAST_TURN) {
      return [`The globe turns once in ${seconds} s, which is hard to watch. `, h("button", { type: "button", class: "link-button", on: { click: () => { project.video.outro = null; fixed(); } } }, `Take ${TURNING_SECONDS} s`)];
    }
    return endShows === "auto" ? ["The trip goes around the globe, so it turns once at the end."] : [];
  }
  if (endShows === "turn") return view === "globe" ? [] : ["Only the globe turns. The flat map shows the whole trip."];
  return endShows === "view" ? ["What the map showed inside the video frame when you chose it."] : [];
}
