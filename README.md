# Waypoint Slop — Route animator

Make game-show style travel maps: markers travel along your route leg by leg — by road, rail, bike, on foot, by plane or boat, or along your own GPX track — and the result is exported as an MP4 for YouTube, Reels, TikTok, WhatsApp or Instagram. It is a creative tool, not a navigation app. It runs entirely in the browser and is hosted on GitHub Pages without accounts or API keys.

## Try it locally

Requires Node.js 22 or newer.

```sh
npm install
npm run dev
```

Browser tests (Playwright, with fake map and search servers) are in [`tests/e2e/`](tests/e2e/README.md). The design rules are in [DESIGN.md](DESIGN.md), and `/design.html` shows every design token and control in light and dark.

## How it works

1. **Route** — Search places to add stops. If a name is ambiguous, pick the right place from a short list that says what each result is (Station, City, Airport…), with entrances and platforms folded into their station; while you move through the list, the map shows where each result is. Type a flight number (LH400) or two airport codes (FRA - JFK) to add both airports with a flight between them; a town whose name only looks like two codes (Neu-Ulm) is still found as a place. Tap ＋ on a stop to add the next stops after it instead of at the end; type or paste several at once ("Berlin; Prague; Vienna", or one per line). A stop in the wrong place can be fixed under its **More** → *Find the right place*. Drag ⠿ to reorder stops. Between two stops, pick how the marker travels:
   - 🚗 Road, 🚲 Bike, 🚶 Walk: follow the street network.
   - 🚆 Rail: follows mapped train tracks.
   - ✈️ Flight: a great-circle arc. ⛴️ Boat and ✦ Free: straight lines.
   - 📍 GPX: follows a track you load for that leg. *Import a whole trip from GPX* adds a GPX file as new stops at the end.

   A new trip starts with four choices: search a place, start from the demo, build it **from your photos**, or import GPX. *From your photos* (also in the ⋯ menu, or drop photos on the page) reads where and when each photo was taken, groups them into places and shows them for checking: untick places (single photos taken on the way start unticked), rename them, pick another photo, change how you travelled between them. The places become stops with names, "Day 2" labels, an arrival photo each, and trip-clock times from the photos; an overnight stay becomes a wait. The photos stay in your browser. On Android, the system photo picker removes the location from photos before giving them to any website (Android's privacy rule; the photos keep it), so pick them on a computer. On iPhone, switch on *Options → Location* in the photo picker. The app says so when no photo has a location. The itinerary keeps each stop and leg to one short row; tap one to open it (one at a time). An open leg shows how it travels and how long it takes; a stop's ⋯ menu adds stops after it, finds the right place, hides its marker (a bend point: the route still passes there, and the legs on both sides play as one leg, with one caption, one pace and one motion curve) or removes it. Moving a stop up or down brings the leg that leads to it along. Opening a stop or leg highlights it on the map, and clicking a pin, a route line or a timeline segment opens it in the list. **Right-click the map** (long-press on phones) to add a stop right there — it gets the name of the place — or to shape a leg. Switch on **Edit on map** to tap the map to add stops, drag pins, or tap the route to bend it there. Under **Style, camera & more** each leg has its own marker emoji, color, line style, camera (follow the marker, show the whole leg, or look at a fixed place), zoom, pause and motion. Camera and zoom start as *Video setting*: the Video tab's **Camera** section sets them for all legs, with where the marker sits in the frame, how far the camera looks ahead and how it moves from leg to leg.
   **Pace:** legs last longer the further they go (automatic, marked "auto"), or all the same; a factor makes the whole video slower or faster. Changing a leg's seconds fixes them; ↺ makes it automatic again. The Video tab keeps format, text, on-screen options and pace in view; **Fine-tuning** folds away *Opening & ending*, *Route & photos* and *Timing*, each showing what it is set to. **Opening & ending:** the video starts on the whole trip, flies to the first leg and ends on the whole trip with a distance card (each configurable or off). **Arrival photos** (switch on in the ⋯ menu): up to six photos per stop play as a short slideshow when the marker arrives.
   **Steps to a video:** a row of four steps (Places, Look, Format, Export) shows the way through the app; close it with ×, bring it back from the ⋯ menu. **Mini** (on a computer) plays a small live video next to the editor. Before an export, the preview says roughly how long it takes and how big the file gets, and the screen stays awake while it renders.

   The **timeline** under the map shows every leg as a segment with where it goes (or, where a bar is too narrow, the stop's number as on the map pins) and each team's marker; drag a segment's right edge to make the leg longer or shorter. Every number has − / + buttons. **Pictures on the map** puts your own images on the map (they can fade in at a set second), and each stop and moving marker can use a picture instead of a dot or emoji. **Team marker:** tap the active team's chip (or the row under the chips) for its name, colour and marker: a letter, word, emoji, flag or picture that stays the same on every leg, with an optional small travel-mode badge. The chips, the timeline and the video's team legend all show the marker as the video draws it. A single flag is drawn from a bundled flag picture, so it looks the same on every device (Windows otherwise shows flags as two letters).

   **Timing** (Video tab): by default every leg lasts a number of seconds. Switch to the **trip clock** to give legs real times of day instead (🕘 on each leg; empty times are estimated). Teams can then start late, wait, take detours and meet when their times match; "Leave with Team X" copies another team's departure. Choose how many video seconds one trip hour takes, skip quiet parts where nobody moves, and show a clock, waiting badges and meet-up flashes in the video.

   **Teams** (switch on in the ⋯ menu): several markers race at the same time. Teams can start together, split, *meet* at another team's stop or *ride with* another team; shared stretches are drawn as one line. When markers come close they can group into one ("+1"), travel side by side, or melt into one combined marker with a slice per team; set the default under Video, and per leg under *Style, camera & timing*. A **leaderboard** in the corner shows who leads; a leg can end with an **event** (a challenge, a penalty) shown as a banner. **Per team** in the preview exports one video for each team, each following its team. New here? Load the example race from the empty itinerary.
2. **Map style** — Pick one of ten styles, each made for a use: Atlas (any trip), Journal (travel blogs), Pop (YouTube and show-style videos), Night (reels), Mono (presentations), Pastel (Instagram), Outdoor (hiking and cycling, with hill shading), Rail (train trips, with railways and stations), Blueprint and Ink (print). Choose how much the map shows (**Minimal**, **Balanced**, **Detailed**), whether place names are local, English or both, and a flat map or a globe.

   **3D view** (an extra under Projection): *2D* (default) keeps the map flat and north up; *Tilted* leans it back by 45°; *Free 3D* tilts (up to 70°) and turns freely, with sliders or on the map itself (two fingers, the compass, Shift + arrow keys); the video uses the angle the map shows, and opening and ending tilt less. *Turn with the route* makes the camera face the way the marker travels (a chase view) on legs that follow it. Each leg can have its **own angle** (under "Style, camera & more"): while that leg is open, the map shows its angle and tilting or turning the map changes it. With a tilted map, **Terrain** (with a height factor) and **3D buildings** can be switched on. The route lies on the ground; markers and names float just above it.

   **Place names** can be local (Wien), translated into a chosen language (Vienna, Wien, Vienne…; the local name where there is no translation) or both.

   **Fine-tune every layer** gives full control over 20 layers in four groups (land and water, roads and railways, borders, names). Each has a switch, a color, a strength, and a zoom ruler: drag it to choose from which zoom the layer appears. A line on every ruler shows the map's current zoom, layers not visible there are dimmed, and *Zoom map here* jumps to where a layer shows. Also: land and space colors, text size, and a glow or outline for the route. **Save as my style** keeps a look in this browser for other trips. **Export** downloads a look as a small `.waypoint-style.json` file and **Import style** adds one; **Share style** copies a short link that adds the look to the other person's styles without touching their trip.
3. **Video** — While this tab is open, the map shows the video frame for the chosen format. Choose the format (16:9, 9:16, 1:1, 4:5) and quality (720p, 1080p, 4K), add a headline and subtitle, and choose what shows on screen.
   **Camera steps** (a leg's *Style, camera & more*): the zoom can change along a leg (out once the marker has left a city, in on an airport), and *After arriving* the camera can show an area (search e.g. "Mallorca": the whole island) or the whole trip during the pause, then move on; a stop's ⋯ menu has a shortcut. A fixed camera stands still for the whole leg. A leg's settings are grouped into *Look*, *Camera*, *Timing* and, with teams, *Teams*.

   **Moving marker** (under the itinerary, or per team): each leg's emoji by default, or a fixed letter, word, emoji, flag or picture, with an optional small badge for the travel mode. A new leg's look fades in.

4. **Preview & export** — The preview is exactly what gets exported. **✂ Parts** cuts the trip at stops into short clips (automatically, at most so many seconds each, or at the stops you tick): each part starts and ends on an overview of its own stretch, can show "Part 2/4 · Berlin → Prague", and exports as its own MP4. Export one part or all of them; on phones they can be shared together. Each part can start and end on an overview of its stretch, or right on the marker. Scrub to any moment, save a still image, or export an MP4. Export renders frame by frame and waits for the map to finish loading each frame, so the video never stutters; it takes longer than the video runs on slow devices. It needs a current Chrome, Edge, Safari (16.4+) or Firefox (130+).

The **trip check** (⚠ or ⓘ next to Preview) lists what's worth a look before exporting: legs that fell back to straight lines, GPX legs without a track, impossible times, teams without a route, map credits switched off, a vertical video over a minute. Each item jumps to its leg, stop or setting. Short hints show once when they help. Press **?** for keyboard shortcuts (`/` search, `J`/`K` next and previous stop or leg, `Delete`, `E`, `F`, `P`, `1`–`3`). On phones the editor is a sheet under the map: drag or tap its handle to make it smaller or larger.

The trip is kept in your browser between visits, with undo and redo (↶ ↷, Ctrl+Z). **History & versions** in the ⋯ menu lists the recent steps (go back several at once) and keeps named versions of the trip in this browser. **Save as file** and **Open file** in the ⋯ menu store the whole project as JSON; files from earlier versions still open. The ⋯ menu also switches between light and dark.

## Services

All are free community services without keys, rate limits apply and nothing is guaranteed to be available. Requests only happen when you search or change the route.

| What | Service |
|---|---|
| Map tiles and fonts | [OpenFreeMap](https://openfreemap.org) (OpenStreetMap data, OpenMapTiles schema) |
| Hill shading | Mapzen terrain tiles on AWS Open Data |
| Place search, names for stops put on the map | OpenStreetMap Nominatim |
| Road routing | OSRM demo server |
| Bike and walking routing | routing.openstreetmap.de (FOSSGIS), BRouter as bike fallback |
| Rail routing | BRouter `rail` profile; stops first move to the nearest train station via Overpass |

If routing fails, the leg is drawn as a straight line and the itinerary says so. A chip on the map shows while the app waits for a server.

Videos and still images include the map credits. They can be switched off in the Video tab, but only for strictly private use: the map data licences require them whenever a video is shared.

**Share** creates a link that contains the whole trip after the `#`, so it never reaches a server. Trips too big for a link (long GPX tracks) are shared or saved as a file instead.

Export on phones may fail or come out gray at 1080p and 4K, so new trips start at 720p on phones. After exporting on a phone, **Share video…** sends it straight to WhatsApp, Instagram and other apps.

## GitHub Pages

`.github/workflows/pages.yml` type-checks and builds the app and publishes `dist/` when changes are pushed to `main` or `master` (or when run manually). Pull requests only run the build as a check. In the repository settings, set **Pages → Build and deployment** to **GitHub Actions**.

## Project files

- `index.html`, `styles.css` — page layout, forms and look
- `src/model/` — project data, route, timeline and camera (no DOM, no map library)
- `src/services/` — place search and routing
- `src/view/` — map style, editor map, video stage, overlay, itinerary
- `src/controller/` — wiring, routing, teams, undo and autosave, preview and export, project files
- `ARCHITECTURE.md` — structure and design decisions
- `AGENTS.md` — contributor guidance
