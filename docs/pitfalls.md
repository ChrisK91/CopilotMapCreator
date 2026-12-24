# Pitfalls and lessons learned

CLAUDE.md (section 3) keeps only the general lessons; these are the area-specific ones. Not loaded by default: before touching an area, read its section here.

## Map, camera and markers

### Camera

- **Follow → follow blends must keep following the marker.** Blending towards the next leg's start made the camera race ahead. But recompute the follow camera at the blended zoom (smoothing, look-ahead and offset are in screen pixels), or the marker drifts and jumps when the next leg starts.
- **Blend cameras along the van Wijk path (`mix`), never center and zoom separately.** Linear centers with a changing zoom threw the marker off screen during the opening flight.
- **Look-ahead must fade in and out at run ends.** Clamping it at the end only made the camera jump ahead by the whole lead when the next leg started.
- **A blend that turns half a circle must keep its way round.** The short way round flips when a chase view's heading wobbles around the opposite direction, and the whole map spun in one frame (epic video, follow switch to everyone). Blends take the turn as they began (`mix(…, turn)`), and a leg's blend goes to the camera the next run really has when it starts (`moment.nextStart`): worked out with the current motion, that target swung 155° at a U-turn.
- **Whether the camera holds in a pause is `movesOnEarly`, not `hold < MOVE_ON`.** A leg's own move on can begin before the arrival also with a long pause; asked the old way, the zoom jumped 1.5 levels in one frame at the arrival.
- **A follow switch during another one's fly-over starts from where the camera is** (`followBlends`); starting from the team before cut the half-finished flight in one frame.
- A chase view's heading needs a window in time as well as in pixels (`moment.sweep`): close in and fast, a pixel window alone swung the camera with every bend.
- **Screen distances must use the Mercator stretch** (`Route.progressPerPixel`): route progress is in ground degrees, so equator pixels made smoothing and look-ahead twice as large at 60° N.
- Check camera changes frame by frame (the `marker` browser spec scrubs the preview and tracks a picture marker): a still frame or a short export hides jumps.
- **A camera move that looks at a place carries `shot` through the move on to the next leg.** Without it, `keepInView` snapped the zoom out to the marker the moment the move on began (found frame by frame).
- **A camera detour's flight back goes to the live route camera**, and stops are folded in start order on top of it (each unchanged outside its window), so the picture is continuous even when stops overlap, a leg changes mid-hold or the followed team switches. Their turns are memoised in whole-video time (`zoomMemo.turns`): a part can start in the middle of a stop. A zoom on the marker zooms about the marker's screen point (`zoomAbout`), exact for any route camera; an absolute zoom would dive levels when the route's zoom changes.
- `keepInView` pulls the camera towards the marker by zooming out. When it starts or stops to matter in the middle of a move, the zoom has a corner: plan the move so that the marker is in the picture anyway (`settling`, `calm` in `view/scene.ts`).
- **The move on to a following leg goes to the camera that leg really starts with** (`moment.nextStart`), with a speed limit, turning or steadiness; worked out without it, the camera jumped for one frame as the leg began.
- Camera steps set `camera.shot` so `keepInView` doesn't pull them; without that, an island showed at zoom 2.
- A fixed camera must be static. It used to zoom out frame by frame (9 → 5.3 → 8 …).
- **The fast-leg zoom-out wavered across tile levels** (9.02, 8.98, 9.02 … with "Close follow"), switching map detail back and forth. The speed limit now takes the fastest pace within ±2 s (`SPEED_HOLD`), holds a zoom up to 0.2 below a whole number on it (`steadyLevel`), and zooms within 0.001 of a whole number count as it (`wholeZoom`: 5.9999 switched levels too). Close follow on the solo demo: 24 → 12 switches, all of them real zooms.
- **At a turning point (up a path and down the same one) a heading taken across the stop flipped by 145–170° in one frame**: both ends of the window are nearly the same place. The heading looks only along its own leg and is averaged over time on a fixed grid (`model/cameraPace.ts`).
- **Right at a stop, rounding can put a time on the leg before or after**: a camera worked out "at the start of the next leg" was the end of the last one, two zoom levels off. Ask a millionth of a second inside (`inside` in `model/cameraPace.ts`).
- **Letting the speed limit go at every paused stop wavered** (9 → 11 → 9 at each one): only before a much slower leg or with a zoom on arrival.
- **Anything averaged across a stop between a flight and a walk sees both paces**: at the walk's zoom, a second of the flight is many screens away. The limit, the steadiness and the chain's start each say how much of the other leg counts (`slowsFrom`, `across`, `low` in `model/cameraPace.ts`). Check such trips with *Whole leg*, *Steady motion*, *Very steady* and no pause.

### Map style and tiles

- `map.setSourceTileLodParams` calls `_update(true)`, which loops if it is triggered from `styledata`. Call it **once per new source object** (a WeakSet).
- **Never set it on the terrain's source** (`steadyTilt` leaves `terrain` out). MapLibre picks the height tiles with it but the terrain mesh without it; a mesh tile that found no tile one level below fell back to a level 5 one, and the ground jumped by up to 486 m between two frames of an orbit (MapLibre 6.20, still in 6.23).
- **Hill shading is anchored to the map** (`hillshade-illumination-anchor`). With the default (`viewport`) the light turns with the camera, but on terrain MapLibre caches the shading per tile and doesn't redraw it for a new bearing: neighbouring tiles were lit from different sides and flipped as the camera turned.
- 3D water and label pop-in is reduced (tile detail-level settings) but couldn't be verified with fake tiles. Labels can still switch, because MapLibre re-places symbols every frame.
- **Tile levels pop at every whole zoom** (vector tiles; hill shading at every half). Measured with real tiles: each level brings whole classes at once (primary roads and woods at 7, rail and villages at 8, secondary roads at 9 …). These groups fade over 0.6 s through `["global-state", "level<n>"]` (`FADE_LEVELS`, `levelFades`). What can't be faded: water and park outlines that change shape, small rivers and lakes (no attribute tells new from old) and labels that collision re-places.
  - MapLibre accepts only `tileSize: 512` for a vector source (another size left the style empty), so the switch can't be moved to half levels.
  - A fade must stay **non-data-driven**: a global-state value inside a per-feature expression reloads the tiles on every change. That's why groups are separate layers (`byLevel`). The whole style has `transition` 0, or MapLibre spreads every paint change over 0.3 s of real time and an exported frame is caught halfway.
  - Place ranks are not stable between levels (about 14 % change). Only rank bands whose members almost all arrive with the level are grouped; the few others fade briefly.
  - Ground: glaciers are there from 0, rock, sand and wetland come at 7. Nearly all paths come at 13 (a few long trails at 12), peaks at 7. Not groupable: ferries grow by a few at each level from 4 on, and later peaks can't be told from old ones (`rank` is worked out anew per level).
  - Grouped name layers lie **below** the rest, so the bigger names keep their collision priority.
  - The fade samples the camera on a 0.1 s grid and keeps those zooms between frames (`zoomMemo`, keyed by everything that moves the camera). Without that, the extra camera calls made a Chase-cam frame 10–28 ms instead of 1–2.
- **Contour spacings must divide each other** (200, 100, 50, 10; not 20 or 25 between 100 and 50): otherwise lines vanish at a tile level, and only new lines can fade. Don't use the library's `level` for major lines, it changes with the tile level. The same line still shifts a little between levels, as each is worked out from other height tiles.
- **Not everything can be mixed by global state.** `color-relief-color` knows only the height, and `hillshade-method` is no color: looks that differ there get a layer each (`Ink.split`), faded by `color-relief-opacity` and `hillshade-exaggeration`. A list of colors (one per light) takes no sum either, only an `interpolate` between lists. The route's glow has a color and an opacity per feature: its share is in the data.
- **Two half-strong layers on top of each other don't make a full one** (0.5 and 0.5 cover 0.75): the lower one must be drawn stronger (`stacked`), or the land shines through halfway between two looks.
- **A layer at opacity 0 still loads its tiles, and its names push others away.** Hide what no look shows with `visibility` (it takes global state), but switch it only as a change begins or ends: except for raster layers, each switch makes the map work through the source's tiles again.
- **`setStyle` puts all global state back to its defaults when the style's state differs** (one look more): set the frame's values again after it (`Stage.applyState`). The style says that it is there only later, so in the app the next frame usually hides the loss: the check for it is a unit test with a stand-in map (`tests/unit/view/stage.test.ts`).
- **A night the video hurries through is under a second long.** A look for it would flash: `nightTimes` leaves out what is shorter than the change.
- **A height ramp must not turn blue at 0 m:** there is land below the sea. Leave the sea to the water layer.
- **Never fade names from white to dark through grey:** halfway the text and its outline have the same grey, and a camera that rests there shows unreadable names. Change them within a tenth of a zoom level (`tone`).
- **A raster tile that failed can't go through `map.refreshTiles`:** it becomes "expired", counts as drawable without a texture, and every frame throws until it has loaded ("reading 'bind'"). `Stage.retryTiles` sets it back to loading.
- **A 256 px picture tile at `tileSize: 256` is soft in 1080p** (up to 2.8 video pixels each). Satellite uses 181. The finer distance of `steadyTilt` isn't for pictures: it doubled their tiles and made the foreground blurrier.
- **Only EOX's 2016 pictures may be used in any video**; the later years are non-commercial.
- **`mountain_peak` is not only peaks**: from 13 on it also has cliffs, ridges and arêtes (lines), and saddles at every level. Filter by class. The tiles thin peaks per grid cell, so a famous one can be missing at a low zoom.
- **`idle` doesn't mean that every tile arrived.** A tile that failed (500, 429, offline) counts as loaded, so gaps went into exports without a word. Read `Stage.failedTiles` after `settle`. An `error` listener on the map also turns off MapLibre's own logging: log the error there.
- **Don't wait on `isStyleLoaded()` to set source data.** It is also false while a source is still processing earlier data, and the `styledata` event it then waited for may never come: after reopening the preview, the travelled route stayed undrawn. `applyData` now sets data on every source that exists and waits only for missing ones. Restyles are skipped when nothing in the style changed (the Follow switch and captions don't change the map).

### Moving marker

- **Don't draw the moving marker as a GeoJSON layer.** MapLibre processes source data in a worker, so the marker trails the camera by a frame or more. It jumped by 33 px per frame at zoom 9 and was mostly off screen at zoom 15. It is now drawn on the overlay canvas (`Stage.placeMarkers`, `map.project` right after `jumpTo`). Syncing the camera to data events made it worse, so that approach was dropped.
- **The map can't avoid the moving marker** (it is on the overlay): keep stop names clear of it by offset, sized by the marker.
- **Never hand the moving marker's data to a map style.** `Stage.setLook` used to pass the last frame's `traveler` data into `buildStyle`, which left a frozen copy of the marker on the map (preview, export), most visible with a team's own emoji marker.
- **Every marker shape has a canvas size of its own** (an arrow's is 208 px, a round one's 96): the look before was drawn at the new look's size while it faded, so a round marker grew to 2.2 times its size before a leg with an arrow, and stayed solid until it vanished. Keep icon, size, anchor and shadow together (`MarkerLookOnScreen`), and dissolve both looks.
- **A line over the date line needs longitudes that go on past ±180** (`acrossDateLine`): a jump from 179 to −179 is drawn all the way back round the world, in flat and globe views. On the overlay, an arc gets a gap at the flat view's seam (`crossesSeam`).
- **Never subtract two longitudes directly: use `wrappedLongitudeDelta`.** A plain difference across the date line is about 360° too much: the arrow marker pointed backwards for a few frames there, and two teams on either side of it counted as a world apart. `map.project` doesn't wrap either: on the flat map the marker left the screen while the camera was on the other side, so the overlay moves it to the camera's copy of the world first.

## 3D and terrain

- MapLibre can't raise lines, so lines are draped on the terrain. Symbols get `symbol-height-offset` (about 14 px). Terrain is off on the globe.
- **Never trust the map's own camera height on terrain.** MapLibre clamps the camera's target to the loaded terrain at the current tile zoom: it jumped up to 997 m between frames over the Alps. The scene now gives a smoothed `camera.elevation` from its own height tiles.
- **On terrain `map.project` needs the ground tile.** After a jump while paused it arrives later than the frame, and the marker sat about 100 px off until the next frame: the Stage places the markers again when the map is `idle`.
- **Tilted terrain can miss a pixel of the top edge** for a frame while zooming; what is behind the map shows there. So that is the land's color on a flat map (`behindMap` in `view/mapStyle.ts`), and space only on the globe.
- **Without terrain, `map.project` ignores heights:** it projects every place at the camera's height. While the camera is raised (following a plane), ground markers are projected by the app (`onGround`).
- **On the globe, `elevation` does nothing and `map.project` knows neither heights nor what is behind the planet.** Flat sums put flight arcs beside the globe. Use `model/globe.ts` for anything in the air there, and hide what the planet covers (`clear`).
- **MapLibre's own markers (the editor's pins) stay at a fifth of their opacity behind the globe**, and can still be clicked (`opacityWhenCovered`, 0.2). `styles.css` hides them there (`.is-globe .maplibregl-marker-covered`). What works with their places on screen must ask `behindGlobe` too: `map.project` puts a hidden place among those that show (counts, labels), and `getBounds` counts the back of the globe as in view.
- **Flat sums can't frame a large trip on the globe.** `fitPoints` put half a world trip behind the planet. From about 12° on use `model/ending.ts` (`tripOnGlobe`, `globeFrame`).
- **A tilt pushes the globe down in the frame**, under the distance card. To move it, use `Camera.shift`. It is MapLibre's padding, which stays set: give it with every `jumpTo`, also 0. It moves the map by half the frame at most; the overlay must stop there too.
- **Turn the globe by longitude alone**, at one latitude and zoom, and not through `mix`: a blend takes the short way round and changes the globe's size. A flight out against the turn makes the camera swing back and forth (`outroWay`).

## UI

- Re-rendering segmented controls or the bottom sheet made the sheet jump to the top, and moving the sheet made the map flicker. Use `position: relative` containers, keep the scroll position, and don't rebuild whole panels on every change.
- Phone: the topbar needs a z-index above the sheet, or the ⋯ menu (Save/Load) disappears behind it. `.app` uses `overflow: clip`.
- Disclosure states are remembered (`remembered()`), so clicking an already-open disclosure closes it. Check `.open` before clicking, in code and in tests.
- Flag emoji: Windows renders them as letters, in the DOM and on canvas, and therefore in exported videos too.
- Two places used to decide the marker (leg emoji vs team marker), which confused users. Keep one source of truth and explain the relationship where both appear.
- The preview's bar didn't wrap on desktop, so a long camera readout (tilt and turn) pushed Export MP4 and Close off the right edge (even at 1440 px). Bars that hold a growing number of controls must wrap or shrink; check them at 1100 px too (`PLAYER_BAR_FITS` in the tests). On the other side, a bar that always wraps wastes a line of video at 1440 px: it is one line when that fits (the readout moves under it), checked by "Preview bar: one line at 1440 px".
- A select's text is clipped silently on a phone (about 130 px of text in the detour rows): keep option names short and check every option, not just the selected one (`SELECT_FITS`).
- **Anything clickable on the editor map must keep its events from MapLibre** (`mousedown`, `touchstart`, `click`, `dblclick`, arrow keys): the map listens on the element around the markers and would pan, zoom, turn or open a leg as well (`view/mapItems.ts`). Things only the editor map draws are added in `EditorMap.setLook`, never in `buildStyle`, which the video shares.
- **An edit starts from the project, never from what was drawn last.** The items and a detour's view are drawn once per animation frame: a second arrow key within the same frame moved the old view, and the first step was lost.
- **After a drag that began on something over the map, the browser sends a click to what is around both ends**, often the map's own container: MapLibre then takes it as a click on empty map and the leg closes. Drop it (`dropNextClick`).
- **Out and back on the same road, the nearest point of the route is ambiguous**: look only near where the thing is and stay on its pass (`Route.nearest`).
- The video-frame guide dims its surroundings with a huge box-shadow. The map stage must clip it, or it greys the sidebar on desktop.
- **Something picked for the whole video (a camera switch, a map look) must not hide what is changed on a leg.** The editor map went on showing a picked moment's look, so a look chosen on a leg card seemed to do nothing. The Route tab shows the leg's, and opening a stop or leg drops the video's pick.

## Data and services

- **`video.outro` is null while the ending is automatic.** Sums with it give a video without an ending: ask `endingSeconds`.
- **A time of day needs its day.** `leg.depart` / `leg.arrive` below 1440 have no day (the schedule places them), from 1440 on they do. Never write `minutes % 1440` or a typed "10:15" straight into a leg: on day 3 it would go to the day of the leg before and take the later legs along. Use `typedTime` and `writeTime` (`model/legTimes.ts`).
- When loading a project, cuts (part boundaries) must be remapped through the new ids, or the parts are lost.
- **Undo restores through `readProject`, which gives stops new ids.** The current snapshot must be taken from the restored project, not the stored text, or every next Undo sees a "change" and gets stuck. Never keep stop objects or ids across an undo: Undo is off while a dialog is open (`history.ts`), and the trip text dialog compares the trip before it applies. Automatic changes after an edit (pace after routing) go into the current step (`absorb`), never a new one. Only when they come on their own ("geometry", "team"): calling `absorb` while handling the person's own edit swallows that edit, because history hears of it after the editor. A drag must not write to the project before it ends (the undo timer or a route would record half of it): try values on a copy (`model/draft.ts`), and draw timing from `shownProject()`.
- **Places on a leg are shares of three different things** (the way, the eased way, the leg's time). Never turn them into seconds, or back, by hand: `timeOfPlace` / `placeAtTime` in `model/timelineEdit.ts` do, and round to the nearest place in *time*. Compare distances between places with `waitsClash` / `stopsClash`: 0.688 − 0.683 is less than 0.005, and a file would lose the detour.
- Routing's "Route ready." is added after a note that is showing instead of replacing it (the note may carry an Undo button). A change drops the run under way (`scheduleRouting`): its late answer would say "Route ready." for the old trip, and the next run would then replace the note.
- The Android system photo picker removes the location from photos (a privacy rule). On iPhone, the user must switch on *Options → Location* in the picker. Without a location, the app says why.
- adsbdb's route data may not be copied into other databases: only look up what the user asks for.
- Routed legs are kept in the browser (`services/routeCache.ts`), so tests that count routing requests must use a fresh browser context (each Playwright context has its own IndexedDB).
- Airport-code detection must not swallow hyphenated place names (Neu-Ulm).
