# Contributor guidance

## Project structure

This is a static browser app. Keep the entry point at the repository root so GitHub Pages can serve it without a build step. The app is implemented in `index.html`, `styles.css`, and `app.js`; avoid adding a framework or build system unless the project requirements change.

## Services and privacy

- Use OpenStreetMap data with visible attribution; retain attribution for any optional map layers.
- The app has no backend and stores route state only in memory. Place searches send the search text to Nominatim; route requests send stop coordinates to the public OSRM demo server.
- Keep requests user-initiated and modest. The free public endpoints are rate-limited and have no availability guarantees. Preserve a direct-line fallback if road routing is unavailable.
- Never add API keys or secrets. Do not describe community demo endpoints as production-grade services.

## Changes and checks

- Keep UI controls keyboard accessible and usable on narrow screens.
- Validate imported GPX coordinates and input sizes before using them.
- Preserve the no-build workflow. For local manual checks run `python3 -m http.server 8000` and open `http://localhost:8000`.
- When changing the map or export behavior, manually verify route creation, route rendering, camera movement, and the affected export path in a modern browser.
