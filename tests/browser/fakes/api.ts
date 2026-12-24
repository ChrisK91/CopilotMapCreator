import type { BrowserContext, Route } from "@playwright/test";
import { demTile, plainTile } from "./dem";
import { tile } from "./world";

/** What the fake servers saw, and the switches that make them fail like the real ones. One per browser context. */
export interface Fakes {
  /** Every URL asked of routing, search, flights and Overpass (the map's own tiles are not listed). */
  requests: string[];
  /** Routing requests whose URL contains any of these get a 503. */
  failRoutes: Set<string>;
  /** The rail router refuses stretches over `km`, and the next `flaky` requests, like the real one. */
  rail: { km: number | null; flaky: number };
  /** Every satellite tile asked for. */
  imagery: string[];
  /** The status a map, height or satellite tile answers with instead of its picture (null: it works). */
  tileStatus: (url: string) => number | null;
}

export const PLACES: Record<string, [number, number]> = { berlin: [52.52, 13.405], prague: [50.075, 14.437], vienna: [48.208, 16.373], paris: [48.857, 2.352] };
const CORS = { "access-control-allow-origin": "*" };

type Point = [number, number];
/** A road that wobbles a little around the straight line, so a routed leg is not a great circle. */
export function zigzag(a: Point, b: Point, n = 120): Point[] {
  return Array.from({ length: n + 1 }, (_, i): Point => [a[0] + ((b[0] - a[0]) * i) / n + 0.03 * Math.sin(i), a[1] + ((b[1] - a[1]) * i) / n + 0.02 * Math.cos(i * 1.7)]);
}
const points = (text: string, separator: string): Point[] => text.split(separator).map((p) => p.split(",").map(Number) as Point);
const chain = (pts: Point[], n: number) => pts.slice(1).reduce<Point[]>((out, b, i) => out.concat(zigzag(pts[i], b, n).slice(i ? 1 : 0)), []);
const km = (a: Point, b: Point) => 111 * Math.hypot(a[1] - b[1], (a[0] - b[0]) * Math.cos((a[1] * Math.PI) / 180));
const station = (name: string, lat: number, lon: number, type: string, category = "railway") =>
  ({ lat: String(lat), lon: String(lon), name: name.split(",")[0], display_name: name, category, type });

export function newFakes(): Fakes {
  return { requests: [], imagery: [], failRoutes: new Set(), rail: { km: null, flaky: 0 }, tileStatus: () => null };
}

/** Answers every request the app makes to a map, routing or search service; anything else is refused. */
export async function installFakes(context: BrowserContext, fakes: Fakes, origin: string) {
  await context.route("**/*", async (route: Route) => {
    const request = route.request();
    const u = request.url();
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body, headers: CORS });
    if (u.startsWith(origin)) return route.continue();
    if (u === "https://tiles.openfreemap.org/planet") return json({ tilejson: "3.0.0", tiles: ["https://tiles.openfreemap.org/test/{z}/{x}/{y}.pbf"], minzoom: 0, maxzoom: 14 });
    if (u.includes("tiles.maps.eox.at/")) fakes.imagery.push(u);
    const down = u.startsWith("https://tiles.openfreemap.org/test/") || u.includes("elevation-tiles-prod/") || u.includes("tiles.maps.eox.at/") ? fakes.tileStatus(u) : null;
    if (down) return route.fulfill({ status: down, body: "", headers: CORS });
    if (u.startsWith("https://tiles.openfreemap.org/test/")) {
      const [z, x, y] = u.split("/test/")[1].split(".")[0].split("/").map(Number);
      return route.fulfill({ body: tile(z, x, y), contentType: "application/x-protobuf", headers: CORS });
    }
    if (u.startsWith("https://tiles.openfreemap.org/fonts/")) return route.fulfill({ body: "", contentType: "application/x-protobuf", headers: CORS });
    if (u.includes("elevation-tiles-prod/terrarium")) {
      const [z, x, y] = u.split("/terrarium/")[1].split(".")[0].split("/").map(Number);
      return route.fulfill({ body: demTile(z, x, y), contentType: "image/png", headers: CORS });
    }
    if (u.includes("tiles.maps.eox.at/")) return route.fulfill({ body: plainTile(0, 60, 255), contentType: "image/png", headers: CORS });
    if (u.includes("nominatim") && u.includes("/reverse")) {
      fakes.requests.push(u);
      const q = new URL(u).searchParams;
      const [la, lo] = [Number(q.get("lat")), Number(q.get("lon"))];
      const near = Object.entries(PLACES).find(([, [a, b]]) => Math.abs(a - la) < 0.3 && Math.abs(b - lo) < 0.4);
      const name = near ? near[0][0].toUpperCase() + near[0].slice(1) : "Lakeside";
      return json({ name, address: { village: name } });
    }
    if (u.includes("nominatim")) {
      fakes.requests.push(u);
      const q = decodeURIComponent((u.split("q=")[1] ?? "").split("&")[0].replace(/\+/g, " ")).toLowerCase();
      if (q === "springfield") return json([["Illinois, United States", 39.78, -89.65, "Sangamon County"], ["Massachusetts, United States", 42.1, -72.59, "Hampden County"], ["Missouri, United States", 37.21, -93.29, "Greene County"]]
        .map(([state, lat, lon, county]) => ({ lat: String(lat), lon: String(lon), name: "Springfield", display_name: `Springfield, ${county}, ${state}` })));
      if (q === "wien hbf") return json([
        station("Wien Hauptbahnhof, Eingang Süd, Favoriten, Wien, Österreich", 48.1849, 16.3772, "subway_entrance"),
        station("Wien Hauptbahnhof, Favoriten, Wien, Österreich", 48.1852, 16.3766, "station"),
        station("Wien Hauptbahnhof, Bahnsteig 3, Wien, Österreich", 48.1855, 16.376, "platform", "public_transport"),
        station("Graz Hauptbahnhof, Graz, Steiermark, Österreich", 47.0722, 15.4167, "station"),
      ]);
      if (q === "mallorca") return json([{ lat: "39.61", lon: "2.99", name: "Mallorca", display_name: "Mallorca, Illes Balears, España", category: "place", type: "island", boundingbox: ["39.26", "39.96", "2.30", "3.48"] }]);
      if (q === "fra airport" || q === "jfk airport") {
        const code = q.slice(0, 3).toUpperCase();
        // Like the live server: the code comes with the names, which have to be asked for.
        if (new URL(u).searchParams.get("namedetails") !== "1") return json([]);
        const [lat, lng] = code === "FRA" ? [50.0379, 8.5622] : [40.6413, -73.7781];
        return json([{ lat: String(lat), lon: String(lng), name: `${code} Airport`, display_name: `${code} Airport`, category: "aeroway", type: "aerodrome", extratags: { aerodrome: "international" }, namedetails: { iata: code, name: `${code} Airport` } }]);
      }
      if (q === "nowhereville") return json([]);
      const [lat, lng] = PLACES[q] ?? [50, 10];
      const title = q.replace(/\b\w/g, (c) => c.toUpperCase());
      return json([{ lat: String(lat), lon: String(lng), name: title, display_name: title }]);
    }
    if (u.includes("api.adsbdb.com")) {
      fakes.requests.push(u);
      if (u.endsWith("/LH400")) {
        const airport = (name: string, iata: string, latitude: number, longitude: number) => ({ name, iata_code: iata, icao_code: `X${iata}`, latitude, longitude });
        return json({ response: { flightroute: { callsign: "DLH400", callsign_iata: "LH400", airline: { name: "Lufthansa" },
          origin: airport("Frankfurt am Main Airport", "FRA", 50.0379, 8.5622), destination: airport("John F Kennedy International Airport", "JFK", 40.6413, -73.7781) } } });
      }
      return json({ response: "unknown callsign" }, 404);
    }
    if (u.includes("/route/v1/driving/")) {
      fakes.requests.push(u);
      const pts = points(u.split("/driving/")[1].split("?")[0], ";").map((p) => p.map(Number) as Point);
      if ([...fakes.failRoutes].some((k) => u.includes(k))) return route.fulfill({ status: 503, body: "down", headers: CORS });
      return json({ code: "Ok", routes: [{ geometry: { coordinates: chain(pts, 120) } }], waypoints: pts.map((p) => ({ location: p })) });
    }
    if (u.includes("overpass")) {
      fakes.requests.push(u);
      const body = decodeURIComponent(request.postData() ?? "");
      const elements = [...body.matchAll(/around:\d+,([-\d.]+),([-\d.]+)/g)].map((m, id) => ({ type: "node", id, lat: Number(m[1]) + 0.01, lon: Number(m[2]) + 0.01, tags: { railway: "station" } }));
      return json({ elements });
    }
    if (u.includes("brouter.de/brouter")) {
      const q = new URL(u).searchParams;
      fakes.requests.push(u);
      const pts = points(q.get("lonlats")!, "|");
      // Like the real server, refuse searches it can't finish (here: any stretch over the limit).
      if (fakes.rail.flaky > 0) {
        fakes.rail.flaky -= 1;
        return route.fulfill({ status: 400, body: "operation killed by thread-priority-watchdog after 12 seconds\n", headers: CORS });
      }
      if (fakes.rail.km && pts.slice(1).some((b, i) => km(pts[i], b) > fakes.rail.km!)) return route.fulfill({ status: 400, body: "no track found at pass=0\n", headers: CORS });
      return json({ type: "FeatureCollection", features: [{ type: "Feature", properties: { profile: q.get("profile") }, geometry: { type: "LineString", coordinates: chain(pts, 60) } }] });
    }
    return route.abort();
  });
}
