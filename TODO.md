# To do

Feature ideas and open work, roughly by area. Nothing here is promised; the owner picks what gets built. When something is built, remove it here and describe it in /docs/areas/<area>.md.

## Camera

- **Tilting while circling a stop.** A circle (🔄) turns at the tilt the camera has; changing the tilt during it is still open (a place stop in Free 3D can have its own tilt).
- **Pick a place by name for the start.** The opening can start on the map's view (Opening & ending → Opening starts on); searching a place for it, with a name, is still open.
- **Place search for a camera detour's view** (desktop, expert). A detour's view is set with "Use this view" or by dragging its frame on the map (*Items*); searching for a place to look at, as a leg's *Area* does, is still open.
- **Easing for zooms at the end of a leg** (for later). Moving on to the next leg already has a length (20 % of the leg by default, 5–50 %; in a pause its last 2 s) and a curve, per video or leg. Check frame by frame why the zoom still feels abrupt there, for example on short legs, where that share is only a moment, or when the two legs' zooms differ a lot.

## Editor and timeline

- **Unclutter the desktop UI and improve density.** Fewer nested folds, more on screen at once on large displays, while keeping the simple first view.

## Teams and race videos

- Leaderboard gaps (by how much a team leads) and finish times.
- Importing each team's real GPX track as its own timeline.
- Day markers taken from the trip clock's dates.

## Export

- **Real transparency** for overlay-only video (WebM with alpha or a PNG sequence). A key colour stands in for it today.
- **Save image on terrain can save an incomplete picture** after 8 s without a warning.
- **Faster 3D exports.** With terrain, each frame is drawn about five times while hillshade height tiles load (the camera reaches new terrain every frame). Loading hillshade one level coarser (512 px tiles) would load a quarter of the tiles, at the cost of slightly softer shading. Measure the look first.

## Map

- **Remaining pop-in at tile levels.** Water and park outlines that change shape, small rivers and lakes, and labels that collision re-places still switch at whole zooms; hill shading and height colors switch at every half zoom (most visible in Relief on tilted terrain, as a small step in brightness), and contour lines shift a little at whole ones.

## README

- Real photos for the epic README video at Innsbruck, Marienplatz and Cortina (Unsplash blocked automated downloads).

## To verify on real devices

- Export with a flag marker on Windows.
- 3D pop-in with real tiles.
- Looks that change during the video with real tiles: three or four looks at once on a phone (graphics memory), Satellite fading in, and an export with them.
- Export estimates and the wake lock on real phones.
- A timecode track opened in Premiere, Resolve and Final Cut (only checked with ffprobe so far).
