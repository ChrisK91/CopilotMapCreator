import type { StopNamePlace } from "./mapStyle";
import { STOP_TEXT, stopNameOffset } from "./mapStyle";

// MapLibre draws a name only while the map tile holding its spot is in view, so a stop's name
// vanished (or appeared) whole as its spot left the frame, with most of the name still to be seen.
// While a named stop is just outside the frame, its name hangs on a point inside the frame instead,
// offset back to exactly where it was.

/** Room a name may take beside its spot (px): 10 ems a line (MapLibre's wrapping) and long words, two lines high. */
const NAME = { width: 200, height: 50 };
/** The stand-in point's distance from the frame's edge: it stays in view while the camera moves on a little. */
const INSET = 24;

export interface NameView {
  width: number;
  height: number;
  /** A place on screen; null where the map doesn't show it (behind the globe). */
  project(at: [number, number]): { x: number; y: number } | null;
  unproject(x: number, y: number): [number, number];
  /** How large the map draws text at this screen height (1 without tilt). */
  scale(y: number): number;
}

export function namesAtEdges(stops: GeoJSON.FeatureCollection, view: NameView, place: StopNamePlace, markerSize: number): GeoJSON.FeatureCollection {
  const stand: GeoJSON.Feature[] = [];
  const features = stops.features.map((feature) => {
    const { title, icon, ...rest } = (feature.properties ?? {}) as { title?: string; icon?: string };
    if (!title || feature.geometry.type !== "Point") return feature;
    const at = view.project(feature.geometry.coordinates as [number, number]);
    const inside = (x: number, y: number) => x >= 0 && x <= view.width && y >= 0 && y <= view.height;
    if (!at || inside(at.x, at.y)) return feature;
    // "Where there is room" hangs at the side it tries first.
    const { anchor, offset } = stopNameOffset(place === "auto" ? "right" : place, !!icon, markerSize);
    // Only a name that can be seen: beside a spot right of the frame, one to its right never is,
    // and each stand-in makes the map lay the stops out again.
    const left = at.x + offset[0] * STOP_TEXT - (anchor === "left" ? 0 : anchor === "right" ? NAME.width : NAME.width / 2);
    const top = at.y + offset[1] * STOP_TEXT - (anchor === "bottom" ? NAME.height : anchor === "top" ? 0 : NAME.height / 2);
    if (left > view.width || left + NAME.width < 0 || top > view.height || top + NAME.height < 0) return feature;
    const near = view.unproject(Math.min(view.width - INSET, Math.max(INSET, at.x)), Math.min(view.height - INSET, Math.max(INSET, at.y)));
    // Where that point really lands: unproject is only near on a camera above the ground.
    const hung = view.project(near);
    if (!hung || !inside(hung.x, hung.y)) return feature;
    const em = STOP_TEXT * view.scale(hung.y);
    const gap = view.scale(at.y) / view.scale(hung.y);
    stand.push({
      type: "Feature",
      geometry: { type: "Point", coordinates: near },
      properties: { title, edge: true, anchor, offset: [offset[0] * gap + (at.x - hung.x) / em, offset[1] * gap + (at.y - hung.y) / em] },
    });
    return { ...feature, properties: { ...rest, ...(icon ? { icon } : {}) } };
  });
  return stand.length ? { type: "FeatureCollection", features: [...features, ...stand] } : stops;
}
