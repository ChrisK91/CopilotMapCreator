# Contributor guidance

## Project structure

Static browser app built with Vite, TypeScript and MapLibre GL JS. Follow `ARCHITECTURE.md`.

## Services and privacy

- Use OpenStreetMap data with visible attribution, in the app and in every exported video or image; keep attribution for any optional layers (e.g. hill shading). The only exception is the user's own "Map credits" switch for strictly private videos; keep it on by default and keep the note that explains it.
- The app has no backend and keeps the project in memory; users save it as a JSON file themselves. Place searches send the search text to Nominatim, and a stop put on the map, or a place found in the person's photos, sends its coordinates there once for a name (the photos themselves never leave the browser); flight lookups send the flight number to adsbdb (whose route data may not be copied into other databases, so only look up what the user asks for); routing requests send stop coordinates to public community routers.
- Keep requests user-initiated and modest. The free public endpoints are rate-limited and have no availability guarantees. Keep the straight-line fallback when routing fails, and show the user which legs fell back.
- Never add API keys or secrets. Do not describe community demo endpoints as production-grade services.

## Changes and checks

- Keep UI controls keyboard accessible and usable on narrow screens (the preview must stay usable full screen on phones).
- Validate imported GPX and project files (sizes, coordinates) before using them.
- Run `npm run build` (includes the type check) before committing; use `npm run dev` for manual checks.
- When changing the map, camera or export, check route creation, rendering, camera movement and an MP4 export in a modern browser.
