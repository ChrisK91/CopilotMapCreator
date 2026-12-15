import type { Project } from "../model/types";

// The collapsed video sections say what they are set to, so nothing hides behind a closed section.

const seconds = (value: number) => (value > 0 ? `${value} s` : "off");

export function renderVideoSummaries(project: Project, photos: boolean) {
  const { video, timing } = project;
  const values: Record<string, string> = {
    ending: `Start ${seconds(video.intro)} · end ${seconds(video.outro)}${video.stats ? " · distance card" : ""}`,
    route: `${{ show: "Route shown", faint: "Route faint", hide: "Drawn as it goes" }[video.routeAhead]}${photos ? ` · photos ${video.photoSeconds} s` : ""}`,
    timing: timing.mode === "clock" ? "Trip clock" : "Seconds per leg",
    camera: [
      video.camera.mode === "follow" ? `Follow · zoom ${video.camera.zoom}` : "Whole legs",
      video.camera.offsetX || video.camera.offsetY ? "off-centre" : "",
      video.camera.lookAhead ? "looks ahead" : "",
    ].filter(Boolean).join(" · "),
  };
  document.querySelectorAll<HTMLElement>("[data-summary]").forEach((element) => {
    element.textContent = values[element.dataset.summary!] ?? "";
  });
}
