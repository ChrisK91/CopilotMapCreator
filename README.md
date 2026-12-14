# Waypoint — Travel Route Studio

A no-build, static web app for planning a travel route and exporting an animated route film. The app can be hosted on GitHub Pages and does not need an account, API key, or paid service.

## Try it locally

Open `index.html` in a browser, or serve this folder over HTTP:

```sh
python3 -m http.server 8000
```

Then visit `http://localhost:8000`.

## Create a route

1. Search for a city, town, airport, or other place to add it as a stop. Search deliberately rather than on every keystroke.
2. Select a travel marker and optional label before adding each stop. Reorder by removing and re-adding stops.
3. Optionally import a `.gpx` file. Import replaces the current route; up to 10,000 source points are read and simplified for display.
4. Choose video resolution, default section duration, transition, map/globe view, and camera zoom. Set an individual duration for each route section in **Camera motion**; section durations add up to the preview and export length.
5. In **Camera motion**, set each leg to follow the route or hold on a searched country/place. A fixed camera without a selected center holds midway between that leg's stops. Enable **Move stop markers along the route** to animate the stop indicators as each section plays.
6. Preview the route on the map or globe, or export a WebM video. Video recording runs in the browser; keep the tab open until the download starts. Use a current browser with `MediaRecorder` support.

The interactive map uses Leaflet and OpenStreetMap tiles; its optional terrain layer uses OpenTopoMap. Place lookup uses the public OpenStreetMap Nominatim service; road geometry uses the public OSRM demo server, which snaps route stops to routable roads. These community endpoints require no key, but are rate-limited and are not guaranteed production services. If routing is unavailable, the route is shown as direct lines between stops. Do not use this app for high-volume geocoding or routing. The exported video uses a stylized, map-like background rather than embedding third-party map tiles.

## GitHub Pages

The workflow in `.github/workflows/pages.yml` publishes the repository root to GitHub Pages when changes are pushed to `main` or `master`, and can also be run manually. In the repository settings, enable **Pages → Build and deployment → GitHub Actions**. The first deployment may take a few minutes.

## Project files

- `index.html` — app layout and controls
- `styles.css` — responsive visual styling
- `app.js` — geocoding, route editing, GPX parsing, map preview, and video export
- `AGENTS.md` — contributor and maintenance guidance