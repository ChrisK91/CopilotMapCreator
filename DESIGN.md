# Design

How the editor looks and reads, and why. The tokens live at the top of `styles.css`; **`design.html`** (open `/design.html` in `npm run dev` or on the site) shows every token and control in light and dark. The `design` browser suite (`tests/e2e`) checks the rules marked ✔ below.

The video is styled elsewhere (`view/overlay.ts`, `view/mapStyle.ts`, `view/marker.ts`). This file is about the editor around it.

## Target group

This app is intended for users, that want to display routes on a map. This might be someone wanting to show their holiday trip on a WhatsApp-status or Instagram-Reel (an "amateur" user). Or it could be someone wanting to create a personal video in an external software. This person might want short sections to show a route taken, or a hike or cycling trip ("intermediate" user). An "expert" user might want to show multiple persons traveling at the same time. Their route on a map is animated with respect to their real travel times. Events and photos might be needed on the map as sort of "announcement". An expert could even create intricate graphics and animations for a game show using this software.

The features are on a spectrum - the base functionality is used by everyone (map - routing - export), while advanced features are used by more advanced users.

While an amateur might use this app on a phone, an expert is more likely to use it on a PC with a larger screen.

## Principles

1. **The video is the product.** The editor is a workbench for it. Things that end up in the video (markers, leg colours, the frame) look in the editor exactly as they will in the video, and only one module decides each look (for markers, `view/marker.ts`).
2. **Simple first, everything findable.** The default view is what a holiday maker needs. Anything else sits one tap away in a disclosure, the ⋯ menu, a leg's "All settings" drawer or a dialog. The drawer has a tab each for Look, Camera, Timing and Teams; opening it moves the focus to its tab. In the Video tab, format, text, on-screen options and pace stay in view; "Fine-tuning" folds away Camera, Opening & ending, Route & photos and Timing. A folded section **always shows its current value** (`summary-value`), so nothing hides behind a closed row.
3. **One thing open, one main action.** Only one stop or leg row is open at a time, and one card (move, detour, wait) in a leg. At most one primary (accent) button is in view: *Preview & export*, *Add* in the search, *Export* in the preview.
4. **Automatic until touched.** Values start automatic ("auto"). A value set by hand is marked ✎ (a leg's duration also on the timeline) and gets ↺ to make it automatic again. The pace factor scales only automatic durations. Per-leg settings (camera, zoom, overlap …) take the video's value ("Video (…)"), and a leg can override them.
5. **Say what happened, where it happened.** A routing failure is flagged on the leg row, in the trip check and in the status line, not only as a colour. Anything destructive offers Undo in the status line.
6. **Phones are first-class.** The map stays above a sheet; the main actions are 44 px; the preview is full screen, with the timeline as its position slider and − and + for what is tapped on it. Nothing may scroll sideways.

## Look

The editor is bold and editorial: warm paper, ink outlines, hard offset shadows, condensed uppercase labels and monospaced numbers. It sits around the map like a game-show scoreboard around the screen. The map and the player stay the stars: the editor uses one accent colour and otherwise ink on paper.

## Tokens

✔ Outside the token block, every colour and font size is a token. ✔ Every `var(--token)` used is defined. ✔ The two dark blocks (system dark and the ⋯ menu's "Dark") are identical.

### Colour

Leg, team and pin colours come from the project (`--leg-color`, `--team-color`, `--pin-color`) and are set inline by the views. A selected mode button, an open leg and a timeline bar take the leg's own colour, so the editor and the map agree.

**Dark appearance** changes the surface and text tokens only. The accent stays, and `--accent-dark` becomes a lighter orange so it reads on dark cards. Things over the map stay light in both appearances, like the map's own labels.

**Contrast** ✔ (WCAG AA, light and dark): body text 4.5:1, bold labels of 14 px and up on a filled button 3:1. Today white on the accent is 3.7:1: fine for the bold primary button, too low for normal-weight text, so never put plain text on `--accent`. If the accent changes, keep it at 3:1 or more against white.

### Type

Archivo for words, with `font-stretch` 75–85 % and uppercase for labels and headings. IBM Plex Mono (500) for numbers, times, codes and the zoom readout, so digits don't jump.

Weights: 500 for body and mono, 700 for controls, 800 for titles and labels, 900 for the logo. Labels (`h2`, `.field-label`, `h3`) are uppercase with 0.04–0.08 em letter spacing.

### Shape, elevation, motion

- **Radius:** `--radius-sm` 6 px (inline inputs, swatches, kbd), `--radius-md` 8 px (fields, list buttons, menu items), `--radius-lg` 10 px (leg rows, mode buttons, tips), `--radius` 12 px (cards, panels, menus, dialogs), `--radius-sheet` 18 px (phone sheet), `--radius-pill` (buttons, chips, segmented controls). Bars of 2–6 px keep radii of half their height.
- **Outlines:** `--border` 2 px in ink for strong outlines (stops, buttons, panels, menus); `--border-soft` 1.5 px in line or field-line for fields and quiet containers.
- **Elevation:** hard offset shadows in ink. `--shadow-pick` for the chosen card in a group, `--shadow-pop` for menus, popovers and search results, `--shadow-dialog` for dialogs. A 2 px bottom "lift" in the item's own colour marks a selected chip, mode or open row. Soft shadows (`--shadow-map*`) only for things that float over the map.
- **Motion:** `--quick` (0.15 s) for hover, open and close; `--settle` (0.2 s) for the phone sheet. Everything respects `prefers-reduced-motion`. Spinners slow down instead of stopping.

### Spacing

A 2 px rhythm with 4 px steps for most gaps: 4–8 px inside a control group, 10–14 px inside a card, 18–22 px between sections. Panels have 14–18 px side padding (14 px on phones).

## Controls: which one when

| Need | Use | Not |
|---|---|---|
| The main action | `.button.button-primary` (one in view) | Several accent buttons |
| A tool that toggles | `.button.button-light` with `aria-pressed` | A checkbox |
| A quiet action in a bar | `.button-ghost` | A link |
| An action inside a sentence | `.link-button` (e.g. Undo) | A button |
| An icon-only action | `.icon-button` with `aria-label` and `title`, a Material icon from `view/icons.ts` | A bare glyph or an emoji |
| Delete something (a row, a detour, a photo) | The trash icon (`removeButton`), its `aria-label` saying what ("Remove camera detour 1") | × (that is for close and dismiss) |
| On/off that applies at once | `.switch`: a checkbox drawn as a toggle (`appearance: none`, a 34 × 20 px track and a knob; off a `--line` track with a `--muted` knob, on an `--ink` track with a `--card` knob; disabled at half strength), labelled with what is on; 44 px tall on phones. Every `.switch` looks like this; a checkbox that picks items from a list (the photo review's stops, the Style tab's layers) stays a plain checkbox | A two-option segmented control |
| 2–4 short options, all worth seeing | `.segmented` (`.segmented-small` in menus and the leg drawer: `segmented()` in `view/dom.ts`, short words with the full sentence as `title`) | A select |
| More options, or long names | `select` | A long segmented control |
| How something speeds up and slows down (a motion curve) | The curve chip (`view/curvePicker.ts`): the curve's shape and name on a `.button-small`; it opens a menu of the six curves, each with its shape, a one-line description and a dot that runs along it. Where a value can be inherited, the first item is "Video (Smooth)" and an own value shows ✎ (see the next row for selects) | A select of names |
| A leg setting that can come from the video (view, flowing, moving on, marker shape, teams overlap, angle, zoom) | A segmented control or select whose first option is the video's value, written "Video (…)"; the zoom is a stepper on the video's value with "Video (…)" beside it, and touching it makes it the leg's own. While the leg takes the video's, it reads **muted and dashed**; its own value reads plain and puts a dot on its drawer tab (`.is-own`). The way back is a **↺** (select, zoom) or the first choice itself (segmented) | A "Set its own" button, or a separate "inherit" switch |
| A choice best shown as a picture | Choice cards (`.formats`, `.style-card`) | Text-only options |
| A one-click preset that sets several values | `.preset-button` cards (name and a short line) with `aria-pressed` on the one that matches | A select that hides what it sets |
| A number | `stepper()`: − [value unit] +, the unit inside the number's box (`.sfield`), right after the digits (the number is as wide as what it shows; the box keeps its width, so − and + don't move); words about the value ("auto", "per trip hour") sit after it | A bare number field, a unit outside the box |
| A travel mode | `.mode` buttons, coloured with the leg | A select |
| What a closed row's item has (pause, detours, moves …) | Small `.leg-pill` chips with an icon and a number or a word, at most three (the last "+n"), `aria-hidden`, with one `.sr-only` sentence for screen readers | Buttons inside the row, glyphs without a number |
| A thing in a leg's list with settings of its own (a camera move, a detour, a wait) | A one-line card (`itemCard`): icon, its name and place, what it does, a chevron; it opens its editor, one at a time, with a play icon beside it that shows it in the video. The editor is label \| control rows (`cardRow`; a phone's card: `.phone-row`) with the uppercase labels in one column; a value that can be off has its switch there (`cardSwitch`) | A fold that holds every item's controls at once |
| Extras | `details.more-section` with `summary-value` (a value too long for the title's line goes whole to the line under it, broken only between its "·" parts, never cut with "…") | A new tab |

Heights line up: small controls are 34 px (`.button-small`, steppers), normal controls 40 px, main actions 44 px. On phones every main tap target is at least 44 px.

## Icons

One icon, one meaning, from Material Icons (outlined) in `view/icons.ts`, in the text colour. A control icon sits beside its words, or alone in an `.icon-button` with an `aria-label`. Emoji are content: travel modes, markers, flags and what people type, never a control. × closes or dismisses; the trash can deletes.

## Feedback

- **Status line** (under the search): short, past tense ("Removed Prague."), with Undo after anything destructive. Empty when there is nothing to say.
- **Busy:** the chip over the map (`.map-busy`) while a server works, and a spinner hint on the leg (`.leg-flag.is-busy`).
- **Problems:** a `.hint-warn` where it happened, a `.leg-flag.is-warn` on the row, and an item in the trip check (`.trip-check.is-warn`) that jumps to it. When one change clearly fixes it, the warning ends with that change as a one-tap `.link-button` ("Stay 2 s", "Pause 4.5 s"); when there are several ways, it names them in words.
- **How-to text is visible:** a step a control needs first ("Move the map there first") is a hint under it, not only its `title` (phones show no tooltips).
- **Tips** (`.tip`): one at a time, shown once, dismissed for good; doing what it says also dismisses it.

## Writing

- English, plain and short. Sentence case for everything except labels, which CSS uppercases.
- Name things the way people talk about trips: *stop*, *leg*, *pause*, *team*, *marker*, *the whole trip*. Avoid *waypoint*, *segment*, *keyframe* in the UI.
- A hint explains the control above it in one or two sentences and says what happens, not how it works inside.
- At most one standing hint per tab of the leg drawer; what belongs to one control goes in its words or `title`.
- A hint shows only when it applies: one line for the chosen option of a select or segmented control (not every option at once), a warning only while its condition is true (Map credits off, a phone above 720p), nothing when a pressed preset card already says it.
- A number shows its unit ("2 s", "40 %", "1.5 ×", "45°"), with a space except for degrees. Refer to a control by its words ("Add at … under the map"), never by a glyph alone.
- Buttons say what they do (*Add 3 stops*, *Export part 2*), not *OK* or *Submit*.
- Free community services are named as such ("community server"); never promise availability.
- A little cheek is welcome in the tagline and empty states, never in errors.

## Accessibility

- Everything works with the keyboard; the focus ring is `--focus`, 3 px, never removed.
- Icon buttons have `aria-label`; radio-like groups have `role="radiogroup"` and an `aria-label`; menus use `role="menu"` and `menuitem`.
- Never colour alone: warnings also have text or an icon.
- Text contrast as above ✔. Respect `prefers-reduced-motion`.

## Phone layout

- All phone layout sits in one `@media (max-width: 760px)` block ("Phones: map above a sheet"). Small phone tweaks of a single component sit next to that component.
- The layout container uses `overflow: clip`, the top bar sits above the sheet (z-index 20), and the preview is fixed full screen. See docs/pitfalls.md (UI) for why.

## Changing the design

1. Change or add a token in the block at the top of `styles.css` (and in both dark blocks if it changes in dark).
2. Use only tokens in rules. A new colour that is not a token fails the `design` suite.
3. Add new controls to `design.html` so they can be checked in light and dark.
4. Run `E2E_SCREENS=1 npm run test:browser -- design screens` and look at the screenshots in `test-results/` (desktop and phone, light and dark).
