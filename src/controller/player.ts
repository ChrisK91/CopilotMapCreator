import { notify, onChange, store } from "../model/store";
import { buildTimeline } from "../model/clock";
import { $, download, isPhone } from "../view/dom";
import { formatTime } from "../view/itinerary";
import { describeFrame, frameSize } from "../view/scene";
import { Stage } from "../view/Stage";
import { cameraLabel } from "../view/EditorMap";
import { exportStill, exportVideo } from "./exporter";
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
  const duration = () => (part ? partDuration(store.project, part) : buildTimeline(store.project, store.routes, store.paths).duration);
  const filename = (extension: string, of: Part | null = null) =>
    `waypoint-${new Date().toISOString().slice(0, 10)}${of ? `-part-${of.index + 1}-of-${of.count}` : ""}.${extension}`;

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
  }

  function play() {
    if (time >= duration()) time = 0;
    playing = true;
    playButton.textContent = "❚❚";
    playButton.setAttribute("aria-label", "Pause");
    const startedAt = performance.now() - time * 1000;
    const tick = (now: number) => {
      show((now - startedAt) / 1000);
      if (time >= duration()) pause();
      else frameRequest = requestAnimationFrame(tick);
    };
    frameRequest = requestAnimationFrame(tick);
  }

  /** Quick "follow" switch in the player, for trips with several teams. */
  const follow = $<HTMLSelectElement>("#player-follow");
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
  /** Recomputes the parts after a change; the previewed part stays the same by number. */
  function updateParts() {
    parts = videoParts(store.project, store.routes, store.paths);
    part = parts.length > 1 && part ? parts[Math.min(part.index, parts.length - 1)] : null;
    partSelect.hidden = parts.length < 2;
    partSelect.replaceChildren(
      new Option(`Whole video · ${formatTime(buildTimeline(store.project, store.routes, store.paths).duration)}`, ""),
      ...parts.map((candidate) => new Option(`Part ${candidate.index + 1}/${candidate.count} · ${candidate.from} → ${candidate.to} · ${formatTime(partDuration(store.project, candidate))}`, String(candidate.index))));
    partSelect.value = part ? String(part.index) : "";
    exportButton.textContent = part ? `Export part ${part.index + 1}` : "Export MP4";
    if (panel.open) drawPanel();
  }
  function choosePart(next: Part | null) {
    pause();
    part = next;
    updateParts();
    show(0);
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
        runExport(list);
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
      : "";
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

  /** Exports the whole video or the previewed part, or a list of parts one after another. */
  async function runExport(list: (Part | null)[] = [part]) {
    shareButton.hidden = true;
    if (exporting) {
      exporting.abort();
      return;
    }
    pause();
    exporting = new AbortController();
    exportButton.textContent = "Cancel";
    const controls = [playButton, stillButton, scrubber, follow, partSelect, $<HTMLButtonElement>("#parts-button")];
    for (const control of controls) control.disabled = true;
    const started = performance.now();
    const previewed = part;
    const files: File[] = [];
    try {
      for (const [n, item] of list.entries()) {
        part = item;
        const what = list.length > 1 ? `part ${n + 1} of ${list.length}` : item ? `part ${item.index + 1}` : "video";
        const blob = await exportVideo(stage, (share) => {
          status.textContent = `Rendering ${what}… ${Math.round(share * 100)}%`;
          scrubber.value = String(Math.round(share * 1000));
        }, exporting.signal, item);
        const name = filename("mp4", item);
        download(blob, name);
        files.push(new File([blob], name, { type: "video/mp4" }));
      }
      offerShare(files);
      const seconds = Math.round((performance.now() - started) / 1000);
      const size = files.reduce((sum, file) => sum + file.size, 0);
      status.textContent = files.length > 1
        ? `Done in ${seconds}s · ${files.length} MP4s, ${(size / 1e6).toFixed(1)} MB together.`
        : `Done in ${seconds}s · ${(size / 1e6).toFixed(1)} MB MP4.`;
    } catch (error) {
      if (files.length) offerShare(files);
      status.textContent = (error as Error).name === "AbortError"
        ? `Export cancelled${files.length ? ` after ${files.length} part${files.length === 1 ? "" : "s"}` : ""}.`
        : `Export failed: ${(error as Error).message}`;
    } finally {
      exporting = null;
      part = previewed;
      exportButton.textContent = part ? `Export part ${part.index + 1}` : "Export MP4";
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
  });
  exportButton.addEventListener("click", () => runExport());
  stillButton.addEventListener("click", async () => {
    pause();
    status.textContent = "Saving image…";
    try {
      download(await exportStill(stage, time, part), filename("png", part));
      status.textContent = "Image saved.";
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
