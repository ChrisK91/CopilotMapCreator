import { validPoint } from "../model/geo";

// Place search with OpenStreetMap Nominatim. Its usage policy allows at most one request per
// second and no search-as-you-type, so searches run when the person submits, one after another.

export interface Place {
  name: string;
  /** Region and country, to tell places with the same name apart. */
  context: string;
  lat: number;
  lng: number;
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

/** Up to `limit` matching places, best first. */
export function searchPlaces(query: string, limit = 5): Promise<Place[]> {
  return politely(async () => {
    const params = new URLSearchParams({ q: query, format: "jsonv2", limit: String(limit), addressdetails: "0" });
    const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
      headers: { "Accept-Language": navigator.language || "en" },
    });
    if (!response.ok) throw new Error("Place search is temporarily unavailable.");
    const results: { lat: string; lon: string; name?: string; display_name: string }[] = await response.json();
    const places = results.flatMap((match) => {
      const lat = Number(match.lat);
      const lng = Number(match.lon);
      if (!validPoint(lat, lng)) return [];
      const parts = match.display_name.split(",").map((part) => part.trim());
      const name = match.name || parts[0];
      // Keep the broad part of the address (region, country), not the street details.
      return [{ name, context: parts.slice(1).filter((part) => !/^\d/.test(part)).slice(-3).join(", "), lat, lng }];
    });
    if (!places.length) throw new Error(`No place found for “${query}”. Try a nearby city or town.`);
    return places;
  });
}

/** The best match only (used for lists of places and camera targets). */
export async function lookupPlace(query: string): Promise<Place> {
  return (await searchPlaces(query, 1))[0];
}
