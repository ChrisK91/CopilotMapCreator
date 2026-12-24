import { buildTimeline, type Timeline } from "../model/clock";
import { CURVE_INFO, curveChip } from "../view/curvePicker";
import { cameraElsewhere, whyUnseen } from "../model/itemMoment";
import { applyCalm, calmSaid, movesHaste } from "../model/calmMoves";
import { movePlay, moveSpan, takeView } from "../model/cameraKeys";
import { ORBIT_TURN, orbitBackText, orbitMotion, orbitNeed, pauseAt, setOrbit, setStopHold, timedStops, turnSide, mapTurnWords, ZOOM_STOP } from "../model/cameraStops";
import { zoomName } from "../model/cameraPresets";
import { cameraCurve } from "../model/easing";
import { endingSeconds } from "../model/ending";
import { SWITCHES_APART, tidySwitches } from "../model/follow";
import { lookChangeOf, LOOKS_APART, MAX_LOOK_SECONDS } from "../model/looks";
import { onPlayhead, pictures, playhead } from "../model/playhead";
import { timedAwards } from "../model/points";
import { stopById } from "../model/project";
import { legRuns, syncRun } from "../model/runs";
import { notify, store } from "../model/store";
import { autoLength, isAutoLength, lengthOf, lengthRange, placeOf, setLength, setPlace, setsOff, stepLength, stepPlace, waitMost, type LengthItem, type MarkItem } from "../model/timelineEdit";
import { fitCircle } from "../model/pause";
import { editWaits, gaveLonger, longerBy, nextWait, runSeconds, WAIT_NOTE, waitTimes, waitWords } from "../model/waits";
import type { Project } from "../model/types";
import { chooseEnding, drawEndingChoice, endingHint } from "../view/endingField";
import { $, drop, h, removeButton, segmented, setStatus, stepper } from "../view/dom";
import { icon, type IconName } from "../view/icons";
import { dropUntouched, lookSelect } from "../view/lookField";
import { moveStrip } from "../view/moveStrip";
import { moveTiming } from "../view/moveTiming";
import { frameSize } from "../view/scene";
import { capNote, flatNote, orbitControls, orbitWaitWarning, showWarning } from "../view/stopsField";
import { barPick, MARK_ICONS, markMoment, onBarPick, pickOnBar } from "../view/timelineBar";
import { barSteps, DETOUR_KINDS, videoClock, type BarStep } from "../view/timelineMarks";
import { largerScreenTip } from "../view/tips";
import { settle } from "./history";
import { legTimes } from "./legTimes";
import { MOVES_EVENT } from "./moment";
import { savedStyles } from "./style";

// The card of the item picked on the bar, where the preview covers the editor (phones): it changes with − and +, as
// dragging it on the timeline does on a larger screen. It writes through the same functions (model/timelineEdit.ts).

export interface CardHooks {
  /** The play head, in seconds of the whole video. */
  time(): number;
  /** Goes to a second of the whole video, paused. */
  show(time: number): void;
  play(stretch: { from: number; to: number }): void;
  /** Leaves the preview for the item in the panel, where the rest of its settings are. */
  edit(step: BarStep): void;
  /** The card came or went: the picture has another size. */
  resized(): void;
}

/** What a kind of item puts into the card. */
interface Body {
  icon: IconName | null;
  /** The leg's emoji, in place of an icon. */
  emoji?: string;
  title: string;
  /** What it does, under the title. */
  what?: () => string;
  rows: HTMLElement[];
  notes?: (HTMLElement | null)[];
  remove?: { label: string; run(): void };
  play(): { from: number; to: number };
  /** Has more settings in the panel. */
  panel: boolean;
}

/** Changes in a row with − and + on one item before the hint about larger screens. */
const HINT_AFTER = 3;

export function setupPhoneCard(root: HTMLElement, hooks: CardHooks) {
  const box = h("div", { class: "phone-card-box" });
  const tip = h("div", { class: "tip phone-tip", role: "note", hidden: true });
  root.replaceChildren(box, tip);

  /** What the card shows now; another item in its place, or another project object (undo, a file) or 3D mode (a circle's rows), needs new controls. */
  let drawn: { id: string; team: number; project: unknown; mode: string; item: object | null } | null = null;
  /** Brings the values up to date in place, so the button under the finger stays. */
  let refreshers: (() => void)[] = [];
  /** What depends on the play head too. */
  let watchers: (() => void)[] = [];
  let moreOpen = false;
  /** Said once about what was added. */
  let note = "";
  /** Changes in a row with − and + on this item. */
  let taps = 0;

  const timelineNow = (): Timeline => buildTimeline(store.project, store.routes, store.paths);
  const changed = () => { notify("look"); document.dispatchEvent(new Event(MOVES_EVENT)); };
  const steps = (team: number) => barSteps(store.project, timelineNow(), team, undefined, true);
  const stepNow = () => (drawn ? steps(drawn.team).find((step) => step.id === drawn!.id) : undefined);
  /** The second that shows what the item does. */
  const momentOf = (step: BarStep) => (step.mark ? markMoment(step.mark) : step.time);
  const showItem = () => { const step = stepNow(); if (step) hooks.show(momentOf(step)); };

  const row = (label: string, ...controls: HTMLElement[]) => h("div", { class: "phone-row" }, h("span", { class: "phone-label" }, label), h("div", { class: "phone-controls" }, ...controls));
  /** A stepper whose value follows what other controls do to it. */
  function number(options: Parameters<typeof stepper>[0], value: () => number) {
    const control = stepper(options);
    refreshers.push(() => control.setValue(value()));
    return control;
  }
  /** − and + around a time of the video: it isn't typed. */
  function timeStepper(label: string, get: () => { time: number; min: number; max: number }, step: (direction: 1 | -1) => void) {
    const value = h("output", { class: "sfield phone-time", "aria-label": label });
    const button = (glyph: IconName, direction: 1 | -1, name: string) => h("button", { type: "button", class: "stepper-button", "aria-label": `${name} ${label}`, on: { click: () => step(direction) } }, icon(glyph, 20));
    const [less, more] = [button("remove", -1, "Less"), button("add", 1, "More")];
    const draw = () => {
      const { time, min, max } = get();
      const text = videoClock(time, true);
      if (value.textContent !== text) value.textContent = text;
      // Not `disabled`: the button that reached the end would lose the focus.
      less.setAttribute("aria-disabled", String(time <= min + 0.005));
      more.setAttribute("aria-disabled", String(time >= max - 0.005));
    };
    draw();
    refreshers.push(draw);
    return h("span", { class: "stepper" }, less, value, more);
  }
  /** Where a wait, a move or a detour is, in half seconds of the video. */
  function placeRow(label: () => string, name: string, item: MarkItem) {
    const get = () => {
      const timeline = timelineNow();
      const begin = setsOff(store.project, timeline, item);
      const { value, min, max } = placeOf(store.project, timeline, item);
      return { time: begin + value, min: begin + min, max: begin + max };
    };
    const line = row(label(), timeStepper(name, get, (direction) => {
      const timeline = timelineNow();
      const { time, min, max } = get();
      if (direction < 0 ? time <= min + 0.005 : time >= max - 0.005) return;
      const begin = setsOff(store.project, timeline, item);
      // Where half a second is less than one step of its place, one step.
      if (!setPlace(store.project, timeline, item, stepLength(time, direction, false) - begin) && !stepPlace(store.project, timeline, item, direction)) return;
      changed();
      showItem();
    }));
    refreshers.push(() => { line.firstElementChild!.textContent = label(); });
    return line;
  }
  /** "leg to Wien Hbf", with several teams after the team's name. */
  function legName(t: number, leg: number) {
    const { project } = store;
    const team = project.teams[t];
    const to = stopById(project, team.stopIds[(legRuns(project, team)[leg]?.last ?? leg) + 1])?.name.split(",")[0].trim();
    return `${project.teams.length > 1 ? `${team.name} · ` : ""}${to ? `leg to ${to}` : `leg ${leg + 1}`}`;
  }
  const more = (value: () => string, ...rows: HTMLElement[]) => {
    const says = h("span", { class: "more-value" }, value());
    refreshers.push(() => { says.textContent = value(); });
    const fold = h("details", { class: "more phone-more", open: moreOpen, on: { toggle: () => { moreOpen = fold.open; } } }, h("summary", {}, "More ", says), ...rows);
    return fold;
  };

  /** Why it isn't seen, when the camera is with another team or everyone. */
  function unseen(t: number, kind: Parameters<typeof whyUnseen>[3], time: () => number) {
    const words = h("p", { class: "hint phone-unseen" });
    const draw = () => { const why = whyUnseen(store.project, t, time(), kind); words.textContent = why && `${why}.`; words.hidden = !why; };
    draw();
    refreshers.push(draw);
    return words;
  }
  function moveBody(t: number, first: number, index: number): Body {
    const team = store.project.teams[t];
    const leg = team.legs[first];
    const key = leg.keys[index];
    const name = `move ${index + 1}`;
    const free = store.project.video.view3d.mode === "free";
    const seconds = () => runSeconds(store.project, team, timelineNow().schedules?.[t] ?? null, first);
    const edited = () => { syncRun(store.project, team, first); changed(); };
    const timing = moveTiming(key, name, () => { timingRow.hidden = !key.seconds; edited(); });
    const timingRow = row("Timing", timing.anchors);
    timingRow.hidden = !key.seconds;
    const looks = segmented<"marker" | "place">({ value: key.look ? "place" : "marker", label: `What ${name} looks at`,
      choices: [{ value: "marker", text: "Follows marker" }, { value: "place", text: "Looks here" }],
      onChange: (value) => {
        if (value === "marker") key.look = null;
        else if (pictures.video) takeView(key, pictures.video, { free, looks: true });
        edited();
      } });
    const taken = h("span", { class: "range-text" });
    const drawTaken = () => { taken.textContent = [key.angle ? `${key.angle.pitch}° tilt, turn ${key.angle.bearing}°` : "", key.look ? `looks at ${key.look.name}` : ""].filter(Boolean).join(" · "); };
    drawTaken();
    // The picture of another team's camera is no view for this one's move.
    const away = h("p", { class: "hint" });
    const useView = h("button", { type: "button", class: "button button-light button-small move-view", title: "Set this move to the view on screen: zoom, and in Free 3D tilt and turn", on: { click: () => {
      if (!pictures.video) return;
      takeView(key, pictures.video, { free, looks: Boolean(key.look) });
      edited();
    } } }, icon("my_location", 18), "Use this view");
    const drawAway = () => {
      const other = cameraElsewhere(store.project, t, hooks.time());
      const blocked = other !== null && other !== "all";
      const place = looks.querySelector<HTMLInputElement>("input[value=place]")!;
      useView.disabled = blocked;
      place.disabled = blocked;
      away.hidden = !blocked;
      const words = blocked ? `The picture shows ${other.name} here: play to where the camera is with ${team.name} to use its view.` : "";
      if (away.textContent !== words) away.textContent = words;
    };
    drawAway();
    watchers.push(drawAway);
    const motion = curveChip({
      label: "Camera motion for this leg", title: "How the camera speeds up and slows down in this leg (moves, detours, camera step, moving on)",
      get: () => leg.curve, set: (curve) => { leg.curve = curve; edited(); },
      inherit: () => { const video = store.project.video.camera.curve; return { label: `Video (${CURVE_INFO[video].label})`, curve: video }; },
    });
    const strip = moveStrip(() => ({ span: moveSpan(leg, key, seconds()), curve: cameraCurve(leg, store.project.video.camera),
      words: key.seconds ? `${key.seconds} s, ${{ end: "ends here", centre: "centred here", start: "starts here" }[key.anchor ?? "end"]}` : "Takes the stretch since the move before, ends here" }));
    refreshers.push(drawTaken, () => strip.draw());
    /** The camera's zoom there, while the move doesn't change it. */
    const zoom = () => key.zoom ?? Math.round((pictures.video?.zoom ?? 8) * 2) / 2;
    const point = () => { const step = stepNow(); return step ? step.time : hooks.time(); };
    // "Turns 150° in 0.4 s: very fast. Spread the moves."
    const haste = h("p", { class: "hint hint-warn move-haste", role: "status" });
    const hasteNow = () => movesHaste(store.project, timelineNow(), store.routes[t], t, first, frameSize(store.project));
    const drawHaste = () => {
      const { words, fix } = hasteNow();
      showWarning(haste, { text: words[index] && `${words[index]} `, ...(fix ? { fix: { words: fix.label, after: ".", run: () => {
        const now = hasteNow().fix;
        if (!now) return;
        settle();
        applyCalm(store.project, t, first, now);
        changed();
        setStatus(calmSaid(now), true);
        showItem();
      } } } : {}) });
    };
    drawHaste();
    refreshers.push(drawHaste);
    return {
      icon: "videocam", title: `Move ${index + 1} · ${legName(t, first)}`, panel: true,
      rows: [
        placeRow(() => ({ end: "Ends at", centre: "Centred at", start: "Starts at" })[(key.seconds && key.anchor) || "end"], `when ${name} happens`, { kind: "move", team: t, leg: first, index }),
        row("Takes", timing.takes),
        row("Zoom", number({ value: zoom(), min: 1, max: 18, step: 0.5, label: `Zoom of ${name}`, describe: zoomName, onChange: (value) => { key.zoom = value; edited(); } }, zoom)),
        more(() => CURVE_INFO[cameraCurve(leg, store.project.video.camera)].label.toLowerCase(), timingRow, row("Camera", looks), row("View", useView, taken), away, row("Motion", motion), strip),
      ],
      notes: [haste, unseen(t, "move", point)],
      remove: { label: `Remove ${name}`, run: () => { drop(leg.keys, key); edited(); } },
      play: () => movePlay(leg, key, seconds(), point()),
    };
  }

  function waitBody(t: number, first: number, index: number): Body {
    const team = store.project.teams[t];
    const leg = team.legs[first];
    const wait = leg.waits[index];
    const name = `wait ${index + 1}`;
    const seconds = () => runSeconds(store.project, team, timelineNow().schedules?.[t] ?? null, first);
    const span = () => waitTimes(store.project, timelineNow(), t, first)[index];
    /** Tidy, camera moves carried along, the run in step: one undo step, as in the leg's own card. */
    const edit = (mutate: (waits: typeof leg.waits) => void) => {
      editWaits(leg, mutate, seconds());
      syncRun(store.project, team, first);
      changed();
      // A longer or shorter wait moves where it starts: stay in it.
      const now = span();
      if (now && (hooks.time() < now.start || hooks.time() > now.end)) showItem();
    };
    const caption = h("input", { type: "text", maxLength: WAIT_NOTE, value: leg.waits[index].note, placeholder: "Caption (optional)", class: "bar-note", "aria-label": `Caption of ${name}`,
      on: { change: () => { edit((waits) => { waits[index].note = caption.value.trim().slice(0, WAIT_NOTE); }); } } }) as HTMLInputElement;
    const words = h("span");
    const longer = h("button", { type: "button", class: "link-button wait-longer", on: { click: () => {
      const by = longerBy(leg, seconds());
      const length: LengthItem = { kind: "leg", team: t, leg: first };
      gaveLonger(leg, seconds(), by);
      settle();
      if (setLength(store.project, length, lengthOf(store.project, length) + by)) changed();
      showItem();
    } } });
    const drawCost = () => {
      if (!leg.waits[index]) return;
      words.textContent = `${waitWords(leg.waits, index, seconds())} `;
      const by = longerBy(leg, seconds());
      longer.hidden = by < 0.05 || store.project.timing.mode === "clock";
      longer.textContent = `Make the leg ${by}\u00a0s longer`;
    };
    drawCost();
    refreshers.push(drawCost);
    const stays = () => leg.waits[index]?.seconds ?? 0.5;
    return {
      icon: "hourglass_empty", title: `Wait ${index + 1} · ${legName(t, first)}`, panel: true,
      rows: [
        placeRow(() => "Starts at", `when ${name} starts`, { kind: "wait", team: t, leg: first, index }),
        // The next new wait is as long as the last one set.
        row("Stays", number({ value: stays(), min: 0.5, max: () => waitMost(leg.waits, index, seconds()), step: 0.5, unit: "s", label: `How long ${name} is`, onChange: (value) => { nextWait.seconds = value; edit((waits) => { waits[index].seconds = value; delete waits[index].auto; }); } }, stays)),
        row("Caption", caption),
      ],
      notes: [h("p", { class: "hint wait-cost" }, words, longer)],
      remove: { label: `Remove ${name}`, run: () => edit((waits) => { drop(waits, wait); }) },
      play: () => { const now = span(); return { from: (now?.start ?? hooks.time()) - 0.5, to: (now?.end ?? hooks.time()) + 0.5 }; },
    };
  }

  function detourBody(t: number, first: number, index: number): Body {
    const { project } = store;
    const team = project.teams[t];
    const leg = team.legs[first];
    const stop = leg.cameraStops[index];
    const name = `camera detour ${index + 1}`;
    const mode = project.video.view3d.mode;
    const timed = () => timedStops(project, timelineNow()).find((other) => other.team === t && other.leg === first && other.index === index);
    const edited = () => { syncRun(project, team, first); changed(); };
    /** Changes the stop; the moment on screen stays in it (back to where it holds, if it moved out). */
    const edit = (mutate: () => void, time = true) => {
      mutate();
      // A circle's pause goes with it (`time`: the change was one of its times).
      fitCircle(project, team, first, time ? stop : null, timelineNow().schedules?.[t] ?? null);
      edited();
      const now = timed();
      if (now && (hooks.time() < now.start || hooks.time() >= now.end)) showItem();
      else hooks.show(hooks.time());
    };
    const circles = stop.view.look === "stop";
    const flat = circles && orbitMotion(mode, stop.view, stop.hold).flat;
    /** A circle can't come back faster than it turns: that is the least the way back can be. */
    const backMin = () => (circles ? Math.max(0.5, orbitNeed(mode, stop)) : 0.5);
    /** The note that a short stay turns less than asked, with "Stay 2 s" as a one-tap fix. */
    const orbitNote = h("span", { class: "hint hint-warn orbit-note", role: "status" });
    /** A circle's way back as it plays, when it is longer than the stepper says. */
    const backNote = h("span", { class: "hint orbit-back", role: "status" });
    /** The marker sets off before the circle ends, with the pause it needs as a one-tap fix. */
    const waitNote = h("span", { class: "hint hint-warn pause-note", role: "status" });
    const setPause = project.timing.mode === "clock" ? null : () => edit(() => {});
    const last = () => legRuns(project, team)[first].last;
    const drawNotes = () => {
      // A circle that doesn't play needs no pause: the card says why it doesn't.
      const plays = !whyUnseen(project, t, timed()?.start ?? hooks.time(), stop.view.look);
      showWarning(waitNote, !plays ? { text: "" } : orbitWaitWarning(mode, leg, stop, pauseAt(timelineNow(), t, last()), last() < team.legs.length - 1, setPause));
      capNote(orbitNote, mode, stop, (hold) => edit(() => setStopHold(mode, stop, hold)));
      backNote.textContent = circles ? orbitBackText(mode, stop) : "";
      backNote.hidden = !backNote.textContent;
    };
    drawNotes();
    const back = stepper({ value: stop.flyOut, min: backMin, max: 5, step: 0.5, unit: "s", label: `How long ${name} takes back to the route`, onChange: (value) => edit(() => { stop.flyOut = value; }) });
    refreshers.push(drawNotes, () => back.setValue(stop.flyOut, backMin()));
    const rows: HTMLElement[] = [
      placeRow(() => "Starts at", `when ${name} starts`, { kind: "detour", team: t, leg: first, index }),
      row("Stays", number({ value: stop.hold, min: 0, max: 30, step: 0.5, unit: "s", label: `How long ${name} stays`, onChange: (value) => edit(() => setStopHold(mode, stop, value)) }, () => stop.hold)),
      row("Back in", back),
    ];
    // Zooming or turning by nothing does nothing: the steppers step over zero.
    if (stop.view.look === "marker") rows.push(row("Zoom", number({ value: stop.view.zoomBy ?? ZOOM_STOP.by, min: -4, max: 6, step: 0.5, skipZero: true, label: `How much closer ${name} zooms`,
      describe: (value) => `${value > 0 ? "+" : ""}${value}`, onChange: (value) => edit(() => { stop.view.zoomBy = value; }) }, () => stop.view.zoomBy ?? ZOOM_STOP.by)));
    if (circles && !flat) rows.push(row("Turns", number({ value: stop.view.turnBy ?? ORBIT_TURN, min: -360, max: 360, step: 15, unit: "°", skipZero: true, label: `How far ${name} circles`,
      describe: (value) => `${turnSide(value)} ${mapTurnWords(value)}`, onChange: (value) => edit(() => setOrbit(mode, stop, { turnBy: value })) }, () => stop.view.turnBy ?? ORBIT_TURN)));
    if (circles) {
      const controls = orbitControls(mode, stop, name, (change) => edit(() => setOrbit(mode, stop, change), "speed" in change), () => cameraCurve(leg, project.video.camera));
      refreshers.push(controls.refresh);
      rows.push(...(flat ? [] : [row("Speed", controls.speed)]), more(() => CURVE_INFO[stop.view.curve ?? cameraCurve(leg, project.video.camera)].label.toLowerCase(), row("Motion", controls.motion)));
    }
    /** "Circles the stop while the marker waits 5 s". */
    const waits = () => { const pause = stop.at >= 1 ? pauseAt(timelineNow(), t, last()) : null; return pause ? ` while the marker waits ${Math.round(pause * 10) / 10} s` : ""; };
    return {
      icon: MARK_ICONS[stop.view.look === "marker" ? "zoom" : circles ? "circle" : "hold"], title: `Detour ${index + 1} · ${legName(t, first)}`, panel: true,
      what: () => (stop.view.look === "marker" ? "Zooms in, then back to the route" : flat ? `Pushes in on the stop${waits()}` : circles ? `Circles the stop${waits()}` : stop.view.name ? `Looks at ${stop.view.name}` : "Holds a view, then back to the route"),
      rows, notes: [unseen(t, stop.view.look, () => timed()?.start ?? hooks.time()), orbitNote, waitNote, backNote, flat ? flatNote("span", "flat-note") : null],
      remove: { label: `Remove ${name}`, run: () => { drop(leg.cameraStops, stop); fitCircle(project, team, first, null, timelineNow().schedules?.[t] ?? null); edited(); } },
      play: () => { const now = timed(); return { from: (now?.start ?? hooks.time()) - 0.5, to: (now?.end ?? hooks.time()) + 0.5 }; },
    };
  }

  function followBody(index: number): Body {
    const { teams, video } = store.project;
    const item = video.switches[index];
    const place = () => {
      const at = video.switches.indexOf(item);
      return { time: item.at, min: (video.switches[at - 1]?.at ?? -SWITCHES_APART) + SWITCHES_APART, max: (video.switches[at + 1]?.at ?? timelineNow().duration + SWITCHES_APART) - SWITCHES_APART };
    };
    const select = h("select", { class: "player-follow", "aria-label": "The camera follows from here", on: { change: () => { 
      item.follow = select.value;
      tidySwitches(video);
      // Following who is followed already is no switch: it is gone then, and with it its card.
      const at = video.switches.indexOf(item);
      pickOnBar(at < 0 ? null : { team: drawn!.team, id: `follow:${at}` });
      changed();
      if (at < 0) $("#add-button").focus();
    } } },
      h("option", { value: "all" }, "Everyone"), ...teams.map((team) => h("option", { value: team.id }, team.name))) as HTMLSelectElement;
    select.value = item.follow;
    return {
      icon: "visibility", title: "Camera switch", panel: true,
      rows: [
        row("From", timeStepper("when the camera switches", place, (direction) => {
          const { min, max } = place();
          const at = Math.max(min, Math.min(max, stepLength(item.at, direction, false)));
          if (Math.abs(at - item.at) < 0.005) return;
          item.at = Math.round(at * 10) / 10;
          changed();
          showItem();
        })),
        row("Follows", select),
      ],
      remove: { label: "Remove switch", run: () => { drop(video.switches, item); tidySwitches(video); changed(); } },
      play: () => ({ from: item.at - 1, to: item.at + 3 }),
    };
  }

  /** The map's look from a moment on. */
  function lookBody(index: number): Body {
    const { video } = store.project;
    const item = video.lookMoments[index];
    const actions = { project: () => store.project, savedStyles };
    const place = () => {
      const at = video.lookMoments.indexOf(item);
      return { time: item.at, min: (video.lookMoments[at - 1]?.at ?? -LOOKS_APART) + LOOKS_APART, max: (video.lookMoments[at + 1]?.at ?? timelineNow().duration + LOOKS_APART) - LOOKS_APART };
    };
    const look = lookSelect({ label: "Map look from here", none: () => "The legs' looks", main: true, plain: true, get: () => item.look, set: (id) => { item.look = id; changed(); showItem(); } }, actions);
    const seconds = () => lookChangeOf(item, video).seconds;
    const curve = curveChip({
      label: "Curve of the fade", title: "How the map goes over to this look",
      get: () => item.lookChange?.curve ?? null,
      set: (picked) => { const { curve: _, ...rest } = item.lookChange ?? {}; const next = picked ? { ...rest, curve: picked } : rest; item.lookChange = Object.keys(next).length ? next : null; changed(); },
      inherit: () => ({ label: `Video (${CURVE_INFO[video.lookChange.curve].label})`, curve: video.lookChange.curve }),
    });
    refreshers.push(look.refresh, () => curve.sync());
    return {
      icon: "palette", title: "Map look", panel: true,
      rows: [
        row("From", timeStepper("when the map look changes", place, (direction) => {
          const { min, max } = place();
          const at = Math.max(min, Math.min(max, stepLength(item.at, direction, false)));
          if (Math.abs(at - item.at) < 0.005) return;
          item.at = Math.round(at * 10) / 10;
          changed();
          showItem();
        })),
        row("Shows", look),
        row("Fades in", number({ value: seconds(), min: 0, max: MAX_LOOK_SECONDS, step: 0.5, unit: "s", label: "How long the map look fades in", describe: (value) => (value ? "" : "at once"),
          onChange: (value) => { item.lookChange = { ...item.lookChange, seconds: value }; changed(); showItem(); } }, seconds)),
        more(() => CURVE_INFO[lookChangeOf(item, video).curve].label, row("Curve", curve)),
      ],
      remove: { label: "Remove map look", run: () => { drop(video.lookMoments, item); dropUntouched(actions); changed(); } },
      play: () => ({ from: item.at - 1, to: item.at + seconds() + 2 }),
    };
  }

  function awardAt(t: number, index: number) {
    const timed = timedAwards(store.project, timelineNow()).filter((award) => award.team === t)[index];
    const award = store.project.teams[t].legs[timed?.leg]?.points.find((other) => other.at === timed.at && other.value === timed.value && other.note === timed.note);
    return award ? { timed, award } : null;
  }
  function pointsBody(t: number, index: number): Body | null {
    const found = awardAt(t, index);
    if (!found) return null;
    const { timed, award } = found;
    const team = store.project.teams[t];
    const note = h("input", { type: "text", maxLength: 60, value: award.note, placeholder: "Why (optional)", class: "bar-note", "aria-label": "Why the points are given",
      on: { change: () => { award.note = note.value.trim(); changed(); } } }) as HTMLInputElement;
    const time = () => stepNow()?.time ?? hooks.time();
    return {
      icon: "emoji_events", title: `Points · ${legName(t, timed.leg)}`, panel: true,
      rows: [row("Points", number({ value: award.value, min: -99, max: 99, skipZero: true, label: "Points given here", onChange: (value) => { award.value = value; changed(); } }, () => award.value)), row("Why", note)],
      remove: { label: "Remove these points", run: () => { drop(team.legs[timed.leg].points, award); changed(); } },
      play: () => ({ from: time() - 1, to: time() + 3 }),
    };
  }

  function eventBody(t: number, leg: number): Body {
    const data = store.project.teams[t].legs[leg];
    const text = h("input", { type: "text", maxLength: 80, value: data.event, class: "bar-note", "aria-label": "Event on arrival", on: { change: () => { data.event = text.value.trim(); changed(); } } }) as HTMLInputElement;
    const time = () => stepNow()?.time ?? hooks.time();
    return { icon: "campaign", title: `Event · ${legName(t, leg)}`, what: () => "Shows on arrival", panel: true, rows: [row("Says", text)],
      remove: { label: "Remove event", run: () => { data.event = ""; changed(); } }, play: () => ({ from: time() - 1, to: time() + 3 }) };
  }

  /** The seconds of a leg, its pause, the opening or the ending. */
  function lengthStepper(item: LengthItem, label: string) {
    const get = () => lengthOf(store.project, item);
    return number({ value: get(), min: () => lengthRange(store.project, item).min, max: () => lengthRange(store.project, item).max, step: 0.5, unit: "s", label,
      onChange: (value) => { if (setLength(store.project, item, value)) changed(); } }, get);
  }
  /** "auto" after a length, or the way back to it once it is set by hand. */
  function autoWords(item: LengthItem) {
    const back = h("button", { type: "button", class: "link-button phone-auto", title: "Back to automatic seconds", on: { click: () => { autoLength(store.project, item); changed(); } } }, "Make it automatic");
    const words = h("span", { class: "stepper-words" }, "auto");
    const draw = () => { const auto = isAutoLength(store.project, item); back.hidden = auto !== false; words.hidden = !auto; };
    draw();
    refreshers.push(draw);
    return [words, back];
  }
  function legBody(t: number, first: number): Body {
    const { project } = store;
    const team = project.teams[t];
    const last = legRuns(project, team)[first].last;
    const clock = project.timing.mode === "clock";
    const name = legName(t, first);
    const span = () => { const all = steps(t).filter((step) => step.leg !== undefined); const at = all.findIndex((step) => step.leg === first); return { from: all[at]?.time ?? 0, to: all[at + 1]?.time ?? timelineNow().duration - endingSeconds(project) }; };
    const times = clock ? legTimes(t, first, "phone", name) : null;
    if (times) refreshers.push(times.refresh);
    return {
      icon: null, emoji: team.legs[first].icon, title: name[0].toUpperCase() + name.slice(1), panel: true,
      rows: times ? [times.element] : [row("Takes", lengthStepper({ kind: "leg", team: t, leg: first }, "Seconds of this leg"), ...autoWords({ kind: "leg", team: t, leg: first })), row("Pause", lengthStepper({ kind: "pause", team: t, leg: last }, "Pause at the end of this leg"))],
      play: span,
    };
  }
  function endBody(kind: "opening" | "ending"): Body {
    const { project } = store;
    const takes = row("Takes", lengthStepper({ kind }, `Seconds of the ${kind}`), ...(kind === "ending" ? autoWords({ kind }) : []));
    if (kind === "opening") return { icon: "schedule", title: "Opening", panel: false, rows: [takes], play: () => ({ from: 0, to: project.video.intro }) };
    const shows = h("select", { "aria-label": "Ending shows", on: { change: () => { if (chooseEnding(project, shows.value as Project["video"]["endShows"])) changed(); else refresh(); } } }) as HTMLSelectElement;
    const hint = h("p", { class: "hint", role: "status" });
    const refresh = () => {
      drawEndingChoice(shows, project, true);
      const words = endingHint(project, changed, true);
      hint.hidden = !words.length;
      hint.replaceChildren(...words);
    };
    refresh();
    refreshers.push(refresh);
    return { icon: "schedule", title: "Ending", panel: false, rows: [takes, row("Shows", shows)], notes: [hint],
      play: () => ({ from: timelineNow().duration - endingSeconds(project), to: timelineNow().duration }) };
  }

  function bodyOf(step: BarStep, team: number): Body | null {
    if (step.end) return endBody(step.end);
    if (step.leg !== undefined) return legBody(team, step.leg);
    const { mark } = step;
    if (!mark) return null;
    const first = legRuns(store.project, store.project.teams[team])[mark.leg]?.first ?? mark.leg;
    if (mark.kind === "move") return moveBody(team, first, mark.index!);
    if (mark.kind === "wait") return waitBody(team, first, mark.index!);
    if (DETOUR_KINDS.includes(mark.kind)) return detourBody(team, first, mark.index!);
    if (mark.kind === "follow") return followBody(Number(mark.id.split(":")[1]));
    if (mark.kind === "look") return lookBody(Number(mark.id.split(":")[1]));
    if (mark.kind === "points") return pointsBody(team, Number(mark.id.split(":")[1]));
    return mark.kind === "event" ? eventBody(team, mark.leg) : null;
  }

  function hide() {
    const was = !root.hidden;
    drawn = null;
    refreshers = [];
    watchers = [];
    taps = 0;
    root.hidden = true;
    tip.hidden = true;
    box.replaceChildren();
    if (was) hooks.resized();
  }
  /** The very item a step stands for: another one can take its place in the list, and so its id. */
  function itemOf(step: BarStep, t: number): object | null {
    const { project } = store;
    if (step.end) return project.video;
    const legs = project.teams[t].legs;
    if (step.leg !== undefined) return legs[step.leg];
    const { mark } = step;
    if (!mark) return null;
    const lead = legs[legRuns(project, project.teams[t])[mark.leg]?.first ?? mark.leg];
    if (mark.kind === "move") return lead.keys[mark.index!];
    if (mark.kind === "wait") return lead.waits[mark.index!];
    if (DETOUR_KINDS.includes(mark.kind)) return lead.cameraStops[mark.index!];
    if (mark.kind === "follow") return project.video.switches[Number(mark.id.split(":")[1])];
    if (mark.kind === "look") return project.video.lookMoments[Number(mark.id.split(":")[1])];
    if (mark.kind === "points") return awardAt(t, Number(mark.id.split(":")[1]))?.award ?? null;
    return legs[mark.leg];
  }

  /** Shows the picked item, or brings its values up to date in place. */
  function draw() {
    const pick = playhead.covers ? barPick() : null;
    if (!pick || !store.project.teams[pick.team]) { if (!root.hidden) hide(); return; }
    const list = steps(pick.team);
    const index = list.findIndex((step) => step.id === pick.id);
    // The item is gone (removed, undone).
    if (index < 0) { hide(); pickOnBar(null); return; }
    if (drawn && drawn.id === pick.id && drawn.team === pick.team && drawn.project === store.project && drawn.mode === store.project.video.view3d.mode && drawn.item === itemOf(list[index], pick.team)) {
      [...refreshers, ...watchers].forEach((refresh) => refresh());
      return;
    }
    const item = itemOf(list[index], pick.team);
    if (drawn?.id !== pick.id || drawn.team !== pick.team || (drawn.project === store.project && drawn.item !== item)) { taps = 0; tip.hidden = true; }
    refreshers = [];
    watchers = [];
    drawn = { id: pick.id, team: pick.team, project: store.project, mode: store.project.video.view3d.mode, item };
    const body = bodyOf(list[index], pick.team);
    if (!body) { hide(); return; }
    const round = (label: string, name: IconName, className: string, click: () => void) => h("button", { type: "button", class: `phone-round ${className}`, "aria-label": label, title: label, on: { click } }, icon(name, 20));
    const go = (by: number) => {
      const all = steps(pick.team);
      const next = all[(all.findIndex((step) => step.id === pick.id) + by + all.length) % all.length];
      hooks.show(momentOf(next));
      pickOnBar({ team: pick.team, id: next.id });
      box.querySelector<HTMLElement>(by < 0 ? ".phone-previous" : ".phone-next")?.focus({ preventScroll: true });
    };
    const what = body.what ? h("p", { class: "phone-what" }, body.what()) : null;
    if (what) refreshers.push(() => { what.textContent = body.what!(); });
    box.replaceChildren(
      h("div", { class: "phone-title" }, body.icon ? icon(body.icon, 20) : h("span", { class: "timeline-detail-emoji", "aria-hidden": "true" }, body.emoji ?? ""), h("strong", {}, body.title),
        round("Close", "close", "phone-close", () => { pickOnBar(null); $("#add-button").focus(); })),
      ...[note ? h("p", { class: "phone-what phone-note", role: "status" }, note) : null, what, ...body.rows, ...(body.notes ?? [])].filter((node): node is HTMLElement => Boolean(node)),
      h("div", { class: "phone-actions" },
        round("Previous item", "chevron_left", "phone-previous", () => go(-1)),
        round("Next item", "chevron_right", "phone-next", () => go(1)),
        h("button", { type: "button", class: "button button-light phone-play move-play", title: "Play this part of the video", on: { click: () => { const { from, to } = body.play(); hooks.play({ from: Math.max(0, from), to }); } } }, icon("play_arrow", 20), "Play this"),
        ...(body.panel ? [round("All settings, in the editor", "edit", "phone-edit", () => { const step = stepNow(); if (step) hooks.edit(step); })] : []),
        ...(body.remove ? [(() => {
          const button = removeButton(body.remove!.label, () => { pickOnBar(null); body.remove!.run(); $("#add-button").focus(); });
          button.classList.add("phone-round");
          return button;
        })()] : [])));
    note = "";
    root.setAttribute("aria-label", body.title);
    root.hidden = false;
    root.scrollTop = 0;
    hooks.resized();
  }

  // After the third change in a row with − and + on one item: finer control is on a larger screen. Once, below the card.
  let before = "";
  const valueNear = (event: Event) => { const field = (event.target as HTMLElement).closest(".stepper-button")?.parentElement?.querySelector<HTMLElement>(".sfield"); return field ? field.querySelector("input")?.value ?? field.textContent ?? "" : null; };
  // What was said about adding the item is over with the first change.
  const dropNote = () => box.querySelector(".phone-note")?.remove();
  box.addEventListener("change", dropNote);
  box.addEventListener("click", (event) => { before = valueNear(event) ?? ""; }, true);
  box.addEventListener("click", (event) => {
    const now = valueNear(event);
    if (now === null || now === before) return;
    dropNote();
    taps += 1;
    if (taps === HINT_AFTER && largerScreenTip(tip, () => $("#save-project").click())) tip.scrollIntoView({ block: "nearest" });
  });

  onBarPick(draw);
  onPlayhead(() => watchers.forEach((refresh) => refresh()));
  return {
    draw,
    /** Said in the card that opens next, e.g. that adding the item carried its leg's camera moves over. */
    say(text: string) { note = text; },
  };
}
