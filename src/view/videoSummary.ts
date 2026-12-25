import { ARROW_STEADY, usesShape } from "../model/project";
import type { Project } from "../model/types";
import { lookById } from "../model/looks";
import { nameOf } from "../model/themes";
import { endingSeconds } from "../model/ending";
import { endingWords } from "./endingField";
import { isStandardFine } from "./markerShape";

// The collapsed video sections say what they are set to, so nothing hides behind a closed section.

const seconds = (value: number) => (value > 0 ? `${value} s` : "off");
const INTRO_HOLD: Record<number, string> = { 0: "flies in at once", 0.15: "holds briefly", 0.35: "holds a third", 0.5: "holds half", 0.7: "holds long" };
const OUTRO_MOVE: Record<number, string> = { 0.3: "flies out quickly", 0.6: "flies out, then holds", 1: "flies out the whole ending" };

/** One line for the chosen "In the video" option (none for everything). */
const LAYER_HINTS: Record<string, string> = {
  all: "",
  map: "No title, caption or other text: map, route and markers only.",
  plain: "No map: route and markers on a plain ground.",
  key: "No map: route and markers on the key colour, to key out in your editor. Pick a colour not in your route.",
  overlay: "Only titles, captions, leaderboard and clock, on the key colour, to lay over another video.",
};
const NEWS_HINTS: Record<string, string> = {
  visit: "The camera visits another team's event or points while its banner shows.",
  note: "The camera stays; the banner starts with “Meanwhile”. Other teams' photos don't show.",
  all: "Every team's news and photos show, wherever the camera is.",
};
const OVERLAP_HINTS: Record<string, string> = {
  group: "Markers slide into one with “+1”.",
  side: "Markers travel next to each other.",
  combine: "One marker with a slice per team.",
};

export function renderVideoSummaries(project: Project, photos: boolean) {
  const { video, timing } = project;
  const outro = endingSeconds(project);
  const values: Record<string, string> = {
    ending: `Opening ${seconds(video.intro)}${video.intro > 0 && video.startView ? " on your view" : ""} · ending ${seconds(outro)}${outro > 0 ? `${video.outro === null ? " (auto)" : ""}${endingWords(project)}${video.endLook ? `, look ${lookById(project, video.endLook)?.name ?? nameOf(project.theme)}` : ""}` : ""}${video.stats && outro > 0 ? " · distance card" : ""}${video.endHold !== 1 ? ` · last frame ${video.endHold} s` : ""}`,
    route: [
      { show: "Route shown", faint: "Route faint", hide: "Drawn as it goes" }[video.routeAhead],
      video.traveler.smooth > 0 ? (video.traveler.smooth > 50 ? "marker very smooth" : video.traveler.smooth > 20 ? "marker smooth" : "marker rounded") : "marker exact",
      video.stopNamePlace !== "right" ? { right: "", left: "names left", above: "names above", below: "names below", auto: "names where there is room" }[video.stopNamePlace] : "",
      photos ? `photos ${video.photoSeconds} s` : "",
    ].filter(Boolean).join(" · "),
    marker: [
      isStandardFine(video.traveler) && video.traveler.shadowOpacity === 0.26 ? "Standard" : "Custom",
      { classic: "", edge: "", team: "team-colour ring", band: "colour band", white: "white ring" }[video.traveler.ring],
      usesShape(project, "arrow") && video.traveler.steady !== ARROW_STEADY ? (video.traveler.steady > ARROW_STEADY ? "very steady arrow" : video.traveler.steady > 0 ? "" : "arrow follows every bend") : "",
      video.traveler.perspective ? "size by perspective" : "",
    ].filter(Boolean).join(" · "),
    timing: timing.mode === "clock" ? `Trip clock${video.night.on ? " · night look" : ""}` : "Seconds per leg",
    export: [
      `${video.fps} fps`,
      video.smoothDetail ? "smoother detail" : "",
      { small: "small file", standard: "standard quality", high: "high quality for editing" }[video.bitrate],
      { all: "", map: "map only, no text", plain: "route on a plain ground", key: "route on a key colour", overlay: "text only" }[video.layers],
      video.timecode !== "off" ? "timecode" : "",
    ].filter(Boolean).join(" · "),
    endingTiming: [
      // The words of the options, so the folded line reads like what is chosen.
      INTRO_HOLD[video.introHold] ?? `holds ${Math.round(video.introHold * 100)} %`,
      OUTRO_MOVE[video.outroMove] ?? `flies out in ${Math.round(video.outroMove * 100)} %`,
      `last frame ${video.endHold} s`,
    ].join(" · "),
    camera: [
      video.camera.mode === "follow" ? video.camera.zoom === null ? "Follow · automatic zoom" : `Follow · zoom ${video.camera.zoom}` : "Whole legs",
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
  // Hints that say only what applies: the chosen option, credits while off, the phone note above 720p.
  const say = (id: string, text: string) => {
    const element = document.getElementById(id);
    if (element) { element.textContent = text; element.hidden = !text; }
  };
  say("layers-option-hint", LAYER_HINTS[video.layers]);
  // News and overlap: shown with teams (renderFollow); here only their words.
  const words = (id: string, text: string) => { const element = document.getElementById(id); if (element) element.textContent = text; };
  words("news-hint", NEWS_HINTS[video.news] ?? "");
  words("overlap-hint", `${OVERLAP_HINTS[video.overlap] ?? ""} A leg can choose its own (All settings → Teams).`);
  document.getElementById("credits-hint")?.toggleAttribute("hidden", video.credits);
  document.getElementById("phone-quality-hint")?.toggleAttribute("hidden", video.quality <= 720 || !matchMedia("(max-width: 760px), (pointer: coarse)").matches);
  // The key colour only matters for the keyed grounds.
  const keyField = document.getElementById("key-color-field");
  if (keyField) keyField.hidden = video.layers !== "key" && video.layers !== "overlay";
  // Each "·" part stays whole ("last frame 2 s" never splits into "2" and "s"): a value that needs two
  // lines breaks between its parts.
  document.querySelectorAll<HTMLElement>("[data-summary]").forEach((element) => {
    const value = values[element.dataset.summary!] ?? "";
    if (element.textContent === value) return;
    element.replaceChildren(...value.split(" · ").flatMap((part, i) => {
      const span = document.createElement("span");
      span.className = "summary-part";
      span.textContent = part;
      return i ? [" · ", span] : [span];
    }));
  });
}
