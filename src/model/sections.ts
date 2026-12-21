import { cutCandidates, cutDepartures, partTeam } from "./parts";
import type { Timeline } from "./clock";
import { MAX_PARTS, teamStops } from "./project";
import type { Project } from "./types";

// Sections: named parts of a trip. They are the export cuts (`video.cuts`, see parts.ts) the person
// made as sections: a cut with an entry in `video.sections` is a section and shows in the list; a cut
// without one is automatic ("Split automatically") and shows only in the parts dialog. The first section
// has no cut: its key is "start". Everything here is about the stops of one team, `partTeam`.

export const SECTION_START = "start";
export const SECTION_NAME_MAX = 40;

const hasEntry = (project: Project, key: string) => Object.prototype.hasOwnProperty.call(project.video.sections, key);

/** A cut the person made as a section (it has an entry), as opposed to an automatic one. */
export const isSectionCut = (project: Project, id: string) => id !== SECTION_START && hasEntry(project, id);

export interface Section {
  /** "start" or the id of the stop the section begins at (the team leaves it when the section starts). */
  key: string;
  name: string;
  /** Plays as a title card in the video (off unless the person turns it on). */
  title: boolean;
  /** 1-based, among the sections. */
  number: number;
  /** Positions in the team's stops: the first stop of the section and the stop where it ends (where the next begins). */
  from: number;
  to: number;
}

/** The sections of the trip, in order; none while no cut was made as a section. */
export function sectionsOf(project: Project): Section[] {
  const team = partTeam(project);
  const stops = teamStops(project, team);
  const starts = cutCandidates(project)
    .filter(({ stop }) => isSectionCut(project, stop.id) && project.video.cuts.includes(stop.id))
    .map(({ legIndex }) => legIndex)
    .sort((a, b) => a - b);
  if (!starts.length) return [];
  const bounds = [0, ...starts];
  return bounds.map((from, i) => {
    const key = i === 0 ? SECTION_START : stops[from].id;
    return { key, name: project.video.sections[key]?.name ?? "", title: project.video.sections[key]?.title === true, number: i + 1, from, to: i < starts.length ? starts[i] : stops.length - 1 };
  });
}

/** Can a section begin at this stop: a visible stop of the team's, not the first or last, where none begins yet, and room for one more. */
export function canStartSection(project: Project, stopId: string): boolean {
  if (isSectionCut(project, stopId) && project.video.cuts.includes(stopId)) return false;
  if (!cutCandidates(project).some(({ stop }) => stop.id === stopId)) return false;
  return project.video.cuts.includes(stopId) || project.video.cuts.length < MAX_PARTS - 1;
}

/** Begins a section at a stop (an automatic cut there becomes the section's). False when it can't go there. */
export function startSection(project: Project, stopId: string): boolean {
  if (!canStartSection(project, stopId)) return false;
  if (!project.video.cuts.includes(stopId)) project.video.cuts.push(stopId);
  if (!hasEntry(project, stopId)) project.video.sections[stopId] = { name: "" };
  return true;
}

export function renameSection(project: Project, key: string, name: string) {
  project.video.sections[key] = { ...project.video.sections[key], name: name.trim().slice(0, SECTION_NAME_MAX) };
}

/** Turns a section's title card in the video on or off. */
export function setSectionTitle(project: Project, key: string, on: boolean) {
  const entry = project.video.sections[key] ?? { name: "" };
  if (on) entry.title = true; else delete entry.title;
  project.video.sections[key] = entry;
}

/** Takes away the cut that starts a section (the stops stay). Gives back the name that went with it. */
export function joinSection(project: Project, key: string): string {
  if (key === SECTION_START || !project.video.cuts.includes(key)) return "";
  const name = project.video.sections[key]?.name ?? "";
  project.video.cuts = project.video.cuts.filter((id) => id !== key);
  delete project.video.sections[key];
  return name;
}

/** Starts a section one stop earlier (-1) or later (1), with its name. False when that stop is no place for it. */
export function moveSection(project: Project, key: string, step: -1 | 1): boolean {
  const places = cutCandidates(project);
  const at = places.findIndex(({ stop }) => stop.id === key);
  const target = places[at + step]?.stop;
  if (at < 0 || !target || project.video.cuts.includes(target.id)) return false;
  project.video.cuts = project.video.cuts.map((id) => (id === key ? target.id : id));
  if (hasEntry(project, key)) {
    project.video.sections[target.id] = project.video.sections[key];
    delete project.video.sections[key];
  }
  return true;
}

/** A label that says which day a stop belongs to: "Day 2", "Day 2–3", "Tag 4", "Jour 1". */
const DAY_LABEL = /^(day|tag|jour|día|dia|dag)\s*\d/i;

/**
 * Sections the stops' day labels suggest: a section begins at the first stop with a new day label
 * (the first section takes the label of the first stop). Nothing once sections exist.
 */
export function daySectionPlan(project: Project): { first: string; starts: { stopId: string; label: string }[] } {
  const none = { first: "", starts: [] };
  if (sectionsOf(project).length || project.video.cuts.some((id) => isSectionCut(project, id))) return none;
  const stops = teamStops(project, partTeam(project));
  const dayOf = (label: string) => (DAY_LABEL.test(label.trim()) ? label.trim() : "");
  const first = dayOf(stops[0]?.label ?? "");
  let current = first;
  const starts: { stopId: string; label: string }[] = [];
  const places = new Set(cutCandidates(project).map(({ stop }) => stop.id));
  stops.forEach((stop, i) => {
    const day = dayOf(stop.label);
    if (i === 0 || !day || day === current) return;
    current = day;
    if (places.has(stop.id)) starts.push({ stopId: stop.id, label: day });
  });
  return { first, starts };
}

/** Makes the sections `daySectionPlan` plans; says how many there are now. */
export function sectionsFromDays(project: Project): number {
  const { first, starts } = daySectionPlan(project);
  let made = 0;
  for (const { stopId, label } of starts) {
    if (startSection(project, stopId)) { renameSection(project, stopId, label); made += 1; }
  }
  if (made && first) renameSection(project, SECTION_START, first);
  return made;
}

export interface TidyResult {
  /** Cuts on a bend point that went on to the end of the joined leg. */
  moved: number;
  /** Cuts that had no stop to sit on (removed, now the first or last stop, or nowhere to move to). */
  dropped: number;
  /** Cuts on stops the team doesn't visit: kept, but they make no part. */
  ignored: number;
  /** Names of sections that went with a dropped cut. */
  lost: string[];
}

/**
 * Keeps the cuts and section names in step with the stops: a cut on a stop that became a bend point goes
 * on to the end of its joined leg (a bend point is no place to cut a leg that plays as one); a cut on a
 * stop that is gone, or that is now the first or last stop, is dropped, and a name without a cut goes
 * with it. The result says what happened so it can be told (and undone).
 */
export function tidySections(project: Project): TidyResult {
  const result: TidyResult = { moved: 0, dropped: 0, ignored: 0, lost: [] };
  const { video } = project;
  const stops = teamStops(project, partTeam(project));
  const nameOf = (id: string) => video.sections[id]?.name ?? "";
  const lose = (id: string) => {
    result.dropped += 1;
    if (nameOf(id)) result.lost.push(nameOf(id));
    delete video.sections[id];
  };
  const cuts: string[] = [];
  for (const id of video.cuts) {
    const at = stops.findIndex((stop) => stop.id === id);
    if (at < 0) {
      if (project.stops.some((stop) => stop.id === id)) { result.ignored += 1; cuts.push(id); } // another team's stop
      else lose(id);
      continue;
    }
    if (at === 0 || at === stops.length - 1) { lose(id); continue; }
    if (stops[at].showMarker) { if (!cuts.includes(id)) cuts.push(id); continue; }
    let to = at + 1;
    while (to < stops.length - 1 && !stops[to].showMarker) to += 1;
    const target = stops[to];
    if (to < stops.length - 1 && !cuts.includes(target.id) && !video.cuts.includes(target.id)) {
      cuts.push(target.id);
      if (video.sections[id]) { video.sections[target.id] = video.sections[id]; delete video.sections[id]; }
      result.moved += 1;
    } else lose(id);
  }
  video.cuts = cuts;
  // A name without a cut (or its stop) is of no use any more.
  for (const key of Object.keys(video.sections)) {
    if (key !== SECTION_START && !cuts.includes(key)) {
      if (nameOf(key)) result.lost.push(nameOf(key));
      delete video.sections[key];
    }
  }
  return result;
}

/** What `tidySections` did, in a sentence for the status line; "" when it changed nothing. */
export function tidyMessage(result: TidyResult): string {
  const said: string[] = [];
  const many = (n: number, one: string, more: string) => (n === 1 ? one : `${n} ${more}`);
  if (result.moved) said.push(`${many(result.moved, "A part cut sat", "part cuts sat")} on a bend point and moved to the end of its joined leg`);
  if (result.dropped) {
    const names = result.lost.length ? ` (${result.lost.join(", ")})` : "";
    said.push(`${many(result.dropped, "A part cut", "part cuts")}${names} had no stop to sit on and ${result.dropped === 1 ? "was" : "were"} removed`);
  }
  if (!result.dropped && result.lost.length) said.push(`The name of a section (${result.lost.join(", ")}) went with its cut`);
  return said.length ? `${said.join(". ")}.` : "";
}

/** How long a section's title card stays on screen. */
export const TITLE_SECONDS = 2.5;

export interface TitleCard {
  kicker: string;
  name: string;
  /** Where it goes from and to; empty when that is the name already (a section without one). */
  route: string;
  /** Video second at which the card appears: as the team leaves the section's first stop (after the opening for the first section). */
  at: number;
}

/**
 * The title cards of the sections that have one switched on. They play over the departure (not in a pause), so they
 * change no timing, no part starts later than its card, and clock mode works the same as seconds mode.
 */
export function titleCards(project: Project, timeline: Timeline): TitleCard[] {
  const sections = sectionsOf(project).filter((section) => section.title);
  if (!sections.length) return [];
  const count = sectionsOf(project).length;
  const stops = teamStops(project, partTeam(project));
  const times = cutDepartures(project, timeline);
  const hasTrip = project.teams.some((team) => team.legs.length);
  return sections.map((section) => {
    const route = `${stops[section.from]?.name ?? ""} → ${stops[section.to]?.name ?? ""}`;
    return {
      kicker: `Section ${section.number} of ${count}`,
      // The kicker already says its number: without a name, the route is the title.
      name: section.name || route,
      route: section.name ? route : "",
      at: section.key === SECTION_START ? (hasTrip ? project.video.intro : 0) : times.get(section.key) ?? 0,
    };
  });
}

/** The title card on screen at `time`, with its opacity, or null. */
export function titleCardAt(cards: TitleCard[], time: number): (TitleCard & { opacity: number }) | null {
  for (const card of cards) {
    const age = time - card.at;
    if (age <= 0 || age > TITLE_SECONDS) continue;
    return { ...card, opacity: Math.max(0, Math.min(1, age / 0.4, (TITLE_SECONDS - age) / 0.5)) };
  }
  return null;
}
