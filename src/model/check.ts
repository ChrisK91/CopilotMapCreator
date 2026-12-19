import type { LegTimes } from "./clock";
import { pathKm } from "./geo";
import { teamStops } from "./project";
import type { Project } from "./types";

// The trip check: things worth knowing before exporting. Each issue can point to the leg,
// stop or settings it is about, so the list can jump there.

export type IssueTarget =
  | { kind: "leg" | "stop"; team: number; index: number }
  | { kind: "video" };

export interface Issue {
  /** "warn": the video will look different than intended; "info": worth a look. */
  level: "warn" | "info";
  text: string;
  target?: IssueTarget;
}

/** Longer than this, short-video apps and WhatsApp Status may cut or split the video. */
const SHORT_VIDEO_SECONDS = 60;

export function checkTrip(
  project: Project,
  failedLegs: (teamIndex: number) => Set<number>,
  schedules: LegTimes[][] | null,
  videoSeconds: number,
): Issue[] {
  const issues: Issue[] = [];
  const several = project.teams.length > 1;
  project.teams.forEach((team, t) => {
    const who = several ? `${team.name}: ` : "";
    const stops = teamStops(project, team);
    if (several && stops.length < 2) {
      issues.push({ level: "warn", text: `${team.name} has no route yet (needs two stops).`, target: stops.length ? { kind: "stop", team: t, index: 0 } : undefined });
    }
    const legName = (i: number) => `${stops[i]?.name ?? "?"} → ${stops[i + 1]?.name ?? "?"}`;
    const failed = failedLegs(t);
    team.legs.forEach((leg, i) => {
      if (failed.has(i)) issues.push({ level: "warn", text: `${who}${legName(i)} is a straight line: routing failed.`, target: { kind: "leg", team: t, index: i } });
      if (leg.mode === "gpx" && !leg.track) issues.push({ level: "warn", text: `${who}${legName(i)} has no GPX track loaded.`, target: { kind: "leg", team: t, index: i } });
      if (schedules?.[t]?.[i]?.conflict) issues.push({ level: "warn", text: `${who}${legName(i)} leaves before it can (times were moved).`, target: { kind: "leg", team: t, index: i } });
      const from = stops[i];
      const to = stops[i + 1];
      if (from && to && leg.mode !== "gpx" && pathKm([[from.lat, from.lng], [to.lat, to.lng]]) < 0.05) {
        issues.push({ level: "info", text: `${who}${legName(i)} starts and ends at the same place.`, target: { kind: "leg", team: t, index: i } });
      }
    });
  });
  if (!project.video.credits) {
    issues.push({ level: "info", text: "Map credits are off: only for strictly private videos.", target: { kind: "video" } });
  }
  const vertical = project.video.aspect === "9:16";
  if (vertical && videoSeconds > SHORT_VIDEO_SECONDS) {
    const whole = Math.round(videoSeconds);
    const length = `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
    issues.push({ level: "info", text: `The video is ${length} long. Status updates and some short-video apps cut or split videos over a minute; “✂ Parts” in the preview exports it in short parts.`, target: { kind: "video" } });
  }
  return issues;
}
