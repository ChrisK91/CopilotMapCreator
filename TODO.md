# To do

Feature ideas and open work, roughly by area. Nothing here is promised; the owner picks what gets built. When something is built, remove it here and describe it in CLAUDE.md and ARCHITECTURE.md.

"Amateur" means someone showing a holiday, "expert" someone making a race video or cutting the result in an editor.

## Camera

- **Tilting while circling a stop.** A circle (🔄) turns at the tilt the camera has; changing the tilt during it is still open (a place stop in Free 3D can have its own tilt).
- **Pick a place by name for the start.** The opening can start on the map's view (Opening & ending → Opening starts on); searching a place for it, with a name, is still open.
- **Numbered camera-detour frames on the editor map** (desktop, expert). Camera detours are edited in a leg's Camera group ("Camera detours" fold, "Use the map's view", a hint when the marker leaves the picture) and in the preview's Move bar. Still open: a numbered rectangle on the editor map per place stop while the leg is open, to drag its centre and zoom, and a place search for a stop's view.
- **Camera handles on the timeline** (desktop only, expert). Drag camera moves, camera detours and follow switches in the timeline's camera lane instead of editing numbers. The lane already shows them, and a tap opens Edit and Watch; dragging is still open.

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
