# To do

Feature ideas and open work, roughly by area. Nothing here is promised; the owner picks what gets built. When something is built, remove it here and describe it in /docs/areas/<area>.md.

## Storytelling

The direction: telling a trip as a story, e.g. a long bike ride posted as daily reels, or a group on an adventure together.

### Picked

- **Sharp arrival photos.** Stop photos are kept at 256 px and drawn at about 450 px in a 1080p video. Keep about 1200 px (markers stay small). Needs photos kept once in IndexedDB instead of in every autosave and undo step (the saved file still holds them), and higher project and picture limits. Watch phone memory, old files, and share links (they fall back to a file).
- **Paste or drop a photo on a stop, or add it from a link**, beside choosing files. Today a dropped photo starts *Trip from photos*. A link works only where the site allows reading it (CORS), else say "copy the picture and paste it". Fetch only on *Add*, without cookies or referrer, and name it in the README's network table.
- **A GPX leg at its recorded speed** (optional; constant speed as today). Keep a time per track point (import keeps only the first, and thinning drops them); the leg keeps its seconds, so no trip clock is needed. Shorten breaks, smooth jitter; camera moves, waits and timeline dragging must use the same curve; cutting and joining tracks cut and join the times; no times, no choice.
- **Visited areas light up** as the marker enters them, animated: countries, regions or states, chosen by the person (with *Add an area*). The map tiles only have border lines. Shapes from Nominatim on a tap (one request a second, only outside the areas already found, stored in the project), or bundled Natural Earth data (uneven regions). Put the fill under the water, one layer per area (fades, docs/pitfalls.md), and count an area only after a few kilometres.

### Ideas

- **A photo at the end of a part is lost.** A photo brings no pause, so it plays over the next leg, which a part that ends at that stop doesn't have. Adding a photo could bring its pause, as camera circles do (`model/pause.ts`).
- **Names and activity for GPX imports.** Stops are named after the track file and the ending card says "by gpx". Offer place names (one lookup per end) and bike, walk … for the leg.
- **Day by day.** *Add today's ride*: import a track, start a "Day 4" section, open that part. The clip shows earlier days faintly and ends with the day and the total ("Day 4 · 86 km"). Rest days need a card without a leg.
- **Goal and progress** ("1,240 of 6,800 km"): planned legs drawn faint, not counted or played.
- **Full-frame photos with a caption each**, and on 9:16 a card that doesn't cover the marker.
- **Diary line**: a sentence at any moment, without stopping the marker.
- **Recap**: one short video from the finished days.
- **Height profile** of a ride.

### Editor

- After a GPX import, offer the next step (name the places, make this a new day); accept dropped GPX files; *Import GPX* nearer the search (on phones it is below the fold).
- *New day here* in a stop's menu.
- The parts list shows day and kilometres, not cut-off names.
- The tip about picking train or flight doesn't fit GPX trips.

## Camera

- **Tilting while circling a stop.** A circle (🔄) turns at the tilt the camera has; changing the tilt during it is still open (a place stop in Free 3D can have its own tilt).
- **Pick a place by name for the start.** The opening can start on the map's view (Opening & ending → Opening starts on); searching a place for it, with a name, is still open.
- **Place search for a camera detour's view** (desktop, expert). A detour's view is set with "Use this view" or by dragging its frame on the map (*Items*); searching for a place to look at, as a leg's *Area* does, is still open.

## Editor and timeline

- **Unclutter the desktop UI and improve density.** Fewer nested folds, more on screen at once on large displays, while keeping the simple first view.

## Teams and race videos

- **Later: travelling together** (groups rather than racers; much the same as teams, seen from another side). First step: a ride-along stays linked, so a stop added while together goes to everyone until someone leaves, the first to arrive waits also without the trip clock, and a second team is asked *Together or racing* (no leaderboard when together). Today *Ride with …* copies the other team's stops once. Only if that falls short: one route that people join and leave.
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
