# Waypoint Slop: notes for Claude Code

@AGENTS.md
@ARCHITECTURE.md

Waypoint Slop (repo `ChrisK91/CopilotMapCreator`) makes animated travel-map videos in the style of Jet Lag: The Game, exported as MP4. It is a static single-page app built with Vite 6, strict TypeScript, MapLibre GL JS 6.20 (OpenFreeMap vector tiles), mediabunny (MP4 export), exifr (photo locations) and country-flag-icons (flag markers). There is no backend. The project lives in memory, and users save it as a JSON file themselves.

AGENTS.md has the hard rules and ARCHITECTURE.md the design decisions per area; both are imported above. DESIGN.md has the visual and UX rules of the editor (tokens, which control when, writing). This file adds how to work with the owner, what drives the design, and the pitfalls found so far.

---

## 1. Working with the owner

- Reply in English. Everything in the repository is in English: identifiers, comments, UI text, docs, commit messages and test names. The first Copilot-built version was German; that is gone from the code (checked Dec 2026) and only survives in old git history. Real place names stay as they are (München, Wien), and old file formats keep their original keys so older project files still open.
- **Simple first.** The default app must be very easy to use. Advanced features are hidden but easy to find: in a disclosure, a menu, a flyout or a page of their own. They should be intuitive and give fine-grained control.
- **Check before building.** Before implementing a feature (or adding one to `TODO.md`), check that it isn't already possible with what the app has, e.g. a leg's pause, camera steps or camera moves. If it is, say how, and build or list only the part that is missing.
- Ask when a request is genuinely ambiguous. Before building something big (3D, camera steps), think through the pitfalls and inconsistencies first, and write code after that.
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
   - Leg durations are automatic ("auto") until the user changes one. A changed leg is marked ✎ in the timeline, and ↺ makes it automatic again.
   - A pace factor scales only the automatic legs.
   - Camera, zoom and overlap settings work the same way: "Video setting" is the default for each leg, and a leg can override it.
4. **Never lose user work silently.** Show which legs fell back to straight lines. Validate imports. Remap ids when loading, for example the cuts that split the video into parts.
5. **Phones are first-class.**
   - Phones use a bottom sheet with a fixed map.
   - Controls must be keyboard accessible and usable on narrow screens.
   - The preview must work full screen.
6. **Privacy and modest network use.** Every request is started by the user. Photos never leave the browser. No API keys. Don't present community endpoints as production services.

## 3. Requirements by area

- **Itinerary.**
  - Stops and legs alternate in the list.
  - Each leg has a travel mode, an emoji, a colour, a line style and width, a camera, a zoom, a pause, a motion curve and an optional GPX track.
  - Hidden stops (`showMarker: false`) are **bend points**. The legs on both sides form a run that plays as one leg: one easing curve, pace shared by distance, one caption, and the camera blend, pause, camera step and event only at the run's end (`model/runs.ts`). Changing one part changes the run (`syncRun`).
  - A moved stop brings its incoming leg along; a removed stop keeps the leg into the next one.
  - Right-click or long-press the map to add a stop. "Edit on map" lets you drag pins and add bend points.
  - A stop can have up to six arrival photos (a slideshow during the pause).
  - **Waits along a leg** (`leg.waits`, Timing → "Waits along the leg", expert): up to four stops on the way (`at`, a share of the way, 5–95 %; `seconds`) while the video and camera go on. The time comes out of the leg's travel (it keeps its length; waits over 80 % of it are shortened), the motion curve stays between them and the marker slows in and out over 0.5 s (`model/waits.ts`, `waitedProgress`, used by `momentAt` and the trip clock). On a leg with waits, **camera moves are at a share of the leg's time** (so one can happen during a wait); adding the first wait or removing the last carries the moves over (`carryMoves`). Kept along a run by `syncRun`, hatched on the timeline (seconds and trip clock). A wait can have a **caption** (`note`, up to 60 characters): a banner while the marker waits (3–6 s, the newest of events, awards and waits wins), news for the other teams like an event (*Fly there* visits, *Short note* says "Meanwhile · …"), a row in the markers CSV (not a chapter); `timedWaits` places them in video time. **From the preview:** the 🎥 bar's "＋ Stop the marker here for 2 s" (with several teams it names the team the camera shows) adds a wait at the moment on screen on any travelling leg (`waitSpot` in `model/cameraKeys.ts`, sharing `travelSpot` with camera moves) and then jumps to where it starts, because the squeeze moves where the marker gets there; inside a wait the bar shows it with its length, caption and Remove (a new length keeps the preview inside the wait). Edits go through `editWaits` (the same tidy-up as the leg's fold) and are one undo step.
- **Search.**
  - Place searches go to Nominatim.
  - A flight number (LH400) or two airport codes (FRA - JFK) add both airports.
  - Only text that is clearly codes goes straight to the airports. "Neu-Ulm" looks like two codes, so it is searched as a place first, and that result is reused (one request).
- **Camera.**
  - The Video tab's **Camera** section is the default for all legs (`video.camera`): follow or whole leg, zoom, marker offset in the frame, look-ahead, and the blend share and curve. Legs store `camera: "auto"`, `zoom: null`, `blend: null` for "Video setting".
  - A leg's own camera is one of: follow the marker, show the whole leg, or look at a fixed place (which stands still for the whole leg).
  - A followed leg can change its zoom along the way (`zoomEnd`).
  - **Camera steps** (`leg.shot`) show an area (from Nominatim's bounding box) or the whole trip during the pause at the end of a leg: 30 % moving there, a hold, 30 % moving on.
  - The camera can follow one team or keep all teams in view. With all teams in view, each leg's camera still widens the frame (whole leg, fixed place, camera step); tilt and turn stay the video's, and the UI says so.
  - **Fast legs:** a following camera zooms out when the map would scroll too fast (`video.camera.maxSpeed`, default 480 px/s; "Keep my zoom" turns it off; old files keep their zoom).
  - **Start view** (`video.startView`: name, centre, zoom, tilt, turn; null = the whole trip; Opening & ending → *Starts on* → *Use the map's view*): the opening starts there instead of on the whole trip (also the first part; other parts keep their stretch). It needs an opening (0 s disables the row). The map's view is read from inside the frame guide and its zoom raised by `log2(540 / guide short side)`, because the editor map isn't the size of the video frame. Tilt and turn go through the video's 3D mode (flat stays flat). The opening's way round is fixed once like the ending's (`turns "intro"`).
  - Opening hold, ending flight and the still end of an export are adjustable (Opening & ending → Camera timing).
  - **Camera presets** (in view in the Video tab, `model/cameraPresets.ts`) set the video camera and the 3D angle at once; the matching one is marked, any other values read "Your own camera". Every zoom shows a name (World … Street, `zoomName`).
  - **Steadiness** (`video.camera.damping`, seconds; Normal 0, Steady 1, Very steady 2.5): a following camera aims at a weighted average of where the marker is over ±that time (`moment.trail`, sampled every 0.125 s; coarser samples aliased with tight bends), so serpentines don't sway it.
  - **Follow switches** (`video.switches`, `model/follow.ts`): the camera follows another team (or everyone) from a moment of the video, flying over in 1.5 s (`followAt`, a `mix` of both cameras). Added in the preview's 🎥 bar ("Follow from here"), listed and edited under Camera follows in the Video tab, marked 📹 on the timeline. `video.follow` is who it follows at the start.
  - **Camera moves** (`leg.keys`, a following leg's "Camera moves" fold): at a share of the leg the camera eases to a new zoom, angle (Free 3D) or place to look at, from the move before, and holds after the last. Looking at a place lets the marker leave the frame (`shot`).
  - While the Camera section is open, the frame guide on the editor map shows where the marker sits and how far the camera looks ahead. When offset and look-ahead together can run the marker out of the frame, the circle turns orange and the section says which edge.
  - **Camera stops** (`leg.cameraStops`, at most 4, kept along a run by `syncRun`; `model/cameraStops.ts`, `applyStops` in `view/scene.ts`): "Moves change how the camera follows; stops take it away and bring it back." At a share of the run's way (1 = on arrival, like a wait) the camera flies to a view in `flyIn` s (1.5), stays `hold` s, and flies back in `flyOut` s to the *live* route camera, so it never jumps (also across a leg change, a follow switch or the speed limit). Views: `place` (centre, zoom, tilt, turn; tilt and turn through the video's 3D mode) or `marker` (`zoomBy` levels closer, zoomed about the marker's point on screen; needs a followed team, skipped with everyone in view) or `stop` (**circling the stop**, orbit: the camera as it is when the stop starts, turned about where the marker is then (`turnAbout`, like `zoomAbout`), so the marker keeps its place on screen, marker offset included, and the 0.5 s flight there barely moves; zoomed by `zoomBy` about the same point; over the hold the bearing runs by `turnBy` degrees, default 90, + = the camera circles clockwise seen from above, so the map turns anticlockwise on screen (the UI says "90° clockwise (the map turns anticlockwise)"), as `start + turn · ease(s)`, never through `mix`; at most `ORBIT_SPEED` 45°/s on average (smoothstep peak about 67°/s), a shorter hold turns less and the UI says "Turns 45° in 1 s: at most 45°/s. Stay 2 s for the full 90°." (leg fold and preview bar, redrawn after every Stays and Turns change, shown exactly while the stay is too short); the way back is the short way, a tie near half a circle going on in the circle's direction (`orbitTurnBack`: 90° swings back, 360° needs none, 180° finishes the circle); **the way back never turns faster than the circle**: it takes at least the unwound turn / `ORBIT_SPEED` (`stopFlyOut`, rounded up to half seconds: 180° back 4 s, 90° 2 s, 360° nothing), the one value for the engine, `timedStops` (window, news `busy`), the timeline band and the rows; every way of making a circle and every Turns or Stays change stores that in `flyOut` (`newOrbit`, `fitOrbitBack`: a stored value that is still the default for the old need, `max(2 s, need)`, follows the new need down as well as up; one set by hand only grows to it), the "Back to the route in" stepper cannot go below what the circle needs (`orbitNeed`), and an older file's lower value plays longer with the note "The way back takes 4 s: the camera turns at most 45°/s, like the circle." It assumes the route camera keeps its bearing during the circle, so with "Turn with the route" the way back can be quicker than 45°/s; Tilted turns too and turns back to north afterwards; a flat video pushes in by 0.6 instead; needs a followed team). A stop plays when the camera (by the video's own follow setting) follows its team or everyone, so another team's perspective leaves it out; news visits keep out of stops. Overlapping stops go on from where the camera is. In a leg's Camera group, the **Camera stops** fold (`view/stopsField.ts`; summary "none" / "2 stops"; expert, folded) lists each stop: when (% of the way, "on arrival" at 100, plus the video time), Stays, Back to the route in, *Looks at* (*This view* with "⌖ Use the map's view", *The marker, zoomed*, never zooming by 0, or *The stop (circle it)*, which moves it on arrival with the pause as its hold and shows a "Turns" stepper −360..360 in 15° steps, the cap note, the way-back note, the flat-video note and hints when the marker travels on or sets off before the circle ends). In a video without an ending, a row of any stop that isn't back on the route by the video's last frame says "The video ends 2 s before the circle is back on the route (the last frame keeps its view): add an ending (Video → Opening & ending) or make the stay at most 1.5 s" (`stopInfo` gives `room`, the seconds from the stop to the end; the engine doesn't shorten anything; parts aren't warned) and a More fold (flies in, a place view's zoom, tilt and turn in Free 3D only, a circle's "Zoom in by"). Add is off with a reason at 4 stops or, with every team in view and no map frame, because a zoom would be skipped. Rows edit the run's first leg (`runStart`) and sync the run; stepper changes don't rebuild rows (focus stays) and a burst of clicks is one undo step. Each row says why a stop doesn't play (another team followed, zoom with everyone in view) and, for a place view, when the marker is out of the picture for more than half the hold (`stopHiddenSeconds`, edge margin 24 px). "Use the map's view" works in any tab: the frame guide's box is worked out from the stage and the guide's CSS margins (`guideBox` in `controller/editor.ts`), not from the hidden guide. In the preview's 🎥 bar: "📌 Hold the camera here" (the view on screen, 3 s), "🔍 Zoom in for a moment" (+2, 2 s), "🔄 Circle this stop" (only while the marker waits at a stop: 90° on arrival, hold = the pause minus the 0.5 s flight there, at least 2 s, back in 2 s; in a pause that ends the video (no ending, `pauseEndsVideo`) the way back is taken off the hold too, so the clip ends on the route camera; *Looks at* and *After arriving* make the same circle, `newOrbit`), and inside a stop "Stays", "Back to the route in", Zoom or Turns and Remove (one undo step). The leg's **After arriving** select has *Circle the stop* next to the camera steps (a 3 s pause if there was none). A circle and a camera step in the same pause would both play, so every way of adding a circle on arrival replaces the step and says so with Undo; choosing a step or *Stay on the marker* removes the circle. A band on the timeline (seconds and trip clock), a `stop` row in the markers CSV (not a chapter). Splitting a run keeps them on its first part; joining runs adds the later run's stops (more than 4: the rest are dropped and the status says so); removing a stop's leg says its camera stops went with it.
  - Camera moves show as ticks on the timeline, and the preview's **🎥 Move** (key M) adds or edits a move at the moment on screen: it keeps the zoom you see, and its zoom changes live (`model/cameraKeys.ts`, `moveSpot`). Opening, ending, pauses and legs that don't follow say why there can be no move.
- **3D** (hidden behind Projection):
  - 2D is the default. *Tilted* is 45°. *Free 3D* tilts up to 70° and turns freely.
  - Terrain has a height factor (0.5–3), and 3D buildings can be switched on.
  - "Turn with the route" gives a chase view. Each leg can have its own angle (Free 3D only).
  - Markers and names must sit clearly above the ground.
  - **Camera height on terrain** (`view3d.smoothing`): *Smooth* (default) averages the ground under the frame over time from height tiles the app reads itself (`services/elevation.ts`), never strays far from the ground there and never lets terrain come between camera and target; *Ground* is MapLibre's own rule (jumps at ridges). Markers average their ground height along the way.
  - **Flight arcs** (`view3d.arc`, share of the flight's length, default 8 %): the plane and its arc are drawn on the overlay above the map; the map line stays as a shadow; the camera rises with the plane.
- **Teams** (switched on in the ⋯ menu):
  - Teams run at the same time. Shared stops make routes split and join, and shared stretches stay in sync (`legKey` / `syncSharedLeg`).
  - When teams come close: *Group* (one marker with "+n"), *Side by side*, or *Combined* (one marker with a slice per team).
  - A team marker is the leg emoji (default), or the team's own text, emoji, flag or picture, with an optional travel-mode badge.
  - A single flag emoji is drawn from a bundled flag picture, because Windows shows flags as two letters.
  - The chips, settings, timeline and video legend all show the real marker.
  - Tapping the active team's chip opens its settings, and a new team opens its settings straight away.
  - A leaderboard in the video (two or more teams), events at the end of a leg (a banner, at least 3 s), and perspectives in the preview's **More** dialog (one video per team or everyone in view, without the follow switches).
  - **Points scoring** (advanced, a switch next to the leaderboard, `video.points`): awards on legs (`leg.points`: a share of the leg, ±points, a note; `model/points.ts`). The leaderboard ranks by points with a "+n" pill, a note shows as a banner. Given in a leg's Teams group (works on phones) or at the moment on screen in the preview's 🎥 bar. Tied to the leg, so they stay in place when pace or times change. A stepper steps over 0 (±1 → ∓1; an award of 0 would do nothing), so a penalty is −1 and an award is removed with ×.
  - Hiding a shared stop, or putting a stop into a shared stretch, says what it does to the other teams.
  - **News from other teams** (`video.news`, Video tab, shown when the camera follows a team): *Fly there* (new projects) visits a team for its event or noted points and flies back (`withVisits`); *Short note* keeps the camera ("Meanwhile · …"); *Show all* is how files from before behave. Photos show only for the team on screen. A banner shows 3–6 s, the newest wins.
- **Trip clock** (advanced timing): legs leave and arrive at times of day. It handles waits, late starts and meet-ups (a ring and a note), with a clock overlay in the video. Up to 31 days.
- **Export:**
  - Frame by frame with WebCodecs: H.264, or VP9 as the fallback. Mediabunny is loaded lazily.
  - Formats 16:9, 9:16, 1:1 and 4:5, at 720p, 1080p or 4K.
  - On phones, 1080p and 4K can fail. The app says so.
  - The preview estimates render time and file size (learned per device), the export keeps the screen awake, and it warns when frames didn't finish loading.
  - Fine-tuning → **Export**: 25, 30 (default) or 60 fps; a small, standard (default) or high ("for editing", a key frame every second) file; and what the video shows: everything, the map without text, or route and markers on a plain or keying-green ground (#00B140) for compositing.
  - Also: "Text only, on a key colour" (`layers: "overlay"`, the cards without map, route or markers) and a key colour for the keyed grounds (`video.keyColor`: green, blue, magenta, black); a **timecode** track (`video.timecode`, from 00:00:00:00 or 01:00:00:00; `model/timecode.ts` adds a QuickTime `tmcd` track to Mediabunny's MP4, because Mediabunny can't write one). A clip's timecode starts at its place in the whole video, so parts, stretches and perspectives line up.
  - **More** in the preview: perspectives, a markers CSV (arrivals, events, wait captions, switches, score changes, with timecodes), YouTube chapters (first at 0:00, at least three of 10 s; says why when there are too few) and a picture a moment after every arrival in a ZIP (`model/markers.ts`, `model/zip.ts`, `view/exportsPanel.ts`).
  - **In/out** in the preview (keys I and O) exports only a marked stretch, exactly, without the still end; it is editing state, not saved. Marks snap to frames (`round(t*fps)/fps`, in a part's own time).
  - **Frame steps** in the preview: `,` and `.` move one frame back or forward (1/`video.fps`), with Shift one second; on the focused position slider ← and → do the same (the slider keeps its 0–1000 scale, PageUp/Down stay native). The end stays on the frame grid. `#scrubber` has `data-time` (exact moment, set at most every 0.25 s while playing) and `aria-valuetext`; `#range-bar` has `data-from`/`data-to`.
  - **Parts** (✂ in the preview) export the trip as several videos, e.g. one per day. Each part can start and end on an overview of its stretch; both are switches. In a part, the marker keeps the look of the part's last leg.
- **On screen:** a caption for the current leg (with several teams, a team legend instead), a progress bar, stop names, the moving marker and its size, and the map credits.
  - The credits switch stays on by default, with its note about private use.
  - Opening and ending overviews are set in seconds (0 turns them off), plus a distance card.
  - "Route ahead of the marker" is *Show*, *Faint* or *Draw as it goes*.
  - **Marker shapes** (`video.traveler.shape`, `ring`, `shadow`; Video tab → Marker shape; `view/markerShape.ts`): Round (default, today's marker), Pin (anchored on its tip), Tile, Flag (anchored on the foot of its pole, larger), Arrow (a pin turned the way it travels on screen, its tip on the place, the icon upright; the heading is the chord across ±16 px of route within the run, so it holds still while waiting, painted pre-turned in 3° steps as `:h<deg>` in the icon name), Dot (no icon; `pulse` sends out a ring every 2 s from the video time, new projects on, old files off) and Float (hovers above a ground shadow; needs a tilted view, round in a flat one). Precedence: a leg's own (`leg.markerShape`) > the team's (`team.markerShape`, team settings) > the video's; "Video setting" / "Team setting" by default, kept along a run by `syncRun`. **From this leg on** (a link under a leg's shape): the shape, or the default, for this and every later leg of the active team, one undo step (`setShapeFrom`; from the middle of a run the whole run changes). A picture fills the shape's body (`team.imageCrop`: zoom 1–3 and a pan as a share of the body; team settings → Picture section, drag or arrow buttons). The ring of a picture marker shows the team colour (`ring`: edge = colour with a white edge, new projects; team; band; white = off, the amateur switch "Team colour on picture markers"; classic = files from before). **Fine-tune marker** (a fold under the picker): ring, outline width, icon size and place, badge corner (`auto` = the shape's usual one) and size, shadow darkness (`shadowOpacity`, overlay only), a live preview and "Reset marker look". The shape, ring and fine values that differ from the standard are part of the icon name (`styleKey`; "" = the old round painter), so old files look as before. In tilted views a soft ground shadow follows the pitch. The icon is centred by measuring its ink (`fillInked`), because emoji fonts report their box, not their ink. Small copies of an arrow (chips, previews) show only the square around its body (`iconFrame`). **Size by perspective** (`video.traveler.perspective`, Video tab; off by default, old files off): in tilted views the overlay scales each marker by `perspectiveScale` (distance to the camera's target over the point's depth, kept within 0.4–2.2), so far markers get smaller and near ones larger; off, a marker keeps its size on screen. The Marker size slider is the base size either way.
- **Marker path** (`video.traveler.smooth`, frame pixels; Exact 0, Rounded 12 (new projects), Smooth 30, Very smooth 70; Route & photos): the marker rounds off tight bends and wiggles within ±that distance along the road (`Route.smoothedPointAt` with the run's stops as bounds), so it still starts and stops exactly on each stop. The drawn route is untouched; planes keep their straight line; files from before stay exact.
  - Stop names sit right of the stop (or left, above, below, where there is room) and keep clear of the moving marker. Layer order (route over place names) is a switch in the Style tab's fine-tuning.
  - Sliders show their value in words next to them (`data-readout`: "10 % left", "1.2×").
- **Photos:**
  - *From your photos* builds a trip from where and when the photos were taken: places, names, "Day 2" labels, an arrival photo per stop, and trip-clock times.
  - The arrival photos (up to six per stop) play as a slideshow when the marker arrives. Bend points never show photos.
- **Status line** (`#status`, `setStatus`): sits between the guide and the tab panels, so "Route ready.", notes with Undo and errors show on every tab (at most two lines, full text in its title); the Route tab's first hint (`#start-hint`) is replaced by the first message.
- **Getting started:** a row of four steps under the tabs (Places, Look, Format, Export), closable and back in the ⋯ menu; Look and Format are ticked once the person has gone on from the Map style or Video tab (to another tab or the preview), not when it opens; **Mini** (desktop) plays a small live video while editing; **History & versions** (⋯ menu) lists undo steps and keeps named versions in IndexedDB.
- **Map labels:** *Local*, *Translated* (22 Latin, Greek and Cyrillic languages, via `name:xx` with a fallback) or *Both*. The app itself stays in English.
- **Style:** presets, place-name size and detail level, projection (including globe), hill shading, and pictures placed on the map.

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
- **A camera stop's flight back goes to the live route camera**, and stops are folded in start order on top of it (each unchanged outside its window), so the picture is continuous even when stops overlap, a leg changes mid-hold or the followed team switches. Their turns are memoised in whole-video time (`zoomMemo.turns`): a part can start in the middle of a stop. A zoom on the marker zooms about the marker's screen point (`zoomAbout`), exact for any route camera; an absolute zoom would dive levels when the route's zoom changes.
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
  - It is split into 19 independent suites (`--list`). They run 4 at a time, so a full run takes about 2 minutes. While working, run only the suites you touch (`--only editor,view3d`); run everything before a commit.
  - Last run: 514/514 passing (19 suites, about 6.5 minutes). The `editing` suite covers follow switches, perspectives, timecodes, markers, chapters, arrival pictures, text-only video and points. The `camera` suite also covers the tile-level fades and camera stops (frame-by-frame continuity, Chase cam, zoom about the marker, circling: turn, cap, way back and its speed, turning about the marker, flat push-in, parts, everyone in view). The `shapes` suite covers marker shapes (picker, anchors, ring, picture section, arrow heading, pulse, team shapes, fine-tuning, old files). The `creator` suite covers presets, zoom names, the frame-guide dot, camera moves, waits along a leg (captions, the clock timeline, adding from the preview), frame rate, green screen and in/out points. The `features` suite covers the guided start, mini preview, history and versions, bend-point legs, the video camera and the team extras.
  - Run after `npm run build`: `python3 -I tests/e2e/e2e.py dist <chrome-executable> <screenshot-dir> [--only a,b]`. In the cloud container, Chrome is `/opt/pw-browsers/chromium`.
  - Add a check for every fix or feature, in the suite for its area. Every check is an `ok(name, condition, detail)` line. Keep exports to a few seconds, and wait for conditions rather than fixed times.
- When changing the map, camera or export, check route creation, rendering, camera movement and an MP4 export in a real browser, as AGENTS.md requires.
- For UX work, run the `screens` suite: it saves desktop (1440×900) and phone (390×844) screenshots, light and dark, of the empty start, the demo, an open leg, the Style and Video tabs, the preview and the team race demo. Look at them before calling the work done.
- **Design:** follow DESIGN.md. Colours, font sizes, radii, shadows and timings are tokens at the top of `styles.css`; `design.html` shows them all with every control, in light and dark. The `design` suite fails on a raw colour or font size outside the token block.

## 6. Status and backlog (as of 16 Dec 2026)

**Merged:** everything up to PR #18 (faster e2e suites, English-only code, the design toolkit).

**This batch (branch `claude/gallant-hawking-gpjaqe`, one PR):** improvements for both users and the bugs from the review.
- For the amateur: the four steps to a video, the mini preview, export estimates with a wake lock and a slow-frame warning, several photos per stop, "bend point" wording.
- For the expert: bend-point legs as one leg, the video-wide camera (offset, look-ahead, blend share and curve), per-team export, leaderboard, events, the history list and named versions, reordering that carries legs.
- Fixes: stuck Undo, the frozen marker copy, the undrawn route after reopening the preview, stalls at bend points, `insertAfter` drift, zoom shown for whole-leg views, a part's caption at its end, the team marker in the caption, unique "Point n" names, Escape in dialogs, status notes overwritten by "Route ready.", dark timeline badges, the touch drag handle.
- The owner did **not** want a music track: don't add features that weren't asked for.

**Built after PR #22's review (Dec 2026):** smoothed camera and marker heights on terrain, flight arcs in 3D, news for the team on screen (camera visits), banners capped at 6 s with the newest winning, and the epic video re-scripted as a game show (three acts, calmer, photos only where they show the stop).

**Open ideas and checks on real devices:** see `TODO.md` (by area). Remove an item there when it is built.

**For video editors and experts (Dec 2026, after PR #21):** camera steadiness, follow switches, perspectives, timecode tracks, markers and chapters, pictures at every arrival, text-only video on a key colour, points scoring. The preview's "Save image" is an icon on phones, so the bar keeps two rows with ⋯ More.

**Camera PR (branch `camera-improvements`, Dec 2026):** frame stepping in the preview (`,` `.`), a chosen start view, camera stops from the preview's 🎥 bar (engine, timeline bands, CSV rows) and a fix: a camera step in a part's last pause now holds to the part's end instead of moving on to the next part's leg. Camera stops are also edited in the leg list (C2), and the camera can circle a stop while the marker waits (C3, orbit).

**Built from the camera and export review (Dec 2026), on PR #20:**
- For the amateur: camera presets ("Calm overview", "Close follow", "Chase cam", "Cinematic"), zoom names next to every zoom, a marker dot and look-ahead circle in the frame guide, a link from the camera settings to tilt and turn.
- From the UX review: camera-move ticks on the timeline, "🎥 Move" in the preview (add a move at this moment), a warning when the marker can leave the frame.
- For the expert and content creator: 25 / 30 / 60 fps, a bitrate choice ("High · for editing"), in and out points in the preview, camera moves along a leg (zoom, angle, look at a place), and map-only, plain-ground and green-screen videos.
