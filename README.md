# Waypoint Slop — Route Animation Sketchpad

A playful, rough-around-the-edges route animation sketchpad. This static app makes illustrative travel routes and animated films; it is a creative prototype, not a navigation tool. Host it on GitHub Pages without an account or API key.

## Try it locally

Requires Node.js 22 or newer.

```sh
npm install
npm run dev
```

## Create a route

1. Search for a city, town, airport, or other place to add it as a stop. Search deliberately rather than on every keystroke.
2. Select a travel marker and optional label before adding each stop. Open **Waypoint details** (or **Waypoint & section settings** when the stop has an outgoing section) to revise its label, marker icon, or color.
3. Optionally import a `.gpx` file. Import replaces the current route; up to 10,000 source points are read and simplified for display.
4. Choose how to draw the route: direct great-circle lines, map-edited points, road routing, cycling routing, or snapping stops to nearby railway geometry. Enable **Edit route** above the map to add stops by clicking or reposition existing stops by dragging. Keyboard users can focus the map and press Enter to add a stop at its center. Editing a stop refreshes the selected route mode. Railway mode only snaps each stop to a nearby mapped track; it does not calculate rail-network paths and connects the stops directly.
5. Reorder stops by dragging their handle or using the **Move up** and **Move down** buttons. Open **Waypoint & section settings** on a stop to edit its label and marker plus the outgoing section's duration, zoom, camera movement, transition easing, freeze behavior, line color, line style, and thickness. Changing a section's zoom previews its camera framing on the interactive map. Use the timeline's arrowheads to adjust a section by one second, or scrub the playhead to inspect a point in the route. A section can pause the traveler at its end, or lock the camera at its start while the traveler continues.
6. Enable **Move stop markers along the route** to animate the stop indicators as each section plays. The separate **Show follow marker** setting controls the traveling marker; its icon, color, and size can be changed.
7. Preview the route on the map or orthographic globe, or export a WebM video. The video can use actual 2D map tiles or a globe projected from map imagery. Headline, secondary text, and stop labels are independently optional; headline and secondary text are editable. Enable **Full-screen map only** to fill the video with the selected map view and hide text and progress graphics; required map attribution remains visible. Straight, rail, and imported-track segments are sampled along great-circle arcs so long-distance travel follows the curvature of the Earth. Video recording runs in the browser; keep the tab open until the download starts. Use a current browser with `MediaRecorder` support.
8. Use **Export settings**, **Import settings**, or **Share settings** to save and restore the complete route and video configuration as a versioned JSON project. Import replaces the current in-memory project after validating the file. Share uses the browser's file sharing when supported, otherwise it copies the project JSON to the clipboard.

The interactive map and exported video use OpenStreetMap tiles; the optional terrain layer uses OpenTopoMap. Video exports retain visible map attribution and fall back to a simplified map if tiles are unavailable. Place lookup uses the public OpenStreetMap Nominatim service, road geometry uses the public OSRM demo server, cycling tries the community FOSSGIS bike router and then BRouter, and nearby railway snapping tries public Overpass API instances. These community services require no key, are rate-limited, and have no availability guarantees. Requests are made only when you search, preview a 3D globe, export a video, edit stops, or select a route mode. If routing or railway data is unavailable, the route falls back to direct lines between the original stops. Do not use this app for navigation or high-volume requests.

## GitHub Pages

The workflow in `.github/workflows/pages.yml` builds the app (TypeScript check and Vite build) and publishes `dist/` to GitHub Pages when changes are pushed to `main` or `master`, and can also be run manually. Pull requests only run the build as a check. In the repository settings, enable **Pages → Build and deployment → GitHub Actions**. The first deployment may take a few minutes.

## Project files

- `index.html` — app layout and controls
- `styles.css` — responsive visual styling
- `src/model/` — Zustand, Route, Timeline, Geometrie (ohne DOM)
- `src/services/` — Ortssuche, Routing, Gleise, Kartenkacheln
- `src/view/` — Stoppliste, Timeline, Karte, Videobild
- `src/controller/` — Ereignisse, Vorschau, Export, Projektdatei
- `ARCHITECTURE.md` — Aufbau und Entscheidungen
- `AGENTS.md` — contributor and maintenance guidance