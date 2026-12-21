import { pathKm } from "./geo";
import { LEG_SECONDS, MAX_PAUSE } from "./project";
import type { LegMode } from "./types";

// The trip written as text. One line is one stop; after the name, `·` or `@` starts what the leg *into*
// that stop does: its travel mode, its seconds and its pause.
//
//   Berlin; Dresden · rail; Prague @ rail 6s pause 2s
//
// Separators between stops: a new line, `;`, `→`, `->` and ` - ` (a comma only when nothing else is there,
// as it can belong to a name: "Paris, Texas"). The grammar lives here so the search box and the trip
// text editor read it the same way.

/** Separators that always mean "several stops". */
export const LIST_SEPARATORS = /\n|;|→|->|\s+-\s+/;

export interface PlanLine {
  name: string;
  /** Travel mode of the leg into this stop. */
  mode?: LegMode;
  /** Seconds the leg into this stop takes. */
  seconds?: number;
  /** Seconds the marker pauses at this stop. */
  pause?: number;
}

const MODE_WORDS: Record<string, LegMode> = {
  road: "road", car: "road", drive: "road", auto: "road", "🚗": "road",
  bike: "bike", cycle: "bike", bicycle: "bike", "🚲": "bike",
  walk: "walk", hike: "walk", foot: "walk", "🚶": "walk",
  rail: "rail", train: "rail", "🚆": "rail", "🚄": "rail",
  flight: "flight", fly: "flight", plane: "flight", air: "flight", "✈": "flight", "✈️": "flight",
  boat: "boat", ferry: "boat", ship: "boat", "⛴": "boat", "⛴️": "boat",
  free: "line", line: "line", straight: "line", "✦": "line",
};
const PAUSE_WORDS = new Set(["pause", "wait", "stay"]);

/** `6s`, `6 s`, `2.5s`, `6sec`: seconds, 0 to 600. Null when it isn't one. */
function secondsOf(token: string): number | null {
  const match = /^(\d+(?:[.,]\d+)?)\s*(?:s|sec|secs|seconds?)$/i.exec(token);
  if (!match) return null;
  const value = Number(match[1].replace(",", "."));
  return value >= 0 && value <= 600 ? value : null;
}

/**
 * Reads the modifiers after a name. Null unless every word is understood, so a name that happens to
 * contain `@` or `·` ("Café · Bar") stays a name.
 */
function readModifiers(text: string): Omit<PlanLine, "name"> | null {
  const tokens = text.split(/[\s·,]+/).filter(Boolean);
  if (!tokens.length) return null;
  const result: Omit<PlanLine, "name"> = {};
  for (let i = 0; i < tokens.length; i += 1) {
    const word = tokens[i].toLowerCase();
    if (PAUSE_WORDS.has(word)) {
      // "pause 2s", "pause 2 s"
      let seconds = secondsOf(tokens[i + 1] ?? "");
      let used = 1;
      if (seconds === null && /^\d+(?:[.,]\d+)?$/.test(tokens[i + 1] ?? "") && /^s(?:ec|ecs|econds?)?$/i.test(tokens[i + 2] ?? "")) { seconds = Number(tokens[i + 1].replace(",", ".")); used = 2; }
      if (seconds === null || result.pause !== undefined) return null;
      result.pause = seconds;
      i += used;
    } else if (MODE_WORDS[word] && !result.mode) {
      result.mode = MODE_WORDS[word];
    } else {
      let seconds = secondsOf(tokens[i]);
      let used = 0;
      if (seconds === null && /^\d+(?:[.,]\d+)?$/.test(tokens[i]) && /^s(?:ec|ecs|econds?)?$/i.test(tokens[i + 1] ?? "")) { seconds = Number(tokens[i].replace(",", ".")); used = 1; }
      if (seconds === null || result.seconds !== undefined) return null;
      result.seconds = seconds;
      i += used;
    }
  }
  // What a trip can hold (else a saved file or an undo would change it later).
  if (result.seconds !== undefined) result.seconds = Math.max(LEG_SECONDS.min, Math.min(LEG_SECONDS.max, result.seconds));
  if (result.pause !== undefined) result.pause = Math.min(MAX_PAUSE, result.pause);
  return result;
}

/**
 * One stop: its name and, after `·` or `@`, what the leg into it does. The name may have such a sign
 * itself ("Paral·lel @ walk"): the first one with nothing but modifiers after it counts.
 */
export function parseStopLine(text: string): PlanLine {
  const line = text.trim();
  for (const { index: at } of line.matchAll(/[·@]/g)) {
    const modifiers = readModifiers(line.slice(at + 1));
    const name = line.slice(0, at).trim();
    if (modifiers && name) return { name, ...modifiers };
  }
  return { name: line };
}

const BULLET = /^[-*•–]\s+/;
const NUMBERED = /^\d{1,3}[.)]\s+/;

/**
 * A pasted list without its bullets and numbering. Numbers go only when two entries have them, as a
 * single name may start like that ("1. FC Köln Stadion").
 */
export function unlisted(entries: string[]): string[] {
  const numbered = entries.filter((entry) => NUMBERED.test(entry)).length > 1;
  return entries.map((entry) => entry.replace(BULLET, "").replace(numbered ? NUMBERED : BULLET, ""));
}

/** Several stops in one text, or null when the text is one stop (or a comma list: see `commaList`). */
export function parseList(text: string): PlanLine[] | null {
  const parts = text.split(LIST_SEPARATORS).map((part) => part.trim()).filter(Boolean);
  return parts.length > 1 ? unlisted(parts).map(parseStopLine) : null;
}

/** "Berlin, Prague, Vienna" may be one address or three stops: the lines when it would be a list. */
export function commaList(text: string): PlanLine[] | null {
  const parts = text.split(",").map((part) => part.trim()).filter(Boolean);
  return parts.length > 1 ? parts.map(parseStopLine) : null;
}

/** The line as text again, for a list that goes back into the search box. */
export function formatStopLine(line: PlanLine): string {
  const tail = [line.mode, line.seconds !== undefined ? `${line.seconds}s` : "", line.pause !== undefined ? `pause ${line.pause}s` : ""].filter(Boolean);
  return tail.length ? `${line.name} · ${tail.join(" ")}` : line.name;
}

/**
 * Do the best matches for a name point at different places? True when the first two results carry
 * the same name and lie more than 25 km apart ("Springfield"). Then the person picks.
 */
export function ambiguous(places: { name: string; lat: number; lng: number }[]): boolean {
  const [first, second] = places;
  if (!first || !second) return false;
  if (first.name.trim().toLowerCase() !== second.name.trim().toLowerCase()) return false;
  return pathKm([[first.lat, first.lng], [second.lat, second.lng]]) > 25;
}
