import { fitOrbitBack, freeStopAt, MAX_CAMERA_STOPS, newOrbit, orbitBackText, orbitCapText, orbitMotion, orbitNeed, STOP_FLY, STOP_HOLD, stopFlyOut, turnWords, ZOOM_STOP } from "../model/cameraStops";
import { zoomName } from "../model/cameraPresets";
import { MAX_PITCH } from "../model/view3d";
import type { CameraStop, Leg } from "../model/types";
import { h, removeButton, stepper } from "./dom";
import { icon } from "./icons";
import type { ItineraryActions } from "./itinerary";

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;

/**
 * Camera stops (expert): the camera leaves the route, flies to a view, stays there and flies
 * back. `lead` is the first leg of the run (legs joined at bend points), where the stops live;
 * `leadIndex` is its index. Folded away like the camera moves; its summary says how many.
 */
export function stopsField(lead: Leg, leadIndex: number, actions: ItineraryActions, afterChange: () => void = () => {}) {
  const stops = lead.cameraStops;
  const changed = () => { actions.legChanged(leadIndex, false); afterChange(); };
  const bends = actions.runOf(leadIndex) !== null;
  const count = h("span", { class: "more-value" });
  const list = h("div", { class: "camera-keys stop-list" });
  const add = h("button", { type: "button", class: "button button-small stop-add" }, "＋ Add a camera detour");
  const addNote = h("p", { class: "hint", role: "status" });
  let info = actions.stopInfo(leadIndex);
  /** Texts that depend on timing: refreshed in place, so a stepper keeps its focus. */
  const notes: (() => void)[] = [];

  const drawSummary = () => {
    count.textContent = stops.length ? `${stops.length} detour${stops.length === 1 ? "" : "s"}` : "none";
    const full = stops.length >= MAX_CAMERA_STOPS;
    const needsView = !full && actions.followsAll() && !actions.mapView();
    add.disabled = full || needsView;
    addNote.hidden = !(full || needsView);
    addNote.textContent = full ? `A leg can have up to ${MAX_CAMERA_STOPS} camera detours.` : "With every team in view a detour needs a view: show the map where the camera should look first.";
  };
  /** Redraws every note and the add button in place (never the rows), so a stepper keeps its focus. */
  const refreshNotes = () => { info = actions.stopInfo(leadIndex); notes.forEach((note) => note()); drawSummary(); };

  const row = (stop: CameraStop, k: number) => {
    const number = k + 1;
    const when = h("span", { class: "hint stop-when" });
    const drawWhen = () => {
      const start = info[k]?.start;
      when.textContent = `${stop.at >= 1 ? "on arrival" : `of the way${bends ? " (through its bend points)" : ""}`}${start != null ? ` · ${clock(start)} in the video` : ""}`;
    };
    const atStepper = stepper({ value: Math.round(stop.at * 100), min: 1, max: 100, step: 1, unit: "%", label: `Where camera detour ${number} starts, in % of the way`,
      onChange: (value) => {
        const before = stops.indexOf(stop);
        stop.at = freeStopAt(stops, value / 100, stop) ?? stop.at;
        stops.sort((a, b) => a.at - b.at);
        changed();
        if (stops.indexOf(stop) !== before) draw(); else { refreshNotes(); }
      } });
    const holdStepper = stepper({ value: stop.hold, min: 0, max: 30, step: 0.5, unit: "s", label: `How long camera detour ${number} stays`, onChange: (value) => {
      const need = orbitNeed(actions.viewMode(), stop);
      stop.hold = value;
      fitBack(need);
      changed();
      refreshNotes();
    } });
    /** A circle can't come back faster than it turns: that is the least the way back can be. */
    const backMin = () => (stop.view.look === "stop" ? Math.max(0.5, orbitNeed(actions.viewMode(), stop)) : 0.5);
    const backStepper = stepper({ value: stop.flyOut, min: backMin, max: 5, step: 0.5, unit: "s", label: `How long camera detour ${number} takes back to the route`, onChange: (value) => { stop.flyOut = value; changed(); refreshNotes(); } });
    /** A circle's stored way back follows its turn and stay (`fitOrbitBack`); the stepper shows what plays. `before` is `orbitNeed` before the change. */
    const fitBack = (before: number) => {
      fitOrbitBack(actions.viewMode(), stop, before);
      backStepper.setValue(stop.flyOut, backMin());
    };
    const look = h("select", { "aria-label": `Camera detour ${number} looks at` },
      h("option", { value: "place", selected: stop.view.look === "place" }, "This view"),
      h("option", { value: "marker", selected: stop.view.look === "marker" }, "The marker, zoomed"),
      h("option", { value: "stop", selected: stop.view.look === "stop" }, "The stop (circle it)"));
    look.addEventListener("change", () => {
      if (look.value === "marker") stop.view = { look: "marker", zoomBy: ZOOM_STOP.by };
      else if (look.value === "stop") {
        // A circle goes round the stop while the marker waits there: on arrival, as long as the pause.
        const circle = newOrbit(actions.viewMode(), actions.stopPause(leadIndex), actions.stopEndsVideo(leadIndex));
        stop.view = circle.view;
        stop.at = freeStopAt(stops, 1, stop) ?? stop.at;
        stops.sort((a, b) => a.at - b.at);
        Object.assign(stop, { hold: circle.hold, flyIn: circle.flyIn, flyOut: circle.flyOut });
        if (stop.at >= 1) actions.replaceShot(leadIndex);
      } else {
        const view = actions.mapView();
        const place = actions.legPlace(leadIndex);
        stop.view = view ? { look: "place", name: "Your view", ...view } : { look: "place", name: place.name, center: place.center, zoom: 10, pitch: 0, bearing: 0 };
        round2(stop);
      }
      changed();
      draw();
    });

    // What the stop looks at.
    let target: HTMLElement;
    if (stop.view.look === "marker") {
      const zoomBy = stepper({ value: stop.view.zoomBy ?? ZOOM_STOP.by, min: -4, max: 6, step: 0.5, label: `How much closer camera detour ${number} zooms`, describe: (value) => `${value > 0 ? "+" : ""}${value}`,
        // Zooming by nothing does nothing: the stepper steps over zero.
        skipZero: true,
        onChange: (value) => {
          stop.view.zoomBy = value;
          changed();
        } });
      target = h("div", { class: "key-line" }, h("span", { class: "mini-label" }, "Zoom by"), zoomBy);
    } else if (stop.view.look === "stop") {
      const view = stop.view;
      const mode = actions.viewMode();
      const note = h("span", { class: "hint orbit-note", role: "status" });
      const drawNote = () => {
        const motion = orbitMotion(mode, view, stop.hold);
        note.textContent = motion.flat
          ? "In a flat video the camera pushes in instead of turning; switch on Tilted or Free 3D under Map style → 3D view to circle."
          : [motion.capped ? orbitCapText(motion.turn, stop.hold, view.turnBy ?? 90) : "", orbitBackText(mode, stop), mode === "tilt" ? "In the Tilted view the camera turns back to north afterwards." : ""].filter(Boolean).join(" ");
        note.hidden = !note.textContent;
      };
      notes.push(drawNote);
      drawNote();
      target = h("div", { class: "key-line" },
        mode === "2d" ? "" : h("span", { class: "mini-label" }, "Turns"),
        mode === "2d" ? "" : stepper({ value: view.turnBy ?? 90, min: -360, max: 360, step: 15, label: `How far camera detour ${number} circles`, describe: turnWords,
          // Turning by nothing does nothing: the stepper steps over zero (the other way round is a minus).
          skipZero: true,
          onChange: (value) => {
            const need = orbitNeed(mode, stop);
            view.turnBy = value;
            fitBack(need);
            changed();
            refreshNotes();
          } }),
        note);
    } else {
      const view = stop.view;
      const text = h("span", { class: "hint" });
      const drawView = () => { text.textContent = `${view.name || "Your view"} · zoom ${round(view.zoom ?? 10, 1)} (${zoomName(view.zoom ?? 10)})`; };
      drawView();
      const use = h("button", { type: "button", class: "button button-small button-ghost", disabled: !actions.mapView(),
        title: actions.mapView() ? "Take what the map shows inside the video frame" : "Show the trip on the map first",
        on: { click: () => {
          const taken = actions.mapView();
          if (!taken) return;
          Object.assign(view, { name: "Your view", ...taken });
          round2(stop);
          changed();
          draw();
        } } }, icon("my_location", 16), "Use the map's view");
      target = h("div", { class: "key-line" }, text, use,
        h("span", { class: "hint" }, "Move the map first (on a phone, the part above the sheet): what it shows inside the video frame is taken."));
    }

    // More: the flight there, and a place view's zoom, tilt and turn.
    const more = h("details", { class: "more stop-more" }, h("summary", {}, "More ", h("span", { class: "more-value" }, `flies in ${stop.flyIn} s`)));
    const flyIn = stepper({ value: stop.flyIn, min: 0.5, max: 5, step: 0.5, unit: "s", label: `How long camera detour ${number} takes to fly there`,
      onChange: (value) => { stop.flyIn = value; (more.querySelector(".more-value") as HTMLElement).textContent = `flies in ${value} s`; changed(); refreshNotes(); } });
    more.append(h("div", { class: "key-line" }, h("span", { class: "mini-label" }, "Flies there in"), flyIn));
    if (stop.view.look === "stop") {
      const view = stop.view;
      more.append(h("div", { class: "key-line" }, h("span", { class: "mini-label" }, "Zoom in by"),
        stepper({ value: view.zoomBy ?? 0, min: -4, max: 6, step: 0.5, label: `How much closer camera detour ${number} circles`, describe: (value) => `${value > 0 ? "+" : ""}${value}`, onChange: (value) => { view.zoomBy = value; changed(); } })));
    } else if (stop.view.look === "place") {
      const view = stop.view;
      more.append(h("div", { class: "key-line" }, h("span", { class: "mini-label" }, "Zoom"),
        stepper({ value: view.zoom ?? 10, min: 1, max: 18, step: 0.5, label: `Zoom of camera detour ${number}`, describe: zoomName, onChange: (value) => { view.zoom = value; changed(); } })));
      if (actions.freeView()) {
        more.append(h("div", { class: "key-line" }, h("span", { class: "mini-label" }, "Tilt"),
          stepper({ value: view.pitch ?? 0, min: 0, max: MAX_PITCH, step: 5, unit: "°", label: `Tilt of camera detour ${number}`, onChange: (value) => { view.pitch = value; changed(); } }),
          h("span", { class: "mini-label" }, "Turn"),
          stepper({ value: view.bearing ?? 0, min: -180, max: 180, step: 5, unit: "°", label: `Turn of camera detour ${number}`, onChange: (value) => { view.bearing = value; changed(); } })));
      } else more.append(h("p", { class: "hint" }, "Tilt and turn follow the video's 3D setting (Free 3D lets a detour have its own)."));
    }

    // Why it may not play, and when it hides the marker.
    const warn = h("p", { class: "hint hint-warn", role: "status" });
    const drawWarn = () => {
      const item = info[k];
      const hidden = item && !item.skipped && stop.view.look !== "marker" && stop.hold > 0 && item.away > stop.hold / 2 ? item.away : 0;
      warn.textContent = item?.skipped || (hidden ? `The marker is out of the picture for ${round(hidden, 1)} s of the ${stop.hold} s hold.` : "") || orbitWarning(stop, k);
      warn.hidden = !warn.textContent;
    };
    notes.push(drawWhen, drawWarn);
    drawWhen();
    drawWarn();

    return h("div", { class: "camera-key camera-stop", "data-stop": k },
      h("div", { class: "key-line" }, h("b", {}, `Detour ${number} at`), atStepper, when,
        removeButton(`Remove camera detour ${number}`, () => { stops.splice(k, 1); changed(); draw(); }, "key-remove")),
      h("div", { class: "key-line" }, h("span", { class: "mini-label" }, "Stays"), holdStepper),
      h("div", { class: "key-line" }, h("span", { class: "mini-label" }, "Back to the route in"), backStepper),
      h("div", { class: "key-line" }, h("span", { class: "mini-label" }, "Looks at"), look),
      target, warn, more);
  };
  /** A stop that the video's end cuts short, or a circle whose marker travels on or sets off before it ends. */
  function orbitWarning(stop: CameraStop, k: number): string {
    return endWarning(stop, k) || orbitWait(stop);
  }
  /** Without an ending the video stops at its last frame: say when a stop isn't back on the route by then. */
  function endWarning(stop: CameraStop, k: number): string {
    const room = info[k]?.room;
    if (room == null || info[k]?.skipped) return "";
    const back = stopFlyOut(actions.viewMode(), stop);
    const over = stop.flyIn + stop.hold + back - room;
    if (over <= 0.05) return "";
    const most = Math.floor((room - stop.flyIn - back) * 2) / 2;
    const flight = stop.view.look === "stop" ? "the circle" : "this camera detour";
    return `The video ends ${round(over, 1)} s before ${flight} is back on the route (the last frame keeps its view): add an ending (Video → Opening & ending)${most >= 0.5 ? ` or make the stay at most ${most} s` : ""}.`;
  }
  function orbitWait(stop: CameraStop): string {
    if (stop.view.look !== "stop") return "";
    if (stop.at < 1) return lead.waits.some((wait) => Math.abs(wait.at - stop.at) < 0.01) ? "" : "The marker travels on while the camera circles here: start it on arrival (100 %) or add a wait at this point (Timing).";
    const pause = actions.stopPause(leadIndex) ?? 0;
    return stop.flyIn + stop.hold > pause + 0.05 ? `The marker sets off before the circle ends: make the pause at least ${round(stop.flyIn + stop.hold, 1)} s, or the stay shorter.` : "";
  }
  /** Keeps stored numbers tidy (a view from the map has long decimals). */
  function round2(stop: CameraStop) {
    const view = stop.view;
    if (view.center) view.center = [round(view.center[0], 6), round(view.center[1], 6)];
    if (view.zoom !== undefined) view.zoom = round(view.zoom, 2);
    if (view.pitch !== undefined) view.pitch = round(view.pitch, 1);
    if (view.bearing !== undefined) view.bearing = round(view.bearing, 1);
  }
  function draw() {
    info = actions.stopInfo(leadIndex);
    notes.length = 0;
    list.replaceChildren(...stops.map(row));
    drawSummary();
  }
  add.addEventListener("click", () => {
    if (stops.length >= MAX_CAMERA_STOPS) return;
    // Halfway between the last stop and the end, on a 5 % step.
    const wanted = Math.round((((stops.at(-1)?.at ?? 0) + 1) / 2) * 20) / 20;
    const at = freeStopAt(stops, Math.min(0.95, wanted));
    if (at === null) return;
    let stop: CameraStop;
    if (actions.followsAll()) {
      const view = actions.mapView();
      if (!view) return;
      stop = { at, hold: STOP_HOLD, flyIn: STOP_FLY, flyOut: STOP_FLY, view: { look: "place", name: "Your view", ...view } };
    } else stop = { at, hold: ZOOM_STOP.hold, flyIn: STOP_FLY, flyOut: STOP_FLY, view: { look: "marker", zoomBy: ZOOM_STOP.by } };
    stops.push(stop);
    stops.sort((a, b) => a.at - b.at);
    round2(stop);
    changed();
    draw();
    details.open = true;
  });

  const details = h("details", { class: "more camera-stops", open: stops.length > 0 },
    h("summary", {}, "Camera detours ", count),
    h("p", { class: "hint" }, "Moves change how the camera follows; detours take it away and bring it back. A detour flies to a view, stays, and flies back to the route. In the preview, Hold the camera here adds one at the moment you are watching."),
    list, add, addNote);
  draw();
  return Object.assign(h("div", { class: "field field-wide" }, details), { refresh: () => { draw(); details.open = stops.length > 0 || details.open; }, refreshNotes });
}
