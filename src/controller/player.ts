import { notify, onChange, store } from "../model/store";
import { buildTimeline, formatClock } from "../model/clock";
import { draft, onDraft, shownProject } from "../model/draft";
import { playhead, setPlayhead } from "../model/playhead";
import type { Project } from "../model/types";
import { routeState } from "./routing";
import { $, download, h, isPhone, removeButton, setStatus, stepper } from "../view/dom";
import { icon } from "../view/icons";
import { drawPlane, setupSeek } from "../view/playhead";
import { menuIsOpen } from "../view/popover";
import { videoClock } from "../view/timelineMarks";
import { cameraTeam, insertKey, moveSpan, moveSpot, takeView, waitSpot } from "../model/cameraKeys";
import { CURVE_INFO, curveChip } from "../view/curvePicker";
import { moveTiming } from "../view/moveTiming";
import { moveStrip } from "../view/moveStrip";
import { cameraCurve } from "../model/easing";
import { editWaits, runSeconds, WAIT_NOTE, waitTimes } from "../model/waits";
import { fitOrbitBack, insertStop, newOrbit, ORBIT_TURN, orbitBackText, orbitMotion, orbitNeed, replaceShot, STOP_FLY, STOP_HOLD, stopSpot, timedStops, turnSide, mapTurnWords, ZOOM_STOP, type TimedStop } from "../model/cameraStops";
import { capNote } from "../view/stopsField";
import type { Camera } from "../model/camera";
import { zoomName } from "../model/cameraPresets";
import { syncRun } from "../model/runs";
import { formatTime } from "../view/itinerary";
import { describeFrame, frameSize } from "../view/scene";
import { heightsLoading } from "../services/elevation";
import { Stage } from "../view/Stage";
import { cameraLabel } from "../view/EditorMap";
import { exportEstimate, exportStill, exportVideo, freezeTrip, type Range, type Trip } from "./exporter";
import { EXPORTED_EVENT } from "./guide";
import { MAX_CAMERA_KEYS } from "../model/project";
import { followAt, tidySwitches } from "../model/follow";
import { MAX_AWARDS, signed, timedAwards } from "../model/points";
import { CHAPTER_MIN, chapters, markerStart, markersCsv, videoMarkers, type Clip } from "../model/markers";
import { zip } from "../model/zip";
import { renderExportsPanel } from "../view/exportsPanel";

/** Camera moves changed in the preview: the editor redraws its list. */
export const MOVES_EVENT = "camera-moves-changed";
/** The timeline's Watch: play the video from a moment (whole-video seconds in `detail`). */
export const WATCH_EVENT = "timeline-watch";
/** A length is dragged on the timeline: stop there (whole-video seconds in `detail`), on the map or in the video. */
export const SEEK_EVENT = "timeline-seek";
/** A leg's card: show the video at a moment, paused, with the Moment bar on what is there. */
export const MOMENT_EVENT = "edit-moment";
/** The list's note on sections: show the video and the parts panel's team choice. */
export const SECTION_TEAM_EVENT = "section-team";
import { heavy3d } from "../model/view3d";
import { autoCuts, partDuration, partTeam, partTitle, samePart, videoParts, type Part } from "../model/parts";
import { isSectionCut, tidyMessage, tidySections } from "../model/sections";
import { renderPartsPanel } from "../view/partsPanel";

const phone = matchMedia("(max-width: 760px)");
/** Where the video covers the editor: phones, also on their side (styles.css has the same two). */
const covering = matchMedia("(max-width: 760px), (max-height: 500px)");

/**
 * The dock under the picture: play, time, the play head on the timeline and *Map | Video*. The video plays
 * in place of the map, with the export and its tools in the dock; the panel stays usable, so an edit shows
 * at once. On phones the same video and dock cover the screen (the preview).
 */
export function setupPlayer() {
  const area = $(".map-area");
  const mapStage = $(".map-stage");
  const timelineBox = $("#timeline");
  /** The picture: the video over the map; hidden while the map shows. */
  const player = $("#player");
  const screen = $("#player-screen");
  const playButton = $<HTMLButtonElement>("#play-button");
  const scrubber = $<HTMLInputElement>("#scrubber");
  const exportButton = $<HTMLButtonElement>("#export-button");
  const stillButton = $<HTMLButtonElement>("#still-button");
  const status = $("#export-status");
  const timeNow = $("#time-now");
  const timeTotal = $<HTMLButtonElement>("#time-total");
  const cameraReadout = $("#camera-zoom");
  const plane = $("#timeline-plane");
  const viewMap = $<HTMLInputElement>("#view-map");
  const viewVideo = $<HTMLInputElement>("#view-video");
  const stage = new Stage($("#stage"));

  let time = 0;
  let playing = false;
  /** The trip can be shown (at least one routed leg). */
  let ready = false;
  /** The move card's "More" fold stays as it was left when the card is redrawn. */
  let momentMoreOpen = false;
  /** Plays and pauses at this time ("Play this move"). */
  let stopAt: number | null = null;
  let frameRequest = 0;
  /** While it plays: when the previewed video's second 0 was, on the clock of `performance.now`. */
  let startedAt = 0;
  let exporting: AbortController | null = null;
  // Export in parts: the parts for the current cuts, and the one being previewed (null = whole video).
  let parts: Part[] = [];
  let part: Part | null = null;
  // In and out points (seconds of the previewed video or part): export only that stretch.
  // Editing state, like the previewed part, so it isn't saved with the trip.
  let range: Range | null = null;
  /** What the picture shows: the trip, or the copy a length is being dragged on. */
  const shown = (): Trip => ({ project: shownProject(), routes: store.routes, paths: store.paths });
  const duration = () => (part ? partDuration(shownProject(), part) : buildTimeline(shownProject(), store.routes, store.paths).duration);
  const slug = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30);
  const filename = (extension: string, of: Part | null = null, team = "", clip: Range | null = null) =>
    `waypoint-${new Date().toISOString().slice(0, 10)}${team ? `-${slug(team) || "team"}` : ""}${of ? `-part-${of.index + 1}-of-${of.count}` : ""}${clip ? `-${clip.from.toFixed(1)}s-${clip.to.toFixed(1)}s` : ""}.${extension}`;

  /** 1:03.2: in and out points need tenths of a second. */
  const exact = (seconds: number) => videoClock(seconds, true);
  /** "About 40 s to render · about 12 MB": shown before exporting, so a long wait is no surprise. */
  function estimate() {
    const { quality, fps, bitrate, endHold } = store.project.video;
    const { renderSeconds, bytes, measured } = range
      ? exportEstimate(range.to - range.from, quality, heavy3d(store.project.video), 0, fps, bitrate)
      : exportEstimate(duration(), quality, heavy3d(store.project.video), endHold, fps, bitrate);
    const time = renderSeconds < 60 ? `${Math.max(5, Math.round(renderSeconds / 5) * 5)} s` : `${Math.round(renderSeconds / 60)} min`;
    const size = bytes < 1e6 ? "under 1 MB" : `${Math.round(bytes / 1e6)} MB`;
    const what = range ? `${exact(range.from)}–${exact(range.to)}` : part ? `Part ${part.index + 1}` : "Video";
    return `${what} at ${quality === 2160 ? "4K" : `${quality}p`}${fps !== 30 ? ` ${fps} fps` : ""}: ${measured ? "" : "roughly "}${time} to render, about ${size}. Keep this tab open while it renders.`;
  }

  /** Says which legs on screen aren't the real route (yet), or "". */
  function routeNote() {
    const { waiting, straight } = routeState();
    const legs = (n: number) => `${n} leg${n > 1 ? "s" : ""}`;
    if (waiting) return `Still routing ${legs(waiting)}: a straight line for now. `;
    return straight ? `${legs(straight)} couldn't be routed and ${straight > 1 ? "are straight lines" : "is a straight line"}. ` : "";
  }
  const idleText = () => routeNote() + estimate();
  /** What the status line said when it last showed the estimate, so a later note only replaces that. */
  let idleShown = "";
  const showIdle = () => { status.textContent = idleShown = idleText(); };

  /** Ends a wait for the route: export now, or not. */
  let endWait: ((go: boolean) => void) | null = null;
  /** Holds the export back while legs are still being routed; true: go ahead. */
  function waitForRoute(): Promise<boolean> {
    return new Promise((resolve) => {
      endWait = (go) => {
        endWait = null;
        drawRange();
        if (!go) showIdle();
        resolve(go);
      };
      exportButton.textContent = "Cancel";
      status.replaceChildren("Waiting for the route, then exporting… ",
        h("button", { type: "button", class: "link-button", on: { click: () => endWait?.(true) } }, "Export now with straight lines"));
    });
  }
  /** The route arrived, or failed, while an export waited for it. */
  function checkWait() {
    const { waiting, straight } = routeState();
    if (!endWait || waiting) return;
    if (!straight) return endWait(true);
    // Not without asking: the person presses Export again to take the straight lines.
    endWait(false);
  }

  /** Fits the frame into the available space; the map keeps its own size, only the view is scaled. */
  function layout() {
    const { width, height } = frameSize(store.project);
    if (stage.frameWidth !== width || stage.frameHeight !== height) stage.setSize(width, height);
    const scale = Math.min(screen.clientWidth / width, screen.clientHeight / height) * 0.96;
    const root = stage.root;
    root.style.transform = `scale(${scale})`;
    root.style.left = `${(screen.clientWidth - width * scale) / 2}px`;
    root.style.top = `${(screen.clientHeight - height * scale) / 2}px`;
    if (!exporting) stage.setPixelRatio(Math.max(1, Math.min(2, devicePixelRatio * scale)));
  }

  const rangeBar = $("#range-bar");
  const rangeButton = $<HTMLButtonElement>("#range-button");
  function drawRange() {
    const length = duration();
    // While legs are routed the video can be shorter for a moment (a straight line in between): the stretch stays.
    // The same while a length is dragged: it may come back.
    if (!routeState().waiting && !draft()) {
      if (range && (range.from >= length || range.to - range.from < 0.1)) range = null;
      if (range) range.to = Math.min(range.to, length);
    }
    $("#range-text").textContent = range
      ? `Exports ${exact(range.from)} – ${exact(range.to)} (${(range.to - range.from).toFixed(1)} s)`
      : "Move to where the clip starts and press Set in (I), then where it ends: Set out (O).";
    $("#clear-range").hidden = !range;
    if (range) { rangeBar.dataset.from = range.from.toFixed(4); rangeBar.dataset.to = range.to.toFixed(4); }
    else { delete rangeBar.dataset.from; delete rangeBar.dataset.to; }
    rangeButton.setAttribute("aria-pressed", String(Boolean(range)));
    drawHead();
    exportButton.textContent = endWait || exporting ? "Cancel" : range ? "Export range" : part ? `Export part ${part.index + 1}` : "Export MP4";
  }
  function mark(which: "in" | "out") {
    pause();
    rangeBar.hidden = false;
    rangeButton.setAttribute("aria-expanded", "true");
    const length = duration();
    // A range starts and ends on a frame.
    const at = Math.min(length, onFrame(time));
    if (which === "in") range = { from: at, to: range && range.to > at ? range.to : length };
    else range = { from: range && range.from < at ? range.from : 0, to: at };
    drawRange();
    showIdle();
  }
  function clearRange() {
    range = null;
    drawRange();
    showIdle();
  }
  rangeButton.addEventListener("click", () => {
    rangeBar.hidden = !rangeBar.hidden;
    rangeButton.setAttribute("aria-expanded", String(!rangeBar.hidden));
    drawRange();
  });
  $("#mark-in").addEventListener("click", () => mark("in"));
  $("#mark-out").addEventListener("click", () => mark("out"));
  $("#clear-range").addEventListener("click", clearRange);

  // --- Camera moves at the moment on screen ---

  const moveBar = $("#move-bar");
  const moveButton = $<HTMLButtonElement>("#move-button");
  /** A move was added, changed or removed: keep the run's legs in step and redraw the frame and the editor. */
  function movesChanged(team: number, leg: number) {
    syncRun(store.project, store.project.teams[team], leg);
    notify("look");
    document.dispatchEvent(new Event(MOVES_EVENT));
  }
  /**
   * The move bar for the moment on screen: why there can't be a move here, "Add a camera move
   * here", or the move that is here with its zoom (changed live) and Remove.
   */
  /** A moment of the previewed video on the whole video's timeline (a part starts later in it). */
  const wholeTime = (at: number) => (part ? Math.max(part.start, Math.min(part.end, part.start + at - part.intro)) : at);
  const videoTime = () => wholeTime(time);
  /** The way back: before the previewed part is its opening, after it its end. */
  const ownTime = (at: number) => (!part ? at : at < part.start ? 0 : at > part.end ? duration() : at - part.start + part.intro);

  /** What a kind of item offers at the moment on screen: its controls, or why there are none. */
  type Offer = {
    /** The item that is at this moment (a move, a wait, a detour, a switch, awards), edited in place. */
    item?: HTMLElement[];
    /** Icon-and-word buttons that add one here. */
    actions?: HTMLElement[];
    /** A row under the buttons (the points row while open), and one-off notes. */
    after?: HTMLElement[];
    /** Why this kind can't be added here, or a note about how it will play. */
    why?: string;
  };
  /** An icon-and-word button of the bar's row; its sentence is the title. */
  const addButton = (name: Parameters<typeof icon>[0], words: string, title: string, className: string, click: () => void) =>
    h("button", { type: "button", class: `button button-light button-small moment-add ${className}`, title, on: { click } }, icon(name, 18), words);
  /** A label and its control, kept together on one line; the pairs wrap as wholes (a label column on phones). */
  const pair = (label: string, ...controls: HTMLElement[]) => h("span", { class: "stop-pair" }, h("span", { class: "mini-label" }, label), ...controls);
  /**
   * The card of the item at this moment (a camera move, a wait, a detour, a switch, awards): a title
   * line naming it with the trash at its end, then label + control pairs, then its notes.
   */
  const itemCard = (name: Parameters<typeof icon>[0], title: string, remove: HTMLElement | null, pairs: HTMLElement[], ...notes: HTMLElement[]) =>
    h("div", { class: "stop-panel moment-item" },
      h("div", { class: "stop-title" }, h("span", { class: "range-text stop-chip", role: "status" }, icon(name, 16), title), ...(remove ? [remove] : [])),
      ...(pairs.length ? [h("div", { class: "stop-pairs" }, ...pairs)] : []),
      ...notes);
  /** The reason line under the bar: an info icon and the reasons of every kind that can't be here, said once each. */
  const whyLine = (text: string) => h("p", { class: "moment-why", role: "status" }, icon("info", 16), h("span", {}, text));

  /** The moment on screen in words, for the bar's heading: "Team Red · leg 1 · 50 %", "Opening", "Team Red · waits at Salzburg Hbf". */
  function momentWhere(): { where: string; travels: boolean } {
    const { project } = store;
    const timeline = buildTimeline(project, store.routes, store.paths);
    const phase = timelinePhase();
    if (phase) return { where: phase === "intro" ? "Opening" : "Ending", travels: false };
    const now = videoTime();
    const t = cameraTeam(project, store.activeTeam, now);
    const team = project.teams[t];
    if (!team?.legs.length) return { where: "", travels: false };
    const several = project.teams.length > 1;
    const who = several ? `${team.name} · ` : "";
    const { moment, waiting } = timeline.team(t, now);
    if (moment.pause !== undefined || waiting !== null) {
      const stopId = team.stopIds[moment.legT > 0 || moment.pause !== undefined ? moment.legIndex + 1 : moment.legIndex];
      const name = project.stops.find((stop) => stop.id === stopId)?.name;
      return { where: `${who}${name ? `waits at ${name}` : "waits"}`, travels: false };
    }
    return { where: `${who}leg ${moment.legIndex + 1} · ${Math.round(Math.max(0, Math.min(1, moment.legT)) * 100)} %`, travels: true };
  }

  function drawMove() {
    if (moveBar.hidden) return;
    if (playing) {
      moveBar.replaceChildren(whyLine("Pause to add a camera move, wait, detour, follow switch or points here."));
      return;
    }
    const head = h("div", { class: "moment-head" },
      h("span", { class: "moment-time" }, `At ${exact(time)}`),
      h("span", { class: "moment-where" }, momentWhere().where));
    const offers = [moveControls(), waitControls(), stopControls(), followControls(), pointsControls()];
    const [move, wait, stop, follow, points] = offers;
    const reasons: string[] = [];
    const opening = timelinePhase() !== null;
    if (opening) {
      // The opening and ending: every kind but the follow switch says the same, so it is said once.
      reasons.push("Camera moves, waits, detours and points go where a marker travels, not during the opening or ending.");
    } else {
      // A camera move and a wait that can't be here for the same reason (a pause) say it once.
      if (move.why && wait.why && move.why.replace("a camera move", "a wait") === wait.why) reasons.push(move.why.replace("a camera move", "a camera move or a wait"));
      else reasons.push(...[move.why, wait.why].filter((why): why is string => !!why));
      for (const offer of [stop, points]) if (offer.why) reasons.push(offer.why);
    }
    const shown = opening ? [follow] : offers;
    const actions = shown.flatMap((offer) => offer.actions ?? []);
    moveBar.replaceChildren(head,
      ...shown.flatMap((offer) => offer.item ?? []),
      ...(actions.length ? [h("div", { class: "moment-actions" }, ...actions)] : []),
      ...shown.flatMap((offer) => offer.after ?? []),
      ...(reasons.length ? [whyLine([...new Set(reasons)].join(" "))] : []));
  }
  /** Whether the moment on screen is in the opening or ending ("intro" / "outro"), or null. */
  function timelinePhase(): "intro" | "outro" | null {
    const timeline = buildTimeline(store.project, store.routes, store.paths);
    let phase = timeline.phase(time);
    if (part) phase = { intro: part.intro && time < part.intro ? 1 : null, outro: part.outro && time > part.intro + part.end - part.start ? 1 : null };
    return phase.intro !== null ? "intro" : phase.outro !== null ? "outro" : null;
  }

  /**
   * "Follow from here": with several teams, the camera can switch to another team (or to every
   * team in view) at the moment on screen. A switch that is here can be changed or removed.
   */
  function followControls(): Offer {
    const { teams, video } = store.project;
    if (teams.length < 2) return {};
    const now = videoTime();
    const here = video.switches.find((item) => Math.abs(item.at - now) < 0.3) ?? null;
    const current = followAt(video, now).to;
    const select = h("select", { class: "player-follow", "aria-label": "The camera follows from here" },
      h("option", { value: "all" }, "Everyone"),
      ...teams.map((team) => h("option", { value: team.id }, team.name))) as HTMLSelectElement;
    select.value = here ? here.follow : current;
    select.addEventListener("change", () => {
      if (here) here.follow = select.value;
      else video.switches.push({ at: Math.round(now * 10) / 10, follow: select.value });
      tidySwitches(video);
      followChanged();
    });
    if (!here) {
      // Called "From here", so it doesn't read like the transport bar's "Follow: …", which sets the start.
      return { actions: [h("label", { class: "moment-follow", title: "The camera follows from this moment (a follow switch)" },
        icon("visibility", 18), "From here", select)] };
    }
    return { item: [itemCard("visibility", `Switch at ${exact(here.at)}`, removeButton("Remove switch", () => {
      video.switches.splice(video.switches.indexOf(here), 1);
      tidySwitches(video);
      followChanged();
    }), [pair("Follows", select)])] };
  }
  /**
   * Points scoring: give a team points at the moment on screen (on a computer this is the exact
   * way; the leg list works on phones). Awards of that team here can be removed.
   */
  let pointsTeam = "";
  let pointsValue = 1;
  /** Whether the points row is open (it stays open across redraws). */
  let pointsOpen = false;
  function pointsControls(): Offer {
    const { teams, video } = store.project;
    if (!video.points || teams.length < 2) return {};
    const timeline = buildTimeline(store.project, store.routes, store.paths);
    const now = videoTime();
    const racing = teams.filter((team) => team.legs.length);
    if (!racing.some((team) => team.id === pointsTeam)) pointsTeam = (racing.find((team) => team.id === followAt(video, now).to) ?? racing[0])?.id ?? "";
    const t = teams.findIndex((team) => team.id === pointsTeam);
    if (t < 0) return {};
    if (timelinePhase() !== null) return { why: "Points: not during the opening or ending." };
    const moment = timeline.team(t, now).moment;
    const leg = teams[t].legs[Math.min(moment.legIndex, teams[t].legs.length - 1)];
    const at = Math.round(Math.max(0, Math.min(1, moment.legT)) * 100) / 100;
    const here = timedAwards(store.project, timeline).filter((award) => award.team === t && Math.abs(award.time - now) < 0.3);
    const teamSelect = h("select", { class: "player-follow", "aria-label": "Team that gets the points",
      on: { change: () => { pointsTeam = teamSelect.value; drawMove(); } } },
      ...racing.map((team) => h("option", { value: team.id, selected: team.id === pointsTeam }, team.name))) as HTMLSelectElement;
    const note = h("input", { type: "text", maxLength: 60, placeholder: "Why (optional)", class: "bar-note", "aria-label": "Why the points are given" }) as HTMLInputElement;
    const give = () => {
      if (!pointsValue) return;
      leg.points.push({ at, value: pointsValue, note: note.value.trim() });
      leg.points.sort((a, b) => a.at - b.at);
      followChanged();
    };
    note.addEventListener("keydown", (event) => { if (event.key === "Enter") give(); });
    const toggle = h("button", { type: "button", class: "button button-light button-small moment-add points-add", "aria-expanded": String(pointsOpen),
      title: "Give a team points at this moment", on: { click: () => { pointsOpen = !pointsOpen; drawMove(); } } }, icon("emoji_events", 18), "Points");
    const row = h("div", { class: "moment-points" }, teamSelect,
      stepper({ value: pointsValue, min: -99, max: 99, label: "Points to give", skipZero: true, onChange: (value) => { pointsValue = value; } }),
      note,
      h("button", { type: "button", class: "button button-light button-small", disabled: leg.points.length >= MAX_AWARDS, on: { click: give } }, "Give points"));
    const awards = here.map((award) => h("div", { class: "stop-title" },
      h("span", { class: "range-text stop-chip", role: "status" }, icon("emoji_events", 16), `${signed(award.value)} · ${teams[t].name}${award.note ? ` · ${award.note}` : ""}`),
      removeButton(`Remove ${signed(award.value)}${award.note ? `: ${award.note}` : ""}`, () => {
        const list = teams[t].legs[award.leg].points;
        const index = list.findIndex((item) => item.at === award.at && item.value === award.value && item.note === award.note);
        if (index >= 0) list.splice(index, 1);
        followChanged();
      })));
    return { actions: [toggle], after: pointsOpen ? [row] : [],
      item: awards.length ? [h("div", { class: "stop-panel moment-item" }, ...awards)] : [] };
  }

  /**
   * Waits along a leg at the moment on screen: "Stop the marker here for 2 s", or, while it waits,
   * that wait with Remove. With several teams it is the team the camera shows (named).
   */
  let waitSeconds = 2;
  /** Said once after adding a wait, e.g. that the leg's camera moves were carried over. */
  let waitNote = "";
  function waitControls(): Offer {
    const timeline = buildTimeline(store.project, store.routes, store.paths);
    const spot = waitSpot(store.project, timeline, time, part, cameraTeam(store.project, store.activeTeam, videoTime()));
    const note = waitNote ? [h("p", { class: "moment-why", role: "status" }, icon("info", 16), h("span", {}, waitNote))] : [];
    waitNote = "";
    if (!spot.ok) return { why: spot.reason };
    const team = store.project.teams[spot.team];
    const leg = team.legs[spot.leg];
    const several = store.project.teams.length > 1;
    /** Changes the run's waits as the leg's wait cards do: tidy, moves carried, run in step, one undo step. */
    const edit = (mutate: (waits: typeof leg.waits) => void) => {
      const carried = editWaits(leg, mutate, spot.seconds);
      syncRun(store.project, team, spot.leg);
      notify("look");
      document.dispatchEvent(new Event(MOVES_EVENT));
      return carried;
    };
    if (spot.inWait === null) {
      const who = several ? team.name : "the marker";
      return { after: note, actions: [
        addButton("hourglass_empty", `Wait ${waitSeconds} s`, `Stop ${who} here for ${waitSeconds} s; change the length once added`, "wait-add", () => {
          const carried = edit((waits) => { waits.push({ at: spot.at, seconds: waitSeconds, note: "" }); });
          if (carried) waitNote = "The leg's camera moves now count in its time, so they stayed where the marker is.";
          // The waits are squeezed into the leg's time, so the marker reaches this place at
          // another moment now: go to where the new wait starts.
          const index = leg.waits.findIndex((wait) => wait.at === spot.at);
          const start = waitTimes(store.project, buildTimeline(store.project, store.routes, store.paths), spot.team, spot.leg)[index]?.start;
          if (start !== undefined) show((part ? start - part.start + part.intro : start) + 0.02);
          drawMove();
        })] };
    }
    const index = spot.inWait;
    const wait = leg.waits[index];
    const where = `${several ? `${team.name} · ` : ""}leg ${spot.leg + 1} at ${Math.round(spot.at * 100)} %`;
    const caption = h("input", { type: "text", maxLength: WAIT_NOTE, value: wait.note, placeholder: "Caption (optional)", class: "bar-note", "aria-label": `Caption of wait ${index + 1}`,
      on: { change: () => { edit((waits) => { waits[index].note = caption.value.trim().slice(0, WAIT_NOTE); }); } } }) as HTMLInputElement;
    // The status names the wait, so the "Wait" label isn't repeated.
    return { after: note, item: [itemCard("hourglass_empty", `Wait ${index + 1} · ${where}`, removeButton(`Remove wait ${index + 1}`, () => {
      edit((waits) => { waits.splice(index, 1); });
      drawMove();
    }), [pair("Stays", stepper({ value: wait.seconds, min: 0.5, max: 30, step: 0.5, unit: "s", label: `How long wait ${index + 1} is`, onChange: (value) => {
        // The next new wait is as long as the last one set.
        waitSeconds = value;
        edit((waits) => { waits[index].seconds = value; });
        // A longer or shorter wait moves where it starts: stay in it.
        const span = waitTimes(store.project, buildTimeline(store.project, store.routes, store.paths), spot.team, spot.leg)[index];
        if (span && (videoTime() < span.start || videoTime() > span.end)) show((part ? span.start - part.start + part.intro : span.start) + 0.02);
      } })), pair("Caption", caption)])] };
  }

  /**
   * Camera stops at the moment on screen: "Hold the camera here" (this view, 3 s) and "Zoom in
   * for a moment" (+2, 2 s); inside a stop, how long it stays, how fast it flies back, and Remove.
   * With several teams the stop goes on the leg of the team the camera shows.
   */
  let shownCamera: Camera | null = null;
  function stopControls(): Offer {
    const { project } = store;
    const timeline = buildTimeline(project, store.routes, store.paths);
    const now = videoTime();
    const spot = stopSpot(project, timeline, time, part, cameraTeam(project, store.activeTeam, now));
    if (!spot.ok) return { why: spot.reason };
    const team = project.teams[spot.team];
    const leg = team.legs[spot.leg];
    /** Shows the moment (whole-video time) in the preview's own time. */
    const seek = (at: number) => show((part ? at - part.start + part.intro : at) + 0.02);
    /** One change of the run's stops: the run in step, the frame and editor redrawn, one undo step. */
    const changed = () => {
      syncRun(project, team, spot.leg);
      notify("look");
      document.dispatchEvent(new Event(MOVES_EVENT));
    };
    const timedAgain = (index: number): TimedStop | undefined => timedStops(project, buildTimeline(project, store.routes, store.paths)).find((stop) => stop.team === spot.team && stop.leg === spot.leg && stop.index === index);
    if (!spot.inStop) {
      const camera = shownCamera;
      const followsOne = project.teams.length < 2 || project.teams.some((other) => other.id === followAt(project.video, now).to);
      const add = (stop: Parameters<typeof insertStop>[1]) => {
        const added = insertStop(leg, stop);
        if (!added) return;
        changed();
        // Show it holding: the bar then edits it, and the view is on screen.
        const timed = timedAgain(leg.cameraStops.indexOf(added));
        if (timed) seek(timed.start + timed.flyIn);
        drawMove();
      };
      const inPause = spot.pause !== null;
      const notes = [
        ...(followsOne ? [] : [inPause ? "Zoom in and Circle need one team in view: choose it in Follow." : "Zoom in needs one team in view: choose it in Follow."]),
        ...(followsOne && inPause && project.video.view3d.mode === "2d" ? ["Flat video: the camera pushes in instead of circling."] : []),
      ];
      return { why: notes.join(" ") || undefined, actions: [
        ...(camera ? [addButton("alt_route", "Hold view", "Camera detour: hold this view for 3 s, then back to the route", "stop-hold", () => {
          const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;
          add({ at: spot.at, hold: STOP_HOLD, flyIn: STOP_FLY, flyOut: STOP_FLY,
            view: { look: "place", center: [round(camera.center[0], 6), round(camera.center[1], 6)], zoom: round(camera.zoom, 2), pitch: round(camera.pitch, 1), bearing: round(camera.bearing, 1) } });
        })] : []),
        // Zooming on the marker and circling need the camera on one team: hidden otherwise, the reason line says why.
        ...(followsOne ? [addButton("zoom_in", "Zoom in", "Camera detour: zoom in on the marker for a moment (2 s), then back", "stop-zoom",
          () => add({ at: spot.at, hold: ZOOM_STOP.hold, flyIn: STOP_FLY, flyOut: STOP_FLY, view: { look: "marker", zoomBy: ZOOM_STOP.by } }))] : []),
        // Only while the marker waits at a stop: the camera circles it, starting on arrival.
        ...(followsOne && spot.pause !== null ? [addButton("360", "Circle", "Camera detour: circle the stop while the marker waits, then fly back", "stop-orbit", () => {
          if (spot.pause === null) return;
          // A camera step in the same pause would play under the circle: the circle replaces it.
          const replaced = replaceShot(project, team, spot.leg);
          add(newOrbit(project.video.view3d.mode, spot.pause, spot.endsVideo));
          if (replaced) setStatus(`The camera now circles the stop: it replaced the camera step (${replaced}).`, true);
        })] : [])] };
    }
    const on = spot.inStop;
    const stop = leg.cameraStops[on.index];
    if (!stop) return {};
    const several = project.teams.length > 1;
    const what = stop.view.look === "marker" ? `zooms in by ${stop.view.zoomBy ?? 0}` : stop.view.look === "stop" ? "circles the stop" : stop.view.name ? `looks at ${stop.view.name}` : "holds this view";
    /** Changes the stop; the moment on screen stays in it (back to where it holds, if it moved out). */
    const mode = project.video.view3d.mode;
    /** A circle can't come back faster than it turns: that is the least the way back can be. */
    const backMin = () => (stop.view.look === "stop" ? Math.max(0.5, orbitNeed(mode, stop)) : 0.5);
    const backStepper = stepper({ value: stop.flyOut, min: backMin, max: 5, step: 0.5, unit: "s", label: `How long camera detour ${on.index + 1} takes back to the route`, onChange: (value) => edit(() => { stop.flyOut = value; }) });
    /** The note that a short stay turns less than asked, with "Stay 2 s" as a one-tap fix: redrawn after every change, shown exactly while it is true. */
    const orbitNote = h("span", { class: "range-text orbit-note", role: "status" });
    const drawOrbit = () => capNote(orbitNote, mode, stop, (hold) => {
      edit((need) => { stop.hold = hold; fitOrbitBack(mode, stop, need); });
      holdStepper.setValue(stop.hold);
    });
    /** A circle's way back as it plays, when it is longer than the stepper says. */
    const backNote = h("span", { class: "range-text orbit-back", role: "status" });
    const edit = (mutate: (need: number) => void) => {
      const need = orbitNeed(mode, stop);
      mutate(need);
      changed();
      // A circle's stored way back follows its turn and stay (`fitOrbitBack`): keep the bar in step without rebuilding it.
      backStepper.setValue(stop.flyOut, backMin());
      backNote.textContent = orbitBackText(mode, stop);
      backNote.hidden = !backNote.textContent;
      drawOrbit();
      const timed = timedAgain(on.index);
      if (timed && (videoTime() < timed.start || videoTime() >= timed.end)) seek(timed.start + timed.flyIn);
      else show(time);
    };
    const holdStepper = stepper({ value: stop.hold, min: 0, max: 30, step: 0.5, unit: "s", label: `How long camera detour ${on.index + 1} stays`, onChange: (value) => edit((need) => { stop.hold = value; fitOrbitBack(mode, stop, need); }) });
    /** A label and its stepper, kept together on one line; the pairs wrap as wholes. */
    const pairs: HTMLElement[] = [pair("Stays", holdStepper), pair("Back in", backStepper)];
    if (stop.view.look === "marker") pairs.push(pair("Zoom",
      stepper({ value: stop.view.zoomBy ?? ZOOM_STOP.by, min: -4, max: 6, step: 0.5, label: `How much closer camera detour ${on.index + 1} zooms`, describe: (value) => `${value > 0 ? "+" : ""}${value}`,
        // Zooming by nothing does nothing: the stepper steps over zero.
        skipZero: true,
        onChange: (value) => edit(() => { stop.view.zoomBy = value; }) })));
    if (stop.view.look === "stop") {
      if (orbitMotion(mode, stop.view, stop.hold).flat) pairs.push(h("span", { class: "range-text" }, "pushes in (flat video)"));
      else pairs.push(pair("Turns", stepper({ value: stop.view.turnBy ?? ORBIT_TURN, min: -360, max: 360, step: 15, unit: "°", label: `How far camera detour ${on.index + 1} circles`,
        // The degrees sit in the field, as on the leg's card; beside it, which way round and how the map turns.
        describe: (value) => `${turnSide(value)} ${mapTurnWords(value)}`,
        // Turning by nothing does nothing: the stepper steps over zero.
        skipZero: true,
        onChange: (value) => edit((need) => { stop.view.turnBy = value; fitOrbitBack(mode, stop, need); }) })));
    }
    drawOrbit();
    backNote.textContent = stop.view.look === "stop" ? orbitBackText(mode, stop) : "";
    backNote.hidden = !backNote.textContent;
    // A title line (which detour, and the trash at its end), then the label and stepper pairs, then the notes.
    return { item: [itemCard("alt_route", `Camera detour ${on.index + 1} · ${several ? `${team.name} · ` : ""}leg ${on.leg + 1} · ${what}`,
      removeButton(`Remove camera detour ${on.index + 1}`, () => {
        leg.cameraStops.splice(on.index, 1);
        changed();
        drawMove();
      }), pairs, orbitNote, backNote)] };
  }

  /** Follow switches changed in the preview: redraw the frame, the bar and the editor. */
  function followChanged() {
    notify("look");
    document.dispatchEvent(new Event(MOVES_EVENT));
    drawMove();
  }

  /** Why there can't be a camera move here, "Add a camera move here", or the move that is here. */
  function moveControls(): Offer {
    const spot = moveSpot(store.project, buildTimeline(store.project, store.routes, store.paths), time, part, cameraTeam(store.project, store.activeTeam, videoTime()), store.routes);
    if (!spot.ok) return { why: spot.reason };
    const team = store.project.teams[spot.team];
    const leg = team.legs[spot.leg];
    const where = `${store.project.teams.length > 1 ? `${team.name} · ` : ""}leg ${spot.leg + 1} at ${Math.round(spot.at * 100)} %`;
    const key = spot.key;
    if (!key) {
      if (leg.keys.length >= MAX_CAMERA_KEYS) return { why: `Leg ${spot.leg + 1} already has ${MAX_CAMERA_KEYS} camera moves.` };
      return { actions: [addButton("videocam", "Camera move", "Add a camera move here: it keeps the zoom you see; change it once added", "move-add", () => {
        // The new move keeps the zoom on screen, so nothing jumps; change it here once added.
        const before = [...leg.keys].reverse().find((candidate) => candidate.at < spot.at);
        if (!insertKey(leg, spot.at, { zoom: Math.round(spot.zoom * 2) / 2, angle: null, look: before?.look ?? null }, 0.01)) return;
        movesChanged(spot.team, spot.leg);
        drawMove();
        (moveBar.querySelector(".stepper-input") as HTMLInputElement | null)?.focus();
      })] };
    }
    const index = leg.keys.indexOf(key);
    const free = store.project.video.view3d.mode === "free";
    const looksSwitch = h("div", { class: "segmented segmented-small", role: "radiogroup", "aria-label": `What move ${index + 1} looks at` },
      ...(["Follows marker", "Looks here"] as const).map((text, i) => {
        const looks = i === 1;
        const radio = h("input", { type: "radio", name: "move-look", checked: !!key.look === looks, on: { change: () => {
          if (!looks) key.look = null;
          else if (shownCamera) takeView(key, shownCamera, { free, looks: true });
          movesChanged(spot.team, spot.leg);
          drawMove();
        } } });
        return h("label", {}, radio, h("span", {}, text));
      }));
    const useView = h("button", { type: "button", class: "button button-light button-small move-view", title: "Set this move to the view on screen: zoom, and in Free 3D tilt and turn", on: { click: () => {
      if (!shownCamera) return;
      takeView(key, shownCamera, { free, looks: !!key.look });
      movesChanged(spot.team, spot.leg);
      drawMove();
    } } }, icon("my_location", 18), "Use this view");
    const timing = moveTiming(key, `move ${index + 1}`, () => { syncTiming(); movesChanged(spot.team, spot.leg); strip.draw(); });
    const strip = moveStrip(() => {
      const seconds = runSeconds(store.project, team, null, spot.leg);
      const anchor = { end: "ends here", centre: "centred here", start: "starts here" }[key.anchor ?? "end"];
      return { span: moveSpan(leg, key, seconds), curve: cameraCurve(leg, store.project.video.camera),
        words: key.seconds ? `${key.seconds} s, ${anchor}` : "Takes the stretch since the move before, ends here" };
    });
    const playMove = h("button", { type: "button", class: "button button-light button-small move-play", title: "Play this move: the time it takes, up to where it ends", on: { click: () => {
      const target = time;
      pause();
      // The move's real span (its length, or the stretch since the move before), with a beat before.
      const span = moveSpan(leg, key!, runSeconds(store.project, team, null, spot.leg));
      const lead = Math.min(10, Math.max(1, (span.at - span.from) * runSeconds(store.project, team, null, spot.leg))) + 0.5;
      show(Math.max(0, target - lead));
      stopAt = target + 0.5;
      play();
    } } }, icon("play_arrow", 18), "Play this move");
    const motionChip = curveChip({
      label: "Camera motion for this leg", title: "How the camera speeds up and slows down in this leg (moves, detours, camera step, moving on)",
      get: () => leg.curve, set: (curve) => { leg.curve = curve; movesChanged(spot.team, spot.leg); drawMove(); },
      inherit: () => { const video = store.project.video.camera.curve; return { label: `Video (${CURVE_INFO[video].label})`, curve: video }; },
    });
    const takesPair = pair("Takes", timing.takes);
    const timingPair = pair("Timing", timing.anchors);
    function syncTiming() { timingPair.hidden = !key!.seconds; }
    syncTiming();
    // Expert: how long the move takes and how it eases, folded with what it is now.
    const more = h("details", { class: "more stop-more", open: momentMoreOpen, on: { toggle: () => { momentMoreOpen = more.open; } } }, h("summary", {}, "More ", h("span", { class: "more-value" }, `${key.seconds ? `${key.seconds} s` : "length auto"} · ${CURVE_INFO[cameraCurve(leg, store.project.video.camera)].label.toLowerCase()}`)),
      h("div", { class: "stop-pairs" }, takesPair, timingPair, pair("Motion", motionChip), pair("Preview", playMove)));
    const taken = [key.angle ? `${key.angle.pitch}° tilt, turn ${key.angle.bearing}°` : "", key.look ? `looks at ${key.look.name}` : ""].filter(Boolean).join(" · ");
    return { item: [itemCard("videocam", `Move ${index + 1} · ${where}`, removeButton(`Remove move ${index + 1}`, () => {
      leg.keys.splice(leg.keys.indexOf(key), 1);
      movesChanged(spot.team, spot.leg);
      drawMove();
    }), [
      pair("Zoom", stepper({ value: key.zoom ?? Math.round(spot.zoom * 2) / 2, min: 1, max: 18, step: 0.5, label: `Zoom of move ${index + 1}`, describe: zoomName,
        onChange: (value) => { key.zoom = value; movesChanged(spot.team, spot.leg); } })),
      pair("Camera", looksSwitch),
      pair("View", useView, ...(taken ? [h("span", { class: "range-text" }, taken)] : [])),
    ], more, strip)] };
  }
  /**
   * The Moment bar can change its height, which moves the dock's row above it. A press that ends the typing in a
   * field changes the trip while the button is still down: drawing right then would move the pressed control away
   * from the pointer and lose the click, so it waits until the press is over.
   */
  let pressed = false;
  /** A control of the Moment bar is making a change (a field that is left has lost the focus already). */
  let barBusy = false;
  for (const kind of ["change", "click", "keydown"]) moveBar.addEventListener(kind, () => {
    barBusy = true;
    setTimeout(() => { barBusy = false; });
  }, true);
  let drawLater = false;
  document.addEventListener("pointerdown", () => { pressed = true; }, true);
  for (const over of ["pointerup", "pointercancel"]) document.addEventListener(over, () => {
    pressed = false;
    if (drawLater) setTimeout(() => { drawLater = false; drawMove(); });
  }, true);
  function drawMoveAfterPress() {
    if (pressed) drawLater = true;
    else drawMove();
  }
  function toggleMoves(open = moveBar.hidden) {
    pause();
    moveBar.hidden = !open;
    moveButton.setAttribute("aria-expanded", String(open));
    drawMove();
  }
  moveButton.addEventListener("click", () => toggleMoves());

  /** Goes to a moment of the previewed video: the picture (while it shows) and the play head. */
  function show(at: number) {
    time = Math.max(0, Math.min(duration(), at));
    if (playhead.view === "video") drawPicture();
    drawPosition();
  }

  function drawPicture() {
    const frame = describeFrame(shownProject(), store.routes, store.paths, time, part);
    shownCamera = frame.camera;
    stage.render(frame);
    // On terrain, ground heights for the camera may still be loading: draw again once they are.
    if (frame.heightsMissing) {
      const asked = time;
      heightsLoading()?.then(() => { if (!playing && time === asked && !exporting) show(asked); });
    }
    const readout = cameraLabel(frame.camera.zoom, frame.camera.pitch, frame.camera.bearing);
    if (cameraReadout.textContent !== readout) cameraReadout.textContent = readout;
  }

  function drawPosition() {
    const length = duration();
    scrubber.value = String(length ? Math.round((time / length) * 1000) : 0);
    // The exact moment (the slider itself has 1000 steps), and what a screen reader says;
    // while playing, not on every frame.
    const now = performance.now();
    if (!playing || now - spokenAt > 250) {
      spokenAt = now;
      scrubber.dataset.time = time.toFixed(4);
      scrubber.setAttribute("aria-valuetext", `${exact(time)}, frame ${Math.round(time * fps()) + 1} of ${lastFrame() + 1}`);
    }
    for (const [element, text] of [[timeNow, formatTime(time)], [timeTotal, formatTime(length)]] as const) if (element.textContent !== text) element.textContent = text;
    drawHead();
    setPlayhead({ time: videoTime() });
  }

  /** The play head on the bar, with the previewed part and the in/out stretch. The bar is always the whole video. */
  function drawHead(at = videoTime(), { project, routes, paths }: Trip = shown()) {
    const timeline = buildTimeline(project, routes, paths);
    // During a drag the bar keeps the scale it had.
    const whole = draft()?.scale ?? (timeline.duration || 1);
    const minutes = timeline.clockAt(at);
    const share = (seconds: number) => Math.max(0, Math.min(1, seconds / whole));
    drawPlane(plane, {
      at: share(at),
      part: part ? { from: share(part.start), to: share(part.end) } : null,
      range: range ? { from: share(wholeTime(range.from)), to: share(wholeTime(range.to)) } : null,
      text: minutes === null ? exact(at) : formatClock(minutes % 1440),
    });
  }

  let spokenAt = 0;
  /** The last frame index of the (part's) video: the end stays on the frame grid. */
  const lastFrame = () => Math.floor(duration() * fps() + 1e-9);
  /** Frames of the video: steps of one frame stay on the grid the export renders (k / fps). */
  const fps = () => store.project.video.fps;
  const onFrame = (seconds: number) => Math.round(seconds * fps()) / fps();
  /** One frame (or more) back or forward; from between two frames, the first step lands on the next one. */
  function stepFrames(frames: number) {
    pause();
    show(Math.max(0, Math.min(lastFrame(), Math.round(time * fps()) + frames)) / fps());
    drawMove();
  }

  function pause() {
    const played = playing;
    playing = false;
    stopAt = null;
    cancelAnimationFrame(frameRequest);
    playButton.replaceChildren(icon("play_arrow", 24));
    playButton.setAttribute("aria-label", "Play");
    // The slider's exact moment is only kept up a few times a second while it plays.
    if (played) drawPosition();
    drawMove();
  }

  function play() {
    if (!ready || exporting) return;
    // Playing is for the video: from the map it switches there.
    if (playhead.view === "map") enterVideo();
    // With a range, play plays the clip. Its end can move while it plays (an edit in the panel).
    const end = () => (range ? Math.min(range.to, duration()) : duration());
    if (time >= end() - 0.01 || (range && time < range.from)) time = range ? range.from : 0;
    cancelAnimationFrame(frameRequest);
    playing = true;
    drawMove();
    playButton.replaceChildren(icon("pause", 24));
    playButton.setAttribute("aria-label", "Pause");
    startedAt = performance.now() - time * 1000;
    const tick = (now: number) => {
      const last = end();
      const at = (now - startedAt) / 1000;
      show(Math.min(last, at));
      if (time >= last || (stopAt !== null && time >= stopAt)) {
        pause();
        // It ended early because a leg is a straight line for now: the moment comes back with the route.
        if (routeState().waiting && at > last + 0.2) time = at;
      } else frameRequest = requestAnimationFrame(tick);
    };
    frameRequest = requestAnimationFrame(tick);
  }

  /** Quick "follow" switch in the player, for trips with several teams. */
  const follow = $<HTMLSelectElement>("#player-follow");
  const moreButton = $<HTMLButtonElement>("#more-exports");
  function renderFollow() {
    const { teams, video } = store.project;
    follow.hidden = teams.length < 2;
    follow.replaceChildren(new Option("Follow: everyone", "all"), ...teams.map((team) => new Option(`Follow: ${team.name}`, team.id)));
    follow.value = teams.some((team) => team.id === video.follow) ? video.follow : "all";
  }
  follow.addEventListener("change", () => {
    store.project.video.follow = follow.value;
    notify("look");
  });

  // --- Parts ---

  const partSelect = $<HTMLSelectElement>("#part-select");
  const panel = $<HTMLDialogElement>("#parts-panel");
  /** Recomputes the parts after a change. When the previewed part is gone the whole video shows, at the same moment. */
  function updateParts() {
    parts = videoParts(shownProject(), store.routes, store.paths);
    const before = part;
    const next = before && parts.length > 1 ? samePart(before, parts) : null;
    if (before && !next) {
      // The time and the in/out stretch are seconds of that part.
      time = videoTime();
      startedAt = performance.now() - time * 1000;
      range = null;
    }
    part = next;
    partSelect.hidden = parts.length < 2;
    partSelect.replaceChildren(
      new Option(`Whole video · ${formatTime(buildTimeline(shownProject(), store.routes, store.paths).duration)}`, ""),
      ...parts.map((candidate) => new Option(`Part ${candidate.index + 1}/${candidate.count} · ${partTitle(candidate)} · ${formatTime(partDuration(shownProject(), candidate))}`, String(candidate.index))));
    partSelect.value = part ? String(part.index) : "";
    drawRange();
    if (panel.open) drawPanel();
  }
  function choosePart(next: Part | null) {
    pause();
    // In and out points belong to the video they were set in.
    if (next !== part) range = null;
    part = next;
    updateParts();
    show(0);
    drawMove();
    showIdle();
  }
  function drawPanel() {
    renderPartsPanel(panel, store.project, parts, part, {
      changed: (newOwner) => {
        // A new team for the sections can leave cuts on stops it doesn't visit: say so.
        const result = tidySections(store.project);
        const owner = partTeam(store.project).name;
        const said = tidyMessage(result) || (result.ignored ? `${result.ignored === 1 ? "A cut sits" : `${result.ignored} cuts sit`} on a stop ${owner} doesn't visit, so it makes no part.` : "");
        if (said) setStatus(said, true);
        notify(newOwner ? "stops" : "look");
      },
      autoSplit(maxSeconds) {
        // Sections the person made stay; the automatic cuts are worked out again.
        const sections = store.project.video.cuts.filter((id) => isSectionCut(store.project, id));
        store.project.video.cuts = [...sections, ...autoCuts(store.project, store.routes, store.paths, maxSeconds).filter((id) => !sections.includes(id))];
        notify("look");
      },
      preview(next) {
        panel.close();
        choosePart(next);
        play();
      },
      exportParts(list) {
        panel.close();
        runExport(list.map((item) => ({ part: item })));
      },
    });
  }
  partSelect.addEventListener("change", () => choosePart(partSelect.value === "" ? null : parts[Number(partSelect.value)] ?? null));
  $("#parts-button").addEventListener("click", () => {
    pause();
    drawPanel();
    panel.showModal();
  });
  panel.addEventListener("click", (event) => {
    if (event.target === panel || (event.target as HTMLElement).closest("[data-close]")) panel.close();
  });

  // --- Map | Video ---

  /** Shows the map or the video in the picture area. The map keeps its size under the video, so nothing jumps on the way back. */
  function setView(view: "map" | "video") {
    const video = view === "video";
    // A phone's preview is larger than the map area: the map waits at its own size.
    const covers = video && covering.matches;
    if (covers && !playhead.covers) mapStage.style.cssText = `inset: auto; width: ${mapStage.clientWidth}px; height: ${mapStage.clientHeight}px`;
    else if (!covers) mapStage.style.cssText = "";
    area.dataset.view = view;
    player.hidden = !video;
    viewMap.checked = !video;
    viewVideo.checked = video;
    setPlayhead({ view, covers });
    drawReach();
  }
  /** What can be reached: not the map under the video, nothing behind a phone's preview, only Cancel while rendering. */
  function drawReach() {
    const { view, covers, rendering } = playhead;
    mapStage.inert = view === "video";
    timelineBox.inert = rendering;
    document.querySelectorAll<HTMLElement>(".panel, .topbar").forEach((element) => { element.inert = covers || rendering; });
  }

  /** Brings the picture area up to date and shows the video there, at the play head. */
  function enterVideo() {
    const entering = playhead.view === "map";
    if (entering) setView("video");
    updateParts();
    if (entering) showOffer();
    else if (status.textContent === idleShown) showIdle();
    rangeBar.hidden = !range;
    rangeButton.setAttribute("aria-expanded", String(!rangeBar.hidden));
    renderFollow();
    stage.setLook(store.project.theme, store.project.video);
    layout();
    show(time);
    drawMove();
  }
  /** The line under the bar: what an export would be (phones: a tip first). */
  function showOffer() {
    // Phones often run out of graphics memory at high resolutions and record a gray video.
    if (isPhone() && store.project.video.quality > 720) status.textContent = "Tip: on phones, export at 1080p or 4K may fail or come out gray. Pick 720p in the Video tab, or export on a computer.";
    else showIdle();
  }

  /** Shows the video; with `at` (whole-video seconds, from the timeline's Watch) it plays from there; `still`: paused, with the Moment bar. */
  function open(at?: unknown, still = false) {
    if (!ready || exporting) return;
    pause();
    const from = typeof at === "number" ? at : null;
    // A moment outside the previewed part shows in the whole video.
    if (from !== null && part && (from < part.start || from > part.end)) { part = null; range = null; }
    // A phone's preview starts from the beginning; on a computer the video goes on from the play head.
    if (from !== null) time = ownTime(from);
    else if (phone.matches) time = 0;
    enterVideo();
    if (still) { toggleMoves(true); moveButton.focus(); }
    else { play(); playButton.focus(); }
  }

  /** Back to the map; the play head stays. */
  function close(focus = true) {
    if (exporting || playhead.view === "map") return;
    endWait?.(false);
    pause();
    setView("map");
    if (focus) $("#preview-button").focus();
  }
  viewMap.addEventListener("change", () => close(false));
  viewVideo.addEventListener("change", enterVideo);
  // Turning a phone or narrowing the window switches between the preview and the dock.
  covering.addEventListener("change", () => { setView(playhead.view); if (playhead.view === "video") layout(); });

  /** On phones the finished videos can go straight to WhatsApp, Instagram and co. */
  const shareButton = $<HTMLButtonElement>("#share-video");
  let shareFiles: File[] = [];
  function offerShare(files: File[]) {
    shareFiles = files.length && navigator.canShare?.({ files }) ? files : [];
    shareButton.hidden = !shareFiles.length;
    shareButton.textContent = files.length > 1 ? `Share ${files.length} videos…` : "Share video…";
  }
  shareButton.addEventListener("click", async () => {
    if (!shareFiles.length) return;
    try {
      await navigator.share({ files: shareFiles, title: store.project.video.headline || "Trip video" });
    } catch (error) {
      if ((error as Error).name !== "AbortError") status.textContent = "Sharing didn't work here; the video was downloaded instead.";
    }
  });

  /**
   * One video (or part) to export. `follow` makes the camera follow that team (or "all") the
   * whole time, without the video's follow switches; `name` goes into the file name.
   */
  interface Job { part: Part | null; follow?: string; range?: Range | null; name?: string }

  /** Exports the whole video or the previewed part, or a list of parts or teams one after another. */
  async function runExport(jobs?: Job[]) {
    shareButton.hidden = true;
    if (exporting) {
      exporting.abort();
      return;
    }
    if (endWait) return endWait(false);
    if (routeState().waiting) {
      pause();
      if (!(await waitForRoute())) return;
      // Parts were measured on the straight lines.
      if (jobs?.some((job) => job.part)) return showIdle();
    }
    const list: Job[] = jobs ?? [{ part, range }];
    if (list.some((job) => job.range && job.range.from >= duration())) {
      status.textContent = "The in/out stretch lies after the end of the video while legs are straight lines. Wait for the route, or clear In/out.";
      return;
    }
    pause();
    exporting = new AbortController();
    exportButton.textContent = "Cancel";
    setPlayhead({ rendering: true });
    drawReach();
    // Every job renders the same copy: nothing that changes meanwhile (a late route, automatic seconds) reaches the videos.
    const trip = freezeTrip();
    const { project } = trip;
    const { follow: followBefore, switches: switchesBefore, news: newsBefore } = project.video;
    const controls = [timeTotal, viewMap, viewVideo, playButton, stillButton, scrubber, follow, partSelect, $<HTMLButtonElement>("#parts-button"), moreButton, rangeButton, moveButton, $<HTMLButtonElement>("#mark-in"), $<HTMLButtonElement>("#mark-out"), $<HTMLButtonElement>("#clear-range")];
    for (const control of controls) control.disabled = true;
    const started = performance.now();
    const previewed = part;
    const files: File[] = [];
    let slowFrames = 0;
    try {
      for (const [n, job] of list.entries()) {
        const item = job.part;
        part = item;
        const team = job.follow ? project.teams.find((candidate) => candidate.id === job.follow) : undefined;
        project.video.follow = job.follow ?? followBefore;
        project.video.switches = job.follow ? [] : switchesBefore;
        // A perspective stays with its team: other teams' news shows as a note.
        project.video.news = job.follow && newsBefore === "visit" ? "note" : newsBefore;
        const label = job.name ?? team?.name;
        const what = label ? `${label === "main" ? "the main" : `${label}'s`} video (${n + 1} of ${list.length})` : list.length > 1 ? `part ${n + 1} of ${list.length}` : item ? `part ${item.index + 1}` : "video";
        const from = job.range?.from ?? 0;
        const length = (job.range?.to ?? (item ? partDuration(project, item) : buildTimeline(project, trip.routes, trip.paths).duration)) - from;
        const result = await exportVideo(stage, trip, (share) => {
          status.textContent = `Rendering ${what}… ${Math.round(share * 100)} %`;
          scrubber.value = String(Math.round(share * 1000));
          drawHead(wholeTime(from + share * length), trip);
        }, exporting.signal, item, job.range ?? null);
        const blob = result.blob;
        slowFrames += result.slowFrames;
        const name = filename("mp4", item, label === "main" ? "" : label, job.range ?? null);
        download(blob, name);
        files.push(new File([blob], name, { type: "video/mp4" }));
      }
      offerShare(files);
      const seconds = Math.round((performance.now() - started) / 1000);
      const size = files.reduce((sum, file) => sum + file.size, 0);
      status.textContent = (files.length > 1
        ? `Done in ${seconds} s · ${files.length} MP4s, ${(size / 1e6).toFixed(1)} MB together.`
        : `Done in ${seconds} s · ${(size / 1e6).toFixed(1)} MB MP4.`)
        // A frame that didn't finish loading may show empty map tiles: say so instead of hiding it.
        + (slowFrames ? ` ${slowFrames} frame${slowFrames === 1 ? "" : "s"} didn't finish loading the map in time (slow connection?) and may show gaps: watch the video, and export again if it does.` : "")
        + (routeState().straight || routeState().waiting ? ` ${routeNote().trim()}` : "");
      window.dispatchEvent(new Event(EXPORTED_EVENT));
    } catch (error) {
      if (files.length) offerShare(files);
      status.textContent = (error as Error).name === "AbortError"
        ? `Export cancelled${files.length ? ` after ${files.length} part${files.length === 1 ? "" : "s"}` : ""}.`
        : `Export failed: ${(error as Error).message}`;
    } finally {
      exporting = null;
      part = previewed;
      for (const control of controls) control.disabled = false;
      rendered();
    }
  }

  /** After rendering a video or picture: the editor is back in reach, and the picture shows the trip as it is now. */
  function rendered() {
    setPlayhead({ rendering: false });
    drawReach();
    if (!ready) return close();
    stage.setLook(store.project.theme, store.project.video);
    updateParts();
    layout();
    show(time);
  }

  $("#preview-button").addEventListener("click", () => open());
  document.addEventListener(WATCH_EVENT, (event) => {
    open((event as CustomEvent<number>).detail);
  });
  document.addEventListener(MOMENT_EVENT, (event) => {
    open((event as CustomEvent<number>).detail, true);
  });
  document.addEventListener(SECTION_TEAM_EVENT, () => {
    if (!ready || exporting) return;
    open(undefined, true);
    $("#parts-button").click();
    panel.querySelector<HTMLSelectElement>(".parts-team")?.focus();
  });
  $("#close-player").addEventListener("click", () => close());
  playButton.addEventListener("click", () => (playing ? pause() : play()));
  scrubber.addEventListener("input", () => {
    // Read first: pausing sets the slider to where the video stopped.
    const at = (Number(scrubber.value) / 1000) * duration();
    pause();
    show(at);
    drawMove();
  });
  setupSeek($("#timeline-tracks"), plane, {
    // On phones the timeline under the map keeps its own taps; it seeks in the preview.
    ready: () => ready && !exporting && (playhead.view === "video" || !phone.matches),
    only: () => playhead.covers,
    seek(share) {
      if (playing) pause();
      show(ownTime(share * buildTimeline(store.project, store.routes, store.paths).duration));
      drawMove();
    },
  });
  document.addEventListener(SEEK_EVENT, (event) => {
    if (!ready || exporting) return;
    if (playing) pause();
    show(ownTime((event as CustomEvent<number>).detail));
    drawMove();
  });
  // Every value of a drag: the parts and the picture as they would be (its seek follows).
  onDraft(() => { if (ready && !exporting) updateParts(); });
  exportButton.addEventListener("click", () => runExport());
  // --- More exports: perspectives, markers and chapters, pictures at every arrival ---

  const exportsPanel = $<HTMLDialogElement>("#exports-panel");
  /** The stretch the files cover: the previewed part (or whole video) and the in/out range. */
  const clip = (): Clip => ({ part, from: range ? range.from : 0, to: range ? Math.min(range.to, duration()) : duration() });
  const clipMarkers = () => videoMarkers(store.project, buildTimeline(store.project, store.routes, store.paths), clip());
  const exportsStatus = (text: string) => { const element = exportsPanel.querySelector("#exports-status"); if (element) element.textContent = text; };
  /** "trip-markers.csv" next to the video's own name. */
  const sideName = (suffix: string, extension: string) => filename(extension, part, "", range).replace(new RegExp(`\\.${extension}$`), `-${suffix}.${extension}`);
  function drawExports() {
    const arrivals = clipMarkers().filter((marker) => marker.kind === "arrival").length;
    renderExportsPanel(exportsPanel, store.project, {
      scope: range ? `${exact(range.from)}–${exact(range.to)}${part ? ` of part ${part.index + 1}` : ""}` : part ? `part ${part.index + 1} of ${part.count}` : "the whole video",
      arrivals,
      perspectives(list) {
        exportsPanel.close();
        runExport(list.map((item) => ({ part, range, follow: item.follow ?? undefined, name: item.follow === null ? "main" : item.follow === "all" ? "everyone" : undefined })));
      },
      markers() {
        const csv = markersCsv(clipMarkers(), store.project.video.fps, markerStart(store.project, clip()));
        download(new Blob([csv], { type: "text/csv" }), sideName("markers", "csv"));
        exportsStatus("Markers saved.");
      },
      chapters() {
        const list = chapters(store.project, clipMarkers(), clip().to - clip().from);
        if (!list) {
          exportsStatus(`YouTube needs at least three chapters of ${CHAPTER_MIN} s or more, starting at 0:00; this video has too few arrivals that far apart.`);
          return;
        }
        download(new Blob([list], { type: "text/plain" }), sideName("chapters", "txt"));
        exportsStatus("Chapters saved: paste them into the video's description.");
      },
      async stills() {
        if (exporting) return;
        const { from, to } = clip();
        const moments = clipMarkers().filter((marker) => marker.kind === "arrival");
        const files: { name: string; data: Uint8Array }[] = [];
        pause();
        exporting = new AbortController();
        setPlayhead({ rendering: true });
        drawReach();
        const trip = freezeTrip();
        try {
          for (const [k, marker] of moments.entries()) {
            exportsStatus(`Saving picture ${k + 1} of ${moments.length}…`);
            // A moment after arriving, when the marker has settled at the stop.
            const at = Math.min(to, from + marker.at + 0.8);
            const blob = await exportStill(stage, trip, at, part);
            const seconds = Math.floor(marker.at);
            files.push({ name: `${String(k + 1).padStart(2, "0")}-${Math.floor(seconds / 60)}m${String(seconds % 60).padStart(2, "0")}s-${slug(marker.name) || "arrival"}.png`, data: new Uint8Array(await blob.arrayBuffer()) });
          }
          download(new Blob([zip(files) as Uint8Array<ArrayBuffer>], { type: "application/zip" }), sideName("arrivals", "zip"));
          exportsStatus(`${files.length} pictures saved in one ZIP file.`);
        } catch (error) {
          exportsStatus((error as Error).message);
        } finally {
          exporting = null;
          rendered();
        }
      },
    });
  }
  moreButton.addEventListener("click", () => {
    pause();
    drawExports();
    exportsPanel.showModal();
  });
  exportsPanel.addEventListener("click", (event) => {
    if (event.target === exportsPanel || (event.target as HTMLElement).closest("[data-close]")) exportsPanel.close();
  });
  stillButton.addEventListener("click", async () => {
    if (exporting) return;
    pause();
    exporting = new AbortController();
    setPlayhead({ rendering: true });
    drawReach();
    status.textContent = "Saving image…";
    try {
      download(await exportStill(stage, freezeTrip(), time, part), filename("png", part));
      status.textContent = "Image saved.";
      window.dispatchEvent(new Event(EXPORTED_EVENT));
    } catch (error) {
      status.textContent = (error as Error).message;
    } finally {
      exporting = null;
      rendered();
    }
  });

  // The dock's keys work wherever the keyboard is, unless something there uses them itself.
  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || !ready || menuIsOpen() || document.querySelector("dialog[open]")) return;
    const target = event.target as HTMLElement;
    const inPanel = Boolean(target.closest(".panel, .topbar"));
    const video = playhead.view === "video";
    if (event.key === "Escape") {
      // In the panel Escape closes what is open there (controller/shortcuts.ts).
      if (video && !inPanel) { event.preventDefault(); close(); }
      return;
    }
    if (exporting || (phone.matches && !video) || event.ctrlKey || event.metaKey || event.altKey) return;
    const dockChoice = target === scrubber || target === viewMap || target === viewVideo;
    // Text and number fields, lists and sliders of the panel keep every key.
    if (!dockChoice && target.closest("input:not([type=checkbox]):not([type=radio]), select, textarea, [contenteditable]")) return;
    const key = event.key.toLowerCase();
    if (event.key === " ") {
      // Space presses what has the focus; anywhere else it plays.
      if (!dockChoice && target.closest("button, a, summary, input, [role=menuitem], [role=tab]")) return;
      event.preventDefault();
      if (!event.repeat) playing ? pause() : play();
      return;
    }
    if (video) {
      // Video editors' keys for in and out points.
      if (key === "i") mark("in");
      if (key === "o") mark("out");
      if (key === "m") toggleMoves();
    }
    // One frame back or forward with , and . (Shift: a second); on the position slider also ← →.
    // (Shift changes the typed character, and AZERTY or German keyboards put the keys elsewhere: with Shift the key's place counts.)
    const back = event.key === "," || (event.shiftKey && event.code === "Comma");
    const forward = event.key === "." || (event.shiftKey && event.code === "Period");
    const arrow = target === scrubber && (event.key === "ArrowLeft" || event.key === "ArrowRight");
    if (back || forward || arrow) {
      event.preventDefault();
      const direction = back || event.key === "ArrowLeft" ? -1 : 1;
      stepFrames(direction * (event.shiftKey ? fps() : 1));
    }
  });
  new ResizeObserver(() => { if (!player.hidden) layout(); }).observe(screen);

  onChange((change) => {
    const video = playhead.view === "video";
    // Routing notes come after each answer: say what is still straight, and go on if waiting.
    if (change === "notes") {
      if (!video || exporting) return;
      if (endWait) return checkWait();
      return status.textContent === idleShown ? showIdle() : undefined;
    }
    ready = store.project.teams.some((team, t) => team.legs.length > 0 && store.routes[t] && !store.routes[t].isEmpty);
    $<HTMLButtonElement>("#preview-button").disabled = !ready;
    if (exporting) return;
    for (const control of [playButton, viewVideo, scrubber, timeTotal]) control.disabled = !ready;
    // Another trip starts at its beginning, on the map.
    if (change === "load") {
      close(false);
      time = 0;
      part = null;
      range = null;
    }
    if (!ready) close(false);
    if (video && ready && (change === "look" || change === "history")) stage.setLook(store.project.theme, store.project.video);
    updateParts();
    if (playhead.view === "video") {
      renderFollow();
      layout();
      if (status.textContent === idleShown) showIdle();
    }
    // While it plays the next frame shows the change; paused, the moment stays (a shorter trip ends earlier).
    if (!playing) {
      const kept = time;
      show(kept);
      // Shorter only until the route is there: keep the moment for then.
      if (routeState().waiting) time = kept;
    }
    // The Moment bar's own controls redraw it when they need to; redrawing here would take their focus.
    if (!barBusy && !moveBar.contains(document.activeElement)) drawMoveAfterPress();
  });
  setView("map");
}
