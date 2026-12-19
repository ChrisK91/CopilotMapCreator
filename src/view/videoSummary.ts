import type { Project } from "../model/types";
import { isStandardFine } from "./markerShape";

// The collapsed video sections say what they are set to, so nothing hides behind a closed section.

const seconds = (value: number) => (value > 0 ? `${value} s` : "off");

export function renderVideoSummaries(project: Project, photos: boolean) {
  const { video, timing } = project;
  const values: Record<string, string> = {
    ending: `Start ${seconds(video.intro)}${video.intro > 0 && video.startView ? " on your view" : ""} · end ${seconds(video.outro)}${video.stats && video.outro > 0 ? " · distance card" : ""}${video.endHold !== 1 ? ` · last frame ${video.endHold} s` : ""}`,
    route: [
      { show: "Route shown", faint: "Route faint", hide: "Drawn as it goes" }[video.routeAhead],
      video.traveler.smooth > 0 ? (video.traveler.smooth > 50 ? "marker very smooth" : video.traveler.smooth > 20 ? "marker smooth" : "marker rounded") : "marker exact",
      video.stopNamePlace !== "right" ? { right: "", left: "names left", above: "names above", below: "names below", auto: "names where there is room" }[video.stopNamePlace] : "",
      photos ? `photos ${video.photoSeconds} s` : "",
    ].filter(Boolean).join(" · "),
    marker: [
      isStandardFine(video.traveler) && video.traveler.shadowOpacity === 0.26 ? "Standard" : "Custom",
      { classic: "", edge: "", team: "team-colour ring", band: "colour band", white: "white ring" }[video.traveler.ring],
      video.traveler.perspective ? "size by perspective" : "",
    ].filter(Boolean).join(" · "),
    timing: timing.mode === "clock" ? "Trip clock" : "Seconds per leg",
    export: [
      `${video.fps} fps`,
      { small: "small file", standard: "standard quality", high: "high quality for editing" }[video.bitrate],
      { all: "", map: "map only, no text", plain: "route on a plain ground", key: "route on a key colour", overlay: "text only" }[video.layers],
      video.timecode !== "off" ? "timecode" : "",
    ].filter(Boolean).join(" · "),
    endingTiming: [
      video.introHold ? `holds ${Math.round(video.introHold * 100)} %` : "flies in at once",
      `flies out in ${Math.round(video.outroMove * 100)} %`,
      `last frame ${video.endHold} s`,
    ].join(" · "),
    camera: [
      video.camera.mode === "follow" ? `Follow · zoom ${video.camera.zoom}` : "Whole legs",
      video.camera.mode === "follow" && (video.camera.offsetX || video.camera.offsetY) ? "off-centre" : "",
      video.camera.mode === "follow" && video.camera.lookAhead ? "looks ahead" : "",
      video.camera.mode === "follow" && !video.camera.maxSpeed ? "keeps zoom on fast legs" : "",
      video.camera.mode === "follow" && video.camera.damping ? (video.camera.damping > 1.5 ? "very steady" : "steady") : "",
    ].filter(Boolean).join(" · "),
  };
  // With the map only or a plain ground, the on-screen text switches have no effect: say so there.
  const layersHint = document.getElementById("layers-hint");
  if (layersHint) {
    const textOff = video.layers !== "all" && video.layers !== "overlay";
    layersHint.hidden = !textOff;
    layersHint.textContent = textOff ? `The video shows ${{ map: "the map only", plain: "route and markers on a plain ground", key: "route and markers on a key colour" }[video.layers as "map" | "plain" | "key"]} (Fine-tuning → Export), so the title, caption, progress bar and other text stay off.` : "";
  }
  // The key colour only matters for the keyed grounds.
  const keyField = document.getElementById("key-color-field");
  if (keyField) keyField.hidden = video.layers !== "key" && video.layers !== "overlay";
  document.querySelectorAll<HTMLElement>("[data-summary]").forEach((element) => {
    element.textContent = values[element.dataset.summary!] ?? "";
  });
}
