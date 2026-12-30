<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/readme/logo-dark.png">
    <img src="docs/readme/logo.png" alt="Waypoint Slop" width="360">
  </picture>
</p>

<p align="center"><b>Turn your trip into an animated map video.</b><br>
Add your stops, press export, get an MP4.</p>

<p align="center"><a href="https://chrisk91.me/CopilotMapCreator/"><b>Open the app</b></a> · free · nothing to install · no account</p>

// Human comment - do not remove

The main "work" in the export goes to OpenStreetMap. If you want to support someone donate them something at:
https://supporting.openstreetmap.org/donate/

// End of human comment

---

I really like maps with an animated route in my holiday videos. I used to draw them by hand in DaVinci Resolve, which took forever and broke all the time. So I asked an AI if there is an easier way, and then the feature creep came… If you want to know how that went, [I wrote about it](https://chrisk91.me/post/2026-12-19-Maps-and-vibes/).

**A heads-up:** this app is vibe coded. Almost all of the code comes from Copilot and Claude. I steer, test it on real phones and say "no, not like that". There are tests (a lot of them, Claude loves tests) and I use it for my own videos, but expect rough edges. If something breaks, please [open an issue](https://github.com/ChrisK91/CopilotMapCreator/issues).

## Three videos

Click one to open it in better quality.

**The road trip.** Five stops, a title and three photos. I told it to be 30 seconds long and it was. No camera settings touched, this is what you get in about five minutes.

[![Road trip through Portugal](docs/readme/road-trip.webp)](docs/readme/road-trip.mp4)

**Round the world.** One traveller, three continents, 71 seconds. Trains, planes that fly in an arc over the globe and a rental car, with chapter titles, photos, a bento break near Mount Fuji, a circle around Kyoto and a short detour of the camera to look at Big Sur. The map changes on the way: satellite pictures from far, a street map when the camera gets close to Kyoto, a relief map for Highway 1 and a sunset in Los Angeles and a night look for the flight home. At the end the globe turns once, because a trip like this doesn't fit on one side. The [script](docs/readme/round-the-world.md) says what happens when, and the [project file](docs/readme/round-the-world.project.json) opens in the app if you want to take it apart.

[![Round the world](docs/readme/round-the-world.webp)](docs/readme/round-the-world.mp4)

**The game show.** *The Alpine Race*: three teams go from Munich to Venice by car, bike and plane, in 3D. There are points, penalties, a flat tyre and a camera that switches to whoever has news. The fox arrives last and still wins. [Project file](docs/readme/alpine-race.project.json).

[![The Alpine Race](docs/readme/alpine-race.webp)](docs/readme/alpine-race.mp4)

## Your first video

1. **Add places.** Type a city, an address, a flight number like `LH400`, or a whole list. You can also right-click the map (long-press on a phone) or let your holiday photos build the route.
2. **Pick how you travelled.** Road, bike, walk, train, flight, boat or your own GPX track. Roads and rails follow the real network.
3. **Pick a look.** There are twelve map styles, one of them with satellite pictures.
4. **Export.** 16:9, 9:16, 1:1 or 4:5. The preview is exactly what you get.

That's it. Apart from that you can ignore everything below.

## When you want more

![The editor: the route on the left, the map with its items, the timeline below](docs/readme/editor.jpg)

- **Timeline.** The whole video sits under the map. Click a moment to see it, drag legs and pauses longer or shorter, or just say how long the video should be.
- **Camera.** Presets, or your own zoom, tilt and speed. *Add at …* puts a camera move, a detour to a nice view or a wait with a caption at any moment. You can drag them on the timeline or directly on the map.
- **Arrivals.** *Zoom on arrival* moves in as the marker gets there. The camera stays during a pause and moves on at its end. It can also circle the stop; you pick how far, how fast and how softly, and the pause gets long enough by itself.
- **GPX tracks.** Import several files at once. A track that starts where the last one ended goes on from the same stop. *Make a stop on the track* cuts a hike at the summit, so you can pause there.
- **3D and globe.** Tilted maps, terrain, buildings, planes that fly in an arc (also over the globe).
- **Teams.** Several markers race at once, with a leaderboard, points, real departure times and a camera that switches between them.
- **Chapters and photos.** Title cards for sections, and up to six photos when the marker arrives.
- **For your own edit.** Up to 4K and 60 fps, parts, one video per team, a timecode track, YouTube chapters, or the route alone on a key colour.
- **Map style.** 27 map layers to fiddle with, if you are into that. The look can also change during the video: per leg, from a moment on or at night.

The close-up shows one leg in detail, here the train to Kyoto with its wait, camera moves and circle:

![The close-up of a leg on the timeline](docs/readme/closeup.jpg)

<p>
  <img src="docs/readme/video-tab.jpg" alt="The Video tab" width="49%">
  <img src="docs/readme/style-tab.jpg" alt="The Map style tab, with the three looks of Round the world" width="49%">
</p>

It also works on your phone. The preview goes full screen, and you tap things on the timeline to change them. 720p always works there, 4K might not.

<p>
  <img src="docs/readme/phone.jpg" alt="The editor on a phone" width="32%">
  <img src="docs/readme/phone-preview.jpg" alt="The preview on a phone, with the card of a picked item" width="32%">
</p>

## Your data

There is no server and no account. Your trip lives in your browser, so save it as a file if you want to keep it. Your photos never leave your browser.

The site counts visits with my own self-hosted [Umami](https://umami.is), unless your browser says Do Not Track. It doesn't get your trip: the part of a share link that holds it (after the `#`) is left out.

Apart from that, the app only talks to the internet when you ask it to, and only to free community services (or a site you name yourself):

| For | Service |
|---|---|
| Map tiles | [OpenFreeMap](https://openfreemap.org), with [OpenStreetMap](https://www.openstreetmap.org/copyright) data |
| Terrain and hill shading | Mapzen terrain tiles on AWS Open Data |
| Satellite pictures (only in the Satellite style) | [EOxCloudless 2016](https://cloudless.eox.at) by EOX |
| Place search | OpenStreetMap Nominatim |
| Road, bike and walking routes | OSRM and routing.openstreetmap.de (FOSSGIS) |
| Train routes | BRouter, with Overpass to find stations |
| Flight numbers | adsbdb |
| Photo from a link | The site you name: it sees your IP address and the app's address, never the trip |

They have limits, so the app remembers the routes it already found. If it can't find one, it draws a straight line and tells you.

Videos show the map credits, as the licences of the map data ask. You can switch them off, but only for videos you keep to yourself.

## Run it yourself

You need Node.js 22 or newer.

```sh
npm install
npm run dev
```

`npm run build` checks the types and builds the static site into `dist/`. Pushes to `main` publish it to GitHub Pages (**Settings → Pages → Source**: **GitHub Actions**).

If you want to dig into the code: [ARCHITECTURE.md](ARCHITECTURE.md), [DESIGN.md](DESIGN.md) and [tests/README.md](tests/README.md).

## Credits

- Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), tiles by [OpenFreeMap](https://openfreemap.org) and [OpenMapTiles](https://openmaptiles.org)
- Satellite pictures: [EOxCloudless](https://cloudless.eox.at) by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- Rendering by [MapLibre GL JS](https://maplibre.org), video encoding by [Mediabunny](https://mediabunny.dev), photo locations by [exifr](https://github.com/MikeKovarik/exifr), flags by [country-flag-icons](https://www.npmjs.com/package/country-flag-icons), timeline icons from [Material Icons](https://fonts.google.com/icons) (Apache License 2.0)
- The photos in the videos are from [Unsplash](https://unsplash.com), used under the [Unsplash License](https://unsplash.com/license). Round the world: [Istanbul](https://unsplash.com/de/fotos/moschee-am-wasser-bei-sonnenuntergang-mit-brucke-O1n-f15L668) by Spenser Sembrat, [Tokyo](https://unsplash.com/de/fotos/menschenmenge-auf-der-neonstrasse-in-shibuya-R9BVC94cdQ0) by Jezael Melgoza, [Kyoto](https://unsplash.com/de/fotos/eine-reihe-von-orangefarbenen-tori-tori-tori-tori-tori-3ZkbmSSXNQo) by Matt Chris Pua, [San Francisco](https://unsplash.com/de/fotos/die-golden-gate-brucke-bei-einbruch-der-dammerung-mit-meereswellen-k-KE-gyuj4I) by leo_visions, [Big Sur](https://unsplash.com/de/fotos/brown-mountain-in-der-nahe-von-gewassern-tagsuber-CVWy2KHc1og) by Nick Cheng, [Los Angeles](https://unsplash.com/de/fotos/palmen-die-bei-sonnenuntergang-die-strasse-saumen-8LlJNFLTEm0) by Jake Blucker
