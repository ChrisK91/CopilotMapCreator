# To do

Feature ideas and open work, roughly by area. Nothing here is promised; the owner picks what gets built. When something is built, remove it here and describe it in /docs/areas/<area>.md.

## Camera

- **Tilting while circling a stop.** A circle (🔄) turns at the tilt the camera has; changing the tilt during it is still open (a place stop in Free 3D can have its own tilt).
- **Pick a place by name for the start.** The opening can start on the map's view (Opening & ending → Opening starts on); searching a place for it, with a name, is still open.
- **Place search for a camera detour's view** (desktop, expert). A detour's view is set with "Use this view" or by dragging its frame on the map (*Items*); searching for a place to look at, as a leg's *Area* does, is still open.
- **Easing for zooms at the end of a leg** (for later). Moving on to the next leg already has a length (20 % of the leg by default, 5–50 %) and a curve, per video or leg. Check frame by frame why the zoom still feels abrupt there, for example on short legs, where that share is only a moment, or when the two legs' zooms differ a lot.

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

### Terrain layers and changing looks

Built in this order. Simple use needs no new settings; the fine control is tucked away for experts.

5. ***Satellite* style, with the change by zoom.** EOX Sentinel-2 cloudless 2016 (CC BY 4.0, with credit; later years are non-commercial). Mock-up first.
   - The free service is rate-limited and has a fair-use policy: say so on the style, and warn when tiles failed. Where imagery fails, the street map shows through.
   - **Close up it fades to a matching street map**, because the imagery blurs from about zoom 13. Experts: switch zoom, fade width, curve, never switch, satellite strength, roads and borders on top, which street map. Store these in the look from the start (style files and links carry them).
   - One raster layer under route and names, `maxzoom` above the fade so no more tiles load, `raster-fade-duration: 0`. Label and halo colours follow the same zoom curve.
   - Also: sharpness at 1080p and 4K (256 px tiles look soft), room for a second credit line, plain and key exports without imagery, a globe view, terrain.
6. **A look per leg.**
   - *Map look* in the leg's card: the video's look (default) or another one; it fades in as the leg starts. Experts: fade length, curve and timing against departure, per leg and for the video.
   - Up to 4 extra looks, each fully editable in the Map style tab. Ending: a look of its own.
   - Following one team uses its leg's look, following everyone the video's.
   - One style whose colours and opacities are blended by global state, computed from video time like follow switches. All colors and strengths already go through `inkOf` (`view/mapStyle.ts`), the place to mix two looks. Height colors, the light of hill shading and the glow can't be mixed there (docs/pitfalls.md): a layer per look. Not `setStyle` (no fade) and not two maps (twice the tiles). Text size, font, language and filters can't fade and stay video-wide; names are recoloured, never cross-faded.
   - Data: `project.looks`, `leg.look`, `video.lookChange`, `video.endLook`; empty means inherited. Unknown ids fall back to the video's look with a message. Bend points share it (`SHARED` in `runs.ts`).
7. **A look at a moment**, on the same engine.
   - *Add at … → Map look*, marks in a *Look* lane shown only when used; phones use the mark's card. A moment holds until the next one or *Back to the legs' looks*.
   - *Night look after dark* with the trip clock: one switch, fixed local hours (20:00–6:00), adjustable by experts.
   - Order of precedence: ending, moment, night, leg, video. Moments keep their place when timings change, as follow switches do.

### Other

- **Remaining pop-in at tile levels.** Water and park outlines that change shape, small rivers and lakes, and labels that collision re-places still switch at whole zooms; hill shading and height colors switch at every half zoom (most visible in Relief on tilted terrain, as a small step in brightness), and contour lines shift a little at whole ones.

## README

- Real photos for the epic README video at Innsbruck, Marienplatz and Cortina (Unsplash blocked automated downloads).

## To verify on real devices

- Export with a flag marker on Windows.
- 3D pop-in with real tiles.
- Export estimates and the wake lock on real phones.
- A timecode track opened in Premiere, Resolve and Final Cut (only checked with ffprobe so far).
