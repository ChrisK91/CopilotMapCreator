import { MAX_MOVE_SECONDS } from "../model/project";
import type { CameraKey } from "../model/types";
import { h, stepper } from "./dom";

let counter = 0;

/**
 * "Takes" and "Timing" of a camera move: how long the move lasts (auto: the whole stretch since
 * the move before) and, once it has a length, whether it ends at its point, is centred on it or
 * starts there. Returns the two controls; the anchor shows only while the move has a length.
 */
export function moveTiming(key: CameraKey, name: string, changed: () => void) {
  const group = `move-anchor-${(counter += 1)}`;
  const anchors = h("div", { class: "segmented segmented-small", role: "radiogroup", "aria-label": `When ${name} happens around its point`, hidden: !key.seconds },
    ...([["end", "Ends here"], ["centre", "Centred"], ["start", "Starts here"]] as const).map(([value, text]) => {
      const radio = h("input", { type: "radio", name: group, checked: (key.anchor ?? "end") === value, on: { change: () => { key.anchor = value; changed(); } } });
      return h("label", {}, radio, h("span", {}, text));
    }));
  const takes = stepper({
    value: key.seconds ?? 0, min: 0, max: MAX_MOVE_SECONDS, step: 0.5, unit: "s", label: `How long ${name} takes`,
    describe: (value) => (value > 0 ? "" : "auto"),
    onChange: (value) => {
      if (value > 0) { key.seconds = value; key.anchor ??= "end"; } else { delete key.seconds; delete key.anchor; }
      anchors.hidden = !key.seconds;
      changed();
    },
  });
  return { takes, anchors };
}
