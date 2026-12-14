import type { LatLng } from "../model/types";

interface RailWay {
  geometry: { lat: number; lon: number }[];
}

export async function snapStopsToRail(waypoints: LatLng[]): Promise<LatLng[]> {
  const aroundQueries = waypoints.map(([lat, lng]) =>
    `way(around:500,${lat},${lng})["railway"~"^(rail|light_rail|subway|tram|narrow_gauge)$"];`
  );
  const query = `[out:json][timeout:25];(${aroundQueries.join("")});out geom;`;
  const endpoints = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://overpass.private.coffee/api/interpreter"
  ];
  let data: any;
  let railWays: RailWay[] = [];
  let lastError: Error | undefined;
  for (const endpoint of endpoints) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 28000);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
        body: `data=${encodeURIComponent(query)}`,
        signal: controller.signal
      });
      if (!response.ok) throw new Error(`Rail data service returned ${response.status}.`);
      const responseText = await response.text();
      if (responseText.length > 5 * 1024 * 1024) throw new Error("Rail data response was too large.");
      data = JSON.parse(responseText);
      railWays = (data.elements || []).filter((element: RailWay) => element.geometry && element.geometry.length > 1);
      if (!railWays.length) {
        lastError = new Error("No nearby rail tracks were found.");
        data = null;
        continue;
      }
      break;
    } catch (error) {
      lastError = error as Error;
    } finally {
      clearTimeout(timeout);
    }
  }
  if (!data) throw new Error(lastError && lastError.message ? lastError.message : "Rail data is unavailable.");
  return waypoints.map(([lat, lng]) => {
    let closest: LatLng | null = null;
    let closestDistance = Infinity;
    railWays.forEach((way) => {
      way.geometry.slice(1).forEach((point, index) => {
        const first = way.geometry[index];
        const scaleLng = Math.cos(lat * Math.PI / 180) * 111320;
        const scaleLat = 111320;
        const dx = (point.lon - first.lon) * scaleLng;
        const dy = (point.lat - first.lat) * scaleLat;
        const denominator = dx * dx + dy * dy;
        const ratio = denominator ? Math.max(0, Math.min(1, (((lng - first.lon) * scaleLng * dx) + ((lat - first.lat) * scaleLat * dy)) / denominator)) : 0;
        const snappedLat = first.lat + (point.lat - first.lat) * ratio;
        const snappedLng = first.lon + (point.lon - first.lon) * ratio;
        const distance = Math.hypot((snappedLat - lat) * scaleLat, (snappedLng - lng) * scaleLng);
        if (distance < closestDistance) {
          closestDistance = distance;
          closest = [snappedLat, snappedLng];
        }
      });
    });
    if (!closest || closestDistance > 500) throw new Error("A stop is more than 500 m from a mapped rail track.");
    return closest;
  });
}

