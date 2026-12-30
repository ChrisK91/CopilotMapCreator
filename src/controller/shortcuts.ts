import { $, h } from "../view/dom";
import { closeMenu, menuIsOpen } from "../view/popover";
import { editorBlocked, playhead } from "../model/playhead";

// Keyboard shortcuts for the editor. They are ignored while typing in a field, while a phone's preview
// covers the editor and while the video renders. The dock has its own keys (controller/player.ts).
// "?" shows the list.

export interface ShortcutHooks {
  /** Moves the selection to the next (+1) or previous (−1) stop or leg in the list. */
  step(direction: 1 | -1): void;
  /** Moves to the next (+1) or previous (−1) section header in the list, if the trip has sections. */
  section(direction: 1 | -1): void;
  /** Removes the selected stop, if a stop is selected. */
  removeSelected(): void;
  /** Closes the open stop or leg. */
  clearSelection(): void;
  showTab(index: number): void;
  focusSearch(): void;
}

const SHORTCUTS: [keys: string[], what: string][] = [
  [["/"], "Search a place"],
  [["J", "K"], "Next / previous stop or leg"],
  [["[", "]"], "Previous / next section"],
  [["Delete"], "Remove the selected stop"],
  [["Esc"], "Close the open stop or leg"],
  [["E"], "Edit on map (click to add, drag pins)"],
  [["F"], "Fit the trip on the map"],
  [["P"], "Preview & export"],
  [["1", "2", "3"], "Route, Map style, Video"],
  [["Ctrl", "Z"], "Undo (Ctrl+Shift+Z: redo)"],
  [["Ctrl", "V"], "Add the copied picture to the open stop"],
  [["?"], "This list"],
];

function typing(target: EventTarget | null) {
  const element = target as HTMLElement | null;
  return Boolean(element?.closest("input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, select, [contenteditable]"));
}

export function setupShortcuts(hooks: ShortcutHooks) {
  const dialog = $<HTMLDialogElement>("#shortcuts");
  dialog.querySelector(".shortcut-list")!.replaceChildren(...SHORTCUTS.map(([keys, what]) =>
    h("li", {}, h("span", { class: "keys" }, ...keys.flatMap((key, i) => [i ? (keys[0] === "Ctrl" ? "+" : " ") : "", h("kbd", {}, key)])), h("span", {}, what))));
  const showHelp = () => { if (!dialog.open) dialog.showModal(); };
  $("#shortcuts-item").addEventListener("click", showHelp);
  dialog.addEventListener("click", (event) => { if (event.target === dialog || (event.target as HTMLElement).closest("[data-close]")) dialog.close(); });

  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
    if (typing(event.target) || editorBlocked() || document.querySelector("dialog[open]")) return;
    // Escape outside the panel goes from the video back to the map; the open leg stays open.
    if (event.key === "Escape" && !menuIsOpen() && playhead.view === "video" && !(event.target as HTMLElement).closest(".panel, .topbar")) return;
    // Keys pressed on buttons and handles keep their own meaning (Space, arrows).
    const onControl = (event.target as HTMLElement).closest?.("button, summary, [role=slider]");
    const click = (selector: string) => {
      const button = document.querySelector<HTMLButtonElement>(selector);
      if (button && !button.disabled) button.click();
    };
    /** What happens on the map is shown there. */
    const toMap = () => { if (playhead.view === "video") $("#view-map").click(); };
    const run: Record<string, () => void> = {
      "?": showHelp,
      "/": hooks.focusSearch,
      j: () => hooks.step(1),
      k: () => hooks.step(-1),
      "[": () => hooks.section(-1),
      "]": () => hooks.section(1),
      e: () => { toMap(); click("#edit-button"); },
      f: () => { toMap(); click("#fit-button"); },
      p: () => click("#preview-button"),
      "1": () => hooks.showTab(0),
      "2": () => hooks.showTab(1),
      "3": () => hooks.showTab(2),
      Delete: hooks.removeSelected,
      Backspace: hooks.removeSelected,
      Escape: () => (menuIsOpen() ? closeMenu() : hooks.clearSelection()),
    };
    const action = run[event.key.length === 1 ? event.key.toLowerCase() : event.key] ?? run[event.key];
    if (!action) return;
    if (onControl && (event.key === "Delete" || event.key === "Backspace")) return;
    event.preventDefault();
    action();
  });
}
