import type { Timeline } from "../model/timeline";
import type { Stop } from "../model/types";

export interface TimelineActions {
  seek(fraction: number): void;
  adjust(index: number, seconds: number): void;
}

function button(className: string, text: string, label: string, disabled: boolean, onClick: () => void) {
  const element = document.createElement("button");
  element.type = "button";
  element.className = className;
  element.textContent = text;
  element.disabled = disabled;
  element.setAttribute("aria-label", label);
  element.addEventListener("click", onClick);
  return element;
}

/** Zeichnet die Timeline und gibt den Abspielregler zurück. */
export function renderTimelineView(container: HTMLElement, timeline: Timeline | null, stops: Stop[], actions: TimelineActions): HTMLInputElement | null {
  container.replaceChildren();
  if (!timeline?.legs.length) return null;

  const playhead = document.createElement("input");
  playhead.type = "range";
  playhead.className = "timeline-playhead";
  playhead.max = "1000";
  playhead.value = "0";
  playhead.setAttribute("aria-label", "Playback position");
  playhead.addEventListener("input", () => actions.seek(Number(playhead.value) / 1000));

  const track = document.createElement("div");
  track.className = "timeline-track";
  track.setAttribute("role", "group");
  track.setAttribute("aria-label", "Timeline sections; use arrows to adjust section duration");
  timeline.legs.forEach(({ duration, freezeDuration }, i) => {
    const segment = document.createElement("div");
    segment.className = "timeline-segment";
    segment.style.flexGrow = String(duration + freezeDuration);
    const name = `${stops[i].name} to ${stops[i + 1].name} section`;
    const length = document.createElement("span");
    length.textContent = `${i + 1} · ${duration}s${freezeDuration ? ` + ${freezeDuration}s` : ""}`;
    segment.append(
      button("timeline-shorter", "‹", `Shorten ${name}`, duration <= 1, () => actions.adjust(i, -1)),
      length,
      button("timeline-longer", "›", `Lengthen ${name}`, duration >= 60, () => actions.adjust(i, 1)),
    );
    track.append(segment);
  });

  const total = document.createElement("output");
  total.className = "timeline-total";
  total.textContent = `Total ${timeline.duration}s`;
  container.append(playhead, track, total);
  return playhead;
}
