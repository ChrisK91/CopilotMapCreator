# To do

Feature ideas and open work, roughly by area. Nothing here is promised; the owner picks what gets built. When something is built, remove it here and describe it in CLAUDE.md and ARCHITECTURE.md.

"Amateur" means someone showing a holiday, "expert" someone making a race video or cutting the result in an editor.

## Marker movement

- **Non-linear marker movement** (expert, maybe useful for amateurs too). Let the marker slow down, speed up or wait along a leg while the camera keeps moving, e.g. "wait here while the camera flies to the castle". Could reuse the camera-move keyframes (a share of the leg plus a value).
- **Marker shapes, phase 2** (phase 1 is built: Round, Pin, Tile, Flag, Dot, Float, picture fill, ring colour, picture zoom and pan, a shape per leg). Still open: an expert fold "Fine-tune marker" (border, icon size and offset, badge position and style, shadow strength, halo), a shape per team, the Arrow (the pin outline turned to the heading, tip on the position), a pulsing Dot, and a shape per moment on the timeline (like follow switches). Phase 3: "Scale with perspective" next to the screen-size marker.
- **Waits shown as captioned pauses** (events already cover challenges and penalties).

## Camera

- **Zooming, tilting or turning around the stop while the marker waits.** Camera moves like those along a leg, but during a stop's wait: zoom in on the stop, tilt down, circle around it. Already possible: a leg's "Pause at end" (up to 30 s) makes the marker wait, and "After arriving" shows an area or the whole trip during it.
- **Selectable camera and place for the start.** Today the opening always starts on the whole trip. Let the user pick where the video starts (a place, a zoom, an angle) before it flies to the first leg.
- **Free camera, independent of the marker** (expert). Position the camera anywhere for a stretch of the video (a place, zoom, tilt and turn) without tying it to a leg. Camera moves that look at a place do part of this today, but only inside a following leg.
- **Camera handles on the timeline** (desktop only, expert). Drag camera moves and follow switches on the timeline under the map instead of editing numbers.
- **Precise scrubbing.** The preview's scrubber has 1,000 steps, which on a 74 s video is 0.07 s and not frame-exact. Frame steps (arrow keys) would help with in/out points and camera moves.

## Editor and timeline

- **A play head on the timeline.** Show the current moment on the timeline under the map and let it play there, so changes (camera, timing, events) can be watched in real time without opening the preview. The Mini preview is a start.
- **Unclutter the desktop UI and improve density.** Fewer nested folds, more on screen at once on large displays, while keeping the simple first view.

## Teams and race videos

- Leaderboard gaps (by how much a team leads) and finish times.
- Importing each team's real GPX track as its own timeline.
- Day markers taken from the trip clock's dates.

## Export

- **Real transparency** for overlay-only video (WebM with alpha or a PNG sequence). A key colour stands in for it today.
- **Faster 3D exports.** With terrain, each frame is drawn about five times while hillshade height tiles load (the camera reaches new terrain every frame). Loading hillshade one level coarser (512 px tiles) would load a quarter of the tiles, at the cost of slightly softer shading. Measure the look first.

## Map

- **Remaining pop-in at tile levels.** Water and park outlines that change shape, small rivers and lakes, and labels that collision re-places still switch at whole zooms; hill shading switches at every half zoom.
- Real photos for the epic README video at Innsbruck, Marienplatz and Cortina (Unsplash blocked automated downloads).

## To verify on real devices

- Export with a flag marker on Windows.
- 3D pop-in with real tiles.
- Export estimates and the wake lock on real phones.
- A timecode track opened in Premiere, Resolve and Final Cut (only checked with ffprobe so far).
