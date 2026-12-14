import { notify, onChange, store } from "../model/store";
import { buildTimeline } from "../model/clock";
import { $, download, isPhone } from "../view/dom";
import { formatTime } from "../view/itinerary";
import { describeFrame, frameSize } from "../view/scene";
import { Stage } from "../view/Stage";
import { exportStill, exportVideo } from "./exporter";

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
  const duration = () => buildTimeline(store.project, store.routes, store.paths).duration;
  const filename = (extension: string) => `waypoint-${new Date().toISOString().slice(0, 10)}.${extension}`;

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
    const frame = describeFrame(store.project, store.routes, store.paths, time);
    stage.render(frame);
    scrubber.value = String(duration() ? Math.round((time / duration()) * 1000) : 0);
    $("#time").textContent = `${formatTime(time)} / ${formatTime(duration())}`;
    $("#camera-zoom").textContent = `Zoom ${frame.camera.zoom.toFixed(1)}`;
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

  function open() {
    player.hidden = false;
    renderFollow();
    stage.setLook(store.project.theme, store.project.video.view);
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

  /** On phones the finished video can go straight to WhatsApp, Instagram and co. */
  const shareButton = $<HTMLButtonElement>("#share-video");
  let shareFile: File | null = null;
  function offerShare(file: File) {
    shareFile = navigator.canShare?.({ files: [file] }) ? file : null;
    shareButton.hidden = !shareFile;
  }
  shareButton.addEventListener("click", async () => {
    if (!shareFile) return;
    try {
      await navigator.share({ files: [shareFile], title: store.project.video.headline || "Trip video" });
    } catch (error) {
      if ((error as Error).name !== "AbortError") status.textContent = "Sharing didn't work here; the video was downloaded instead.";
    }
  });

  async function runExport() {
    shareButton.hidden = true;
    if (exporting) {
      exporting.abort();
      return;
    }
    pause();
    exporting = new AbortController();
    exportButton.textContent = "Cancel";
    for (const control of [playButton, stillButton, scrubber, follow]) control.disabled = true;
    const started = performance.now();
    try {
      const blob = await exportVideo(stage, (share) => {
        status.textContent = `Rendering video… ${Math.round(share * 100)}%`;
        scrubber.value = String(Math.round(share * 1000));
      }, exporting.signal);
      download(blob, filename("mp4"));
      offerShare(new File([blob], filename("mp4"), { type: "video/mp4" }));
      const seconds = Math.round((performance.now() - started) / 1000);
      status.textContent = `Done in ${seconds}s · ${(blob.size / 1e6).toFixed(1)} MB MP4.`;
    } catch (error) {
      status.textContent = (error as Error).name === "AbortError" ? "Export cancelled." : `Export failed: ${(error as Error).message}`;
    } finally {
      exporting = null;
      exportButton.textContent = "Export MP4";
      for (const control of [playButton, stillButton, scrubber, follow]) control.disabled = false;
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
  exportButton.addEventListener("click", runExport);
  stillButton.addEventListener("click", async () => {
    pause();
    status.textContent = "Saving image…";
    try {
      download(await exportStill(stage, time), filename("png"));
      status.textContent = "Image saved.";
    } catch (error) {
      status.textContent = (error as Error).message;
    }
    layout();
    show(time);
  });
  player.addEventListener("keydown", (event) => {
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
    if (change === "look" || change === "load" || change === "history") stage.setLook(store.project.theme, store.project.video.view);
    layout();
    if (!playing) show(time);
  });
}
