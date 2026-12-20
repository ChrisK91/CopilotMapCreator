# Testing

Long test output costs tokens: run only the tests for the code you change (also before a commit), and keep output short. CI runs the rest.

## Kinds of tests

- **Unit tests** (Vitest, `tests/unit/`, mirroring `src/`): the default for logic. Fast and quiet. `npm test` runs all, `npm test -- tests/unit/model/camera.test.ts` one file, `npm run test:watch` while developing, `npm run test:coverage` for a coverage summary. They run in plain Node; a file that needs a DOM starts with `// @vitest-environment happy-dom`. Import `describe`, `it`, `expect` and `vi` from `vitest` (no globals). Shared builders go in `tests/fixtures/` (for example `stableIds`: ids are new on every read). `npm run typecheck:tests` type-checks them. Services are tested with a stubbed `fetch` and fake timers (`vi.useFakeTimers()`), so retries and the one-request-a-second queues cost no real time; a file that keeps state in its module imports it fresh per test (`vi.resetModules()`). `tests/fixtures/trip.ts` builds a small trip with its routes and timeline. **Camera frames:** a video frame is a pure function of the project, so zoom, centre, bearing and fades are checked by calling `describeFrame` (`tests/unit/helpers/frames.ts`: `trip(project)` gives `frame(at)`, `sweep(...)`; `tests/fixtures/demo.ts` and `routed.ts` build the example trips with the browser tests' routes), not by scrubbing a browser. **Preview contract:** `tests/fixtures/contract/` holds a fixed project and the camera `describeFrame` gives for it; `tests/unit/view/contract.test.ts` checks the function against it and `Preview contract` in the `camera-steady` browser spec checks the real preview's `#stage` against it. After a deliberate camera change: `UPDATE_GOLDEN=1 npm test -- contract`.
- **Browser tests** (`tests/browser/`, `@playwright/test`, `npm run test:browser`): the built app in a real browser with fake map, routing and search servers written in TypeScript. Use them for what needs a real page, map, camera, layout or export. How to run and write them: [browser/README.md](browser/README.md).

Which one? If the behaviour is a function of data (camera maths, timing, project files, text, parsing, requests with a stubbed `fetch`), write a unit test. Only MapLibre, canvas pixels, layout, the phone sheet, MP4 and ZIP files, and IndexedDB need the browser.

## Fewer, better checks

Testing must cover every fix and feature, with as few checks as possible. New checks may overlap old ones: extend or adapt an existing check before adding one, and remove checks that became obsolete. A check that guards a known pitfall is listed in `guards.json` (layer `unit` or `browser`: file and test title or assertion message). The unit test `tests/unit/guards.test.ts` fails if one is missing, so never remove or rename them; when a check moves to another layer, move its entry in the same commit, after checking that the new test fails without the fix.

## CI

`.github/workflows/e2e.yml` (named Tests) runs on a pull request that changes the app or the tests (`src/`, `tests/`, the HTML pages, `styles.css`, `package*.json`, the Vite and Vitest configs); a pull request that only changes docs runs none. The `unit` job (type check of the tests and Vitest) runs first; the browser tests (4 shards; the on-demand `screens` spec only with its input) wait for it.
