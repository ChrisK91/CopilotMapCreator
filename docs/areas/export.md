# Export: MP4, parts, timecode, ranges

Frame-by-frame MP4 export, formats and options, what the video shows (layers, key colours), perspectives, timecode tracks, markers CSV and chapters, pictures ZIP, in/out ranges, frame steps, export in parts and export estimates.

## Requirements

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

## Design

### Export in parts

- **A part is a window of the whole video's timeline** (`model/parts.ts`), cut where the reference team (the followed one, else the first) leaves a chosen stop. `video.cuts` keeps those stop ids in the project. The departure time is found by searching the timeline (`timeline.team`), so it works in seconds and trip-clock mode and includes pauses and waits; other teams simply continue in the same window.
- **Rendering**: `describeFrame(…, at, part)` maps the part's own time to the whole timeline and gives the part its own opening and ending (same lengths as the video's, each optional: `partIntro`, `partOutro`), framed on `part.focus` (every team's route within the window). Earlier legs are already drawn, so each clip shows where the trip came from. The distance card only closes the last part. Within a part the camera stays on the part's last leg (`part.lastLeg`): it doesn't start moving towards the next leg during the final pause, which belongs to the next part, so the ending zooms out once instead of in and out. The exporter renders a part like the whole video, so the camera and smoothing are the same.
- **Automatic split** (`autoCuts`): greedy, cuts at the last stop that still fits the length; a single leg longer than a part gets a part of its own (the panel says so).
- The parts panel is a dialog in the preview, so the plain path (one video, one button) is unchanged.
- **The preview's bar** (`.player-bar`): play, position, time and the camera readout (zoom, and tilt and turn in 3D), then the tools (Parts, In/out, Moment, Save image, More, Export, Close) in one group (`.player-tools`), each with a Material icon (content_cut, more_time, image, more_horiz); Moment and In/out are outlined while their bar is open. It is one line whenever that fits, so the video keeps the room: the preview (`.player`, a container) at 1115 px or wider shows the tools with their words and the readout on the info line under the bar (`.player-info`, beside the export estimate); from 945 px (a 1440 px window with the editor beside it) the tools show only their icons (`aria-label` and `title` say what they do) and the readout stays on the info line, with a position slider of at least 240 px. Narrower, the bar wraps instead of clipping: the readout stays next to the time and the tools move together to a second line, right-aligned, with their words from 801 px. The readout is two elements with the same text (`.camera-zoom`, set together by the player); CSS shows the one that fits. On phones the readout is hidden and the tools lay out one by one (`display: contents`) under the full-width position slider.

### For video editors: perspectives, timecode, markers, text only

- **Perspectives** run the normal export once per camera, with `video.follow` set and the switches cleared, then put both back. Every file has the same timing, and with a timecode the same timecode.
- **Timecode:** Mediabunny writes no timecode, so `addTimecodeTrack` rewrites the finished MP4: a `tmcd` track (one sample, the first frame number, in a new `mdat` at the end), a `tref` from the video track to it, a higher `next_track_ID`, and every chunk offset after the movie header moved by what it grew. Files it doesn't recognise are left unchanged. Checked with ffprobe (`timecode: 01:00:02:00` on both tracks).
- **Markers and chapters** come from the timeline (`arrivals`, events, wait captions, switches, awards), in the file's own seconds; parts and in/out stretches shift and trim them. Chapters use the opening, the followed team's arrivals and the ending, merged to YouTube's 10 s minimum.
- **Text only** (`layers: "overlay"`) keeps the overlay and empties every trip source; the ground is the key colour (`video.keyColor`). Real transparency would need WebM alpha or a PNG sequence, which browsers don't encode reliably.

### Export options and ranges

*Fine-tuning → Export* holds the frame rate (25, 30, 60 fps), the file (mediabunny quality 0.5 / 0.75 / 1, a little more at 60 fps; "High" also sets a key frame every second for editing) and what the video shows (`video.layers`): everything, the map without any text card ("map"), or route and markers alone on the land colour ("plain") or on keying green #00B140 ("key"). The grounds come from `videoTheme`, which hides every map layer and turns terrain off; the overlay drops every card but the credits, which follow their switch. Estimates learn sizes as if at standard quality and 30 fps and scale them for the choice. In the preview, *In/out* (I and O) marks a stretch; it is exported exactly (no still end), plays as a clip, shows on the scrubber, and is cleared when the previewed part changes. It also applies to *Per team*. **Frame steps:** `,` / `.` (Shift: a second) and ← / → on the focused scrubber move by whole frames of `video.fps` (`stepFrames` in `controller/player.ts`: the first step from an off-grid time rounds to the grid, the end is `floor(duration × fps)`); the 0–1000 scale of the slider is unchanged, so the exact time is in `data-time`. In/out marks snap to frames.

### Export confidence

The exporter counts frames that didn't finish loading in time (`slowFrames`) and says so afterwards. It keeps the screen awake (Wake Lock) and learns how fast this device renders (`localStorage`, per quality, separately for 3D), so the preview can estimate time and file size before the export starts (`exportEstimate`).
