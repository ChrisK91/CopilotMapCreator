# Browser tests (`@playwright/test`)

Specs in `specs/`, run against the built app with fake map, routing and search servers written in TypeScript (`fakes/`): no network, no Python.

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
