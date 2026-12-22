import { greatCirclePath, pathKm, splitAtWaypoints, validPoint, wrappedLongitudeDelta } from "../model/geo";
import type { LatLng, LegMode } from "../model/types";
import { cachedPaths, storePaths } from "./routeCache";

// Public community servers: free, rate-limited and without availability guarantees.
const OSRM: Partial<Record<LegMode, string>> = {
  road: "https://router.project-osrm.org/route/v1/driving",
  bike: "https://routing.openstreetmap.de/routed-bike/route/v1/driving",
  walk: "https://routing.openstreetmap.de/routed-foot/route/v1/driving",
};
const BROUTER = "https://brouter.de/brouter";
const BROUTER_PROFILE: Partial<Record<LegMode, string>> = { rail: "rail", bike: "trekking" };
const OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter"];

/** Stops are moved to the nearest train station within this distance before rail routing. */
const STATION_RADIUS_KM = 4;
/** Most stops one request may carry. Longer runs are split into several requests. */
export const MAX_STOPS_PER_REQUEST = 20;

// ---- Polite fetching ---------------------------------------------------------

/** Each host gets at most one new request per second (the community servers ask for that). */
const hostQueues = new Map<string, Promise<void>>();
function waitForTurn(url: string): Promise<void> {
  const host = new URL(url).host;
  const turn = hostQueues.get(host) ?? Promise.resolve();
  hostQueues.set(host, turn.then(() => new Promise((resolve) => setTimeout(resolve, 1000))));
  return turn;
}

/** Pauses before trying again after a temporary failure (milliseconds). */
const RETRY_DELAYS = [3000, 8000];
/**
 * Errors worth retrying: no answer, timeouts, "too many requests", server errors, and BRouter
 * reporting a search that was cut short. BRouter has no per-user limit, but when all its workers
 * are busy it stops the oldest running search, whoever sent it, so the same request often works
 * a little later. "No route found" is not retried: it would fail again.
 */
const TEMPORARY = /kill|terminat|time ?out|timed out|busy|overload/i;

/** Fetches JSON, retrying temporary failures twice with a growing pause. */
async function fetchJson(url: string, timeoutMs: number, init?: RequestInit): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    await waitForTurn(url);
    let failure: Error;
    let temporary: boolean;
    try {
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      if (response.ok) return await response.json();
      const text = (await response.text()).slice(0, 160);
      failure = new Error(`service answered ${response.status}: ${text}`);
      temporary = response.status === 429 || response.status >= 500 || TEMPORARY.test(text);
    } catch (error) {
      // Network failure or our own timeout.
      failure = error instanceof Error ? error : new Error(String(error));
      temporary = true;
    }
    if (!temporary || attempt >= RETRY_DELAYS.length) throw failure;
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS[attempt]));
  }
}

/** Lets a caller stop waiting without cancelling the shared request. */
function untilAborted<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    promise.then(resolve, reject);
  });
}

// ---- Servers -----------------------------------------------------------------

/** Reads [lng, lat] pairs from an OSRM or GeoJSON answer. */
function coordinatesFrom(data: any): LatLng[] {
  const coordinates: unknown = data?.routes?.[0]?.geometry?.coordinates ?? data?.features?.[0]?.geometry?.coordinates;
  if (!Array.isArray(coordinates) || coordinates.length < 2) throw new Error("no route found");
  const points = coordinates.map(([lng, lat]: number[]): LatLng => [lat, lng]);
  if (points.some(([lat, lng]) => !validPoint(lat, lng))) throw new Error("invalid route geometry");
  return points;
}

const lngLat = ([lat, lng]: LatLng) => `${lng.toFixed(6)},${lat.toFixed(6)}`;

/** One OSRM request for all stops; the answer is cut into legs at the snapped stops. */
async function viaOsrm(base: string, stops: LatLng[]): Promise<LatLng[][]> {
  const data = await fetchJson(`${base}/${stops.map(lngLat).join(";")}?overview=full&geometries=geojson&steps=false`, 25000);
  const cuts: LatLng[] = (data.waypoints ?? []).slice(1, -1).map(({ location: [lng, lat] }: { location: number[] }): LatLng => [lat, lng]);
  if (cuts.length !== stops.length - 2) throw new Error("unexpected answer");
  return splitAtWaypoints(coordinatesFrom(data), cuts);
}

/** One BRouter request. Long rail routes can take a while, so it gets the server's full minute. */
async function viaBrouter(profile: string, stops: LatLng[]): Promise<LatLng[][]> {
  const query = new URLSearchParams({ lonlats: stops.map(lngLat).join("|"), profile, alternativeidx: "0", format: "geojson" });
  const path = coordinatesFrom(await fetchJson(`${BROUTER}?${query}`, 65000));
  return splitAtWaypoints(path, stops.slice(1, -1));
}

// ---- Rail ------------------------------------------------------------------------
// BRouter's rail search sometimes can't get through a station on its own (it may not turn
// around mid-route), although it finds both halves when that station is a waypoint. So a
// rail leg that fails is split at a station near its middle and the halves are tried again.

interface Station {
  point: LatLng;
  /** Main stations are preferred over small halts. */
  main: boolean;
}

const STATION_FILTER = `[railway~"^(station|halt)$"][station!~"^(subway|light_rail|monorail|funicular|miniature)$"][usage!=tourism]`;
/** How often a failing leg may be halved again (up to 2^3 = 8 pieces). */
const MAX_SPLITS = 3;

/** Train stations within `radiusKm` of each point (one Overpass request); null if Overpass can't be reached. */
async function stationsAround(points: LatLng[], radiusKm: number): Promise<Station[] | null> {
  const around = points.map(([lat, lng]) => `node(around:${Math.round(radiusKm * 1000)},${lat.toFixed(5)},${lng.toFixed(5)})${STATION_FILTER};`);
  const body = `data=${encodeURIComponent(`[out:json][timeout:20];(${around.join("")});out qt 800;`)}`;
  for (const server of OVERPASS) {
    try {
      const data = await fetchJson(server, 25000, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
      return (data.elements ?? []).map((node: { lat: number; lon: number; tags?: Record<string, string> }): Station => ({
        point: [node.lat, node.lon],
        main: node.tags?.railway === "station",
      }));
    } catch {
      // try the next server
    }
  }
  return null;
}

/** The best station for `target`: the closest, with small halts counting as three times as far. */
function bestStation(stations: Station[], target: LatLng, maxKm: number, avoid: LatLng[] = []): LatLng | null {
  let best: LatLng | null = null;
  let bestScore = Infinity;
  for (const { point, main } of stations) {
    const km = pathKm([target, point]);
    if (km > maxKm || avoid.some((other) => pathKm([other, point]) < 2)) continue;
    const score = main ? km : km * 3;
    if (score < bestScore) [best, bestScore] = [point, score];
  }
  return best;
}

/** Moves each stop that should snap to its best station within a few kilometres. */
async function snapToStations(points: LatLng[], snap: boolean[]): Promise<LatLng[]> {
  const wanted = points.filter((_, i) => snap[i]);
  if (!wanted.length) return points;
  const stations = await stationsAround(wanted, STATION_RADIUS_KM);
  if (!stations) return points; // No station data: route from the stops themselves.
  return points.map((point, i) => (snap[i] ? bestStation(stations, point, STATION_RADIUS_KM) ?? point : point));
}

/** One rail leg; on failure it is split at a station near its middle, up to MAX_SPLITS times. */
async function railLeg(from: LatLng, to: LatLng, splits = 0): Promise<LatLng[]> {
  try {
    return (await viaBrouter("rail", [from, to]))[0];
  } catch (error) {
    const km = pathKm([from, to]);
    if (splits >= MAX_SPLITS || km < 15) throw error;
    const middle: LatLng = [(from[0] + to[0]) / 2, from[1] + wrappedLongitudeDelta(from[1], to[1]) / 2];
    const radius = Math.min(40, Math.max(5, km / 5));
    const stations = await stationsAround([middle], radius);
    const via = stations && bestStation(stations, middle, radius, [from, to]);
    if (!via) throw error;
    const first = await railLeg(from, via, splits + 1);
    const second = await railLeg(via, to, splits + 1);
    return [...first, ...second.slice(1)];
  }
}

// ---- Choosing a server --------------------------------------------------------------

/** One path per leg; null for a leg that couldn't be routed while others could. */
async function routeStops(mode: LegMode, stops: LatLng[], snap: boolean[]): Promise<(LatLng[] | null)[]> {
  const osrm = OSRM[mode];
  const brouter = BROUTER_PROFILE[mode];
  if (osrm) {
    try {
      return await viaOsrm(osrm, stops);
    } catch (error) {
      if (!brouter) throw error;
    }
  }
  if (mode !== "rail") return viaBrouter(brouter!, stops);
  const points = await snapToStations(stops, snap);
  try {
    return await viaBrouter("rail", points);
  } catch (error) {
    // One request for all legs failed: route each leg alone, splitting it where needed.
    // Legs that still fail are drawn straight; only if all fail does the whole run fail.
    const legs = await Promise.all(points.slice(1).map((to, i) => railLeg(points[i], to).catch(() => null)));
    if (legs.every((leg) => !leg)) throw error;
    return legs;
  }
}

// ---- Public API --------------------------------------------------------------

const cache = new Map<string, LatLng[]>();
const inFlight = new Map<string, Promise<(LatLng[] | null)[]>>();
const legKey = (mode: LegMode, from: LatLng, to: LatLng) => `${mode}|${from}|${to}`;

export const needsNetwork = (mode: LegMode) => Boolean(OSRM[mode] || BROUTER_PROFILE[mode]);

/** Path of a leg that was routed before, or null. Straight modes never need a request. */
export function knownPath(mode: LegMode, from: LatLng, to: LatLng): LatLng[] | null {
  if (!needsNetwork(mode)) return greatCirclePath([from, to]);
  return cache.get(legKey(mode, from, to)) ?? null;
}

/**
 * Paths that come with the app (the demo trips'), so they show routed at once and the
 * community servers aren't asked for them by every first visitor. Keyed like the cache.
 */
export function rememberPaths(paths: Record<string, LatLng[]>) {
  const added = Object.entries(paths).filter(([key]) => !cache.has(key));
  for (const [key, path] of added) cache.set(key, path);
  // Kept like routed legs, so the demo is still routed after a reload.
  void storePaths(added.map(([key, path]) => ({ key, path })));
}

/**
 * The legs of a run from this browser's store if it has all of them, else from the server (one
 * request), keeping what it answers.
 */
async function routeRun(mode: LegMode, stops: LatLng[], snap: boolean[]): Promise<(LatLng[] | null)[]> {
  const keys = stops.slice(1).map((to, i) => legKey(mode, stops[i], to));
  const stored = await cachedPaths(keys);
  if (stored.every(Boolean)) {
    stored.forEach((path, i) => cache.set(keys[i], path!));
    return stored as LatLng[][];
  }
  const parts = await routeStops(mode, stops, snap);
  const paths = parts.map((part, i) => {
    if (!part) return null;
    // Connect the exact stop positions to the routed path.
    const path = [stops[i], ...part, stops[i + 1]];
    cache.set(keys[i], path);
    return path;
  });
  void storePaths(paths.flatMap((path, i) => (path ? [{ key: keys[i], path }] : [])));
  return paths;
}

/**
 * Routes consecutive legs of one mode with a single request and returns one path per leg
 * (null for a leg that failed while the others worked; if all fail, it throws).
 * `snap[i]` says whether stop i may move to a nearby station (rail only; hidden shaping points stay put).
 * Identical requests are shared, and aborting only stops waiting: the result still lands in the cache,
 * so switching a mode back and forth doesn't hit the servers again. Routed legs are also kept in this
 * browser (`routeCache.ts`), so a reload or reopening the trip doesn't either.
 */
export async function routeLegs(mode: LegMode, stops: LatLng[], snap: boolean[], signal?: AbortSignal): Promise<(LatLng[] | null)[]> {
  const key = `${mode}|${stops.join(";")}`;
  let request = inFlight.get(key);
  if (!request) {
    request = routeRun(mode, stops, snap).finally(() => inFlight.delete(key));
    inFlight.set(key, request);
  }
  return untilAborted(request, signal);
}
