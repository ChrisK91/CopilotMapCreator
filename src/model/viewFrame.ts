import { FOV, fromWorld, TILE, toWorld, turn, unturn, type Camera } from "./camera";
import type { LatLng } from "./types";

// The view a camera detour holds, as a frame on the editor map (view/viewFrame.ts draws it): the ground the video shows
// meanwhile, on a map that may itself be tilted or turned. Everything is worked out on the Mercator plane, in units of
// the world's size, where a frame moves and grows without changing its shape, at any latitude. x goes on past the
// date line (below 0 or above 1), so a frame across it stays in one piece.

/** Pixels from the middle of the picture (y down). */
export interface Point { x: number; y: number }
/** A place on the Mercator plane: x east, y south, 0..1 for the world. */
export type Spot = [number, number];
export type View = Pick<Camera, "center" | "zoom" | "pitch" | "bearing">;
interface Size { width: number; height: number }

/** What the card's zoom stepper takes: from, to, a step; with Alt finer. */
export const VIEW_ZOOM = { min: 1, max: 18, step: 0.5, fine: 0.1 };
const rad = (degrees: number) => (degrees * Math.PI) / 180;
/** How far down from the horizon a line of sight has to be (degrees from straight down): beyond it the ground is almost endless. */
const FAR = 84;

/** A map as a flat picture: from a place to the picture and back. */
export interface Surface {
  /** Null: behind the camera. */
  onScreen(spot: Spot): Point | null;
  /** The place under a point; above the horizon the furthest one below it. */
  ground(point: Point): Spot;
  /** A shape on the map, without what lies behind the camera. */
  shape(corners: Spot[]): Point[];
}

/** What of a shape is on the side where `side` is positive; `side` has to be linear. */
function clip<T extends { x: number; y: number }>(shape: T[], side: (point: Point) => number): Point[] {
  return shape.flatMap((point, i): Point[] => {
    const next = shape[(i + 1) % shape.length];
    const [a, b] = [side(point), side(next)];
    const cut = { x: point.x + ((next.x - point.x) * a) / (a - b), y: point.y + ((next.y - point.y) * a) / (a - b) };
    return [...(a >= 0 ? [point] : []), ...(a >= 0 !== b >= 0 ? [cut] : [])];
  });
}

/** The part of a shape in a box around the middle of the picture. */
export const inBox = (shape: Point[], box: { left: number; right: number; top: number; bottom: number }) =>
  clip(clip(clip(clip(shape, ({ x }) => x - box.left), ({ x }) => box.right - x), ({ y }) => y - box.top), ({ y }) => box.bottom - y);

export const areaOf = (shape: Point[]) => Math.abs(shape.reduce((sum, a, i) => { const b = shape[(i + 1) % shape.length]; return sum + a.x * b.y - b.x * a.y; }, 0)) / 2;

/** The flat map as MapLibre draws it (as `project` in model/camera.ts, without heights). */
export function flatSurface(camera: View, size: Size): Surface {
  const [cx, cy] = toWorld(camera.center);
  const scale = TILE * 2 ** camera.zoom;
  const distance = size.height / 2 / Math.tan(FOV / 2);
  const [sin, cos] = [Math.sin(rad(camera.pitch)), Math.cos(rad(camera.pitch))];
  /** Pixels on the ground, turned so that the camera's "up" is up. */
  const laid = ([x, y]: Spot): Point => { const [sx, sy] = turn((x - cx) * scale, (y - cy) * scale, camera.bearing); return { x: sx, y: sy }; };
  const depth = (y: number) => distance - y * sin;
  const seen = ({ x, y }: Point): Point => ({ x: (x * distance) / depth(y), y: (y * cos * distance) / depth(y) });
  const near = (y: number) => depth(y) - distance * 0.05;
  return {
    onScreen(spot) { const point = laid(spot); return near(point.y) < 0 ? null : seen(point); },
    ground({ x, y: wanted }) {
      const y = Math.max(wanted, -distance * Math.tan(rad(FAR - camera.pitch)));
      const down = (y * distance) / (distance * cos + y * sin);
      const [dx, dy] = unturn((x * depth(down)) / distance, down, camera.bearing);
      return [cx + dx / scale, cy + dy / scale];
    },
    shape: (corners) => clip(corners.map(laid), ({ y }) => near(y)).map(seen),
  };
}

/** The ground a view shows in the video's frame: its corners, clockwise from the top left. */
export function frameCorners(view: View, frame: Size): Spot[] {
  const { ground } = flatSurface(view, frame);
  const [x, y] = [frame.width / 2, frame.height / 2];
  return [{ x: -x, y: -y }, { x, y: -y }, { x, y }, { x: -x, y }].map(ground);
}

/** The same shape in the copy of the world whose middle is nearest to `x`. */
export function nearestCopy(spots: Spot[], middle: number, x: number): Spot[] {
  const by = Math.round(x - middle);
  return spots.map(([sx, sy]) => [sx + by, sy]);
}

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits;

/** The view's middle after the hand took the frame from one place to another. */
export function movedView(view: View, from: Spot, to: Spot): LatLng {
  const [x, y] = toWorld(view.center);
  const [lat, lng] = fromWorld([x + to[0] - from[0], y + to[1] - from[1]]);
  return [round(Math.max(-85, Math.min(85, lat)), 6), round(lng, 6)];
}

/** The nearest zoom the card can have. */
const stepped = (zoom: number, step: number) => round(Math.max(VIEW_ZOOM.min, Math.min(VIEW_ZOOM.max, Math.round(zoom / step) * step)), 2);

/**
 * The view's zoom after the hand took a corner from one place to another: the middle stays, so only the way along
 * the line from the middle through the corner counts. Back where it was, it is the zoom it was.
 */
export function pulledZoom(view: View, corner: Spot, from: Spot, to: Spot, fine = false): number {
  const [x, y] = toWorld(view.center);
  const [cx, cy] = [corner[0] - x, corner[1] - y];
  const share = 1 + ((to[0] - from[0]) * cx + (to[1] - from[1]) * cy) / (cx * cx + cy * cy);
  const zoom = view.zoom - Math.log2(Math.max(1e-6, share));
  const next = stepped(zoom, fine ? VIEW_ZOOM.fine : VIEW_ZOOM.step);
  return Math.abs(zoom - view.zoom) <= Math.abs(zoom - next) ? view.zoom : next;
}

/** One step closer (1) or further out (-1), as the card's − and +. */
export const steppedZoom = (view: View, direction: 1 | -1, fine = false) => {
  const step = fine ? VIEW_ZOOM.fine : VIEW_ZOOM.step;
  return stepped(view.zoom + direction * step, step);
};

/** Where the line from `from` to the shape's middle meets its edge, or null from inside it. */
export function reachOf(shape: Point[], from: Point, middle: Point): Point | null {
  let first = Infinity;
  let crossings = 0;
  const [dx, dy] = [middle.x - from.x, middle.y - from.y];
  shape.forEach((a, i) => {
    const b = shape[(i + 1) % shape.length];
    const [ex, ey] = [b.x - a.x, b.y - a.y];
    const cross = dx * ey - dy * ex;
    if (!cross) return;
    const t = ((a.x - from.x) * ey - (a.y - from.y) * ex) / cross;
    const u = ((a.x - from.x) * dy - (a.y - from.y) * dx) / cross;
    if (t >= 0 && u >= 0 && u < 1) { crossings += 1; first = Math.min(first, t); }
  });
  // An even number of edges on the way through: it starts outside.
  return crossings && crossings % 2 === 0 && first <= 1 ? { x: from.x + dx * first, y: from.y + dy * first } : null;
}
