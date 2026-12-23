import { changeMode, defaultLeg, MODES } from "./modes";
import { partTeam } from "./parts";
import { parseStopLine, unlisted, type PlanLine } from "./plan";
import { createStop, MAX_PARTS, MAX_STOPS, pruneStops } from "./project";
import { legRuns, syncRun } from "./runs";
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
// detours, waits, photos...): lines are matched to the old stops by their order and names, a line
// that moved takes its stop along, and a stop whose line was renamed in place is the same stop at a new place.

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
    // The first section begins by itself: a bare "##" at the top would say nothing (but keeps its title card).
    if (section && (section.name || i > 0 || section.title)) lines.push(section.name ? `## ${section.name}` : "##");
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

/** The text's entries, and the names of `##` lines that have no stop to start at (another `##` or the end follows). */
export type PlanEntries = PlanEntry[] & { unused: string[] };

/** The text as entries. Blank lines are ignored; a line that is only `|` text before any stop is too. */
export function readPlan(text: string): PlanEntries {
  const entries: PlanEntry[] = [];
  const unused: string[] = [];
  let section: string | null = null;
  // Bullets and numbering of a pasted list are not part of the names.
  for (const line of unlisted(text.split(/\r?\n/).map((raw) => raw.trim()))) {
    if (!line) continue;
    if (line.startsWith("##")) {
      if (section !== null) unused.push(section);
      section = line.slice(2).trim().slice(0, SECTION_NAME_MAX);
      continue;
    }
    if (line.startsWith("|")) {
      const last = entries[entries.length - 1];
      if (last) last.label = line.slice(1).trim().slice(0, 100);
      continue;
    }
    if (line.startsWith("~")) {
      const name = line.slice(1).trim();
      if (!name) continue;
      entries.push({ name, hidden: true, label: "", section });
    } else {
      entries.push({ ...parseStopLine(line), hidden: false, label: "", section });
    }
    section = null;
  }
  if (section !== null) unused.push(section);
  return Object.assign(entries, { unused });
}

/** A new or moved stop's place. */
export interface PlanPlace { name: string; lat: number; lng: number }

export interface Slot {
  entry: PlanEntry;
  /** The stop this line is (kept with all its settings), or null for a new one. */
  stop: Stop | null;
  /** Where that stop was in the team's route, or null for a new one. */
  at: number | null;
  /** A kept stop whose line was renamed: it needs a place for the new name. */
  renamed: boolean;
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Which line is which stop. Lines whose names match the old stops in the same order are the same
 * stops (a longest common run, so a repeated name — a round trip to Berlin — keeps its place). A line
 * that moved is then paired with the old stop of its name. Between two matches, as many lines as old
 * stops still left over mean the old ones were renamed.
 */
export function matchPlan(project: Project, team: Team, entries: PlanEntry[], mode: "replace" | "add"): Slot[] {
  const old = oldStops(project, team);
  if (mode === "add") return [...old.map((stop, at) => ({ entry: entryOf(stop), stop, at, renamed: false })), ...entries.map((entry) => ({ entry, stop: null, at: null, renamed: false }))];
  const hidden = (stop: Stop) => stop.showMarker === false;
  const fits = (i: number, j: number) => same(old[i].name, entries[j].name) && hidden(old[i]) === entries[j].hidden;
  // Longest common subsequence of names.
  const n = old.length, m = entries.length;
  const table = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i -= 1) for (let j = m - 1; j >= 0; j -= 1) {
    table[i][j] = fits(i, j) ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  }
  const pairs = new Map<number, number>();
  for (let i = 0, j = 0; i < n && j < m;) {
    if (fits(i, j)) { pairs.set(j, i); i += 1; j += 1; }
    else if (table[i + 1][j] >= table[i][j + 1]) i += 1;
    else j += 1;
  }
  const anchors: [number, number][] = [[-1, -1], ...[...pairs.entries()].sort((a, b) => a[0] - b[0]), [m, n]];
  // Lines that moved: the old stop of the same name that no line has yet.
  const taken = new Set(pairs.values());
  const pair = (j: number, i: number) => { pairs.set(j, i); taken.add(i); };
  entries.forEach((_, j) => {
    if (pairs.has(j)) return;
    const i = old.findIndex((_stop, at) => !taken.has(at) && fits(at, j));
    if (i >= 0) pair(j, i);
  });
  const renamed = new Set<number>();
  for (let k = 0; k + 1 < anchors.length; k += 1) {
    const [j0, i0] = anchors[k], [j1, i1] = anchors[k + 1];
    const news = Array.from({ length: j1 - j0 - 1 }, (_, d) => j0 + 1 + d).filter((j) => !pairs.has(j));
    const olds = Array.from({ length: i1 - i0 - 1 }, (_, d) => i0 + 1 + d).filter((i) => !taken.has(i));
    if (news.length === olds.length) news.forEach((j, d) => {
      if (hidden(old[olds[d]]) === entries[j].hidden) { pair(j, olds[d]); renamed.add(j); }
    });
  }
  return entries.map((entry, j) => {
    const at = pairs.get(j) ?? null;
    return { entry, stop: at === null ? null : old[at], at, renamed: renamed.has(j) };
  });
}

const oldStops = (project: Project, team: Team) => team.stopIds.map((id) => project.stops.find((stop) => stop.id === id)).filter(Boolean) as Stop[];

function entryOf(stop: Stop): PlanEntry {
  return { name: stop.name, hidden: stop.showMarker === false, label: stop.label, section: null };
}

/**
 * The slots that become stops: the kept ones, and new ones that have a place while the trip has room
 * (a file with more than `MAX_STOPS` can't be opened). `noRoom` counts those that don't fit.
 */
function usedSlots(project: Project, team: Team, slots: Slot[], hasPlace: (index: number) => boolean) {
  const ids = new Set(project.teams.filter((other) => other !== team).flatMap((other) => other.stopIds));
  slots.forEach((slot) => { if (slot.stop) ids.add(slot.stop.id); });
  let room = MAX_STOPS - ids.size;
  let noRoom = 0;
  const used: { slot: Slot; index: number }[] = [];
  slots.forEach((slot, index) => {
    if (!slot.stop) {
      if (slot.entry.hidden || !hasPlace(index)) return;
      if (room <= 0) { noRoom += 1; return; }
      room -= 1;
    }
    used.push({ slot, index });
  });
  return { used, noRoom };
}

/** The old leg into used slot `i`, if its two stops were neighbours in this order before; else null. */
function keptLeg(used: { slot: Slot }[], i: number): number | null {
  const from = used[i - 1]?.slot.at ?? null;
  return from !== null && used[i].slot.at === from + 1 ? from : null;
}

/** What a leg has that the text can't say, in words: gone when the leg is. */
function legExtras(leg: Leg, own: boolean, shared: boolean): string[] {
  const count = (n: number, one: string) => (n ? `${n} ${one}${n === 1 ? "" : "s"}` : "");
  const look = MODES[leg.mode];
  return [
    ...(shared ? [
      count(leg.keys.length, "camera move"), count(leg.cameraStops.length, "camera detour"), count(leg.waits.length, "wait"),
      leg.camera !== "auto" || leg.zoom !== null || leg.zoomEnd !== null || leg.angle || leg.curve || leg.flowing !== null ? "its own camera" : "",
      leg.icon !== look.icon || leg.line !== look.line || leg.markerShape !== "auto" || leg.look ? "its own look" : "",
    ] : []),
    ...(own ? [leg.shot ? "a camera step" : "", leg.event ? "an event" : "", leg.points.length ? "points" : "", leg.track ? "a GPX track" : ""] : []),
  ].filter(Boolean);
}

/** The old legs that go although they have settings of their own: "Dresden → Prague (2 waits)". */
function lostLegs(project: Project, team: Team, used: { slot: Slot }[]): string[] {
  const old = oldStops(project, team);
  const kept = new Set(used.map((_, i) => (i ? keptLeg(used, i) : null)));
  const lost: string[] = [];
  // Legs joined at bend points have the same look and camera: gone only when all of them are.
  for (const { first, last } of new Set(legRuns(project, team))) {
    const legs = Array.from({ length: last - first + 1 }, (_, k) => first + k);
    const none = !legs.some((at) => kept.has(at));
    const extras = legs.flatMap((at) => legExtras(team.legs[at], !kept.has(at), none && at === first));
    if (extras.length) lost.push(`${old[first].name} → ${old[last + 1].name} (${extras.join(", ")})`);
  }
  return lost;
}

/**
 * Where the `##` lines start their sections: at their stop, or the next one a section can start at (not
 * a hidden point, a line without a place or the last stop). `lost`: names that found none, or no room.
 */
function placeSections(project: Project, team: Team, slots: Slot[], used: { slot: Slot; index: number }[], unused: string[], mode: "replace" | "add") {
  const starts = new Map<number, string>();
  const lost = [...unused];
  const owner = partTeam(project) === team;
  let room = MAX_PARTS - 1 - (mode === "add" ? project.video.cuts.length : 0);
  const position = new Map(used.map(({ index }, i) => [index, i]));
  let pending: string | null = null;
  slots.forEach((slot, index) => {
    if (slot.entry.section !== null) {
      if (pending !== null) lost.push(pending);
      pending = slot.entry.section;
    }
    const at = position.get(index);
    if (pending === null || at === undefined || !owner) return;
    if (at > 0 && (slot.entry.hidden || at === used.length - 1 || room <= 0)) return;
    if (at > 0) room -= 1;
    starts.set(at, pending);
    pending = null;
  });
  if (pending !== null) lost.push(pending);
  return { starts, lost };
}

/** Does the text change the mode, seconds or pause of the kept leg into used slot `i`? */
function legChanged(team: Team, used: { slot: Slot }[], i: number, mode: "replace" | "add"): boolean {
  const { entry } = used[i].slot;
  const at = i ? keptLeg(used, i) : null;
  if (at === null || entry.hidden || mode === "add") return false;
  const leg = team.legs[at];
  return (entry.mode !== undefined && entry.mode !== leg.mode && leg.mode !== "gpx")
    || (entry.seconds === undefined ? !leg.autoDuration : leg.autoDuration || entry.seconds !== leg.duration)
    || (entry.pause ?? 0) !== leg.hold;
}

/** What changes about each kept stop, in words, per slot (nothing: it stays as it is). New and renamed ones say it by their place. */
function keptChanges(project: Project, team: Team, slots: Slot[], used: { slot: Slot; index: number }[], mode: "replace" | "add"): string[][] {
  const moved = movedSlots(slots);
  const position = new Map(used.map(({ index }, i) => [index, i]));
  const begins = new Map((partTeam(project) === team ? sectionsOf(project) : [])
    .filter((section) => section.key !== SECTION_START || section.name || section.title).map((section) => [section.from, section.name]));
  return slots.map(({ stop, at, entry }, index) => {
    const i = position.get(index);
    if (!stop || at === null || i === undefined) return [];
    return [
      moved[index] ? "in another place in the order" : "",
      i > 0 && keptLeg(used, i) === null ? "a new leg into it" : legChanged(team, used, i, mode) ? "its leg changes" : "",
      mode === "replace" && !entry.hidden && entry.label !== stop.label.trim() ? (entry.label ? "a new label" : "its label goes") : "",
      mode === "replace" && partTeam(project) === team && entry.section !== (begins.get(at) ?? null) ? (entry.section === null ? "no section starts here any more" : begins.has(at) ? "its section gets a new name" : "a section starts here") : "",
    ].filter(Boolean);
  });
}

/** What applying would do, in words for the person (before they confirm). `hasPlace`: was a place found for this slot. */
export function planSummary(project: Project, team: Team, slots: Slot[], mode: "replace" | "add" = "replace", hasPlace: (index: number) => boolean = () => true, unused: string[] = []) {
  const { used, noRoom } = usedSlots(project, team, slots, hasPlace);
  const dropped = oldStops(project, team).filter((stop) => !slots.some((slot) => slot.stop === stop));
  return {
    kept: slots.filter((slot) => slot.stop).length,
    added: used.filter(({ slot }) => !slot.stop).length,
    removed: dropped.length,
    renamed: slots.filter((slot, i) => slot.renamed && !slot.entry.hidden && hasPlace(i)).length,
    moved: movedSlots(slots).filter(Boolean).length,
    photos: dropped.reduce((sum, stop) => sum + stop.photos.length + (stop.image ? 1 : 0), 0),
    dropped,
    legs: used.filter((_, i) => legChanged(team, used, i, mode)).length,
    changes: keptChanges(project, team, slots, used, mode),
    noRoom,
    lostLegs: lostLegs(project, team, used),
    lostSections: placeSections(project, team, slots, used, unused, mode).lost,
  };
}

/** Kept stops that come before a stop they used to follow. */
function movedSlots(slots: Slot[]): boolean[] {
  let highest = -1;
  return slots.map(({ at }) => {
    if (at === null) return false;
    if (at < highest) return true;
    highest = at;
    return false;
  });
}

export interface PlanResult { added: number; removed: number; legsReset: number; sections: number; skipped: number }

/**
 * Puts the slots into the team's route. `places` gives the place for each new or renamed slot (by slot
 * index; a new one without a place is skipped, a renamed one stays as it was). Kept stops and the legs
 * between two kept neighbours keep their settings; a leg between stops that weren't neighbours before is
 * new. In `replace` the text says everything it can: no seconds means automatic, no pause means none.
 * One synchronous change.
 */
export function applyPlan(project: Project, team: Team, slots: Slot[], places: Map<number, PlanPlace>, mode: "replace" | "add"): PlanResult {
  const oldIds = team.stopIds.slice();
  const oldLegs = team.legs.slice();
  const { used } = usedSlots(project, team, slots, (index) => places.has(index));
  const { starts } = placeSections(project, team, slots, used, [], mode);
  const stops = used.map(({ slot, index }) => {
    const place = places.get(index);
    let stop = slot.stop;
    if (!stop) {
      stop = createStop(place!.name, place!.lat, place!.lng);
      project.stops.push(stop);
    } else if (slot.renamed && slot.entry.hidden) stop.name = slot.entry.name;
    else if (slot.renamed && place) Object.assign(stop, { name: place.name, lat: place.lat, lng: place.lng });
    // A hidden point's label isn't in the text (it doesn't show), so it stays.
    if (!slot.stop || (mode === "replace" && (!slot.entry.hidden || slot.entry.label))) stop.label = slot.entry.label;
    return stop;
  });
  const multi = project.teams.length > 1;
  const legs: Leg[] = [];
  const kept = new Set<number>();
  const changed = new Set<number>();
  let legsReset = 0;
  used.forEach(({ slot }, i) => {
    if (i === 0) return;
    const { entry } = slot;
    const at = keptLeg(used, i);
    let leg = at === null ? null : oldLegs[at];
    if (!leg) {
      leg = defaultLeg(entry.mode ?? legs[legs.length - 1]?.mode ?? "road");
      if (multi) leg.color = team.color;
      if (used[i - 1].slot.stop && slot.stop) legsReset += 1;
      changed.add(i - 1);
    } else {
      kept.add(i - 1);
      if (entry.mode && entry.mode !== leg.mode && leg.mode !== "gpx") { changeMode(leg, entry.mode); changed.add(i - 1); }
    }
    if (entry.seconds !== undefined) { leg.duration = entry.seconds; leg.autoDuration = false; }
    else if (mode === "replace" && !entry.hidden) leg.autoDuration = true;
    if (entry.pause !== undefined) leg.hold = entry.pause;
    else if (mode === "replace" && !entry.hidden) leg.hold = 0;
    legs.push(leg);
  });
  team.stopIds = stops.map((stop) => stop.id);
  team.legs = legs;
  // Legs joined at a bend point play as one: a changed or new one gets the look, camera and mode of its run.
  for (const { first, last } of new Set(legRuns(project, team))) {
    const run = Array.from({ length: last - first + 1 }, (_, k) => first + k);
    if (run.length < 2 || !run.some((i) => changed.has(i))) continue;
    const source = run.filter((i) => kept.has(i)).pop() ?? last;
    const wanted = used[last + 1].slot.entry.mode;
    if (wanted && legs[source].mode !== "gpx" && wanted !== legs[source].mode) changeMode(legs[source], wanted);
    syncRun(project, team, source);
  }
  const removed = oldIds.filter((id) => !team.stopIds.includes(id)).length;
  pruneStops(project);
  const sections = applySections(project, team, stops, starts, mode);
  return { added: used.filter(({ slot }) => !slot.stop).length, removed, legsReset, sections, skipped: slots.length - used.length };
}

/** The `##` lines become sections: all of them in `replace` (the text is the whole trip), new ones only in `add`. */
function applySections(project: Project, team: Team, stops: Stop[], starts: Map<number, string>, mode: "replace" | "add"): number {
  if (partTeam(project) !== team) return 0;
  const { video } = project;
  const named = [...starts].map(([at, name]) => ({ key: at === 0 ? SECTION_START : stops[at].id, name }));
  if (mode === "add") {
    for (const { key, name } of named) {
      if (key !== SECTION_START && !video.cuts.includes(key)) video.cuts.push(key);
      video.sections[key] = { name };
    }
    return named.length;
  }
  if (!named.length && !sectionsOf(project).length) return 0;
  const before = video.sections;
  const sections: typeof before = {};
  const cuts: string[] = [];
  for (const { key, name } of named) {
    // A section whose line moved keeps its title card: it is found by its name.
    const was = before[key]?.name === name ? before[key] : Object.values(before).find((item) => name && item.name === name) ?? before[key];
    sections[key] = { ...was, name };
    if (key !== SECTION_START) cuts.push(key);
  }
  // Without a line for the first section the others still begin at their stops: the first has no name.
  if (cuts.length && !sections[SECTION_START]) sections[SECTION_START] = { name: "" };
  const automatic = video.cuts.filter((id) => !(id in before) && !cuts.includes(id) && project.stops.some((stop) => stop.id === id));
  video.sections = sections;
  video.cuts = [...cuts, ...automatic].slice(0, MAX_PARTS - 1);
  return cuts.length ? cuts.length + 1 : 0;
}
