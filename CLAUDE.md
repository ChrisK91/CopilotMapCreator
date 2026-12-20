# Waypoint Slop: notes for Claude Code

Waypoint Slop (repo `ChrisK91/CopilotMapCreator`) creates animated travel-map videos. Simple videos can be the route someone has travelled on their holiday, complex videos can show multiple players like in the show Jetlag The Game.

It is a static single-page app built with Vite 6, strict TypeScript, MapLibre GL JS 6.20 (OpenFreeMap vector tiles), mediabunny (MP4 export), exifr (photo locations) and country-flag-icons (flag markers). There is no backend. The project lives in memory, and users save it as a JSON file themselves.

ARCHITECTURE.md has the design decisions, layers and data flow (not imported: read it before structural changes). The full write-up of each area is in `docs/areas/` (not imported: read it when you work there). DESIGN.md has the visual and UX rules of the editor (tokens, which control when, writing). This file adds how to work with the owner, what drives the design, where each area lives, and the general pitfalls (area-specific ones: `docs/pitfalls.md`).

## Which doc to read

Architecture guidance is in ARCHITECTURE.md. The full write-ups per area are in `docs/areas/`. **Before changing an area, read its docs/areas file and its section in `docs/pitfalls.md`; subagent briefs must name both.** Briefs for visual work must also require before and after screenshots (section 1). When something is built, describe it there, and name a new feature and its key code in the table below.

| Change | Key code | Read |
|---|---|---|
| Itinerary: stops and legs, bend points and runs, selection, map menu, up to six arrival photos per stop, status line, getting started, mini preview, phones, undo and versions, map labels, Style tab | `view/itinerary.ts`, `controller/editor.ts`, `model/runs.ts` (`syncRun`), `#status` / `setStatus`, `controller/guide.ts`, `controller/miniPreview.ts` | `docs/areas/editor.md` |
| Video camera, leg cameras, camera steps, presets, start view, steadiness, follow switches, fast legs | `model/camera.ts`, `view/scene.ts`, `model/cameraPresets.ts`, `model/follow.ts`; `video.camera`, `leg.shot`, `video.startView`, `damping`, `video.switches`, `maxSpeed` | `docs/areas/camera.md` |
| Camera moves along a leg (preview **Moment**, key M), waits along a leg (up to four, with captions) | `leg.keys`, `model/cameraKeys.ts`; `leg.waits`, `model/waits.ts` (`waitedProgress`, `editWaits`, `timedWaits`, `waitSpot`) | `docs/areas/camera-moves.md` |
| Camera detours (camera stops): fly to a place, zoom on the marker, circle the stop (orbit), always back to the live route camera | `leg.cameraStops`, `model/cameraStops.ts` (`ORBIT_SPEED`, `stopFlyOut`), `view/stopsField.ts`, `applyStops` | `docs/areas/camera-detours.md` |
| Timeline under the map: journey bar, camera lane, strip of marks, Edit and Watch | `view/timelineBar.ts`, `view/timelineMarks.ts`, `view/icons.ts`, `WATCH_EVENT` | `docs/areas/timeline.md` |
| Moving marker, marker shapes and fine-tuning, team markers, flags, marker path, size by perspective, captions, credits, stop names | `view/overlay.ts`, `view/marker.ts`, `view/markerShape.ts`, `video.traveler` | `docs/areas/markers.md` |
| Export, formats, fps, quality, layers and key colours, timecode, More exports (perspectives, CSV, chapters, ZIP), in/out, frame steps, parts | `controller/exporter.ts`, `model/timecode.ts`, `model/parts.ts` | `docs/areas/export.md` |
| Teams (⋯ menu): shared stops and stretches, overlap, leaderboard, events, points, news; trip clock (times of day, meet-ups, up to 31 days) | `legKey` / `syncSharedLeg`, `video.points` / `model/points.ts`, `video.news` / `withVisits`, `model/clock.ts` | `docs/areas/teams.md` |
| 3D (behind Projection): Tilted, Free 3D, terrain, buildings, turn with the route, per-leg angles, smoothed heights, flight arcs | `model/view3d.ts`, `services/elevation.ts`, `view3d.smoothing`, `view3d.arc` | `docs/areas/3d.md` |
| Routing, search (places, flight numbers, airport codes), trip from photos | `services/routing.ts`, `controller/search.ts`, `services/geocoding.ts`, `services/flights.ts`, `services/photos.ts`, `model/photoTrip.ts` | `docs/areas/services.md` |
| Map looks (styles, layers, fades) | `model/themes.ts`, `view/mapStyle.ts` | ARCHITECTURE.md |
| Before touching an area, also read its section in docs/pitfalls.md | | `docs/pitfalls.md` |
| Visual and UX rules | `styles.css`, `design.html` | `DESIGN.md` |
| Open ideas | | `TODO.md` |

---

## 1. Working with the owner

- **Simple first.** The default app must be very easy to use. Advanced features are hidden but easy to find: in a disclosure, a menu, a flyout or a page of their own. They should be intuitive and give fine-grained control.
- **Check before building.** Before implementing a feature (or adding one to `TODO.md`), check that it isn't already possible with what the app has, e.g. a leg's pause, camera steps or camera moves. If it is, say how, and build or list only the part that is missing.
- Ask when a request is genuinely ambiguous. Before building something big (3D, camera steps), think through the pitfalls and inconsistencies first, and write code after that.
- **Visual changes need before and after screenshots.** Since images have large token cost, limit them to one side-by-side image.
- **One PR per feature batch**, unless the owner says to keep things in the same PR. When asked to stop after creating a PR for review, stop.
- Make commits as `Claude <noreply@anthropic.com>`. Run `npm run build` before every commit.
- The owner reviews on a phone and on a computer (sometimes Windows). Bugs often come from real use: photos from Android and iPhone, the bottom sheet on a phone, exports.
- After a batch, the owner likes an **expert UX review**: look for junk, inconsistencies and regressions, think about features users can't achieve yet, and fix what is clear. Review for each user in DESIGN.md → Target group (amateur, intermediate, expert).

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

## 3. Pitfalls and lessons learned

Only the general lessons are here; the area-specific ones (camera, map style and tiles, markers, 3D, UI, data, testing) are in `docs/pitfalls.md`.

- **Don't draw the moving marker as a GeoJSON layer** (it trails the camera; it is on the overlay canvas, `Stage.placeMarkers`), and never hand its data to a map style (frozen copy) (details: docs/pitfalls.md)
- **Blend cameras along the van Wijk path (`mix`), never center and zoom separately**, and a blend keeps the way round it began (`mix(…, turn)`) (details: docs/pitfalls.md)
- **Screen distances must use the Mercator stretch** (`Route.progressPerPixel`), not equator pixels (details: docs/pitfalls.md)
- **Check camera changes frame by frame** (`suite_marker` scrubs the preview): a still frame or a short export hides jumps (details: docs/pitfalls.md, Camera)
- **Never trust the map's own camera height on terrain**: the scene gives a smoothed `camera.elevation` (details: docs/pitfalls.md)
- **Don't wait on `isStyleLoaded()` to set source data** (`applyData` sets data on every source that exists) (details: docs/pitfalls.md)
- Level fades must stay **non-data-driven** (a global-state value in a per-feature expression reloads the tiles) (details: docs/pitfalls.md)
- **Undo restores through `readProject`, which gives stops new ids**: take the snapshot from the restored project; automatic changes go into the current step (`absorb`) (details: docs/pitfalls.md)
- When loading a project, remap ids (cuts) or user work is lost (details: docs/pitfalls.md)
- Don't rebuild whole panels or the bottom sheet on every change: the sheet jumps and the map flickers (details: docs/pitfalls.md)
- Disclosure states are remembered (`remembered()`): check `.open` before clicking, in code and in tests (details: docs/pitfalls.md)
- Map fonts are served empty in the tests, so map text never renders; a text check needs real glyphs (details: tests/e2e/README.md, Notes)
- **Check that a new test fails without the fix** (details: tests/e2e/README.md, Writing tests)
- Keep test exports short: every exported second is 30 rendered frames (3D with terrain about 0.9 s per frame) (details: tests/e2e/README.md)
- Routed legs are cached in IndexedDB: tests that count routing requests need a fresh browser context (details: docs/pitfalls.md)

## 4. Testing

- See `tests/README.md` (which kind of test) and `tests/e2e/README.md` (running and writing browser tests). Long test output costs tokens: run only what you need and keep output short.
- Prefer Vitest unit tests where they fit; use the browser tests for what needs a real page, map or export. **Vitest is not set up yet:** `tests/README.md` says what the first unit test must add.
- While working, run only the tests for the areas you touch. CI runs every browser suite on a pull request that changes the app or the tests.
- **Browser tests:** `npm run build`, then `python3 -I tests/e2e/e2e.py dist <chrome> <screenshot-dir> --only <suites>`. In the cloud container, Chrome is `/opt/pw-browsers/chromium`.
- **Cover everything with as few checks as possible.** New checks may overlap old ones: extend or adapt an existing check before adding one, and remove checks that became obsolete. Checks named in `GUARDS` (`tests/e2e/e2e.py`) guard the pitfalls above: never remove or rename them.
- When changing the map, camera or export, check route creation, rendering, camera movement and an MP4 export in a real browser (the browser suites do this).
