# Architecture

## Decisions

- **Vite + strict TypeScript, no UI framework.** Little configuration; the output is a static site. `base: "./"` makes it work under any GitHub Pages path.
- **MapLibre GL JS with vector tiles from OpenFreeMap.** Raster tiles can't be recolored or have parts hidden. With vector tiles the app builds its own small style (`view/mapStyle.ts`), so every color and every layer group is a setting. MapLibre also brings the globe projection, which replaced the hand-drawn globe.
- **One renderer for preview and export.** The `Stage` is a MapLibre map at a fixed frame size (short side 540 CSS px). Preview scales it to fit the screen; export raises its pixel ratio to reach 720p, 1080p or 4K. Map labels and overlay therefore look the same in preview and video.
- **Frame-by-frame MP4 export** with WebCodecs via [Mediabunny](https://mediabunny.dev). Each frame waits until the map has finished loading, so nothing is dropped (the old real-time WebM recording stuttered on slow devices). H.264 plays on WhatsApp and Instagram; VP9 is the fallback when a browser has no H.264 encoder. Mediabunny is loaded only when exporting.
- **Per-leg travel modes.** Each leg has its own mode, marker, style, camera and timing. Hidden stops (`showMarker: false`) shape free-form paths and replace the old "manual" mode. GPX tracks belong to a leg.
- **Declarative forms.** Inputs in `index.html` carry `data-bind="video.headline"` and are synced with the project by `bindForms` (`view/dom.ts`). A new setting is one line of HTML plus the field in `model/types.ts`. Only the itinerary is built in code.
- **Leaflet, the custom tile cache, the canvas globe and Overpass rail snapping were removed.** Rail legs are now routed along tracks with BRouter's `rail` profile.

## Layers

| Layer | Folder | Rules |
|---|---|---|
| Model | `src/model/` | Data and pure functions. No DOM, no MapLibre. |
| Services | `src/services/` | Network calls (search, routing). No DOM. |
| View | `src/view/` | Builds elements, map styles and frames. Decides nothing about the project. |
| Controller | `src/controller/` | Reacts to input, changes the project, tells views to redraw. |

### Data flow

```
input ──► controller changes store.project ──► notify(change)
                                                  │
     ┌────────────────────────────────────────────┤
     ▼                                            ▼
routing.ts: new leg paths ──► notify("geometry")  editor.ts / player.ts redraw
```

`model/store.ts` holds the project and the calculated route. `notify(change)` tells listeners what changed (`route`, `stops`, `look`, `geometry`, `notes`, `load`), so they can skip work: a color change doesn't re-route, a re-route doesn't rebuild forms.

### Files

| File | Purpose |
|---|---|
| `model/types.ts` | Project, stops, legs, theme, video settings |
| `model/modes.ts`, `model/themes.ts` | Travel modes and map presets with their defaults |
| `model/project.ts` | New project, save, open (with checks and migration from version 1) |
| `model/Route.ts` | The whole trip as one polyline, addressed by progress 0..1, with smoothing for the camera |
| `model/timeline.ts` | Time → leg, progress and camera blend |
| `model/camera.ts` | Follow / whole leg / fixed camera; blends between legs and zooms out on long jumps |
| `model/gpx.ts` | GPX parsing |
| `services/routing.ts`, `services/geocoding.ts` | OSRM, BRouter and Nominatim |
| `view/mapStyle.ts` | Map style, trip layers and their data, emoji marker images |
| `view/EditorMap.ts` | Interactive map with draggable pins |
| `view/Stage.ts`, `view/scene.ts`, `view/overlay.ts` | Video frame: map, what to show at time t, title/caption/progress/attribution |
| `view/itinerary.ts` | Stop cards and leg rows |
| `controller/editor.ts` | Editing stops and legs, tabs, forms |
| `controller/routing.ts` | Recalculates leg paths with straight-line placeholders and fallback; tracks waiting and failed legs |
| `controller/player.ts`, `controller/exporter.ts` | Preview, still image, MP4 export |
| `controller/files.ts` | Save and open project files; share links with the trip compressed after `#` |

## Routing

The public routers are slow and rate-limited, so `services/routing.ts` keeps requests few:

- **One request per run of legs.** Neighbouring legs with the same mode go to the server together (up to 20 stops). The answer is cut into legs at the snapped stops (`splitAtWaypoints` in `model/geo.ts`).
- **One request per second per server**, with one retry when the server is busy (429/5xx).
- **Shared and cached.** Identical requests share one fetch, and a new edit only stops *waiting* for an older request; its result still lands in the cache. Switching a leg's mode back and forth therefore costs no new requests.
- **Rail** first moves each visible stop to the nearest train station within 4 km (one Overpass request), because BRouter only finds a route when a waypoint lies next to a track. Hidden shaping points stay where they are. BRouter gets up to 65 s, matching its own one-minute limit for long routes.

While a leg waits, its note in the itinerary says so and a chip on the map shows; the notes update in place so typing in the list isn't interrupted.

## Camera

Each leg picks a camera: **follow** (smoothed position along the route, so small zigzags don't shake the picture), **whole leg** (fits the leg into the frame, below the title) or **fixed**. In the last 20 % of a leg — or during its pause — the camera blends to the next leg's view. If the two views are far apart, the zoom dips in the middle like a short flight instead of panning fast.
