# Editor: itinerary, selection, phones, history

The editing side of the app: stops and legs in the list, bend points and runs, the map menu, selection, the status line, the guided start, undo history and versions, reordering, phones (bottom sheet), shortcuts, map labels and the Style tab. Camera, waits, markers and teams have their own files.

## Requirements

- **Itinerary.**
  - Stops and legs alternate in the list.
  - Each leg has a travel mode, an emoji, a colour, a line style and width, a camera, a zoom, a pause, a motion curve and an optional GPX track.
  - Hidden stops (`showMarker: false`) are **bend points**. The legs on both sides form a run that plays as one leg: one easing curve, pace shared by distance, one caption, and the camera blend, pause, camera step and event only at the run's end (`model/runs.ts`). Changing one part changes the run (`syncRun`).
  - A moved stop brings its incoming leg along; a removed stop keeps the leg into the next one.
  - Right-click or long-press the map to add a stop. "Edit on map" lets you drag pins and add bend points.
  - A stop can have up to six arrival photos (a slideshow during the pause).
- **Status line:** "Route ready.", notes with Undo and errors show on every tab.
- **Getting started:** the four steps to a video (Route, Map style, Video, Preview) are numbered badges until the first export; they can be switched off and back on in the ⋯ menu.
- **The ⋯ menu** groups *Trip* (new, open, save, share, History & versions, trip from photos), *Extras* (Teams, Arrival photos, Steps to a video) and *Appearance*.
- **Mini** (desktop) plays a small live video while editing; **History & versions** lists undo steps and keeps named versions.
- **Map labels:** *Local*, *Translated* (22 Latin, Greek and Cyrillic languages, via `name:xx` with a fallback) or *Both*. The app itself stays in English.
- **Style:** presets, place-name size and detail level, projection (including globe), hill shading, and pictures placed on the map.

- Map gestures on touch screens (MapLibre built-ins, always on): double tap zooms in, two-finger tap zooms out (double tap is off while adding stops, where it adds stops; the two-finger tap still zooms out via `EditorMap`), pinch, double tap and slide with one finger, drag to pan, two fingers up or down to tilt, two fingers twisting to turn.
- Map control bar on computers: zoom, compass (click: north and level), tilt and turn buttons. Hidden on phones.
- A tilt or turn by hand in 2D or Tilted switches the video to Free 3D at that angle.

## Design

### Easy start, extras on demand (editor parts)

The default app is a single traveller with seconds per leg; teams, the trip clock and arrival photos are switched on when needed (⋯ menu or Video → Timing) and turn on by themselves for trips that already use them.

- **Add after a stop:** "Add stops after this" (a button in the open stop, also in its ⋯ menu) makes new stops (also lists and flights) go in after it; the leg that led on is split, the part to the new stop keeps its settings. Lists separated by `;`, new lines or arrows become several stops. A list is looked up name by name (with a Cancel on the busy chip: nothing is added and the list returns to the box) and then added in one change, so it is one step to undo (`addMany`). Names that weren't found, or didn't fit (a trip has up to 100 stops), stay in the search box to fix and send again; a comma list is offered as "Add n stops" next to the normal results, because "Paris, Texas" is one place. "Find the right place" reuses the search box to move a stop.
- **Auto pace** (`model/pace.ts`): legs with `autoDuration` get their seconds from the routed distance (logarithmic, about 3 s for 5 km to 10 s for 1,500 km) or a fixed 6 s, times a factor. It runs whenever paths arrive or pace settings change. Setting a leg's seconds by hand (stepper or timeline) clears `autoDuration`. Files from before this feature keep their durations.
- **Opening and ending** wrap the trip timeline (`buildTimeline` in `model/clock.ts`): during the opening everyone waits at the start and the camera blends from the whole trip to the first leg; during the ending everyone has arrived and the camera blends back out, leaving room for the distance card. Files from before keep no opening or ending. How long the opening holds the overview before flying in (`video.introHold`, a share, default 35 %), how long the ending takes to fly out (`video.outroMove`, default 60 %; the distance card fades in during its second half) and how long the last frame stays in an export (`video.endHold`, default 1 s) are under *Opening & ending → Camera timing*; parts use the same.
- **Arrival photos** (`stop.photos`, up to six): `timeline.arrivals` gives when each team reaches each stop; the overlay shows the photo for `video.photoSeconds` or the whole pause.

### Status line, getting started and the ⋯ menu

- **Status line** (`#status`, `setStatus`): sits between the tabs and the tab panels, so it shows on every tab (at most two lines, full text in its title); the Route tab's first hint (`#start-hint`) is replaced by the first message.
- **Step badges** (`controller/guide.ts`): `.tab-step` with `data-guide-step` (never `data-step`, which the steppers' listener picks up): Route 1, Map style 2, Video 3, and a 4 on the Preview button's corner. A done step is a tick (Material `check`, ink), the next one its number in accent, the others outlined. The badges are `aria-hidden`; each tab gets an `.sr-only` " · step 2 of 4, next" (or "done") after its name. Below 370 px only the next step keeps its number (the others are dots). Look and Format are ticked once the person has gone on from the Map style or Video tab (to another tab or the preview), not when it opens. They go after the first export, or when switched off in the ⋯ menu.
- **The ⋯ menu** (`controller/chrome.ts`) is grouped, with thin dividers: *Trip* (New trip, Open file…, Save as file, Share a link on phones, History & versions…, Trip from photos…), *Extras* (switches with a bold name and one muted line in the label: Teams "Several markers racing", or "This trip has several teams: delete the extras to switch this off" while it can't be switched off; Arrival photos "A photo at each stop"; **Steps to a video** "Numbers on the tabs until your first video", which also brings them back after an export), *Appearance*, then Keyboard shortcuts (desktop only) and a one-line footer. Undo, redo and ⋯ are Material icons (`undo`, `redo`, `more_horiz`).
- **Mini** (`controller/miniPreview.ts`, desktop) is a small live video next to the editor, with its own `Stage`. **History & versions** (`controller/versions.ts`): see below.

### Editing: short rows, one selection

- **Selection** (`Selection` in `view/itinerary.ts`, kept in `controller/editor.ts`): at most one stop or leg of the active team is open. It is UI state, not part of the project, so it never lands in undo or files. Opening an item in the list, clicking a pin, a route line or a timeline segment, and `J`/`K` all set it; the list opens that item, the map rings the pin or draws the leg wider (others fainter, via `routeData`'s `selectedLeg`) and moves into view if needed, and the timeline marks the segment. It is dropped when the team changes, a project loads, or stops are moved or removed.
- **Rows are built when opened.** Each stop and leg renders a short row; its settings are built only when it opens (`bodies` in `view/itinerary.ts`), which keeps long trips quick to redraw. Leg rows show mode, the event ⚑, small pills, and the time (✎ when set by hand); `updateLegNotes` (after routing and after every `"look"` change) and `updateLegTimes` change them in place.
- **Leg-row pills** (`legPills`, `drawLegFlag` in `view/itinerary.ts`): what a closed leg has, most important first: routing state (routing… / straight / no track), the camera step after it (map icon and its name), points (trophy and the total, with points on), the pause (seconds mode, not on a leg ending at a bend point), camera detours, camera moves and waits (their icons and a count). At most three chips (two in trip-clock mode, whose times are long), the last one "+n" when there are more. They sit in the row's one `.leg-flag` (`data-leg-flag`, `is-busy` / `is-warn` for the routing state), which is `aria-hidden`: the row button's `aria-describedby` points at a `.sr-only` `.leg-said` sentence that names all of them ("Pause 3 s at the end, 2 camera detours, 2 camera moves, 1 wait."), and the flag's `title` says the same on desktop. Pills are information, never buttons (the row is the button).
- **The open leg** shows mode, duration (or the clock's times) and **Pause at end** side by side above the fold (`.leg-info`; `legDetails` returns the pause field as `pauseItem`; the timeline's Edit for a pause goes there and opens no fold). Group titles (Look, Camera, Timing, Teams) are real headings with a rule; "Video setting for this and later legs" is a quiet link. Camera moves, camera detours and waits are folds that stay as they were left (`rememberFold`, per leg): they no longer open themselves when they have items; their summary counts them.
- **The open leg is a glance card plus a drawer** (`legDrawer` in `view/itinerary.ts`): the card has mode, duration, pause and event; the **All settings** button opens the drawer with tabs Look | Camera | Timing (| Teams). The drawer sits in the leg's body but is drawn fixed: beside the list over the map's edge from 1280 px (it stops above the timeline), over the list with a Back button when narrower and on phones. It remembers the last tab (`drawerTab`) and stays open for J/K leg to leg; Escape inside it closes it; the timeline's Edit jumps open the right tab (`openLegSettings(team, leg, tab)`). Tests use `openLegPanel(leg, tab)`. Values that come from the video read muted with a dashed border (`inherits`); an own value reads plain with a ↺ back and puts a dot on its tab (`.is-own`). The curve chips keep their own "Video (…)" first item.
- **The "All settings" button** shows its value on its own line under the title (`legOwnSettings`): what the leg sets itself instead of the video's setting (its own view, zoom, end zoom, angle, marker shape, line, motion, moving on, teams overlap), or "video settings"; the row's pills already say pause, moves, detours, waits, points and the step. It follows every change of the leg (its `look`, and `refreshOpenLegs`). Options that inherit say what they inherit: "Video (Side by side)", "Video (tilt 50°, turn 0°)", "Team (Pin)" (`videoLegDefaults`); every option of a leg's selects must fit on a phone (`SELECT_FITS`).
- **Map menu** (`EditorMap` `contextmenu` and a 550 ms long press): "Add a stop here", "Add after" the open stop, "Shape this leg here" on a route line, "Send this team here too" on another team's stop. Stops placed on the map are called "Point n" at once and get a name from Nominatim's reverse lookup (one request per stop placed by the person; kept only if it wasn't renamed meanwhile).
- **One popup** (`view/popover.ts`) serves the stop ⋯ menu, the map menu and the trip check: arrow keys, Escape, click outside, focus goes back.
- **Trip check** (`model/check.ts`): a pure function over the project, failed legs, schedules and video length; each issue may point to a leg, stop or the Video tab. Shown as a button next to Preview only when there is something to say.
- **Hints under controls** (Video tab, `renderVideoSummaries` in `view/videoSummary.ts`): one line for the chosen option (In the video, News, Teams close together), the credits warning only while credits are off, the phone export note only on a phone above 720p, and no preset hint while a preset card is pressed. Opening & ending uses those two words everywhere (steppers "Opening" / "Ending", "Opening starts on", the summary "Opening 2 s · ending 3 s").
- **Hints** (`view/tips.ts`): one at a time, chosen by the state of the trip, dismissed for good (localStorage); doing what a hint says also dismisses it.
- **Phones** (`controller/sheet.ts`): the layout container uses `overflow: clip`, so a browser scrolling a focused control into view can't slide the sheet away (hidden radio buttons used to sit outside the panel; Detail, Place names, Projection and "Draw as it goes" moved the sheet off the screen). the layout becomes a grid of top bar, map and a sheet whose height is a CSS variable (peek, half, full). The editor map's `ResizeObserver` resizes and redraws MapLibre in the same frame while the sheet moves: resizing clears the canvas, and drawing a frame later showed empty frames (flicker).
- **Shortcuts** (`controller/shortcuts.ts`): single keys, ignored while typing, in the preview, or when a menu or control handles the key itself.

### Sections in the list

A section is a cut with a name (`video.sections`, key = the cut's stop id, or `start` for the first). Amateurs never see one: the list has no headers until the stop ⋯ menu's "Start a new section here" is used. Then each section gets a header (fold button, number, name field, ⋯ menu: Watch from here, Join with section N, start one stop earlier or later, fold or unfold all) and an info line. Folded sections hide their rows (`hidden`); `openItem` unfolds. `[` and `]` jump between headers. Another team's list shows only a note, as sections follow `sectionTeam`. A tip offers "Make sections" once for "Day N" labels (`sectionsFromDays`); it never migrates on its own. `tidySections` runs on route and stop changes, moves a cut off a bend point, drops dead ones, and reports it in the status line with Undo. Code: `model/sections.ts`, `sectionHead` in `view/itinerary.ts`.

A section's header ⋯ menu has **Show as title in the video** (`video.sections[key].title`, off by default). Its info line then says "🎬 title card". It is one undo step ("Changed a section title").

### Legs with bend points

A hidden stop (`showMarker: false`) is a bend point. The legs on both sides of it form a **run** (`legRuns` in `model/runs.ts`), which the video plays as one leg:

- **Motion:** one easing curve over the whole run (`Moment.run`), so the marker doesn't slow down at a bend. In clock mode the run eases from its first departure to its last arrival.
- **Pace:** automatic seconds come from the run's whole distance and are shared out by distance (`applyPace`).
- **Caption, camera and timeline:** the caption goes from the run's first to its last stop; overview and fixed views frame the whole run; the camera blends, pauses and takes camera steps only at the run's end. The timeline names each part after the run's destination.
- **Settings stay in step:** changing a part's mode, look, motion or camera changes the whole run (`syncRun`; GPX parts keep their own mode). `tidyRuns` clears pause, camera step and event on legs that end at a bend point, because those belong to the run's end.

### Undo history and versions

Each undo step carries a label from `describeChange` ("Added a stop", "Changed a leg", "Map style") and a time, listed in *History & versions* (⋯ menu); clicking a step goes back to before it. Changes the app makes by itself after an edit (automatic seconds once routes arrive) are taken into the current step (`absorb`), not made into new ones. Restoring a snapshot reads it like a file, which gives stops new ids, so the restored trip's own snapshot becomes the current one; comparing with the stored text made every later undo look like a new edit, and Undo got stuck. Named versions are whole-project snapshots in IndexedDB (this browser only, at most 30).

### Reordering stops

A moved stop brings the leg that leads to it (`moveStopInTeam`); removing a stop keeps the leg into the next one (`removeStopFromTeam`). A leg whose start changed loses its clock times, and a GPX leg whose ends changed falls back to a straight line, because its track no longer fits; the status says so and offers Undo.

### Map gestures and the control bar

- All touch gestures are MapLibre handlers (`tapZoom`, `tapDragZoom`, `touchZoom`, `touchRotate`, `touchPitch`, `touchPan`); `EditorMap` enables tilt and turn in every 3D mode. Right-drag rotation stays off (right-click is the map menu).
- `moveend` with a hand-made cause (`originalEvent`, or `byHand` from the `TiltControl` buttons) goes to `angleChanged`; in 2D or Tilted it switches `view3d.mode` to `free` so the map and video agree. A pan or zoom at 0°/0° doesn't.
- While editing (`setEditing`), `doubleClickZoom` (double tap, double click) is off so a double tap adds stops and never zooms; MapLibre ties the two-finger tap to that handler, so `EditorMap` does its own two-finger-tap zoom-out then; pinch and double-tap-slide still work.
- On phones the map has no zoom or tilt buttons (fingers do it); the compass shows only while the map is turned or tilted (`map-level` class on the map) and resets it. A hand tilt or turn that switches the video to Free 3D says so in the status line.
