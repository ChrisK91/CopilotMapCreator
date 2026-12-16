import { notify, onChange, store } from "../model/store";
import { buildTimeline } from "../model/clock";
import { $, download, h, isPhone, stepper } from "../view/dom";
import { cameraTeam, insertKey, moveSpot } from "../model/cameraKeys";
import { zoomName } from "../model/cameraPresets";
import { syncRun } from "../model/runs";
import { formatTime } from "../view/itinerary";
import { describeFrame, frameSize } from "../view/scene";
import { Stage } from "../view/Stage";
import { cameraLabel } from "../view/EditorMap";
import { exportEstimate, exportStill, exportVideo, type Range } from "./exporter";
import { EXPORTED_EVENT } from "./guide";
import { MAX_CAMERA_KEYS } from "../model/project";

/** Camera moves changed in the preview: the editor redraws its list. */
export const MOVES_EVENT = "camera-moves-changed";
import { heavy3d } from "../model/view3d";
import { autoCuts, partDuration, videoParts, type Part } from "../model/parts";
import { renderPartsPanel } from "../view/partsPanel";

/** Preview window: plays the video live, lets you scrub, and runs the export. */
export function setupPlayer() {
  const player = $("#player");
  const screen = $("#player-screen");
  const playButton = $<HTMLButtonElement>("#play-button");
  const scrubber = $<HTMLInputElement>("#scrubber");
  const exportButton = $<HTMLButtonElement>("#export-button");
  const stillButton = $<HTMLButtonElement>("#still-button");
  const status = $("#export-status");
  const stage = new Stage($("#stage"));

  let time = 0;
  let playing = false;
  let frameRequest = 0;
  let exporting: AbortController | null = null;
  // Export in parts: the parts for the current cuts, and the one being previewed (null = whole video).
  let parts: Part[] = [];
  let part: Part | null = null;
  // In and out points (seconds of the previewed video or part): export only that stretch.
  // Editing state, like the previewed part, so it isn't saved with the trip.
  let range: Range | null = null;
  const duration = () => (part ? partDuration(store.project, part) : buildTimeline(store.project, store.routes, store.paths).duration);
  const slug = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30);
  const filename = (extension: string, of: Part | null = null, team = "", clip: Range | null = null) =>
    `waypoint-${new Date().toISOString().slice(0, 10)}${team ? `-${slug(team) || "team"}` : ""}${of ? `-part-${of.index + 1}-of-${of.count}` : ""}${clip ? `-${clip.from.toFixed(1)}s-${clip.to.toFixed(1)}s` : ""}.${extension}`;

  /** 1:03.2: in and out points need tenths of a second. */
  const exact = (seconds: number) => `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(1).padStart(4, "0")}`;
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
    if (range && (range.from >= length || range.to - range.from < 0.1)) range = null;
    if (range) range.to = Math.min(range.to, length);
    $("#range-text").textContent = range
      ? `Exports ${exact(range.from)} – ${exact(range.to)} (${(range.to - range.from).toFixed(1)} s)`
      : "Move to where the clip starts and press Set in (I), then where it ends: Set out (O).";
    $("#clear-range").hidden = !range;
    rangeButton.setAttribute("aria-pressed", String(Boolean(range)));
    scrubber.classList.toggle("has-range", Boolean(range));
    if (range && length) {
      scrubber.style.setProperty("--range-from", `${(range.from / length) * 100}%`);
      scrubber.style.setProperty("--range-to", `${(range.to / length) * 100}%`);
    }
    exportButton.textContent = range ? "Export range" : part ? `Export part ${part.index + 1}` : "Export MP4";
  }
  function mark(which: "in" | "out") {
    pause();
    rangeBar.hidden = false;
    rangeButton.setAttribute("aria-expanded", "true");
    const length = duration();
    if (which === "in") range = { from: time, to: range && range.to > time ? range.to : length };
    else range = { from: range && range.from < time ? range.from : 0, to: time };
    drawRange();
    status.textContent = estimate();
  }
  function clearRange() {
    range = null;
    drawRange();
    status.textContent = estimate();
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
  function drawMove() {
    if (moveBar.hidden) return;
    if (playing) {
      moveBar.replaceChildren(h("span", { class: "range-text" }, "Pause where the camera should change, then add a move there."));
      return;
    }
    const spot = moveSpot(store.project, buildTimeline(store.project, store.routes, store.paths), time, part, cameraTeam(store.project, store.activeTeam));
    if (!spot.ok) {
      moveBar.replaceChildren(h("span", { class: "range-text", role: "status" }, spot.reason));
      return;
    }
    const team = store.project.teams[spot.team];
    const leg = team.legs[spot.leg];
    const where = `${store.project.teams.length > 1 ? `${team.name} · ` : ""}leg ${spot.leg + 1} at ${Math.round(spot.at * 100)} %`;
    const key = spot.key;
    if (!key) {
      const full = leg.keys.length >= MAX_CAMERA_KEYS;
      moveBar.replaceChildren(
        h("button", {
          type: "button", class: "button button-light button-small", disabled: full,
          on: { click: () => {
            // The new move keeps the zoom on screen, so nothing jumps; change it here once added.
            const before = [...leg.keys].reverse().find((candidate) => candidate.at < spot.at);
            if (!insertKey(leg, spot.at, { zoom: Math.round(spot.zoom * 2) / 2, angle: null, look: before?.look ?? null }, 0.01)) return;
            movesChanged(spot.team, spot.leg);
            drawMove();
            (moveBar.querySelector(".stepper-input") as HTMLInputElement | null)?.focus();
          } },
        }, "＋ Add a camera move here"),
        h("span", { class: "range-text", role: "status" }, full ? `This leg already has ${MAX_CAMERA_KEYS} moves.` : `${where[0].toUpperCase()}${where.slice(1)}. The move keeps the zoom you see; change it once added.`));
      return;
    }
    const index = leg.keys.indexOf(key);
    moveBar.replaceChildren(
      h("span", { class: "range-text", role: "status" }, `Move ${index + 1} · ${where}`),
      h("span", { class: "mini-label" }, "Zoom"),
      stepper({ value: key.zoom ?? Math.round(spot.zoom * 2) / 2, min: 1, max: 18, step: 0.5, label: `Zoom of move ${index + 1}`, describe: zoomName,
        onChange: (value) => { key.zoom = value; movesChanged(spot.team, spot.leg); } }),
      h("button", { type: "button", class: "link-button", on: { click: () => {
        leg.keys.splice(leg.keys.indexOf(key), 1);
        movesChanged(spot.team, spot.leg);
        drawMove();
      } } }, "Remove"),
      ...(key.look || key.angle ? [h("span", { class: "range-text" }, [key.look ? `looks at ${key.look.name}` : "", key.angle ? `${key.angle.pitch}° tilt` : ""].filter(Boolean).join(" · ") + " (in the leg's settings)")] : []));
  }
  function toggleMoves(open = moveBar.hidden) {
    pause();
    moveBar.hidden = !open;
    moveButton.setAttribute("aria-expanded", String(open));
    drawMove();
  }
  moveButton.addEventListener("click", () => toggleMoves());

  function show(at: number) {
    time = Math.max(0, Math.min(duration(), at));
    const frame = describeFrame(store.project, store.routes, store.paths, time, part);
    stage.render(frame);
    scrubber.value = String(duration() ? Math.round((time / duration()) * 1000) : 0);
    $("#time").textContent = `${formatTime(time)} / ${formatTime(duration())}`;
    $("#camera-zoom").textContent = cameraLabel(frame.camera.zoom, frame.camera.pitch, frame.camera.bearing);
  }

  function pause() {
    playing = false;
    cancelAnimationFrame(frameRequest);
    playButton.textContent = "▶\uFE0E";
    playButton.setAttribute("aria-label", "Play");
    drawMove();
  }

  function play() {
    // With a range, play plays the clip.
    const end = range ? range.to : duration();
    if (time >= end - 0.01 || (range && time < range.from)) time = range ? range.from : 0;
    playing = true;
    drawMove();
    playButton.textContent = "❚❚";
    playButton.setAttribute("aria-label", "Pause");
    const startedAt = performance.now() - time * 1000;
    const tick = (now: number) => {
      show(Math.min(end, (now - startedAt) / 1000));
      if (time >= end) pause();
      else frameRequest = requestAnimationFrame(tick);
    };
    frameRequest = requestAnimationFrame(tick);
  }

  /** Quick "follow" switch in the player, for trips with several teams. */
  const follow = $<HTMLSelectElement>("#player-follow");
  const teamsButton = $<HTMLButtonElement>("#teams-export");
  function renderFollow() {
    const { teams, video } = store.project;
    follow.hidden = teams.length < 2;
    teamsButton.hidden = teams.length < 2;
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
  /** Recomputes the parts after a change; the previewed part stays the same by number. */
  function updateParts() {
    parts = videoParts(store.project, store.routes, store.paths);
    part = parts.length > 1 && part ? parts[Math.min(part.index, parts.length - 1)] : null;
    partSelect.hidden = parts.length < 2;
    partSelect.replaceChildren(
      new Option(`Whole video · ${formatTime(buildTimeline(store.project, store.routes, store.paths).duration)}`, ""),
      ...parts.map((candidate) => new Option(`Part ${candidate.index + 1}/${candidate.count} · ${candidate.from} → ${candidate.to} · ${formatTime(partDuration(store.project, candidate))}`, String(candidate.index))));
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
    status.textContent = estimate();
  }
  function drawPanel() {
    renderPartsPanel(panel, store.project, parts, part, {
      changed: () => notify("look"),
      autoSplit(maxSeconds) {
        store.project.video.cuts = autoCuts(store.project, store.routes, store.paths, maxSeconds);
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

  function open() {
    player.hidden = false;
    updateParts();
    rangeBar.hidden = !range;
    rangeButton.setAttribute("aria-expanded", String(!rangeBar.hidden));
    renderFollow();
    stage.setLook(store.project.theme, store.project.video);
    layout();
    show(0);
    play();
    playButton.focus();
    // Phones often run out of graphics memory at high resolutions and record a gray video.
    const phone = isPhone();
    status.textContent = phone && store.project.video.quality > 720
      ? "Tip: on phones, export at 1080p or 4K may fail or come out gray. Pick 720p in the Video tab, or export on a computer."
      : estimate();
  }

  function close() {
    if (exporting) return;
    pause();
    player.hidden = true;
    $("#preview-button").focus();
  }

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

  /** One video (or part) to export; `follow` makes the camera follow that team for it. */
  interface Job { part: Part | null; follow?: string; range?: Range | null }

  /** Exports the whole video or the previewed part, or a list of parts or teams one after another. */
  async function runExport(list: Job[] = [{ part, range }]) {
    shareButton.hidden = true;
    if (exporting) {
      exporting.abort();
      return;
    }
    pause();
    exporting = new AbortController();
    exportButton.textContent = "Cancel";
    const controls = [playButton, stillButton, scrubber, follow, partSelect, $<HTMLButtonElement>("#parts-button"), teamsButton, rangeButton, moveButton, $<HTMLButtonElement>("#mark-in"), $<HTMLButtonElement>("#mark-out"), $<HTMLButtonElement>("#clear-range")];
    const followBefore = store.project.video.follow;
    for (const control of controls) control.disabled = true;
    const started = performance.now();
    const previewed = part;
    const files: File[] = [];
    let slowFrames = 0;
    try {
      for (const [n, job] of list.entries()) {
        const item = job.part;
        part = item;
        const team = job.follow ? store.project.teams.find((candidate) => candidate.id === job.follow) : undefined;
        if (team) store.project.video.follow = team.id;
        const what = team ? `${team.name}'s video (${n + 1} of ${list.length})` : list.length > 1 ? `part ${n + 1} of ${list.length}` : item ? `part ${item.index + 1}` : "video";
        const result = await exportVideo(stage, (share) => {
          status.textContent = `Rendering ${what}… ${Math.round(share * 100)}%`;
          scrubber.value = String(Math.round(share * 1000));
        }, exporting.signal, item, job.range ?? null);
        const blob = result.blob;
        slowFrames += result.slowFrames;
        const name = filename("mp4", item, team?.name, job.range ?? null);
        download(blob, name);
        files.push(new File([blob], name, { type: "video/mp4" }));
      }
      offerShare(files);
      const seconds = Math.round((performance.now() - started) / 1000);
      const size = files.reduce((sum, file) => sum + file.size, 0);
      status.textContent = (files.length > 1
        ? `Done in ${seconds}s · ${files.length} MP4s, ${(size / 1e6).toFixed(1)} MB together.`
        : `Done in ${seconds}s · ${(size / 1e6).toFixed(1)} MB MP4.`)
        // A frame that didn't finish loading may show empty map tiles: say so instead of hiding it.
        + (slowFrames ? ` ${slowFrames} frame${slowFrames === 1 ? "" : "s"} didn't finish loading the map in time (slow connection?) and may show gaps: watch the video, and export again if it does.` : "");
      window.dispatchEvent(new Event(EXPORTED_EVENT));
    } catch (error) {
      if (files.length) offerShare(files);
      status.textContent = (error as Error).name === "AbortError"
        ? `Export cancelled${files.length ? ` after ${files.length} part${files.length === 1 ? "" : "s"}` : ""}.`
        : `Export failed: ${(error as Error).message}`;
    } finally {
      exporting = null;
      part = previewed;
      store.project.video.follow = followBefore;
      drawRange();
      for (const control of controls) control.disabled = false;
      layout();
      show(time);
    }
  }

  $("#preview-button").addEventListener("click", open);
  $("#close-player").addEventListener("click", close);
  playButton.addEventListener("click", () => (playing ? pause() : play()));
  scrubber.addEventListener("input", () => {
    pause();
    show((Number(scrubber.value) / 1000) * duration());
    drawMove();
  });
  exportButton.addEventListener("click", () => runExport());
  // With several teams: one video per team, each following its team (the previewed part, or the whole video).
  teamsButton.addEventListener("click", () => runExport(store.project.teams.filter((team) => team.legs.length).map((team) => ({ part, follow: team.id, range }))));
  stillButton.addEventListener("click", async () => {
    pause();
    status.textContent = "Saving image…";
    try {
      download(await exportStill(stage, time, part), filename("png", part));
      status.textContent = "Image saved.";
      window.dispatchEvent(new Event(EXPORTED_EVENT));
    } catch (error) {
      status.textContent = (error as Error).message;
    }
    layout();
    show(time);
  });
  player.addEventListener("keydown", (event) => {
    // Escape in the parts panel closes only the panel.
    if (panel.open) return;
    if (event.key === "Escape") close();
    // Video editors' keys for in and out points.
    const typing = (event.target as HTMLElement).closest("input:not([type=range]), select, textarea");
    if (!exporting && !typing && !event.ctrlKey && !event.metaKey && !event.altKey) {
      if (event.key === "i" || event.key === "I") mark("in");
      if (event.key === "o" || event.key === "O") mark("out");
      if (event.key === "m" || event.key === "M") toggleMoves();
    }
    if (event.key === " " && event.target === player) {
      event.preventDefault();
      playing ? pause() : play();
    }
  });
  new ResizeObserver(() => { if (!player.hidden) layout(); }).observe(screen);

  onChange((change) => {
    const ready = store.project.teams.some((team, t) => team.legs.length > 0 && store.routes[t] && !store.routes[t].isEmpty);
    $<HTMLButtonElement>("#preview-button").disabled = !ready;
    if (player.hidden || exporting) return;
    if (!ready) return close();
    if (change === "look" || change === "load" || change === "history") stage.setLook(store.project.theme, store.project.video);
    updateParts();
    layout();
    if (!playing) show(time);
  });
}
