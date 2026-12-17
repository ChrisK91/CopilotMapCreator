# Architecture

## Decisions

- **One stylesheet with design tokens.** `styles.css` starts with the tokens (colour, type, shape, elevation, motion) and uses only them; `design.html` is a second Vite page that shows every token and control in light and dark. DESIGN.md has the rules.
- **Vite + strict TypeScript, no UI framework.** Little configuration; the output is a static site. `base: "./"` makes it work under any GitHub Pages path.
- **MapLibre GL JS with vector tiles from OpenFreeMap.** Raster tiles can't be recolored or have parts hidden. With vector tiles the app builds its own small style (`view/mapStyle.ts`), so every color and every layer group is a setting. MapLibre also brings the globe projection, which replaced the hand-drawn globe.
- **One renderer for preview and export.** The `Stage` is a MapLibre map at a fixed frame size (short side 540 CSS px). Preview scales it to fit the screen; export raises its pixel ratio to reach 720p, 1080p or 4K. Map labels and overlay therefore look the same in preview and video.
- **Frame-by-frame MP4 export** with WebCodecs via [Mediabunny](https://mediabunny.dev). Each frame waits until the map has finished loading, so nothing is dropped (the old real-time WebM recording stuttered on slow devices). H.264 plays on WhatsApp and Instagram; VP9 is the fallback when a browser has no H.264 encoder. Mediabunny is loaded only when exporting.
- **Per-leg travel modes.** Each leg has its own mode, marker, style, camera and timing. Hidden stops (`showMarker: false`) shape free-form paths and replace the old "manual" mode. GPX tracks belong to a leg.
- **Declarative forms.** Inputs in `index.html` carry `data-bind="video.headline"` and are synced with the project by `bindForms` (`view/dom.ts`). A new setting is one line of HTML plus the field in `model/types.ts`. Only the itinerary is built in code.
- **Teams share stops by id.** `project.stops` is a pool; each team has its own ordered `stopIds` and legs (`legs[i]` goes from `stopIds[i]` to `stopIds[i + 1]`). Where two teams list the same stops they travel the same stretch, where the lists differ the route splits, and a shared stop later joins them again. See [Teams](#teams).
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
| `view/timelineBar.ts` | Timeline under the map: a bar per team (with its marker), each leg labelled with where it goes (its stop number when narrow, via container queries); drag a segment's edge to change its duration |
| `view/Stage.ts`, `view/scene.ts`, `view/overlay.ts` | Video frame: map, what to show at time t, title/caption/progress/attribution |
| `view/itinerary.ts` | Team chips and settings, stop cards, leg rows, "join another team", pictures list |
| `view/dom.ts` | Element helper, − / + steppers, form binding, busy chip |
| `view/popover.ts` | The one popup menu (stop ⋯ menu, map menu, trip check) |
| `view/tips.ts` | Once-only hints |
| `model/check.ts` | Trip check before export |
| `controller/sheet.ts` | Phone layout: map above a resizable editor sheet |
| `controller/shortcuts.ts` | Keyboard shortcuts and their list |
| `controller/editor.ts` | Editing stops, legs, teams and pictures; tabs and forms |
| `controller/history.ts` | Undo, redo, autosave (and "Undo" in status messages); labelled steps for the history list |
| `controller/versions.ts` | History & versions dialog: the undo steps, named versions in IndexedDB |
| `controller/guide.ts` | The four steps to a video (Places, Look, Format, Export) under the tabs |
| `controller/miniPreview.ts` | The small live video next to the editor (its own `Stage`) |
| `controller/search.ts` | Search box: result list with kinds and map preview, lists of places, flights, finding the right place for a stop |
| `services/flights.ts` | Flight numbers and airport codes to airports |
| `model/pace.ts` | Automatic leg seconds from distance |
| `controller/chrome.ts` | Light/dark appearance, taglines, ⋯ menu, teams switch |
| `controller/routing.ts` | Recalculates leg paths with straight-line placeholders and fallback; tracks waiting and failed legs |
| `controller/player.ts`, `controller/exporter.ts` | Preview, still image, MP4 export (whole video or parts) |
| `services/photos.ts`, `model/photoTrip.ts`, `view/photoImport.ts`, `controller/photos.ts` | Trip from photos: reading location and time, grouping into places, the review, adding |
| `model/parts.ts`, `view/partsPanel.ts` | Export in parts: cutting at stops, automatic split, the parts dialog |
| `controller/files.ts` | Save and open project files; share links with the trip compressed after `#` |
| `styles.css`, `design.html`, `design.ts` | All editor CSS, with the design tokens at the top; the design toolkit page that shows every token and control (rules in DESIGN.md) |

## Teams

Teams are optional (⋯ menu → Teams). A trip always has at least one team; with one team the app looks like a plain single-route editor.

- **Split:** "＋ Team" starts a new team at the active team's first stop. In the team settings it can instead copy the first *n* stops and legs ("Together until …"). From there the two lists differ, so the line splits.
- **Join:** at the end of a team's itinerary, *Join another team* offers *Meet Team X at …* (a new leg to the other team's stop) and, when the route ends at a stop the other team also visits, *Ride with Team X to …* (copies the other team's stops and legs from that stop). In edit mode, tapping another team's dot on the map also meets it there.
- **Shared stretches** are legs with the same start, end and mode (`legKey`). They are drawn once; the travelled part is the furthest team's progress. Changing the mode, GPX track or line of a shared leg changes it for every team on it (`syncSharedLeg`), so the line never splits by accident. Timing, camera and marker icon stay per team, because teams can reach the same place at different times.
- **Shaping points** added on a shared stretch go into every team that uses it.
- **Video:** all teams move at once; the video lasts as long as the slowest team. The camera follows one team or keeps everyone in view (`video.follow`, also switchable in the preview). Markers of teams that come close change smoothly with their distance on screen, so they never jump (`travelerData` in `view/mapStyle.ts`): "group" slides them into the leading marker with a "+n" badge, "side" lets them travel next to each other, "combine" melts them into one round marker with a slice per team (picture, or color and emoji); a slice grows as its team comes closer, rounded to eighths so only a few versions are painted. The video sets the default (`video.overlap`); each leg can override it (`leg.overlap`, "auto" = video setting). For a pair of teams, the earlier team's leg setting wins, then the later team's. With every team in view, the closest zoom is each team's own blended camera zoom, averaged over ±1 s of video, so a team starting a leg doesn't make the view lurch. Each team's leg camera still counts there (`teamArea` in `model/camera.ts`): a followed leg asks for its marker, a whole-leg view for its leg, a fixed view for its place and the marker, a camera step for its area (with the same 30 % moves); the areas blend from leg to leg like the cameras, and the frame fits all of them. Tilt and turn stay the video's (a leg's own angle and "turn with the route" need one followed team); the leg settings and the Video tab say so; with several teams each marker ring has the team color, and the leg caption turns into a team legend.

## Easy start, extras on demand

The default app is a single traveller with seconds per leg; teams, the trip clock and arrival photos are switched on when needed (⋯ menu or Video → Timing) and turn on by themselves for trips that already use them.

- **Search** (`controller/search.ts`, `services/geocoding.ts`): results appear after submitting, never while typing (Nominatim's usage policy), and requests are queued one per second. Each result gets a kind from its OSM category; entrances, platforms and stops are folded into a station or airport within 800 m (`foldResults`), so a station shows once with "incl. n entrances". One clear match is added at once; more than one is a choice, previewed on the map as you move through it.
- **Flights** (`services/flights.ts`): a flight number goes to adsbdb (free, no key; a community route list without accuracy guarantees) for its two airports; two IATA codes are looked up as airports in Nominatim. Only input that is clearly codes (capitals, or spaces/arrows/"to" around the separator) goes straight to the airports; anything else that merely fits the pattern ("Neu-Ulm") is searched as a place first, and those results are reused so the place is not searched twice. Both airports become stops, joined by a flight leg labelled with the number; the departure airport is skipped if the trip is already there. The flown path itself would need aircraft tracking data, so flights stay an arc.
- **Add after a stop:** "Add stops after this" in a stop's ⋯ menu makes new stops (also lists and flights) go in after it; the leg that led on is split, the part to the new stop keeps its settings. Lists separated by `;`, new lines or arrows become several stops; a comma list is offered as "Add n stops" next to the normal results, because "Paris, Texas" is one place. "Find the right place" reuses the search box to move a stop.
- **Auto pace** (`model/pace.ts`): legs with `autoDuration` get their seconds from the routed distance (logarithmic, about 3 s for 5 km to 10 s for 1,500 km) or a fixed 6 s, times a factor. It runs whenever paths arrive or pace settings change. Setting a leg's seconds by hand (stepper or timeline) clears `autoDuration`. Files from before this feature keep their durations.
- **Opening and ending** wrap the trip timeline (`buildTimeline` in `model/clock.ts`): during the opening everyone waits at the start and the camera blends from the whole trip to the first leg; during the ending everyone has arrived and the camera blends back out, leaving room for the distance card. Files from before keep no opening or ending. How long the opening holds the overview before flying in (`video.introHold`, a share, default 35 %), how long the ending takes to fly out (`video.outroMove`, default 60 %; the distance card fades in during its second half) and how long the last frame stays in an export (`video.endHold`, default 1 s) are under *Opening & ending → Camera timing*; parts use the same.
- **Arrival photos** (`stop.photo`): `timeline.arrivals` gives when each team reaches each stop; the overlay shows the photo for `video.photoSeconds` or the whole pause.

## Editing: short rows, one selection

- **Selection** (`Selection` in `view/itinerary.ts`, kept in `controller/editor.ts`): at most one stop or leg of the active team is open. It is UI state, not part of the project, so it never lands in undo or files. Opening an item in the list, clicking a pin, a route line or a timeline segment, and `J`/`K` all set it; the list opens that item, the map rings the pin or draws the leg wider (others fainter, via `routeData`'s `selectedLeg`) and moves into view if needed, and the timeline marks the segment. It is dropped when the team changes, a project loads, or stops are moved or removed.
- **Rows are built when opened.** Each stop and leg renders a short row; its settings are built only when it opens (`bodies` in `view/itinerary.ts`), which keeps long trips quick to redraw. Leg rows show mode, time and a routing flag that `updateLegNotes` and `updateLegTimes` change in place.
- **Map menu** (`EditorMap` `contextmenu` and a 550 ms long press): "Add a stop here", "Add after" the open stop, "Shape this leg here" on a route line, "Send this team here too" on another team's stop. Stops placed on the map are called "Point n" at once and get a name from Nominatim's reverse lookup (one request per stop placed by the person; kept only if it wasn't renamed meanwhile).
- **One popup** (`view/popover.ts`) serves the stop ⋯ menu, the map menu and the trip check: arrow keys, Escape, click outside, focus goes back.
- **Trip check** (`model/check.ts`): a pure function over the project, failed legs, schedules and video length; each issue may point to a leg, stop or the Video tab. Shown as a button next to Preview only when there is something to say.
- **Hints** (`view/tips.ts`): one at a time, chosen by the state of the trip, dismissed for good (localStorage); doing what a hint says also dismisses it.
- **Phones** (`controller/sheet.ts`): the layout container uses `overflow: clip`, so a browser scrolling a focused control into view can't slide the sheet away (hidden radio buttons used to sit outside the panel; Detail, Place names, Projection and "Draw as it goes" moved the sheet off the screen). the layout becomes a grid of top bar, map and a sheet whose height is a CSS variable (peek, half, full). The editor map's `ResizeObserver` resizes and redraws MapLibre in the same frame while the sheet moves: resizing clears the canvas, and drawing a frame later showed empty frames (flicker).
- **Shortcuts** (`controller/shortcuts.ts`): single keys, ignored while typing, in the preview, or when a menu or control handles the key itself.

## 3D view

- **Settings** (`model/view3d.ts`, `video.view3d`): mode `2d` / `tilt` / `free`, tilt, turn, terrain, height factor, buildings. `cameraAngle` gives the angle actually used (2D: 0/0, Tilted: 45°/0), so switching back keeps the free angle. It is a camera setting, not part of a map style, so style files don't carry it. Old files open as 2D.
- **Camera maths** (`model/camera.ts`): `Camera` and `FrameSize` carry pitch and bearing. `project` reproduces MapLibre's perspective (vertical field of view 0.6435 rad, camera distance = height / 2 / tan(fov/2)); a browser check matched `map.project` to 1e-9 px over 300 cases. `fitPoints` measures along the turned axes and, tilted, searches the zoom whose screen box fits and recentres the box; `keepInView` searches the zoom-out when tilted. Overviews (opening, ending, "whole leg") use at most 40° (`overviewFrame`). `mix` blends tilt and turn (turns the short way).
- **Map style** (`buildStyle(…, look3d)`): terrain from its own raster-dem source (MapLibre advises against sharing it with hill shading), a sky tinted from the style's water and land colors, `fill-extrusion` buildings from zoom 14, and on terrain every trip symbol gets `symbol-height-offset` (about 14 px at any zoom) so markers and names float above slopes. Lines can't be raised in MapLibre; they are draped on the terrain. Terrain is off on the globe. The elevation credit is added whenever terrain or hill shading is on.
- **Turn with the route** (`view3d.turn`) and **per-leg angles** (`leg.angle`, Free 3D only; ignored otherwise but kept): `legCamera` takes the leg's own tilt and turn, else the video's. "Route" turning applies to legs that follow the marker; overviews, fixed views and "all teams" keep a fixed turn, and `mix` blends between them the short way. The heading (`headingAt`) is the chord across about 260 screen pixels of route each way, or across where the marker is 1.5 s before and after (`moment.sweep`, set by the scene) if that is longer, sliding inwards at the ends. Zigzags don't swing the camera, a fast close chase view turns with the road's general direction instead of every bend (at zoom 15 on a real city route, turns faster than 30°/s fell from a third of all frames to one in twenty), and it holds still while the marker waits. Measured on the demo: a few degrees per frame within legs.
- **Editor map** (`EditorMap.showAngle`): shows the angle of what is being edited: the open leg's own angle if it has one, else the video's (`showEditorAngle` in the editor). A tilt or turn by hand goes to the same place (`angleChanged`), so the map and the edited angle can't disagree. MapLibre's right-drag rotation is off everywhere (right-click is the map menu; it also used to let the editor map turn while the video stayed flat). Free 3D enables touch tilt/turn, Shift + arrows and a draggable compass; a tilt or turn made by hand becomes the video's angle (`angleChanged`), and the panel's sliders follow (`VIEW3D_EVENT`).

## Trip from photos

- **Reading** (`services/photos.ts`): exifr's small bundle (JPEG and HEIC) reads GPS and `DateTimeOriginal` in the browser, loaded only when needed. The wall-clock time is kept as "local" (for times of day), and the real moment when the photo says its time zone (for order and speeds). Photos without location or time are counted and left out; messengers strip them.
- **Grouping** (`model/photoTrip.ts`): in time order, a photo more than 5 km from the current place's middle starts the next place. Revisits are new stops, as on a route. A place with one or two photos and under 20 minutes between two others is marked "on the way?" and starts unticked. Modes are guessed from straight-line distance and speed (walk < 2.5 km, flight > 700 km or fast, rail when fast over land, else road) and guessed again when places are (un)ticked, unless the person chose one.
- **Review first** (`view/photoImport.ts`, `controller/photos.ts`): nothing is added before "Add". Names come from one Nominatim reverse lookup per place (the same polite queue as searches); previews are made one after another (HEIC without browser support falls back to the embedded thumbnail, else a 📷).
- **Times**: legs arrive with the first photo at a place and leave as long before as the trip probably took (`travelMinutes`, straight line +30 %), but not before the last photo at the place before. So an overnight stay is a wait (shortened by "skip quiet parts"), not an 18-hour drive. Times are minutes after midnight of the first day; the trip clock takes values beyond 24 h as already dated (up to `MAX_DAYS`).

## Heights in 3D

- **Camera height on terrain** (`view3d.smoothing`, seconds: Ground 0, Smooth 2 (default), Smoother 5). MapLibre puts the point the camera looks at on the ground under the frame's middle, using whatever terrain tiles are loaded: at every ridge the whole picture jumped (measured with real tiles on the Alpine route: up to 997 m between two samples a tenth of a second apart, the marker moving 18 px). `services/elevation.ts` reads the same terrarium tiles at one fixed level (9) in the browser, so a height at a place is the same in preview and export. `smoothHeight` (`view/scene.ts`) averages the ground under the camera's middle over ± the chosen seconds (on the 0.1 s grid the level fades already sample), keeps it within 12 % of the frame height of the ground there (the marker can't drift out of the frame), and raises it wherever the terrain would come between the camera and that point (`sightLine` in `model/camera.ts`). The Stage switches `centerClampedToGround` off and sets `elevation`. Same route afterwards: at most 21 m between samples, the marker within 1 px. Frames whose heights are still loading say so (`heightsMissing`); the export waits and draws them again.
- **Markers on terrain** take the average ground height along their way over ±0.6 s (`trail`, from the map's own terrain where the route is drawn), at most 10 px off the ground, so they don't bob with every bump of a road at close zoom.
- **Flight arcs** (`view3d.arc`, a share of the flight's length, default 8 %; tilted views only). A plane's marker is drawn at its height with `projectRaised` (the perspective with a height term), and its arc is drawn on the overlay from the airport heights; MapLibre can't raise lines, so the line on the map stays as a faint shadow (`routeData(…, airborne)`). The camera following a plane rises with it (its `elevation`), so the marker stays where the camera keeps it. Without terrain MapLibre projects every place at the camera's height, so the Stage projects ground markers itself while the camera is raised (`onGround`).

## News for the team on screen

`video.news` decides what happens to another team's news (events, noted points, arrival photos) while the camera follows one team. *Fly there* (new projects): `withVisits` (`model/follow.ts`) adds follow switches so the camera arrives as the banner shows, stays as long as it shows (3–6 s) and flies back; a visit that would start during another is left out (its news becomes a note), and the video's own switches inside a visit wait for its end. *Short note*: the camera stays and the banner starts "Meanwhile · Team X:". *Show all* (files from before): everything shows wherever the camera is. A team counts as on screen when the camera follows it or its marker is in the frame; photos of teams off screen don't show. Perspective exports use *Short note*.

## Camera steps and the moving marker

- **Fixed camera** (`legCamera`): stands still for the whole leg, at the leg's zoom or less if the leg wouldn't fit around the place (it used to zoom out frame by frame to keep the marker in view).
- **Follow → follow blends** (`cameraAt`): the camera keeps following the marker and only blends zoom, tilt and turn. Blending towards the next leg's start made it race ahead at high zoom. The following camera is worked out again at the blended zoom and angle (`legCamera(…, angle)`), because smoothing, look-ahead and the marker offset are measured in screen pixels; keeping the old center let the marker drift during the blend and jump by up to 160 px when the next leg started.
- **Zoom along a leg** (`leg.zoomEnd`) and **camera shots** (`leg.shot`: an area with bounds from Nominatim's bounding box, or the whole trip) during the pause (`moment.pause`, also the wait with the trip clock): 30 % move there, hold, 30 % move on. A shot isn't pulled towards the marker (`camera.shot` skips `keepInView`).
- **The moving marker is drawn on the overlay** (`Stage.placeMarkers`), positioned with `map.project` right after the camera moves. As a GeoJSON layer it was updated a frame or more after the camera (map data is processed in a worker), so at high zoom it lagged and jumped: measured 33 px per frame at zoom 9, and mostly off screen at zoom 15; now steady. Icons are painted by the same code as map icons (`iconCanvas`). A new leg's look fades in over 0.5 s (`moment.elapsed`); in a part, the marker keeps its last leg's look.
- **Marker path** (`video.traveler.smooth`): the marker's overlay position is the route averaged over ± some screen pixels along the road (triangular weights, converted with the Mercator stretch at the camera's zoom), shrinking to nothing at the ends of the marker's run, so it lands exactly on every stop. Tight wiggles and hairpin tips are rounded, big swings it must follow stay (a ±70 px window barely changes a swing hundreds of pixels wide). Pure in time and zoom, so preview and export agree; the camera and the route line keep using the exact route.
- **Marker shapes** (`view/markerShape.ts`): each shape is painted on a square canvas of its own size with an anchor (the map point as shares of the canvas), and the overlay draws it so the anchor sits on the marker's place (`ScreenMarker.anchor`; a pin's tip, a flag pole's foot). The icon name carries `shape:ring:zoom:x:y` as its last part; without it (round, classic ring, whole picture) the old painter runs unchanged. `markerSettings` resolves the leg's shape (else the video's; Float is round when the view is flat) and `markerLook` puts the style into the look, so the video, the team chips, the timeline and the legend show the same marker. The picture is cropped inside the body (`team.imageCrop`). The ground shadow (`video.traveler.shadow`) is an ellipse under the anchor, flatter as the camera looks along the ground (`tilt`). Icons are centred on their ink (`fillInked`), measured in pixels once per text and font. **Arrow:** painted turned to its heading on a larger canvas (208 px) with its tip in the middle, so it can turn about the place while the icon and badge stay upright; the heading is worked out in the scene (`screenHeading`: the chord across a few screen pixels of route within the run, projected with the frame's camera), quantised to 3° and carried in the icon name, and the look before a new leg gets the same heading, so turning never starts the 0.5 s look fade. **Dot pulse** (`video.traveler.pulse`): a ring drawn by the overlay around the dot (`ScreenMarker.pulse`, phase from video time, 2 s), so the sprite stays one picture. **Shape per team** (`team.markerShape`): `markerSettings(video, leg, team)` gives leg > team > video, used by the scene, chips, timeline and settings alike. A shape that changes for the rest of the trip is set with *From this leg on* under a leg's shape (`setShapeFrom` in the editor): it writes `leg.markerShape` on that leg and every later one of the active team in one undo step and keeps each touched run in step; with the default selected it resets the later legs to it. A shape at an arbitrary moment (with a crossfade) was dropped for this: legs already fade their look over 0.5 s. **Fine-tuning** (`video.traveler`: `border`, `icon`, `iconX`, `iconY`, `badge`, `badgeSize`) is painter input and goes into the icon name only where it differs from `MARKER_FINE` (`:b1.5`, `:s0.8`, `:u…`, `:v…`, `:ctl`, `:k…`); `shadowOpacity` is drawn by the overlay only. **Size by perspective** (`video.traveler.perspective`, off by default): `Stage.placeMarkers` multiplies a marker's size by `perspectiveScale` (`model/camera.ts`, the depth term of `project`), within 0.4–2.2, only when the view is tilted.
- **Team marker** (`team.mark`, `team.modeBadge`): picture > text > leg emoji; with its own marker, a badge shows the leg's emoji. `view/marker.ts` (`markerLook`, `markerPreview`) is the one place that decides the look, so the video, the team chips, the timeline, the settings and the video legend always match.
- **Flags** (`view/flags.ts`): a marker that is exactly one flag emoji is drawn from a bundled square flag ([country-flag-icons](https://www.npmjs.com/package/country-flag-icons), MIT), as a picture marker. Each flag is its own small file, loaded from the app's own site only when used (`import.meta.glob`); export waits for it (`flagsReady`). Flag emoji inside longer text stay text (Windows shows them as letters; the app says so there).
- **Video frame guide:** the dimming around the frame is a large box-shadow, clipped by the map stage so it never greys the sidebar.
- **Tilted views** (`steadyTilt`): at most 2 zoom levels on screen (MapLibre's default is 4), so distant areas pop in and change less.

## Export in parts

- **A part is a window of the whole video's timeline** (`model/parts.ts`), cut where the reference team (the followed one, else the first) leaves a chosen stop. `video.cuts` keeps those stop ids in the project. The departure time is found by searching the timeline (`timeline.team`), so it works in seconds and trip-clock mode and includes pauses and waits; other teams simply continue in the same window.
- **Rendering**: `describeFrame(…, at, part)` maps the part's own time to the whole timeline and gives the part its own opening and ending (same lengths as the video's, each optional: `partIntro`, `partOutro`), framed on `part.focus` (every team's route within the window). Earlier legs are already drawn, so each clip shows where the trip came from. The distance card only closes the last part. Within a part the camera stays on the part's last leg (`part.lastLeg`): it doesn't start moving towards the next leg during the final pause, which belongs to the next part, so the ending zooms out once instead of in and out. The exporter renders a part like the whole video, so the camera and smoothing are the same.
- **Automatic split** (`autoCuts`): greedy, cuts at the last stop that still fits the length; a single leg longer than a part gets a part of its own (the panel says so).
- The parts panel is a dialog in the preview, so the plain path (one video, one button) is unchanged.

## Trip clock

`project.timing.mode` is `"seconds"` (default: every leg lasts its own seconds, all teams start together) or `"clock"` (Video tab → Timing). In clock mode (`model/clock.ts`):

- **Times live on the legs** (`leg.depart`, `leg.arrive`, minutes after midnight, `null` = estimated). Legs already move correctly through every edit, split, join and ride-along, so no extra bookkeeping is needed. Splitting a leg with a shaping point gives the first half the departure and the second half the arrival.
- **Schedule:** `teamSchedule` walks a team's legs. An empty departure means "right after arriving", an empty arrival is estimated from the routed distance and an average speed per mode. Teams start at 9:00 by default. A time earlier than the one before it counts as the same day if it is at most six hours earlier; such a conflict (e.g. leaving before arriving) is pulled forward and flagged with ⚠. Anything earlier counts as the next day.
- **Waiting, late starts, detours and meet-ups need no extra rules:** they follow from the times. Two teams meet when one arrives at a stop while the other is there (`findMeetUps`). "Leave with Team X" copies the other team's departure from the same stop.
- **Trip time → video time:** a piecewise linear `TimeMap`. Stretches where any team moves run at the chosen scale (seconds of video per trip hour). Quiet stretches (nobody moving) run at the same scale, or, with "skip quiet parts", take at most 0.8 s.
- `buildTimeline` gives both modes one interface (`duration`, `team(index, time)`, `clockAt`, `meetUps`), so the scene, camera, preview and export don't care which mode is on. A waiting team's camera moves on to the next leg during the wait.
- Video extras, each switchable: the trip clock (top right), waiting badges above markers, and a meet-up ring on the map with a short note.

## Routing

The public routers are slow and rate-limited, so `services/routing.ts` keeps requests few:

- **One request per run of legs.** Neighbouring legs with the same mode go to the server together (up to 20 stops). The answer is cut into legs at the snapped stops (`splitAtWaypoints` in `model/geo.ts`).
- **One request per second per server**, with one retry when the server is busy (429/5xx).
- **Shared and cached.** Identical requests share one fetch, and a new edit only stops *waiting* for an older request; its result still lands in the cache. Switching a leg's mode back and forth therefore costs no new requests. Routed legs are also kept in this browser (`services/routeCache.ts`, IndexedDB, keyed by mode and both stop positions, at most 400 legs and 60 days, least recently used first), so reloading, reopening a trip or loading the demo again doesn't ask the servers. A run is taken from there only if every leg of it is; otherwise it is routed in one request as before.
- **Retries.** BRouter has no per-user limit, but when all its workers are busy it stops the oldest running search, whoever sent it. Temporary failures (no answer, timeouts, 429/5xx, a search that was cut short) are retried twice, after 3 s and 8 s. If legs still fail, the whole run is tried once more after 20 s, and each failed leg offers "Try again".
- **Rail splitting.** BRouter's rail search sometimes can't get through a station on its own, though it finds both halves when that station is a waypoint (e.g. Hengelo–Osnabrück fails, Hengelo–Bad Bentheim and Bad Bentheim–Osnabrück work). If a run of rail legs fails, each leg is routed alone; a leg that still fails is split at the main station closest to its middle (Overpass), up to three times. Only legs that fail after that are drawn straight.
- **Rail** first moves each visible stop to the nearest train station within 4 km (one Overpass request), because BRouter only finds a route when a waypoint lies next to a track. Hidden shaping points stay where they are. BRouter gets up to 65 s, matching its own one-minute limit for long routes.

While a leg waits, its note in the itinerary says so and a chip on the map shows; the notes update in place so typing in the list isn't interrupted.

## Camera

Each leg picks a camera: **follow** (smoothed position along the route, so small zigzags don't shake the picture), **whole leg** (fits the leg into the frame, below the title) or **fixed**. In the last part of a leg (20 % by default; the video camera's *blend* share and curve, or the leg's own) — or during its pause — the camera blends to the next leg's view; legs joined at a bend point don't blend between them. Every blend (opening, ending, camera steps, leg to leg) follows the smooth zoom-and-pan path of van Wijk and Nuij, the one MapLibre's `flyTo` uses (`mix`): far-apart views zoom out on the way like a short flight, and a zoom-in pans only as fast as the new zoom allows. Mixing center and zoom separately swung the marker far off screen in the opening (more than 1,700 px at zoom 11) and whipped it back in. Turns take the short way round, but a blend keeps the way it began (`mix(…, turn)`, from the cameras at the blend's start): a chase view's heading wobbling around the opposite direction otherwise flipped it, and the map spun in one frame. Turning with the route, a leg's blend goes to the camera the next run has when it starts (`moment.nextStart`), which holds still.

## Legs with bend points

A hidden stop (`showMarker: false`) is a bend point. The legs on both sides of it form a **run** (`legRuns` in `model/runs.ts`), which the video plays as one leg:

- **Motion:** one easing curve over the whole run (`Moment.run`), so the marker doesn't slow down at a bend. In clock mode the run eases from its first departure to its last arrival.
- **Pace:** automatic seconds come from the run's whole distance and are shared out by distance (`applyPace`).
- **Caption, camera and timeline:** the caption goes from the run's first to its last stop; overview and fixed views frame the whole run; the camera blends, pauses and takes camera steps only at the run's end. The timeline names each part after the run's destination.
- **Settings stay in step:** changing a part's mode, look, motion or camera changes the whole run (`syncRun`; GPX parts keep their own mode). `tidyRuns` clears pause, camera step and event on legs that end at a bend point, because those belong to the run's end.

## Video camera

`video.camera` is the default for every leg: view (follow or whole leg), zoom, where the marker sits in the frame (`offsetX`, `offsetY`, shares of the frame), how far a following camera looks ahead along the route (`lookAhead`; the lead grows from nothing over three times its length after a run starts and shrinks the same way before it ends, so the camera arrives with the marker and never jumps ahead at the next leg) and how it moves on to the next leg (`blend`, the share of the leg, and `blendCurve`). Legs store `camera: "auto"`, `zoom: null` and `blend: null` for "Video setting"; `legMode` and `legZoom` resolve them. Files from before keep their explicit per-leg values. The offset is applied with `unproject`; tilted, a few correction rounds make the marker land where asked.

## For video editors

- **Steadiness** (`video.camera.damping`): a following camera aims at the raised-cosine weighted average of the marker's route position over ± the chosen seconds (`moment.trail`, set by the scene every 0.125 s; `dampedCenter` in `model/camera.ts`). On a GPX serpentine at zoom 12 the camera's sideways travel fell from 1.48° to 0.03° with "Very steady". It is still a pure function of time, so preview, scrubbing and export agree.
- **Follow switches** (`video.switches`): `followAt` gives who the camera follows at a moment and, for 1.5 s after a switch, the team before; the scene mixes both teams' cameras along the van Wijk path. Captions follow whoever the blend is closer to. A switch made while the camera is still flying over starts from where the camera is then (`followBlends`), so switches close together never jump; a visit followed by another within 3 s goes straight on to it. Readers remap switches to unknown teams to "everyone" and drop ones that change nothing.
- **Perspectives** run the normal export once per camera, with `video.follow` set and the switches cleared, then put both back. Every file has the same timing, and with a timecode the same timecode.
- **Timecode:** Mediabunny writes no timecode, so `addTimecodeTrack` rewrites the finished MP4: a `tmcd` track (one sample, the first frame number, in a new `mdat` at the end), a `tref` from the video track to it, a higher `next_track_ID`, and every chunk offset after the movie header moved by what it grew. Files it doesn't recognise are left unchanged. Checked with ffprobe (`timecode: 01:00:02:00` on both tracks).
- **Markers and chapters** come from the timeline (`arrivals`, events, wait captions, switches, awards), in the file's own seconds; parts and in/out stretches shift and trim them. Chapters use the opening, the followed team's arrivals and the ending, merged to YouTube's 10 s minimum.
- **Text only** (`layers: "overlay"`) keeps the overlay and empties every trip source; the ground is the key colour (`video.keyColor`). Real transparency would need WebM alpha or a PNG sequence, which browsers don't encode reliably.
- **Points** (`video.points`, `leg.points`): an award sits at a share of its leg's travel (1 = on arrival), so it moves with pace and trip-clock changes; `timedAwards` finds its video time by searching the timeline once per change (memoised). The leaderboard then ranks by points (ties: finish order, then progress) and shows a "+n" for 3 s; a note becomes a banner like an event.

## Undo history and versions

Each undo step carries a label from `describeChange` ("Added a stop", "Changed a leg", "Map style") and a time, listed in *History & versions* (⋯ menu); clicking a step goes back to before it. Changes the app makes by itself after an edit (automatic seconds once routes arrive) are taken into the current step (`absorb`), not made into new ones. Restoring a snapshot reads it like a file, which gives stops new ids, so the restored trip's own snapshot becomes the current one; comparing with the stored text made every later undo look like a new edit, and Undo got stuck. Named versions are whole-project snapshots in IndexedDB (this browser only, at most 30).

## Reordering stops

A moved stop brings the leg that leads to it (`moveStopInTeam`); removing a stop keeps the leg into the next one (`removeStopFromTeam`). A leg whose start changed loses its clock times, and a GPX leg whose ends changed falls back to a straight line, because its track no longer fits; the status says so and offers Undo.

## Teams in the video

- **Leaderboard** (`video.leaderboard`, shown with two or more teams): finished teams in finish order with 🏁, then the rest by progress along their own route. Hidden during the opening.
- **Events** (`leg.event`): a banner above the caption when the team arrives at the end of that leg, for at least 3 s (`EVENT_SECONDS`) and at most 6 s even during a long wait (`EVENT_LONGEST`); the newest wins when banners overlap; in seconds mode, setting one gives the leg a pause of 3 s if it has less than 2 s.
- **Per team:** the preview exports one video per team, each following its team (`video.follow` is restored afterwards); file names end with the team's name.

## Fast legs

A close camera on a long, fast leg scrolled the map 100–170 px per frame (the race demo at zoom 12): blurred, strobing, and tiles arrived late. `video.camera.maxSpeed` caps how fast the map may scroll (frame CSS pixels per second; 240 / 480 / 960, or 0 = keep the zoom). The scene sets each moment's `speed`, the route progress per second over the surrounding three seconds (`withMotion`, the same window as the chase view's `sweep`), and `speedLimit` lowers a following camera's zoom just enough, easing in over 0.75 zoom levels so the zoom never bends sharply. The averaged speed makes the camera zoom out as the marker sets off and back in as it slows down. New projects use 480; files from before keep their zoom (0). "Every team in view" uses the limited zooms too. The pace is the fastest within ±2 s, so short slow-downs don't zoom the camera in and out, and a limited zoom up to 0.2 below a whole number stays on it (`steadyLevel`, handing back smoothly over the next 0.4): the map switches tile detail at every whole zoom, and a wavering limit switched it back and forth every few seconds.

## Distances on screen

Smoothing, look-ahead, the chase view's heading window and the speed limit are set in screen pixels, while route progress is measured in ground degrees. `Route.progressPerPixel` converts with the Web Mercator stretch (1 / cos latitude) at the marker; before, a pixel counted as an equator pixel, so these distances came out up to twice as large on screen at 60° N.

## Stop names and layer order

- Stop names sit right of their stop by default; *Route & photos → Stop names* puts them left, above, below or "where there is room" (MapLibre's variable anchors). The moving marker is drawn on the overlay, so the map can't avoid it: the name's offset clears the marker's size instead (`stopNameLayout`, from `styleExtras`). It used to cover the start of the name when the marker arrived ("raha hl.n."). The editor map uses the same style, so it matches the video.
- Layer order: the map's place names lie over the route (towns stay readable). *Style → Fine-tune every layer → Route → Route over place names* (`theme.effects.routeOnTop`) swaps them; it is part of the look, so style files carry it.

## Camera presets and zoom names

Four presets (`model/cameraPresets.ts`) set the video camera and the 3D angle together: *Calm overview* (whole legs, flat), *Close follow* (zoom 11, flat), *Chase cam* (Free 3D, 60° tilt, turning with the route, marker low in the frame) and *Cinematic* (tilted, zoom 9, look-ahead, long slow moves, early speed limit). They sit in view in the Video tab; the one the settings match is marked, so after fine-tuning the row says "Your own camera". Legs with their own camera keep it. Every zoom in the editor (camera, legs, map readout, preview) carries a name from World to Street (`zoomName`). The Camera section links to Map style → 3D view, where tilt and "Turn with the route" live, and says what they are set to. While it is open, the frame guide shows a dot where a following camera keeps the marker and a circle as wide as the look-ahead.

## Camera moves along a leg

`leg.keys` (at most 8, sorted) are keyframes on a following leg (or a leg with bend points: `at` is a share of the whole run, and `syncRun` keeps the moves on every part). Each property is its own track: a move with a zoom changes the zoom, one with an angle (Free 3D) tilts and turns, and every move says what the camera looks at (the marker, or a searched place). Between moves the value eases (smooth step) from the move before; before the first move it starts from the leg's own values (zoom, angle, the heading when turning with the route; `zoomEnd` is a last zoom move at 100 %), after the last it holds. Looking at a place mixes the following camera and the place's view along the van Wijk path; while it does, the camera is a `shot`, so `keepInView` doesn't pull it back to the marker, also during the move on to the next leg (without that the zoom snapped out as the move on began). With every team in view, a leg looking at a place asks for the place too.

**Placing moves while watching.** `model/cameraKeys.ts` holds the shared helpers: `freeKeyAt` (moves never share a point; the list uses 5 % steps, the preview 1 %), `insertKey`, `moveSpot` (the followed team's run and eased share at a preview time, with the reason when a move can't go there) and `moveTimes` (the same moves in time, undoing the motion curve, for the timeline's ticks). The preview's move bar edits the run's first leg and `syncRun` copies it along. A new move takes the zoom the leg asks for there (`zoomAlong`, before the speed limit), so adding it changes nothing until the zoom is changed. `markerLeaves` says when the marker offset plus look-ahead can run the marker out of the frame; the frame guide and the Camera section show it.

## Waits along a leg

`leg.waits` (at most 4, sorted, at least 5 % apart; kept along a run by `syncRun`, cloned when a leg is split) stop the marker on the way while the video clock and the camera go on. `at` is a share of the run's way (of its eased motion), `seconds` is video time. One pure remap does it (`waitedProgress` in `model/waits.ts`), used where the run's motion curve was (`momentAt` in seconds mode, the trip clock's runs): the time share becomes a share of motion along a polyline that is flat for each wait, and the moving parts are squeezed so the run still ends on time (the leg keeps its length, so timelines, the trip clock, parts and exports don't change; waits over 80 % of the run are shortened in proportion). The corners are rounded over `WAIT_EASE` (0.5 s) by a parabola, so the speed changes smoothly and the marker still stops exactly at its place. The motion curve is applied after that, so the moving parts keep the leg's easing. Without waits the function is `easedProgress` itself, so files from before play exactly as before. During a wait, progress is constant: the arrow's heading, the chase view's heading and the stop-name clearance hold still like at a pause; the fast-leg speed limit sees the slower pace (held over ±2 s as usual) and may zoom in a little during a long wait.

**Camera moves and waits:** a move's `at` is a share of the run's eased progress, which stands still in a wait. So on a run with waits, moves are at a share of its *time* instead (`Moment.run.t` is the raw time share there, `moveTimes` uses it unchanged, and the preview's 🎥 Move adds moves at the moment on screen as before); a move can then happen while the marker waits, e.g. look at a castle. Runs without waits keep progress shares. Adding the first wait or removing the last carries the moves over so they stay where the marker is (`carryMoves`). The leg's Camera moves list says "of the time" then. The timeline hatches each wait (`waitSpans`); on the trip-clock timeline in trip minutes, from the run's first departure to its last arrival (`runSeconds` gives the run's video seconds in both modes).

**Captions:** a wait's `note` shows as a banner while the marker waits. `timedWaits` (memoised) puts every captioned wait in video time: a run travels for its video seconds (`runSeconds`: the sum of its legs' seconds, or with the trip clock its first departure to its last arrival at the clock's scale) up to its last leg's arrival, so it starts that long before, and the wait's span from `waitSpans` is a share of that time. That avoids searching the timeline around pauses. The scene shows the banner like an event (3–6 s, `eventLength`), the newest of events, awards and waits winning; for another team it is news (`withVisits` visits it with *Fly there*, *Short note* writes "Meanwhile · Team: …"). Captions are rows of kind `wait` in the markers CSV, not YouTube chapters.

**From the preview:** `waitSpot` (`model/cameraKeys.ts`) uses the same checks as camera moves (`travelSpot`: not in the opening, the ending, a pause or the trip clock's waiting) but works on any leg mode. The new wait's `at` is where the marker is: `run.t` without waits (already eased), else `waitedProgress(run.t, …)`; the moment is in a wait when the raw time share lies in one of `waitSpans`. It must be 5–95 % of the way and 5 % from other waits. Adding squeezes the moving parts, so the marker now reaches that place earlier: the preview seeks to the wait's start (`waitTimes`, mapped back into a part's own time). The bar names the team `cameraTeam` gives. Both the leg fold and the bar change waits through `editWaits` (clamps, spacing, sorting, `carryMoves`), then `syncRun` and `notify("look")`, one undo step; the bar says when the camera moves were carried over. Inside a wait the bar edits its length and caption in place; a new length moves the wait's start, so the preview seeks back into it when the moment on screen falls outside.

## Export options and ranges

*Fine-tuning → Export* holds the frame rate (25, 30, 60 fps), the file (mediabunny quality 0.5 / 0.75 / 1, a little more at 60 fps; "High" also sets a key frame every second for editing) and what the video shows (`video.layers`): everything, the map without any text card ("map"), or route and markers alone on the land colour ("plain") or on keying green #00B140 ("key"). The grounds come from `videoTheme`, which hides every map layer and turns terrain off; the overlay drops every card but the credits, which follow their switch. Estimates learn sizes as if at standard quality and 30 fps and scale them for the choice. In the preview, *In/out* (I and O) marks a stretch; it is exported exactly (no still end), plays as a clip, shows on the scrubber, and is cleared when the previewed part changes. It also applies to *Per team*.

## Export confidence

The exporter counts frames that didn't finish loading in time (`slowFrames`) and says so afterwards. It keeps the screen awake (Wake Lock) and learns how fast this device renders (`localStorage`, per quality, separately for 3D), so the preview can estimate time and file size before the export starts (`exportEstimate`).
