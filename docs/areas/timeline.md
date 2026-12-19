# Timeline

The timeline under the editor map (`view/timelineBar.ts`, `view/timelineMarks.ts`, `view/icons.ts`): bars, the camera lane, the strip, marks, popovers and the phone detail line. Waits, detours and moves describe their own marks in camera-moves.md and camera-detours.md.

## Requirements

- **Timeline** (`view/timelineBar.ts`, marks from `view/timelineMarks.ts`): the bar is the marker's journey (legs, pauses, waits on the way as a low band; stripes = the marker stands still). Above the active team's bar a **camera lane** (only when it has something) holds camera moves, camera detours and follow switches; under it a **strip** holds waits, points and events. Marks are Material icons (`view/icons.ts`, Apache-2.0) with `data-kind` (`move`, `hold`, `zoom`, `circle`, `follow`, `wait`, `points`, `event`; bar: `pause`, `clockwait`); each band is one tab stop (← → between marks, Enter opens). Desktop: hover names a mark at once, a click opens a popover with **Edit** (opens the leg and the right fold; a follow switch opens the Video tab) and **Watch** (opens the preview at that moment, `WATCH_EVENT` in `controller/player.ts`). Phones: a header line with the total and the key, labels by free width (emoji, number, seconds), one detail line under the bar with ‹ › Edit Watch (44 px); marks closer than 22 px become a "+n" pill. The ⓘ key lists only the marks the trip has.
