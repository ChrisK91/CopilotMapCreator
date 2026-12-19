# UI batch C: design note (items 7, 8, 9)

Branch `ui-batch-c` (from `ui-improvements` b7b1260). Design and mocks only: nothing in `src/`, `tests/` or the docs was changed.

**How it was measured:** the real app was built with `npm run build`. Playwright (python3 -I, /opt/pw-browsers/chromium, the e2e harness `tests/e2e/e2e.py`: `new_page`, `load_project`, `stage_idle`) loaded it. The trip is the team race demo with points on, fixed 6 s legs, a 3 s pause after Team Red's first leg, Free 3D, and a 1 s opening and ending (`out/state-race.json`). Viewports: desktop 1440×900 and phone 390×844 (dpr 2).

**How the mocks were made:** each "after" is the *same page in the same state*, with the proposed DOM and CSS put into the running app (the real stepper nodes moved into the new layout). It is not a drawing, so sizes, fonts and tokens are the real ones. The mock CSS uses only tokens. Scripts: `before7.py`, `before89.py`, `mock7.py`, `mock8.py`, `compose.py`, `common.py`; raw shots and measurements are in `out/`.

**Overflow check:** every mock ran a check for sideways overflow (any element in the bar, menu or tabs past the viewport, any clipped scroller, page `scrollWidth`). It came back empty for every mock (`out/mock7.json`, `out/mock8.json`). On phones every control in the new bar is at least 44 px (`small: []`).

---

## 7. The "Moment" bar (today `#move-bar`, `drawMove()` in `src/controller/player.ts`)

### What exists now (measured)
| | bar height | video height | rows |
|---|---|---|---|
| Desktop, nothing here (travelling, every team in view) | 256 px | 443 px | 13 text/control rows in 5 groups |
| Desktop, opening | 174 px | 525 px | 5 near-identical "not here" sentences |
| Desktop, inside a circle detour | 258 px | 441 px | |
| **Phone, nothing here** | **449 px** | **125 px** | 18 |
| Phone, opening | 315 px | 259 px | |
| **Phone, inside a circle detour** | **450–591 px** | **124 px, or 0 px once the bar is scrolled to** | 22 |

- There are five groups, each on its own line: Move, Wait, Camera detour, Follow, Points. Each group has its own sentence. Three of them say the same "not here" in different words: "This is the opening: … camera move." / "… to add a wait." / "Camera detours start while …" / "Not during the opening or ending …".
- "Zoom in for a moment" and "Circle this stop" are shown **disabled**, and only their `title` says why. Phones show no tooltips, so phones never see the reason. (The inline line "Zooming in needs the camera on one team." partly covers it.)
- Every button in the bar is 34 px on phones (`.button-small`), against DESIGN.md's 44 px. The detour's trash is 32 px.
- The add buttons use a "＋" glyph ("＋ Add a camera move here", "＋ Stop Team Red here for", "＋ Give points here"). DESIGN.md says controls use Material icons, never glyphs.
- The wait's add button comes *before* the stepper that sets its length.
- The tool's button is "Move" (movie_creation) with aria-label "Camera move". The bar does five things.
- On a phone, the bar pushes the video to a 125 px strip. Inside a detour, the video scrolls out of view entirely. You can't see the moment you are editing. **This is the main real problem.**

### What changes
1. **The button.** It is renamed **Moment** and gets the icon **`more_time`** (a clock with a +, "add something at this time"; Material outlined, Apache-2.0). It is a new entry in `view/icons.ts`. Its `aria-label` is "This moment". Its `title` is "This moment: add or change a camera move, detour, wait, follow switch or points here (M)". It shows a 2 px outline while its bar is open, like In/out's pressed state (`[aria-expanded=true]`), because the button is icon-only below 1115 px. Key M stays.
   - Why `more_time` and not `add_circle`: `add_circle` says only "add". It would also clash with the steppers' `add`, and the bar changes things too. `schedule` is already the trip clock's wait. `more_time` reads as "something at a time" and is unused.
2. **The heading.** It is one line, "**At 0:04.0** · Team Red · leg 1 · 50 %". The time is mono and bold, from `exact()` like "Switch at 0:12.0". Tenths are there because frame steps move in 1/30 s. The context after it is in `--stage-muted`. Other headings: "Opening", "Ending", "Team Red · waits at Salzburg Hbf". It updates on every `drawMove()`, as the bar does now.
3. **One row of icon + word buttons**, one per kind, using the timeline's icons (one icon, one meaning):
   - `videocam` **Camera move**: adds at once and keeps the zoom, as today.
   - `hourglass_empty` **Wait 2 s**: adds at once. The length is the last one used. Once added, the bar is inside the wait, and its stepper changes the length (that exists today). This drops the stepper that came before the button.
   - `alt_route` **Hold view**, `zoom_in` **Zoom in**, `360` **Circle**: the three camera detours.
   - `visibility` **From here** [Everyone ▾]: the follow switch. It is a labelled select chip, called "From here" so it isn't confused with the transport bar's "Follow: …" select, which sets the start.
   - `emoji_events` **Points**: `aria-expanded`. It opens today's points row (team, − 1 +, Why, Give points) under the buttons, so that row only takes room when it is wanted.
   - Sentences move to `title`, and the "＋" glyphs go.
4. **Unavailable kinds are hidden**, not disabled. **One reason line** (`.moment-why`, `info` icon, `role=status`) names them all:
   - "Zoom in needs one team in view: choose it in Follow. Circle only while the marker waits at a stop."
   - In a pause: "Camera move and Wait: Team Red is stopping here. Move to where it travels."
   - In the opening or ending, everything but From here is hidden: "The opening: move to where a marker travels to add a camera move, wait, detour or points."
   - While playing, the whole bar is the one existing line: "Pause to add a camera move, wait, detour, follow switch or points here."
   - The reasons come from the existing `moveSpot` / `waitSpot` / `stopSpot` `reason` strings and `followsOne`. Only the joining is new. Where two kinds share one reason (`travelSpot`), it is said once.
5. **The item at this moment** (a camera move, a wait, a detour, a switch, an award) is edited in **one card** (`.moment-item`) above the buttons:
   - The title line names the item ("Camera detour 1 · leg 1 · circles the stop"; camera moves stay "Move 1 · leg 1"), with the trash at its end. Then the label + stepper pairs.
   - On a phone the pairs line up in a 64 px label column, like the leg fold's 88 px column.
   - The notes stay (`capNote`, `orbitBackText`, flat video).
   - Steppers keep the unit inside the field, in the dark bar colours (`.move-bar .sfield`, done in batch B).
6. **Phone sizes:** buttons, the select and the trash are 44 px. The buttons wrap as wholes (`flex: 1 1 auto`). From here and Points share a row.

Result:

| | bar height | video height |
|---|---|---|
| Desktop, nothing here | 256 → **106 px** | 443 → **593 px** |
| Desktop, detour | 258 → **210 px** | |
| Phone, nothing here | 449 → **181 px** | 125 → **393 px** |
| Phone, opening | 315 → **129 px** | |
| Phone, detour | 450 → **347 px** | 124 → **227 px** |

Nothing is clipped and nothing scrolls sideways.

### Why it is REAL
- Phones lose the video they are editing (measured 125 px, and 0 px when scrolled).
- The disabled buttons explain themselves only in tooltips, which phones never show (a DESIGN.md Feedback rule).
- Phone tap targets are 34 px.
- Controls use the "＋" glyph.
- The same "not here" is said four times.
- The button's name and aria-label say "Move"/"Camera move" for a bar that does five things.

Nothing else changes: same functions, same undo steps, same detour pairs and notes, same presets, and the steppers are untouched.

### Risks
- `drawMove()` rebuilds the bar on every pause and scrub. Keep that, but **don't rebuild while a stepper is in use** (today's detour `edit()` already avoids it). The Points row's open state must survive a rebuild (a module variable, like `pointsTeam`).
- **Wait without a pre-set length:** someone who wants 5 s taps "Wait 2 s", then + six times. It is mitigated because the button remembers the last length ("Wait 5 s" next time). Tests read `.wait-add` and its exact text.
- **Hiding instead of disabling** changes what tests count: `.stop-orbit` count 0 while travelling stays true, but `.stop-zoom` `is_enabled()` with everyone in view becomes "not present".
- The reason line must stay **one** line's worth on phones. Two short sentences wrap to two lines at 390 px (measured); if it gets longer, cap it at the most useful reason.
- `exact()` time in the heading: frame steps change it, and so does a `show()` after an edit (fine, it is drawn by `drawMove`).
- The hint texts that name the tool move with it:
  - `index.html` `#points-hint` "with Move in the preview" → "with Moment in the preview"
  - `src/view/itinerary.ts:536` (points) and `:690` ("In the preview, Move adds one where you are")
  - `src/view/stopsField.ts:308` "Hold the camera here" → "Hold view"
  - the comment at `itinerary.ts:497`
  - docs: camera-moves.md (Move, key M), camera-detours.md (button names), export.md (tools list, `movie_creation`), ARCHITECTURE.md's icon list (Move = movie_creation), CLAUDE.md section 3 ("preview **Move**, key M")
  - DESIGN.md's example "Move in the preview"

### Tests that read the affected strings or ids (`tests/e2e/e2e.py`)
- `#move-bar`, `#move-button` everywhere (ids kept, so most stay). PLAYER_BAR_FITS and "Preview bar: one line at 1440 px" also cover the button.
- creator_camera 2585–2609: `get_by_role("button", name="＋ Add a camera move here")`, "leg 1 at", "Move 1", `Less Zoom of move 1`, `Remove move 1` → name "Camera move"; the heading text changes.
- creator_waits 2716–2769: "only just set off" in the bar text (the reason line keeps the words), `.wait-add` and `inner_text() == "＋ Stop the marker here for"` → "Wait 2 s", "Too close", "Wait 1 ·".
- creator_detours 2806–2858: "not during the opening or ending" (the joined line must keep this phrase, or the test changes), `.stop-hold`, `.stop-zoom` `is_enabled`, glyph check (no glyphs: still true), `#move-button svg.icon` count 1 (still true), "zooms in by 2", "Camera detour".
- phone 3055–3070: `.stop-panel` (keep the class on the card), PLAYER_BAR_FITS, SAME_LINE Stays/Back in/Turns, "Camera detour 1 ·", the stepper units and words "clockwise (the map turns anticlockwise)".
- creator_circle 3101–3292: `.stop-orbit` (count 0 while travelling, then enabled), "pushes in instead of circling".
- teams 3508–3516: "Follow from here" in the bar text → "From here".
- teams 3685–3698: "Give points here" → after tapping Points, "Give points" stays the row's button.
- The screens suite takes no screenshot with the bar open; add one.

---

## 8. Chrome: step badges on the tabs, `#status`, the ⋯ menu

### What exists now (measured)
- **Guide row** (`#guide`, `controller/guide.ts`) under the tabs: Places · Look · Format · Export plus ×. It is 49 px on desktop and phone.
  - It names the three tabs a second time with different words: Look = Map style, Format = Video, and Export = the Preview button.
  - On a phone the steps that aren't current are bare numbers (the titles are visually hidden).
  - Done steps use the glyph "✓".
- **Status line** `#status`: already between the guide and the panels, 48 px with two lines. It is kept as is.
- **⋯ menu** (`index.html` 27–50):
  - An unlabelled run of seven items (New trip … Keyboard shortcuts … "Show the steps to a video").
  - Then FEATURES, with plain 18 px checkboxes and a paragraph under each (one is rewritten by `chrome.ts:68`).
  - Then APPEARANCE, then a three-line footer.
  - 636 px tall on desktop, 674 px on a phone (of 844).
  - "Show the steps to a video" does nothing visible while the steps already show.
- Undo, redo and ⋯ are the glyphs ↶ ↷ ⋯. DESIGN.md: "an icon-only action: `.icon-button` with a Material icon, not a bare glyph".

### What changes
1. **The steps go on the tabs.** The guide row is removed (49 px back, on phones too).
   - Each tab gets a round badge before its label: ✓ done (ink, Material `check`), the current step's number in accent, the others outlined.
   - Step 4 (Export) is a small outlined "4" badge on the Preview button's corner: desktop "Preview & export", and the phone's round ▶.
   - The state logic in `guide.ts` stays exactly as is (look / format / exported / hidden; Look and Format are ticked on leaving the tab). Only `draw()` writes badges instead of a row.
   - The badges are `aria-hidden`; each tab gets a `.sr-only` " · step 2 of 4, next" (or "done").
   - They are gone once the first video is exported, or when switched off.
   - Phone measurement: "Map style" with its badge is 114 of 120 px, nothing clipped. On phones the badge is 16 px with a 5 px gap.
2. **⋯ menu, grouped:**
   - **TRIP**: New trip, Open file…, Save as file, Share a link (phone), History & versions…, Trip from photos….
   - **EXTRAS**: three switches, each with a bold name and one muted line inside its label:
     - Teams, "Several markers racing" (the disabled case keeps its text: "This trip has several teams: delete the extras to switch this off")
     - Arrival photos, "A photo at each stop"
     - **Steps to a video**, "Numbers on the tabs until your first video". It replaces both the menu item and the guide's ×.
   - **APPEARANCE**: Auto / Light / Dark.
   - Then Keyboard shortcuts ? (desktop only; phones have no keys).
   - Footer: "Kept in this browser. Save a file to keep it safe."
   - Thin dividers between groups.
   - Height 636 → 619 px on desktop, 674 → 600 px on a phone, 260 px wide, no inner scroll.
3. **Real switches:** the switches are drawn as a track and a knob (a checkbox with `appearance: none`, same DOM, same keyboard and `check()` behaviour). Off is `--line` with a `--muted` knob; on is `--ink` with a `--card` knob. Checked in light and dark (`c-8menu-*-dark.png`).
   - This is the shared `.switch` control, so it changes **every** `.switch` in the app (Video tab, Parts and others), not only the menu. A toggle only in the menu would give two looks for one control (DESIGN.md: one control per need).
   - It is a separate, optional step (8c), and design.html shows it.
4. Undo, redo and ⋯ get Material `undo`, `redo` and `more_horiz` (already in icons.ts) instead of glyphs. The guide's "✓" becomes `check`.

### Why it is REAL
- The guide duplicates the tabs under other names and costs a row on the phone sheet (UI-REVIEW C20).
- "Show the steps to a video" is a menu item that does nothing visible (C21).
- The menu has no groups and a paragraph under each switch (C22, C23).
- The glyph buttons break DESIGN.md's icon rule.

### Risks
- **Narrow phones:** at 360 px the tabs are about 107 px and "Map style" + badge (~101 px) has almost no room. Below 370 px, show only the current step's badge (done and next become a 6 px dot) and check it with a `--only phone` test at 360 px.
- **The `button[data-step]` listener in `chrome.ts` (stepper − / +):** the guide's buttons carry `data-step="places"` today. The badges must not be buttons with `data-step` (use `data-guide-step` on the badge span), or the listener breaks.
- Tabs are `role=tab`. The badge must not change their accessible name order: put "Map style" first, then the sr-only step text.
- Finding the steps again: with the row gone, the hide control is in the ⋯ menu only. It stays findable (Extras), but a person who wants them gone for good has one more tap. They also go away by themselves after the first export, as today.
- The `.switch` restyle touches every switch. Visual only, but the `design` and `screens` suites must be looked at in light and dark.

### Tests (`tests/e2e/e2e.py`)
- features 1635–1646: `#guide .guide-step` with `data-step` and `is-done` → read the badges (`.tab-step[data-guide-step]`, `is-done`). The four-step logic is unchanged.
- solo 965–1023 and teams 353, 801, 1375: `#teams-switch`, `#photos-switch` `.check()` (ids kept; `check(force=True)` still works with `appearance: none`).
- Menu clicks `#menu summary`, `#new-project`, `#save-project`, `#history-item`: ids kept. `#guide-item` is removed (no test reads it; `editor.ts:654` does).
- `#undo-button` and `#redo-button`: ids kept.
- The `design` suite: new raw colours (none, tokens only) and the new `.switch` in design.html. Also the screens suite.

---

## 9. Timeline key wording ("Stripes = the marker stands still"): SKIPPED, already built

Measured: the timeline's ⓘ key (`keyRows`, `view/timelineBar.ts:350`) already opens with **"Stripes: the marker stands still — A pause at a stop, or a wait on the way"**, and lists only the marks the trip has, on desktop and phone (`c-9-before-*.png`). The timeline suite checks it (line 4127). A separate legend would repeat the key, so it is **not REAL**.

The only gap seen: the rows "Detour: zoom in for a moment", "Detour: circle the stop", "Camera follows another team from here", "Points given here" and "Event shown here" have no second line while the rest do. That is fine, because their titles say it all; no change.

---

## Skipped
- **9:** the legend is already in the ⓘ key.
- Moving Parts and In/out into More, the estimate pill, and the "Clip" rename: skipped as taste before (the plans).
- Merging the transport bar's "Follow: …" (start) with the bar's "From here" (D16): it touches the video's start setting and the switches model. Only the label was changed, so the two don't read alike. It can be a later item.
- A floating status toast (C1 alternative): `#status` already shows on every tab, so it is kept.
- Icons on ⋯ menu items: they would change things for their own sake.

---

## Implementation plan (ordered, each step committable on its own)

Run `npm run build` before each commit. Take before and after screenshots per CLAUDE.md, desktop 1440×900 and phone 390×844. The ⋯ menu and switches also need dark mode.

| # | Step | Risk | Files | e2e suites |
|---|---|---|---|---|
| C7a | **Rename Move → Moment**: icon `more_time` (add to icons.ts), `aria-label` "This moment", the new `title`, `wide-only` "Moment", pressed outline while open. Hints in index.html `#points-hint`, itinerary.ts 536/690/497, stopsField.ts 308. Docs and ARCHITECTURE icon list, CLAUDE.md section 3, DESIGN.md example. | Low | index.html, view/icons.ts, styles.css, itinerary.ts, stopsField.ts, docs | creator_camera, creator_detours (svg count), screens |
| C7b | **Heading + one reason line**: "At 0:04.0 · team · leg · %" from the spots. Join the blocked reasons into one `.moment-why` line (opening, ending, playing: one sentence). Keep the phrases tests read ("only just set off", "not during the opening or ending"). | Med | controller/player.ts (`drawMove`, `*Controls` return spots and reasons instead of DOM), styles.css | creator_camera, creator_waits, creator_detours, creator_circle, teams |
| C7c | **Icon + word buttons, unavailable hidden**: Camera move / Wait n s / Hold view / Zoom in / Circle / From here ▾ / Points (expands the existing points row). Remove the "＋" glyphs, keep `.wait-add`, `.stop-hold`, `.stop-zoom` and `.stop-orbit` as classes. Remember the last wait length. | Med-High (many test strings) | player.ts, styles.css | creator_camera, creator_waits, creator_detours, creator_circle, teams, phone |
| C7d | **The item card + phone sizes**: `.moment-item` (keeps `.stop-panel`, `.stop-title`, `.stop-pairs`) for detours, moves, waits, switches and awards. On phones: a 64 px label column, 44 px buttons, select, steppers and trash. Add a screens shot with the bar open (desktop and phone), and a check that the video keeps ≥ 40 % of the phone height with the bar open (fails today: 125/844). | Med | player.ts, styles.css, tests/e2e (screens and phone checks) | phone, creator_detours, creator_circle, screens, design |
| C8a | **Steps on the tabs**: `guide.ts` `draw()` writes `.tab-step` badges (Material `check`, `data-guide-step`, sr-only text) and the Preview button's "4". Remove the `#guide` row; the narrow-phone fallback below 370 px. Update features 1635–1646. | Med | controller/guide.ts, index.html, styles.css, view/icons.ts (`check`), tests | features, editor, phone, screens, design |
| C8b | **⋯ menu groups**: Trip / Extras / Appearance / shortcuts. One-line descriptions inside the switch labels (chrome.ts:68 text), the footer. "Steps to a video" switch (`guide.show()` / hide) replaces `#guide-item` and the ×. Undo, redo and ⋯ get Material icons. | Low-Med | index.html, controller/chrome.ts, editor.ts:654, guide.ts, styles.css | solo, teams, features, editor, phone, screens |
| C8c | *(optional, owner's taste)* **`.switch` drawn as a toggle** app-wide (`appearance: none` track and knob, tokens only), with design.html updated. | Low code, wide visual | styles.css, design.html, DESIGN.md | design, screens (all switches), solo, teams |
| C9 | none: skipped (already in the ⓘ key). | | | |

Order: C7a → C7b → C7c → C7d (each leaves the bar working), then C8a → C8b → C8c. Run the touched suites per step (`--only creator,teams,phone` for C7; `--only features,editor,solo,teams,phone,design,screens` for C8), and everything once before the PR.
