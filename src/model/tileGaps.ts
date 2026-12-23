import { CONTOUR_SPACINGS } from "./contours";
import type { MapTheme } from "./types";

/**
 * The servers a picture of the video needs data from, as the export's warning names them. The keys are
 * the map style's source ids; `heights` are the camera's own height tiles (services/elevation.ts).
 * A new tile source only needs its name here.
 */
export const TILE_SOURCES: Record<string, string> = {
  omt: "map",
  dem: "hill shading",
  contours: "contour lines",
  // Looks with another spacing (`contourSource` in view/mapStyle.ts).
  ...Object.fromEntries(Object.keys(CONTOUR_SPACINGS).map((spacing) => [`contours-${spacing}`, "contour lines"])),
  satellite: "satellite pictures",
  terrain: "3D terrain",
  heights: "camera height",
};

/** What the looks of the video draw from the `dem` source, for the warning. */
export const demName = (looks: MapTheme[]) =>
  [looks.some(({ layers }) => layers.heightColors.show) && "height colors", looks.some(({ layers }) => layers.hillshade.show) && TILE_SOURCES.dem].filter(Boolean).join(" and ") || TILE_SOURCES.dem;

/** A tile that failed to load (not one that doesn't exist); without `tile`, the source itself did. */
export interface FailedTile { source: string; tile?: { z: number; x: number; y: number } }

/** Milliseconds to wait before a failed tile is asked for again: twice at most. */
const DELAYS = [1000, 3000];
/** A source is left alone after this many rounds in a row that brought nothing back. */
const GIVE_UP = 3;
/** Gaps closer together than this (seconds) are named as one stretch. */
const JOIN = 1;

interface Gap { clip: string; from?: number; to?: number }

const keyOf = ({ source, tile }: FailedTile) => (tile ? `${source}/${tile.z}/${tile.x}/${tile.y}` : source);

/** What failed to load during one export (all its files): what to ask for again, and where gaps are left. */
export class TileGaps {
  /** Which file (or picture) is being made, for the warning; empty when there is only one. */
  clip = "";
  /** Milliseconds spent waiting before asking again. */
  waited = 0;
  constructor(private readonly dem = TILE_SOURCES.dem) {}
  private readonly tries = new Map<string, number>();
  private readonly fruitless = new Map<string, number>();
  /** What the last round asked for, per source. */
  private asked = new Map<string, Set<string>>();
  private readonly gaps = new Map<string, Gap[]>();

  /** Of the tiles that are missing now, those worth another try after `delay` ms (none: go on without them). */
  retry(failed: FailedTile[]): { tiles: FailedTile[]; delay: number } {
    const missing = new Set(failed.map(keyOf));
    for (const source of new Set(failed.map((entry) => entry.source))) {
      const asked = this.asked.get(source);
      if (!asked) continue;
      this.asked.delete(source);
      const nothing = [...asked].every((key) => missing.has(key));
      this.fruitless.set(source, nothing ? (this.fruitless.get(source) ?? 0) + 1 : 0);
    }
    let delay = 0;
    const tiles = failed.filter((entry) => {
      const key = keyOf(entry);
      const tries = this.tries.get(key) ?? 0;
      if (tries >= DELAYS.length || (this.fruitless.get(entry.source) ?? 0) >= GIVE_UP) return false;
      this.tries.set(key, tries + 1);
      this.asked.set(entry.source, (this.asked.get(entry.source) ?? new Set()).add(key));
      delay = Math.max(delay, DELAYS[tries]);
      return true;
    });
    this.waited += delay;
    return { tiles, delay };
  }

  /** Notes that these sources are incomplete in the picture at `at` (seconds of the file; left out for a still). */
  note(sources: Iterable<string>, at?: number) {
    for (const source of new Set(sources)) {
      const list = this.gaps.get(source) ?? [];
      this.gaps.set(source, list);
      const last = list.at(-1);
      if (last?.clip === this.clip && (at === undefined || at - (last.to ?? 0) <= JOIN)) last.to = at;
      else list.push({ clip: this.clip, from: at, to: at });
    }
  }

  /** "map (0:03–0:05), hill shading (part 2, 0:00–0:04)", or "" when nothing is missing. `clock` writes a time. */
  text(clock: (seconds: number) => string, most = 3): string {
    return [...this.gaps].map(([source, list]) => {
      const places = list.map(({ clip, from, to }) => {
        const times = from === undefined ? "" : clock(from) === clock(to!) ? clock(from) : `${clock(from)}–${clock(to!)}`;
        return [clip, times].filter(Boolean).join(", ");
      }).filter(Boolean);
      const shown = places.slice(0, most).join("; ") + (places.length > most ? `; and ${places.length - most} more` : "");
      return `${source === "dem" ? this.dem : TILE_SOURCES[source] ?? source}${shown ? ` (${shown})` : ""}`;
    }).join(", ");
  }
}
