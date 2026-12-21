import { changeMode, defaultLeg } from "./modes";
import { cutCandidates, partTeam } from "./parts";
import { parseStopLine, type PlanLine } from "./plan";
import { createStop, pruneStops } from "./project";
import { sectionsOf, SECTION_NAME_MAX, SECTION_START } from "./sections";
import type { Leg, Project, Stop, Team } from "./types";

// The trip as text, and text back into the trip. One line is one stop of the active team:
//
//   ## Coast and cities        a section starts at the next stop
//   Berlin                     a stop
//   | Day 1                    the label of the stop above
//   Dresden · rail 6s pause 2s the leg into it: mode, seconds, pause
//   ~ Bend point               a hidden stop (it shapes the route, no marker)
//
// Applying the text keeps every stop and leg that is still there with all its settings (camera moves,
// detours, waits, photos...): lines are matched to the old stops by their order and names, and a
// stop whose line was renamed in place is the same stop at a new place.

export interface PlanEntry extends PlanLine {
  hidden: boolean;
  label: string;
  /** A `##` line came before this stop: the section's name. Null when none did. */
  section: string | null;
}

/** The mode as the text writes it. */
const MODE_NAME: Record<string, string> = { road: "road", bike: "bike", walk: "walk", rail: "rail", flight: "flight", boat: "boat", line: "free", gpx: "free" };

/** The team's trip as text. Sections are written only for the team the sections follow. */
export function writePlan(project: Project, team: Team): string {
  const sections = partTeam(project) === team ? sectionsOf(project) : [];
  const byStart = new Map(sections.map((section) => [section.key, section]));
  const lines: string[] = [];
  team.stopIds.forEach((id, i) => {
    const stop = project.stops.find((item) => item.id === id);
    if (!stop) return;
    const section = byStart.get(i === 0 ? SECTION_START : id);
    if (section) lines.push(section.name ? `## ${section.name}` : "##");
    const leg = i > 0 ? team.legs[i - 1] : null;
    if (stop.showMarker === false) {
      lines.push(`~ ${stop.name}`);
      return;
    }
    const tail = leg ? [MODE_NAME[leg.mode] ?? "road", leg.autoDuration ? "" : `${leg.duration}s`, leg.hold > 0 ? `pause ${leg.hold}s` : ""].filter(Boolean) : [];
    lines.push(tail.length ? `${stop.name} · ${tail.join(" ")}` : stop.name);
    if (stop.label.trim()) lines.push(`| ${stop.label.trim()}`);
  });
  return lines.join("\n");
}

/** The text as entries. Blank lines are ignored; a line that is only `|` text before any stop is too. */
export function readPlan(text: string): PlanEntry[] {
  const entries: PlanEntry[] = [];
  let section: string | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith("##")) { section = line.slice(2).trim().slice(0, SECTION_NAME_MAX); continue; }
    if (line.startsWith("|")) {
      const last = entries[entries.length - 1];
      if (last) last.label = line.slice(1).trim().slice(0, 100);
      continue;
    }
    if (line.startsWith("~")) {
      const name = line.slice(1).trim();
      if (name) entries.push({ name, hidden: true, label: "", section });
    } else {
      entries.push({ ...parseStopLine(line), hidden: false, label: "", section });
    }
    section = null;
  }
  return entries;
}

/** A new or moved stop's place. */
export interface PlanPlace { name: string; lat: number; lng: number }

export interface Slot {
  entry: PlanEntry;
  /** The stop this line is (kept with all its settings), or null for a new one. */
  stop: Stop | null;
  /** A kept stop whose line was renamed: it needs a place for the new name. */
  renamed: boolean;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Which line is which stop. Lines whose names match the old stops in the same order are the same
 * stops (a longest common run, so a repeated name — a round trip to Berlin — keeps its place). Between
 * two matches, as many new lines as old stops mean the old ones were renamed.
 */
export function matchPlan(project: Project, team: Team, entries: PlanEntry[], mode: "replace" | "add"): Slot[] {
  const old = team.stopIds.map((id) => project.stops.find((stop) => stop.id === id)).filter(Boolean) as Stop[];
  if (mode === "add") return [...old.map((stop) => ({ entry: entryOf(stop), stop, renamed: false })), ...entries.map((entry) => ({ entry, stop: null, renamed: false }))];
  // Longest common subsequence of names.
  const n = old.length, m = entries.length;
  const table = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) for (let j = m - 1; j >= 0; j -= 1) {
    table[i][j] = same(old[i].name, entries[j].name) && (old[i].showMarker === false) === entries[j].hidden ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  }
  const pairs = new Map<number, number>();
  for (let i = 0, j = 0; i < n && j < m;) {
    if (same(old[i].name, entries[j].name) && (old[i].showMarker === false) === entries[j].hidden && table[i][j] === table[i + 1][j + 1] + 1) { pairs.set(j, i); i += 1; j += 1; }
    else if (table[i + 1][j] >= table[i][j + 1]) i += 1;
    else j += 1;
  }
  const slots: Slot[] = entries.map((entry, j) => ({ entry, stop: pairs.has(j) ? old[pairs.get(j)!] : null, renamed: false }));
  // Gaps between matches: the same number of old and new lines means renamed in place.
  const matched = [...pairs.entries()].sort((a, b) => a[0] - b[0]);
  const anchors: [number, number][] = [[-1, -1], ...matched, [m, n]];
  for (let k = 0; k + 1 < anchors.length; k += 1) {
    const [j0, i0] = anchors[k], [j1, i1] = anchors[k + 1];
    const news = Array.from({ length: j1 - j0 - 1 }, (_, d) => j0 + 1 + d);
    const olds = Array.from({ length: i1 - i0 - 1 }, (_, d) => i0 + 1 + d);
    if (news.length === olds.length) news.forEach((j, d) => {
      if ((old[olds[d]].showMarker === false) === entries[j].hidden) { slots[j].stop = old[olds[d]]; slots[j].renamed = true; }
    });
  }
  return slots;
}

function entryOf(stop: Stop): PlanEntry {
  return { name: stop.name, hidden: stop.showMarker === false, label: stop.label, section: null };
}

/** What applying would do, in words for the person (before they confirm). */
export function planSummary(project: Project, team: Team, slots: Slot[]) {
  const kept = slots.filter((slot) => slot.stop).length;
  const added = slots.filter((slot) => !slot.stop && !slot.entry.hidden).length;
  const dropped = team.stopIds.map((id) => project.stops.find((stop) => stop.id === id)).filter((stop) => stop && !slots.some((slot) => slot.stop === stop)) as Stop[];
  const renamed = slots.filter((slot) => slot.renamed && !slot.entry.hidden).length;
  const ignored = slots.filter((slot) => !slot.stop && slot.entry.hidden).length;
  const photos = dropped.reduce((sum, stop) => sum + stop.photos.length + (stop.image ? 1 : 0), 0);
  return { kept, added, removed: dropped.length, renamed, ignored, photos, dropped };
}

export interface PlanResult { added: number; removed: number; legsReset: number; sections: number; skipped: number }

/**
 * Puts the slots into the team's route. `places` gives the place for each new or renamed slot (by slot
 * index; a slot without one is skipped). Kept stops and the legs between two kept neighbours stay as
 * they are; a leg between stops that weren't neighbours before is new. One synchronous change.
 */
export function applyPlan(project: Project, team: Team, slots: Slot[], places: Map<number, PlanPlace>, mode: "replace" | "add"): PlanResult {
  const oldIds = team.stopIds.slice();
  const oldLegs = team.legs.slice();
  const stops: Stop[] = [];
  const used: { slot: Slot; stop: Stop }[] = [];
  let skipped = 0;
  slots.forEach((slot, index) => {
    const place = places.get(index);
    let stop = slot.stop;
    if (stop) {
      if (slot.renamed && place) Object.assign(stop, { name: place.name, lat: place.lat, lng: place.lng });
      else if (slot.renamed && slot.entry.hidden) stop.name = slot.entry.name;
    } else if (place && !slot.entry.hidden) {
      stop = createStop(place.name, place.lat, place.lng);
      project.stops.push(stop);
    }
    if (!stop) { skipped += 1; return; }
    if (mode === "replace" || !slot.stop) stop.label = slot.entry.label;
    stops.push(stop);
    used.push({ slot, stop });
  });
  const multi = project.teams.length > 1;
  const legs: Leg[] = [];
  let legsReset = 0;
  used.forEach(({ slot, stop }, i) => {
    if (i === 0) return;
    const previous = used[i - 1].stop;
    const at = oldIds.indexOf(previous.id);
    const kept = at >= 0 && oldIds[at + 1] === stop.id ? oldLegs[at] : null;
    let leg = kept;
    if (!leg) {
      leg = defaultLeg(slot.entry.mode ?? legs[legs.length - 1]?.mode ?? "road");
      if (multi) leg.color = team.color;
      if (oldLegs.length && oldIds.includes(previous.id) && oldIds.includes(stop.id)) legsReset += 1;
    } else if (slot.entry.mode && slot.entry.mode !== leg.mode && leg.mode !== "gpx") {
      changeMode(leg, slot.entry.mode);
    }
    if (slot.entry.seconds !== undefined) { leg.duration = slot.entry.seconds; leg.autoDuration = false; }
    if (slot.entry.pause !== undefined) leg.hold = slot.entry.pause;
    legs.push(leg);
  });
  team.stopIds = stops.map((stop) => stop.id);
  team.legs = legs;
  const removed = oldIds.filter((id) => !team.stopIds.includes(id)).length;
  pruneStops(project);
  const sections = applySections(project, team, used, mode);
  return { added: used.filter(({ slot }) => !slot.stop).length, removed, legsReset, sections, skipped };
}

/** The `##` lines become sections: all of them in `replace` (the text is the whole trip), new ones only in `add`. */
function applySections(project: Project, team: Team, used: { slot: Slot; stop: Stop }[], mode: "replace" | "add"): number {
  if (partTeam(project) !== team) return 0;
  const named = used.map(({ slot, stop }, i) => ({ key: i === 0 ? SECTION_START : stop.id, name: slot.entry.section, stop, fresh: !slot.stop })).filter((item) => item.name !== null);
  if (mode === "add") {
    // Existing sections stay; the lines the person added may start new ones.
    let made = 0;
    for (const item of named.filter((entry) => entry.fresh)) {
      if (item.key === SECTION_START || !cutCandidates(project).some(({ stop }) => stop.id === item.key)) continue;
      if (!project.video.cuts.includes(item.key)) project.video.cuts.push(item.key);
      project.video.sections[item.key] = { name: item.name! };
      made += 1;
    }
    return made;
  }
  if (!named.length && !sectionsOf(project).length) return 0;
  const video = project.video;
  const before = video.sections;
  const keep = video.cuts.filter((id) => !(id in before) && project.stops.some((stop) => stop.id === id));
  const allowed = new Set(cutCandidates(project).map(({ stop }) => stop.id));
  const sections: typeof before = {};
  const cuts: string[] = [];
  for (const item of named) {
    if (item.key !== SECTION_START && !allowed.has(item.key)) continue;
    sections[item.key] = { ...(before[item.key] ?? {}), name: item.name!.slice(0, SECTION_NAME_MAX) };
    if (item.key !== SECTION_START) cuts.push(item.key);
  }
  // Without a line for the first section the others still begin at their stops: the first has no name.
  if (cuts.length && !sections[SECTION_START]) sections[SECTION_START] = { name: "" };
  video.sections = sections;
  video.cuts = [...keep.filter((id) => !cuts.includes(id)), ...cuts];
  return cuts.length ? cuts.length + 1 : 0;
}

