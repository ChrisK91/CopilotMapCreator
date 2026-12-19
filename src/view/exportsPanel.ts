import type { Project } from "../model/types";
import { h } from "./dom";
import { icon } from "./icons";

/** One perspective of the same video: as set (with its follow switches), one team, or everyone. */
export interface Perspective { id: string; label: string; follow: string | null }

export interface ExportsActions {
  /** "Whole video", "Part 2 of 3", "0:01.0–0:02.5": what the exports below cover. */
  scope: string;
  perspectives(list: Perspective[]): void;
  markers(): void;
  chapters(): void;
  stills(): void;
  /** Stops reached in the previewed stretch (for the stills button). */
  arrivals: number;
}

/** The perspectives a trip with several teams offers. */
export function perspectives(project: Project): Perspective[] {
  const racing = project.teams.filter((team) => team.legs.length);
  if (racing.length < 2) return [];
  const { follow, switches } = project.video;
  const followed = project.teams.find((team) => team.id === follow);
  const main = `This video (${followed ? `follows ${followed.name}` : "everyone in view"}${switches.length ? `, ${switches.length} switch${switches.length === 1 ? "" : "es"}` : ""})`;
  return [
    { id: "main", label: main, follow: null },
    ...racing.map((team) => ({ id: team.id, label: `Following ${team.name} all the way`, follow: team.id })),
    { id: "all", label: "Everyone in view all the way", follow: "all" },
  ];
}

/**
 * "More exports" in the preview: several perspectives of one video (to cut between in an
 * editor), the markers and chapters of the video, and a picture at every arrival.
 */
export function renderExportsPanel(panel: HTMLDialogElement, project: Project, actions: ExportsActions) {
  const options = perspectives(project);
  const boxes = options.map((option) => h("input", { type: "checkbox", value: option.id, checked: option.id !== "main" }) as HTMLInputElement);
  const go = h("button", { type: "button", class: "button button-primary" }, "Export");
  const count = () => {
    const chosen = boxes.filter((box) => box.checked).length;
    go.textContent = chosen === 1 ? "Export 1 video" : `Export ${chosen} videos`;
    go.disabled = !chosen;
  };
  boxes.forEach((box) => box.addEventListener("change", count));
  count();
  go.addEventListener("click", () => actions.perspectives(options.filter((_, k) => boxes[k].checked)));
  const timecode = project.video.timecode !== "off";
  panel.replaceChildren(...[
    h("div", { class: "dialog-head" },
      h("h2", { id: "exports-title" }, "More exports"),
      h("button", { type: "button", class: "icon-button", "data-close": "", "aria-label": "Close" }, icon("close", 18))),
    h("p", { class: "hint" }, `For: ${actions.scope}. Export settings (frame rate, quality, what the video shows, timecode) are in the Video tab under Fine-tuning → Export.`),
    options.length ? h("section", { class: "exports-section" },
      h("h3", {}, "Perspectives"),
      h("p", { class: "hint" }, "The same video, filmed from several cameras: same length and timing, so you can cut between them in a video editor."
        + (timecode ? " They carry the same timecode." : " Switch on a timecode to line them up by it.")),
      h("div", { class: "switches" }, ...options.map((option, k) => h("label", { class: "switch" }, boxes[k], h("span", {}, option.label)))),
      go) : null,
    h("section", { class: "exports-section" },
      h("h3", {}, "Markers and chapters"),
      h("p", { class: "hint" }, "Every arrival, event, camera switch and score change with its time" + (timecode ? " and timecode" : "") + ". Import the list as markers in your editor, or open it as a spreadsheet. Chapters go into a YouTube description."),
      h("div", { class: "button-row" },
        h("button", { type: "button", class: "button button-light", on: { click: actions.markers } }, "Markers (CSV)"),
        h("button", { type: "button", class: "button button-light", on: { click: actions.chapters } }, "YouTube chapters"))),
    h("section", { class: "exports-section" },
      h("h3", {}, "Pictures"),
      h("p", { class: "hint" }, actions.arrivals
        ? `A picture of the video a moment after each of the ${actions.arrivals} arrivals, in one ZIP file: thumbnails, a post, a photo book.`
        : "No arrivals in this stretch. “Save image” saves the frame on screen."),
      h("button", { type: "button", class: "button button-light", disabled: !actions.arrivals, on: { click: actions.stills } }, "Pictures at every arrival (ZIP)")),
    h("p", { class: "export-status", id: "exports-status", role: "status", "aria-live": "polite" }),
  ].filter((element): element is HTMLElement => element !== null));
}
