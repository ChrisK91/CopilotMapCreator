# Waypoint Slop — Route Animation Sketchpad

A playful, rough-around-the-edges route animation sketchpad. This no-build static app makes illustrative travel routes and animated films; it is a creative prototype, not a navigation tool. Host it on GitHub Pages without an account or API key.

## Try it locally

Open `index.html` in a browser, or serve this folder over HTTP:

```sh
python3 -m http.server 8000
```

Then visit `http://localhost:8000`.

## Create a route

1. Search for a city, town, airport, or other place to add it as a stop. Search deliberately rather than on every keystroke.
2. Select a travel marker and optional label before adding each stop. Open **Edit label and marker** to revise its label, emoji, or color.
3. Optionally import a `.gpx` file. Import replaces the current route; up to 10,000 source points are read and simplified for display.
4. Choose how to draw the route: direct straight lines, map-clicked manual points, road routing, cycling routing, or snapping stops to nearby railway geometry. In manual mode, click the map to add route points. Railway mode only snaps each stop to a nearby mapped track; route sections between stops remain straight.
5. In **Camera motion**, set each section's duration, camera movement, line color, line style, and thickness. Set a default section duration in **Video settings**; the individual section durations add up to the preview and export length.
6. Enable **Move stop markers along the route** to animate the stop indicators as each section plays.
7. Preview the route on the map or globe, or export a WebM video. Video recording runs in the browser; keep the tab open until the download starts. Use a current browser with `MediaRecorder` support.

The interactive map uses Leaflet and OpenStreetMap tiles; its optional terrain layer uses OpenTopoMap. Place lookup uses the public OpenStreetMap Nominatim service, road geometry uses the public OSRM demo server, cycling uses the community FOSSGIS bike router, and nearby railway snapping queries the public Overpass API. These community services require no key, are rate-limited, and have no availability guarantees. Requests are made only when you search, add/remove stops, or select a route mode. If routing or railway data is unavailable, the route falls back to direct lines between the original stops. Do not use this app for navigation or high-volume requests. The exported video uses a stylized map-like background rather than third-party map tiles.

## GitHub Pages

The workflow in `.github/workflows/pages.yml` publishes the repository root to GitHub Pages when changes are pushed to `main` or `master`, and can also be run manually. In the repository settings, enable **Pages → Build and deployment → GitHub Actions**. The first deployment may take a few minutes.

## Project files

- `index.html` — app layout and controls
- `styles.css` — responsive visual styling
- `app.js` — geocoding, route editing, GPX parsing, map preview, and video export
- `AGENTS.md` — contributor and maintenance guidance