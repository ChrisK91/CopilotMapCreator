import { cutCandidates, partDuration, partRoute, partTitle, type Part } from "../model/parts";
import { isSectionCut } from "../model/sections";
import type { Project } from "../model/types";
import { h, stepper } from "./dom";
import { icon } from "./icons";
import { formatTime } from "./itinerary";

// "Export in parts": cut the trip at stops into short clips. A flyout in the preview, so the
// simple path (one video, one button) stays as it was.

export interface PartsActions {
  /** Cuts changed (a stop ticked, automatic split, all removed); `owner`: another team has the sections now, so the list shows them elsewhere. */
  changed(owner?: boolean): void;
  /** Splits into parts of at most this many seconds. */
  autoSplit(maxSeconds: number): void;
  preview(part: Part | null): void;
  exportParts(parts: Part[]): void;
}

let maxSeconds = 60;

export function renderPartsPanel(root: HTMLElement, project: Project, parts: Part[], current: Part | null, actions: PartsActions) {
  const { video } = project;
  const candidates = cutCandidates(project);
  const split = parts.length > 1;
  const sectionCuts = video.cuts.filter((id) => isSectionCut(project, id)).length;
  const autoCuts = video.cuts.length - sectionCuts;

  const cutList = candidates.length
    ? h("ul", { class: "cut-list" }, ...candidates.map(({ stop }) => {
      // A section made in the list keeps its name: it is changed or joined there, not by a tick here.
      if (video.cuts.includes(stop.id) && isSectionCut(project, stop.id)) {
        const name = video.sections[stop.id]?.name;
        return h("li", {}, h("label", { class: "switch" }, h("input", { type: "checkbox", checked: true, disabled: true }),
          h("span", {}, `${name ? `Section “${name}”` : "New section"} after ${stop.name} (change it in the list)`)));
      }
      const box = h("input", {
        type: "checkbox", checked: video.cuts.includes(stop.id),
        on: { change: () => {
          video.cuts = box.checked ? [...video.cuts, stop.id] : video.cuts.filter((id) => id !== stop.id);
          actions.changed();
        } },
      });
      return h("li", {}, h("label", { class: "switch" }, box, h("span", {}, `New part after ${stop.name}`)));
    }))
    : h("p", { class: "hint" }, "Add more stops to cut the trip into parts.");

  const partRows = parts.map((part) => h("li", { class: part === current || (current && part.index === current.index) ? "part-row is-current" : "part-row" },
    h("span", { class: "part-number" }, String(part.index + 1)),
    h("span", { class: "part-name" }, partTitle(part), part.name ? h("span", { class: "part-route" }, partRoute(part)) : null),
    h("span", { class: "part-length" }, formatTime(partDuration(project, part))),
    h("button", { type: "button", class: "button button-small button-light", "aria-label": `Preview part ${part.index + 1}`, on: { click: () => actions.preview(part) } }, "▶"),
    h("button", { type: "button", class: "button button-small", "aria-label": `Export part ${part.index + 1}`, on: { click: () => actions.exportParts([part]) } }, "Export")));

  const label = h("input", { type: "checkbox", checked: video.partLabel, on: { change: () => { video.partLabel = label.checked; actions.changed(); } } });
  const toggle = (key: "partIntro" | "partOutro", text: string) => {
    const box = h("input", { type: "checkbox", checked: video[key], on: { change: () => { video[key] = box.checked; actions.changed(); } } });
    return h("label", { class: "switch" }, box, h("span", {}, text));
  };
  const longest = parts.reduce((most, part) => Math.max(most, partDuration(project, part)), 0);

  const content: (HTMLElement | null)[] = [
    h("div", { class: "dialog-head" },
      h("h2", { id: "parts-title" }, "Export in parts"),
      h("button", { type: "button", class: "icon-button", "data-close": "", "aria-label": "Close" }, icon("close", 18))),
    h("p", { class: "hint" }, "Cut the trip at stops into short clips, e.g. one per day or for a WhatsApp Status. Each part can start and end on an overview of its own stretch."),
    h("div", { class: "auto-split" },
      h("span", { class: "field-label" }, "At most"),
      stepper({ value: maxSeconds, min: 10, max: 180, step: 5, unit: "s", label: "Seconds per part", onChange: (value) => { maxSeconds = value; } }),
      h("button", { type: "button", class: "button button-small", on: { click: () => actions.autoSplit(maxSeconds) } }, "Split automatically")),
    h("p", { class: "hint" }, "Status updates and short-video apps have length limits that change now and then; check the app you post to."),
    project.teams.length > 1 ? h("label", { class: "field" }, h("span", { class: "field-label" }, "Parts and sections follow"),
      (() => {
        const select = h("select", { class: "parts-team", "aria-label": "The team whose stops the parts and sections follow", on: { change: () => { video.sectionTeam = select.value; actions.changed(true); } } },
          ...project.teams.map((team) => h("option", { value: team.id, selected: team.id === (video.sectionTeam ?? project.teams[0].id) }, team.name)));
        return select;
      })()) : null,
    h("details", { class: "more", open: split },
      h("summary", {}, split ? `Cut at ${video.cuts.length} stop${video.cuts.length === 1 ? "" : "s"}` : "Choose the stops yourself"),
      cutList),
    split ? h("ol", { class: "part-list", "aria-label": "Parts" }, ...partRows) : null,
    split ? h("div", { class: "part-options" },
      h("label", { class: "switch" }, label, h("span", {}, "Show “Part 2/4 · Berlin → Prague” at the start")),
      toggle("partIntro", "Start each part on an overview of its stretch"),
      toggle("partOutro", "End each part on an overview of its stretch"),
      h("p", { class: "hint" }, "Off: the part starts or ends right on the marker, at the leg's own zoom.")) : null,
    split && longest > maxSeconds + 0.5 ? h("p", { class: "hint hint-warn" }, `A part is ${formatTime(longest)} long: a single leg can't be cut. Shorten it on its leg, or set a lower pace.`) : null,
    h("div", { class: "parts-actions" },
      // Sections made in the list stay; this takes away the automatic cuts only.
      autoCuts ? h("button", { type: "button", class: "button button-ghost", on: { click: () => { video.cuts = video.cuts.filter((id) => isSectionCut(project, id)); actions.changed(); } } }, sectionCuts ? "Remove automatic cuts" : "One video again") : null,
      split ? h("button", { type: "button", class: "button button-primary", on: { click: () => actions.exportParts(parts) } }, `Export all ${parts.length} parts`) : null),
  ];
  root.replaceChildren(...content.filter((element): element is HTMLElement => Boolean(element)));
}
