import { cameraAt, edgeShare, fitPoints, keepInView, legMode, mix, overviewFrame, pixelsPerMeter, project as project2d, sceneCamera, sightLine, teamsZoomLimit, turnAbout, turnBetween, unproject, wholeZoom, zoomAbout, type Camera, type FrameSize, type TeamState } from "../model/camera";
import { cameraAngle, isFree, MAX_PITCH, terrainOn } from "../model/view3d";
import { globeView, raisedOnGlobe } from "../model/globe";
import { normalizeLongitude, pathKm, wrappedLongitudeDelta } from "../model/geo";
import { lookPlan, looksAt, shownLooks, videoLooks, type LookMix } from "../model/looks";
import { endingSeconds, endingTurns, facing, globeFrame, roomOf, tripOnGlobe, turned, turnTimes, wholeGlobe } from "../model/ending";
import { MODES } from "../model/modes";
import { legKey } from "../model/project";
import { Route } from "../model/Route";
import { buildTimeline, formatClock, formatWait, type Timeline } from "../model/clock";
import { stopById } from "../model/project";
import type { Aspect, LatLng, Project } from "../model/types";
import { easeMoveOn, eventLength, MOVE_ON, movesOnEarly, photosLength, SHOT_MOVE, type Moment } from "../model/timeline";
import { mixColors } from "./ink";
import { FADE_LEVELS, attributionFor, behindMap, groundOnly, legEnds, videoTheme, pictureData, routeData, stopData, travelerData, type TripData } from "./mapStyle";
import type { OverlayInfo } from "./overlay";
import { hasOwnMarker, markerLook, markerName, markerSettings } from "./marker";
import { legRuns } from "../model/runs";
import { partDuration, partTitle, type Part } from "../model/parts";
import { titleCardAt, titleCards } from "../model/sections";
import { followAt, followBlends, withVisits } from "../model/follow";
import { groundAt as heightAt, heightFailed } from "../services/elevation";
import { AWARD_SECONDS, scoresAt, signed, timedAwards } from "../model/points";
import { runSeconds, timedWaits } from "../model/waits";
import { cameraPace, turnsWithRoute } from "../model/cameraPace";
import { cameraCurve, ease as easeCurve, softEase } from "../model/easing";
import { orbitBearing, orbitMotion, orbitTurnBack, playingStops, stopPlaceCamera, type TimedStop } from "../model/cameraStops";
import type { StartView, StopView } from "../model/types";

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

/** Frame sizes in CSS pixels; the short side is always 540 so preview and export match. */
export const SHORT_SIDE = 540;
const ASPECT_SIZE: Record<Aspect, [number, number]> = {
  "16:9": [960, 540],
  "9:16": [540, 960],
  "1:1": [540, 540],
  "4:5": [540, 675],
};

/** Seconds before an arrival photo shows that it starts to decode. */
const PHOTO_AHEAD = 3;

export function frameSize(project: Project): FrameSize {
  const [width, height] = ASPECT_SIZE[project.video.aspect];
  const hasTitle = Boolean(project.video.headline || project.video.subtitle);
  const free = isFree(project.video);
  return { width, height, insetTop: hasTitle ? 0.18 : 0, ...cameraAngle(project.video), free, turnWithRoute: free && project.video.view3d.turn === "route", camera: project.video.camera };
}

/** Everything needed to draw one video frame. */
export interface FrameState {
  camera: Camera;
  data: Required<TripData>;
  overlay: OverlayInfo;
  /** What shows where the map draws nothing (`behindMap`). */
  space: string;
  /** Pictures used in this frame, so they can be decoded before drawing. */
  images: string[];
  /** Those of them that are only arrival photos: the one that shows and the next ones. The others are forgotten again. */
  photos: string[];
  /** How much of each tile level's new features shows (`FADE_LEVELS`); levels not listed show fully. */
  levels: Record<number, number>;
  /** How the looks of the video mix (`videoLooks`); null: it has one. */
  look: LookMix | null;
  /** On terrain: some ground heights for the camera were still loading (an export waits and draws again). */
  heightsMissing?: boolean;
  /** On terrain: some of them failed to load, so the camera's height leaves them out. */
  heightsFailed?: boolean;
  /** 3D: flights drawn as arcs above the map (heights in metres as drawn, from sea level). */
  arcs: FlightArc[];
}

/** A flight's arc through the air, drawn over the map (its line on the ground stays as a faint shadow). */
export interface FlightArc {
  points: LatLng[];
  heights: number[];
  color: string;
  width: number;
  line: string;
  /** Share of the arc flown so far, and how strongly the rest shows. */
  travelled: number;
  ahead: number;
}

/** Seconds over which features that come with a new tile level fade in or out. */
export const LEVEL_FADE = 0.6;

/** Camera zooms for the fades are taken on this grid of video time (seconds) and kept between frames. */
const LEVEL_GRID = 0.1;

/**
 * How much of each tile level's new features to show at `at`, from the camera's zoom around it:
 * `zoom` now and `zoomAt(i)` at grid time `i × LEVEL_GRID`. The map switches tile levels at every
 * whole zoom, and a level brings whole classes of features at once. Each level's features fade in
 * over `LEVEL_FADE` after the zoom rises into it and fade out before it falls below again, so they
 * never pop. It depends only on the camera over time, so preview, scrubbing and export agree. A
 * camera that stays on one level shows everything fully, as before.
 */
export function levelFades(zoom: number, zoomAt: (step: number) => number, at: number): Record<number, number> {
  const level = (value: number) => Math.floor(value + 1e-6);
  const now = level(zoom);
  if (now < FADE_LEVELS[0]) return {};
  // The zoom at grid times around now, nearest first on each side (now itself in the middle).
  const sides = [-1, 1].map((side) => {
    const points: [number, number][] = [[at, zoom]];
    const first = side < 0 ? Math.floor(at / LEVEL_GRID - 1e-9) : Math.ceil(at / LEVEL_GRID + 1e-9);
    for (let step = first; Math.abs(step * LEVEL_GRID - at) < LEVEL_FADE + LEVEL_GRID; step += side) {
      points.push([step * LEVEL_GRID, zoomAt(step)]);
    }
    return points;
  });
  // Most frames stay on one level around now: nothing fades.
  if (sides.every((points) => points.every(([, value]) => level(value) >= now))) return {};
  const fades: Record<number, number> = {};
  for (const target of FADE_LEVELS) {
    if (target > now) break;
    // The nearest moment on either side when the zoom falls below this level (between grid points).
    let nearest = Infinity;
    for (const points of sides) {
      for (let k = 1; k < points.length; k++) {
        const [t1, z1] = points[k - 1];
        const [t2, z2] = points[k];
        if (z2 >= target) continue;
        const t = z1 > z2 ? t1 + ((t2 - t1) * (z1 - target)) / (z1 - z2) : t1;
        nearest = Math.min(nearest, Math.abs(t - at));
        break;
      }
    }
    if (nearest < LEVEL_FADE) {
      const share = nearest / LEVEL_FADE;
      fades[target] = share * share * (3 - 2 * share);
    }
  }
  return fades;
}

/**
 * Grid zooms for the fades, kept while nothing that moves the camera changes (preview and export
 * render frame after frame, so each frame adds about one new zoom instead of a dozen).
 */
const zoomMemo = { key: "", routes: null as Route[] | null, zooms: new Map<number, number>(), cameras: new Map<number, Camera>(), heights: new Map<number, number | null>(), turns: new Map<string, number | undefined>(), orbits: new Map<string, { camera: Camera; point: LatLng } | undefined>(), courses: new Map<string, Course | null>(), views: new Map<string, unknown>() };

/** Which way a marker faces: a compass bearing, and its climb (height over the ground covered). */
interface Course { bearing: number; climb: number }

/** Ground heights for a smoothed camera are taken on this grid of video time (seconds). */
const HEIGHT_GRID = 0.1;

/** How far the smoothed height may stray from the ground under the frame's middle, as a share of the frame height. */
const HEIGHT_STRAY = 0.12;

/**
 * The height (metres, before the height factor) the camera looks at, on terrain: the ground under
 * the frame's middle, averaged over ± `seconds` (raised-cosine weights) so the picture doesn't
 * jump as the camera passes ridges and valleys. It stays within `HEIGHT_STRAY` of the frame height
 * of the ground there, so the marker can't drift out of the frame, and it is raised wherever the
 * terrain would come between the camera and that point (the camera never looks through a
 * mountain). `groundAt(i)` is the ground under the camera's middle at grid time `i × HEIGHT_GRID`:
 * a number, null without data, undefined while loading.
 */
export function smoothHeight(camera: Camera, frame: FrameSize, exaggeration: number, seconds: number, at: number,
  groundAtStep: (step: number) => number | null | undefined, ground: (point: LatLng) => number | null | undefined): { elevation?: number; missing: boolean } {
  let missing = false;
  const here = ground(camera.center);
  if (here === undefined) return { missing: true };
  if (here === null) return { missing: false };
  const middle = at / HEIGHT_GRID;
  const half = seconds / HEIGHT_GRID;
  let sum = 0;
  let weights = 0;
  for (let step = Math.ceil(middle - half); step <= Math.floor(middle + half); step++) {
    const height = groundAtStep(step);
    if (height === undefined) { missing = true; continue; }
    if (height === null) continue;
    const weight = 0.5 + 0.5 * Math.cos((Math.PI * (step - middle)) / half);
    sum += height * weight;
    weights += weight;
  }
  let elevation = weights > 0 ? sum / weights : here;
  // Keep the marker in the frame: a height far from the ground under the middle would shift it.
  const stray = (HEIGHT_STRAY * frame.height) / (pixelsPerMeter(camera) * exaggeration);
  elevation = Math.max(here - stray, Math.min(here + stray, elevation));
  // Keep the line of sight above the terrain, with room to spare near the camera.
  for (const { point, above, share } of sightLine(camera, frame)) {
    const below = ground(point);
    if (below === undefined) { missing = true; continue; }
    if (below === null) continue;
    const need = (below * exaggeration + 0.12 * share * above - above) / exaggeration;
    elevation = Math.max(elevation, need);
  }
  return { elevation, missing };
}

/** Everything in a project that moves the camera (leg tracks are in the routes already). */
function cameraKey(project: Project, part: Part | null): string {
  return JSON.stringify([
    project.video, project.timing,
    project.teams.map((team) => [team.id, team.stopIds, team.legs.map(({ track: _track, ...leg }) => leg)]),
    project.stops.map((stop) => [stop.id, stop.lat, stop.lng, stop.showMarker]),
    part && [part.start, part.end, part.intro, part.outro, part.lastLeg, part.team, part.focus.length],
  ]);
}

/** Seconds between the samples of a damped camera's time window. */
const DAMPING_STEP = 0.125;
/** The steadying's limit (see `calm`): seconds between the moments looked at, and how many seconds around count. */
const CALM_STEP = 0.125;
const CALM_SPAN = 1;
/** How near the edge of the frame the marker may come before the camera steadies less (1: where it would zoom out). */
const CALM_EDGE = 0.92;
/** Of a fast leg's move on into a view that stands still, how much of the part before the arrival it leaves out. */
const SETTLE_LATER = 0.4;
/** After a long one it begins at most this many seconds before the arrival: any earlier it would be there before the marker. */
const SETTLE_BEFORE = 1.2;

/** How long a meet-up stays highlighted (video seconds). */
const MEETUP_SECONDS = 2.2;

/** The ending on the last stop comes at least this near. */
const LAST_STOP_ZOOM = 10;

/** A route camera that turns with the way swings round by half a circle in 2 s at most: 135°/s, and a little more for its own bends. */
const MOST_TURN = 270;

/** Points along a flight's arc. */
const ARC_POINTS = 64;

/** A marker on terrain takes the average ground height of where it is over these seconds around. */
const MARKER_TRAIL = [-0.6, -0.45, -0.3, -0.15, 0, 0.15, 0.3, 0.45, 0.6];

/** Seconds over which the marker fades into a new leg's look. */
const MARKER_FADE = 0.5;

/** How far (frame pixels each way along the route) an arrow looks to find its heading, at least. */
const HEADING_PX = 16;
/** Seconds between the moments over which a steady arrow averages its heading. */
const COURSE_STEP = 1 / 30;

/** Seconds between two rings of a pulsing Dot. */
const PULSE_SECONDS = 2;

/** How long the "Part 2/4 · Berlin → Prague" label stays at the start of a part. */
const PART_LABEL_SECONDS = 3;

/** The title cards of a timeline (looked up by the frame, so kept per timeline). */
const cardCache = new WeakMap<object, { key: string; cards: ReturnType<typeof titleCards> }>();
function cardsFor(project: Project, timeline: Timeline) {
  const { sections, cuts, sectionTeam } = project.video;
  if (!Object.values(sections).some((section) => section.title)) return [];
  const key = JSON.stringify([sections, cuts, sectionTeam, project.video.intro]);
  const cached = cardCache.get(timeline);
  if (cached?.key === key) return cached.cards;
  const cards = titleCards(project, timeline);
  cardCache.set(timeline, { key, cards });
  return cards;
}

/**
 * One frame at `at` seconds into the video. With a `part`, `at` counts from the start of
 * that part: it has its own opening and ending, framed on its stretch of the route.
 */
export function describeFrame(project: Project, routes: Route[], paths: LatLng[][][], at: number, part: Part | null = null): FrameState {
  const { video, theme, teams, timing } = project;
  const frame = frameSize(project);
  const key = cameraKey(project, part);
  if (zoomMemo.key !== key || zoomMemo.routes !== routes) Object.assign(zoomMemo, { key, routes, zooms: new Map(), cameras: new Map(), heights: new Map(), turns: new Map(), orbits: new Map(), courses: new Map(), views: new Map() });
  const timeline = buildTimeline(project, routes, paths);
  // News of other teams: with "visit", the camera flies over for it (extra follow switches).
  const awards = timedAwards(project, timeline);
  const waitNotes = timedWaits(project, timeline);
  // Camera stops that play with this video's camera (by its own follow setting, so news visits
  // can keep out of them: the camera is away then).
  const stopList = playingStops(project, timeline);
  const followPlan = teams.length > 1 ? withVisits(video, [
    ...timeline.arrivals.filter((arrival) => teams[arrival.team].legs[arrival.leg]?.event)
      .map((arrival) => ({ at: arrival.at, team: teams[arrival.team].id, length: eventLength(arrival.hold) })),
    ...awards.filter((award) => award.note).map((award) => ({ at: award.time, team: teams[award.team].id, length: AWARD_SECONDS })),
    ...waitNotes.map((wait) => ({ at: wait.start, team: teams[wait.team].id, length: eventLength(wait.end - wait.start) })),
  ], stopList) : video;
  const duration = timeline.duration;
  // Time on the whole video's timeline, and the opening/ending share (of the part, or of the whole video).
  const timeAt = (at: number) => {
    let time = at;
    let phase = timeline.phase(at);
    if (part) {
      const length = part.end - part.start;
      time = Math.max(part.start, Math.min(part.end, part.start + at - part.intro));
      phase = {
        intro: part.intro && at < part.intro ? at / part.intro : null,
        outro: part.outro && at > part.intro + length ? Math.min(1, (at - part.intro - length) / part.outro) : null,
      };
    }
    return { time, phase };
  };
  const clockMode = timing.mode === "clock";
  /** What stays the same for every frame is worked out once. */
  const once = <T>(key: string, make: () => T): T => {
    if (!zoomMemo.views.has(key)) zoomMemo.views.set(key, make());
    return zoomMemo.views.get(key) as T;
  };
  /** The zoom under the speed limit and the way the camera faces, over time: worked out once per team. */
  const paceOf = (t: number) => once(`pace|${t}`, () => cameraPace(project, timeline, routes[t], t, frame, part && t === part.team ? part.lastLeg : null));
  /** When the run of leg `leg` sets off (whole-video time). */
  const runStart = (t: number, leg: number) => timeline.arrivals.find((arrival) => arrival.team === t && arrival.leg === legRuns(project, teams[t])[leg].last)!.at - runSeconds(project, teams[t], timeline.schedules?.[t] ?? null, leg);
  /**
   * When team `t`'s move on at the end of the run of leg `last` begins and when the next run starts, in whole-video
   * time. (Not the last leg: nothing comes after it.)
   */
  const moveOnTimes = (t: number, last: number, at: number) => once(`moves-on|${t}|${last}`, () => {
    const { at: arrive, hold } = timeline.arrivals.find((arrival) => arrival.team === t && arrival.leg === last)!;
    // The move only goes on, so its beginning can be searched for.
    let [before, during] = [runStart(t, last), at];
    for (let i = 0; i < 30; i += 1) {
      const middle = (before + during) / 2;
      if (timeline.team(t, middle).moment.blend > 0) during = middle; else before = middle;
    }
    return { start: before, end: arrive + hold + 1e-6 };
  });
  /**
   * From a fast following leg straight into a close view that stands still, there is no time to go in: the marker has
   * to stay in the picture, and until the last moment it is too far away for that. The move on then goes on into the
   * leg: from when to when it runs (whole-video time), or null where it ends with the arrival as usual.
   */
  const settling = (t: number, last: number): { start: number; begin: number; leaves: number; end: number } | null => once(`settling|${t}|${last}`, () => {
    const { legs } = teams[t];
    const route = routes[t];
    const next = legRuns(project, teams[t])[last + 1];
    const arrival = timeline.arrivals.find((item) => item.team === t && item.leg === last)!;
    const follows = (leg: number) => legMode(legs[leg], frame) === "follow";
    // (From a following camera to the next one the marker is in the picture all the time; into one, the speed limit comes in with it.)
    if (!next || legs[last].shot || !movesOnEarly(legs[last], arrival.at - runStart(t, last), arrival.hold) || follows(next.first) && (follows(last) || (frame.camera?.maxSpeed ?? 0) > 0)) return null;
    // (A part of the video opens on the view as it is.)
    if (part && ((t === part.team && part.lastLeg === last) || part.start > arrival.at - 1e-3)) return null;
    const { start, end } = moveOnTimes(t, last, arrival.at);
    const view = cameraAt(withMotion(timeline.team(t, end).moment, t, end, true), legs, route, frame);
    /** How many levels too close the view is for the marker at a time. */
    const tooClose = (time: number) => view.zoom - keepInView(view, [route.pointAt(timeline.team(t, time).moment.progress)], frame).zoom;
    // When the marker comes into the view: from then on the camera can be there.
    let [out, there] = [Math.min(start, arrival.at), arrival.at];
    for (let i = 0; i < 20; i += 1) {
      const middle = (out + there) / 2;
      if (tooClose(middle) > 0) out = middle; else there = middle;
    }
    // Not all or nothing, so a small change of the trip never changes the whole move.
    const rush = easeCurve("ease", tooClose(start) / 1.5) * (1 - easeCurve("ease", (arrival.at - there - 0.5) / 0.7));
    if (!(rush > 0)) return null;
    const travel = timeline.arrivals.find((item) => item.team === t && item.leg === next.last)!.at - end;
    return { start, begin: start + Math.max((arrival.at - start) * SETTLE_LATER, arrival.at - start - SETTLE_BEFORE) * rush, leaves: end - 2e-6, end: end + rush * Math.min(Math.max(0, MOVE_ON - arrival.hold), travel / 2) };
  });
  const steadied = (moment: Moment, t: number, at: number, seconds: number, damping: number) => {
    const half = Math.ceil(damping / DAMPING_STEP);
    moment.steady = seconds / damping;
    moment.trail = Array.from({ length: 2 * half + 1 }, (_, i) => timeline.team(t, at + (i - half) * (seconds / half)).moment.progress);
    return moment;
  };
  /**
   * How many seconds the steadying may average at a time. At a sharp bend the average is far from the marker; the
   * camera then zoomed out to keep the marker in the picture, and in again after it. Instead it averages less there.
   * Worked out on a grid, the least around counts, and that is averaged: it comes and goes slowly.
   */
  const calm = (t: number, at: number, damping: number): number => {
    const { legs } = teams[t];
    const known = once(`calm|${t}`, () => new Map<number, number>());
    const roomAt = (k: number) => {
      if (!known.has(k)) {
        const time = Math.max(0, Math.min(duration, k * CALM_STEP));
        const moment = { ...timeline.team(t, time).moment, blend: 0, zoom: paceOf(t).zoom(time), ...(turnsWithRoute(legs, frame) ? { heading: paceOf(t).heading(time) } : {}) };
        const most = paceOf(t).steady(time, damping);
        const marker = routes[t].pointAt(moment.progress);
        const share = (seconds: number) => {
          const camera = cameraAt(steadied({ ...moment }, t, time, seconds, damping), legs, routes[t], frame);
          return camera.shot ? 0 : edgeShare(camera, marker, frame);
        };
        let seconds = damping;
        if (most > 0 && legMode(legs[moment.legIndex], frame) === "follow" && share(most) > CALM_EDGE) {
          // (Where the marker's own position is near the edge, averaging less doesn't help.)
          const edge = Math.max(CALM_EDGE, share(0) + 0.05);
          let [fits, far] = [0, most];
          for (let i = 0; i < 6; i += 1) {
            const middle = (fits + far) / 2;
            if (share(middle) <= edge) fits = middle; else far = middle;
          }
          seconds = share(most) <= edge ? damping : fits;
        }
        known.set(k, seconds);
      }
      return known.get(k)!;
    };
    const around = Math.round(CALM_SPAN / CALM_STEP);
    const least = (k: number) => Math.min(...Array.from({ length: 2 * around + 1 }, (_, i) => roomAt(k + i - around)));
    let [sum, weights] = [0, 0];
    for (let k = Math.ceil((at - CALM_SPAN) / CALM_STEP); k * CALM_STEP <= at + CALM_SPAN; k += 1) {
      const weight = 1 + Math.cos((Math.PI * (k * CALM_STEP - at)) / CALM_SPAN);
      sum += least(k) * weight;
      weights += weight;
    }
    return sum / weights;
  };
  const withMotion = (moment: Moment, t: number, at: number, edge = false): Moment => {
    const { legs } = teams[t];
    const route = routes[t];
    if (!route || route.isEmpty || legs.length !== route.legStarts.length - 1) return moment;
    const damping = frame.camera?.damping ?? 0;
    if (damping > 0) {
      // Where the marker is from `damping` seconds before to after (fewer near a stop where the camera holds): the
      // camera aims at their average. Dense enough that tight bends don't alias into a slow sway (every 1/8 s).
      steadied(moment, t, at, Math.min(paceOf(t).steady(at, damping), calm(t, at, damping)), damping);
    }
    const turns = turnsWithRoute(legs, frame);
    const limited = (frame.camera?.maxSpeed ?? 0) > 0;
    moment.zoom = paceOf(t).zoom(at);
    if (turns) Object.assign(moment, { heading: paceOf(t).heading(at), turnsOn: paceOf(t).turnsOn(at), turnBegan: paceOf(t).turnBegan(at) });
    // The move on goes to the camera the next run really has when it starts, and keeps turning the way
    // it began (see `mix`): it gets the moment just before it started.
    if ((limited || turns || damping > 0) && !edge && moment.run?.next && (moment.blend > 0 || (moment.pause !== undefined && legs[moment.run.last].shot))) {
      const { start, end } = moveOnTimes(t, moment.run.last, at);
      moment.nextStart = withMotion(timeline.team(t, end).moment, t, end, true);
      if (turns && moment.blend > 0) moment.turnFrom = withMotion(timeline.team(t, start).moment, t, start, true);
    }
    if (edge || !moment.run) return moment;
    /** How far the move on is by now, and how it speeds up and slows down. */
    const shareOf = ({ begin, end }: { begin: number; end: number }, last: number) =>
      easeMoveOn(legs[last], video.camera, (at - begin) / (end - begin), end - begin);
    const ahead = moment.run.next && (moment.blend > 0 || moment.pause !== undefined) ? settling(t, moment.run.last) : null;
    if (ahead) moment.moved = shareOf(ahead, moment.run.last);
    const before = moment.run.first - 1;
    const settled = before >= 0 ? settling(t, before) : null;
    if (settled && at < settled.end) {
      const momentOf = (time: number) => withMotion(timeline.team(t, time).moment, t, time, true);
      moment.settle = { from: { ...momentOf(settled.leaves), blend: 0 }, start: momentOf(settled.start), share: shareOf(settled, before) };
    }
    return moment;
  };
  const stateAt = (t: number, time: number): TeamState & { waiting: number | null } => {
    const team = teams[t];
    const route = routes[t] ?? new Route([]);
    const { moment, waiting } = timeline.team(t, time);
    withMotion(moment, t, time);
    return { team, route, moment, waiting, point: !route.isEmpty && team.legs.length === route.legStarts.length - 1 ? route.pointAt(moment.progress) : null };
  };
  // In a part, the camera stays with the part's last leg instead of moving on to the next
  // one (which opens the next part); otherwise it would zoom there and back for the ending.
  // Its last pause belongs to the part too: a camera step there holds to the end instead of
  // moving on towards the next leg (the next part's), so the ending flies out from it.
  const forCamera = (state: TeamState, t: number): TeamState => {
    if (!part || part.lastLeg === null || t !== part.team || state.moment.legIndex < part.lastLeg) return state;
    const beyond = state.moment.legIndex > part.lastLeg;
    const held = 1 - SHOT_MOVE;
    const pause = beyond ? (teams[t].legs[part.lastLeg]?.shot ? held : undefined)
      : state.moment.pause === undefined ? undefined : Math.min(state.moment.pause, held);
    return { ...state, moment: { ...state.moment, legIndex: part.lastLeg, legT: beyond ? 1 : state.moment.legT, blend: 0, pause, ...(beyond ? { run: undefined } : {}) } };
  };
  // Opening: the whole trip (or part), then the camera flies to the first leg. Ending: back out to it.
  const ease = (t: number) => easeCurve("ease", t);
  // With every team in view, the zoom limit is averaged over the surrounding two seconds,
  // so a team starting a leg with a different zoom doesn't make the whole view lurch.
  const followsAll = (follow: string) => teams.length > 1 && !teams.some((team) => team.id === follow);
  const ways = () => (part?.focus.length ? part.ways : routes.map((route) => route.points));
  /** The trip (or the part) on the globe: which side it is on, and whether it goes around. */
  const onSphere = () => once("trip", () => (video.view === "globe" ? tripOnGlobe(ways()) : null));
  const overview = (insetBottom = 0) => fitPoints(ways().flat(), overviewFrame(frame), 14, insetBottom);
  /** A view chosen on the map. Its tilt and turn go through the video's 3D mode (flat stays flat, Tilted is 45°). */
  const chosenView = ({ center, zoom, pitch, bearing }: StartView): Camera =>
    ({ center: [center[0], center[1]], zoom, ...(video.view3d.mode === "free" ? { pitch: Math.min(MAX_PITCH, pitch), bearing } : cameraAngle(video)) });
  /** Where the opening starts: the view chosen for the video (also the first part), else the whole trip or the part. */
  const openingView = (): Camera => once("opening", () => {
    if (video.startView && !(part && part.index > 0)) return chosenView(video.startView);
    const trip = onSphere();
    if (!trip) return overview();
    const room = roomOf(video, frame, false);
    return trip.around ? facing(trip.all[0], frame, room) : globeFrame(trip, frame, room, 0);
  });
  // The distance card closes the whole video, or the last part.
  const lastPart = !part || part.index === part.count - 1;
  const showStats = video.stats && lastPart;
  /** The last stop from close by, with the tilt and turn the video ends with. */
  const lastStopView = (): Camera | null => {
    const end = part ? part.end : duration;
    const { states, target, route } = routeAt(end);
    const followed = part ? part.team : states.findIndex((state) => state.team.id === target.to);
    const latest = timeline.arrivals.reduce((last, arrival) => (arrival.at > last.at ? arrival : last), { at: -1, team: 0 }).team;
    const point = states[followed < 0 ? latest : followed]?.point;
    return point ? { center: [point[0], point[1]], zoom: Math.max(route.zoom, LAST_STOP_ZOOM), pitch: route.pitch, bearing: route.bearing } : null;
  };
  /**
   * What the ending flies out to, and whether the globe turns there (1: to the east, −1: to the west, 0: it stands still).
   * A chosen view closes the whole video, so only the last part ends on it; each part ends on its own last stop.
   */
  const endingView = (): { view: Camera; spin: 1 | -1 | 0 } => once("ending", () => {
    if (video.endShows === "view" && video.endView && lastPart) return { view: chosenView(video.endView), spin: 0 };
    const stop = video.endShows === "stop" ? lastStopView() : null;
    if (stop) return { view: stop, spin: 0 };
    // The lower part of the frame stays free for the distance card.
    const inset = showStats ? 0.24 : 0;
    const trip = onSphere();
    if (!trip) return { view: overview(inset), spin: 0 };
    const room = roomOf(video, frame, showStats);
    const turns = endingTurns(project, part?.ways);
    return turns || trip.around ? { view: wholeGlobe(trip.whole, frame, room), spin: turns ? trip.direction : 0 } : { view: globeFrame(trip, frame, room, inset), spin: 0 };
  });
  /** Share of the ending in which the camera flies out (less of it when the globe turns after that). */
  const flyOut = () => (endingView().spin ? turnTimes(video.outroMove).out : Math.max(0.2, video.outroMove));
  /** The camera `share` into the ending, which begins at `trip`. */
  const endingAt = (trip: Camera, share: number, at: number): Camera => {
    // (`outroWay` asks for the camera where the ending begins: there, rounding aside, nothing has moved.)
    if (!(share > 1e-9)) return trip;
    const { spin } = endingView();
    const { turn, east, out, round } = outroWay(at, share);
    const camera = mix(trip, out, easeCurve(video.camera.curve, share / flyOut()), frame, turn, east);
    if (!spin) return camera;
    // The globe turns on its own axis: only the longitude goes on, so its size and its height in the frame stay.
    const { from, to } = turnTimes(video.outroMove);
    return { ...camera, center: [camera.center[0], normalizeLongitude(camera.center[1] + spin * round * turned((share - from) / (to - from)))] };
  };
  /** The route camera at `time` (whole video): who it follows and where every team is then, before camera stops. */
  const routeAt = (time: number) => {
    const states = teams.map((_, t) => stateAt(t, time));
    const following = (follow: string) => {
      let zoomLimit: number | undefined;
      if (followsAll(follow)) {
        const samples = [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1].map((offset) => {
          // Within a part, only its own window counts.
          const at = Math.max(part ? part.start : 0, Math.min(part ? part.end : duration, time + offset));
          return teamsZoomLimit(teams.map((_, t) => forCamera(stateAt(t, at), t)), frame);
        }).filter(Number.isFinite);
        if (samples.length) zoomLimit = samples.reduce((sum, zoom) => sum + zoom, 0) / samples.length;
      }
      return sceneCamera(states.map(forCamera), follow, frame, zoomLimit);
    };
    // Who the camera follows can change during the video: it flies over to the new team.
    const target = followAt(followPlan, time, video.camera.curve);
    const blends = followBlends(followPlan, time, video.camera.curve);
    const route = blends.steps.reduce((from, step) => mix(from, following(step.to), step.blend, frame, switchTurn(step)), following(blends.base));
    return { states, following, target, route };
  };
  /** A camera stop's fixed view; its tilt and turn go through the video's 3D mode (flat stays flat). */
  const placeView = (view: StopView): Camera => stopPlaceCamera(video, view);
  /**
   * Camera stops on top of the route camera at `time` (whole video), in the order they start
   * (up to `until`): each flies from the camera as it is to its view, stays, and flies back to
   * the camera below it, which is the live route camera, so coming back never jumps. A stop that
   * starts while another is on starts from where the camera is then. A zoom on the marker zooms
   * about the marker's place on screen, so the marker stays put. `away`: how far the camera has
   * gone to a place (for the plane's height).
   */
  const applyStops = (route: Camera, time: number, states: TeamState[], until?: TimedStop) => {
    let camera = route;
    let away = 0;
    for (const stop of stopList) {
      if (stop === until || stop.start > time) break;
      if (time >= stop.end) continue;
      const local = time - stop.start;
      const holdEnd = stop.flyIn + stop.hold;
      const curve = curveOf(stop);
      // (A circle turns on its way back too: it never stops at full speed.)
      const eased = (t: number, seconds: number) => (stop.view.look === "stop" ? softEase(curve, t, seconds) : easeCurve(curve, t));
      const share = local < stop.flyIn ? eased(local / stop.flyIn, stop.flyIn) : local < holdEnd ? 1 : 1 - eased((local - holdEnd) / stop.flyOut, stop.flyOut);
      if (stop.view.look === "marker") {
        const point = states[stop.team]?.point;
        if (point) camera = zoomAbout(camera, point, (stop.view.zoomBy ?? 0) * share, frame);
        continue;
      }
      // A place's view, or circling the stop (its bearing worked out over the hold, never blended).
      const orbit = stop.view.look === "stop" ? orbitAt(stop) : null;
      if (stop.view.look === "stop" && !orbit) continue;
      const viewIn = orbit ? orbit(0) : placeView(stop.view);
      camera = local < stop.flyIn ? mix(camera, viewIn, share, frame, stopTurn(stop, "in"))
        : local < holdEnd ? (orbit ? orbit(local - stop.flyIn) : viewIn)
        : orbit ? orbitBack(stop, camera, share, (local - holdEnd) / stop.flyOut)
        : mix(viewIn, camera, 1 - share, frame, stopTurn(stop, "out"));
      away = Math.max(away, share);
    }
    return { camera, away };
  };
  /** How a stop's camera speeds up and slows down: a circle's own curve, else the leg's. */
  const curveOf = (stop: TimedStop) => (stop.view.look === "stop" ? stop.view.curve : undefined) ?? cameraCurve(teams[stop.team]?.legs[stop.leg], video.camera);
  /** The camera under a stop when it starts (whole-video time): the route camera with the stops before it. */
  const beneath = (stop: TimedStop, time: number) => {
    const here = routeAt(time);
    return applyStops(here.route, time, here.states, stop).camera;
  };
  /**
   * Circling the stop: the camera as it is when the stop starts, turned about where the marker is
   * then (the stop it arrived at, on arrival), so the marker keeps its place on screen (the marker
   * offset too) and the flight there barely moves; `seconds` into the hold the bearing has run by the turn from
   * there (`orbitBearing`; a flat video pushes in instead), zoomed by `zoomBy` about the same point.
   * Worked out once per change.
   */
  const orbitAt = (stop: TimedStop): ((seconds: number) => Camera) | null => {
    const key = stop.id;
    if (!zoomMemo.orbits.has(key)) {
      zoomMemo.orbits.set(key, undefined);
      const route = routes[stop.team];
      const team = teams[stop.team];
      let start: { camera: Camera; point: LatLng } | undefined;
      if (route && !route.isEmpty && team && team.legs.length === route.legStarts.length - 1) {
        const before = beneath(stop, stop.start);
        const point = route.pointAt(timeline.team(stop.team, stop.start).moment.progress);
        start = { camera: { center: before.center, zoom: before.zoom, pitch: before.pitch, bearing: before.bearing, shot: true }, point: [point[0], point[1]] };
      }
      zoomMemo.orbits.set(key, start);
    }
    const start = zoomMemo.orbits.get(key);
    if (!start) return null;
    const { turn, push, seconds: length } = orbitMotion(video.view3d.mode, stop.view, stop.hold);
    const { camera, point } = start;
    const curve = curveOf(stop);
    return (seconds: number) => {
      const s = length > 0 ? seconds / length : 1;
      const turned = turnAbout(camera, point, orbitBearing(0, turn, s, curve, length), frame);
      return { ...zoomAbout(turned, point, Math.min(18, camera.zoom + (stop.view.zoomBy ?? 0) + push * softEase(curve, s, length)) - camera.zoom, frame), shot: true };
    };
  };
  /**
   * The way back from a circle, `share` (1..0) of it left, to the live route camera (`to`). It turns to the bearing the
   * route camera has when it gets there: that camera may turn with the route or move on to the next leg meanwhile, and
   * going after it added both turns up. It ends at the speed the route camera turns at then (`onwards`), so it doesn't
   * stop and set off again. Both cameras are turned about where the marker is on screen (`seat`: its place when the
   * camera is back), so it stays there (not when the route camera shows something else, with the marker out of the picture).
   */
  const orbitBack = (stop: TimedStop, to: Camera, share: number, passed: number): Camera => {
    const from = orbitAt(stop)!(stop.hold);
    const { turn, onwards, seat } = once(`orbit-back|${stop.id}`, () => {
      const begin = beneath(stop, stop.start + stop.flyIn + stop.hold);
      const end = beneath(stop, stop.end);
      const seen = (camera: Camera, time: number) => {
        const at = project2d(camera, routes[stop.team].pointAt(timeline.team(stop.team, time).moment.progress), frame);
        return at !== null && Math.abs(at[0]) < frame.width / 2 && Math.abs(at[1]) < frame.height / 2 ? at : null;
      };
      const there = seen(end, stop.end);
      // Its speed just after that. (Taken twice, the lower counts: a cut to another view in one of them is no turn.)
      const [soon, later] = [0.02, 0.04].map((after) => beneath(stop, stop.end + after).bearing);
      const onwards = [turnBetween(end.bearing, soon) / 0.02, turnBetween(soon, later) / 0.02].reduce((a, b) => (Math.abs(b) < Math.abs(a) ? b : a));
      return {
        // (Half a circle back can go either way: the way the route camera turns by then, else the circle's.)
        turn: orbitTurnBack(from.bearing, end.bearing, Math.abs(onwards) > 45 ? onwards : orbitMotion(video.view3d.mode, stop.view, stop.hold).turn),
        onwards: Math.max(-MOST_TURN, Math.min(MOST_TURN, onwards)),
        seat: seen(begin, stop.start + stop.flyIn + stop.hold) && there,
      };
    });
    // (A cubic that changes neither where the turn begins and ends nor how it begins, only its speed at the end.)
    const bearing = from.bearing + turn * (1 - share) + onwards * stop.flyOut * passed * passed * (passed - 1);
    if (!seat) return { ...mix(from, to, 1 - share, frame), bearing };
    return mix(turnAbout(from, zoomMemo.orbits.get(stop.id)!.point, bearing - from.bearing, frame), turnAbout(to, unproject(to, seat, frame), bearing - to.bearing, frame), 1 - share, frame, 0);
  };
  /** The view a stop's flight there goes to. */
  const orbitOr = (stop: TimedStop) => (stop.view.look === "stop" && orbitAt(stop)?.(0)) || placeView(stop.view);
  /**
   * A camera stop's flight keeps turning the way it began: the turn is taken once, in whole-video
   * time (a part may start in the middle of a stop), from the cameras where the flight starts.
   */
  const stopTurn = (stop: TimedStop, which: "in" | "out"): number | undefined => {
    const key = `stop|${which}|${stop.id}`;
    if (!zoomMemo.turns.has(key)) {
      zoomMemo.turns.set(key, undefined);
      const start = which === "in" ? stop.start : stop.start + stop.flyIn + stop.hold;
      const before = beneath(stop, start);
      const view = orbitOr(stop);
      zoomMemo.turns.set(key, which === "in" ? turnBetween(before.bearing, view.bearing) : turnBetween(view.bearing, before.bearing));
    }
    return zoomMemo.turns.get(key);
  };
  /** The camera at `at` (video or part time), with where every team is then. */
  const cameraFor = (at: number) => {
    const { time, phase } = timeAt(at);
    const { states, following, target, route } = routeAt(time);
    // Camera stops come before the opening and ending: a part that starts during one opens into it.
    const { camera: tripCamera, away } = stopList.length ? applyStops(route, time, states) : { camera: route, away: 0 };
    // The opening holds the overview for its first share (`introHold`), then flies in; the ending
    // flies out in its first share (`outroMove`), then holds.
    const hold = Math.min(0.8, video.introHold);
    const camera = phase.intro !== null ? mix(openingView(), tripCamera, easeCurve(video.camera.curve, (phase.intro - hold) / (1 - hold)), frame, introTurn(at))
      : phase.outro !== null ? endingAt(tripCamera, phase.outro, at)
      : tripCamera;
    return { time, phase, states, target, route, trip: tripCamera, away, following, camera: { ...camera, zoom: wholeZoom(camera.zoom) } };
  };
  // A blend keeps turning the way it began (see `mix`): the turn is taken from the cameras at
  // the blend's start. Times strictly decrease, so asking for an earlier camera always ends.
  const atOf = (time: number) => (part ? time - part.start + part.intro : time);
  const turns = new Map<string, number | undefined>();
  const switchTurn = (step: { to: string; at: number }) => {
    const key = `${step.at}|${step.to}`;
    if (!turns.has(key)) {
      // At its own start the switch hasn't moved the camera yet (blend 0): no turn needed there.
      turns.set(key, undefined);
      const start = cameraFor(atOf(step.at));
      turns.set(key, turnBetween(start.route.bearing, start.following(step.to).bearing));
    }
    return turns.get(key);
  };
  // The opening's turn is taken once, from the cameras where the fly-in starts (like the ending's):
  // the chase view's heading already changes during the opening, so it can't depend on the frame asked first.
  const introTurn = (at: number) => {
    const length = part ? part.intro : video.intro;
    if (!(length > 0) || !(at >= 0)) return undefined;
    if (!turns.has("intro")) {
      turns.set("intro", undefined);
      turns.set("intro", turnBetween(openingView().bearing, cameraFor(Math.min(0.8, video.introHold) * length).trip.bearing));
    }
    return turns.get("intro");
  };
  /**
   * The ending's turn of the camera, how far east it flies out and to where, and how far the globe turns after that.
   * The camera never goes back and forth: when the side the ending stops on lies behind (after a trip that ends
   * elsewhere), it flies straight up and the turn itself ends there, so it is that much shorter than a full one.
   */
  const outroWay = (at: number, share: number) => once("outro", () => {
    const { view, spin } = endingView();
    const { trip } = cameraFor(at - share * (part ? part.outro : endingSeconds(project)));
    const east = wrappedLongitudeDelta(trip.center[1], view.center[1]);
    const behind = Math.max(0, -east * spin);
    return {
      turn: turnBetween(trip.bearing, view.bearing), east: behind ? 0 : east, round: 360 - behind,
      out: behind ? { ...view, center: [view.center[0], trip.center[1]] as LatLng } : view,
    };
  });
  let heightsMissing = false;
  let heightsFailed = false;
  const groundAt = (point: LatLng) => {
    const height = heightAt(point);
    if (height === null && heightFailed(point)) heightsFailed = true;
    return height;
  };
  // 3D: planes fly in an arc as high as a share of the flight's length (Map style → 3D view).
  const arcShare = video.view3d.mode !== "2d" && video.layers !== "overlay" ? video.view3d.arc : 0;
  const drawnHeight = terrainOn(video) && !groundOnly(video.layers) ? video.view3d.exaggeration : 0;
  const onGlobe = video.view === "globe";
  const flights = new Map<string, ReturnType<typeof flightOf>>();
  const flightArc = (t: number, legIndex: number) => {
    const key = `${t}|${legIndex}`;
    if (!flights.has(key)) flights.set(key, flightOf(t, legIndex));
    return flights.get(key)!;
  };
  const flightOf = (t: number, legIndex: number) => {
    const route = routes[t];
    const from = route?.legStarts[legIndex];
    const to = route?.legStarts[legIndex + 1];
    if (!arcShare || from === undefined || to === undefined || !(to > from) || teams[t].legs[legIndex]?.mode !== "flight") return null;
    // Evenly spaced along the leg, so the arc is a smooth curve on screen.
    const points = Array.from({ length: ARC_POINTS + 1 }, (_, i) => route.pointAt(from + ((to - from) * i) / ARC_POINTS));
    const ground = (point: LatLng) => {
      if (!drawnHeight) return 0;
      const height = groundAt(point);
      if (height === undefined) heightsMissing = true;
      return (height ?? 0) * drawnHeight;
    };
    const [start, end] = [ground(points[0]), ground(points[points.length - 1])];
    const top = arcShare * pathKm(points) * 1000;
    const up = (share: number) => top * Math.sin(Math.PI * Math.max(0, Math.min(1, share)));
    return { from, to, points, lift: up, height: (share: number) => start + (end - start) * share + up(share) };
  };
  /** How high a team's marker flies above the line between its airports (metres as drawn), and its height. */
  const flying = (state: TeamState) => {
    const t = teams.indexOf(state.team);
    const arc = flightArc(t, state.moment.legIndex);
    if (!arc) return null;
    const share = (state.moment.progress - arc.from) / (arc.to - arc.from);
    return { lift: arc.lift(share), height: arc.height(share) };
  };
  /** The camera rises with the plane it follows (metres as drawn), so the marker stays where the camera keeps it. */
  const liftAt = ({ time, phase, states, away }: ReturnType<typeof cameraFor>) => {
    if (!arcShare || phase.intro !== null || phase.outro !== null) return 0;
    const liftOf = (follow: string) => {
      const state = states.find((candidate) => candidate.team.id === follow) ?? (teams.length === 1 ? states[0] : undefined);
      if (!state) return 0;
      const seen = forCamera(state, teams.indexOf(state.team));
      // A view of the whole leg or a fixed one stands still on the globe, where rising makes the planet smaller.
      const leg = state.team.legs[seen.moment.legIndex];
      if (onGlobe && leg && legMode(leg, frame) !== "follow") return 0;
      return flying(seen)?.lift ?? 0;
    };
    const blends = followBlends(followPlan, time, video.camera.curve);
    // At a camera stop that looks at a place, the camera comes down from the plane's height.
    return blends.steps.reduce((from, step) => (1 - step.blend) * from + step.blend * liftOf(step.to), liftOf(blends.base)) * (1 - away);
  };
  const now = cameraFor(at);
  const { time, phase, states, target, camera } = now;
  const lift = liftAt(now);
  /** The camera as the map gets it: on the globe a higher camera sees the ground from another zoom. */
  const seen = onGlobe ? raisedOnGlobe(camera, frame, lift) : camera;
  const follow = target.blend < 0.5 ? target.from : target.to;
  const waitingByTeam = new Map(states.map((state) => [state.team, state.waiting]));
  const travelled = new Map<string, number>();
  states.forEach(({ team, moment }) => team.legs.forEach((_, i) => {
    const share = i < moment.legIndex ? 1 : i > moment.legIndex ? 0 : moment.legT;
    const key = legKey(team, i);
    travelled.set(key, Math.max(travelled.get(key) ?? 0, share));
  }));
  const length = part ? partDuration(project, part) : duration;
  const cameraAtStep = (time: number) => {
    const step = Math.round(time * 100);
    let camera = zoomMemo.cameras.get(step);
    if (!camera) {
      const then = cameraFor(Math.max(0, Math.min(length, time)));
      camera = onGlobe ? raisedOnGlobe(then.camera, frame, liftAt(then)) : then.camera;
      zoomMemo.cameras.set(step, camera);
    }
    return camera;
  };
  // The map's look: whatever the camera follows, in the whole video's time. A part's ending holds that time.
  const looks = videoLooks(project);
  const lookSteps = lookPlan(project, timeline, followPlan);
  const partEnd = part ? part.intro + part.end - part.start : 0;
  const look = looks.length < 2 ? null : part
    ? looksAt(project, lookSteps, Math.max(0, Math.min(part.end, part.start + at - part.intro)), part.outro ? at - partEnd : -Infinity, Math.max(0, at - partEnd))
    : looksAt(project, lookSteps, at, at - (duration - endingSeconds(project)));
  const glows = looks.map(({ theme: { effects } }) => effects.glow);
  const levels = levelFades(seen.zoom, (step) => {
    let zoom = zoomMemo.zooms.get(step);
    if (zoom === undefined) {
      zoom = cameraAtStep(step * LEVEL_GRID).zoom;
      zoomMemo.zooms.set(step, zoom);
    }
    return zoom;
  }, at);
  // On terrain the camera's height is smoothed over time (Map style → 3D view), instead of
  // jumping with the ground under the frame's middle.
  const smoothing = terrainOn(video) && !groundOnly(video.layers) ? video.view3d.smoothing : 0;
  if (smoothing > 0) {
    const result = smoothHeight(camera, frame, video.view3d.exaggeration, smoothing, at, (step) => {
      if (zoomMemo.heights.has(step)) return zoomMemo.heights.get(step);
      const { center } = cameraAtStep(step * HEIGHT_GRID);
      const height = groundAt(center);
      // A height that failed to load isn't kept: it may be asked for again.
      if (height !== undefined && (height !== null || !heightFailed(center))) zoomMemo.heights.set(step, height);
      return height;
    }, groundAt);
    if (result.missing) heightsMissing = true;
    if (result.elevation !== undefined) camera.elevation = result.elevation;
  }
  if (lift > 0) camera.elevation = (camera.elevation ?? 0) + lift / (drawnHeight || 1);
  const arcs: FlightArc[] = [];
  if (arcShare && video.layers !== "overlay") {
    const drawn = new Set<string>();
    const aheadOpacity = { show: 1, faint: 0.35, hide: 0 }[video.routeAhead];
    teams.forEach((team, t) => team.legs.forEach((leg, i) => {
      const key = legKey(team, i);
      if (drawn.has(key)) return;
      drawn.add(key);
      const arc = flightArc(t, i);
      if (!arc) return;
      const length = arc.points.length - 1;
      const shares = arc.points.map((_, j) => j / Math.max(1, length));
      arcs.push({ points: arc.points, heights: shares.map(arc.height), color: leg.color, width: leg.width, line: leg.line, travelled: travelled.get(key) ?? 0, ahead: aheadOpacity });
    }));
  }
  /**
   * Which way team `t`'s marker faces at `when`: a compass bearing, and how steeply it climbs (its
   * height over the ground covered; a plane in its arc on the globe). It is the chord of its route
   * across `HEADING_PX` screen pixels each way, or as far as it usually gets in `seconds`, within
   * its run. It depends only on where the marker is, so it holds still while the marker waits.
   * Null if the route goes nowhere.
   */
  const courseAt = (t: number, when: number, seconds?: number): Course | null => {
    const route = routes[t];
    const { legs } = teams[t];
    let { legIndex, progress } = timeline.team(t, when).moment;
    // In a part, the marker stays as it arrived: the next leg belongs to the next part.
    if (part && part.lastLeg !== null && t === part.team && legIndex > part.lastLeg) {
      legIndex = part.lastLeg;
      progress = route.legStarts[legIndex + 1];
    }
    const { first, last } = legRuns(project, teams[t]).find((run) => run.first <= legIndex && legIndex <= run.last) ?? { first: legIndex, last: legIndex };
    const from = route.legStarts[first] ?? 0;
    const to = route.legStarts[last + 1] ?? 1;
    let reach = Math.max(HEADING_PX, video.traveler.smooth) * route.progressPerPixel(progress, camera.zoom);
    if (seconds !== undefined) {
      const times = timeline.schedules?.[t];
      const taken = times
        ? (timeline.videoAt(times[last].arrive) ?? 0) - (timeline.videoAt(times[first].depart) ?? 0)
        : legs.slice(first, last + 1).reduce((sum, leg) => sum + leg.duration, 0);
      // On a leg to the same place, a few hundred metres.
      reach = (to - from) * Math.min(1, seconds / Math.max(taken, 1e-6)) || HEADING_PX * route.progressPerPixel(progress, 12);
    }
    /** A plane's height at a place on its route. */
    const heightAt = (place: number) => {
      const arc = onGlobe && arcShare ? flightArc(t, legIndex) : null;
      return arc ? arc.height((place - arc.from) / (arc.to - arc.from)) : 0;
    };
    const bearing = (start: number, end: number): Course | null => {
      const a = route.pointAt(Math.max(0, start));
      const b = route.pointAt(Math.min(1, end));
      // The short way round: across the date line the plain difference points back round the world.
      const east = wrappedLongitudeDelta(a[1], b[1]) * Math.cos((route.pointAt(progress)[0] * Math.PI) / 180);
      const north = b[0] - a[0];
      if (!east && !north) return null;
      return { bearing: (Math.atan2(east, north) * 180) / Math.PI, climb: (heightAt(end) - heightAt(start)) / (pathKm([a, b]) * 1000) || 0 };
    };
    // On a leg to the same place it faces as it came, or as it will go.
    return bearing(Math.max(from, progress - reach), Math.min(to, progress + reach)) ?? bearing(progress - reach, progress) ?? bearing(progress, progress + reach);
  };
  /**
   * Which way team `t`'s marker points, on the frame's moment: the average of where it faces
   * over `traveler.steady` seconds before and after, so an arrow follows the turns of the way but
   * doesn't swing with every bend, and turns at a stop instead of jumping. The samples lie on
   * fixed times and don't depend on the camera, so every frame adds up the same turns, also
   * right round (a U-turn, a loop).
   */
  const steadyCourse = (t: number): Course | null => {
    const span = video.traveler.steady;
    if (!(span > 0)) return courseAt(t, time);
    const [first, last] = part ? [part.start, part.end] : [0, duration];
    let course: number | null = null;
    let sum = 0;
    let climb = 0;
    let weights = 0;
    for (let k = Math.ceil((time - span) / COURSE_STEP); k * COURSE_STEP <= time + span; k += 1) {
      const memo = `${t}|${k}`;
      if (!zoomMemo.courses.has(memo)) zoomMemo.courses.set(memo, courseAt(t, Math.max(first, Math.min(last, k * COURSE_STEP)), span));
      const next = zoomMemo.courses.get(memo) ?? null;
      if (next === null) return null;
      course = course === null ? next.bearing : course + turnBetween(course, next.bearing);
      const weight = 0.5 + 0.5 * Math.cos((Math.PI * (k * COURSE_STEP - time)) / span);
      sum += course * weight;
      climb += next.climb * weight;
      weights += weight;
    }
    return { bearing: sum / weights, climb: climb / weights };
  };
  /** Where a place appears, `height` metres up on the globe (a plane there flies over a curved surface). */
  const globe = onGlobe ? globeView(seen, frame) : null;
  const onFrame = (point: LatLng, height: number): [number, number] | null => {
    if (!globe) return project2d(camera, point, frame);
    const place = globe(point, height);
    return place && [place.x, place.y];
  };
  /** The direction on screen (degrees clockwise from up) in which team `t`'s marker at `here` travels. */
  const screenHeading = (t: number, here: LatLng, height = 0) => {
    const course = steadyCourse(t);
    if (course === null) return 0;
    // About a pixel on.
    const step = 360 / (512 * 2 ** camera.zoom);
    const radians = (course.bearing * Math.PI) / 180;
    const ahead: LatLng = [here[0] + Math.cos(radians) * step * Math.cos((here[0] * Math.PI) / 180), here[1] + Math.sin(radians) * step];
    const p = onFrame(here, height);
    const q = onFrame(ahead, height + course.climb * pathKm([here, ahead]) * 1000);
    if (p && q && (p[0] !== q[0] || p[1] !== q[1])) return (Math.atan2(q[0] - p[0], p[1] - q[1]) * 180) / Math.PI;
    // Behind the camera: the compass direction, turned by the camera.
    return course.bearing - camera.bearing;
  };
  const quiet = phase.intro !== null || phase.outro !== null;
  const moving = states.filter((state) => state.point);
  const marks = video.traveler.show
    ? moving.map(({ team, moment, point }) => {
      const t = teams.indexOf(team);
      // In a part, the marker keeps its last leg's look: the part ends as it leaves the stop.
      const legIndex = part && part.lastLeg !== null && t === part.team ? Math.min(moment.legIndex, part.lastLeg) : moment.legIndex;
      const leg = team.legs[legIndex];
      // With several teams the marker ring shows the team color, so teams stay recognisable on shared legs.
      const waiting = clockMode && timing.showWaiting ? waitingByTeam.get(team) : null;
      // The marker shows the team's picture, else its own text, else the leg's emoji. With its
      // own marker, a small badge can show the travel mode.
      // Rounds off the corners of the marker's path (S-curves, hairpins) within the run it is on,
      // so it still starts and stops exactly on the stops; planes keep their straight line.
      const air = flying({ team, route: routes[t], moment, point });
      const round = video.traveler.smooth;
      const run = moment.run ?? { first: moment.legIndex, last: moment.legIndex };
      const runFrom = routes[t].legStarts[run.first];
      const runTo = routes[t].legStarts[run.last + 1];
      const path = round > 0 && !air && runFrom !== undefined && runTo !== undefined
        ? routes[t].smoothedPointAt(moment.progress, camera.zoom, round, runFrom, runTo)
        : point!;
      const shapeOf = (l: typeof leg) => markerSettings(video, l, team);
      const previous = legIndex > 0 && legIndex === moment.legIndex ? team.legs[legIndex - 1] : undefined;
      // An arrow points the way the marker travels on screen (part of its icon, so the same
      // heading for the look before keeps a turn from fading as a new look).
      const heading = shapeOf(leg).shape === "arrow" || (previous && shapeOf(previous).shape === "arrow")
        ? screenHeading(t, path, air?.height) : 0;
      const look = (l: typeof leg) => markerLook(team, l, teams.length > 1, { ...shapeOf(l), heading });
      const now = look(leg);
      // A new leg's look (e.g. 🚆 → ✈️) fades in over the first half second instead of switching.
      const before = previous ? look(previous) : null;
      const changes = before && (before.icon !== now.icon || before.color !== now.color || before.mode !== now.mode || before.style !== now.style);
      const fade = changes && moment.elapsed !== undefined ? Math.min(1, Math.max(0, moment.elapsed / MARKER_FADE)) : 1;
      // On terrain, the marker's height is smoothed along its way (the ground under a road is
      // bumpy at close zoom); a plane flies its arc instead (see `air`).
      const trail = !air && drawnHeight ? MARKER_TRAIL.map((offset) => {
        const near = timeline.team(t, Math.max(0, Math.min(duration, time + offset))).moment.progress;
        return routes[t].pointAt(near);
      }) : undefined;
      // A Dot sends out a ring every two seconds (from the video's time, so every frame agrees).
      const dots = [{ look: now, dot: shapeOf(leg).shape === "dot", share: fade }, ...(fade < 1 ? [{ look: before!, dot: shapeOf(previous!).shape === "dot", share: 1 - fade }] : [])].filter(({ dot }) => dot);
      return {
        point: path, ...now,
        ...(air ? { altitude: air.height } : {}),
        ...(trail ? { trail } : {}),
        ...(fade < 1 ? { from: before!, fade } : {}),
        badge: waiting && waiting >= 1 ? `⏸ ${formatWait(waiting)}` : "",
        overlap: leg.overlap,
        shadow: video.traveler.shadow ? video.traveler.shadowOpacity : 0,
        perspective: video.traveler.perspective,
        ...(video.traveler.pulse && dots.length ? { pulse: { phase: (((at % PULSE_SECONDS) + PULSE_SECONDS) % PULSE_SECONDS) / PULSE_SECONDS, color: dots[0].look.color, strength: dots.reduce((sum, { share }) => sum + share, 0) } } : {}),
      };
    })
    : [];

  // Caption: the followed team's leg; with several teams in view, a small legend instead.
  const followed = moving.length === 1 ? moving[0] : moving.find((state) => state.team.id === follow);
  let caption: OverlayInfo["caption"] = null;
  if (video.legCaption && followed && !quiet) {
    const t = teams.indexOf(followed.team);
    // In a part, the caption stays with the part's last leg, like the camera: the next leg
    // belongs to the next part.
    const index = forCamera(followed, t).moment.legIndex;
    const leg = followed.team.legs[index];
    // Legs joined at bend points are one leg to the viewer: from its first stop to its last.
    const run = index === followed.moment.legIndex ? followed.moment.run : legRuns(project, followed.team).find((r) => r.first <= index && index <= r.last);
    const [from, to] = run ? [stopById(project, followed.team.stopIds[run.first]), stopById(project, followed.team.stopIds[run.last + 1])] : legEnds(project, t, index);
    // A team with its own marker shows it here too, so the caption matches the map.
    if (leg && from && to) caption = { icon: leg.icon, text: `${from.name} → ${to.name}`, color: leg.color, ...(hasOwnMarker(followed.team) ? { marker: markerName(markerLook(followed.team, leg, teams.length > 1, markerSettings(video, leg, followed.team))) } : {}) };
  }
  const legend = video.legCaption && !followed && !quiet && moving.length > 1
    ? moving.map(({ team, moment }) => {
      const leg = team.legs[moment.legIndex];
      return { icon: leg.icon, text: team.name, color: team.color, marker: markerName(markerLook(team, leg, true, markerSettings(video, leg, team))) };
    })
    : null;

  // Meet-ups: a ring that grows around the stop and a short note at the top.
  const pulses: GeoJSON.Feature[] = [];
  let toast: OverlayInfo["toast"] = null;
  if (clockMode && timing.showMeetups) {
    for (const meetUp of timeline.meetUps) {
      const age = time - meetUp.at;
      if (age < 0 || age > MEETUP_SECONDS) continue;
      const stop = stopById(project, meetUp.stopId);
      if (!stop) continue;
      const share = age / MEETUP_SECONDS;
      pulses.push({
        type: "Feature",
        properties: { radius: 14 + 46 * share, opacity: 1 - share, color: meetUp.teams[1].color },
        geometry: { type: "Point", coordinates: [stop.lng, stop.lat] },
      });
      toast = { icon: "🤝", text: `${meetUp.teams[0].name} meets ${meetUp.teams[1].name} · ${stop.name}`, opacity: Math.min(1, (1 - share) * 2.5) };
    }
  }
  const clock = clockMode && timing.showClock ? timeline.clockAt(time) : null;
  // A section's title card takes over from the part chip: the chip fades out as the card fades in.
  const title = titleCardAt(cardsFor(project, timeline), time);
  if ((title?.opacity ?? 0) < 1 && part && part.count > 1 && video.partLabel && !toast && at < PART_LABEL_SECONDS) {
    toast = { icon: "🎬", text: `Part ${part.index + 1}/${part.count} · ${partTitle(part)}`, opacity: Math.min(1, at / 0.3, (PART_LABEL_SECONDS - at) / 0.4) * (1 - (title?.opacity ?? 0)) };
  }

  // Ending card: distance (shared stretches once) and stops, split by travel mode.
  let stats: OverlayInfo["stats"] = null;
  if (phase.outro !== null && showStats) {
    const byMode = new Map<string, number>();
    const seen = new Set<string>();
    teams.forEach((team, t) => team.legs.forEach((leg, i) => {
      const key = legKey(team, i);
      if (seen.has(key)) return;
      seen.add(key);
      const by = leg.activity ?? leg.mode;
      byMode.set(by, (byMode.get(by) ?? 0) + pathKm(paths[t]?.[i] ?? []));
    }));
    const total = [...byMode.values()].reduce((sum, km) => sum + km, 0);
    const flown = endingView().spin ? flyOut() : video.outroMove;
    // Fades in during the second half of the flight out; later where it stands below the globe, which shrinks above it.
    const from = endingView().view.shift === undefined ? 0.5 : 0.75;
    const km = (value: number) => `${Math.round(value).toLocaleString("en")} km`;
    const stops = project.stops.filter((stop) => stop.showMarker).length;
    const modes = [...byMode.entries()].filter(([, value]) => value >= 1).sort((a, b) => b[1] - a[1]);
    stats = {
      big: km(total),
      small: [
        `${stops} stop${stops === 1 ? "" : "s"}`,
        // With one travel mode the split would only repeat the total; show its icon instead.
        ...(modes.length > 1
          ? modes.slice(0, 4).map(([mode, value]) => `${MODES[mode as keyof typeof MODES].icon} ${km(value)}`)
          : modes.filter(([mode]) => mode !== "gpx").map(([mode]) => `by ${MODES[mode as keyof typeof MODES].label.toLowerCase()} ${MODES[mode as keyof typeof MODES].icon}`)),
      ].join("  ·  "),
      opacity: ease((phase.outro - flown * from) / (flown * (1 - from))),
    };
  }

  // News belongs to the team on screen: the one followed, or one whose marker is in the frame.
  // Other teams' photos stay hidden and their events show as a short note ("all": everything shows).
  const onScreen = (t: number) => {
    if (video.news === "all" || teams.length < 2 || follow === "all" || teams[t].id === follow) return true;
    const point = states[t]?.point;
    const at = point && project2d(camera, point, frame);
    return Boolean(at && Math.abs(at[0]) < frame.width * 0.45 && Math.abs(at[1]) < frame.height * 0.45);
  };
  const elsewhere = (t: number, text: string) => (onScreen(t) ? text : `Meanwhile · ${teams[t].name}: ${text}`);

  // Arrival photos: after a marker reaches a stop, its photos show one after another, each for
  // a few seconds, stretched over the whole pause if that is longer. Bend points show none.
  let photo: OverlayInfo["photo"] = null;
  // Those to decode by now, also of a team that only comes into the picture: showing, or starting soon.
  const near: string[] = [];
  // The first stop has no arrival: its photos end with the opening, while everyone waits there.
  const departures = teams.some((team) => team.legs.length) ? teams.map((team, t) => {
    const count = stopById(project, team.stopIds[0])?.photos.length ?? 0;
    return { at: Math.max(0, video.intro - photosLength(video.photoSeconds, count, 0)), team: t, stopId: team.stopIds[0], hold: 0 };
  }) : [];
  // Arrivals come after: where they overlap, the newer photo shows.
  for (const arrival of [...departures, ...timeline.arrivals]) {
    const stop = stopById(project, arrival.stopId);
    if (!stop?.photos.length || !stop.showMarker) continue;
    const count = stop.photos.length;
    const age = time - arrival.at;
    const length = photosLength(video.photoSeconds, count, arrival.hold);
    const slot = length / count;
    near.push(...stop.photos.filter((_, i) => age >= i * slot - PHOTO_AHEAD && age <= (i + 1) * slot));
    if (age < 0 || age > length || !onScreen(arrival.team)) continue;
    const k = Math.min(count - 1, Math.floor(age / slot));
    const local = age - k * slot;
    const title = stop.label ? `${stop.name} · ${stop.label}` : stop.name;
    photo = {
      image: stop.photos[k],
      title: count > 1 ? `${title}  ${k + 1}/${count}` : title,
      opacity: Math.min(1, local / 0.35, (slot - local) / 0.35),
    };
  }

  // Events: when a team reaches the end of a leg with an event, its text shows for the pause
  // (or wait), and at least a few seconds. The newest one wins when several overlap.
  let event: OverlayInfo["event"] = null;
  let eventAt = -Infinity;
  for (const arrival of timeline.arrivals) {
    const team = teams[arrival.team];
    const leg = team.legs[arrival.leg];
    if (!leg?.event) continue;
    const age = time - arrival.at;
    const length = eventLength(arrival.hold);
    if (age < 0 || age > length || arrival.at < eventAt) continue;
    // The newest one wins when several overlap.
    eventAt = arrival.at;
    event = { text: elsewhere(arrival.team, leg.event), color: team.color, opacity: Math.min(1, age / 0.3, (length - age) / 0.3) };
  }
  // Points scoring: an award with a note shows as a banner too ("Fox +3 · Challenge won").
  let latestEvent = eventAt;
  for (const award of awards) {
    const age = time - award.time;
    if (!award.note || age < 0 || age > AWARD_SECONDS || award.time < latestEvent) continue;
    latestEvent = award.time;
    const team = teams[award.team];
    event = { text: onScreen(award.team) ? `${team.name} ${signed(award.value)} · ${award.note}` : `Meanwhile · ${team.name} ${signed(award.value)} · ${award.note}`, color: team.color, opacity: Math.min(1, age / 0.3, (AWARD_SECONDS - age) / 0.3) };
  }
  // Waits along a leg with a caption: a banner while the marker waits (3–6 s, like events).
  for (const wait of waitNotes) {
    const age = time - wait.start;
    const length = eventLength(wait.end - wait.start);
    if (age < 0 || age > length || wait.start < latestEvent) continue;
    latestEvent = wait.start;
    event = { text: elsewhere(wait.team, wait.note), color: teams[wait.team].color, opacity: Math.min(1, age / 0.3, (length - age) / 0.3) };
  }

  // Leaderboard: finished teams in the order they arrived, then the others by how much of
  // their own route is done. With points scoring: by points, ties by the same order.
  let leaderboard: OverlayInfo["leaderboard"] = null;
  if (video.leaderboard && (teams.length > 1 || video.points) && phase.intro === null) {
    const scores = scoresAt(project, awards, time);
    const finish = teams.map((_, t) => {
      const own = timeline.arrivals.filter((arrival) => arrival.team === t);
      return own.length ? own[own.length - 1].at : 0;
    });
    const standing = teams.map((team, t) => ({ team, t, done: team.legs.length > 0 && time >= finish[t], share: states[t].moment.progress }))
      .filter((entry) => entry.team.legs.length > 0)
      .sort((a, b) => (video.points && scores[a.t] !== scores[b.t] ? scores[b.t] - scores[a.t]
        : a.done !== b.done ? (a.done ? -1 : 1) : a.done ? finish[a.t] - finish[b.t] : b.share - a.share));
    // A change of score floats next to the team for a moment.
    const gainOf = (t: number) => {
      const recent = awards.filter((award) => award.team === t && time >= award.time && time - award.time <= AWARD_SECONDS);
      if (!recent.length) return null;
      const age = time - recent[recent.length - 1].time;
      return { text: signed(recent.reduce((sum, award) => sum + award.value, 0)), opacity: Math.min(1, age / 0.2, (AWARD_SECONDS - age) / 0.4), up: recent.reduce((sum, award) => sum + award.value, 0) > 0 };
    };
    leaderboard = standing.map((entry, k) => ({
      rank: k + 1,
      name: entry.team.name,
      value: video.points ? `${entry.done ? "🏁 " : ""}${scores[entry.t] < 0 ? `−${-scores[entry.t]}` : scores[entry.t]}` : entry.done ? "🏁" : `${Math.round(entry.share * 100)}%`,
      gain: video.points ? gainOf(entry.t) : null,
      color: entry.team.color,
      marker: markerName(markerLook(entry.team, entry.team.legs[Math.min(entry.team.legs.length - 1, states[entry.t].moment.legIndex)], true, markerSettings(video, entry.team.legs[Math.min(entry.team.legs.length - 1, states[entry.t].moment.legIndex)], entry.team))),
      done: entry.done,
    }));
  }

  const pictures = [
    ...project.stops.flatMap((stop) => (stop.image ? [stop.image] : [])),
    ...project.pictures.map((picture) => picture.image),
    ...teams.flatMap((team) => (team.image ? [team.image] : [])),
  ];
  const texts = video.layers === "all" || video.layers === "overlay";
  const photos = [...new Set(texts ? [...(photo ? [photo.image] : []), ...near] : [])].filter((image) => !pictures.includes(image));
  return {
    camera,
    levels,
    look,
    heightsMissing,
    heightsFailed,
    arcs,
    // "Overlay only" keeps just the text cards, on the key colour, to lay over other footage.
    data: video.layers === "overlay" ? {
      route: EMPTY, stops: EMPTY, pictures: EMPTY, traveler: EMPTY, pulses: EMPTY,
    } : {
      route: routeData(project, routes, travelled, video.routeAhead, null, null, arcShare > 0,
        look && glows.some(Boolean) && !glows.every(Boolean) ? Math.round(look.shares.reduce((sum, share, i) => sum + (glows[i] ? share : 0), 0) * 100) / 100 : undefined),
      stops: stopData(project, video.stopNames),
      pictures: pictureData(project.pictures, time),
      traveler: travelerData(marks, video.traveler.size, camera, video.overlap),
      pulses: { type: "FeatureCollection", features: pulses },
    },
    // "Map only" and the plain or keyed grounds leave out every text card (for compositing);
    // the map credits still follow their own switch.
    overlay: texts ? {
      headline: video.headline.trim(),
      subtitle: video.subtitle.trim(),
      progress: !video.progressBar ? null : part ? Math.min(1, at / partDuration(project, part)) : duration ? Math.min(1, time / duration) : null,
      caption,
      legend,
      leaderboard,
      event,
      stats,
      photo,
      clock: clock === null ? null : formatClock(clock),
      toast,
      title,
      attribution: video.credits ? attributionFor(look ? shownLooks(project, lookSteps) : theme, terrainOn(video) && !groundOnly(video.layers)) : "",
    } : {
      headline: "", subtitle: "", progress: null, caption: null, legend: null, leaderboard: null,
      event: null, stats: null, photo: null, clock: null, toast: null,
      attribution: video.credits ? attributionFor(look ? shownLooks(project, lookSteps) : theme, terrainOn(video) && !groundOnly(video.layers)) : "",
    },
    space: look ? mixColors(looks.map((one) => behindMap(one.theme, video.view)), look.shares) : behindMap(videoTheme(theme, video.layers, video.keyColor), video.view),
    images: [...photos, ...pictures],
    photos,
  };
}
