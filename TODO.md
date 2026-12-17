# To do

Feature ideas and open work, roughly by area. Nothing here is promised; the owner picks what gets built. When something is built, remove it here and describe it in CLAUDE.md and ARCHITECTURE.md.

"Amateur" means someone showing a holiday, "expert" someone making a race video or cutting the result in an editor.

## Camera

- **Circling the stop while the marker waits** (orbit). Camera stops (🎥 bar: "📌 Hold the camera here", "🔍 Zoom in for a moment") already hold a view or zoom in for a moment, also during a stop's wait; still open: turning around the stop (`look: "stop"`, `turnBy`, kept in files but not played) and an "After arriving" chooser that writes it.
- **Pick a place by name for the start.** The opening can start on the map's view (Opening & ending → Starts on); searching a place for it, with a name, is still open.
- **Camera stops in the leg list** (expert). Camera stops (the camera flies to a view, stays, and flies back) are added and edited in the preview's 🎥 bar and shown on the timeline. Still open: a "Camera stops" fold in a leg's Camera group (time, stays, back in, fly times, tilt and turn), "Use the map's view", numbered frames on the editor map while the leg is open, and a hint when the marker leaves the picture for most of a stop.
- **Camera handles on the timeline** (desktop only, expert). Drag camera moves, camera stops and follow switches on the timeline under the map (or a camera strip of their own) instead of editing numbers. The timeline already shows each camera stop as a band.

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
