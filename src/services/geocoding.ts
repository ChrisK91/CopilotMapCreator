import { validPoint } from "../model/geo";

let lastSearchAt = 0;

export async function lookupPlace(query: string) {
  if (Date.now() - lastSearchAt < 1000) {
    throw new Error("Please wait a moment before searching again.");
  }
  lastSearchAt = Date.now();
  const params = new URLSearchParams({ q: query, format: "jsonv2", limit: "1" });
  const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
    headers: { "Accept-Language": navigator.language || "en" }
  });
  if (!response.ok) throw new Error("Place search is temporarily unavailable.");
  const results = await response.json();
  if (!results.length) throw new Error("No matching place found. Try a nearby city or town.");
  const match = results[0];
  const lat = Number(match.lat);
  const lng = Number(match.lon);
  if (!validPoint(lat, lng)) throw new Error("That place returned invalid coordinates.");
  return {
    name: match.name || match.display_name.split(",")[0],
    lat,
    lng
  };
}

