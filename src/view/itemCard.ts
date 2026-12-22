import { h } from "./dom";
import { icon, type IconName } from "./icons";

// The one-line cards of a leg's camera moves, camera detours and waits: each says what it is and does, and opens
// its editor. One is open at a time per leg, also when the list is drawn again (after an edit, undo or the preview).

export type CardKind = "move" | "detour" | "wait";
const ICONS: Record<CardKind, IconName> = { move: "videocam", detour: "alt_route", wait: "hourglass_empty" };

/** The open card of each leg ("team:first leg of its run"): "move:0". */
const opened = new Map<string, string>();
/** Opens a card next time it is drawn, and closes the leg's other one. */
export const openCard = (leg: string, kind: CardKind, index: number) => { opened.set(leg, `${kind}:${index}`); };
/** The card was removed: none is open. */
export const forgetCard = (leg: string) => { opened.delete(leg); };

export interface CardOptions {
  leg: string;
  kind: CardKind;
  index: number;
  /** Its classes and data attributes. */
  class: string;
  data: Record<string, unknown>;
  /** "Move 1 · 30 %" and "zoom 9 (Region) · takes 2 s". */
  says: () => { title: string; detail: string };
  /** Opens the preview at this item with the Moment bar on it. */
  watch: () => void;
}

export function itemCard(options: CardOptions, ...body: (HTMLElement | null)[]) {
  const id = `${options.kind}:${options.index}`;
  const title = h("b", { class: "card-title" });
  const detail = h("span", { class: "card-detail" });
  const warn = h("span", { class: "card-warn", hidden: true }, icon("warning", 16), h("span", { class: "sr-only" }, "Needs a look"));
  const details = h("details", { open: opened.get(options.leg) === id },
    h("summary", { class: "card-line" }, icon(ICONS[options.kind], 18), h("span", { class: "card-says" }, title, detail), warn, h("span", { class: "card-chevron" }, icon("expand_more", 18))),
    h("div", { class: "card-body" }, ...body));
  details.addEventListener("toggle", () => {
    // A card that was drawn again in the meantime has nothing to say.
    if (!details.isConnected) return;
    if (!details.open) { if (opened.get(options.leg) === id) opened.delete(options.leg); return; }
    opened.set(options.leg, id);
    details.closest(".leg-details")?.querySelectorAll<HTMLDetailsElement>(".item-card > details[open]").forEach((other) => { if (other !== details) other.open = false; });
  });
  const preview = h("button", { type: "button", class: "icon-button card-preview", hidden: true, on: { click: options.watch } }, icon("play_arrow", 20));
  /** Its line follows every change in place, so a control in the editor keeps its focus. */
  const refresh = () => {
    const says = options.says();
    title.textContent = says.title;
    detail.textContent = says.detail;
    preview.title = "Edit in Preview → Moment";
    preview.setAttribute("aria-label", `Edit in Preview → Moment: ${says.title}`);
  };
  refresh();
  return Object.assign(h("div", { class: `item-card ${options.class}`, ...options.data }, details, preview), {
    refresh,
    /** Whether the preview's Moment bar can show it. */
    canWatch(on: boolean) { preview.hidden = !on; },
    /** A warning inside shows on the closed card too. */
    warn(on: boolean) { warn.hidden = !on; },
  });
}

/** A heading with its "Add" button, then the cards. */
export function cardGroup(name: string, title: string, add: HTMLElement, ...content: HTMLElement[]) {
  return h("div", { class: `field field-wide card-group ${name}` }, h("div", { class: "card-head" }, h("h4", { class: "field-label" }, title), add), ...content);
}
