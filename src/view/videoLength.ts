import { h, stepper } from "./dom";
import { secs } from "./timelineMarks";

/** What asking for a length did: `nearest` is set when the legs can't get that short or long. */
export interface LengthAnswer { nearest?: number; note?: string }

export interface VideoLengthHooks {
  /** The whole video's length now, in seconds. */
  length(): number;
  /** Makes the video this long. */
  fit(seconds: number): LengthAnswer;
  /** Seconds the exported file holds the last frame after the end. */
  endHold(): number;
}

const MAX = 3600;

/** "Video length": the total in seconds, which can be changed (automatic legs then fill it), and what came of it. */
export function videoLengthField(hooks: VideoLengthHooks) {
  const now = () => Math.round(hooks.length() * 10) / 10;
  const field = stepper({ value: now(), min: 1, max: MAX, step: 0.5, unit: "s", label: "Video length in seconds", onChange: (value) => ask(value) });
  const said = h("p", { class: "hint hint-warn", role: "status", hidden: true });
  const hint = h("p", { class: "hint" });
  let shown = -1;
  function ask(seconds: number) {
    const { nearest, note } = hooks.fit(seconds);
    refresh();
    if (nearest !== undefined) {
      const value = Math.round(nearest * 10) / 10;
      const why = seconds < value ? "shortest" : "longest";
      const fixed = Math.abs(value - now()) < 0.05;
      said.replaceChildren(`${secs(seconds)} doesn't fit: ${secs(value)} is the ${why} with these pauses, opening, ending and legs timed by you (✎). `,
        ...(fixed ? [] : [h("button", { type: "button", class: "link-button", on: { click: () => ask(value) } }, `Make it ${secs(value)}`)]));
      said.hidden = false;
    } else {
      said.replaceChildren(note ?? "");
      said.hidden = !note;
    }
    // The refused number gives way to the length as it is.
    field.setValue(now());
  }
  /** Shows the length as it is now (it follows every change of the trip). */
  function refresh() {
    const value = now();
    const extra = hooks.endHold();
    hint.textContent = `Automatic legs get shorter or longer to fit; legs timed by you (✎) stay.${extra > 0 ? ` The file is ${secs(extra)} longer: the last frame stays.` : ""}`;
    if (value === shown) return;
    shown = value;
    said.hidden = true;
    field.setValue(value);
  }
  refresh();
  const element = h("div", { class: "video-length" }, h("div", { class: "field field-row" }, h("span", { class: "field-label", "aria-hidden": "true" }, "Video length"), field), said, hint);
  return { element, refresh };
}
