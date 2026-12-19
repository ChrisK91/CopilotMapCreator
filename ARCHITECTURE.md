# Architecture

## Decisions

- **One stylesheet with design tokens.** `styles.css` starts with the tokens (colour, type, shape, elevation, motion) and uses only them; `design.html` is a second Vite page that shows every token and control in light and dark. DESIGN.md has the rules.
- **Vite + strict TypeScript, no UI framework.** Little configuration; the output is a static site. `base: "./"` makes it work under any GitHub Pages path.
- **MapLibre GL JS with vector tiles from OpenFreeMap.** Raster tiles can't be recolored or have parts hidden. With vector tiles the app builds its own small style (`view/mapStyle.ts`), so every color and every layer group is a setting. MapLibre also brings the globe projection, which replaced the hand-drawn globe.
- **One renderer for preview and export.** The `Stage` is a MapLibre map at a fixed frame size (short side 540 CSS px). Preview scales it to fit the screen; export raises its pixel ratio to reach 720p, 1080p or 4K. Map labels and overlay therefore look the same in preview and video.
- **Frame-by-frame MP4 export** with WebCodecs via [Mediabunny](https://mediabunny.dev). Each frame waits until the map has finished loading, so nothing is dropped (the old real-time WebM recording stuttered on slow devices). H.264 plays on WhatsApp and Instagram; VP9 is the fallback when a browser has no H.264 encoder. Mediabunny is loaded only when exporting.
- **Per-leg travel modes.** Each leg has its own mode, marker, style, camera and timing. Hidden stops (`showMarker: false`) shape free-form paths and replace the old "manual" mode. GPX tracks belong to a leg.
- **Declarative forms.** Inputs in `index.html` carry `data-bind="video.headline"` and are synced with the project by `bindForms` (`view/dom.ts`). A new setting is one line of HTML plus the field in `model/types.ts`. Only the itinerary is built in code.
- **Teams share stops by id.** `project.stops` is a pool; each team has its own ordered `stopIds` and legs (`legs[i]` goes from `stopIds[i]` to `stopIds[i + 1]`). Where two teams list the same stops they travel the same stretch, where the lists differ the route splits, and a shared stop later joins them again. See [Teams](docs/areas/teams.md).
- **Undo, redo and autosave use whole-project snapshots** (the same JSON as a saved file). That is simpler and safer than recording each edit, and projects are small. Structural edits are one step each; quick style tweaks within half a second are grouped. The latest snapshot is kept in `localStorage`, in this browser only.
- **Pictures are embedded** as small data URLs (shrunk to 256 px as WebP), so a project file stays self-contained and nothing is uploaded. Trips with pictures are usually too big for a share link and are shared as a file instead.
- **A look is a list of layers.** `theme.layers` holds, for each of 20 layers, whether it shows, its color, its strength and the zoom it appears from (`model/themes.ts`). A style (`PRESETS`) is a palette plus a detail level and a few extras; a detail level only switches layers and their zooms, so colors survive changing it. The tab and the style builder both read the same `LAYERS` list, so adding a layer means one entry there and one in `mapLayers`/`nameLayers`. Looks from older files (eight colors and a few switches) are converted on opening. A look can also travel alone: a style file (`format: "waypoint-slop-style"`, `version: 1`, `name`, `theme`) or a `#style=` link; both are read with the same checks as a project's look (`readStyle`) and are added to the receiver's saved styles. Fine-tuning edits the project directly through `data-bind`, so the map redraws as you drag; restyles are coalesced to one per frame.
- **Fades instead of pop-in.** Layers that start at a zoom level fade in over one zoom level (`fadeIn` in `view/mapStyle.ts`), and hill shading grows in gently. Export can't use MapLibre's time-based fading, because every frame must be complete when it is copied. The tiles themselves switch level at every whole zoom, and each level brings whole classes of features (roads, woods, rank bands of names). In the video those groups fade in time instead: `levelFades` (`view/scene.ts`) looks at the camera's zoom 0.6 s either side of the moment, and the Stage sets one global-state value per level (`FADE_LEVELS` in `view/mapStyle.ts`). Features fade in after the zoom rises into their level and out before it falls below it. It depends only on the camera over time, so preview, scrubbing and export agree, and a camera that stays on one level looks as before. Editor maps keep every level at 1.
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

`model/store.ts` holds the project, the active team and the calculated routes (one per team). `notify(change)` tells listeners what changed (`route`, `stops`, `look`, `geometry`, `notes`, `team`, `load`, `history`), so they can skip work: a color change doesn't re-route, a re-route doesn't rebuild forms, undo keeps the map where it is.

### Files

| File | Purpose |
|---|---|
| `model/types.ts` | Project, stops, teams, legs, pictures, theme, video settings |
| `model/modes.ts` | Travel modes with their defaults |
| `model/themes.ts` | Map looks: the layer list, styles (palettes for different uses), detail levels |
| `model/project.ts` | New project, save, open (checks, migration from versions 1 and 2), team helpers: shared stops, joining, syncing shared legs |
| `model/example.ts` | The example race offered on an empty trip |
| `model/Route.ts` | The whole trip as one polyline, addressed by progress 0..1, with smoothing for the camera |
| `model/timeline.ts` | Seconds mode: time → leg, progress and camera blend |
| `model/clock.ts` | Trip clock: schedules, estimates, trip ↔ video time, meet-ups; `buildTimeline` for both modes |
| `model/runs.ts` | Legs joined at bend points (`legRuns`): one leg to the viewer; keeping their settings in step (`syncRun`, `tidyRuns`) |
| `model/camera.ts` | Follow / whole leg / fixed camera, the video-wide camera that legs inherit (`legMode`, `legZoom`), marker offset and look-ahead, the speed limit, "all teams" framing from each team's leg camera (`teamArea`), blends between legs (van Wijk flights), keeps markers in view |
| `model/cameraPresets.ts` | Camera presets (camera and 3D angle in one click) and zoom names |
| `model/waits.ts` | Waits along a leg: the marker's progress with flat stretches, where they are in time, carrying camera moves over |
| `model/cameraStops.ts` | Camera detours: when they start (`timedStops`), which play with the video's camera (`playingStops`), the spot for a preview moment, keeping them with their run when runs split or join, circling a stop (`orbitMotion`, `orbitBearing`, `orbitTurnBack`) |
| `view/stopsField.ts` | The leg row's "Camera detours" fold |
| `model/cameraKeys.ts` | Camera moves: free positions, adding a move, the spot for a preview moment, move times for the timeline |
| `model/follow.ts` | Follow switches: who the camera follows at a moment, and the blend from the team before |
| `model/points.ts` | Points scoring: awards in video time, scores at a moment |
| `model/markers.ts` | Markers of a file (arrivals, events, wait captions, switches, score changes), the markers CSV and YouTube chapters |
| `model/timecode.ts` | Timecode labels and the QuickTime timecode track added to an exported MP4 |
| `model/zip.ts` | A small store-only ZIP writer (pictures at every arrival) |
| `view/exportsPanel.ts` | The preview's "More exports" dialog: perspectives, markers and chapters, pictures |
| `model/gpx.ts` | GPX parsing |
| `services/routing.ts`, `services/geocoding.ts` | OSRM, BRouter and Nominatim |
| `services/routeCache.ts` | Routed legs kept in the browser (IndexedDB) |
| `view/mapStyle.ts` | MapLibre style built from the look's layer settings (with fades), trip layers and their data |
| `view/stylePanel.ts` | Map style tab: style gallery with drawn previews, detail, names, fine-tuning with zoom rulers |
| `controller/style.ts` | Style tab actions; saved styles; style files and links |
| `controller/links.ts` | Compressing data into share links (`#trip=…`, `#style=…`) |
| `view/images.ts` | Picking and shrinking pictures; painting marker and picture icons for the map |
| `view/marker.ts` | A team marker's look (including its shape and ring) and small previews of it for the editor |
| `view/markerShape.ts` | The marker shapes: painting, where each stands on the map (anchor), ground shadow, the style part of an icon name |
| `view/flags.ts` | Single flag emoji as bundled flag pictures, loaded on demand |
| `view/videoSummary.ts` | The values shown on the folded Video-tab sections |
| `model/view3d.ts` | 3D view settings and the angle in use |
| `view/EditorMap.ts` | Interactive map: selecting pins and legs, the right-click / long-press menu, draggable pins and pictures, zoom readout |
| `view/timelineBar.ts` | Timeline under the map: a bar per team (with its marker), each leg labelled with where it goes (its stop number when narrow, via container queries); drag a leg's end to change its duration. The active team gets a camera lane above its bar and a strip under it; marks open a popover (desktop) or a detail line (phones) with Edit and Watch; the ⓘ key lists the marks the trip has |
| `view/timelineMarks.ts` | The timeline's marks as data (kind, band, place on the track, video time, words), shared by desktop and phone; clustering of close marks |
| `view/icons.ts` | Material Icons (outlined, Apache-2.0) as inline SVG: the timeline's marks and buttons, and the editor's control icons (one icon, one meaning: Moment = more_time, camera move = videocam, detour = alt_route, zoom = zoom_in, circle = 360, pause, wait = hourglass_empty, camera step = map, follow = visibility, points = emoji_events, not routed = warning, use the map's view = my_location, remove = delete (trash), close = close, parts = content_cut, save image = image, more exports = more_horiz, info, a done step = check, undo, redo, the ⋯ menu = more_horiz, the steppers' − and +). Buttons in index.html name theirs with `data-icon` (`fillIcons` in `view/dom.ts`); `removeButton` is the trash button. Travel modes, markers and flags stay emoji (they are content) |
| `view/Stage.ts`, `view/scene.ts`, `view/overlay.ts` | Video frame: map, what to show at time t, title/caption/progress/attribution |
| `view/itinerary.ts` | Team chips and settings, stop cards, leg rows, "join another team", pictures list |
| `view/dom.ts` | Element helper, − / + steppers, form binding, busy chip |
| `view/popover.ts` | The one popup menu (stop ⋯ menu, map menu, trip check, the timeline's key and marks) |
| `view/tips.ts` | Once-only hints |
| `model/check.ts` | Trip check before export |
| `controller/sheet.ts` | Phone layout: map above a resizable editor sheet |
| `controller/shortcuts.ts` | Keyboard shortcuts and their list |
| `controller/editor.ts` | Editing stops, legs, teams and pictures; tabs and forms |
| `controller/history.ts` | Undo, redo, autosave (and "Undo" in status messages); labelled steps for the history list |
| `controller/versions.ts` | History & versions dialog: the undo steps, named versions in IndexedDB |
| `controller/guide.ts` | The four steps to a video as badges on the tabs and the Preview button, until the first export |
| `controller/miniPreview.ts` | The small live video next to the editor (its own `Stage`) |
| `controller/search.ts` | Search box: result list with kinds and map preview, lists of places, flights, finding the right place for a stop |
| `services/flights.ts` | Flight numbers and airport codes to airports |
| `model/pace.ts` | Automatic leg seconds from distance |
| `controller/chrome.ts` | Light/dark appearance, taglines, ⋯ menu (Trip, Extras, Appearance), teams and photos switches |
| `controller/routing.ts` | Recalculates leg paths with straight-line placeholders and fallback; tracks waiting and failed legs |
| `controller/player.ts`, `controller/exporter.ts` | Preview, still image, MP4 export (whole video or parts) |
| `services/photos.ts`, `model/photoTrip.ts`, `view/photoImport.ts`, `controller/photos.ts` | Trip from photos: reading location and time, grouping into places, the review, adding |
| `model/parts.ts`, `view/partsPanel.ts` | Export in parts: cutting at stops, automatic split, the parts dialog |
| `controller/files.ts` | Save and open project files; share links with the trip compressed after `#` |
| `styles.css`, `design.html`, `design.ts` | All editor CSS, with the design tokens at the top; the design toolkit page that shows every token and control (rules in DESIGN.md) |

## Areas

The full design of each area is in `docs/areas/` (index: `docs/areas/README.md`); read it before changing that area.

- **Teams** (`docs/areas/teams.md`): `project.stops` is a pool, each team has `stopIds` and legs; shared stretches by `legKey`, kept in step by `syncSharedLeg`; split, join, ride along; overlap of markers (`travelerData`); "everyone in view" frames each team's leg camera (`teamArea`). Teams in the video: leaderboard, events, points, news (`withVisits`).
- **Trip clock** (`docs/areas/teams.md`): `timing.mode` `"seconds"` or `"clock"`; times on legs, `teamSchedule`, `findMeetUps`, a piecewise linear `TimeMap`; `buildTimeline` gives both modes one interface.
- **Easy start and editing** (`docs/areas/editor.md`): one traveller by default; add after a stop, auto pace (`model/pace.ts`), opening and ending, arrival photos; one selection, rows built when opened, the map menu, one popup, trip check, hints, phones (`controller/sheet.ts`), shortcuts; bend-point runs (`legRuns`, `syncRun`, `tidyRuns`); undo labels and named versions; reordering stops.
- **Camera** (`docs/areas/camera.md`): follow / whole leg / fixed; blends along the van Wijk path (`mix`); `video.camera` defaults (`legMode`, `legZoom`); camera steps; steadiness, follow switches, fast legs (`speedLimit`, `steadyLevel`), screen distances (`Route.progressPerPixel`), start view, presets and zoom names.
- **Camera moves and waits** (`docs/areas/camera-moves.md`): `leg.keys` keyframes; `leg.waits` remap progress (`waitedProgress`), moves then at a share of time (`carryMoves`), captions (`timedWaits`), adding from the preview (`moveSpot`, `waitSpot`).
- **Camera detours** (`docs/areas/camera-detours.md`): `leg.cameraStops`, `timedStops`, `playingStops`, `applyStops` folds them onto the live route camera; orbit (`orbitMotion`, `orbitBearing`, `orbitTurnBack`, `stopFlyOut`).
- **Markers** (`docs/areas/markers.md`): the moving marker is drawn on the overlay (`Stage.placeMarkers`); marker path, shapes (`view/markerShape.ts`), team marker (`view/marker.ts`), flags; stop names and layer order.
- **3D** (`docs/areas/3d.md`): `video.view3d`, `cameraAngle`, perspective maths in `model/camera.ts`, terrain and buildings in `buildStyle`, turn with the route (`headingAt`), editor angle; smoothed heights (`services/elevation.ts`, `smoothHeight`, `sightLine`), flight arcs (`projectRaised`).
- **Export** (`docs/areas/export.md`): parts as windows of the timeline (`model/parts.ts`), perspectives, timecode (`addTimecodeTrack`), markers and chapters, text only, fps / quality / layers, in/out, frame steps, estimates (`exportEstimate`).
- **Routing, search, photos** (`docs/areas/services.md`): one request per run, one per second per server, shared and cached (`services/routeCache.ts`), retries and rail splitting; search and flights; the trip from photos.
- **Timeline** (`docs/areas/timeline.md`): bars, camera lane, strip and marks.
