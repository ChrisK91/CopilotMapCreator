import { closestWithin, greatCirclePath, splitAtWaypoints, validPoint } from "../model/geo";
import type { LatLng, LegMode } from "../model/types";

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

/** Fetches JSON, retrying once when the server is busy (429/5xx). */
async function fetchJson(url: string, timeoutMs: number, init?: RequestInit): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    await waitForTurn(url);
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    if (response.ok) return response.json();
    const busy = response.status === 429 || response.status >= 500;
    if (!busy || attempt > 0) throw new Error(`service answered ${response.status}: ${(await response.text()).slice(0, 120)}`);
    await new Promise((resolve) => setTimeout(resolve, 2000));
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

/** Nearest train station for each point that should snap (one Overpass request for all of them). */
async function nearestStations(points: LatLng[], snap: boolean[]): Promise<LatLng[]> {
  const wanted = points.filter((_, i) => snap[i]);
  if (!wanted.length) return points;
  const around = wanted.map(([lat, lng]) => `node(around:${STATION_RADIUS_KM * 1000},${lat},${lng})[railway~"^(station|halt)$"][station!~"^(subway|light_rail|monorail|funicular)$"];`);
  const body = `data=${encodeURIComponent(`[out:json][timeout:20];(${around.join("")});out qt 500;`)}`;
  for (const server of OVERPASS) {
    try {
      const data = await fetchJson(server, 25000, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
      const stations: LatLng[] = (data.elements ?? []).map((node: { lat: number; lon: number }): LatLng => [node.lat, node.lon]);
      return points.map((point, i) => {
        const index = snap[i] ? closestWithin(stations, point, STATION_RADIUS_KM) : -1;
        return index < 0 ? point : stations[index];
      });
    } catch {
      // try the next server
    }
  }
  return points; // No station data: route from the stops themselves and hope they are near a track.
}

async function routeStops(mode: LegMode, stops: LatLng[], snap: boolean[]): Promise<LatLng[][]> {
  const osrm = OSRM[mode];
  const brouter = BROUTER_PROFILE[mode];
  if (osrm) {
    try {
      return await viaOsrm(osrm, stops);
    } catch (error) {
      if (!brouter) throw error;
    }
  }
  const points = mode === "rail" ? await nearestStations(stops, snap) : stops;
  return viaBrouter(brouter!, points);
}

// ---- Public API --------------------------------------------------------------

const cache = new Map<string, LatLng[]>();
const inFlight = new Map<string, Promise<LatLng[][]>>();
const legKey = (mode: LegMode, from: LatLng, to: LatLng) => `${mode}|${from}|${to}`;

export const needsNetwork = (mode: LegMode) => Boolean(OSRM[mode] || BROUTER_PROFILE[mode]);

/** Path of a leg that was routed before, or null. Straight modes never need a request. */
export function knownPath(mode: LegMode, from: LatLng, to: LatLng): LatLng[] | null {
  if (!needsNetwork(mode)) return greatCirclePath([from, to]);
  return cache.get(legKey(mode, from, to)) ?? null;
}

/**
 * Routes consecutive legs of one mode with a single request and returns one path per leg.
 * `snap[i]` says whether stop i may move to a nearby station (rail only; hidden shaping points stay put).
 * Identical requests are shared, and aborting only stops waiting: the result still lands in the cache,
 * so switching a mode back and forth doesn't hit the servers again.
 */
export async function routeLegs(mode: LegMode, stops: LatLng[], snap: boolean[], signal?: AbortSignal): Promise<LatLng[][]> {
  const key = `${mode}|${stops.join(";")}`;
  let request = inFlight.get(key);
  if (!request) {
    request = routeStops(mode, stops, snap)
      .then((parts) =>
        parts.map((part, i) => {
          // Connect the exact stop positions to the routed path.
          const path = [stops[i], ...part, stops[i + 1]];
          cache.set(legKey(mode, stops[i], stops[i + 1]), path);
          return path;
        }))
      .finally(() => inFlight.delete(key));
    inFlight.set(key, request);
  }
  return untilAborted(request, signal);
}
