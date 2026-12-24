# Round the world: the script

One traveller, seven legs, about 71 seconds in 16:9. It shows what a single person can do with the advanced features, without teams, and how the map look can change during a video. The trip is in [round-the-world.project.json](round-the-world.project.json): open it in the app (⋯ → Open file…) to see how it is made.

**The idea:** Berlin → Istanbul by train, a flight to Tokyo, the train to Kyoto, a flight to San Francisco, the coast road to Los Angeles, and home. The camera stays far out when the distance is the story (trains across Europe, flights on the globe) and comes close when the place is (Kyoto, Big Sur). The map goes with it: satellite pictures from far, a street map in the same colors close up, a relief map for the coast road and a night look for the flight home, with captions for sunset and morning.

## Storyboard

| Seconds | What happens | Features |
|---|---|---|
| 0–2 | The globe over Europe, then the camera flies down to Berlin. Title "Round the world". | Globe in the *Satellite* style, Free 3D tilt, opening |
| 2–7 | Berlin → Istanbul by train, through Prague, Vienna, Budapest and Bucharest. | Title card "The slow way to Istanbul", hidden bend points, two flowing camera moves |
| 7–9 | Istanbul. | Arrival photo |
| 9–13 | Flight to Tokyo, over Central Asia. | Title card "Next stop: Japan", flight arc over the globe with its shadow on the ground, arrow marker |
| 13–16 | Tokyo. | Arrival photo |
| 16–25 | Train to Kyoto. It stops for a bento near Mount Fuji. | Wait with a caption, camera moves |
| 25–31 | Kyoto. The camera comes close and circles the city by 90°; on the way down the satellite pictures give way to the street map, and come back as it leaves. | Circle the stop, arrival photo, Satellite until zoom 9 |
| 31–34 | Train to Kansai Airport (Kyoto has no airport). | |
| 35–39 | Flight to San Francisco, across the date line. | Flight arc over the globe |
| 39–40 | San Francisco. | Arrival photo |
| 40–44 | Highway 1 to the south. The map turns into a relief map with contour lines, the camera turns and looks down the coast. | Title card "Down Highway 1", *Relief* as the map look of the legs to Los Angeles, camera moves with tilt and turn |
| 44–46 | Big Sur. The camera leaves the car, holds a view of the coast and comes back. | Camera detour (holds a view), arrival photo |
| 46–50 | On to Los Angeles. | Camera moves |
| 50–55 | Los Angeles. The sun sets, and the map turns to night. | Event "🌇 Sunset in Los Angeles", arrival photo, a map look from a moment on (*Night*, from 0:52) |
| 55–61 | Night flight home over Canada and Greenland. | Title card "The night flight home", a wait with the caption "🌙 Overnight flight to Berlin" at the start, flight arc |
| 61–64 | Berlin, and it is day again. | Event "☀️ Good morning, Berlin!", a second map look from a moment on (*Relief*, from 1:01) |
| 64–71 | The satellite globe comes back, the camera flies out and the globe turns once, from Berlin round to Berlin, with the distance below it. | Ending *Automatic* (a trip around the world makes the globe turn, 6 s) with the video's own look, distance card |

## Map looks

The video's look is *Satellite*, with the pictures until zoom 9 instead of 12 (so the change to the street map falls on Kyoto) and without mountain peaks. *Relief* and *Night* are two more looks of the video. *Relief* is as the app has it; *Night* has dark blue land and sea and warm yellow names and borders, so it stands out from the satellite pictures, which are dark themselves. The satellite pictures are EOxCloudless by EOX (contains modified Copernicus Sentinel data 2016); the credits in the video name them.

## Is the route real?

- **Trains:** real tracks, routed with BRouter. The hidden stops on the way to Istanbul keep it on the line that trains use (via Bucharest, with a few changes and about two nights in reality). Every rail leg was found, none is a straight line.
- **Flights:** Istanbul–Tokyo and Osaka (Kansai)–San Francisco are flown non-stop, about 11 and 10 hours. Los Angeles–Berlin normally needs a change; the video draws it as one line.
- **Road:** Highway 1 via Pescadero, Monterey, Big Sur and San Simeon, about 10 hours without the photo stops. Hidden points keep the route off the faster inland freeway.
- **Small cheat:** flights start in the city, not at its airport. You can't see the difference at this zoom.

## Photos

All from [Unsplash](https://unsplash.com), used under the [Unsplash License](https://unsplash.com/license), scaled down to 800 px.

| Stop | Photographer | Photo |
|---|---|---|
| Istanbul | Spenser Sembrat | [O1n-f15L668](https://unsplash.com/de/fotos/moschee-am-wasser-bei-sonnenuntergang-mit-brucke-O1n-f15L668) |
| Tokyo | Jezael Melgoza | [R9BVC94cdQ0](https://unsplash.com/de/fotos/menschenmenge-auf-der-neonstrasse-in-shibuya-R9BVC94cdQ0) |
| Kyoto | Matt Chris Pua | [3ZkbmSSXNQo](https://unsplash.com/de/fotos/eine-reihe-von-orangefarbenen-tori-tori-tori-tori-tori-3ZkbmSSXNQo) |
| San Francisco | leo_visions | [k-KE-gyuj4I](https://unsplash.com/de/fotos/die-golden-gate-brucke-bei-einbruch-der-dammerung-mit-meereswellen-k-KE-gyuj4I) |
| Big Sur | Nick Cheng | [CVWy2KHc1og](https://unsplash.com/de/fotos/brown-mountain-in-der-nahe-von-gewassern-tagsuber-CVWy2KHc1og) |
| Los Angeles | Jake Blucker | [8LlJNFLTEm0](https://unsplash.com/de/fotos/palmen-die-bei-sonnenuntergang-die-strasse-saumen-8LlJNFLTEm0) |
