import { sampleCoordinates, validPoint } from "./geo";
import { MAX_TRACK_POINTS } from "./project";
import type { LatLng } from "./types";

export const MAX_GPX_BYTES = 5 * 1024 * 1024;
/** Points kept per track; more only slows drawing down without changing the picture. */
const KEEP_POINTS = 2000;

/** Reads track, route or way points from a GPX file. */
export function parseGpx(xml: string): { name: string; points: LatLng[] } {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.querySelector("parsererror")) throw new Error("This file is not valid GPX.");
  let nodes = Array.from(doc.querySelectorAll("trkpt"));
  if (!nodes.length) nodes = Array.from(doc.querySelectorAll("rtept"));
  if (!nodes.length) nodes = Array.from(doc.querySelectorAll("wpt"));
  if (nodes.length > MAX_TRACK_POINTS * 20) throw new Error("This GPX file has too many points.");
  const points = nodes
    .map((node): LatLng => [Number(node.getAttribute("lat")), Number(node.getAttribute("lon"))])
    .filter(([lat, lng]) => validPoint(lat, lng));
  if (points.length < 2) throw new Error("The GPX file needs at least two valid points.");
  const name = doc.querySelector("trk > name, rte > name, metadata > name")?.textContent?.trim().slice(0, 80) || "GPX track";
  return { name, points: sampleCoordinates(points, KEEP_POINTS) };
}
