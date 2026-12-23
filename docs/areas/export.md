# Export: MP4, parts, timecode, ranges

Frame-by-frame MP4 export, formats and options, what the video shows (layers, key colours), perspectives, timecode tracks, markers CSV and chapters, pictures ZIP, in/out ranges, frame steps, export in parts and export estimates.

## Requirements

- MP4 export, frame by frame, in 16:9, 9:16, 1:1 or 4:5, at 720p, 1080p or 4K. The preview is exactly what you get.
- On phones, 1080p and 4K can fail; the app says so.
- Before exporting, the preview estimates render time and file size; the export keeps the screen awake and warns when frames didn't finish loading.
- When map data fails to load (the server is down, busy or limits requests), the export asks again a few times. What is still missing is named afterwards with its time in the video: map, hill shading, contour lines, 3D terrain or camera height. *Save image* and the pictures ZIP say it too.
- Fine-tuning → **Export**: 25, 30 (default) or 60 fps; a small, standard (default) or high ("for editing") file; and what the video shows: everything, the map without text, route and markers on a plain or key-colour ground, or the text alone on a key colour.
- A **timecode** track (from 00:00:00:00 or 01:00:00:00) that lines up across parts, stretches and perspectives.
- **More** in the preview: one video per perspective, a markers CSV, YouTube chapters (says why when there are too few) and a picture a moment after every arrival (ZIP).
- **In/out** in the preview (keys I and O) exports only a marked stretch, exactly; it is not saved.
- **Frame steps** in the preview: `,` and `.` one frame, with Shift one second.
- **Parts** (✂ in the preview) export the trip as several videos, e.g. one per day, each optionally starting and ending on an overview of its stretch.

## Design

### Export in parts

- **A part is a window of the whole video's timeline** (`model/parts.ts`), cut where the reference team (`video.sectionTeam`, else the first; never the followed one) leaves a chosen stop. `video.cuts` keeps those stop ids in the project. Bend points are never offered as cut stops (`cutCandidates`: the legs on both sides play as one); a cut that ends up on one (the stop was hidden, or an old file) goes on to the end of the joined leg, or is dropped when a cut already sits there, with a status note (`tidySections`, after stop and route changes and on load). The departure time is found by searching the timeline (`timeline.team`), so it works in seconds and trip-clock mode and includes pauses and waits; other teams simply continue in the same window.
- **Rendering**: `describeFrame(…, at, part)` maps the part's own time to the whole timeline and gives the part its own opening and ending (same lengths as the video's, each optional: `partIntro`, `partOutro`; an automatic ending is as long as the part needs), framed on `part.focus` (every team's route within the window). Earlier legs are already drawn, so each clip shows where the trip came from. The distance card only closes the last part. Within a part the camera stays on the part's last leg (`part.lastLeg`): it doesn't start moving towards the next leg during the final pause, which belongs to the next part, so the ending zooms out once instead of in and out. The exporter renders a part like the whole video, so the camera and smoothing are the same.
- **Automatic split** (`autoCuts`): greedy, cuts at the last stop that still fits the length; a single leg longer than a part gets a part of its own (the panel says so).
- The parts panel is a dialog in the preview, so the plain path (one video, one button) is unchanged.
- **The dock's row** (`.player-bar`): play, time, *Map | Video*, then (only with the video) Follow, the part select and the tools (Parts, In/out, Save image, More, Export) in one group (`.player-tools`), each with a Material icon (content_cut, image, more_horiz); In/out is filled while its bar is open. The position is the play head on the timeline under it (timeline.md). The camera readout (zoom, and tilt and turn in 3D) stands on the info line at the bottom (`.player-info`), beside the export estimate. The row is one line whenever that fits, so the video keeps the room: the dock (a container) shows the tools with their words when it is wide, only their icons when narrower (`aria-label` and `title` say what they do), and wraps when narrower still, instead of clipping. On phones the readout is hidden and the row's parts lay out around the timeline (`display: contents`, `order`): play, time, Parts and Close above it, the rest under it.
- **Nothing changes an export under way:** it renders from one copy of the project and its routes, taken at the start and used for every file (`freezeTrip`, also for Save image and the pictures ZIP), and while `playhead.rendering` is on the panel, the top bar and the timeline are `inert`, undo and the shortcuts wait, and only Cancel works. A route that arrives meanwhile goes into the trip, not into the video. A file dropped on the window never opens in place of the app.

### Sections and parts

Cuts without a name are automatic (Split automatically replaces only these); cuts with a `video.sections` entry are sections, shown as disabled ticks in the Parts dialog and edited in the list. Part names (`partTitle`), the toast, the part select and the chapters list use the section names; chapters use section markers instead of arrivals when sections exist. Parts and sections follow `video.sectionTeam` (default: the first team, never the followed team); old files with cuts get `follow` as owner. Up to 32 parts.

**Title cards:** a titled section plays a dark card in the top third (kicker "Section 2 of 4", the name, "Prague → Munich") for 2.5 s (`TITLE_SECONDS`) **as the owner team leaves the section's first stop**; the first section's card plays as the opening ends. It plays over the departure, not in a pause (`titleCards`, `titleCardAt` in `model/sections.ts`; drawn by `drawOverlay`, cached per timeline in `scene.ts`). Reasons: no timing changes (no pause is written into the legs, switches and in/out points stay), seconds and clock mode behave the same, and a part (which starts at the departure) still holds its card. The part chip fades out as the card fades in, so a part's opening still shows it; the video's title and the leaderboard fade out too where the card would cover them (`besideCard` in `drawOverlay`). A section without a name shows its route as the title. A meet-up note doesn't fade, as it is short: where it would lie under the card (a narrow frame with the trip clock) it slides below the card while that is up. A long name takes two lines (smaller letters before it is cut), never squeezed. An event banner is at the bottom, clear of the card.

### For video editors: perspectives, timecode, markers, text only

- **Perspectives** run the normal export once per camera, with `video.follow` set and the switches cleared (in the export's own copy of the project). Every file has the same timing, and with a timecode the same timecode.
- **Timecode** (`video.timecode`, `model/timecode.ts`): a clip's timecode starts at its place in the whole video. Mediabunny writes no timecode, so `addTimecodeTrack` rewrites the finished MP4: a `tmcd` track (one sample, the first frame number, in a new `mdat` at the end), a `tref` from the video track to it, a higher `next_track_ID`, and every chunk offset after the movie header moved by what it grew. Files it doesn't recognise are left unchanged. Checked with ffprobe (`timecode: 01:00:02:00` on both tracks).
- **Markers and chapters** (`model/markers.ts`; pictures in a ZIP via `model/zip.ts`; the dialog is `view/exportsPanel.ts`) come from the timeline (`arrivals`, events, wait captions, switches, awards), in the file's own seconds; parts and in/out stretches shift and trim them. Chapters use the opening, the followed team's arrivals and the ending, merged to YouTube's 10 s minimum (first at 0:00, at least three).
- **Text only** (`layers: "overlay"`) keeps the overlay and empties every trip source; the ground is the key colour (`video.keyColor`: green #00B140, blue, magenta, black; also used by the "key" ground). Real transparency would need WebM alpha or a PNG sequence, which browsers don't encode reliably.

### Unfinished routes

Legs still being routed are straight placeholder lines. The preview's info line says how many (`routeState` in `controller/routing.ts`; a scheduled second attempt counts as routing), and **Export** waits for them, with *Export now with straight lines* and Cancel. If they end up failing, it doesn't start by itself. The exporter keeps the routes it started with, so a late answer can't jump into the video.

### Export options and ranges

*Fine-tuning → Export* holds the frame rate (25, 30, 60 fps), the file (mediabunny quality 0.5 / 0.75 / 1, a little more at 60 fps; "High" also sets a key frame every second for editing) and what the video shows (`video.layers`): everything, the map without any text card ("map"), or route and markers alone on the land colour ("plain") or on keying green #00B140 ("key"). The grounds come from `videoTheme`, which hides every map layer and turns terrain off; the overlay drops every card but the credits, which follow their switch. Estimates learn sizes as if at standard quality and 30 fps and scale them for the choice. In the preview, *In/out* (I and O) marks a stretch; it is exported exactly (no still end), plays as a clip, shows on the timeline, and is cleared when the previewed part changes. It also applies to *Per team*. **Frame steps:** `,` / `.` (Shift: a second) and ← / → on the focused scrubber move by whole frames of `video.fps` (`stepFrames` in `controller/player.ts`: the first step from an off-grid time rounds to the grid, the end is `floor(duration × fps)`); the 0–1000 scale of the slider is unchanged (PageUp/Down stay native), so the exact time is in `#scrubber`'s `data-time` (set at most every 0.25 s while playing) and `aria-valuetext`; `#range-bar` has `data-from`/`data-to`. In/out marks snap to frames (`round(t*fps)/fps`, in a part's own time).

### Map data that failed to load

- MapLibre counts a tile that failed as loaded and still reports `idle`, so `Stage.settle` can't see it. `Stage` notes every tile error from the start (also those of the preview before an export), and `failedTiles` lists the ones in the current picture. A 404 brings no error: a tile that doesn't exist is no gap. A source whose tile list (TileJSON) failed counts too.
- `drawFrame` (exporter) asks again after 1 s and 3 s, then goes on without. `TileGaps` (`model/tileGaps.ts`, one per export, shared by all its files) keeps the count: at most two more tries per tile, and a source is left alone for the rest of the export after three rounds in a row that brought nothing back, so a server that is down or limits requests isn't flooded. The waits don't count towards the speed the estimate learns.
- The camera's own height tiles (`services/elevation.ts`) follow the same rules as `heights`: `describeFrame` says `heightsFailed` when a height it needed is missing. Failed ones are also asked for again whenever the video is opened.
- Times are seconds of the file itself, with the part or perspective when there are several, or the picture's number in the ZIP. `gapsNote` (player) writes the sentence.
- **A new tile source only needs its name in `TILE_SOURCES`** (the key is its id in the map style).

### Export confidence

Frames are rendered with WebCodecs (H.264, or VP9 as the fallback); Mediabunny is loaded lazily. On phones the app warns that 1080p and 4K can fail. The exporter counts frames that didn't finish loading in time (`slowFrames`) and says so afterwards. It keeps the screen awake (Wake Lock) and learns how fast this device renders (`localStorage`, per quality, separately for 3D), so the preview can estimate time and file size before the export starts (`exportEstimate`).
