import { validPoint } from "../model/geo";
import type { LatLng, Stop } from "../model/types";

export async function fetchJson(url: string, timeoutMs = 20000): Promise<any> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`Routing service returned ${response.status}.`);
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}

export function routeCoordinatesFromResponse(data: any): LatLng[] {
  const coordinates: [number, number][] = data.routes && data.routes[0] && data.routes[0].geometry
    ? data.routes[0].geometry.coordinates
    : data.features && data.features[0] && data.features[0].geometry
      ? data.features[0].geometry.coordinates
      : data.geometry && data.geometry.coordinates;
  if (!Array.isArray(coordinates) || coordinates.length < 2 || coordinates.some(([lng, lat]) => !validPoint(lat, lng))) {
    throw new Error("The routing service returned invalid route geometry.");
  }
  return coordinates.map(([lng, lat]) => [lat, lng]);
}

const QUERY = "overview=full&geometries=geojson&steps=false";

async function osrm(base: string, stops: Stop[]): Promise<LatLng[]> {
  const path = stops.map((stop) => `${stop.lng},${stop.lat}`).join(";");
  const data = await fetchJson(`${base}/${path}?${QUERY}`);
  if (data.code !== "Ok" || !data.routes?.[0]) throw new Error("No route was found.");
  return routeCoordinatesFromResponse(data);
}

/** Straßen- oder Fahrradroute. `fallback` ist true, wenn BRouter einspringen musste. */
export async function findRoute(stops: Stop[], mode: string): Promise<{ coordinates: LatLng[]; fallback: boolean }> {
  if (mode !== "cycle") {
    return { coordinates: await osrm("https://router.project-osrm.org/route/v1/driving", stops), fallback: false };
  }
  try {
    return { coordinates: await osrm("https://routing.openstreetmap.de/routed-bike/route/v1/driving", stops), fallback: false };
  } catch (primary) {
    const parameters = new URLSearchParams({
      lonlats: stops.map((stop) => `${stop.lng},${stop.lat}`).join("|"),
      profile: "trekking",
      alternativeidx: "0",
      format: "geojson",
    });
    try {
      const data = await fetchJson(`https://brouter.de/brouter?${parameters}`);
      return { coordinates: routeCoordinatesFromResponse(data), fallback: true };
    } catch (secondary) {
      throw new Error(`Cycling route unavailable (${(primary as Error).message}; fallback: ${(secondary as Error).message}).`);
    }
  }
}
