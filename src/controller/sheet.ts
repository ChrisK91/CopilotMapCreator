import { $ } from "../view/dom";

// On phones the editor is a sheet over the bottom of the screen, with the map always above it.
// Drag its handle (or tap it) between three heights: peek (search box), half, and full.

type Height = "peek" | "half" | "full";
const ORDER: Height[] = ["peek", "half", "full"];
const phone = matchMedia("(max-width: 760px)");

let current: Height = "half";
let apply: (height: Height) => void = () => {};

/** Pixel height of each step for the current window. */
function heights() {
  const header = $(".topbar").offsetHeight;
  const room = window.innerHeight - header;
  return { peek: 150, half: Math.round(room * 0.5), full: Math.round(room - 96) };
}

/** Makes the sheet at least this tall (e.g. when something in it needs to be seen). */
export function ensureSheet(height: Height) {
  if (!phone.matches) return;
  if (ORDER.indexOf(current) < ORDER.indexOf(height)) apply(height);
}

export function setupSheet() {
  const app = $(".app");
  const handle = $<HTMLButtonElement>("#sheet-handle");

  apply = (height: Height) => {
    current = height;
    app.style.setProperty("--sheet", `${heights()[height]}px`);
    app.dataset.sheet = height;
    handle.setAttribute("aria-label", `Editor panel: ${height === "peek" ? "small" : height}. Press to resize.`);
  };

  // Tap: peek → half → full → half. Drag: follows the finger, then snaps to the nearest step.
  let dragged = false;
  handle.addEventListener("click", () => {
    if (dragged) return;
    apply(current === "full" ? "half" : ORDER[ORDER.indexOf(current) + 1]);
  });
  handle.addEventListener("keydown", (event) => {
    const step = event.key === "ArrowUp" ? 1 : event.key === "ArrowDown" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    apply(ORDER[Math.max(0, Math.min(2, ORDER.indexOf(current) + step))]);
  });
  handle.addEventListener("pointerdown", (event) => {
    if (!phone.matches) return;
    handle.setPointerCapture(event.pointerId);
    const startY = event.clientY;
    const startHeight = heights()[current];
    dragged = false;
    app.classList.add("is-resizing");
    const move = (moveEvent: PointerEvent) => {
      const delta = startY - moveEvent.clientY;
      if (Math.abs(delta) > 6) dragged = true;
      if (!dragged) return;
      const { peek, full } = heights();
      app.style.setProperty("--sheet", `${Math.max(peek - 40, Math.min(full + 20, startHeight + delta))}px`);
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      app.classList.remove("is-resizing");
      if (dragged) {
        const now = parseFloat(app.style.getPropertyValue("--sheet"));
        const steps = heights();
        apply(ORDER.reduce((best, height) => (Math.abs(steps[height] - now) < Math.abs(steps[best] - now) ? height : best), current));
        // The click that follows a drag shouldn't resize again.
        setTimeout(() => { dragged = false; });
      }
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end, { once: true });
    handle.addEventListener("pointercancel", end, { once: true });
  });

  // Typing in the search box needs room for the results.
  $("#search-input").addEventListener("focus", () => ensureSheet("half"));
  window.addEventListener("resize", () => { if (phone.matches) apply(current); });
  phone.addEventListener("change", () => (phone.matches ? apply(current) : app.style.removeProperty("--sheet")));
  if (phone.matches) apply("half");
}
