# Waypoint Slop: notes for Claude Code

@AGENTS.md
@ARCHITECTURE.md

Waypoint Slop (repo `ChrisK91/CopilotMapCreator`) makes animated travel-map videos in the style of Jet Lag: The Game, exported as MP4. It is a static single-page app built with Vite 6, strict TypeScript, MapLibre GL JS 6.20 (OpenFreeMap vector tiles), mediabunny (MP4 export), exifr (photo locations) and country-flag-icons (flag markers). There is no backend. The project lives in memory, and users save it as a JSON file themselves.

AGENTS.md has the hard rules and ARCHITECTURE.md the design decisions, layers and files; both are imported above. The full write-up of each area is in `docs/areas/` (not imported: read it when you work there). DESIGN.md has the visual and UX rules of the editor (tokens, which control when, writing). This file adds how to work with the owner, what drives the design, what exists, and the pitfalls found so far.

## Which doc to read

Only this file, AGENTS.md and ARCHITECTURE.md load by default. The full write-ups per area are in `docs/areas/` (index: `docs/areas/README.md`). **Before changing an area, read its docs/areas file; subagent briefs must name the file.** Briefs for visual work must also require before and after screenshots (section 1). When something is built, describe it there and add a line to section 3 below if it is a new feature.

| Change | Read |
|---|---|
| Video camera, leg cameras, camera steps, presets, start view, steadiness, follow switches, fast legs | `docs/areas/camera.md` |
| Camera moves along a leg, waits along a leg | `docs/areas/camera-moves.md` |
| Camera detours (camera stops), circling a stop (orbit) | `docs/areas/camera-detours.md` |
| Timeline under the map | `docs/areas/timeline.md` |
| Moving marker, marker shapes, team markers, flags, captions, stop names | `docs/areas/markers.md` |
| Export, formats, parts, timecode, markers CSV, chapters, in/out | `docs/areas/export.md` |
| Teams, leaderboard, events, points, news, trip clock | `docs/areas/teams.md` |
| 3D, terrain heights, flight arcs | `docs/areas/3d.md` |
| Routing, search, flights, trip from photos | `docs/areas/services.md` |
| Itinerary, bend points, selection, map menu, status line, phones, undo and versions, Style tab | `docs/areas/editor.md` |
| Visual and UX rules | `DESIGN.md` |
| Open ideas | `TODO.md` |
| Earlier batches and what they built | `docs/history.md` |

---

## 1. Working with the owner

- Reply in English. Everything in the repository is in English: identifiers, comments, UI text, docs, commit messages and test names. The first Copilot-built version was German; that is gone from the code (checked Dec 2026) and only survives in old git history. Real place names stay as they are (München, Wien), and old file formats keep their original keys so older project files still open.
- **Simple first.** The default app must be very easy to use. Advanced features are hidden but easy to find: in a disclosure, a menu, a flyout or a page of their own. They should be intuitive and give fine-grained control.
- **Check before building.** Before implementing a feature (or adding one to `TODO.md`), check that it isn't already possible with what the app has, e.g. a leg's pause, camera steps or camera moves. If it is, say how, and build or list only the part that is missing.
- Ask when a request is genuinely ambiguous. Before building something big (3D, camera steps), think through the pitfalls and inconsistencies first, and write code after that.
- **Visual changes need before and after screenshots.** Any change that alters what the app looks like (editor, preview, timeline, video frames) must show before and after screenshots, same viewport and state (desktop 1440×900 and phone 390×844 where relevant, light/dark where relevant), in the final report. Take the "before" from the previous commit's build (or main) before changing anything. Subagent briefs for visual work must require this.
- **One PR per feature batch**, unless the owner says to keep things in the same PR. When asked to stop after creating a PR for review, stop.
- Make commits as `Claude <noreply@anthropic.com>`. Run `npm run build` before every commit.
- The owner reviews on a phone and on a computer (sometimes Windows). Bugs often come from real use: photos from Android and iPhone, the bottom sheet on a phone, exports.
- After a batch, the owner likes an **expert UX review**: look for junk, inconsistencies and regressions, think about features users can't achieve yet, and fix what is clear. Review for two people:
  - **the amateur** who wants to show a holiday, and
  - **the expert** who tracks several travellers or teams at once.

## 2. What drives the design

1. **The video is the product.** The editor exists to make a good video. Anything the editor shows (markers, team identity, camera) must look exactly as it will in the video. One module decides each look, for example `view/marker.ts` for markers.
2. **Progressive disclosure.**
   - Each stop and leg in the list is one short row, and only one is open at a time.
   - Leg extras sit under "Style, camera & more", grouped as Look, Camera, Timing and Teams.
   - In the Video tab, format, text, on-screen options and pace stay in view. "Fine-tuning" folds away Camera, Opening & ending, Route & photos and Timing.
   - A folded section always **shows its current value**, so nothing hides behind a closed row.
3. **Automatic by default, manual when the user says so.**
   - Leg durations are automatic ("auto") until the user changes one. A changed leg is marked with the edit icon in the timeline (✎ in the leg row), and ↺ makes it automatic again.
   - A pace factor scales only the automatic legs.
   - Camera, zoom and overlap settings work the same way: "Video setting" is the default for each leg, and a leg can override it.
4. **Never lose user work silently.** Show which legs fell back to straight lines. Validate imports. Remap ids when loading, for example the cuts that split the video into parts.
5. **Phones are first-class.**
   - Phones use a bottom sheet with a fixed map.
   - Controls must be keyboard accessible and usable on narrow screens.
   - The preview must work full screen.
6. **Privacy and modest network use.** Every request is started by the user. Photos never leave the browser. No API keys. Don't present community endpoints as production services.

## 3. What exists, by area

One line per area; the requirements and design of each are in its `docs/areas` file.

- **Itinerary** (`view/itinerary.ts`, `controller/editor.ts`): stops and legs alternate; each leg has mode, emoji, colour, line, camera, zoom, pause, motion curve and optional GPX. Hidden stops (`showMarker: false`) are bend points; a run plays as one leg (`model/runs.ts`, `syncRun`). Right-click / long-press adds a stop; up to six arrival photos per stop. Details: `docs/areas/editor.md`.
- **Waits along a leg** (`leg.waits`, `model/waits.ts`, `waitedProgress`, `editWaits`, `timedWaits`): up to four stops on the way with optional captions, also added from the preview's camera bar (`waitSpot`). Details: `docs/areas/camera-moves.md`.
- **Search** (`controller/search.ts`, `services/geocoding.ts`, `services/flights.ts`): Nominatim places, flight numbers and airport-code pairs ("Neu-Ulm" is a place first). Details: `docs/areas/services.md`.
- **Camera** (`model/camera.ts`, `view/scene.ts`): `video.camera` is the default for legs ("auto"); leg cameras follow / whole leg / fixed, camera steps (`leg.shot`), presets (`model/cameraPresets.ts`), start view (`video.startView`), steadiness (`damping`), follow switches (`video.switches`, `model/follow.ts`), fast-leg limit (`maxSpeed`). Details: `docs/areas/camera.md`.
- **Camera moves** (`leg.keys`, `model/cameraKeys.ts`, preview **Move**, key M). Details: `docs/areas/camera-moves.md`.
- **Camera detours** (`leg.cameraStops`, `model/cameraStops.ts`, `view/stopsField.ts`, `applyStops`): fly to a place, zoom on the marker or circle the stop (orbit, `ORBIT_SPEED`, `stopFlyOut`), always back to the live route camera. Details: `docs/areas/camera-detours.md`.
- **3D** (`model/view3d.ts`, behind Projection): 2D default, Tilted, Free 3D; terrain, buildings, turn with the route, per-leg angles, smoothed heights (`view3d.smoothing`, `services/elevation.ts`), flight arcs (`view3d.arc`). Details: `docs/areas/3d.md`.
- **Teams** (⋯ menu): shared stops and stretches (`legKey`, `syncSharedLeg`), overlap modes, team markers, leaderboard, events, points (`video.points`, `model/points.ts`), news (`video.news`, `withVisits`). **Trip clock** (`model/clock.ts`): times of day, meet-ups, up to 31 days. Details: `docs/areas/teams.md`.
- **Export** (`controller/exporter.ts`, mediabunny, WebCodecs): 16:9, 9:16, 1:1, 4:5 at 720p/1080p/4K; fps, quality, layers and key colours, timecode (`model/timecode.ts`), More exports (perspectives, CSV, chapters, ZIP), in/out, frame steps, parts (`model/parts.ts`). Details: `docs/areas/export.md`.
- **On screen and markers** (`view/overlay.ts`, `view/marker.ts`, `view/markerShape.ts`): caption, progress, credits, stop names, marker shapes and fine-tuning, marker path (`video.traveler.smooth`), size by perspective. Details: `docs/areas/markers.md`.
- **Photos** (`services/photos.ts`, `model/photoTrip.ts`): a trip from photo locations and times, arrival slideshows. Details: `docs/areas/services.md`.
- **Timeline** (`view/timelineBar.ts`, `view/timelineMarks.ts`, `view/icons.ts`): the journey bar, camera lane, strip of marks with Edit and Watch (`WATCH_EVENT`). Details: `docs/areas/timeline.md`.
- **Status line, getting started, map labels, Style** (`#status`, `setStatus`, `controller/guide.ts`, mini preview, History & versions). Details: `docs/areas/editor.md`; map looks in ARCHITECTURE.md.

## 4. Pitfalls and lessons learned

**Map, camera and markers**
- **Don't draw the moving marker as a GeoJSON layer.** MapLibre processes source data in a worker, so the marker trails the camera by a frame or more. It jumped by 33 px per frame at zoom 9 and was mostly off screen at zoom 15. It is now drawn on the overlay canvas (`Stage.placeMarkers`, `map.project` right after `jumpTo`). Syncing the camera to data events made it worse, so that approach was dropped.
- **Follow → follow blends must keep following the marker.** Blending towards the next leg's start made the camera race ahead. But recompute the follow camera at the blended zoom (smoothing, look-ahead and offset are in screen pixels), or the marker drifts and jumps when the next leg starts.
- **Blend cameras along the van Wijk path (`mix`), never center and zoom separately.** Linear centers with a changing zoom threw the marker off screen during the opening flight.
- **Look-ahead must fade in and out at run ends.** Clamping it at the end only made the camera jump ahead by the whole lead when the next leg started.
- **A blend that turns half a circle must keep its way round.** The short way round flips when a chase view's heading wobbles around the opposite direction, and the whole map spun in one frame (epic video, follow switch to everyone). Blends take the turn as they began (`mix(…, turn)`), and a leg's blend goes to the camera the next run really has when it starts (`moment.nextStart`): worked out with the current motion, that target swung 155° at a U-turn.
- **A follow switch during another one's fly-over starts from where the camera is** (`followBlends`); starting from the team before cut the half-finished flight in one frame.
- A chase view's heading needs a window in time as well as in pixels (`moment.sweep`): close in and fast, a pixel window alone swung the camera with every bend.
- **Screen distances must use the Mercator stretch** (`Route.progressPerPixel`): route progress is in ground degrees, so equator pixels made smoothing and look-ahead twice as large at 60° N.
- **The map can't avoid the moving marker** (it is on the overlay): keep stop names clear of it by offset, sized by the marker.
- Check camera changes frame by frame (`suite_marker` scrubs the preview and tracks a picture marker): a still frame or a short export hides jumps.
- **A camera move that looks at a place carries `shot` through the move on to the next leg.** Without it, `keepInView` snapped the zoom out to the marker the moment the move on began (found frame by frame).
- **A camera detour's flight back goes to the live route camera**, and stops are folded in start order on top of it (each unchanged outside its window), so the picture is continuous even when stops overlap, a leg changes mid-hold or the followed team switches. Their turns are memoised in whole-video time (`zoomMemo.turns`): a part can start in the middle of a stop. A zoom on the marker zooms about the marker's screen point (`zoomAbout`), exact for any route camera; an absolute zoom would dive levels when the route's zoom changes.
- A nested fold inside a leg's "Style, camera & more" (Camera moves) makes `.leg-more summary` match twice: tests use `.leg-more > summary`.
- `keepInView` pulls the camera towards the marker. Camera steps set `camera.shot` so they aren't pulled; without that, an island showed at zoom 2.
- A fixed camera must be static. It used to zoom out frame by frame (9 → 5.3 → 8 …).
- `map.setSourceTileLodParams` calls `_update(true)`, which loops if it is triggered from `styledata`. Call it **once per new source object** (a WeakSet).
- 3D water and label pop-in is reduced (tile detail-level settings) but couldn't be verified with fake tiles. Labels can still switch, because MapLibre re-places symbols every frame.
- **Tile levels pop at every whole zoom** (vector tiles; hill shading at every half). Measured with real tiles: each level brings whole classes at once (primary roads and woods at 7, rail and villages at 8, secondary roads at 9 …). These groups fade over 0.6 s through `["global-state", "level<n>"]` (`FADE_LEVELS`, `levelFades`). What can't be faded: water and park outlines that change shape, small rivers and lakes (no attribute tells new from old) and labels that collision re-places.
  - MapLibre accepts only `tileSize: 512` for a vector source (another size left the style empty), so the switch can't be moved to half levels.
  - A fade must stay **non-data-driven**: a global-state value inside a per-feature expression reloads the tiles on every change. That's why groups are separate layers (`byLevel`), with their opacity transitions set to 0 so exports stay exact.
  - Place ranks are not stable between levels (about 14 % change). Only rank bands whose members almost all arrive with the level are grouped; the few others fade briefly.
  - Grouped name layers lie **below** the rest, so the bigger names keep their collision priority.
  - The fade samples the camera on a 0.1 s grid and keeps those zooms between frames (`zoomMemo`, keyed by everything that moves the camera). Without that, the extra camera calls made a Chase-cam frame 10–28 ms instead of 1–2.
- **The fast-leg zoom-out wavered across tile levels** (9.02, 8.98, 9.02 … with "Close follow"), switching map detail back and forth. The speed limit now takes the fastest pace within ±2 s (`SPEED_HOLD`), holds a zoom up to 0.2 below a whole number on it (`steadyLevel`), and zooms within 0.001 of a whole number count as it (`wholeZoom`: 5.9999 switched levels too). Close follow on the solo demo: 24 → 12 switches, all of them real zooms.
- MapLibre can't raise lines, so lines are draped on the terrain. Symbols get `symbol-height-offset` (about 14 px). Terrain is off on the globe.
- The video-frame guide dims its surroundings with a huge box-shadow. The map stage must clip it, or it greys the sidebar on desktop.
- **Never hand the moving marker's data to a map style.** `Stage.setLook` used to pass the last frame's `traveler` data into `buildStyle`, which left a frozen copy of the marker on the map (preview, export, mini preview), most visible with a team's own emoji marker.
- **Don't wait on `isStyleLoaded()` to set source data.** It is also false while a source is still processing earlier data, and the `styledata` event it then waited for may never come: after reopening the preview, the travelled route stayed undrawn. `applyData` now sets data on every source that exists and waits only for missing ones. Restyles are skipped when nothing in the style changed (the Follow switch and captions don't change the map).

**UI**
- Re-rendering segmented controls or the bottom sheet made the sheet jump to the top, and moving the sheet made the map flicker. Use `position: relative` containers, keep the scroll position, and don't rebuild whole panels on every change.
- Phone: the topbar needs a z-index above the sheet, or the ⋯ menu (Save/Load) disappears behind it. `.app` uses `overflow: clip`.
- Disclosure states are remembered (`remembered()`), so clicking an already-open disclosure closes it. Check `.open` before clicking, in code and in tests.
- Flag emoji: Windows renders them as letters, in the DOM and on canvas, and therefore in exported videos too.
- Two places used to decide the marker (leg emoji vs team marker), which confused users. Keep one source of truth and explain the relationship where both appear.

- **Never trust the map's own camera height on terrain.** MapLibre clamps the camera's target to the loaded terrain at the current tile zoom: it jumped up to 997 m between frames over the Alps. The scene now gives a smoothed `camera.elevation` from its own height tiles.
- **Without terrain, `map.project` ignores heights:** it projects every place at the camera's height. While the camera is raised (following a plane), ground markers are projected by the app (`onGround`).

**Data and services**
- When loading a project, cuts (part boundaries) must be remapped through the new ids, or the parts are lost.
- **Undo restores through `readProject`, which gives stops new ids.** The current snapshot must be taken from the restored project, not the stored text, or every next Undo sees a "change" and gets stuck. Automatic changes after an edit (pace after routing) go into the current step (`absorb`), never a new one.
- Routing's "Route ready." is added after a note that is showing instead of replacing it (the note may carry an Undo button).
- The Android system photo picker removes the location from photos (a privacy rule). On iPhone, the user must switch on *Options → Location* in the picker. Without a location, the app says why.
- adsbdb's route data may not be copied into other databases: only look up what the user asks for.
- Routed legs are kept in the browser (`services/routeCache.ts`), so tests that count routing requests must use a fresh browser context (each Playwright context has its own IndexedDB).
- Airport-code detection must not swallow hyphenated place names (Neu-Ulm).

**Testing**
- 3D exports in headless software rendering take about 0.9 s per frame with terrain. That is slow, not a hang.
- Every exported second is 30 rendered frames. A 30-second clock export used to take more than a minute of the test run; keep test exports short.
- Test locators should match exact labels. "marker" matched a menu item's description; use "Hide marker" or "Show marker".
- In the Python test harness, never name a variable `box`: it shadows shapely's `box`.
- Check that a new test fails without the fix. The first frozen-marker check passed on the broken build, because a picture marker is never drawn by the map; it needed an emoji marker and a comparison with a fresh page.
- A suite that stops early now reports the test line it stopped at.
- Map fonts are served empty in the tests, so map text never renders. A check about text needs real glyphs: `suite_camera` serves `tests/e2e/fonts/noto-sans-bold-0-255.pbf` for its stop-name check.
- A marker's ring is about 10 px (1080p) wider than its picture: measure clearances from the ring, not the picture.

## 5. Testing

- `npm run build` runs the type check and the build. `npm run dev` is for manual checks.
- **Browser tests: `tests/e2e/`** (see its README). It is a Playwright (Python) suite with fake servers for vector tiles, routing (BRouter), Overpass (rail stations), Nominatim (search and reverse lookups), adsbdb and terrarium elevation tiles.
  - It covers routing, rendering, camera steadiness, phone layouts and real MP4 exports.
  - It is split into 20 independent suites (`--list`). They run 4 at a time, so a full run takes about 2 minutes. While working, run only the suites you touch (`--only editor,view3d`); run everything before a commit.
  - Last run: 560/560 passing (20 suites, about 6.5 minutes). The `timeline` suite covers the timeline marks (camera lane, strip, key, Edit and Watch, keyboard, phone detail line, clusters, no sideways scroll). The `editing` suite covers follow switches, perspectives, timecodes, markers, chapters, arrival pictures, text-only video and points. The `camera` suite also covers the tile-level fades and camera detours (frame-by-frame continuity, Chase cam, zoom about the marker, circling: turn, cap, way back and its speed, turning about the marker, flat push-in, parts, everyone in view). The `shapes` suite covers marker shapes (picker, anchors, ring, picture section, arrow heading, pulse, team shapes, fine-tuning, old files). The `creator` suite covers presets, zoom names, the frame-guide dot, camera moves, waits along a leg (captions, the clock timeline, adding from the preview), frame rate, green screen, in/out points, and the control icons and stepper units (no control emoji in a leg or the preview bar, trash buttons, unit inside the box right after the digits, digits centred; detour rows and bar pairs on one line, the one-tap stay fix). The `features` suite covers the guided start, mini preview, history and versions, bend-point legs, the video camera and the team extras.
  - Run after `npm run build`: `python3 -I tests/e2e/e2e.py dist <chrome-executable> <screenshot-dir> [--only a,b]`. In the cloud container, Chrome is `/opt/pw-browsers/chromium`.
  - Add a check for every fix or feature, in the suite for its area. Every check is an `ok(name, condition, detail)` line. Keep exports to a few seconds, and wait for conditions rather than fixed times.
- When changing the map, camera or export, check route creation, rendering, camera movement and an MP4 export in a real browser, as AGENTS.md requires.
- For UX work, run the `screens` suite: it saves desktop (1440×900) and phone (390×844) screenshots, light and dark, of the empty start, the demo, an open leg, the Style and Video tabs, the preview and the team race demo. Look at them before calling the work done.
- **Design:** follow DESIGN.md. Colours, font sizes, radii, shadows and timings are tokens at the top of `styles.css`; `design.html` shows them all with every control, in light and dark. The `design` suite fails on a raw colour or font size outside the token block.

## 6. Status and backlog (as of 19 Dec 2026)

- **Merged:** everything up to PR #25. What each batch built: `docs/history.md`.
- **Open:** PR #26 (branch `ui-improvements`): timeline marks (camera lane, strip, key, Edit and Watch), icons instead of control emoji, units inside the steppers, "Camera detours", and this split of the docs into `docs/areas/`.
- The owner did **not** want a music track: don't add features that weren't asked for.
- **Open ideas and checks on real devices:** see `TODO.md` (by area). Remove an item there when it is built.
