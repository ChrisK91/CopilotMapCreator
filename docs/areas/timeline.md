# Timeline

The dock under the picture (play, time, *Map | Video*) and the timeline in it (`view/timelineBar.ts`, `view/timelineMarks.ts`, `model/playhead.ts`, `view/playhead.ts`, `controller/player.ts`, `view/icons.ts`): the play head, bars, the camera lane, the strip, marks, popovers and the phone detail line. Waits, detours and moves describe their own marks in camera-moves.md and camera-detours.md.

## Requirements

- The bar is the **whole video**, opening and ending included, in both timing modes: a click anywhere on it is that moment of the video. With the trip clock its labels are times of day and a skipped quiet stretch is a narrow break.
- A **play head** shows the moment. Click or drag on the bar to move it (computers); a click on a leg also opens the leg.
- ***Map | Video*** (computers): the video plays in place of the map, next to an editor that still works; an edit or undo shows in it at once. *Preview & export* and Play (also Space) switch to the video and play from the play head. The play head and the open leg survive switching. Esc goes back to the map.
- With the map showing, a **ring** on the route marks where the active team's marker is at the play head (not at 0:00).
- **Phones:** the preview is full screen, and the bar is its position slider: 44 px tall, tap or drag anywhere on it. Under the map the timeline is for looking and tapping, without a play head.
- A bar per team shows the marker's journey: legs, pauses and waits on the way; stripes mean the marker stands still.
- Above the active team's bar, a **camera lane** (only when it has something) shows camera moves, camera detours and follow switches; under it, a **strip** shows waits, points and events.
- Each mark can be opened to **Edit** it (opens where it is set) or **Watch** it (plays the video from that moment).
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

### Bars and marks

- **Marks** (`view/timelineMarks.ts`, data shared by desktop and phone) are Material icons (`view/icons.ts`, Apache-2.0) with `data-kind`: `move`, `hold`, `zoom`, `circle`, `follow`, `wait`, `points`, `event`; on the bar `pause` and `clockwait`. Waits on the way are a low band on the bar.
- **Keyboard:** each band is one tab stop; ← → move between marks, Enter opens one.
- **Desktop:** hover names a mark at once; a click opens a popover with **Edit** (opens the leg, its drawer tab and the mark's own card; a follow switch opens the Video tab) and **Watch** (plays the video from that moment, `WATCH_EVENT` in `controller/player.ts`).
- **Phones:** a header line with the total and the key, labels by free width (emoji, number, seconds), and one detail line under the bar with ‹ › Edit Watch (44 px). Marks closer than 22 px become a "+n" pill.
- **The key** (ⓘ) lists only the marks the trip has.

- **Section bands:** with sections, the journey bar (on the team the sections follow) has a row of named bands above the camera lane, one per section ("2 · Alps", or "Section 2" without a name), as long as its legs (`sectionBands` in `view/timelineBar.ts`). The tooltip says "(title card)" for a titled section.
