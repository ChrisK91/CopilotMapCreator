# Browser tests (Python, being moved to TypeScript)

**The suites are moving to `tests/browser` (`@playwright/test`, `npm run test:browser`, see tests/browser/README.md).** `design` (now a unit test and `design.spec.ts`) and `review` (`review.spec.ts`) have moved; port a suite when you next change it, then delete it here. The fake servers exist in both languages until the last suite has moved.

Playwright (Python) tests against the built app, with fake local servers for vector tiles, routing (BRouter), Overpass, Nominatim (search and reverse lookups), adsbdb and terrarium elevation tiles. No real map service is contacted. They cover routing, rendering, camera steadiness, phone layouts and real MP4 exports.

```sh
npm run build
pip install -r tests/e2e/requirements.txt
python3 -m playwright install chromium   # or point to any Chrome/Chromium
python3 -I tests/e2e/e2e.py dist <path to chrome> /tmp/e2e-shots                 # everything, 4 suites at a time
python3 -I tests/e2e/e2e.py dist <path to chrome> /tmp/e2e-shots --only routing  # one or more suites
python3 -I tests/e2e/e2e.py dist <path to chrome> /tmp/e2e-shots --list          # what each suite covers
```

## Suites

Each suite starts from a fresh page and runs in its own browser process, so suites never depend on each other. The long areas are split into parts that run in parallel; a group name runs all its parts (`--only creator` runs `creator_camera`, `creator_waits`, `creator_detours`, `creator_circle` and `creator_export`; likewise `camera` and `shapes`). Run only the suites for the code you change, also before a commit; CI runs every suite on the pull request.

| Suite | Covers | Time alone |
|---|---|---|
| `search` | Empty start, search, lists, stations, flights, reorder, remove with undo | ~20 s |
| `routing` | Modes, rail snapping and splitting, request reuse, failures and retries | ~30 s |
| `editor` | Selection, map menu, shortcuts, leg details, undo, timeline, pictures, map styles, preview, still image, MP4 export, saving | ~60 s |
| `teams` | Request batching, share links, teams (split, ride along, meet, delete), autosave, dark mode | ~25 s |
| `clock` | Trip clock: estimates, waits, conflicts, leaving together, clock video export | ~60 s |
| `solo` | Solo demo: opening, ending, arrival photo, export in parts, pace, credits, GPX, old and invalid files, globe | ~60 s |
| `view3d` | 3D: tilted and free views, angles in the video, turning with the route, per-leg angles, smoothed camera heights on terrain, flight arcs | ~65 s |
| `fixes` | Auto pace marks, label languages, camera steps, parts without overviews | ~10 s |
| `marker` | The moving marker stays steady with the camera at high zoom, through the opening flight and leg changes | ~30 s |
| `camera_view` | Video camera: slider readouts, speed limit on fast legs, the opening's hold, start view, the still end, stop names clear of the marker, layer order | ~75 s |
| `camera_steady` | Every team in view with camera steps, tile levels fading in as the camera zooms, no wavering across a tile level on fast legs, damping, marker path, turning with the route | ~85 s |
| `camera_detours` | Camera detours frame by frame (fly to a view, zoom on the marker, Chase cam, parts) and circling a stop (turn, cap, way back, flat push-in, every team in view, cost) | ~130 s |
| `creator_camera` | For amateurs and creators: camera presets, zoom names, the marker dot and look-ahead in the frame guide, the out-of-frame warning, camera moves along a leg and from the preview, the waits fold | ~45 s |
| `creator_waits` | Waits along a leg: the marker stands still, captions, markers CSV, the trip clock, adding, editing and removing a wait from the preview | ~55 s |
| `creator_detours` | Camera detours from the preview's bar and in the leg list, control icons, steppers (unit inside, digits centred), the fold and bar on a phone | ~60 s |
| `creator_circle` | Circling a stop from the preview and the leg row, its notes and one-tap fix, the way back, notes of an open leg, the 3D mode | ~125 s |
| `creator_export` | Folded summaries, the trip check's length, 25 fps, high quality, green-screen video without text, in and out points, frame steps | ~30 s |
| `editing` | For video editors: follow switches (preview bar, Video tab, timeline), perspectives, timecode tracks, markers CSV, YouTube chapters, pictures at every arrival, text-only video on a key colour, points scoring, news from other teams (camera visits, notes, banner length) | ~55 s |
| `shapes_picker` | Marker shapes: the picker, where each shape stands on the map, a leg's own shape, the ring switch, the picture section | ~90 s |
| `shapes_tuning` | Arrow heading, pulsing Dot, shape per team, the marker's fine-tuning, perspective size, old files, "From this leg on" | ~60 s |
| `features` | Guided start, mini preview, history and versions, bend-point legs, the video camera, team extras | ~50 s |
| `timeline` | The timeline's marks: camera lane, strip, key, Edit and Watch, keyboard, phone detail line, clusters | ~20 s |
| `photos` | Trip from photos, in another time zone, and photos without location (Android) | ~10 s |
| `phone` | Phone layout: sheet, tabs, menu above the sheet, full-screen preview | ~15 s |
| `screens` | Screenshots for UX reviews: desktop and phone, light and dark, from the empty start to the team race. **On demand:** a run without `--only` skips it; run `--only screens` (in CI: start the workflow by hand and list `screens`) | ~40 s |

Rough guide: map, camera or export changes → `editor`, `solo`, `view3d`, `marker`, `camera`, `creator`, `editing`, `shapes`; itinerary and search → `search`, `routing`, `editor`; teams → `teams`, `review`, `clock`; layout and CSS → `design`, `phone`, `review` (and `screens` for a UX review).

## Notes

- Map fonts are served empty, so map text doesn't render, except in the stop-name check of `camera_view`: it serves `fonts/noto-sans-bold-0-255.pbf`, one glyph range of Noto Sans Bold as OpenFreeMap serves it (SIL Open Font License 1.1).

- `--jobs N` sets how many suites run at once (default: up to 4). The summary prints each suite's checks in order and the exit code is 1 if any check fails.
- Every suite ends with a check that the browser logged no errors. An exception inside a suite is reported as a failed check, and the other suites still run.
- Without a GPU, the browser runs with SwiftShader (`--use-angle=swiftshader`). 3D exports with terrain take about 0.9 s per frame there: slow, not hung.
- Routed legs are cached in the browser's IndexedDB: a test that counts routing requests needs a fresh browser context (each Playwright context has its own).
- A passing check prints only its name (a merged check also its step names); the detail is printed for a failure.
- Screenshots of each step go to the given folder.
- `photos/` and `photos-android/` are test photos with (and without) locations; `make_photos.py` made them.
- Never name a variable `box` in the test file: it shadows shapely's `box`.

## Writing tests

- **Run only the suites you touch** (`--only editor,view3d`, or a group such as `--only creator`), also before a commit; CI runs them all on the pull request. Suites run in parallel (up to 4 at once, `--jobs N`), longest first: the `COST` table holds measured times, and times measured on your machine are kept in `.costs.json` (ignored by git). A suite that takes more than twice its cost (at least 60 s) is killed and reported with its last check, so a hang costs a minute, not the whole run. The server listens on a free port.
- **Wait for conditions, not fixed times.** The helpers:
  - `load_project(page, data)` opens a project file and waits for "Opened …" (and "Route ready.") and the busy chip to go;
  - `route_ready(page)` waits for routing (8 s; the `routing` suite passes 20 s);
  - `open_preview(page)` opens the preview and waits until it plays;
  - `stage_idle(page, action)` runs something that redraws the video frame (`scrub_to(page, value)`, a slider) and waits until the frame is drawn, before a screenshot or a pixel read;
  - `wait_ok(page, condition)` waits for a JavaScript condition and returns whether it came true;
  - `export_timeout(seconds)` is the time an export of that length may take.
  A fixed `wait_for_timeout` is only for the app's own debounces (restyle, undo grouping, autosave) and for animations without a signal; say so in a comment. Never wait after a click to let a synchronous re-render finish: a locator (`.wait_for()`, `expect`-style `wait_ok`) waits for what the next line reads.
- **Default timeouts:** every context waits 10 s for an element or condition and 20 s for a page load. The fake servers answer at once; a longer wait only hides a hang.
- **When to add a check:** every fix or feature is covered, in the suite of its area, preferably by extending an existing check (see [../README.md](../README.md)); check that a new or changed check fails without the fix. The fixes of the pitfalls in docs/pitfalls.md are listed in `GUARDS`: the runner fails if one of those checks is missing, so don't remove, rename or merge them.
- **One result per behaviour.** A check is `ok(name, condition, detail)`. Several steps of one behaviour go into one result: `ok_step(name, condition, detail)` for each step, then `ok_all(name)`. The result's detail names every step (`step: ok` or `step: FAIL detail`), so a failure still says which step broke.
- **Keep exports short:** a few seconds, or an In/out range of a longer trip (every exported second is 30 rendered frames, 3D with terrain about 0.9 s a frame). Export once and check everything on that file.

## Waiting for the page

Never sleep after an action. `settle(page)` waits until `<html data-pending>` is 0 (no routing or search under way, no debounce before an undo step; the app sets it with `markPending` in `src/view/dom.ts`), the chip over the map is hidden and two frames have painted. `stage_idle` waits for the video frame to draw (`#stage[data-idle]`), `map_settled` for the editor map to stop moving, `wait_ok` for any condition. A new background delay in the app should call `markPending(kind, true)` when scheduled and `markPending(kind, false)` when it starts.
