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

### Terrain layers and changing looks

Built in this order. Simple use needs no new settings; the fine control is tucked away for experts.

1. **Warning for failed map tiles** (reproduce first).
   - MapLibre counts a failed tile as loaded, so `Stage.settle` only notices slow ones. Listen for tile errors, retry a few times, and name the source and video time in the export's warning.
2. **More layers from the tiles we already load:** mountain peaks with heights, ice, rock, sand and wetland (one switch), ferries, paths and trails (Outdoor).
   - `readTheme` gives a missing layer the preset's setting: new layers need an explicit "off" for saved projects, saved styles and share links.
   - Give layers an optional "until" zoom, next to "from zoom".
3. **Contour lines:** `maplibre-contour` on the same height tiles. Metres, without height numbers at first.
   - Spacing 200 → 100 → 50 → 10 m, nested, so only new lines fade in (`byLevel`, `FADE_LEVELS`, never data-driven). Major lines by height, not by the library's level.
   - Set the library's cache and maximum zoom; add the source to `steadyTilt`. Set the style's transitions to 0, so no export frame is half faded.
   - Time an export with contours, hill shading and terrain together.
4. ***Relief* style:** height colouring (`color-relief`), stronger (multidirectional) hill shading, contours, ground cover, and a hint to switch 3D terrain on.
   - Put all colours and opacities through one helper, so looks can be blended later.
5. ***Satellite* style, with the change by zoom.** EOX Sentinel-2 cloudless 2016 (CC BY 4.0, with credit; later years are non-commercial). Mock-up first.
   - The free service is rate-limited and has a fair-use policy: say so on the style, and warn when tiles failed. Where imagery fails, the street map shows through.
   - **Close up it fades to a matching street map**, because the imagery blurs from about zoom 13. Experts: switch zoom, fade width, curve, never switch, satellite strength, roads and borders on top, which street map. Store these in the look from the start (style files and links carry them).
   - One raster layer under route and names, `maxzoom` above the fade so no more tiles load, `raster-fade-duration: 0`. Label and halo colours follow the same zoom curve.
   - Also: sharpness at 1080p and 4K (256 px tiles look soft), room for a second credit line, plain and key exports without imagery, a globe view, terrain.
6. **A look per leg.**
   - *Map look* in the leg's card: the video's look (default) or another one; it fades in as the leg starts. Experts: fade length, curve and timing against departure, per leg and for the video.
   - Up to 4 extra looks, each fully editable in the Map style tab. Ending: a look of its own.
   - Following one team uses its leg's look, following everyone the video's.
   - One style whose colours and opacities are blended by global state, computed from video time like follow switches. Not `setStyle` (no fade) and not two maps (twice the tiles). Text size, font, language and filters can't fade and stay video-wide; names are recoloured, never cross-faded.
   - Data: `project.looks`, `leg.look`, `video.lookChange`, `video.endLook`; empty means inherited. Unknown ids fall back to the video's look with a message. Bend points share it (`SHARED` in `runs.ts`).
7. **A look at a moment**, on the same engine.
   - *Add at … → Map look*, marks in a *Look* lane shown only when used; phones use the mark's card. A moment holds until the next one or *Back to the legs' looks*.
   - *Night look after dark* with the trip clock: one switch, fixed local hours (20:00–6:00), adjustable by experts.
   - Order of precedence: ending, moment, night, leg, video. Moments keep their place when timings change, as follow switches do.

### Other

- **Remaining pop-in at tile levels.** Water and park outlines that change shape, small rivers and lakes, and labels that collision re-places still switch at whole zooms; hill shading switches at every half zoom.

## README

- Real photos for the epic README video at Innsbruck, Marienplatz and Cortina (Unsplash blocked automated downloads).

## To verify on real devices

- Export with a flag marker on Windows.
- 3D pop-in with real tiles.
- Export estimates and the wake lock on real phones.
- A timecode track opened in Premiere, Resolve and Final Cut (only checked with ffprobe so far).
