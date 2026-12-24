import { validPoint } from "../model/geo";
import { nominatim } from "./geocoding";

// Flights: a flight number gives its two airports (adsbdb, a free public API built on a
// community-kept route list without accuracy guarantees), or two airport codes are looked up
// directly. The app draws the flight as an arc between the airports; the path actually flown
// would need aircraft tracking data, which isn't freely available.

export interface Airport {
  code: string;
  name: string;
  lat: number;
  lng: number;
}

export interface Flight {
  number: string;
  airline: string;
  from: Airport;
  to: Airport;
}

/** "LH400", "lh 400", "U2 1234", "DLH400" (ICAO callsign). */
const FLIGHT_NUMBER = /^([A-Z]{2}|[A-Z]\d|\d[A-Z]|[A-Z]{3})\s?(\d{1,4}[A-Z]?)$/i;
/** "FRA-JFK", "fra → jfk", "FRA to JFK". */
const AIRPORT_PAIR = /^([A-Z]{3})\s*(?:-|–|—|→|->|>|to)\s*([A-Z]{3})$/i;

export const flightNumberIn = (query: string) => {
  const match = FLIGHT_NUMBER.exec(query.trim());
  return match ? `${match[1]}${match[2]}`.toUpperCase() : null;
};
export const airportPairIn = (query: string) => {
  const match = AIRPORT_PAIR.exec(query.trim());
  return match ? [match[1].toUpperCase(), match[2].toUpperCase()] as const : null;
};

/**
 * Whether a query that looks like an airport pair is clearly one. "Neu-Ulm" looks like two codes (NEU-ULM), so only
 * clear code input counts as airports at once: capitals, spaces around the dash, an arrow or "to". Otherwise places come first.
 */
export const clearlyAirportCodes = (query: string) =>
  airportPairIn(query) !== null && (query.trim() === query.trim().toUpperCase() || /\s(?:-|–|—|→|>|to)\s|→|>|\sto\s/i.test(query));

const airportOf = (raw: any): Airport | null => {
  const lat = Number(raw?.latitude);
  const lng = Number(raw?.longitude);
  if (!validPoint(lat, lng)) return null;
  return { code: String(raw.iata_code || raw.icao_code || "").slice(0, 4), name: String(raw.name || raw.municipality || "Airport").slice(0, 120), lat, lng };
};

/** The two airports of a flight number, or null if it isn't known. */
export async function lookupFlight(number: string): Promise<Flight | null> {
  const response = await fetch(`https://api.adsbdb.com/v0/callsign/${encodeURIComponent(number)}`, { signal: AbortSignal.timeout(10000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("The flight lookup is not available right now.");
  const route = (await response.json())?.response?.flightroute;
  const from = airportOf(route?.origin);
  const to = airportOf(route?.destination);
  if (!route || !from || !to) return null;
  return { number: String(route.callsign_iata || route.callsign || number), airline: String(route.airline?.name ?? "").slice(0, 80), from, to };
}

/** An airport by its three-letter IATA code. */
export async function lookupAirport(code: string): Promise<Airport | null> {
  const results = await nominatim(`${code} airport`, 8, true);
  const airports = results.filter((result) => result.category === "aeroway" && result.type === "aerodrome");
  // Nominatim gives the code with the names (before: with the extra tags).
  const match = airports.find((result) => (result.namedetails?.iata ?? result.extratags?.iata)?.toUpperCase() === code) ?? null;
  if (!match) return null;
  return { code, name: match.name || match.display_name.split(",")[0], lat: Number(match.lat), lng: Number(match.lon) };
}
