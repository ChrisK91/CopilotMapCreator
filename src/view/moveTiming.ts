import { MAX_MOVE_SECONDS } from "../model/project";
import type { CameraKey } from "../model/types";
import { segmented, stepper } from "./dom";

/**
 * "Takes" and "Timing" of a camera move: how long the move lasts (auto: the whole stretch since
 * the move before) and, once it has a length, whether it ends at its point, is centred on it or
 * starts there. Returns the two controls; the anchor shows only while the move has a length.
 */
export function moveTiming(key: CameraKey, name: string, changed: () => void) {
  const anchors = segmented<"end" | "centre" | "start">({ value: key.anchor ?? "end", label: `When ${name} happens around its point`,
    choices: [{ value: "end", text: "Ends here" }, { value: "centre", text: "Centred" }, { value: "start", text: "Starts here" }],
    onChange: (value) => { key.anchor = value; changed(); } });
  anchors.hidden = !key.seconds;
  const takes = stepper({
    value: key.seconds ?? 0, min: 0, max: MAX_MOVE_SECONDS, step: 0.5, unit: "s", label: `How long ${name} takes`,
    zeroLabel: "auto",
    onChange: (value) => {
      if (value > 0) { key.seconds = value; key.anchor ??= "end"; } else { delete key.seconds; delete key.anchor; }
      anchors.hidden = !key.seconds;
      anchors.setValue(key.anchor ?? "end");
      changed();
    },
  });
  return { takes, anchors };
}
