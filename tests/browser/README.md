# Browser tests (`@playwright/test`)

Specs in `specs/`, run against the built app with fake map, routing and search servers written in TypeScript (`fakes/`): no network.

```sh
npm run build
npx playwright install chromium            # once; or CHROME=/path/to/chrome to use another browser (in the cloud container: CHROME=/opt/pw-browsers/chromium)
npm run test:browser                        # all specs, 4 workers (E2E_WORKERS)
npm run test:browser -- review              # one spec by name
```

- `fixtures.ts`: `test` with `app` (the app open on an empty project, fake servers installed, fails on console errors), `fakes` (the requests the fakes saw, `failRoutes`, `rail` limits) and `errors`.
- `helpers.ts`: `settle` (waits for `<html data-pending>` = 0, the map chip hidden and two painted frames; never sleep), `routeReady`, `openLeg`, `setBound`, `stageIdle`, `openPreview`.
- `fakes/world.ts`: the made-up world as vector tiles, cut from GeoJSON (geojson-vt, vt-pbf). `fakes/dem.ts`: terrarium elevation PNGs. `fakes/api.ts`: tiles, routing (OSRM, BRouter), Nominatim, adsbdb and Overpass answers.
- Write a spec as one test per flow, with `expect(...)` and auto-waiting locators instead of `wait_ok`; use `expect.poll` for what animates. Put what only reads files or computes in a Vitest unit test (`tests/unit/`), not here.
- E2E_SLOW=2.5 stretches the timeouts on a slow machine (CI sets it).

## Notes

- **On demand:** `E2E_SCREENS=1 npm run test:browser -- screens` takes the UX-review screenshots (desktop and phone, light and dark) into `test-results/`; without the variable the spec is skipped. CI: run the workflow by hand with *screens* ticked.
- Map fonts are served empty, so map text doesn't render, except where a check needs real glyphs (the stop-name check in `specs/camera-view.spec.ts` serves `../fixtures/fonts/noto-sans-bold-0-255.pbf`, one glyph range of Noto Sans Bold as OpenFreeMap serves it, SIL Open Font License 1.1).
- Without a GPU the browser runs with SwiftShader. 3D exports with terrain take about 0.9 s per frame there: slow, not hung. Keep exports short (a few seconds, or an In/out range): every exported second is 30 rendered frames. `exportTimeout(seconds)` gives a fair limit.
- Routed legs are cached in the browser's IndexedDB: a test that counts routing requests needs a fresh context (each test has its own).
- `tests/fixtures/photos/` and `photos-android/` are test photos with (and without) locations; `tests/fixtures/make_photos.py` made them (needs Pillow and piexif).
- Every test fails on console errors and uncaught exceptions (the `app` fixture); fake servers answering "down" on purpose are ignored.
- **Waiting:** never sleep after an action. `settle(page)` waits until `<html data-pending>` is 0 (no routing or search under way, no debounce before an undo step; the app sets it with `markPending` in `src/view/dom.ts`), the chip over the map is hidden and two frames have painted. `stageIdle` waits for the video frame to draw (`#stage[data-idle]` is the number of the newest frame, `data-frame`; the preview plays as it opens, so an earlier frame may still finish), `mapSettled` for the editor map to stop moving; otherwise use `expect(...)` and `expect.poll`. A new background delay in the app should call `markPending(kind, true)` when scheduled and `markPending(kind, false)` when it starts.
- Every fix or feature is covered in the spec of its area, preferably by extending an existing check; check that a new or changed check fails without the fix. The fixes of the pitfalls in docs/pitfalls.md are listed in `tests/guards.json`: don't remove, rename or merge those checks.
