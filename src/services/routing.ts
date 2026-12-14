import { greatCirclePath, validPoint } from "../model/geo";
import type { LatLng, LegMode } from "../model/types";

// Public community servers: free, rate-limited and without availability guarantees.
const OSRM: Partial<Record<LegMode, string>> = {
  road: "https://router.project-osrm.org/route/v1/driving",
  bike: "https://routing.openstreetmap.de/routed-bike/route/v1/driving",
  walk: "https://routing.openstreetmap.de/routed-foot/route/v1/driving",
};
const BROUTER = "https://brouter.de/brouter";
const BROUTER_PROFILE: Partial<Record<LegMode, string>> = { rail: "rail", bike: "trekking" };

async function fetchJson(url: string, signal?: AbortSignal): Promise<any> {
  const timeout = AbortSignal.timeout(20000);
  const response = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!response.ok) throw new Error(`service answered ${response.status}`);
  return response.json();
}

/** Reads [lng, lat] pairs from an OSRM or GeoJSON answer. */
function coordinatesFrom(data: any): LatLng[] {
  const coordinates: unknown = data?.routes?.[0]?.geometry?.coordinates ?? data?.features?.[0]?.geometry?.coordinates;
  if (!Array.isArray(coordinates) || coordinates.length < 2) throw new Error("no route found");
  const points = coordinates.map(([lng, lat]: number[]): LatLng => [lat, lng]);
  if (points.some(([lat, lng]) => !validPoint(lat, lng))) throw new Error("invalid route geometry");
  return points;
}

async function viaOsrm(base: string, from: LatLng, to: LatLng, signal?: AbortSignal) {
  const path = `${from[1]},${from[0]};${to[1]},${to[0]}`;
  return coordinatesFrom(await fetchJson(`${base}/${path}?overview=full&geometries=geojson&steps=false`, signal));
}

async function viaBrouter(profile: string, from: LatLng, to: LatLng, signal?: AbortSignal) {
  const query = new URLSearchParams({
    lonlats: `${from[1]},${from[0]}|${to[1]},${to[0]}`,
    profile,
    alternativeidx: "0",
    format: "geojson",
  });
  return coordinatesFrom(await fetchJson(`${BROUTER}?${query}`, signal));
}

const cache = new Map<string, LatLng[]>();

/**
 * Path for one leg. Straight modes need no network. For routed modes the result is cached;
 * if every server fails, the error is thrown and the caller falls back to a straight line.
 */
export async function routeLeg(mode: LegMode, from: LatLng, to: LatLng, signal?: AbortSignal): Promise<LatLng[]> {
  const osrm = OSRM[mode];
  const brouter = BROUTER_PROFILE[mode];
  if (!osrm && !brouter) return greatCirclePath([from, to]);
  const key = `${mode}|${from}|${to}`;
  const cached = cache.get(key);
  if (cached) return cached;
  let path: LatLng[];
  try {
    path = osrm ? await viaOsrm(osrm, from, to, signal) : await viaBrouter(brouter!, from, to, signal);
  } catch (error) {
    if (!osrm || !brouter || signal?.aborted) throw error;
    path = await viaBrouter(brouter, from, to, signal);
  }
  // Connect the exact stop positions to the routed path.
  path = [from, ...path, to];
  cache.set(key, path);
  return path;
}

export const needsNetwork = (mode: LegMode) => Boolean(OSRM[mode] || BROUTER_PROFILE[mode]);
