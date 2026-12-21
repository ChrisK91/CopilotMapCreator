# Timeline

The timeline under the editor map (`view/timelineBar.ts`, `view/timelineMarks.ts`, `view/icons.ts`): bars, the camera lane, the strip, marks, popovers and the phone detail line. Waits, detours and moves describe their own marks in camera-moves.md and camera-detours.md.

## Requirements

- A bar per team shows the marker's journey: legs, pauses and waits on the way; stripes mean the marker stands still.
- Above the active team's bar, a **camera lane** (only when it has something) shows camera moves, camera detours and follow switches; under it, a **strip** shows waits, points and events.
- Each mark can be opened to **Edit** it (opens where it is set) or **Watch** it (opens the preview at that moment).
- Works with the keyboard and on phones; a key (ⓘ) explains the marks the trip has.

## Design

- **Marks** (`view/timelineMarks.ts`, data shared by desktop and phone) are Material icons (`view/icons.ts`, Apache-2.0) with `data-kind`: `move`, `hold`, `zoom`, `circle`, `follow`, `wait`, `points`, `event`; on the bar `pause` and `clockwait`. Waits on the way are a low band on the bar.
- **Keyboard:** each band is one tab stop; ← → move between marks, Enter opens one.
- **Desktop:** hover names a mark at once; a click opens a popover with **Edit** (opens the leg, its drawer tab and the mark's own card; a follow switch opens the Video tab) and **Watch** (opens the preview at that moment, `WATCH_EVENT` in `controller/player.ts`).
- **Phones:** a header line with the total and the key, labels by free width (emoji, number, seconds), and one detail line under the bar with ‹ › Edit Watch (44 px). Marks closer than 22 px become a "+n" pill.
- **The key** (ⓘ) lists only the marks the trip has.

- **Section bands:** with sections, the journey bar (seconds mode, on the team the sections follow) has a row of named bands above the camera lane, one per section ("2 · Alps", or "Section 2" without a name), as long as its legs (`sectionBands` in `view/timelineBar.ts`). Clock mode shows none yet. The tooltip says "(title card)" for a titled section.
