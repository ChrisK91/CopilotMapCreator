# Testing

Long test output costs tokens: run only the tests for the code you change (also before a commit), and keep output short. CI runs the rest.

## Kinds of tests

- **Browser tests** (`tests/e2e/`, Playwright in Python): the built app in a real browser with fake map, routing and search servers. Use them for what needs a real page, map, camera or export. How to run and write them: [e2e/README.md](e2e/README.md).
- **Unit tests** (Vitest, `tests/vitest/`): preferred for pure logic and utilities (for example `src/model/`), because they are fast and print little.

**Vitest is not set up yet.** The first change that needs a unit test adds `vitest` to the dev dependencies, an `npm test` script, the `tests/vitest/` folder and a step that runs it in CI.

## Fewer, better checks

Testing must cover every fix and feature, with as few checks as possible. New checks may overlap old ones: extend or adapt an existing check before adding one, and remove checks that became obsolete. Checks named in `GUARDS` (`tests/e2e/e2e.py`) guard known pitfalls: the runner fails if one is missing, so never remove or rename them.

## CI

`.github/workflows/e2e.yml` runs every browser suite on a pull request that changes the app or the tests (`src/`, `tests/`, the HTML pages, `styles.css`, `package*.json`, the Vite config); a pull request that only changes docs runs none. New kinds of tests (such as Vitest) need their own step there.
