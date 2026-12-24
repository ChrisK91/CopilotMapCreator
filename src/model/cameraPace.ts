import { headingAt, legMode, legZoom, speedLimit, turnBetween, zoomAlong, type FrameSize } from "./camera";
import { pace, track } from "./cameraTracks";
import type { Timeline } from "./clock";
import { ease } from "./easing";
import type { Route } from "./Route";
import { legRuns } from "./runs";
import type { Leg, Project } from "./types";
import { runSeconds } from "./waits";
import { MOVE_ON, movesOnEarly, type Moment } from "./timeline";

// How a following camera takes the pace of the trip, over time: the zoom under the speed limit ("Fast legs") and the
// way it faces when it turns with the route. Both look some seconds around each moment, so both are smooth curves of
// the video's time: worked out on a fixed grid and averaged with weights that fade to nothing at the ends. They depend
// on nothing but the trip, so preview, scrubbing and export agree.

/** Seconds between the moments that are averaged. */
const STEP = 0.1;
/** The limited zoom is averaged over this many seconds before and after, so it never moves in a rush. */
const ZOOM_SPAN = 1.5;
/** Without the limit the zoom is averaged only around a stop, over at most this many seconds before and after, at this many points on each side. */
const STOP_SPAN = 1;
const STOP_STEPS = 12;
/** The heading, too: at the turning point of a way there and back it swings round instead of flipping. */
const HEADING_SPAN = 1.25;
/** The pace at a moment is taken over this many seconds before and after. */
const SWEEP_SECONDS = 1.5;
/** The speed limit also looks at the pace this many seconds around (the fastest counts). */
const SPEED_HOLD = [0, -2, -1, 1, 2];
/**
 * Seconds before an arrival over which the camera goes down to the zoom that was set: the limit then counts only the
 * pace of the moment (`NOW` seconds around), which falls as the marker slows, and the map may scroll twice as fast.
 */
const LANDING = 3;
const NOW = 0.1;
/**
 * Without a pause the pace before a much slower leg still counts this long after the arrival (the longer the pause,
 * the shorter): the camera comes in when the marker is nearly there, not while the map would still race past.
 */
const AFTER_ARRIVAL = 0.5;
/** More seconds before and after than any steadiness averages. */
const MAX_DAMPING = 3;
/** The next leg is much slower: under this share of the pace. */
const SLOWER = 0.5;

/** One run of a team's legs in the video's time. */
interface Stretch {
  first: number;
  last: number;
  start: number;
  arrive: number;
  until: number;
  follow: boolean;
  /** Still at (nearly) full pace as it arrives (a steady motion). */
  fast: boolean;
  /** Seconds of the camera's own steadying that go on across its stop (see `steady`). */
  across: number;
  /** 0..1: how far the camera goes down to the zoom that was set as it arrives. */
  landing: number;
  /** The next run is so much slower that the pace before it doesn't count there. From when on. */
  slowsFrom: number | null;
  /** Progress at both ends. */
  from: number;
  to: number;
  /** Its zoom before moves and limit. */
  zoom: number;
}

/**
 * Runs without a real pause between them: the camera goes through them in one movement. The limit looks across their
 * stops, and the zoom is averaged across them. Before and after a pause the camera holds still, so nothing is.
 */
interface Chain {
  runs: Stretch[];
  start: number;
  /** The last arrival. */
  end: number;
  /** Progress from which on the pace counts. */
  low: number;
  /** The chain the camera moves on to at the end of the pause (null: a view that isn't limited, a camera step, the end). */
  next: Chain | null;
}

export interface CameraPace {
  /** The following camera's zoom at a time of the whole video, the move on to the next leg included; undefined where the camera doesn't follow, and without a limit away from the stops it goes past. */
  zoom(time: number): number | undefined;
  /** The same without the limit. */
  wanted(time: number): number | undefined;
  /** The way the camera faces when it turns with the route, averaged, the move on to the next leg included unless a pause holds the camera; null where the way goes nowhere. */
  heading(time: number): number | null;
  /** How many of the `damping` seconds before and after a time the camera's steadying averages: fewer near a stop it holds at. */
  steady(time: number, damping: number): number;
  /** The heading as the first camera move of the run at `time` that turns the camera set off; null without one. */
  turnBegan(time: number): number | null;
  /** Whether `heading` is all there is to the turn at the end of a run (no camera moves that turn it, no pause). */
  turnsOn(time: number): boolean;
}

/** `lastLeg`: the last leg of a part of the video; the camera stays with it. */
export function cameraPace(project: Project, timeline: Timeline, route: Route, t: number, frame: FrameSize, lastLeg: number | null = null): CameraPace {
  const team = project.teams[t];
  const { legs } = team;
  const maxSpeed = frame.camera?.maxSpeed ?? 0;
  const runs = [...new Set(legRuns(project, team))].filter((run) => lastLeg === null || run.first <= lastLeg);
  const arrivals = timeline.arrivals.filter((arrival) => arrival.team === t);
  const stretches = runs.map((run): Stretch => {
    const { at, hold } = arrivals[run.last];
    const lead = legs[run.first];
    return {
      first: run.first, last: run.last, start: at - runSeconds(project, team, timeline.schedules?.[t] ?? null, run.first), arrive: at, until: at + hold,
      follow: legMode(lead, frame) === "follow", fast: false, across: 0, landing: 0, slowsFrom: null, from: route.legStarts[run.first], to: route.legStarts[run.last + 1], zoom: legZoom(lead, frame, route, run),
    };
  });
  const momentAt = (time: number) => timeline.team(t, time).moment;
  const progressAt = (time: number) => momentAt(time).progress;
  const speedOf = ({ start, arrive, from, to }: Stretch) => (to - from) / Math.max(1e-6, arrive - start);
  /** The run the marker is on, by its own moment: rounding never puts a frame at the end of one on the next. */
  const within = ({ run, legIndex }: Moment) => stretches.filter(({ first }) => first <= (run?.first ?? legIndex)).at(-1) as Stretch | undefined;

  // --- The zoom ---

  const chains: Chain[] = [];
  const chainOf = new Map<Stretch, Chain>();
  stretches.forEach((run, i) => {
    if (!run.follow) return;
    const before = stretches[i - 1];
    const pause = before ? before.until - before.arrive : 0;
    /** The camera goes past the stop without holding there. */
    const past = Boolean(before) && movesOnEarly(legs[before!.last], before!.arrive - before!.start, pause);
    const through = before?.follow && past && !(pause > 0 && legs[before.last].shot);
    let chain = chains.at(-1);
    if (chain && through) {
      chain.runs.push(run);
      chain.end = run.arrive;
    } else {
      const last = chain;
      // Straight from another view ("Whole leg"), the camera moves on while the marker still has the pace of that leg.
      const low = before && !before.follow && past ? before.from : run.from;
      chain = { runs: [run], start: run.start, end: run.arrive, low, next: null };
      if (last && before?.follow && !legs[before.last].shot) last.next = chain;
      chains.push(chain);
    }
    chainOf.set(run, chain);
  });
  stretches.forEach((run, i) => {
    const next = stretches[i + 1] as Stretch | undefined;
    const slower = Boolean(next && speedOf(next) < SLOWER * speedOf(run));
    // Still at (nearly) full pace as it arrives (a steady motion): there is no slowing down to go with. After it the
    // camera waits until the last of that pace is out of the picture.
    run.fast = (run.to - progressAt(run.arrive - NOW)) / NOW > SLOWER * speedOf(run);
    if (slower) run.slowsFrom = run.arrive + (run.fast ? ZOOM_SPAN : AFTER_ARRIVAL * Math.max(0, 1 - (run.until - run.arrive) / MOVE_ON));
    // Where a zoom is asked for on arrival, or a much slower leg follows, the camera goes down to it. Elsewhere it
    // does when the pause gives it time to be seen: in and straight out again would only waver.
    const asked = slower || legs[run.first].keys.some((key) => key.at >= 1 && key.zoom !== null);
    run.landing = asked && !run.fast ? 1 : 0;
    // From leg to leg at a like pace a steadied camera glides past the stop. In a pause it holds, and to or from a much
    // faster leg the other pace would pull it far away. A marker that stops all at once still gets a soft stop.
    const alike = !run.landing && (!next || Math.min(speedOf(run), speedOf(next)) >= SLOWER * Math.max(speedOf(run), speedOf(next)));
    run.across = Math.max(run.fast ? ZOOM_SPAN : 0, alike && movesOnEarly(legs[run.last], run.arrive - run.start, run.until - run.arrive) ? MAX_DAMPING : 0);
  });

  /** A time that is surely on the chain's own legs: right at its ends, rounding can make it the leg before or after. */
  const inside = (chain: Chain, time: number) => Math.max(chain.start + 1e-6, Math.min(chain.end - 1e-6, time));
  /** The zoom the legs of a chain ask for at a time, moving on from one to the next. */
  const wantedIn = (chain: Chain, time: number) => {
    const at = inside(chain, time);
    const { run, blend, legIndex, legT } = momentAt(at);
    const i = Math.max(0, chain.runs.filter(({ first }) => first <= (run?.first ?? legIndex)).length - 1);
    const own = chain.runs[i];
    const lead = legs[own.first];
    const zoom = zoomAlong(lead, run?.t ?? legT, own.zoom, pace(lead, frame.camera, run?.raw !== undefined && run.seconds ? { raw: run.raw, seconds: run.seconds } : undefined));
    const next = chain.runs[i + 1];
    return next ? zoom + (next.zoom - zoom) * blend : zoom;
  };
  /** How fast the marker goes around a time (progress per second), as the limit counts it; `now`: just then. */
  const speedIn = (chain: Chain, time: number, now = false) => {
    const at = Math.max(chain.start, Math.min(chain.end, time));
    // The pace of a leg before a much slower one ends at the arrival.
    let { low } = chain;
    for (const run of chain.runs) if (run.slowsFrom !== null && at >= run.slowsFrom) low = run.to;
    const high = chain.runs.at(-1)!.to;
    const progress = (when: number) => Math.max(low, Math.min(high, progressAt(when)));
    if (now) return (progress(at + NOW) - progress(at - NOW)) / (2 * NOW);
    // The fastest pace within a few seconds: the zoom stays out through short slow-downs instead of wavering in and
    // out (and across tile levels) with every change of pace.
    return Math.max(...SPEED_HOLD.map((offset) => progress(at + offset + SWEEP_SECONDS) - progress(at + offset - SWEEP_SECONDS))) / (2 * SWEEP_SECONDS);
  };
  const limits = new Map<Chain, Map<number, { zoom: number; under: number }>>();
  /** The limited zoom on the grid, and how far it is under the one asked for. */
  const limitedAt = (chain: Chain, step: number) => {
    let known = limits.get(chain);
    if (!known) limits.set(chain, (known = new Map()));
    // Before the chain and after it, it stays as it is at the ends.
    const k = Math.max(Math.floor(chain.start / STEP), Math.min(Math.ceil(chain.end / STEP), step));
    let value = known.get(k);
    if (!value) {
      const time = inside(chain, k * STEP);
      const wanted = wantedIn(chain, time);
      const progress = progressAt(time);
      let zoom = speedLimit(wanted, route, progress, speedIn(chain, time), maxSpeed);
      const { landing, arrive, start } = chain.runs.find((run) => time < run.arrive) ?? chain.runs.at(-1)!;
      const near = landing * ease("ease", 1 - (arrive - time) / Math.min(LANDING, (arrive - start) / 2));
      if (near > 0) zoom += (speedLimit(wanted, route, progress, speedIn(chain, time, true), 1.6 * maxSpeed) - zoom) * near;
      known.set(k, (value = { zoom, under: wanted - zoom }));
    }
    return value;
  };
  const zoomIn = (chain: Chain, time: number) => {
    const wanted = wantedIn(chain, time);
    let [zoom, under, weights] = [0, 0, 0];
    for (let k = Math.ceil((time - ZOOM_SPAN) / STEP); k * STEP <= time + ZOOM_SPAN; k += 1) {
      const weight = 1 + Math.cos((Math.PI * (k * STEP - time)) / ZOOM_SPAN);
      const near = limitedAt(chain, k);
      zoom += near.zoom * weight;
      under += near.under * weight;
      weights += weight;
    }
    // Where nothing is limited, the zoom is exactly what was asked for.
    const limited = ease("ease", under / weights / 0.3);
    return wanted + (zoom / weights - wanted) * limited;
  };

  // --- The heading ---

  /** The way a run's camera faces at a time: along the way, or the leg's (or the video's) own turn. */
  const facing = (run: Stretch, time: number): number | null => {
    const own = frame.free ? legs[run.first].angle?.bearing : null;
    const turn = own ?? (frame.turnWithRoute ? "route" : frame.bearing);
    if (turn !== "route") return turn;
    const at = Math.max(run.start + 1e-6, Math.min(run.arrive - 1e-6, time));
    // At least the stretch the marker covers in about three seconds, so a close, fast view doesn't swing with every bend.
    const half = Math.min(SWEEP_SECONDS, (run.arrive - run.start) / 2 - 1e-6);
    const middle = Math.max(run.start + half, Math.min(run.arrive - half - 1e-6, at));
    const sweep = Math.abs(progressAt(middle + half) - progressAt(middle - half)) / 2;
    // Only along its own leg: at the top of a way up and down, the way across the stop goes nowhere, and what was
    // just before and just after it are opposite directions.
    return headingAt(route, progressAt(at), zoomAt(at) ?? run.zoom, 260, sweep, run.from, run.to);
  };
  const headings = new Map<Chain, Map<number, number | null>>();
  /** The way the camera faces on the grid, moving on from one leg to the next like the zoom. */
  const headingOn = (chain: Chain, step: number) => {
    let known = headings.get(chain);
    if (!known) headings.set(chain, (known = new Map()));
    const k = Math.max(Math.floor(chain.start / STEP), Math.min(Math.ceil(chain.end / STEP), step));
    let heading = known.get(k);
    if (heading === undefined) {
      const time = inside(chain, k * STEP);
      const moment = momentAt(time);
      const i = Math.max(0, chain.runs.indexOf(within(moment)!));
      heading = facing(chain.runs[i], time);
      const next = chain.runs[i + 1];
      const to = next && moment.blend > 0 ? facing(next, next.start + 1e-6) : null;
      if (heading !== null && to !== null) {
        // The way round it has at the stop: half a turn would flip with every bend before it.
        const turn = turnBetween(facing(chain.runs[i], chain.runs[i].arrive) ?? heading, to);
        const here = turnBetween(heading, to);
        heading += (here + 360 * Math.round((turn - here) / 360)) * moment.blend;
      }
      known.set(k, heading);
    }
    return heading;
  };

  const zoomAt = (time: number, own = maxSpeed > 0 ? zoomIn : wantedIn) => {
    const moment = momentAt(time);
    const run = within(moment);
    const chain = run && chainOf.get(run);
    if (!chain) return undefined;
    const { blend } = moment;
    // In the pause after a chain the camera holds, then moves on to the next one's zoom.
    return time > chain.end && chain.next && blend > 0 ? own(chain, time) + (own(chain.next, time) - own(chain, time)) * blend : own(chain, time);
  };

  /** When the first camera move of a run that turns the camera sets off (one without a length: with the leg), or null. */
  const turnsFrom = (run: Stretch): number | null => {
    const lead = legs[run.first];
    const seconds = run.arrive - run.start;
    const first = track(lead, pace(lead, frame.camera, { raw: 0, seconds }), 0, lead.keys.flatMap((key) => (key.angle ? [{ key, value: 0 }] : [])))[1];
    return first ? run.start + 1e-6 + first.from * seconds : null;
  };
  const wholes = new Map<Chain, number[]>();
  /** The heading on the grid counted on from the start of the chain, past ±180 as it turns. */
  const countedOn = (chain: Chain, step: number) => {
    const from = Math.floor(chain.start / STEP);
    const turned = wholes.get(chain) ?? [headingOn(chain, from) ?? 0];
    wholes.set(chain, turned);
    const k = Math.max(0, Math.min(Math.ceil(chain.end / STEP), step) - from);
    while (turned.length <= k) {
      const last = turned.at(-1)!;
      const next = headingOn(chain, from + turned.length);
      turned.push(next === null ? last : last + turnBetween(last, next));
    }
    return turned[k];
  };
  const headingAtTime = (time: number): number | null => {
    const run = within(momentAt(time));
    const chain = run && chainOf.get(run);
    if (!chain) return null;
    // A camera move that turns goes from here to its own turn: how far that is depends on how often it went round.
    const counts = legs[run.first].keys.some((key) => key.angle);
    let [before, turned, sum, weights]: [number | null, number, number, number] = [null, 0, 0, 0];
    for (let k = Math.ceil((time - HEADING_SPAN) / STEP); k * STEP <= time + HEADING_SPAN; k += 1) {
      const next = headingOn(chain, k);
      // Right at a turning point the way goes nowhere.
      if (next === null) continue;
      // The steps between the grid's own values are the same for every frame, so the way round never flips.
      turned = before === null ? (counts ? countedOn(chain, k) : next) : turned + turnBetween(before, next);
      before = next;
      const weight = 1 + Math.cos((Math.PI * (k * STEP - time)) / HEADING_SPAN);
      sum += turned * weight;
      weights += weight;
    }
    return weights ? sum / weights : null;
  };
  /**
   * "Keep my zoom": from a leg at one zoom to one many levels away, the move on would set off and stop within a moment on
   * a short leg. So the zoom is averaged over up to `STOP_SPAN` seconds before and after a stop the camera goes past,
   * fewer the farther it is away; undefined elsewhere (it is what was asked for). Not next to camera moves: their zooms
   * are placed to the moment.
   */
  const acrossStop = (time: number): number | undefined => {
    const run = within(momentAt(time));
    const chain = run && chainOf.get(run);
    if (!chain) return undefined;
    let span = 0;
    chain.runs.slice(0, -1).forEach((a, i) => {
      const b = chain.runs[i + 1];
      if ([a, b].some(({ first }) => legs[first].keys.length)) return;
      const room = Math.min(STOP_SPAN, (a.arrive - a.start) / 2, (b.arrive - b.start) / 2);
      const away = time < a.arrive ? a.arrive - time : Math.max(0, time - b.start);
      span = Math.max(span, room * ease("ease", 2 - away / room));
    });
    if (span < 1e-3) return undefined;
    let [zoom, weights] = [0, 0];
    for (let k = -STOP_STEPS; k <= STOP_STEPS; k += 1) {
      const weight = 1 + Math.cos((Math.PI * k) / (STOP_STEPS + 1));
      zoom += wantedIn(chain, time + (k / (STOP_STEPS + 1)) * span) * weight;
      weights += weight;
    }
    return zoom / weights;
  };
  const began = new Map<Stretch, number | null>();

  return {
    zoom: (time) => (maxSpeed > 0 ? zoomAt(time) : acrossStop(time)),
    wanted: (time) => zoomAt(time, wantedIn),
    heading: headingAtTime,
    turnBegan(time) {
      const run = within(momentAt(time));
      if (!run) return null;
      if (!began.has(run)) {
        const from = turnsFrom(run);
        began.set(run, from === null ? null : headingAtTime(from));
      }
      return began.get(run)!;
    },
    steady(time, damping) {
      let seconds = damping;
      stretches.forEach((run, i) => {
        // The way in time to the stops at both ends; 0 while the marker waits there.
        const after = stretches[i + 1]?.start ?? Infinity;
        seconds = Math.min(seconds, Math.max(run.across, run.arrive - time, time - after));
      });
      return seconds;
    },
    turnsOn(time) {
      const run = within(momentAt(time));
      const chain = run && chainOf.get(run);
      const next = chain && chain.runs[chain.runs.indexOf(run!) + 1];
      return Boolean(next && ![run!, next].some(({ first }) => legs[first].keys.some((key) => key.angle)));
    },
  };
}

/** The zoom asked for at a time (or `wanted`) and the one that shows, when the leg is too fast for it (from half a level on); null when it shows. */
export function tooFast(pace: CameraPace, time: number, wanted = pace.wanted(time)): { wanted: number; shown: number } | null {
  const shown = pace.zoom(time);
  if (wanted === undefined || shown === undefined || wanted - shown < 0.5) return null;
  return { wanted: Math.round(wanted * 10) / 10, shown: Math.round(shown * 10) / 10 };
}

/** Whether a leg's camera turns with the route. */
export const turnsWithRoute = (legs: Leg[], frame: FrameSize) => Boolean(frame.turnWithRoute || (frame.free && legs.some((leg) => leg.angle?.bearing === "route")));
