import { notify, onChange, store } from "../model/store";
import { buildTimeline } from "../model/clock";
import { draft, onDraft, shownProject } from "../model/draft";
import { pictures, pictureView, playhead, setPlayhead } from "../model/playhead";
import { routeState } from "./routing";
import { $, COVERING, download, h, isPhone, removeButton, setStatus, stepper } from "../view/dom";
import { icon } from "../view/icons";
import { drawPlane, setupSeek } from "../view/playhead";
import { closeMenuOf, menuIsOpen } from "../view/popover";
import { timeOfDay, videoClock } from "../view/timelineMarks";
import { formatTime } from "../view/itinerary";
import { describeFrame, frameSize } from "../view/scene";
import { heightsLoading, retryHeights } from "../services/elevation";
import { videoLooks } from "../model/looks";
import { demName, TileGaps } from "../model/tileGaps";
import { Stage } from "../view/Stage";
import { cameraLabel } from "../view/EditorMap";
import { exportEstimate, exportStill, exportVideo, freezeTrip, type Range, type Trip } from "./exporter";
import { EXPORTED_EVENT } from "./guide";
import { CHAPTER_MIN, chapters, markerStart, markersCsv, videoMarkers, type Clip } from "../model/markers";
import { zip } from "../model/zip";
import { renderExportsPanel } from "../view/exportsPanel";
import { openAddMenu } from "./addMenu";
import type { Now } from "./moment";
import { setupPhoneCard } from "./phoneCard";
import { barPick, drawPick, markIndex, pickOnBar } from "../view/timelineBar";

/** The timeline's Watch: play the video from a moment (whole-video seconds in `detail`). */
export const WATCH_EVENT = "timeline-watch";
/** A length is dragged on the timeline: stop there (whole-video seconds in `detail`), on the map or in the video. */
export const SEEK_EVENT = "timeline-seek";
/** Something was picked on the timeline: show its moment (whole-video seconds in `detail`), leaving the previewed part when it lies outside. */
export const SHOW_EVENT = "timeline-show";
/** A leg's card: show the video at a moment, paused. */
export const MOMENT_EVENT = "edit-moment";
/** A leg's card: play a stretch of the video (whole-video seconds: `{ from, to }`). */
export const PLAY_EVENT = "play-stretch";
/** Something was added or picked in the dock (an `Item`, and `focus`: the keyboard goes on in its card): the panel shows it. */
export const PICK_EVENT = "timeline-pick";
/** The list's note on sections: show the video and the parts panel's team choice. */
export const SECTION_TEAM_EVENT = "section-team";
import { heavy3d } from "../model/view3d";
import { autoCuts, partDuration, partTeam, partTitle, samePart, videoParts, type Part } from "../model/parts";
import { isSectionCut, tidyMessage, tidySections } from "../model/sections";
import { renderPartsPanel } from "../view/partsPanel";

const phone = matchMedia("(max-width: 760px)");
/** Where the video covers the editor. */
const covering = matchMedia(COVERING);

/**
 * The dock under the picture: play, time, the play head on the timeline and *Map | Video*. The video plays
 * in place of the map, with the export and its tools in the dock; the panel stays usable, so an edit shows
 * at once. On phones the same video and dock cover the screen (the preview).
 */
export function setupPlayer() {
  const area = $(".map-area");
  const mapStage = $(".map-stage");
  const timelineBox = $("#timeline");
  const closeup = $("#leg-closeup");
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
      ? exportEstimate(range.to - range.from, quality, heavy3d(store.project.video), 0, fps, bitrate, store.project.video.smoothDetail)
      : exportEstimate(duration(), quality, heavy3d(store.project.video), endHold, fps, bitrate, store.project.video.smoothDetail);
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
  /** A warning is read in full, also where the line under the bar is otherwise cut short. */
  const warns = (on: boolean) => status.toggleAttribute("data-warning", on);
  const showIdle = () => { warns(false); status.textContent = idleShown = idleText(); };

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
    // A phone's bar sits right under the picture, whatever its shape.
    area.style.setProperty("--picture-shape", String(width / height));
    area.classList.toggle("is-tall", height > width);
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
      : `Move to where the clip starts and press Set in${playhead.covers ? "" : " (I)"}, then where it ends: Set out${playhead.covers ? "" : " (O)"}.`;
    $("#range-text").classList.toggle("is-empty", !range);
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

  // --- The play head's moment, and what can go there ---

  /** A moment of the previewed video on the whole video's timeline (a part starts later in it). */
  const wholeTime = (at: number) => (part ? Math.max(part.start, Math.min(part.end, part.start + at - part.intro)) : at);
  const videoTime = () => wholeTime(time);
  /** A moment outside the previewed part (whole-video seconds) shows in the whole video. */
  function leavePart(at: number) {
    if (!part || (at >= part.start && at < part.end - 1e-6)) return;
    part = null;
    range = null;
    updateParts();
  }
  /** The way back: before the previewed part is its opening, after it its end. */
  const ownTime = (at: number) => (!part ? at : at < part.start ? 0 : at > part.end ? duration() : at - part.start + part.intro);

  const now = (): Now => ({ at: time, part, time: videoTime(), view: pictureView() });

  /** Where the preview covers the editor: the card of the item picked on the bar. */
  const cardBox = $("#phone-card");
  const card = setupPhoneCard(cardBox, {
    time: videoTime,
    show: showMoment,
    play: playStretch,
    edit(step) {
      close(false);
      const { mark } = step;
      document.dispatchEvent(new CustomEvent(PICK_EVENT, { detail: { team: barPick()?.team ?? store.activeTeam, leg: mark?.leg ?? step.leg ?? 0, kind: mark?.kind ?? null, index: (mark && markIndex(mark)) ?? 0, time: step.time, focus: true } }));
    },
    resized: () => { if (!player.hidden) layout(); },
  });
  /** "Add at 0:27.2" (phones: "Add"): the menu, then the new item's card in the panel, or under a phone's bar. */
  const addHere = $<HTMLButtonElement>("#add-button");
  const addLabel = $("#add-label");
  function drawAdd() {
    const text = covering.matches ? "Add" : playing ? "Add here" : `Add at ${says(videoTime())}`;
    if (addLabel.textContent !== text) addLabel.textContent = text;
  }
  function openAdd(keyboard: boolean) {
    if (!ready || exporting) return;
    pause();
    openAddMenu(addHere, {
      now,
      says,
      show(item) {
        if (item.time !== videoTime()) show(ownTime(item.time));
        if (item.note && playhead.covers) card.say(item.note);
        document.dispatchEvent(new CustomEvent(PICK_EVENT, { detail: { ...item, focus: keyboard } }));
        if (item.note) setStatus(item.note, true);
      },
      changed: () => show(time),
    });
  }
  // A click made with the keyboard has no detail: then the focus goes on in the panel.
  addHere.addEventListener("click", (event) => openAdd(event.detail === 0));

  /** Goes to a moment of the previewed video: the picture (while it shows) and the play head. */
  function show(at: number) {
    time = Math.max(0, Math.min(duration(), at));
    if (playhead.view === "video") drawPicture();
    drawPosition();
  }

  /** Shows a moment (seconds of the whole video), paused, also outside the previewed part. */
  function showMoment(at: number) {
    if (playing) pause();
    leavePart(at);
    show(ownTime(at));
  }

  function drawPicture() {
    const frame = describeFrame(shownProject(), store.routes, store.paths, time, part);
    pictures.video = frame.camera;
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
    drawAdd();
    setPlayhead({ time: videoTime() });
  }

  /** A moment of the whole video in the play head's words: seconds, or the time of day on the trip clock. */
  function says(at: number, { project, routes, paths }: Trip = shown()) {
    return timeOfDay(buildTimeline(project, routes, paths), at) || exact(at);
  }
  /** The play head on the bar, with the previewed part and the in/out stretch. The bar is always the whole video. */
  function drawHead(at = videoTime(), trip: Trip = shown()) {
    const timeline = buildTimeline(trip.project, trip.routes, trip.paths);
    // During a drag the bar keeps the scale it had.
    const whole = draft()?.scale ?? (timeline.duration || 1);
    const share = (seconds: number) => Math.max(0, Math.min(1, seconds / whole));
    drawPlane(plane, {
      at: share(at),
      part: part ? { from: share(part.start), to: share(part.end) } : null,
      range: range ? { from: share(wholeTime(range.from)), to: share(wholeTime(range.to)) } : null,
      text: says(at, trip),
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
  }

  /** Plays from the play head; `to` (the previewed video's seconds): up to there, whatever In/out says. */
  function play(to: number | null = null) {
    if (!ready || exporting) return;
    // Playing is for the video: from the map it switches there.
    if (playhead.view === "map") enterVideo();
    // With a range, play plays the clip. Its end can move while it plays (an edit in the panel).
    const within = () => (to === null ? range : null);
    const end = () => Math.min(within()?.to ?? Infinity, duration());
    if (time >= end() - 0.01 || time < (within()?.from ?? 0)) time = within()?.from ?? 0;
    stopAt = to;
    cancelAnimationFrame(frameRequest);
    playing = true;
    drawAdd();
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
    // What is picked on a phone's bar: its card in the preview, a line under the map.
    drawPick();
    card.draw();
  }
  /** What can be reached: not the map under the video, nothing behind a phone's preview, only Cancel while rendering. */
  function drawReach() {
    const { view, covers, rendering } = playhead;
    mapStage.inert = view === "video";
    for (const box of [timelineBox, closeup, cardBox]) box.inert = rendering;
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
    stage.setLook(store.project);
    layout();
    show(time);
  }
  /** The line under the bar: what an export would be (phones: a tip first). */
  function showOffer() {
    // Phones often run out of graphics memory at high resolutions and record a gray video.
    if (isPhone() && store.project.video.quality > 720) status.textContent = "Tip: on phones, export at 1080p or 4K may fail or come out gray. Pick 720p in the Video tab, or export on a computer.";
    else showIdle();
  }

  /** Shows the video; with `at` (whole-video seconds, from the timeline's Watch) it plays from there; `still`: paused. */
  function open(at?: unknown, still = false) {
    if (!ready || exporting) return;
    pause();
    // Heights that failed to load get another chance each time the video is opened.
    retryHeights();
    const from = typeof at === "number" ? at : null;
    if (from !== null) leavePart(from);
    // A phone's preview starts from the beginning; on a computer the video goes on from the play head.
    if (from !== null) time = ownTime(from);
    else if (phone.matches) time = 0;
    enterVideo();
    // Paused, a computer keeps the keyboard in the item's card, which stays beside the video.
    if (!still) play();
    if (!still || covering.matches) playButton.focus();
  }

  /** Plays from `from` to `to` (whole-video seconds) and stops there. */
  function playStretch({ from, to }: { from: number; to: number }) {
    if (!ready || exporting) return;
    pause();
    // Its last half second is a beat after what is played: that has to be in the part.
    leavePart(to - 0.5);
    time = Math.max(0, ownTime(from));
    play(ownTime(to));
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
  covering.addEventListener("change", () => {
    setView(playhead.view);
    drawAdd();
    if (playhead.view === "video") layout();
  });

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

  /** A phone's card stands where the export says how it goes: it closes first. */
  const closeCard = () => { if (playhead.covers) pickOnBar(null); };

  /** What an export has to say about map data that failed to load: which, and where to look. */
  const gapsNote = (gaps: TileGaps, what: "video" | "image" | "pictures") => {
    const missing = gaps.text(videoClock);
    if (!missing) return "";
    return ` Not everything loaded: ${missing}. The ${what} may show gaps there: ${what === "video" ? "watch it" : "look closely"}, and if ${what === "pictures" ? "they do" : "it does"}, wait a few minutes and ${what === "video" ? "export" : "save"} again.`;
  };

  /** Exports the whole video or the previewed part, or a list of parts or teams one after another. */
  async function runExport(jobs?: Job[]) {
    shareButton.hidden = true;
    if (exporting) {
      exporting.abort();
      return;
    }
    closeCard();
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
    warns(false);
    exporting = new AbortController();
    exportButton.textContent = "Cancel";
    setPlayhead({ rendering: true });
    drawReach();
    // Every job renders the same copy: nothing that changes meanwhile (a late route, automatic seconds) reaches the videos.
    const trip = freezeTrip();
    const { project } = trip;
    const { follow: followBefore, switches: switchesBefore, news: newsBefore } = project.video;
    const controls = [timeTotal, addHere, $<HTMLButtonElement>("#closeup-button"), viewMap, viewVideo, playButton, stillButton, scrubber, follow, partSelect, $<HTMLButtonElement>("#parts-button"), moreButton, rangeButton, $<HTMLButtonElement>("#mark-in"), $<HTMLButtonElement>("#mark-out"), $<HTMLButtonElement>("#clear-range")];
    for (const control of controls) control.disabled = true;
    const started = performance.now();
    const previewed = part;
    const files: File[] = [];
    let slowFrames = 0;
    const gaps = new TileGaps(demName(videoLooks(store.project).map((look) => look.theme)));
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
        // The first frame can take a while (what failed to load is asked for again).
        status.textContent = `Rendering ${what}… 0 %`;
        gaps.clip = list.length > 1 ? label ? `${label === "main" ? "main" : label} video` : `part ${(item?.index ?? n) + 1}` : "";
        const result = await exportVideo(stage, trip, (share) => {
          status.textContent = `Rendering ${what}… ${Math.round(share * 100)} %`;
          scrubber.value = String(Math.round(share * 1000));
          drawHead(wholeTime(from + share * length), trip);
        }, exporting.signal, item, job.range ?? null, gaps);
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
        + gapsNote(gaps, "video")
        + (routeState().straight || routeState().waiting ? ` ${routeNote().trim()}` : "");
      warns(slowFrames > 0 || Boolean(gaps.text(videoClock)));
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
    stage.setLook(store.project);
    updateParts();
    layout();
    show(time);
  }

  $("#preview-button").addEventListener("click", () => {
    // A phone's preview starts as a video to watch: the card comes with a tap on the bar.
    if (covering.matches) pickOnBar(null);
    open();
  });
  document.addEventListener(WATCH_EVENT, (event) => {
    open((event as CustomEvent<number>).detail);
  });
  document.addEventListener(MOMENT_EVENT, (event) => {
    open((event as CustomEvent<number>).detail, true);
  });
  document.addEventListener(PLAY_EVENT, (event) => playStretch((event as CustomEvent<{ from: number; to: number }>).detail));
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
  });
  setupSeek($("#timeline-tracks"), plane, {
    // On phones the timeline under the map has no play head: a tap there picks.
    ready: () => ready && !exporting && (playhead.view === "video" || !phone.matches),
    only: () => playhead.covers,
    seek(share) {
      if (playing) pause();
      show(ownTime(share * buildTimeline(store.project, store.routes, store.paths).duration));
    },
  });
  document.addEventListener(SEEK_EVENT, (event) => {
    if (!ready || exporting) return;
    if (playing) pause();
    show(ownTime((event as CustomEvent<number>).detail));
  });
  document.addEventListener(SHOW_EVENT, (event) => {
    if (!ready || exporting) return;
    showMoment((event as CustomEvent<number>).detail);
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
        const gaps = new TileGaps(demName(videoLooks(store.project).map((look) => look.theme)));
        try {
          for (const [k, marker] of moments.entries()) {
            exportsStatus(`Saving picture ${k + 1} of ${moments.length}…`);
            // A moment after arriving, when the marker has settled at the stop.
            const at = Math.min(to, from + marker.at + 0.8);
            gaps.clip = `picture ${k + 1}`;
            const blob = await exportStill(stage, trip, at, part, gaps);
            const seconds = Math.floor(marker.at);
            files.push({ name: `${String(k + 1).padStart(2, "0")}-${Math.floor(seconds / 60)}m${String(seconds % 60).padStart(2, "0")}s-${slug(marker.name) || "arrival"}.png`, data: new Uint8Array(await blob.arrayBuffer()) });
          }
          download(new Blob([zip(files) as Uint8Array<ArrayBuffer>], { type: "application/zip" }), sideName("arrivals", "zip"));
          exportsStatus(`${files.length} pictures saved in one ZIP file.${gapsNote(gaps, "pictures")}`);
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
    closeCard();
    pause();
    drawExports();
    exportsPanel.showModal();
  });
  exportsPanel.addEventListener("click", (event) => {
    if (event.target === exportsPanel || (event.target as HTMLElement).closest("[data-close]")) exportsPanel.close();
  });
  stillButton.addEventListener("click", async () => {
    if (exporting) return;
    closeCard();
    pause();
    exporting = new AbortController();
    setPlayhead({ rendering: true });
    drawReach();
    warns(false);
    status.textContent = "Saving image…";
    try {
      const gaps = new TileGaps(demName(videoLooks(store.project).map((look) => look.theme)));
      download(await exportStill(stage, freezeTrip(), time, part, gaps), filename("png", part));
      status.textContent = `Image saved.${gapsNote(gaps, "image")}`;
      warns(Boolean(gaps.text(videoClock)));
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
      if (video && !inPanel) { event.preventDefault(); cardBox.hidden ? close() : pickOnBar(null); }
      return;
    }
    if (exporting || (phone.matches && !video) || event.ctrlKey || event.metaKey || event.altKey) return;
    const dockChoice = target === scrubber || target === viewMap || target === viewVideo;
    // Text and number fields, lists and sliders of the panel keep every key.
    if (!dockChoice && target.closest("input:not([type=checkbox]):not([type=radio]), select, textarea, [contenteditable]")) return;
    const key = event.key.toLowerCase();
    if (event.key === " ") {
      // Space presses what has the focus; anywhere else, and on the timeline's items (Enter opens those), it plays.
      if (!dockChoice && !target.closest(".lane-item, .tl-mark, .map-item:not(.is-count)") && target.closest("button, a, summary, input, [role=menuitem], [role=tab]")) return;
      event.preventDefault();
      if (!event.repeat) playing ? pause() : play();
      return;
    }
    if (video) {
      // Video editors' keys for in and out points.
      if (key === "i") mark("in");
      if (key === "o") mark("out");
    }
    if (key === "m") {
      if (video || !covering.matches) { event.preventDefault(); openAdd(true); }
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
    for (const control of [playButton, viewVideo, scrubber, timeTotal, addHere]) control.disabled = !ready;
    // Undo and opening replace the project: what "Add at …" offers is about the old one.
    if (change === "load" || change === "history") closeMenuOf(addHere);
    // Another trip starts at its beginning, on the map.
    if (change === "load") {
      pickOnBar(null);
      close(false);
      time = 0;
      part = null;
      range = null;
    }
    if (!ready) close(false);
    if (video && ready && (change === "look" || change === "history")) stage.setLook(store.project);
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
    card.draw();
  });
  setView("map");
}
