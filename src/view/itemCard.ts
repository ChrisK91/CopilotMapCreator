import type { Leg } from "../model/types";
import { h, previewCovers } from "./dom";
import { icon, type IconName } from "./icons";

// The one-line cards of a leg's camera moves, camera detours and waits: each says what it is and does, and opens
// its editor. One is open at a time per leg, also when the list is drawn again (after an edit, undo or the preview).

export type CardKind = "move" | "detour" | "wait";
const ICONS: Record<CardKind, IconName> = { move: "videocam", detour: "alt_route", wait: "hourglass_empty" };

/** What can be picked on a leg: an item with a card, or a field of the leg or its stop (pause, event, photos). A camera switch (`follow`) and a map look at a moment (`look`) belong to the video. */
export type ItemKind = CardKind | "pause" | "event" | "photos" | "follow" | "look";
/** The key of what is picked of the whole video: a camera switch or a map look. */
export const VIDEO = "video";

/**
 * The one item picked on each leg ("team:first leg of its run" → "move:0"): its card is open, and the timeline
 * marks it. Team, leg, kind and number stay the same through an undo, which replaces the objects themselves.
 */
const picks = new Map<string, string>();
const listeners = new Set<() => void>();
/** The picked item changed: a card was opened or closed, or an item picked on the timeline. */
export const onPick = (listener: () => void) => { listeners.add(listener); };
function setPick(leg: string, id: string | null) {
  if ((picks.get(leg) ?? null) === id && !(id !== null && leg !== VIDEO && picks.has(VIDEO))) return;
  if (id === null) picks.delete(leg);
  else {
    picks.set(leg, id);
    // One selection: an item of a leg takes the place of the camera switch.
    if (leg !== VIDEO) picks.delete(VIDEO);
  }
  listeners.forEach((listener) => listener());
}
export const itemId = (kind: ItemKind, index: number) => `${kind}:${index}`;
export const pickedItem = (leg: string) => picks.get(leg) ?? null;
/** Picks an item: its card is open the next time it is drawn, and the leg's other one closed. */
export const openCard = (leg: string, kind: ItemKind, index: number) => setPick(leg, itemId(kind, index));
/** The item was removed: none is picked. */
export const forgetCard = (leg: string) => setPick(leg, null);

/** Another version of the trip is open (undo, a file): each pick goes on as `next` says, silently (all is drawn again). */
export function keepPicks(next: (leg: string, id: string) => string | null) {
  for (const [leg, id] of [...picks]) {
    const kept = next(leg, id);
    if (kept === null) picks.delete(leg);
    else picks.set(leg, kept);
  }
}
const cards = (leg: Leg | undefined, kind: string): object[] | null => (kind === "move" ? leg?.keys : kind === "detour" ? leg?.cameraStops : kind === "wait" ? leg?.waits : null) ?? null;
/**
 * The picked item of a leg after an undo gave it back as `after`: the same number while the leg has as many of them (the
 * item was changed). With more or fewer the one that looks the same; none when the undone step had added it.
 */
export function samePick(before: Leg | undefined, after: Leg | undefined, id: string): string | null {
  const [kind, index] = id.split(":");
  if (!["move", "detour", "wait"].includes(kind)) return after ? id : null;
  const [old, now] = [cards(before, kind), cards(after, kind)];
  if (!old || !now) return null;
  if (old.length === now.length) return id;
  const same = now.findIndex((item) => JSON.stringify(item) === JSON.stringify(old[Number(index)]));
  return same < 0 ? null : itemId(kind as CardKind, same);
}

export interface CardOptions {
  leg: string;
  kind: CardKind;
  index: number;
  /** Its classes and data attributes. */
  class: string;
  data: Record<string, unknown>;
  /** "Move 1 · 30 %" and "zoom 9 (Region) · takes 2 s". */
  says: () => { title: string; detail: string };
  /** Shows the item in the video (phones: in the preview, with its card under the bar). */
  watch: () => void;
}

export function itemCard(options: CardOptions, ...body: (HTMLElement | null)[]) {
  const id = itemId(options.kind, options.index);
  const title = h("b", { class: "card-title" });
  const detail = h("span", { class: "card-detail" });
  const warn = h("span", { class: "card-warn", hidden: true }, icon("warning", 16), h("span", { class: "sr-only" }, "Needs a look"));
  const details = h("details", { open: pickedItem(options.leg) === id },
    h("summary", { class: "card-line" }, icon(ICONS[options.kind], 18), h("span", { class: "card-says" }, title, detail), warn, h("span", { class: "card-chevron" }, icon("expand_more", 18))),
    h("div", { class: "card-body" }, ...body));
  details.addEventListener("toggle", () => {
    // A card that was drawn again in the meantime has nothing to say.
    if (!details.isConnected) return;
    if (!details.open) { if (pickedItem(options.leg) === id) setPick(options.leg, null); return; }
    setPick(options.leg, id);
    details.closest(".leg-details")?.querySelectorAll<HTMLDetailsElement>(".item-card > details[open]").forEach((other) => { if (other !== details) other.open = false; });
  });
  const preview = h("button", { type: "button", class: "icon-button card-preview", hidden: true, on: { click: options.watch } }, icon("play_arrow", 20));
  /** Its line follows every change in place, so a control in the editor keeps its focus. */
  const refresh = () => {
    const says = options.says();
    title.textContent = says.title;
    detail.textContent = says.detail;
    preview.title = previewCovers() ? "Edit in the preview" : "Show in the video";
    preview.setAttribute("aria-label", `${preview.title}: ${says.title}`);
  };
  refresh();
  return Object.assign(h("div", { class: `item-card ${options.class}`, ...options.data }, details, preview), {
    refresh,
    /** Whether it plays in the video. */
    canWatch(on: boolean) { preview.hidden = !on; },
    /** A warning inside shows on the closed card too. */
    warn(on: boolean) { warn.hidden = !on; },
  });
}

/** One label and its control(s), side by side: the label in a column of its own, so rows line up and never wrap under it. A `label` element (a switch) stands there as it is. */
export function cardRow(label: string | HTMLElement, control: Node | (Node | null)[], sub?: Node) {
  return h("div", { class: "card-row" }, typeof label === "string" ? h("span", { class: "card-label" }, label, sub ?? null) : label, h("div", { class: "card-control" }, ...(Array.isArray(control) ? control : [control])));
}
/** The label of a value that can be off. */
export const cardSwitch = (box: HTMLElement, label: string) => h("label", { class: "card-label switch" }, box, h("span", {}, label));

/** A heading with its "Add" button, then the cards. */
export function cardGroup(name: string, title: string, add: HTMLElement, ...content: HTMLElement[]) {
  return h("div", { class: `field field-wide card-group ${name}` }, h("div", { class: "card-head" }, h("h4", { class: "field-label" }, title), add), ...content);
}
