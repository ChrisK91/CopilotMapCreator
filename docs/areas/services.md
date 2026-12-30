# Services: routing, search, flights, photos

Everything that talks to the network or reads files from the person: routing (BRouter, OSRM, Overpass for rail), the route cache, place search and flights (Nominatim, adsbdb), the trip from photos (exifr), and a photo from a link.

## Requirements

- **Search.**
  - Place searches go to Nominatim.
  - A flight number (LH400) or two airport codes (FRA - JFK) add both airports.
  - Only text that is clearly codes goes straight to the airports. "Neu-Ulm" looks like two codes, so it is searched as a place first, and that result is reused (one request).
- **Photos:**
  - *From your photos* builds a trip from where and when the photos were taken: places, names, "Day 2" labels, an arrival photo per stop, and trip-clock times.
  - The arrival photos (up to six per stop) play as a slideshow when the marker arrives. Bend points never show photos.
- **A photo from a link** is loaded only on *Add*, from the site the person names.

## Design

### Search and flights

- **Search** (`controller/search.ts`, `services/geocoding.ts`): results appear after submitting, never while typing (Nominatim's usage policy), and requests are queued one per second. Each result gets a kind from its OSM category; entrances, platforms and stops are folded into a station or airport within 800 m (`foldResults`), so a station shows once with "incl. n entrances". One clear match is added at once; more than one is a choice, previewed on the map as you move through it.
- **Flights** (`services/flights.ts`): a flight number goes to adsbdb (free, no key; a community route list without accuracy guarantees) for its two airports; two IATA codes are looked up as airports in Nominatim, which gives the code with the names (`namedetails.iata`; `extratags.iata` is read as well). Only input that is clearly codes (capitals, or spaces/arrows/"to" around the separator) goes straight to the airports; anything else that merely fits the pattern ("Neu-Ulm") is searched as a place first, and those results are reused so the place is not searched twice. Both airports become stops, joined by a flight leg labelled with the number; the departure airport is skipped if the trip is already there. The flown path itself would need aircraft tracking data, so flights stay an arc.

### Lists, modes and the review

A list ("Berlin; Dresden · rail; Prague @ train 5s pause 2s") is read by one parser (`model/plan.ts`: `parseList`, `parseStopLine`, `ambiguous`), which the trip text editor will share. Stops are separated by a new line, `;`, `→`, `->` or a spaced dash (a comma only offers "list or one address"). After the name, `·` or `@` starts what the **leg into that stop** does: a mode (road, bike, walk, rail, flight, boat, free, or the emoji), seconds (`5s`) and a pause (`pause 2s`). Anything the parser doesn't fully understand stays part of the name ("Café · Bar"); the first `·` or `@` with nothing but modifiers after it counts ("Paral·lel @ walk"). Seconds and pauses are kept within what a file can hold (`LEG_SECONDS`, `MAX_PAUSE`: 0.2 to 60 s, up to 30 s). One stop with modifiers ("Prague · rail") counts as a list of one. A pasted list loses its bullets and numbering (`unlisted`; numbers only when two entries have them), in the search box and in Trip as text. Every name is looked up (the busy chip says how long is left: one lookup per 1.1 s) and the places go in as one undo step. A clean list goes straight in. If the first two hits for a name are the same name more than 25 km apart ("Springfield"), a **review** opens in the results box (`review` in `controller/search.ts`): ✓ or ⚠ per name, how the leg into each stop travels (a line without a mode goes like the one before), a select for the doubtful ones, "Add N stops" or Cancel. The list is in the search box while it is reviewed, so Escape or a click on the map loses nothing; what was typed there meanwhile stays in front of it (`putBack`). Names that aren't found stay in the box; names the search gave no answer for do too, and the status says which is which.

### Routing

The public routers are slow and rate-limited, so `services/routing.ts` keeps requests few:

- **One request per run of legs.** Neighbouring legs with the same mode go to the server together (up to 20 stops). The answer is cut into legs at the snapped stops (`splitAtWaypoints` in `model/geo.ts`).
- **One request per second per server**, with one retry when the server is busy (429/5xx).
- **Shared and cached.** Identical requests share one fetch, and a new edit only stops *waiting* for an older request; its result still lands in the cache. Switching a leg's mode back and forth therefore costs no new requests. Routed legs are also kept in this browser (`services/routeCache.ts`, IndexedDB, keyed by mode and both stop positions, at most 400 legs and 60 days, least recently used first), so reloading, reopening a trip or loading the demo again doesn't ask the servers. A run is taken from there only if every leg of it is; otherwise it is routed in one request as before.
- **Retries.** BRouter has no per-user limit, but when all its workers are busy it stops the oldest running search, whoever sent it. Temporary failures (no answer, timeouts, 429/5xx, a search that was cut short) are retried twice, after 3 s and 8 s. If legs still fail, the whole run is tried once more after 20 s, and each failed leg offers "Try again".
- **Rail splitting.** BRouter's rail search sometimes can't get through a station on its own, though it finds both halves when that station is a waypoint (e.g. Hengelo–Osnabrück fails, Hengelo–Bad Bentheim and Bad Bentheim–Osnabrück work). If a run of rail legs fails, each leg is routed alone; a leg that still fails is split at the main station closest to its middle (Overpass), up to three times. Only legs that fail after that are drawn straight.
- **Rail** first moves each visible stop to the nearest train station within 4 km (one Overpass request), because BRouter only finds a route when a waypoint lies next to a track. Hidden shaping points stay where they are. BRouter gets up to 65 s, matching its own one-minute limit for long routes.

The demo trips' routes ship with the app (`model/examplePaths.json`, OpenStreetMap data routed with BRouter, simplified to about 9 m, loaded only with a demo; `rememberPaths`), so a first visit asks no routing server. Keys are `mode|from|to`: moving a demo stop routes that leg as usual. Browser tests replace the file with an empty one (`DEMO_PATHS` in `tests/browser/fixtures.ts`), so the demo routes in the fake world.

While a leg waits, its note in the itinerary says so and a chip on the map shows; the notes update in place so typing in the list isn't interrupted.

### Photo from a link

`services/pictureLink.ts`; the field and what happens to the picture are in `controller/stopPhotos.ts`.

- **Only https** (http is upgraded) or an embedded `data:image/`; no other schemes, and no addresses with a user name or password.
- **Asked for by the page itself**, without a proxy: `cors`, no cookies, no referrer. The site sees the IP address and, as with every CORS request, the app's address (`Origin`), never the trip.
- **Many sites don't allow it**, and the browser gives no reason (a `TypeError`): the message names both likely ones and the way out, copy and paste. Offline is said as such.
- **Limits:** 20 s, and 15 MB counted as they come, since a site needn't say how much it sends. Pages (HTML) and SVG are refused by their type; anything else is tried, as some sites send no type or a wrong one.

### Trip from photos

- **Reading** (`services/photos.ts`): exifr's small bundle (JPEG and HEIC) reads GPS and `DateTimeOriginal` in the browser, loaded only when needed. The wall-clock time is kept as "local" (for times of day), and the real moment when the photo says its time zone (for order and speeds). Photos without location or time are counted and left out; messengers strip them.
- **Grouping** (`model/photoTrip.ts`): in time order, a photo more than 5 km from the current place's middle starts the next place. Revisits are new stops, as on a route. A place with one or two photos and under 20 minutes between two others is marked "on the way?" and starts unticked. Modes are guessed from straight-line distance and speed (walk < 2.5 km, flight > 700 km or fast, rail when fast over land, else road) and guessed again when places are (un)ticked, unless the person chose one.
- **Review first** (`view/photoImport.ts`, `controller/photos.ts`): nothing is added before "Add". Names come from one Nominatim reverse lookup per place (the same polite queue as searches); previews are made one after another (HEIC without browser support falls back to the embedded thumbnail, else a 📷). They are small (256 px): *Add* reads the photos again at 1200 px, each with an equal share of the 45 MB that all pictures of a trip may take (`photoBudget`), so that the saved file opens again.
- **Times**: legs arrive with the first photo at a place and leave as long before as the trip probably took (`travelMinutes`, straight line +30 %), but not before the last photo at the place before. So an overnight stay is a wait (shortened by "skip quiet parts"), not an 18-hour drive. Times are minutes after midnight of the first day; the trip clock takes values beyond 24 h as already dated (up to `MAX_DAYS`).
