import { endingSeconds } from "./ending";
import { legRuns } from "./runs";
import type { Timeline } from "./clock";
import { cutDepartures, partTitle, type Part } from "./parts";
import { SECTION_START, sectionsOf } from "./sections";
import type { Project } from "./types";
import { timecodeLabel, startFrame } from "./timecode";
import { signed, timedAwards } from "./points";
import { timedWaits } from "./waits";
import { playingStops } from "./cameraStops";

/** A moment worth a marker in a video editor: an arrival, an event, a camera switch. */
export interface VideoMarker {
  /** Seconds into the exported file. */
  at: number;
  name: string;
  kind: "opening" | "section" | "arrival" | "event" | "wait" | "stop" | "switch" | "points" | "ending";
}

/** The stretch of the whole video a file covers: the part (or all of it) and the in/out range. */
export interface Clip { part: Part | null; from: number; to: number }

/**
 * Every marker of a file, in time order. Times are in the file's own seconds; markers
 * outside the clip are left out. Arrivals at bend points are not stops to the viewer.
 */
export function videoMarkers(project: Project, timeline: Timeline, clip: Clip): VideoMarker[] {
  const { video, teams } = project;
  const several = teams.filter((team) => team.legs.length).length > 1;
  // Whole-video time → the file's time.
  const local = (time: number) => (clip.part ? time - clip.part.start + clip.part.intro : time) - clip.from;
  const markers: VideoMarker[] = [];
  /** The stop a circle goes round: the run's end on arrival, else "the way". */
  const orbitPlace = (t: number, first: number, index: number) => {
    const team = teams[t];
    const run = legRuns(project, team)[first];
    if (!run || (team.legs[first]?.cameraStops[index]?.at ?? 1) < 1) return "a place on the way";
    return project.stops.find((candidate) => candidate.id === team.stopIds[run.last + 1])?.name ?? "the stop";
  };
  const add = (time: number, name: string, kind: VideoMarker["kind"]) => {
    const at = local(time);
    if (at >= -0.001 && at <= clip.to - clip.from + 0.001) markers.push({ at: Math.max(0, at), name, kind });
  };
  const hasTrip = teams.some((team) => team.legs.length);
  if (hasTrip && !clip.part) {
    add(0, video.headline.trim() || "Opening", "opening");
    const outro = endingSeconds(project);
    if (outro) add(timeline.duration - outro, "Ending", "ending");
  }
  // A named section is a chapter of the whole video (a part has its own opening marker).
  if (hasTrip && !clip.part) {
    const starts = cutDepartures(project, timeline);
    for (const section of sectionsOf(project)) {
      if (section.name) add(section.key === SECTION_START ? 0 : starts.get(section.key) ?? 0, section.name, "section");
    }
  }
  if (clip.part) add(clip.part.start - clip.part.intro, `Part ${clip.part.index + 1}: ${partTitle(clip.part)}`, "opening");
  for (const arrival of timeline.arrivals) {
    const team = teams[arrival.team];
    const stop = project.stops.find((candidate) => candidate.id === arrival.stopId);
    const leg = team?.legs[arrival.leg];
    if (!team || !stop) continue;
    if (stop.showMarker !== false) add(arrival.at, several ? `${team.name} arrives in ${stop.name}` : `Arrival: ${stop.name}`, "arrival");
    if (leg?.event.trim()) add(arrival.at, several ? `${team.name}: ${leg.event.trim()}` : leg.event.trim(), "event");
  }
  for (const award of timedAwards(project, timeline)) {
    add(award.time, `${teams[award.team].name} ${signed(award.value)}${award.note ? `: ${award.note}` : ""}`, "points");
  }
  for (const wait of timedWaits(project, timeline)) add(wait.start, several ? `${teams[wait.team].name}: ${wait.note}` : wait.note, "wait");
  // Camera stops that play with this file's camera (a perspective of another team has none).
  for (const stop of playingStops(project, timeline)) {
    const what = stop.view.look === "marker" ? "Camera zooms in"
      : stop.view.look === "stop" ? `Camera circles ${orbitPlace(stop.team, stop.leg, stop.index)}`
      : `Camera detour${stop.view.name ? `: ${stop.view.name}` : ""}`;
    add(stop.start, several ? `${teams[stop.team].name} · ${what}` : what, "stop");
  }
  for (const item of video.switches) {
    const team = teams.find((candidate) => candidate.id === item.follow);
    add(item.at, `Camera follows ${team ? team.name : "everyone"}`, "switch");
  }
  return markers.sort((a, b) => a.at - b.at || a.kind.localeCompare(b.kind));
}

const csvCell = (value: string) => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

/** A marker list for editors: seconds, timecode, name and kind (CSV, opens in any spreadsheet too). */
export function markersCsv(markers: VideoMarker[], fps: number, firstFrame: number) {
  const rows = markers.map((marker) => [marker.at.toFixed(3), timecodeLabel(firstFrame + Math.round(marker.at * fps), fps), marker.name, marker.kind].map(csvCell).join(","));
  return ["Seconds,Timecode,Name,Kind", ...rows].join("\r\n") + "\r\n";
}

/** The first frame number of a file, for its markers' timecodes (from 00:00:00:00 when timecode is off). */
export const markerStart = (project: Project, clip: Clip) =>
  startFrame(project.video.timecode === "hour" ? "hour" : "zero", (clip.part ? clip.part.start - clip.part.intro : 0) + clip.from, project.video.fps);

/** YouTube's rules for chapters: the first at 0:00, at least three, each at least 10 s long. */
export const CHAPTER_MIN = 10;

/**
 * Chapters for a video description ("0:00 Opening"), from the opening, the arrivals of the
 * followed team (or the first) and the ending; named sections stand in for the arrivals.
 * Too-short chapters are merged into the one before. Null when there aren't three chapters of 10 s.
 */
export function chapters(project: Project, markers: VideoMarker[], length: number): string | null {
  const followed = project.teams.find((team) => team.id === project.video.follow) ?? project.teams.find((team) => team.legs.length);
  const several = project.teams.filter((team) => team.legs.length).length > 1;
  // With named sections, the chapters are the sections (and the ending); without, the arrivals.
  const sectioned = markers.some((marker) => marker.kind === "section");
  const candidates = markers.filter((marker) => marker.kind === "opening" || marker.kind === "ending"
    || (sectioned ? marker.kind === "section"
      : marker.kind === "arrival" && (!several || (followed && marker.name.startsWith(`${followed.name} arrives`)))));
  const first = candidates.find((marker) => marker.at === 0 && marker.kind === "section") ?? candidates[0];
  const list: { at: number; name: string }[] = [{ at: 0, name: first?.at === 0 ? first.name : "Start" }];
  for (const marker of candidates) {
    if (marker.at - list[list.length - 1].at < CHAPTER_MIN) continue;
    if (length - marker.at < CHAPTER_MIN) break;
    list.push({ at: marker.at, name: marker.name.replace(/^Arrival: /, "") });
  }
  if (list.length < 3) return null;
  const stamp = (seconds: number) => {
    const whole = Math.floor(seconds);
    const minutes = Math.floor(whole / 60);
    return minutes >= 60 ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}:${String(whole % 60).padStart(2, "0")}` : `${minutes}:${String(whole % 60).padStart(2, "0")}`;
  };
  return list.map((chapter) => `${stamp(chapter.at)} ${chapter.name}`).join("\n") + "\n";
}
