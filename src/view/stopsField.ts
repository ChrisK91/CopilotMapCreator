import { fitOrbitBack, freeStopAt, mapTurnWords, MAX_CAMERA_STOPS, newOrbit, ORBIT_TURN, orbitBackText, orbitCapParts, orbitMotion, orbitNeed, orbitStayFor, STOP_FLY, STOP_HOLD, stopFlyOut, turnSide, ZOOM_STOP } from "../model/cameraStops";
import { zoomName } from "../model/cameraPresets";
import { MAX_PITCH } from "../model/view3d";
import type { CameraStop, Leg, VideoSettings } from "../model/types";
import { CURVE_INFO, curveChip } from "./curvePicker";
import { h, rememberFold, removeButton, stepper } from "./dom";
import { icon } from "./icons";
import type { ItineraryActions } from "./itinerary";

/** The detour folds left open, per leg (kept while the leg lives). */
const openDetours = new WeakSet<Leg>();

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;

/** A warning under a camera detour, optionally with a one-tap fix after its text ("…, or [Stay 2 s] to be back in time."). */
interface Warning { text: string; fix?: { words: string; after: string; run: () => void } }

/** One label and its control(s), side by side: the label in a fixed column, so rows line up and never wrap under it. */
function field(label: string, control: Node | Node[], sub?: Node) {
  return h("div", { class: "detour-field" }, h("span", { class: "detour-label" }, label, sub ?? null), h("div", { class: "detour-control" }, ...(Array.isArray(control) ? control : [control])));
}

/**
 * The note that a short stay turns a circle less than asked ("Turns 45° in 1 s: at most 45°/s.
 * Stay 2 s for the full 90°."), with "Stay 2 s" as a one-tap fix. Hidden when the circle turns all
 * the way. Used by the leg's fold and the preview's bar.
 */
export function capNote(note: HTMLElement, mode: VideoSettings["view3d"]["mode"], stop: CameraStop, fix: (hold: number) => void) {
  const motion = orbitMotion(mode, stop.view, stop.hold);
  if (stop.view.look !== "stop" || !motion.capped) { note.replaceChildren(); note.dataset.text = ""; note.hidden = true; return; }
  const turnBy = stop.view.turnBy ?? ORBIT_TURN;
  const [before, words, after] = orbitCapParts(motion.turn, stop.hold, turnBy);
  // The same note stays the same nodes: a stepper's change on blur (typed, then the fix tapped) must not swap the button under the tap.
  const key = before + words + after;
  note.hidden = false;
  if (note.dataset.text === key) return;
  note.dataset.text = key;
  note.replaceChildren(icon("warning", 16), before,
    h("button", { type: "button", class: "link-button orbit-fix", on: { click: () => fix(orbitStayFor(turnBy)) } }, words), after);
}

/**
 * Camera stops (expert): the camera leaves the route, flies to a view, stays there and flies
 * back. `lead` is the first leg of the run (legs joined at bend points), where the stops live;
 * `leadIndex` is its index. Folded away like the camera moves; its summary says how many.
 */
export function stopsField(lead: Leg, leadIndex: number, actions: ItineraryActions, afterChange: () => void = () => {}, setPause: ((seconds: number) => void) | null = null) {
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
      when.textContent = `${stop.at >= 1 ? "on arrival" : `of the way${bends ? " through its bend points" : ""}`}${start != null ? ` · ${clock(start)}` : ""}`;
      when.title = start != null ? `Starts at ${clock(start)} in the video` : "";
    };
    const atStepper = stepper({ value: Math.round(stop.at * 100), min: 1, max: 100, step: 1, unit: "%", label: `Where camera detour ${number} starts, in % of the way`,
      onChange: (value) => {
        const before = stops.indexOf(stop);
        stop.at = freeStopAt(stops, value / 100, stop) ?? stop.at;
        stops.sort((a, b) => a.at - b.at);
        changed();
        if (stops.indexOf(stop) !== before) draw(); else { refreshNotes(); }
      } });
    /** Sets how long the stop stays (from the stepper or a one-tap fix); a circle's way back follows. */
    const setHold = (value: number) => {
      const need = orbitNeed(actions.viewMode(), stop);
      stop.hold = value;
      fitBack(need);
      changed();
      refreshNotes();
    };
    const holdStepper = stepper({ value: stop.hold, min: 0, max: 30, step: 0.5, unit: "s", label: `How long camera detour ${number} stays`, onChange: setHold });
    /** A circle can't come back faster than it turns: that is the least the way back can be. */
    const backMin = () => (stop.view.look === "stop" ? Math.max(0.5, orbitNeed(actions.viewMode(), stop)) : 0.5);
    const backStepper = stepper({ value: stop.flyOut, min: backMin, max: 5, step: 0.5, unit: "s", label: `How long camera detour ${number} takes back to the route`, onChange: (value) => { stop.flyOut = value; changed(); refreshNotes(); } });
    /** A circle's stored way back follows its turn and stay (`fitOrbitBack`); the stepper shows what plays. `before` is `orbitNeed` before the change. */
    const fitBack = (before: number) => {
      fitOrbitBack(actions.viewMode(), stop, before);
      backStepper.setValue(stop.flyOut, backMin());
    };
    // Short names: on a phone the select is about 130 px of text wide.
    const look = h("select", { "aria-label": `Camera detour ${number} looks at` },
      h("option", { value: "place", selected: stop.view.look === "place" }, "This view"),
      h("option", { value: "marker", selected: stop.view.look === "marker" }, "Zoom on marker"),
      h("option", { value: "stop", selected: stop.view.look === "stop" }, "Circle the stop"));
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

    // What the stop looks at: one more label and control row, and the notes that go with it (one line each, only when true).
    const extra: HTMLElement[] = [];
    if (stop.view.look === "marker") {
      const zoomBy = stepper({ value: stop.view.zoomBy ?? ZOOM_STOP.by, min: -4, max: 6, step: 0.5, label: `How much closer camera detour ${number} zooms`, describe: (value) => `${value > 0 ? "+" : ""}${value}`,
        // Zooming by nothing does nothing: the stepper steps over zero.
        skipZero: true,
        onChange: (value) => {
          stop.view.zoomBy = value;
          changed();
        } });
      extra.push(field("Zoom by", zoomBy));
    } else if (stop.view.look === "stop") {
      const view = stop.view;
      const mode = actions.viewMode();
      const cap = h("p", { class: "hint hint-warn stop-note orbit-note", role: "status" });
      const back = h("p", { class: "hint stop-note orbit-back", role: "status" });
      const drawNote = () => {
        capNote(cap, mode, stop, setHoldFixed);
        back.textContent = mode === "2d" ? "" : orbitBackText(mode, stop);
        back.hidden = !back.textContent;
      };
      /** The one-tap fix: the stay that lets the circle turn all the way, shown in the stepper too. */
      const setHoldFixed = (value: number) => { holdStepper.setValue(value); setHold(value); };
      notes.push(drawNote);
      drawNote();
      if (mode === "2d") extra.push(h("p", { class: "hint stop-note" }, "In a flat video the camera pushes in instead of turning; switch on Tilted or Free 3D under Map style → 3D view to circle."));
      else {
        const side = h("span", { class: "detour-sublabel" }, turnSide(view.turnBy ?? 90));
        const mapWords = h("span", { class: "hint stop-map-turn" }, mapTurnWords(view.turnBy ?? 90));
        const turns = stepper({ value: view.turnBy ?? 90, min: -360, max: 360, step: 15, unit: "°", label: `How far camera detour ${number} circles`,
          // Turning by nothing does nothing: the stepper steps over zero (the other way round is a minus).
          skipZero: true,
          onChange: (value) => {
            const need = orbitNeed(mode, stop);
            view.turnBy = value;
            side.textContent = turnSide(value);
            mapWords.textContent = mapTurnWords(value);
            fitBack(need);
            changed();
            refreshNotes();
          } });
        extra.push(field("Turns", [turns, mapWords], side), cap, back);
        if (mode === "tilt") extra.push(h("p", { class: "hint stop-note" }, "In the Tilted view the camera turns back to north afterwards."));
      }
    } else {
      const view = stop.view;
      const text = h("span", { class: "hint" });
      const drawView = () => { text.textContent = `${view.name || "Your view"} · zoom ${round(view.zoom ?? 10, 1)} (${zoomName(view.zoom ?? 10)})`; };
      drawView();
      // How to use it, as words under it (a tooltip alone never shows on a phone).
      const how = h("span", { class: "hint stop-use-how" }, actions.mapView()
        ? "Move the map there first (on a phone, above the sheet): what the video frame shows is taken."
        : "Show the trip on the map first.");
      const use = h("button", { type: "button", class: "link-button stop-use", disabled: !actions.mapView(),
        title: actions.mapView() ? "Take what the map shows inside the video frame" : "Show the trip on the map first",
        on: { click: () => {
          const taken = actions.mapView();
          if (!taken) return;
          Object.assign(view, { name: "Your view", ...taken });
          round2(stop);
          changed();
          draw();
        } } }, icon("my_location", 16), "Use the map's view");
      extra.push(h("div", { class: "detour-field" }, h("span", {}), h("div", { class: "detour-control" }, use, text, how)));
    }

    // More (expert): the flight there, and a place view's zoom, tilt and turn.
    const more = h("details", { class: "more stop-more" }, h("summary", {}, "More ", h("span", { class: "more-value" }, `flies in ${stop.flyIn} s`)));
    const flyIn = stepper({ value: stop.flyIn, min: 0.5, max: 5, step: 0.5, unit: "s", label: `How long camera detour ${number} takes to fly there`,
      onChange: (value) => { stop.flyIn = value; (more.querySelector(".more-value") as HTMLElement).textContent = `flies in ${value} s`; changed(); refreshNotes(); } });
    more.append(field("Flies in", flyIn));
    // How it speeds up and slows down is the leg's camera motion (also in the leg's Camera group and the Moment bar).
    more.append(field("Motion", curveChip({
      label: "Camera motion for this leg", title: "How the camera speeds up and slows down in this leg (moves, detours, camera step, moving on)",
      get: () => lead.curve, set: (curve) => { lead.curve = curve; changed(); },
      inherit: () => { const video = actions.videoCamera().curve; return { label: `Video (${CURVE_INFO[video].label})`, curve: video }; },
    })));
    if (stop.view.look === "stop") {
      const view = stop.view;
      more.append(field("Zoom in by",
        stepper({ value: view.zoomBy ?? 0, min: -4, max: 6, step: 0.5, label: `How much closer camera detour ${number} circles`, describe: (value) => `${value > 0 ? "+" : ""}${value}`, onChange: (value) => { view.zoomBy = value; changed(); } })));
    } else if (stop.view.look === "place") {
      const view = stop.view;
      more.append(field("Zoom",
        stepper({ value: view.zoom ?? 10, min: 1, max: 18, step: 0.5, label: `Zoom of camera detour ${number}`, describe: zoomName, onChange: (value) => { view.zoom = value; changed(); } })));
      if (actions.freeView()) {
        more.append(field("Tilt", stepper({ value: view.pitch ?? 0, min: 0, max: MAX_PITCH, step: 5, unit: "°", label: `Tilt of camera detour ${number}`, onChange: (value) => { view.pitch = value; changed(); } })),
          field("Turn", stepper({ value: view.bearing ?? 0, min: -180, max: 180, step: 5, unit: "°", label: `Turn of camera detour ${number}`, onChange: (value) => { view.bearing = value; changed(); } })));
      } else more.append(h("p", { class: "hint stop-note" }, "Tilt and turn follow the video's 3D setting (Free 3D lets a detour have its own)."));
    }

    // Why it may not play, and when it hides the marker.
    const warn = h("p", { class: "hint hint-warn stop-note stop-warn", role: "status" });
    const drawWarn = () => {
      const item = info[k];
      const hidden = item && !item.skipped && stop.view.look !== "marker" && stop.hold > 0 && item.away > stop.hold / 2 ? item.away : 0;
      const plain = item?.skipped || (hidden ? `The marker is out of the picture for ${round(hidden, 1)} s of the ${stop.hold} s hold.` : "");
      const note: Warning = plain ? { text: plain } : orbitWarning(stop, k, (value) => { holdStepper.setValue(value); setHold(value); });
      // The same warning keeps the same nodes, so a fix's button isn't swapped under a tap.
      const key = note.text + (note.fix ? `|${note.fix.words}` : "");
      warn.hidden = !note.text;
      if (warn.dataset.text === key) return;
      warn.dataset.text = key;
      if (!note.text) { warn.replaceChildren(); return; }
      const fix = note.fix;
      warn.replaceChildren(icon("warning", 16), note.text,
        ...(fix ? [h("button", { type: "button", class: "link-button stop-fix", on: { click: fix.run } }, fix.words), fix.after] : []));
    };
    notes.push(drawWhen, drawWarn);
    drawWhen();
    drawWarn();

    return h("div", { class: "camera-key camera-stop", "data-stop": k },
      h("div", { class: "stop-head" }, h("b", { class: "stop-num", title: `Camera detour ${number}` }, String(number)), atStepper, when,
        removeButton(`Remove camera detour ${number}`, () => { stops.splice(k, 1); changed(); draw(); }, "key-remove")),
      field("Looks at", look),
      field("Stays", holdStepper),
      field("Back in", backStepper),
      ...extra, warn, more);
  };
  /** A stop that the video's end cuts short, or a circle whose marker travels on or sets off before it ends. */
  function orbitWarning(stop: CameraStop, k: number, setHold: (hold: number) => void): Warning {
    return endWarning(stop, k, setHold) ?? orbitWait(stop);
  }
  /**
   * Without an ending the video stops at its last frame: say when a stop isn't back on the route by
   * then. The one-tap fix is the stay that fits, unless that stay would turn a circle less than asked
   * (its own note would then ask for a longer stay): then only the ending is suggested.
   */
  function endWarning(stop: CameraStop, k: number, setHold: (hold: number) => void): Warning | null {
    const room = info[k]?.room;
    if (room == null || info[k]?.skipped) return null;
    const back = stopFlyOut(actions.viewMode(), stop);
    const over = stop.flyIn + stop.hold + back - room;
    if (over <= 0.05) return null;
    const most = Math.floor((room - stop.flyIn - back) * 2) / 2;
    const flight = stop.view.look === "stop" ? "the circle" : "this camera detour";
    const text = `The video ends ${round(over, 1)} s before ${flight} is back on the route (the last frame keeps its view): add an ending (Video → Opening & ending)`;
    const turnsAll = stop.view.look !== "stop" || actions.viewMode() === "2d" || most >= orbitStayFor(stop.view.turnBy ?? ORBIT_TURN);
    if (most >= 0.5 && turnsAll) return { text: `${text}, or `, fix: { words: `Stay ${most} s`, after: " to be back in time.", run: () => setHold(most) } };
    return { text: `${text}.` };
  }
  /** A circle on arrival needs the marker to wait as long: the fix is the pause (the circle stays as set). */
  function orbitWait(stop: CameraStop): Warning {
    if (stop.view.look !== "stop") return { text: "" };
    if (stop.at < 1) return { text: lead.waits.some((wait) => Math.abs(wait.at - stop.at) < 0.01) ? "" : "The marker travels on while the camera circles here: start it on arrival (100 %) or add a wait at this point (Timing)." };
    const pause = actions.stopPause(leadIndex) ?? 0;
    const need = round(Math.ceil((stop.flyIn + stop.hold) * 2 - 1e-9) / 2, 1);
    if (stop.flyIn + stop.hold <= pause + 0.05) return { text: "" };
    if (!setPause) return { text: `The marker sets off before the circle ends: make the pause at least ${need} s, or the stay shorter.` };
    const pauseTo = setPause;
    return { text: "The marker sets off before the circle ends: ", fix: { words: `Pause ${need} s`, after: " at the end of the leg, or make the stay shorter.", run: () => { pauseTo(need); refreshNotes(); } } };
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

  const details = rememberFold(h("details", { class: "more camera-stops" },
    h("summary", {}, "Camera detours ", count),
    h("p", { class: "hint" }, "Moves change how the camera follows; detours take it away and bring it back. In the preview, Hold view under Moment adds one."),
    list, add, addNote), openDetours, lead);
  draw();
  return Object.assign(h("div", { class: "field field-wide" }, details), { refresh: () => { draw(); details.open = stops.length > 0 || details.open; }, refreshNotes });
}
