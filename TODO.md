# To do

Feature ideas and open work, roughly by area. Nothing here is promised; the owner picks what gets built. When something is built, remove it here and describe it in /docs/areas/<area>.md.

## Camera

- **Tilting while circling a stop.** A circle (🔄) turns at the tilt the camera has; changing the tilt during it is still open (a place stop in Free 3D can have its own tilt).
- **Pick a place by name for the start.** The opening can start on the map's view (Opening & ending → Opening starts on); searching a place for it, with a name, is still open.
- **Place search for a camera detour's view** (desktop, expert). A detour's view is set with "Use this view" or by dragging its frame on the map (*Items*); searching for a place to look at, as a leg's *Area* does, is still open.

## Editor and timeline

- **Unclutter the desktop UI and improve density.** Fewer nested folds, more on screen at once on large displays, while keeping the simple first view.

## Teams and race videos

- Leaderboard gaps (by how much a team leads) and finish times.
- Importing each team's real GPX track as its own timeline.
- Day markers taken from the trip clock's dates.

## Export

- **Real transparency** for overlay-only video (WebM with alpha or a PNG sequence). A key colour stands in for it today.
- **Faster 3D exports.** With terrain, each frame is drawn about five times while hillshade height tiles load (the camera reaches new terrain every frame). Loading hillshade one level coarser (512 px tiles) would load a quarter of the tiles, at the cost of slightly softer shading. Measure the look first.

## Map

- **Terrain layers**, in this order:
  1. Warn when a map tile failed to load, so an export can't silently have a hole (reproduce first).
  2. Layers from the tiles we already load: mountain peaks with heights, ice, rock, sand and wetland (one switch), ferries, paths and trails. New layers load as off in saved projects.
  3. Contour lines (`maplibre-contour` on the same height data), without height numbers at first.
  4. A *Relief* style: height colouring, stronger shading, contours, ground cover.
  5. A *Satellite* style (EOX Sentinel-2 cloudless 2016, CC BY 4.0, with credit), after a mock-up. The free service is rate-limited, which is acceptable, but the user must be told.
- **Changing the look within a video** (open): for example satellite when zoomed out and the street map up close, or a look per leg.
- **Remaining pop-in at tile levels.** Water and park outlines that change shape, small rivers and lakes, and labels that collision re-places still switch at whole zooms; hill shading switches at every half zoom.

## README

- Real photos for the epic README video at Innsbruck, Marienplatz and Cortina (Unsplash blocked automated downloads).

## To verify on real devices

- Export with a flag marker on Windows.
- 3D pop-in with real tiles.
- Export estimates and the wake lock on real phones.
- A timecode track opened in Premiere, Resolve and Final Cut (only checked with ffprobe so far).
