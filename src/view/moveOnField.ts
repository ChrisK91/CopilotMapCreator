import { MOVE_ON_SECONDS, SHOT_MOVE } from "../model/timeline";
import type { Easing, Leg, VideoCamera } from "../model/types";
import { CURVE_INFO, curveChip } from "./curvePicker";
import { h, stepper } from "./dom";
import { icon } from "./icons";
import { showWarning } from "./stopsField";

// "Moves on" in a leg's Camera tab: when the camera sets off to the next leg's view, and how. One number for legs with
// and without a pause: the seconds the move takes, as it always ends when the next leg starts. The line under it says
// where that is.

/** The move on at the end of a leg as it plays: its seconds, the leg's and the pause's, and when it ends (video seconds). */
export interface MoveOnNow {
  seconds: number;
  travel: number;
  pause: number;
  ends: number;
  /** A camera step has the pause: the move leaves its view. */
  step: boolean;
  /** Set by hand to so little that it is very fast: "Zooms 6 levels in 0.5 s", else "". */
  fast: string;
}

export interface MoveOnActions {
  videoCamera(): VideoCamera;
  /** null where the camera has nowhere to go: the last leg. */
  movesOn(index: number): MoveOnNow | null;
  playStretch(span: { from: number; to: number }): void;
}

const secs = (seconds: number) => `${Math.round(seconds * 10) / 10}\u00a0s`;

/** "Starts 1.5 s before the marker arrives, at 80 % of the leg." */
export function moveOnWords({ seconds, travel, pause, step }: MoveOnNow): string {
  const early = seconds - pause;
  if (step) return `Leaves the view after arriving ${secs(seconds)} before the next leg starts.`;
  if (early > 0.05) {
    const share = Math.max(0, Math.round((1 - early / travel) * 100));
    const where = share < 1 ? "Starts with the leg" : `Starts ${secs(early)} before the marker arrives, at ${share}\u00a0% of the leg`;
    return `${where}${pause > 0.05 ? ", and goes on through the pause" : ""}.`;
  }
  return pause - seconds < 0.05 ? "Takes the whole pause." : `Holds still in the pause and starts ${secs(seconds)} before the marker sets off again.`;
}

/** The field; `refresh` follows the leg's length and pause. `changed`: the leg was changed. */
export function moveOnField(leg: Leg, index: number, actions: MoveOnActions, changed: () => void) {
  const now = () => actions.movesOn(index);
  // (`blend`: an own share of the leg, from a file from before the seconds.)
  const own = () => leg.moveOn !== null || leg.blend !== null;
  const set = (seconds: number | null) => { leg.moveOn = seconds; leg.blend = null; changed(); refresh(); };
  const most = () => {
    const move = now();
    if (!move) return MOVE_ON_SECONDS.max;
    const room = move.step ? (1 - SHOT_MOVE) * move.pause : move.travel + move.pause;
    return Math.max(MOVE_ON_SECONDS.min, Math.min(MOVE_ON_SECONDS.max, Math.floor(room * 2 + 1e-6) / 2));
  };
  const takes = stepper({ value: Math.round((now()?.seconds ?? 2) * 10) / 10, min: MOVE_ON_SECONDS.min, max: most, step: 0.5, unit: "s", label: "Seconds in which the camera moves on to the next leg",
    describe: () => (own() ? "" : "auto"), onChange: set });
  const auto = takes.querySelector("output")!;
  auto.removeAttribute("aria-hidden");
  const back = h("button", { type: "button", class: "stepper-button inherit-back", title: "Back to automatic: early enough to be calm", "aria-label": "Move on automatically", on: { click: () => set(null) } }, "↺");
  const legCurve = (): Easing => leg.curve ?? (now()?.step ? actions.videoCamera().curve : actions.videoCamera().blendCurve);
  const chip = curveChip({
    label: "How the camera moves on", title: "How the move on to the next leg speeds up and slows down",
    get: () => leg.moveOnCurve, set: (curve) => { leg.moveOnCurve = curve; changed(); refresh(); },
    inherit: () => ({ label: `Leg (${CURVE_INFO[legCurve()].label})`, curve: legCurve(), detail: "Follows the leg's camera motion." }),
  });
  const play = h("button", { type: "button", class: "icon-button move-on-play", title: "Play the move on to the next leg", "aria-label": "Play the move on to the next leg", on: { click: () => {
    const move = now();
    if (move) actions.playStretch({ from: Math.max(0, move.ends - move.seconds - 0.5), to: move.ends + 0.5 });
  } } }, icon("play_arrow", 20));
  const words = h("p", { class: "hint move-on-words", role: "status" });
  const warn = h("p", { class: "hint", role: "status" });
  const line = h("div", { class: "inline-form move-on-row" }, takes, back, chip);
  const root = h("div", { class: "field field-wide move-on" }, h("span", { class: "field-label" }, "Moves on to the next leg"), line, h("div", { class: "move-on-says" }, play, words), warn);
  function refresh() {
    const move = now();
    root.hidden = !move;
    if (!move) return;
    // Not while a number is typed there.
    if (!takes.contains(document.activeElement) || document.activeElement?.tagName !== "INPUT") takes.setValue(Math.round(move.seconds * 10) / 10);
    // (The stepper wrote it before the leg had the new number.)
    auto.value = own() ? "" : "auto";
    line.classList.toggle("is-own", own() || leg.moveOnCurve !== null);
    takes.classList.toggle("is-inherited", !own());
    back.hidden = !own();
    chip.sync();
    const text = moveOnWords(move);
    if (words.textContent !== text) words.textContent = text;
    showWarning(warn, move.fast ? { text: `${move.fast}: very fast. `, fix: { words: "Make it automatic", run: () => set(null), after: "." } } : { text: "" });
    warn.hidden = !move.fast;
    warn.classList.toggle("hint-warn", Boolean(move.fast));
  }
  refresh();
  return Object.assign(root, { refresh });
}
