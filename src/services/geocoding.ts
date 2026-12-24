import { pathKm, validPoint } from "../model/geo";

// Place search with OpenStreetMap Nominatim. Its usage policy allows at most one request per
// second and no search-as-you-type, so searches run when the person submits, one after another.

export interface Place {
  name: string;
  /** Region and country, to tell places with the same name apart. */
  context: string;
  lat: number;
  lng: number;
  /** What it is: "Station", "City", "Airport", "Entrance"… */
  kind: string;
  /** Entrances, platforms and stops that were folded into this result. */
  parts: number;
  /** South, west, north, east of the place's area (an island, a city, an airport), if known. */
  bounds: [number, number, number, number] | null;
}

let queue: Promise<unknown> = Promise.resolve();
let lastSearchAt = 0;

/** Runs searches one after another, at least a second apart. */
function politely<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    const wait = lastSearchAt + 1100 - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastSearchAt = Date.now();
    return task();
  });
  queue = run.catch(() => undefined);
  return run;
}

interface NominatimResult {
  lat: string;
  lon: string;
  name?: string;
  display_name: string;
  category?: string;
  type?: string;
  addresstype?: string;
  extratags?: Record<string, string> | null;
  /** Names and codes of the place ("name:de", "iata", "icao"). */
  namedetails?: Record<string, string> | null;
  /** South, north, west, east (strings). */
  boundingbox?: string[];
}

/** One Nominatim request (queued politely). `details`: with the place's extra tags, names and codes. */
export function nominatim(query: string, limit: number, details = false): Promise<NominatimResult[]> {
  return politely(async () => {
    const flag = details ? "1" : "0";
    const params = new URLSearchParams({ q: query, format: "jsonv2", limit: String(limit), addressdetails: "0", extratags: flag, namedetails: flag });
    const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
      headers: { "Accept-Language": navigator.language || "en" },
    });
    if (!response.ok) throw new Error("Place search is temporarily unavailable.");
    return response.json();
  });
}

// --- What a result is ------------------------------------------------------------

const KINDS: Record<string, string> = {
  "railway:station": "Station", "railway:halt": "Station", "public_transport:station": "Station", "public_transport:stop_area": "Station",
  "railway:subway_entrance": "Entrance", "railway:train_station_entrance": "Entrance", "entrance:main": "Entrance", "entrance:yes": "Entrance",
  "railway:platform": "Platform", "public_transport:platform": "Platform", "railway:stop": "Stop", "public_transport:stop_position": "Stop",
  "railway:tram_stop": "Tram stop", "highway:bus_stop": "Bus stop", "amenity:bus_station": "Bus station", "amenity:ferry_terminal": "Ferry terminal",
  "aeroway:aerodrome": "Airport", "aeroway:terminal": "Terminal", "aeroway:gate": "Gate",
};
/** Parts of a bigger place: shown only through the station or airport they belong to. */
const PARTS = new Set(["Entrance", "Platform", "Stop", "Tram stop", "Bus stop", "Terminal", "Gate"]);
/** Places the parts belong to. */
const HUBS = new Set(["Station", "Airport", "Bus station", "Ferry terminal"]);

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1).replace(/_/g, " ");

function kindOf(result: NominatimResult): string {
  const key = `${result.category}:${result.type}`;
  if (KINDS[key]) return KINDS[key];
  if (result.category === "entrance") return "Entrance";
  if (result.category === "place" || result.category === "boundary") return capital(result.addresstype || result.type || "place");
  return capital(result.type || result.category || "place");
}

function toPlace(result: NominatimResult): Place | null {
  const lat = Number(result.lat);
  const lng = Number(result.lon);
  if (!validPoint(lat, lng)) return null;
  const parts = result.display_name.split(",").map((part) => part.trim());
  // Keep the broad part of the address (region, country), not the street details.
  const context = parts.slice(1).filter((part) => !/^\d/.test(part)).slice(-3).join(", ");
  const box = result.boundingbox?.map(Number);
  const bounds: Place["bounds"] = box && box.length === 4 && box.every(Number.isFinite) && box[0] <= box[1] && validPoint(box[0], box[2]) && validPoint(box[1], box[3])
    ? [box[0], box[2], box[1], box[3]]
    : null;
  return { name: result.name || parts[0], context, lat, lng, kind: kindOf(result), parts: 0, bounds };
}

/**
 * Folds entrances, platforms and stops into the station (or airport) they belong to, and drops
 * duplicates of the same place, so the list shows real choices. A part with no hub nearby stays.
 */
export function foldResults(places: Place[]): Place[] {
  const near = (a: Place, b: Place, km: number) => pathKm([[a.lat, a.lng], [b.lat, b.lng]]) < km;
  const hubs = places.filter((place) => HUBS.has(place.kind));
  const kept: Place[] = [];
  for (const place of places) {
    if (PARTS.has(place.kind)) {
      const hub = hubs.find((candidate) => near(candidate, place, 0.8));
      if (hub) { hub.parts += 1; continue; }
      // Several parts of the same unlisted station: keep the first, count the rest.
      const sibling = kept.find((other) => PARTS.has(other.kind) && near(other, place, 0.5));
      if (sibling) { sibling.parts += 1; continue; }
    }
    if (kept.some((other) => other.name === place.name && other.kind === place.kind && near(other, place, 0.3))) continue;
    kept.push(place);
  }
  return kept;
}

/** Matching places, best first, with parts of stations folded in. */
/** The search answered, but knows no such place (any other error means it gave no answer). */
export class PlaceNotFound extends Error {}

export async function searchPlaces(query: string, limit = 10): Promise<Place[]> {
  const places = foldResults((await nominatim(query, limit)).map(toPlace).filter(Boolean) as Place[]);
  if (!places.length) throw new PlaceNotFound(`No place found for “${query}”. Try a nearby city or town.`);
  return places.slice(0, 6);
}

/** The best match only (used for lists of places and camera targets). */
export async function lookupPlace(query: string): Promise<Place> {
  return (await searchPlaces(query, 3))[0];
}

/**
 * A short name for a point on the map (a stop placed by hand): the nearest village, town,
 * suburb or road. One request per stop the person places; null if nothing useful comes back.
 */
export function placeNameAt(lat: number, lng: number): Promise<string | null> {
  return politely(async () => {
    const params = new URLSearchParams({ lat: String(lat), lon: String(lng), format: "jsonv2", zoom: "14", addressdetails: "1" });
    const response = await fetch(`https://nominatim.openstreetmap.org/reverse?${params}`, {
      headers: { "Accept-Language": navigator.language || "en" },
    });
    if (!response.ok) return null;
    const result = await response.json() as { name?: string; address?: Record<string, string>; error?: string };
    if (result.error) return null;
    const address = result.address ?? {};
    const name = result.name || address.village || address.town || address.city || address.suburb || address.hamlet || address.road;
    return name ? name.slice(0, 200) : null;
  }).catch(() => null);
}
