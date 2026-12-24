import type { ExpressionSpecification } from "maplibre-gl";
import { blend, goneFrom, pictureSteps, untilOf, type LayerId, type LayerSetting } from "../model/themes";
import type { MapTheme } from "../model/types";

// The one way colors, strengths, widths and zooms get from the looks into the map's layers (view/mapStyle.ts).
// A video with one look gets plain values. With several, the style holds them all and each value is their
// weighted sum: the weights are global-state values the Stage sets for every frame (`looksAt`, model/looks.ts).
//
// What a sum may not do: depend on the feature (every step would reload the tiles), and hide the zoom, which
// MapLibre wants outermost: so a curve over the zoom is summed at the stops of all of them (`atStops`).
// What can't be summed gets a layer for each kind (`split`): height colors, the light of hill shading, the
// spacing of contour lines. Text sizes, font, language and the order of the layers are the video's look's.

/** The global state of look `i` (in the order of `videoLooks`). */
export const lookKeys = (i: number) => ({
  /** Its share of the picture, 0..1. */
  share: `look${i}`,
  /** The same for names and their outline, which change over quickly. */
  names: `names${i}`,
  /** Whether it shows at all. Apart from its share, as each change of it reloads the tiles. */
  shown: `shown${i}`,
  /** Whether it shows now or in a moment. */
  soon: `soon${i}`,
});
/** The style starts with the first look alone. */
export const lookState = (count: number) => (count < 2 ? {} : Object.fromEntries(Array.from({ length: count }, (_, i) => {
  const { share, names, shown, soon } = lookKeys(i);
  return [[share, { default: i ? 0 : 1 }], [names, { default: i ? 0 : 1 }], [shown, { default: !i }], [soon, { default: !i }]];
}).flat()) as Record<string, { default: unknown }>);

export const byZoom = (...stops: number[]): ExpressionSpecification =>
  ["interpolate", ["exponential", 1.5], ["zoom"], ...stops] as ExpressionSpecification;

export type Strength = number | ExpressionSpecification;
export type Tone = string | ExpressionSpecification;

/**
 * A value over the zoom: it grows to `to` over `rise` levels from `from` and, with `until`, falls
 * back to 0 over the level after that. Layers blend in and out while zooming instead of popping up.
 */
function zoomCurve(from: number, rise: number, to: number, until?: number): Strength {
  const grown = rise && until !== undefined && until < from + rise ? (until - from) / rise : 1;
  const stops = [
    ...(rise ? [from, 0] : []),
    ...(rise && grown === 1 ? [from + rise, to] : []),
    ...(until !== undefined ? [...(rise && until === from + rise ? [] : [until, to * grown]), until + 1, 0] : []),
  ];
  return stops.length ? overZoom(stops) : to;
}

const overZoom = (stops: unknown[]) => ["interpolate", ["linear"], ["zoom"], ...stops] as ExpressionSpecification;
const stepped = (steps: [number, number][]): Strength => (steps.length > 1 ? overZoom(steps.flat()) : steps[0][1]);

/**
 * Half the zoom levels a color takes to change where satellite pictures and street map swap places.
 * Short, as white names with a dark outline turn into dark ones with a light outline: halfway both are grey.
 */
const TURN = 0.05;

/** One color where the satellite pictures cover more than half of the street map, another where they don't. */
function tone(pictures: LayerSetting, on: string, off: string): Tone {
  if (!pictures.show || on === off) return off;
  const steps = pictureSteps(pictures);
  const colorAt = (strength: number) => (strength > 0.5 ? on : off);
  const stops: (number | string)[] = [];
  steps.slice(1).forEach(([zoom, strength], i) => {
    const [before, was] = steps[i];
    if (colorAt(was) === colorAt(strength)) return;
    const turn = before + ((zoom - before) * (0.5 - was)) / (strength - was);
    stops.push(turn - TURN, colorAt(was), turn + TURN, colorAt(strength));
  });
  return stops.length ? overZoom(stops) : colorAt(steps[0][1]);
}

/** The layers that can stay visible on satellite pictures, by the switch that says so. */
const ON_TOP: Partial<Record<LayerId, "roads" | "borders">> = { paths: "roads", roadsMinor: "roads", roadsMajor: "roads", rail: "roads", ferries: "roads", regions: "borders", borders: "borders" };
export const onTop = ({ layers: { satellite } }: MapTheme, id: LayerId) => ON_TOP[id] !== undefined && satellite.show && satellite.imagery![ON_TOP[id]];

// --- Sums over the looks -----------------------------------------------------

type Curve = number | string | ExpressionSpecification;
type Value = number | string | ExpressionSpecification;

const state = (key: string) => ["global-state", key];
const isCurve = (value: Curve): value is ExpressionSpecification => Array.isArray(value) && value[0] === "interpolate" && (value as any)[2][0] === "zoom";
const stopsOf = (curve: Curve): [number, Value][] => {
  if (!isCurve(curve)) return [];
  const flat = (curve as unknown as unknown[]).slice(3);
  return flat.flatMap((zoom, i): [number, Value][] => (i % 2 ? [] : [[zoom as number, flat[i + 1] as Value]]));
};

/** A value of a linear curve over the zoom. */
function atZoom(curve: Curve, zoom: number): Value {
  const stops = stopsOf(curve);
  if (!stops.length) return curve;
  const next = stops.findIndex(([at]) => at >= zoom);
  if (next < 0) return stops.at(-1)![1];
  const [to, b] = stops[next];
  if (next === 0 || to === zoom) return b;
  const [from, a] = stops[next - 1];
  const share = (zoom - from) / (to - from);
  if (typeof a === "number" && typeof b === "number") return a + (b - a) * share;
  if (typeof a === "string" && typeof b === "string") return blend(a, b, share);
  return ["+", ["*", 1 - share, a], ["*", share, b]] as ExpressionSpecification;
}

/** One curve out of several: `make` gets their values at each zoom where one of them has a stop. */
function atStops(curves: Curve[], make: (values: Value[]) => Value): Value {
  const zooms = [...new Set(curves.flatMap((curve) => stopsOf(curve).map(([zoom]) => zoom)))].sort((a, b) => a - b);
  if (!zooms.length) return make(curves);
  const values = zooms.map((zoom) => make(curves.map((curve) => atZoom(curve, zoom))));
  return same(values) ? values[0] : overZoom(zooms.flatMap((zoom, i) => [zoom, values[i]]));
}
const same = (values: unknown[]) => values.every((value) => JSON.stringify(value) === JSON.stringify(values[0]));

/** Numbers by the shares of their looks (which add up to 1). */
function sum(values: number[], shares: string[]): Value {
  if (same(values)) return values[0];
  return ["+", ...values.flatMap((value, i) => (value ? [["*", state(shares[i]), value]] : [])), 0] as unknown as ExpressionSpecification;
}

/** Colors by the shares of their looks; `alphas`: how strongly each look shows it. */
function colorSum(colors: string[], shares: string[], alphas = colors.map(() => 1)): Value {
  if (same(colors) && alphas.every((alpha) => alpha === 1)) return colors[0];
  const channel = (from: number) => ["min", 255, sum(colors.map((color) => parseInt(color.slice(from, from + 2), 16)), shares)];
  return ["rgba", channel(1), channel(3), channel(5), ["min", 1, sum(alphas, shares)]] as unknown as ExpressionSpecification;
}

/** A list of colors (one per light) has no sum: each look's is mixed into those before it. */
function listMix(lists: string[][], shares: string[]): unknown {
  if (same(lists)) return lists[0].length > 1 ? lists[0] : lists[0][0];
  let mix: unknown = ["literal", lists[0]];
  let total: unknown = state(shares[0]);
  lists.slice(1).forEach((list, i) => {
    const share = state(shares[i + 1]);
    total = ["+", total, share];
    mix = ["interpolate", ["linear"], ["/", share, ["max", total, 1e-6]], 0, mix, 1, ["literal", list]];
  });
  return mix;
}

/** The same mix of plain colors, for what isn't part of the map (the space around the globe). */
export function mixColors(colors: string[], shares: number[]): string {
  const channel = (from: number) => Math.round(colors.reduce((sum, color, i) => sum + parseInt(color.slice(from, from + 2), 16) * shares[i], 0)).toString(16).padStart(2, "0");
  return `#${channel(1)}${channel(3)}${channel(5)}`;
}

/** Below a layer's first zoom there is nothing of it: the smallest step up to its strength. */
const EDGE = 0.001;

export class Ink {
  /** `among`: the looks whose layers count (colors always come from all of them). */
  constructor(private readonly looks: MapTheme[], private readonly among: boolean[] = looks.map(() => true)) {}

  private get shares() { return this.looks.map((_, i) => lookKeys(i).share); }
  private get names() { return this.looks.map((_, i) => lookKeys(i).names); }
  private showsIn(id: LayerId) { return this.looks.map((look, i) => this.among[i] && look.layers[id].show); }
  private showing(id: LayerId) { return this.looks.filter((_, i) => this.showsIn(id)[i]); }

  /** Only some of the looks. */
  only(which: (look: MapTheme) => boolean): Ink {
    return new Ink(this.looks, this.looks.map((look, i) => this.among[i] && which(look)));
  }

  /** The looks with a layer, by what of it can't be summed (`key`): each kind is drawn by a layer of its own. */
  split(id: LayerId, key: (setting: LayerSetting) => unknown): { setting: LayerSetting; ink: Ink }[] {
    const kinds = new Map(this.showing(id).map((look) => [JSON.stringify(key(look.layers[id])), look.layers[id]]));
    return [...kinds].map(([kind, setting]) => ({ setting, ink: this.only((look) => look.layers[id].show && JSON.stringify(key(look.layers[id])) === kind) }));
  }

  /** Whether a layer is drawn at all. */
  shows(id: LayerId) { return this.showing(id).length > 0; }

  /** The zooms a layer is drawn at. */
  zooms(id: LayerId): { minzoom: number; maxzoom?: number } {
    const layers = this.showing(id).map((look) => look.layers[id]);
    const gone = layers.map(goneFrom);
    return { minzoom: Math.min(...layers.map((layer) => layer.minZoom)), ...(gone.includes(undefined) ? {} : { maxzoom: Math.max(...gone as number[]) }) };
  }

  /**
   * The layout of a layer that not every look has: hidden while none of those shows. Names would push others away
   * unseen; what has tiles of its own would load them ("tiles": from a moment before, to have them in time).
   */
  visible(id: LayerId, kind: "names" | "tiles"): { visibility?: unknown } {
    const shown = this.showsIn(id);
    if (shown.every(Boolean)) return {};
    const keys = shown.flatMap((shows, i) => (shows ? [lookKeys(i)[kind === "names" ? "shown" : "soon"]] : []));
    return { visibility: ["case", ["any", ...keys.map((key) => ["==", state(key), true])], "visible", "none"] };
  }

  /** A color, or a list where the map takes one per light. */
  color<T extends string | string[]>(of: (look: MapTheme) => T): T {
    const colors = this.looks.map(of);
    return (Array.isArray(colors[0]) ? listMix(colors as string[][], this.shares) : colorSum(colors as string[], this.shares)) as T;
  }

  private tones(of: (look: MapTheme) => Tone, shares: string[], alphas?: number[]): Tone {
    return atStops(this.looks.map(of), (colors) => colorSum(colors as string[], shares, alphas)) as Tone;
  }

  /** The color of a layer's names, or of its lines, on whatever lies under them at each zoom. */
  name(id: LayerId | ((look: MapTheme) => LayerId)): Tone {
    return this.tones((look) => tone(look.layers.satellite, look.layers.satellite.color, look.layers[typeof id === "string" ? id : id(look)].color), this.names);
  }
  line(id: LayerId): Tone {
    return this.tones((look) => (onTop(look, id) ? tone(look.layers.satellite, look.layers.satellite.colors!.lines, look.layers[id].color) : look.layers[id].color), this.shares);
  }

  /** What sets names off from the ground: the land's color (or `of`), on satellite pictures their own outline. */
  paper(of: (look: MapTheme) => string = ({ land }) => land): Tone {
    return this.tones((look) => tone(look.layers.satellite, look.layers.satellite.colors!.outline, of(look)), this.names);
  }

  /** The route's outline, in the same colors; null when no look has one. Its opacity comes with each leg, so the color fades. */
  casing(): Tone | null {
    if (!this.looks.some((look) => look.effects.casing)) return null;
    return this.tones((look) => tone(look.layers.satellite, look.layers.satellite.colors!.outline, look.land), this.shares, this.looks.map((look) => Number(look.effects.casing)));
  }

  /** A layer's strength over the zoom: `share` of its setting, grown over `rise` levels (0: at once), then out from "until". */
  strength(id: LayerId, share = 1, rise = 1): Strength {
    const { minzoom } = this.zooms(id);
    const shown = this.showsIn(id);
    const curves = this.looks.map(({ layers }, i): Curve => {
      const layer = layers[id];
      if (!shown[i]) return 0;
      const curve = id === "satellite" ? stepped(pictureSteps(layer)) : zoomCurve(layer.minZoom, rise, layer.opacity * share, untilOf(layer));
      // Another look draws the layer from further out.
      const start = atZoom(curve, layer.minZoom) as number;
      return layer.minZoom > minzoom && start > 0 ? overZoom([layer.minZoom - EDGE, 0, layer.minZoom, start, ...stopsOf(curve).filter(([zoom]) => zoom > layer.minZoom).flat()]) : curve;
    });
    return same(curves) ? curves[0] as Strength : atStops(curves, (values) => sum(values as number[], this.shares)) as Strength;
  }

  /** A width over the zoom (`byZoom` stops), which starts at the zoom each look shows the layer from. */
  width(id: LayerId, stops: (from: number) => number[]): ExpressionSpecification {
    const curves = this.looks.map((look) => stops(look.layers[id].minZoom));
    if (same(curves)) return byZoom(...curves[0]);
    const zooms = [...new Set(curves.flatMap((curve) => curve.filter((_, i) => i % 2 === 0)))].sort((a, b) => a - b);
    // Between two stops each is a + b · 1.5^zoom, and so is their sum: nothing is lost.
    const grown = (curve: number[], zoom: number) => {
      const next = curve.findIndex((at, i) => i % 2 === 0 && at >= zoom);
      if (next < 0) return curve.at(-1)!;
      if (next === 0) return curve[1];
      const [from, a, to, b] = curve.slice(next - 2, next + 2);
      return a + ((b - a) * (1.5 ** (zoom - from) - 1)) / (1.5 ** (to - from) - 1);
    };
    return byZoom(...zooms.flatMap((zoom) => [zoom, sum(curves.map((curve) => grown(curve, zoom)), this.shares) as number]));
  }
}

/**
 * The strengths of layers that lie on top of each other and share one place (the first lowest): a layer is hidden by
 * those above it, so it is drawn that much stronger, and halfway from one to the next nothing under them shines through.
 */
export function stacked(strengths: Strength[]): Strength[] {
  return strengths.map((strength, i) => {
    const above = strengths.slice(i + 1);
    if (!above.length) return strength;
    return atStops([strength, ...above], ([own, ...others]) => ["min", 1, ["/", own, ["max", EDGE, ["-", 1, ["+", 0, ...others]]]]] as unknown as ExpressionSpecification) as Strength;
  });
}
