import { fitPoints, overviewFrame, project as onScreen, type Camera, type FrameSize } from "./camera";
import { greatCirclePath, normalizeLongitude, pathKm, wrappedLongitudeDelta } from "./geo";
import { angleBetween, discRadius, discZoom, globeView } from "./globe";
import { stopById } from "./project";
import type { LatLng, Project, VideoSettings } from "./types";

// The views of the whole trip on the globe, for the opening and the ending: which side to look at, how large, and
// whether the globe turns once because the trip goes around it. The flat map keeps `fitPoints`.

/** Seconds of an automatic ending: as long as before, or long enough for the globe to turn. */
export const ENDING_SECONDS = 3;
export const TURNING_SECONDS = 6;
/** A turn in fewer seconds than this is hard to watch: only a chosen one plays, and the panel says so. */
export const FAST_TURN = 4;

/** A trip fits on one side when all of it is this near (degrees) the middle of the view, which stays this far from the poles. */
const ONE_SIDE = 60;
const FAR_LATITUDE = 80;
/** Looking at the whole planet, the middle stays nearer the equator, so that a turn shows every place on the way. */
const WHOLE_LATITUDE = 35;
/** Up to this far from its middle (degrees) a trip is framed as on the flat map, where the globe shows it the same. */
const SMALL_TRIP = 12;
/** A trip that ends this near (km) where it began came home. */
const HOME_KM = 150;

/** The distance card (CSS pixels): its height, and how far its bottom is above the frame's margin. */
export const FRAME_PAD = 22;
export const CARD_HEIGHT = 110;
export const CARD_RAISE = 30;

/** Points about a degree apart, at most: all that a view of a large trip needs. */
function thinned(lines: LatLng[][]): LatLng[] {
  return lines.flatMap((line) => {
    let last: LatLng | null = null;
    return line.filter((point, i) => {
      const keep = !last || i === line.length - 1 || Math.abs(point[0] - last[0]) + Math.abs(wrappedLongitudeDelta(last[1], point[1])) > 1;
      if (keep) last = point;
      return keep;
    });
  });
}

interface Side { center: LatLng; angle: number }

/** How far (degrees) the furthest point is from a middle. */
const furthest = (points: LatLng[], center: LatLng) => points.reduce((most, point) => Math.max(most, angleBetween(center, point)), 0);

/** The middle of the smallest circle on the globe around all points, between the given latitudes; `angle` is its radius. */
function smallestCircle(points: LatLng[], south: number, north: number): Side {
  let best: Side = { center: [0, 0], angle: Infinity };
  const look = (lat: number, lng: number) => {
    const center: LatLng = [Math.max(south, Math.min(north, lat)), normalizeLongitude(lng)];
    const angle = furthest(points, center);
    if (angle < best.angle - 1e-9) { best = { center, angle }; return true; }
    return false;
  };
  for (let lat = south; lat <= north; lat += 12) for (let lng = -180; lng < 180; lng += 12) look(lat, lng);
  for (let step = 6; step > 0.02;) {
    const [lat, lng] = best.center;
    const wide = step / Math.cos((lat * Math.PI) / 180);
    let better = false;
    for (const [dy, dx] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) better = look(lat + dy * step, lng + dx * wide) || better;
    if (!better) step /= 2;
  }
  return best;
}

/** How far east (degrees, west below 0) a way goes in all, and at its furthest. */
function eastward(lines: LatLng[][]) {
  let [net, far] = [0, 0];
  for (const line of lines) {
    let sum = 0;
    for (let i = 1; i < line.length; i += 1) {
      sum += wrappedLongitudeDelta(line[i - 1][1], line[i][1]);
      if (Math.abs(sum) > Math.abs(far)) far = sum;
    }
    net += sum;
  }
  return { net, far };
}

/** What a trip looks like on a globe. `lines`: every team's way. */
export interface TripOnGlobe {
  /** Every point of the ways, and enough of them for a view of the globe. */
  all: LatLng[];
  points: LatLng[];
  /** The smallest circle around it. */
  side: Side;
  /** It fits on no side: it goes around the globe. */
  around: boolean;
  /** The middle of a view of the whole planet that shows the trip best: home, for a trip that ends where it began. */
  whole: LatLng;
  /** 1: the trip goes east, −1: west. The view turns that way, along the trip. */
  direction: 1 | -1;
}

export function tripOnGlobe(lines: LatLng[][]): TripOnGlobe | null {
  const ways = lines.filter((line) => line.length);
  const points = thinned(ways);
  if (!points.length) return null;
  // A trip in the far north or south is seen from right above it, also one across the pole; only a very large one isn't.
  const polar = smallestCircle(points, -FAR_LATITUDE, FAR_LATITUDE);
  const side = polar.angle < ONE_SIDE / 2 ? polar : smallestCircle(points, -ONE_SIDE, ONE_SIDE);
  const lats = points.map(([lat]) => lat);
  const lat = wholeLatitude((Math.min(...lats) + Math.max(...lats)) / 2);
  const home = ways[0][0];
  const isHome = ways.every((line) => line.length > 1 && pathKm([home, line[line.length - 1]]) < HOME_KM);
  const { net, far } = eastward(ways);
  // There and back the same way: the way there counts.
  const way = Math.abs(net) > 30 ? net : far;
  return { all: ways.flat(), points, side, around: side.angle > ONE_SIDE, whole: isHome ? [lat, home[1]] : smallestCircle(points, lat, lat).center, direction: way < 0 ? -1 : 1 };
}

const wholeLatitude = (lat: number) => Math.max(-WHOLE_LATITUDE, Math.min(WHOLE_LATITUDE, lat));

// --- How large, and where in the frame ---

/** What of the frame (CSS pixels from its top) a view of the trip has: below the title, above the distance card. */
export interface Room { title: { width: number; height: number } | null; card: boolean }

/** The title's box, as the overlay draws it (its text can't be measured here, so its width is an estimate). */
export function roomOf(video: Pick<VideoSettings, "headline" | "subtitle">, frame: FrameSize, card: boolean): Room {
  const [headline, subtitle] = [video.headline.trim(), video.subtitle.trim()];
  if (!headline && !subtitle) return { title: null, card };
  const most = Math.min(frame.width - FRAME_PAD * 2, 460) - 28;
  // Letters are about half as wide as they are high; Chinese, Japanese and Korean ones as wide.
  const text = (value: string, size: number) => {
    const width = [...value].reduce((sum, letter) => sum + (letter > "\u2e7f" ? size : size * 0.5), 0);
    return { width: Math.min(most, width), lines: Math.min(2, Math.ceil(width / most)) };
  };
  const [head, sub] = [text(headline, 26), text(subtitle, 14)];
  return { title: { width: Math.max(head.width, sub.width) + 28, height: 26 + head.lines * 30 + sub.lines * 19 }, card };
}

/** The whole planet as large as the room allows: its radius and the height of its middle (pixels from the frame's top). */
function wholeDisc(frame: FrameSize, { title, card }: Room): { radius: number; y: number } {
  const bottom = frame.height - (card ? FRAME_PAD + CARD_HEIGHT + CARD_RAISE + 12 : 24);
  const wide = (frame.width / 2) * 0.93;
  const between = (top: number) => ({ radius: Math.min(wide, (bottom - top) / 2), y: (top + bottom) / 2 });
  if (!title) return between(20);
  const under = between(FRAME_PAD + title.height + 10);
  // Beside the title, which stands in the corner of a wide frame.
  let { radius } = between(20);
  for (; radius > under.radius; radius -= 1) {
    const [dx, dy] = [frame.width / 2 - (FRAME_PAD + title.width), bottom - radius - (FRAME_PAD + title.height)];
    if (dx > 0 && Math.hypot(dx, Math.max(0, dy)) > radius + 12) return { radius, y: bottom - radius };
  }
  return under;
}

/** The whole planet, `center` in its middle. */
export function wholeGlobe(center: LatLng, frame: FrameSize, room: Room): Camera {
  const { radius, y } = wholeDisc(frame, room);
  return { center, zoom: discZoom(radius, center[0], frame), pitch: 0, bearing: frame.bearing, shift: frame.height / 2 - y };
}

/**
 * The view of a trip that fits on one side of the globe. A small one is framed as on the flat map (with its tilt); a larger one from
 * straight above, sized by where the globe really shows its places. Where the planet's edge would be in the frame,
 * the whole planet is, clear of the title and the card.
 */
export function globeFrame({ all, points, side }: TripOnGlobe, frame: FrameSize, room: Room, insetBottom: number): Camera {
  const [width, height] = [frame.width * 0.8, frame.height * (0.8 - frame.insetTop - insetBottom)];
  /** Where the frame has room for the points, from its middle. */
  const middle = ((frame.insetTop - insetBottom) * frame.height) / 2;
  if (side.angle <= SMALL_TRIP) {
    const flat = fitPoints(all, overviewFrame(frame), 14, insetBottom);
    const view = globeView(flat, frame);
    const same = points.every((point) => {
      const [there, here] = [view(point), onScreen(flat, point, frame)];
      return there && here && there.clear === 0 && Math.hypot(there.x - here[0], there.y - here[1]) < frame.height * 0.06;
    });
    if (same) return flat;
  }
  const whole = wholeGlobe(side.center, frame, room);
  const box = (zoom: number) => {
    const places = points.map(globeView({ ...whole, zoom }, frame)).flatMap((place) => (place ? [place] : []));
    const ys = places.map(({ y }) => y);
    const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
    // The map can't put its middle outside the frame.
    const shift = Math.max(-frame.height / 2, Math.min(frame.height / 2, (top + bottom) / 2 - middle));
    const off = Math.max(middle - (top - shift), bottom - shift - middle);
    return { shift, fits: Math.max(...places.map(({ x }) => Math.abs(x))) * 2 <= width && off * 2 <= height };
  };
  let [low, high] = [whole.zoom, 14];
  for (let step = 0; step < 24; step += 1) {
    const zoom = (low + high) / 2;
    if (box(zoom).fits) low = zoom; else high = zoom;
  }
  // With the distance card (`insetBottom`), a globe with both its sides in the frame stands above it too.
  if (discRadius(low, side.center[0], frame) * 2 < (insetBottom ? Math.max(frame.width, frame.height) : frame.height)) return whole;
  return { ...whole, zoom: low, shift: box(low).shift };
}

/** The opening of a trip around the globe: the whole planet, from the side of its first stop. */
export const facing = ([lat, lng]: LatLng, frame: FrameSize, room: Room) => wholeGlobe([wholeLatitude(lat), lng], frame, room);

// --- What the ending shows, and for how long ---

/** Trips as last asked for: the same stops give the same answer (a frame asks many times). */
const turning = new WeakMap<Project, { trip: unknown[]; around: boolean }>();

/** Whether the trip goes around it, on the globe, from its stops and drawn tracks alone, so its length doesn't wait for routes. */
export function goesAround(project: Project): boolean {
  if (project.video.view !== "globe") return false;
  const trip: unknown[] = [];
  for (const team of project.teams) {
    trip.push(team);
    team.stopIds.forEach((id, i) => {
      const stop = stopById(project, id);
      trip.push(stop?.lat, stop?.lng, team.legs[i]?.track);
    });
  }
  const known = turning.get(project);
  if (known && known.trip.length === trip.length && known.trip.every((value, i) => value === trip[i])) return known.around;
  const lines = project.teams.map((team) => team.legs.flatMap((leg, i) => {
    const [from, to] = [stopById(project, team.stopIds[i]), stopById(project, team.stopIds[i + 1])];
    return leg.track ?? (from && to ? greatCirclePath([[from.lat, from.lng], [to.lat, to.lng]]) : []);
  }));
  const around = tripOnGlobe(lines)?.around ?? false;
  turning.set(project, { trip, around });
  return around;
}

/**
 * Whether the globe turns at the end: chosen, or automatic, when the trip (or part: its ways) goes around it and the
 * ending has the time. A few seconds set before, for an ending that stood still, don't become a whirl.
 */
export function endingTurns(project: Project, ways?: LatLng[][]): boolean {
  const { view, endShows, outro } = project.video;
  if (view !== "globe" || (endShows !== "auto" && endShows !== "turn")) return false;
  if (endShows === "turn") return true;
  if (outro !== null && outro < FAST_TURN) return false;
  return ways ? tripOnGlobe(ways)?.around ?? false : goesAround(project);
}

/** Seconds of the ending: the ones set by hand, else (automatic) as long as what it shows takes. `ways`: a part's own. */
export const endingSeconds = (project: Project, ways?: LatLng[][]): number =>
  project.video.outro ?? (endingTurns(project, ways) ? TURNING_SECONDS : ENDING_SECONDS);

/** Share of the turn over which it picks up speed, and slows down again. */
const RAMP = 0.3;
/** How the globe turns: from standing still to a steady pace and back (0..1). */
export function turned(share: number): number {
  const t = Math.max(0, Math.min(1, share));
  if (t > 0.5) return 1 - turned(1 - t);
  // The pace rises as half a cosine wave, and the area under it is 1.
  const area = t < RAMP ? t / 2 - (RAMP / (2 * Math.PI)) * Math.sin((Math.PI * t) / RAMP) : RAMP / 2 + (t - RAMP);
  return area / (1 - RAMP);
}

/** Shares of a turning ending: the camera flies out in the first, the turn begins as it slows down, and the globe stands still at the end. */
export function turnTimes(outroMove: number) {
  const out = outroMove * 0.45;
  return { out, from: out * 0.7, to: 0.95 };
}
