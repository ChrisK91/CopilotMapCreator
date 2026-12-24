import type { Timeline } from "../model/clock";
import { $, h, roving, tabStop } from "./dom";
import { icon, type IconName } from "./icons";
import { itemId } from "./itemCard";
import type { TimedItem } from "../model/timelineEdit";
import { shareOf, zoomWords, type LegItem, type LegItemKind, type LegView } from "./legItems";
import { barTicks } from "./timelineMarks";
import { MARK_ICONS, timeEdge } from "./timelineBar";
import type { TimeEnd } from "../model/legTimes";

// The close-up of one leg under the bar: its items in lanes, each at its seconds (view/legItems.ts works them out).
// It shows and picks them, and passes on presses and keys that move them (controller/lengths.ts); the play head over the lanes is its own element, moved without drawing the lanes.

export interface LaneActions {
  /** An item was clicked or opened with Enter: `keyboard` moves the focus on into its card. */
  pick(item: LegItem, keyboard: boolean): void;
  /** The leg before (−1) or after (+1). */
  step(direction: 1 | -1): void;
  /** A press on an item (`edge` null: to move it) or on one of its edges. */
  press(item: TimedItem, edge: "start" | "end" | null, event: PointerEvent, width: number): void;
  /** Shift and an arrow key move an item, Alt and an arrow key change its length (with Shift too: in tenths). */
  nudge(item: TimedItem, part: "place" | "length", direction: 1 | -1, fine: boolean): void;
  /** Trip clock: a click on the leg's times or on one of its ends, which `from` stands for now. */
  times(end: TimeEnd, from: () => HTMLElement | null): void;
}

/** What is being dragged here. */
export interface HeldItem {
  id: string;
  /** The label over the lanes: what it is now, and the rest. */
  words: { main: string; rest: string };
  /** The second its hand is at. */
  at: number;
  /** The item as it was: a dashed box in its place. */
  was: LegItem | null;
  /** A wait gets longer or shorter: the bracket over the way says that the leg doesn't ("the leg stays 7.5 s"). */
  stays: string | null;
}

export interface LaneOptions {
  view: LegView;
  timeline: Timeline;
  /** Several teams: whose leg this is. */
  team: { name: string; color: string } | null;
  color: string;
  /** Room for this many lanes (`laneCount`). */
  room: number;
  /** The picked item ("move:0"), whose card is open in the panel. */
  picked: string | null;
  held: HeldItem | null;
}

const ICONS: Record<Exclude<LegItemKind, "travel" | "with">, IconName> = { ...MARK_ICONS, caption: "hourglass_empty", photos: "image" };
const percent = (share: number) => `${(share * 100).toFixed(3)}%`;

/** The zoom over the leg as a thin line behind the moves: higher is closer. */
function zoomLine(view: LegView) {
  if (!view.zoom.length) return null;
  const zooms = view.zoom.map((point) => point.zoom);
  const [low, high] = [Math.min(...zooms), Math.max(...zooms)];
  const y = (zoom: number) => (high - low < 0.05 ? 50 : 88 - ((zoom - low) / (high - low)) * 76);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "closeup-zoom");
  svg.setAttribute("viewBox", "0 0 100 100");
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", zoomWords(view));
  const line = document.createElementNS(svg.namespaceURI, "polyline");
  line.setAttribute("points", view.zoom.map((point) => `${(point.at * 100).toFixed(2)},${y(point.zoom).toFixed(1)}`).join(" "));
  svg.append(line);
  return svg;
}

/** Draws the head and the lanes; whatever had the keyboard keeps it. */
export function renderLegLanes(root: HTMLElement, { view, timeline, team, color, room, picked, held }: LaneOptions, actions: LaneActions) {
  const focused = root.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.key ?? null : null;
  root.style.setProperty("--leg-color", color);
  root.style.setProperty("--lanes", String(room));
  root.setAttribute("aria-label", `Close-up of the leg ${view.title}`);
  const step = (direction: 1 | -1, name: IconName, words: string, off: boolean) =>
    h("button", { type: "button", class: "icon-button closeup-step", "data-key": `step:${direction}`, "aria-label": words, title: words, disabled: off, on: { click: () => actions.step(direction) } }, icon(name, 18));
  $(".closeup-head", root).replaceChildren(
    h("span", { class: "closeup-icon", "aria-hidden": "true" }, view.icon),
    ...(team ? [h("span", { class: "closeup-team", style: `--team-color: ${team.color}` }, team.name)] : []),
    h("strong", { class: "closeup-title" }, view.title),
    ...(view.times ? [h("button", { type: "button", class: "closeup-times", "data-key": "times", title: "When the leg leaves and arrives: click to change it", "aria-label": `Leaves and arrives: ${view.times}`, "aria-haspopup": "dialog",
      on: { click: () => actions.times("depart", () => root.querySelector(".closeup-times")) } }, icon("schedule", 14), h("span", {}, view.times))] : []),
    h("span", { class: "closeup-says" }, view.says),
    h("span", { class: "closeup-pager" },
      step(-1, "chevron_left", "Previous leg", view.number <= 1),
      h("span", {}, `leg ${view.number} of ${view.count}`),
      step(1, "chevron_right", "Next leg", view.number >= view.count)),
    ...(held ? [h("span", { class: "closeup-held", "aria-hidden": "true", style: `--at: ${Math.max(0, Math.min(1, shareOf(view, held.at))).toFixed(5)}` },
      h("b", {}, held.words.main), held.words.rest ? ` · ${held.words.rest}` : "")] : []));

  const place = (item: LegItem) => {
    const from = shareOf(view, item.start);
    // What goes on after the close-up runs out of it.
    return `left: ${percent(from)}; width: ${percent(Math.min(1.02, shareOf(view, item.end)) - from)}`;
  };
  /** The colour of the team the camera is with. */
  const who = (item: LegItem) => `--who: ${item.color ?? "var(--muted)"}`;
  const element = (item: LegItem) => {
    if (item.kind === "with") return h("span", { class: "lane-item is-with", style: `${place(item)}; ${who(item)}`, title: item.title }, h("span", { class: "lane-says" }, icon("visibility", 14), h("span", { class: "lane-text" }, item.text)));
    if (!item.pick || item.kind === "travel") return h("span", { class: "lane-travel", style: place(item), title: item.title }, h("span", { class: "lane-text" }, item.text));
    const id = itemId(item.pick.kind, item.pick.index);
    const length = item.end - item.start;
    const { drag, grips = [] } = item;
    /** The lane's width in pixels: what the seconds of the close-up take. */
    const width = () => (button.parentElement?.clientWidth ?? 0);
    // Item kinds that sit on the leg can be moved; a pause only gets longer.
    const moves = Boolean(drag) && item.kind !== "pause";
    const how = drag?.kind === "follow" || drag?.kind === "look" ? `\nDrag it, or press Shift + ← →: the ${drag.kind === "look" ? "look changes" : "camera moves over"} earlier or later` : drag ? `\nLength: drag its edge, or press Alt + ← →${moves ? ". Place: drag it, or press Shift + ← →" : ""}` : "";
    const button: HTMLButtonElement = h("button", {
      type: "button", class: `lane-item is-${item.kind}${moves ? " can-move" : ""}${item.id === held?.id ? " is-held" : ""}${item.auto ? " is-auto" : ""}${item.idle ? " is-idle" : ""}${id === picked ? " is-picked" : ""}`,
      style: `${place(item)}${item.kind === "follow" ? `; ${who(item)}` : ""}${item.flyIn === undefined ? "" : `; --in: ${percent(item.flyIn / length)}; --out: ${percent((item.flyOut ?? 0) / length)}`}`,
      "data-key": item.id, "data-item": id, tabindex: "-1", title: `${item.title}${item.idle ? " · doesn't play here" : ""}${how}`,
      "aria-keyshortcuts": drag ? [moves ? "Shift+ArrowLeft Shift+ArrowRight" : "", grips.length ? "Alt+ArrowLeft Alt+ArrowRight" : ""].filter(Boolean).join(" ") : null,
      "aria-label": `${item.title}${item.idle ? ", doesn't play here" : ""}`, "aria-pressed": String(id === picked),
      on: {
        click: (event: MouseEvent) => actions.pick(item, event.detail === 0),
        pointerdown: (event: PointerEvent) => { if (moves) actions.press(drag!, null, event, width()); },
        keydown: (event: KeyboardEvent) => {
          const direction = ({ ArrowRight: 1, ArrowLeft: -1 } as const)[event.key];
          if (!direction || !(event.altKey || event.shiftKey) || event.ctrlKey || event.metaKey) return;
          // Also when there is nothing to change: Alt and ← would leave the page.
          event.preventDefault();
          if (drag && (event.altKey ? grips.length : moves)) actions.nudge(drag, event.altKey ? "length" : "place", direction, event.shiftKey);
        },
      },
    }, h("span", { class: "lane-says" }, icon(ICONS[item.kind], 14), h("span", { class: "lane-text" }, item.text)),
      ...grips.map((edge) => h("span", { class: `lane-grip is-${edge}`, "data-grip": edge, on: { pointerdown: (event: PointerEvent) => {
        event.stopPropagation();
        actions.press(drag!, edge, event, width());
      } } })));
    return button;
  };
  const lanes = view.lanes.map((lane) => {
    const row = h("div", { class: "closeup-lane", role: "toolbar", "aria-label": lane.label, "data-lane": lane.name },
      h("span", { class: "closeup-label", "aria-hidden": "true" }, lane.label),
      h("div", { class: "closeup-rows" },
        lane.name === "moves" ? zoomLine(view) as unknown as HTMLElement : null,
        ...lane.rows.map((items) => h("div", { class: "closeup-row" }, ...items.map(element), ...(view.times && lane.name === "marker" ? (["depart", "arrive"] as const).map((end) =>
          timeEdge({ end, key: `edge:${end}`, at: percent(shareOf(view, end === "depart" ? view.start : view.arrive)), words: view.times!, inside: end === "depart" ? "start" : "end", tab: false },
            (from) => actions.times(end, from), root)) : []),
          held?.was && items.some(({ id }) => id === held.id) ? h("span", { class: "lane-was", "aria-hidden": "true", style: place(held.was) }) : null))));
    // In time order, also when the lane has several rows.
    const buttons = Array.from(row.querySelectorAll<HTMLElement>(".lane-item")).sort((a, b) => parseFloat(a.style.left) - parseFloat(b.style.left));
    roving(row, () => buttons);
    tabStop(buttons, buttons.find((button) => button.dataset.key === focused || button.classList.contains("is-picked")) ?? buttons[0]);
    return row;
  });
  const box = $(".closeup-lanes", root);
  box.replaceChildren(...lanes);
  // An item that goes on after the leg shows a little of what comes next, greyed.
  if (view.end > view.until + 1e-6) box.append(h("span", { class: "closeup-after", style: `--from: ${shareOf(view, view.until).toFixed(5)}`, title: "After this leg" }));
  drawLegTicks(root, view, timeline);
  if (held?.stays) $(".timeline-ruler", root).replaceChildren(h("span", { class: "closeup-stays", style: `width: ${percent(shareOf(view, view.arrive))}` }, h("span", {}, held.stays)));
  if (!focused) return;
  // A pause of 0 s is gone: the keyboard goes on at the last item, or at the leg's own buttons.
  const next = root.querySelector<HTMLElement>(`[data-key="${focused}"]`) ?? Array.from(root.querySelectorAll<HTMLElement>(".lane-item, .closeup-step:not(:disabled)")).at(-1);
  if (next && next !== document.activeElement) next.focus({ preventScroll: true });
}

/** The times over the lanes, for the width there is. */
export function drawLegTicks(root: HTMLElement, view: LegView, timeline: Timeline) {
  const ruler = $(".timeline-ruler", root);
  ruler.replaceChildren(...barTicks(timeline, ruler.clientWidth, { from: view.start, to: view.end }).map((tick) =>
    h("span", { class: tick.at > 0.001 ? "timeline-tick" : "timeline-tick is-start", style: `left: ${percent(tick.at)}` }, h("span", {}, tick.text))));
}

/** The play head over the lanes (none while it is elsewhere in the video). */
export function drawLegHead(root: HTMLElement, view: LegView, time: number) {
  const plane = $(".closeup-plane", root);
  const at = shareOf(view, time);
  plane.style.setProperty("--at", String(Math.max(0, Math.min(1, at))));
  plane.hidden = at < -1e-6 || at > 1 + 1e-6;
}
