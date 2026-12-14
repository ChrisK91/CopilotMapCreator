# Waypoint Slop — Route animator

Make game-show style travel maps: markers travel along your route leg by leg — by road, rail, bike, on foot, by plane or boat, or along your own GPX track — and the result is exported as an MP4 for YouTube, Reels, TikTok, WhatsApp or Instagram. It is a creative tool, not a navigation app. It runs entirely in the browser and is hosted on GitHub Pages without accounts or API keys.

## Try it locally

Requires Node.js 22 or newer.

```sh
npm install
npm run dev
```

## How it works

1. **Route** — Search places to add stops. Between two stops, pick how the marker travels:
   - 🚗 Road, 🚲 Bike, 🚶 Walk: follow the street network.
   - 🚆 Rail: follows mapped train tracks.
   - ✈️ Flight: a great-circle arc. ⛴️ Boat and ✦ Free: straight lines.
   - 📍 GPX: follows a track you load for that leg. *Import a whole trip from GPX* adds a GPX file as new stops at the end.

   Switch on **Edit on map** to tap the map to add stops, drag pins, or tap the route to add a hidden shaping point (for free-form paths). Tap ○ on a stop to hide its marker. Under **Style, camera & timing** each leg has its own marker emoji, color, line style, camera (follow the marker, show the whole leg, or look at a fixed place), zoom, pause and motion.
2. **Map style** — Pick a look (Atlas, Night, Paper, Pop), change any color, and switch place names, borders, roads, railways, parks and hill shading on or off. Choose a flat map or a globe.
3. **Video** — Choose the format (16:9, 9:16, 1:1, 4:5) and quality (720p, 1080p, 4K), add a headline and subtitle, and choose what shows on screen.
4. **Preview & export** — The preview is exactly what gets exported. Scrub to any moment, save a still image, or export an MP4. Export renders frame by frame and waits for the map to finish loading each frame, so the video never stutters; it takes longer than the video runs on slow devices. It needs a current Chrome, Edge, Safari (16.4+) or Firefox (130+).

**Save** and **Open** store the whole project as a JSON file. Files from the first version still open.

## Services

All are free community services without keys, rate limits apply and nothing is guaranteed to be available. Requests only happen when you search or change the route.

| What | Service |
|---|---|
| Map tiles and fonts | [OpenFreeMap](https://openfreemap.org) (OpenStreetMap data, OpenMapTiles schema) |
| Hill shading | Mapzen terrain tiles on AWS Open Data |
| Place search | OpenStreetMap Nominatim |
| Road routing | OSRM demo server |
| Bike and walking routing | routing.openstreetmap.de (FOSSGIS), BRouter as bike fallback |
| Rail routing | BRouter `rail` profile; stops first move to the nearest train station via Overpass |

If routing fails, the leg is drawn as a straight line and the itinerary says so. A chip on the map shows while the app waits for a server.

Videos and still images include the map credits. They can be switched off in the Video tab, but only for strictly private use: the map data licences require them whenever a video is shared.

**Share** creates a link that contains the whole trip after the `#`, so it never reaches a server. Trips too big for a link (long GPX tracks) are shared or saved as a file instead.

Export on phones may fail or come out gray at 1080p and 4K; 720p works best there.

## GitHub Pages

`.github/workflows/pages.yml` type-checks and builds the app and publishes `dist/` when changes are pushed to `main` or `master` (or when run manually). Pull requests only run the build as a check. In the repository settings, set **Pages → Build and deployment** to **GitHub Actions**.

## Project files

- `index.html`, `styles.css` — page layout, forms and look
- `src/model/` — project data, route, timeline and camera (no DOM, no map library)
- `src/services/` — place search and routing
- `src/view/` — map style, editor map, video stage, overlay, itinerary
- `src/controller/` — wiring, routing, preview and export, project files
- `ARCHITECTURE.md` — structure and design decisions
- `AGENTS.md` — contributor guidance
