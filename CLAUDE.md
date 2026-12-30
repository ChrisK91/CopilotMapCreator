# Waypoint Slop: notes for Claude Code

Waypoint Slop (repo `ChrisK91/CopilotMapCreator`) creates animated travel-map videos. Simple videos can be the route someone has travelled on their holiday, complex videos can show multiple players like in the show Jetlag The Game.

It is a static single-page app built with Vite 6, strict TypeScript, MapLibre GL JS 6.20 (OpenFreeMap vector tiles), mediabunny (MP4 export), exifr (photo locations) and country-flag-icons (flag markers). There is no backend. The project lives in memory, and users save it as a JSON file themselves.

ARCHITECTURE.md has the design decisions, layers and data flow; DESIGN.md the users, the design principles and the editor's UI rules; `docs/areas/` the full write-up of each area. None of them is imported: read what the task needs. This file adds how to work with the owner, where each area lives, the general pitfalls and how to test.

## Which doc to read

**Before changing an area, read its `docs/areas` file and its section in `docs/pitfalls.md`; subagent briefs must name both.** Briefs for visual work must also require before and after screenshots (section 1). When something is built, describe it in its `docs/areas` file (*Requirements*: what the user can do, one short line each; *Design*: how and why), and name a new feature and its key code in the table below.

| Change | Key code | Read |
|---|---|---|
| Itinerary: stops and legs, bend points and runs, selection, map menu, up to six arrival photos per stop (files, paste, drop, link), status line, getting started, phones, undo and versions, map labels, Style tab | `view/itinerary.ts`, `controller/editor.ts`, `model/runs.ts` (`syncRun`), `model/sections.ts` (`video.sections`, `tidySections`), `#status` / `setStatus`, `controller/guide.ts`; photos of a stop: `controller/stopPhotos.ts`, `services/pictureLink.ts`; undo and autosave: `controller/history.ts`, `controller/autosave.ts`, `services/blobStore.ts` (pictures and tracks once); a stop on a GPX track: `model/splitTrack.ts`, `model/joinTrack.ts` (back again), `controller/trackStop.ts` | `docs/areas/editor.md` |
| Video camera, leg cameras, camera steps, presets, start view, ending (what it shows, the turning globe, automatic length), steadiness, follow switches, fast legs | `model/camera.ts`, `view/scene.ts`, `model/cameraPresets.ts`, `model/follow.ts`, `model/easing.ts` (`ease`, `unease`, `readCurve`, `cameraCurve`: every curve), `view/curvePicker.ts` (the curve chip); `model/ending.ts` (`endingSeconds`, `tripOnGlobe`), `view/endingField.ts`; `video.camera`, `leg.shot`, `video.startView`, `video.endShows`, `endView`, `outro`, `damping`, `video.switches`, `maxSpeed`; the move on to the next leg: `leg.moveOn`, `moveOnSeconds` (`model/timeline.ts`), `view/moveOnField.ts`; a leg's camera for later legs: `model/laterCamera.ts` | `docs/areas/camera.md` |
| Camera moves along a leg (*Add at …*, key M), waits along a leg (up to four, with captions) | `leg.keys`, `model/cameraKeys.ts`, `model/cameraTracks.ts` (`track`, `between`, `flow`: moves in time, anchors, flowing); `view/itemCard.ts` (one-line cards), `model/itemMoment.ts` (card → its moment in the video); `model/calmMoves.ts` (moves too close together); `leg.waits`, `model/waits.ts` (`waitedProgress`, `editWaits`, `timedWaits`, `waitSpot`) | `docs/areas/camera-moves.md` |
| Camera detours (camera stops): fly to a place, zoom on the marker, circle the stop (orbit), always back to the live route camera | `leg.cameraStops`, `model/cameraStops.ts` (`ORBIT_SPEED`, `stopFlyOut`), `model/pause.ts` (`leg.autoPause`, `fitPause`: pauses that circles, steps, events and a zoom on arrival bring and give back), `view/stopsField.ts`, `applyStops`; `model/viewFrame.ts`, `view/viewFrame.ts`, `controller/viewFrame.ts` (its view as a frame on the map) | `docs/areas/camera-detours.md` |
| Timeline and dock under the map: the whole video in video seconds, play head, *Map \| Video*, camera lane, strip of marks; close-up of a leg, *Add at …* and its rules, one picked item; phones: the picked item's card with − and + in the preview, the larger-screen hint; dragging lengths (legs, pauses, opening, ending), Video length, items on the map (*Items*, *Wait here*), switches and pictures that keep their place; camera switches in the *Camera with* lane | `view/timelineBar.ts`, `view/timelineMarks.ts`, `model/playhead.ts`, `view/playhead.ts`, `controller/player.ts`, `view/icons.ts`, `WATCH_EVENT`; `view/legItems.ts` (`legView`), `view/legLanes.ts`, `controller/closeup.ts`, `controller/moment.ts`, `controller/addMenu.ts`, `controller/phoneCard.ts`; `model/timelineEdit.ts` (`setLength`; in the close-up `setPlace`, `setMarkLength`, `placeAtTime`), `controller/lengths.ts`, `model/draft.ts` (`shownProject`), `model/places.ts`, `fitLength`, `view/videoLength.ts`; `view/mapPins.ts`, `view/mapItems.ts`, `controller/mapItems.ts`, `wayOn`, `Route.nearest` | `docs/areas/timeline.md` |
| Moving marker, marker shapes and fine-tuning, team markers, flags, marker path, size by perspective, captions, credits, stop names | `view/overlay.ts`, `view/marker.ts`, `view/markerShape.ts`, `video.traveler` (*Arrow turns*: `traveler.steady`, `screenHeading` in `view/scene.ts`) | `docs/areas/markers.md` |
| Export, formats, fps, quality, layers and key colours, timecode, More exports (perspectives, CSV, chapters, ZIP), in/out, frame steps, parts | `controller/exporter.ts`, `model/timecode.ts`, `model/parts.ts` | `docs/areas/export.md` |
| Teams (⋯ menu): shared stops and stretches, overlap, leaderboard, events, points, news; trip clock (times of day, meet-ups, up to 31 days), typing *Leaves* and *Arrives*, what a change did, *Move later legs too* | `legKey` / `syncSharedLeg`, `video.points` / `model/points.ts`, `video.news` / `withVisits`, `model/clock.ts`, `model/legTimes.ts` (rules, days), `view/legTimes.ts`, `controller/legTimes.ts` | `docs/areas/teams.md` |
| 3D (behind Projection): Tilted, Free 3D, terrain, buildings, turn with the route, per-leg angles, smoothed heights, flight arcs (also on the globe) | `model/view3d.ts`, `model/globe.ts` (points in the air, the rising camera, what the planet hides), `services/elevation.ts`, `view3d.smoothing`, `view3d.arc` | `docs/areas/3d.md` |
| Routing, search (places, flight numbers, airport codes, lists with modes), trip as text, trip from photos | `services/routing.ts`, `controller/search.ts`, `model/plan.ts`, `model/planText.ts`, `controller/planDialog.ts`, `services/geocoding.ts`, `services/flights.ts`, `services/photos.ts`, `services/encode.ts` (every picture's size), `model/photoTrip.ts` | `docs/areas/services.md` |
| Map looks (styles, layers, fades; every color and strength through `Ink`), satellite pictures and their change to the street map by zoom, contour lines, height colors, hill shading | `model/themes.ts` (`pictureSteps`, `withStreetMap`), `view/mapStyle.ts`, `view/ink.ts` (`tone`); `model/contours.ts`, `services/contours.ts` | ARCHITECTURE.md; `docs/areas/3d.md` → Contour lines, Height colors |
| Looks that change during the video: a look per leg, from a moment on (*Add at … → Map look*, the *Look* lane), for the night on the trip clock and for the ending, how one fades into the next, up to four more looks in Map style | `model/looks.ts` (`lookPlan`, `looksAt`, `nightTimes`), `video.lookMoments`, `video.night`, `controller/lookMoments.ts`, `view/ink.ts` (`Ink`), `view/lookField.ts`, `project.looks`, `leg.look`, `leg.lookChange`, `video.lookChange`, `video.endLook` | `docs/areas/looks.md` |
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

The users and the design principles (the video is the product, simple first, automatic until touched, phones first-class, keyboard access) are in DESIGN.md. Two more rules hold for all code:

1. **Never lose user work silently.** Show which legs fell back to straight lines. Validate imports. Remap ids when loading, for example the cuts that split the video into parts.
2. **Privacy and modest network use.** Every request is started by the user (the one exception: the owner's visitor counter in `index.html`, umami, which must never see the URL hash, since share links carry the trip). Photos never leave the browser. No API keys. Don't present community endpoints as production services.

## 3. Pitfalls and lessons learned

Only the general lessons are here; the area-specific ones (camera, map style and tiles, markers, 3D, UI, data) are in `docs/pitfalls.md`.

- **Don't draw the moving marker as a GeoJSON layer** (it trails the camera; it is on the overlay canvas, `Stage.placeMarkers`), and never hand its data to a map style (frozen copy) (details: docs/pitfalls.md)
- **Blend cameras along the van Wijk path (`mix`), never center and zoom separately**, and a blend keeps the way round it began (`mix(…, turn)`) (details: docs/pitfalls.md)
- **Screen distances must use the Mercator stretch** (`Route.progressPerPixel`), not equator pixels (details: docs/pitfalls.md)
- **Check camera changes frame by frame** (the `marker` browser spec scrubs the preview): a still frame or a short export hides jumps (details: docs/pitfalls.md, Camera)
- **Never trust the map's own camera height on terrain**: the scene gives a smoothed `camera.elevation` (details: docs/pitfalls.md)
- **Don't wait on `isStyleLoaded()` to set source data** (`applyData` sets data on every source that exists) (details: docs/pitfalls.md)
- Level fades must stay **non-data-driven** (a global-state value in a per-feature expression reloads the tiles) (details: docs/pitfalls.md)
- **Undo restores through `readProject`, which gives stops new ids**: take the snapshot from the restored project; automatic changes go into the current step (`absorb`) (details: docs/pitfalls.md)
- When loading a project, remap ids (cuts) or user work is lost (details: docs/pitfalls.md)
- Don't rebuild whole panels or the bottom sheet on every change: the sheet jumps and the map flickers (details: docs/pitfalls.md)
- Disclosure states are remembered (`remembered()`): check `.open` before clicking, in code and in tests (details: docs/pitfalls.md)

## 4. Testing

- See `tests/README.md` (which kind of test) and `tests/browser/README.md` (running and writing browser tests). Long test output costs tokens: run only what you need and keep output short.
- Prefer Vitest unit tests where they fit (`npm test -- <file>`, in `tests/unit/`, mirrors `src/`); use the browser tests for what needs a real page, map or export.
- Run only the tests for the code you touch, also before a commit; don't run the whole suite. CI runs every browser test on a pull request that changes the app or the tests.
- **Browser tests:** `npm run build`, then `npm run test:browser -- <spec name>` (TypeScript, `@playwright/test`, in `tests/browser/specs/`). In the cloud container, run it with `CHROME=/opt/pw-browsers/chromium`.
- **Cover everything with as few checks as possible.** New checks may overlap old ones: extend or adapt an existing check before adding one, and remove checks that became obsolete. Check that a new or changed check fails without the fix. Checks listed in `tests/guards.json` guard the pitfalls above (a unit test fails if one is missing): never remove or rename them; when a check moves, move its entry.
- When changing the map, camera or export, check route creation, rendering, camera movement and an MP4 export in a real browser (the browser tests do this).
- Test pitfalls (empty map fonts, short exports, the route cache in IndexedDB): `tests/browser/README.md` → Notes.
