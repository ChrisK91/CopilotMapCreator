# Timeline

The dock under the picture (play, time, *Map | Video*) and the timeline in it (`view/timelineBar.ts`, `view/timelineMarks.ts`, `model/playhead.ts`, `view/playhead.ts`, `controller/player.ts`, `view/icons.ts`) and its lengths (`model/timelineEdit.ts`, `controller/lengths.ts`, `model/draft.ts`, `model/places.ts`, `view/videoLength.ts`): the play head, bars, the camera lane, the strip, marks, popovers and the phone detail line. Waits, detours and moves describe their own marks in camera-moves.md and camera-detours.md.

## Requirements

- The bar is the **whole video**, opening and ending included, in both timing modes: a click anywhere on it is that moment of the video. With the trip clock its labels are times of day and a skipped quiet stretch is a narrow break.
- A **play head** shows the moment. Click or drag on the bar to move it (computers); a click on a leg also opens the leg.
- ***Map | Video*** (computers): the video plays in place of the map, next to an editor that still works; an edit or undo shows in it at once. *Preview & export* and Play (also Space) switch to the video and play from the play head. The play head and the open leg survive switching. Esc goes back to the map.
- With the map showing, a **ring** on the route marks where the active team's marker is at the play head (not at 0:00).
- **Phones:** the preview is full screen, and the bar is its position slider: 44 px tall, tap or drag anywhere on it. Under the map the timeline is for looking and tapping, without a play head.
- A bar per team shows the marker's journey: legs, pauses and waits on the way; stripes mean the marker stands still.
- Above the active team's bar, a **camera lane** (only when it has something) shows camera moves, camera detours and follow switches; under it, a **strip** shows waits, points and events.
- Each mark can be opened to **Edit** it (opens where it is set) or **Watch** it (plays the video from that moment).
- **Lengths** (computers): drag the edge of a leg, a pause, the opening or the ending. The bar and the video show the result while dragging; one drag is one undo step, and Esc puts it back. Half seconds, tenths with Alt; it sticks to the play head and to other teams' stops. The arrow keys on an edge do the same.
- On a phone only a leg's edge can be dragged; pauses, the opening and the ending are set in the panel. On the trip clock legs and pauses have no edges (their times are typed), the opening and ending do.
- **Video length:** click the total time (or Video → Pace) and give the seconds the whole video should have. Automatic legs fill it; when it can't be reached, the app says the nearest length and offers it.
- Camera switches and timed map pictures **keep their place in the trip** whenever timing changes, wherever it was changed.
- Works with the keyboard and on phones; a key (ⓘ) explains the marks the trip has.

## Design

### Play head and dock

- **One scale** (`view/timelineMarks.ts`): legs (`legSpans`), marks (`timelineMarks`), labels (`barTicks`) and the play head are all seconds of the whole video divided by `timeline.duration`. For the trip clock `buildTimeline` gives the way back from trip minutes (`videoAt`) and the quiet stretches it skips (`skipped`).
- **One state** (`model/playhead.ts`): `time` (seconds of the whole video), `view` (`map` or `video`), `rendering`, `covers` (a phone's preview hides the editor). The player sets it, the editor map's ring and the shortcuts read it. It is UI state: never in a file or an undo step. A new or opened trip starts at 0:00 on the map.
- **Per frame only the play head moves.** `renderTimeline` redraws rows and labels when the trip changes, inside a `.timeline-tracks` that stays; the play head lies over them in `#timeline-plane` and moves by one custom property (`--at`, `drawPlane`). A drag on it (`setupSeek`) captures the pointer only after 3 px, so a plain click still reaches the leg or mark under it.
- **The map keeps its size under the video.** The video lies over the map (`.picture-area`); the hidden one is `inert` or `visibility: hidden`, never `display: none`, so neither MapLibre map collapses and nothing jumps on the way back. For a phone's preview the map's size is frozen while the video covers more than its area.
- **The slider** (`#scrubber`, a range input without a look of its own) is what the keyboard and screen readers use: ← → one frame, Shift a second, and it says "0:12.4, frame 373 of 930". Its focus ring is drawn on the play head's time.
- **Keys** (`controller/player.ts`): Space plays unless the focus is on a button, a field or another control that uses it; `,` `.` step a frame; I, O and M only with the video. In the panel Esc closes what is open there; elsewhere it goes back to the map.
- **Parts and In/out:** the bar stays the whole video. What is outside the previewed part is dimmed (a click there goes to the part's start or end), and the in/out stretch is marked. When a change takes the previewed part away (`samePart`), the whole video shows at the same moment and the in/out stretch, whose seconds were the part's, is dropped.
- **While legs are routed** a straight line can make the video shorter for a moment: the play head and the in/out stretch show at its end, but keep their own seconds until the route is there.
- **When it covers:** up to 760 px wide or 500 px high (a phone on its side) the preview is full screen, with the editor `inert` behind it, a Close button in place of *Map | Video* and 44 px controls; on its side they stand in one row above the bar. The bar only seeks there: its press goes no further than `setupSeek`, so a leg's handle or a mark under the finger can't start anything.
- **Several teams:** one bar per team on the same scale; the ring follows the active team. Each team's own travel time stands beside its name (seconds mode) and in its tooltip.

### Lengths

- **What is written** (`model/timelineEdit.ts`, pure): `setLength(project, item, seconds)` for a leg, a pause, the opening or the ending, within `lengthRange`. A run of legs joined at bend points is one leg with one edge: its parts keep their proportions, add up to the tenth, and are all marked as set by hand; ↺ in the panel (`autoLength`) makes the whole run automatic again. (The panel's stepper still sets one part.)
- **A drag works on a copy** (`controller/lengths.ts`). Each value makes a copy (`timingCopy`), which the timeline and the video read through `shownProject()` (`model/draft.ts`). The project is written once, on release: `settle()` first gives an earlier edit that waits for its undo step a step of its own, then the drag gets its own at once. Esc, `pointercancel`, a lost pointer and coming back to the start drop the copy and put the play head back. While an edge is held no other key does anything.
- **A route that arrives during a drag** goes into the project as usual; the copy is made again from it with the dragged value. If the trip itself changes (stops, undo, another file or link), the drag ends without a change: `retime` tells it before anything else, and a drag remembers the project it began in.
- **The bar keeps its scale during a drag** (`Draft.scale`), so the edge stays under the hand and a longer video runs out of the bar on the right. The ending has no room there: its edge is its *left* one, and the content moves left as it grows (`Draft.shift`, `--slide`).
- **Edges** (`lengthHandle` in `view/timelineBar.ts`) are `role="slider"` buttons at the end of the leg's travel, of its pause, of the opening and at the start of the ending (these two once, on the active team's bar). Where two would lie on each other, each lies on its own side (`is-inside`).
- **Keyboard:** a step is one value; steps in a row are one undo step, like the steppers'. Rows are drawn again with every change, so the edge or mark with the focus gets it back by its `data-key`; when a pause becomes 0 s, its leg's edge gets it. The play head stays where it is.
- **Sticking** (`lengthSnaps`): only to the play head and to moments of *other* teams, within 6 px and 0.6 s. The team's own marks move along, so there is nothing to stick to.
- **Keeping their place** (`Places` in `model/places.ts`): `video.switches[].at` and `pictures[].appearAt` are seconds of the whole video. Each is remembered as a place between two stops of a team (the one the camera is with, or the last to arrive when that one is done), by its share of the time between them, and is worked out again after every change (`retime` in `controller/editor.ts`). The remembered place, not the last rounded time, is the source, so going to and fro comes back exactly. A time set by hand is a new place. Changing who the camera follows, or deleting a team, looks up the team again in the timing before the change, so the result is the same as after a reload. Undo and opening a file only take new places (`reset`): their times are right as they are. They are recognised by a new project object, not by `"load"` (a trip from photos says that too, but is an edit). On the trip clock this waits until the routes are there; the places are then those of the trip as it was opened (`openedTrip`), not of what was edited meanwhile. A picture from the start (0) stays at the start; switches keep their order.
- **Video length** (`fitLength` in `model/pace.ts`, `view/videoLength.ts`) is done once and changes no file format: it finds the `timing.paceFactor` (trip clock: `timing.scale`) that gives the length. A fitted factor ends in a tiny mark (`FIT_MARK`, 7.3e-10 after six decimals) that nobody types: such legs round to tenths that add up to the length, others keep half seconds, whatever factor an old file has. Typed factors are stored with two decimals. The field shows the length without the export's still last frame (`video.endHold`) and says so.

### Bars and marks

- **Marks** (`view/timelineMarks.ts`, data shared by desktop and phone) are Material icons (`view/icons.ts`, Apache-2.0) with `data-kind`: `move`, `hold`, `zoom`, `circle`, `follow`, `wait`, `points`, `event`; on the bar `pause` and `clockwait`. Waits on the way are a low band on the bar.
- **Keyboard:** each band is one tab stop; ← → move between marks, Enter opens one.
- **Desktop:** hover names a mark at once; a click opens a popover with **Edit** (opens the leg, its drawer tab and the mark's own card; a follow switch opens the Video tab) and **Watch** (plays the video from that moment, `WATCH_EVENT` in `controller/player.ts`).
- **Phones:** a header line with the total and the key, labels by free width (emoji, number, seconds), and one detail line under the bar with ‹ › Edit Watch (44 px). Marks closer than 22 px become a "+n" pill.
- **The key** (ⓘ) lists only the marks the trip has.

- **Section bands:** with sections, the journey bar (on the team the sections follow) has a row of named bands above the camera lane, one per section ("2 · Alps", or "Section 2" without a name), as long as its legs (`sectionBands` in `view/timelineBar.ts`). The tooltip says "(title card)" for a titled section.
