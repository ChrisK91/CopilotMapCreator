# Plan: UI batch C (the Moment bar, step badges, ⋯ menu)

Branch `ui-batch-c` (cut from `ui-improvements`). A **new PR**, separate from #26, because the changes are high risk. Owner approved the design and the mocks; the design note with measurements, risks and the tests that read each string is `ui-batch-c/DESIGN-NOTE.md`. Mocks (BEFORE grey, AFTER green) are in `ui-batch-c/*.jpg`.

Rules: read `CLAUDE.md`, `DESIGN.md`, the area docs and the UI section of `docs/pitfalls.md` first. One commit per step, pushed after each commit, with `npm run build` clean and the touched suites passing. Before/after screenshots for every visual step (desktop 1440×900, phone 390×844, same state; "before" from the previous commit's build). A new check per change that fails without it. Keep test runs short (`--only`, `timeout`).

## Decisions (owner)
- The preview's "Move" button is renamed **"Moment"**: icon `more_time` (add to `view/icons.ts`, update the icon list in ARCHITECTURE.md), aria-label "This moment", tooltip "This moment: add or change a camera move, detour, wait, follow switch or points here (M)", key M stays, outlined while its bar is open, the bar's heading shows the live time ("At 0:04.0 · Team Red · leg 1 · 50 %"). Camera-move items stay titled "Move 1 · leg 1".
- The hints that say "with Move in the preview" say "Moment" (index.html `#points-hint`, `src/view/itinerary.ts` ~536 and ~690, `src/view/stopsField.ts` ~308, docs).
- Skipped: the timeline legend (the ⓘ key already says it); merging the two follow selects; a floating status message; icons on menu items.
- C8c (every switch drawn as a toggle) is **approved** by the owner: built after C8b, before the full run.

## Steps (tick when committed and pushed)
- [x] **C7a** Rename Move to Moment: icon, aria-label, tooltip, pressed outline, hint texts, docs. Low risk. Suites: creator_camera, creator_detours, screens.
- [x] **C7b** Bar heading with the live time, one reason line for unavailable kinds. Keep the phrases tests read ("only just set off", "not during the opening or ending"). Medium. Suites: creator_camera, creator_waits, creator_detours, creator_circle, teams.
- [x] **C7c** Icon-and-word buttons (Camera move, Wait 2 s, Hold view, Zoom in, Circle, From here ▾, Points), unavailable ones hidden, Points row opens on tap, "From here" select. Keep the classes `.wait-add`, `.stop-hold`, `.stop-zoom`, `.stop-orbit`. Medium-high. Suites: creator_camera, creator_waits, creator_detours, creator_circle, teams, phone.
- [x] **C7d** The card for the item at this moment (keeps `.stop-panel`), 44 px controls on phones, a phone check that the video keeps at least 40 % of the height with the bar open, a screens shot with the bar open. Medium. Suites: phone, creator_detours, creator_circle, screens, design.
- [x] **C8a** Step badges on the tabs; the guide row goes. Use `data-guide-step`, not `button[data-step]` (the stepper listener in `controller/chrome.ts` picks that up). Narrow-phone fallback (below 370 px only the current step keeps its number). Update the features tests (~1635–1646). Medium. Suites: features, editor, phone, screens, design.
- [x] **C8b** ⋯ menu groups (Trip, Extras, Appearance, Keyboard shortcuts), a "Steps to a video" switch replacing the guide item and its ×, Material icons for undo, redo and ⋯. Low-medium. Suites: solo, teams, features, editor, phone, screens.
- [x] **C8c** Every `.switch` drawn as a toggle (track and knob, `appearance: none`, same DOM and keyboard), light and dark; design.html and DESIGN.md updated. Only real `.switch` controls; plain checkboxes stay. Keep focus rings, disabled states, 44 px on phones. Suites: design, screens, solo, teams, editor, phone, features.
- [x] **Last:** full run 369/369 passing (27 suites, 334 s); CLAUDE.md figures and status updated. The PR (#27, draft) was opened by the coordinator; its description is theirs to write.
  Originally: one full run, docs updated (CLAUDE.md figures, docs/areas, DESIGN.md), PR description drafted (do not create the PR unless the owner asks).

## Test strings that change in C7c (tests/e2e/e2e.py)
"＋ Add a camera move here" -> "Camera move"; `.wait-add` "＋ Stop the marker here for" -> "Wait 2 s"; `.stop-zoom is_enabled()` while every team is in view -> not present; "Follow from here" -> "From here"; "Give points here" only after tapping Points. Kept ids: `#move-bar`, `#move-button`, `#teams-switch`, `#photos-switch`, `#undo-button`, `#redo-button` and the menu items.
