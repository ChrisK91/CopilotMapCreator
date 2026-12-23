import { h } from "./dom";

// One small popup menu, used for a stop's ⋯ menu, the map's "add here" menu and the trip check.
// Only one is open at a time. Arrow keys move through it, Escape or a click elsewhere closes it,
// and focus goes back to where it came from.

export interface MenuItem {
  label: string;
  /** An emoji or an icon (`view/icons.ts`). */
  icon?: string | Node;
  /** Accessible name when the label alone isn't enough ("Edit in the leg to Praha"). */
  aria?: string;
  /** Buttons with `row` sit side by side in one line (Edit · Watch). */
  row?: boolean;
  /** A second, quieter line under the label. */
  detail?: string;
  danger?: boolean;
  /** The current choice of a list of options (`menuitemradio`). */
  checked?: boolean;
  /** Without an action the item is shown as plain text (e.g. "All good"). */
  action?: () => void;
}

let open: { element: HTMLElement; close: () => void; anchor: unknown } | null = null;

export const closeMenu = () => open?.close();
/** Closes the menu or panel that hangs on `anchor`, if it is the open one; the focus goes back to the anchor. */
export function closeMenuOf(anchor: HTMLElement) {
  if (open?.anchor !== anchor) return;
  const focused = open.element.contains(document.activeElement);
  open.close();
  if (focused) anchor.focus();
}
export const menuIsOpen = () => Boolean(open);

/** Below the anchor if there is room, otherwise above; always inside the window. On its right edge, or its left one (`start`). */
function place(element: HTMLElement, anchor: HTMLElement | { x: number; y: number }, start = false) {
  const box = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y };
  const width = element.offsetWidth;
  const height = element.offsetHeight;
  const left = anchor instanceof HTMLElement && !start ? box.right - width : box.left;
  element.style.left = `${Math.max(8, Math.min(window.innerWidth - width - 8, left))}px`;
  const below = box.bottom + 6;
  element.style.top = `${below + height > window.innerHeight - 8 ? Math.max(8, box.top - height - 6) : below}px`;
}

/** Room between a panel over a bar and that bar (px), for the tip. */
const OVER = 12;
/** Over `bar`, at the anchor's left edge, scrolling where the window is too low; it only moves sideways once the anchor has left it. */
function placeOver(element: HTMLElement, anchor: HTMLElement, bar: HTMLElement, tip: HTMLElement, frame: HTMLElement) {
  const box = anchor.getBoundingClientRect();
  const { top } = bar.getBoundingClientRect();
  const middle = box.left + box.width / 2;
  element.style.maxHeight = `${Math.max(120, top - OVER - 8)}px`;
  const { offsetWidth: width, offsetHeight: height, offsetLeft: was } = element;
  const most = window.innerWidth - width - 12;
  const stays = element.style.left !== "" && was <= most && middle > was + 20 && middle < was + width - 20;
  const left = stays ? was : Math.max(8, Math.min(most, box.left - 14));
  element.style.left = `${left}px`;
  element.style.top = `${Math.max(8, top - OVER - height)}px`;
  tip.style.left = `${Math.max(left + 18, Math.min(left + width - 18, middle))}px`;
  tip.style.top = `${Math.max(8 + height, top - OVER)}px`;
  Object.assign(frame.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
}

/**
 * Opens a small panel with a control next to `anchor`. Escape or a press elsewhere closes it, and the focus goes back.
 * It stays through a resize: a phone's keyboard makes one. `at` as a function: the anchor is drawn again meanwhile.
 */
export function showPanel(at: HTMLElement | (() => HTMLElement | null), title: string, ...content: Node[]) {
  openPanel(at, title, content);
}
/**
 * The same over `bar` (the dock), which stays free: a tip points down at the anchor, which gets a frame. Returns what
 * brings both back to the anchor once that was drawn again.
 */
export const showPanelOver = (bar: HTMLElement, at: () => HTMLElement | null, title: string, ...content: Node[]) => openPanel(at, title, content, bar);

function openPanel(at: HTMLElement | (() => HTMLElement | null), title: string, content: Node[], bar?: HTMLElement) {
  closeMenu();
  const find = () => (typeof at === "function" ? at() : at);
  let anchor = find();
  const element = h("div", { class: "popover popover-panel", role: "dialog", "aria-label": title, tabindex: "-1" }, h("p", { class: "popover-title" }, title), ...content);
  const tip = h("span", { class: "popover-tip", "aria-hidden": "true" });
  const frame = h("span", { class: "popover-frame", "aria-hidden": "true" });
  document.body.append(element, ...(bar ? [tip, frame] : []));
  const settle = () => {
    anchor = find();
    if (!anchor) return;
    if (bar) placeOver(element, anchor, bar, tip, frame);
    else place(element, anchor, true);
  };
  settle();
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    close();
    find()?.focus();
  };
  const onPointer = (event: Event) => { if (!element.contains(event.target as Node)) close(); };
  // Its words change with what was asked for.
  const sizes = new ResizeObserver(settle);
  sizes.observe(element);
  function close() {
    // Leaving a field that is being typed in counts (its change is written) before it goes.
    if (element.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    sizes.disconnect();
    element.remove();
    tip.remove();
    frame.remove();
    document.removeEventListener("keydown", onKey, true);
    document.removeEventListener("pointerdown", onPointer, true);
    window.removeEventListener("resize", settle);
    open = null;
  }
  document.addEventListener("keydown", onKey, true);
  setTimeout(() => { if (open?.element === element) document.addEventListener("pointerdown", onPointer, true); });
  window.addEventListener("resize", settle);
  open = { element, close, anchor };
  // On a touch screen the keyboard would cover the video at once.
  (matchMedia("(pointer: coarse)").matches ? element : element.querySelector<HTMLElement>("input") ?? element).focus();
  return settle;
}

/**
 * Opens a menu next to `anchor` (an element, or a point on the screen, e.g. a right-click).
 * `title` is a short heading above the items; `start`: it starts at the anchor's left edge.
 */
export function showMenu(anchor: HTMLElement | { x: number; y: number }, items: MenuItem[], title?: string, options: { className?: string; start?: boolean } = {}) {
  closeMenu();
  const returnFocus = anchor instanceof HTMLElement ? anchor : (document.activeElement as HTMLElement | null);
  const buttons: HTMLButtonElement[] = [];
  const children: HTMLElement[] = [];
  for (const item of items) {
    if (!item.action) {
      children.push(h("p", { class: item.icon ? "popover-text" : "popover-text popover-note" }, item.icon ? h("span", { class: "popover-icon", "aria-hidden": "true" }, item.icon) : null, h("span", {}, item.label, item.detail ? h("small", {}, item.detail) : null)));
      continue;
    }
    const button = h("button", {
      type: "button", role: item.checked === undefined ? "menuitem" : "menuitemradio", "aria-checked": item.checked === undefined ? undefined : String(item.checked), class: `${item.danger ? "popover-item danger" : "popover-item"}${item.row ? " popover-pill" : ""}${item.checked ? " is-checked" : ""}`, "aria-label": item.aria,
      on: { click: () => { close(); item.action!(); } },
    }, h("span", { class: "popover-icon", "aria-hidden": "true" }, item.icon ?? ""), h("span", {}, item.label, item.detail ? h("small", {}, item.detail) : null));
    buttons.push(button);
    const last = children.at(-1);
    if (item.row && last?.classList.contains("popover-row")) last.append(button);
    else children.push(item.row ? h("div", { class: "popover-row" }, button) : button);
  }
  const element = h("div", { class: `popover${options.className ? ` ${options.className}` : ""}`, role: "menu", "aria-label": title ?? "Menu" },
    title ? h("p", { class: "popover-title" }, title) : null, ...children);
  document.body.append(element);
  place(element, anchor, options.start);

  const onKey = (event: KeyboardEvent) => {
    if (event.key === "Escape") { event.preventDefault(); close(); returnFocus?.focus(); return; }
    const step = event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 0;
    if (!step || !buttons.length) return;
    event.preventDefault();
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[(index + step + buttons.length) % buttons.length].focus();
  };
  const onPointer = (event: Event) => { if (!element.contains(event.target as Node)) close(); };
  function close() {
    element.remove();
    document.removeEventListener("keydown", onKey, true);
    document.removeEventListener("pointerdown", onPointer, true);
    window.removeEventListener("resize", close);
    open = null;
  }
  document.addEventListener("keydown", onKey, true);
  // A tick later, so the click that opened the menu doesn't close it.
  setTimeout(() => document.addEventListener("pointerdown", onPointer, true));
  window.addEventListener("resize", close);
  open = { element, close, anchor };
  buttons[0]?.focus();
}
