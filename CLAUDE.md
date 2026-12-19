# Waypoint Slop: notes for Claude Code

@AGENTS.md
@ARCHITECTURE.md

Waypoint Slop (repo `ChrisK91/CopilotMapCreator`) makes animated travel-map videos in the style of Jet Lag: The Game, exported as MP4. It is a static single-page app built with Vite 6, strict TypeScript, MapLibre GL JS 6.20 (OpenFreeMap vector tiles), mediabunny (MP4 export), exifr (photo locations) and country-flag-icons (flag markers). There is no backend. The project lives in memory, and users save it as a JSON file themselves.

AGENTS.md has the hard rules and ARCHITECTURE.md the design decisions, layers and files; both are imported above. The full write-up of each area is in `docs/areas/` (not imported: read it when you work there). DESIGN.md has the visual and UX rules of the editor (tokens, which control when, writing). This file adds how to work with the owner, what drives the design, what exists, and the general pitfalls (area-specific ones: `docs/pitfalls.md`).

## Which doc to read

Only this file, AGENTS.md and ARCHITECTURE.md load by default. The full write-ups per area are in `docs/areas/` (index: `docs/areas/README.md`). **Before changing an area, read its docs/areas file and its section in `docs/pitfalls.md`; subagent briefs must name both.** Briefs for visual work must also require before and after screenshots (section 1). When something is built, describe it there and add a line to section 3 below if it is a new feature.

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
| Before touching an area, also read its section in docs/pitfalls.md | `docs/pitfalls.md` |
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

Only the general lessons are here; the area-specific ones (camera, map style and tiles, markers, 3D, UI, data, testing) are in `docs/pitfalls.md`.

- **Don't draw the moving marker as a GeoJSON layer** (it trails the camera; it is on the overlay canvas, `Stage.placeMarkers`), and never hand its data to a map style (frozen copy) (details: docs/pitfalls.md)
- **Blend cameras along the van Wijk path (`mix`), never center and zoom separately**, and a blend keeps the way round it began (`mix(…, turn)`) (details: docs/pitfalls.md)
- **Screen distances must use the Mercator stretch** (`Route.progressPerPixel`), not equator pixels (details: docs/pitfalls.md)
- **Check camera changes frame by frame** (`suite_marker` scrubs the preview): a still frame or a short export hides jumps (details: docs/pitfalls.md)
- **Never trust the map's own camera height on terrain**: the scene gives a smoothed `camera.elevation` (details: docs/pitfalls.md)
- **Don't wait on `isStyleLoaded()` to set source data** (`applyData` sets data on every source that exists) (details: docs/pitfalls.md)
- Level fades must stay **non-data-driven** (a global-state value in a per-feature expression reloads the tiles) (details: docs/pitfalls.md)
- **Undo restores through `readProject`, which gives stops new ids**: take the snapshot from the restored project; automatic changes go into the current step (`absorb`) (details: docs/pitfalls.md)
- When loading a project, remap ids (cuts) or user work is lost (details: docs/pitfalls.md)
- Don't rebuild whole panels or the bottom sheet on every change: the sheet jumps and the map flickers (details: docs/pitfalls.md)
- Disclosure states are remembered (`remembered()`): check `.open` before clicking, in code and in tests (details: docs/pitfalls.md)
- Map fonts are served empty in the tests, so map text never renders; a text check needs real glyphs (details: docs/pitfalls.md)
- **Check that a new test fails without the fix** (details: docs/pitfalls.md)
- Keep test exports short: every exported second is 30 rendered frames (3D with terrain about 0.9 s per frame) (details: docs/pitfalls.md)
- Routed legs are cached in IndexedDB: tests that count routing requests need a fresh browser context (details: docs/pitfalls.md)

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
