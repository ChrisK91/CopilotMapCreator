import { $ } from "./dom";

// The play head over the timeline's tracks: a line with a bubble, the previewed part and the in/out stretch,
// and the invisible slider that gives it a spoken value and the arrow keys. Only these move while the video
// plays; the bar under them isn't drawn again. Pressing or dragging on the tracks moves the play head.

/** Width (px) of a character of the bar's times, a little generous. */
const CHAR = 7.5;
/** A press that moves further than this (px) is a drag, not a click on a leg. */
const DRAG = 3;
/** A press this close (px) to a mark in the lane or strip is meant for the mark. */
const REACH = 22;

export interface PlaneState {
  /** Shares of the bar (0..1): the play head, the previewed part and the in/out stretch. */
  at: number;
  part: { from: number; to: number } | null;
  range: { from: number; to: number } | null;
  /** The bubble: seconds, or the time of day on the trip clock. */
  text: string;
}

/** A time under the play head's bubble steps aside, instead of sticking out of it. Also after the times are drawn again. */
export function clearUnderBubble(root: HTMLElement) {
  const ticks = root.parentElement?.querySelectorAll<HTMLElement>(".timeline-tick");
  if (!ticks?.length) return;
  const width = root.clientWidth;
  const bubble = ($(".playhead-bubble", root).textContent ?? "").length * CHAR + 18;
  const left = Number(root.style.getPropertyValue("--at")) * (width - bubble);
  ticks.forEach((tick) => {
    const label = (tick.textContent ?? "").length * CHAR;
    const start = (parseFloat(tick.style.left) / 100) * width - (tick.classList.contains("is-start") ? 0 : label / 2);
    tick.classList.toggle("is-under", start < left + bubble && start + label > left);
  });
}

export function drawPlane(root: HTMLElement, { at, part, range, text }: PlaneState) {
  // Transforms and visibility only, so a frame of the video costs next to no layout.
  root.style.setProperty("--at", String(at));
  const bubble = $(".playhead-bubble", root);
  if (bubble.textContent !== text) bubble.textContent = text;
  clearUnderBubble(root);
  const span = (selector: string, from: number, to: number) => {
    const element = $(selector, root);
    element.hidden = !(to > from);
    element.style.left = `${from * 100}%`;
    element.style.width = `${(to - from) * 100}%`;
  };
  span(".plane-before", 0, part?.from ?? 0);
  span(".plane-after", part?.to ?? 1, 1);
  span(".plane-range", range?.from ?? 0, range?.to ?? 0);
}

export interface SeekHooks {
  /** Whether a press may move the play head now. */
  ready(): boolean;
  /** The preview covers a phone's screen: a drag anywhere on the bar seeks, also from a mark, and nothing on it is dragged. */
  only(): boolean;
  seek(share: number): void;
}

export function setupSeek(tracks: HTMLElement, plane: HTMLElement, hooks: SeekHooks) {
  const share = (x: number) => {
    const box = plane.getBoundingClientRect();
    return box.width ? Math.max(0, Math.min(1, (x - box.left) / box.width)) : 0;
  };
  /** The press belongs to something else: a handle, a mark, or a mark's surroundings. */
  const taken = (event: PointerEvent) => {
    const target = event.target as HTMLElement;
    if (target.closest("button, .timeline-team")) return true;
    const band = target.closest(".timeline-lane, .timeline-strip");
    return Boolean(band) && Array.from(band!.querySelectorAll(".tl-chip, .tl-cluster")).some((chip) => {
      const box = chip.getBoundingClientRect();
      return Math.abs(box.left + box.width / 2 - event.clientX) <= REACH;
    });
  };
  // Before anything on the bar hears of the press (capture): while the preview covers the screen it goes no further,
  // so a leg's handle can't start a drag of its length that the seek's pointer capture would leave unfinished.
  tracks.addEventListener("pointerdown", (event) => {
    if (hooks.only()) event.stopPropagation();
    if (event.button !== 0 || !hooks.ready()) return;
    // A tap on a mark is the mark's; on a phone a drag that begins there seeks all the same.
    const mark = taken(event);
    if (mark && !hooks.only()) return;
    const id = event.pointerId;
    const startX = event.clientX;
    let dragging = false;
    if (!mark) hooks.seek(share(startX));
    const move = (next: PointerEvent) => {
      if (next.pointerId !== id) return;
      if (!dragging && Math.abs(next.clientX - startX) <= DRAG) return;
      if (!dragging) {
        // Only now: a captured pointer's click would no longer reach the leg under it.
        dragging = true;
        tracks.setPointerCapture(id);
        tracks.classList.add("is-seeking");
      }
      hooks.seek(share(next.clientX));
    };
    const end = (next: PointerEvent) => {
      if (next.pointerId !== id) return;
      tracks.classList.remove("is-seeking");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }, true);
}
