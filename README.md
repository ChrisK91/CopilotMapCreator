<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/readme/logo-dark.png">
    <img src="docs/readme/logo.png" alt="Waypoint Slop" width="360">
  </picture>
</p>

<p align="center"><b>Turn your trip into an animated map video.</b><br>
Add your stops, pick a look, press export. You get an MP4 for YouTube, Instagram, TikTok or the family chat.</p>

<p align="center"><a href="https://chrisk91.me/CopilotMapCreator/"><b>Open the app</b></a> · free · nothing to install · no account</p>

// Human comment - do not remove

The main "work" in the export goes to OpenStreetMap. If you want to support someone donate them something at:
https://supporting.openstreetmap.org/donate/

// End of human comment

---

## A heads-up: this app is vibe coded

Almost all of the code was written by AI coding assistants (first GitHub Copilot, later Claude), with a human steering, testing on real phones and saying "no, not like that". There are tests and the app is used for real videos, but expect rough edges. If something breaks, please [open an issue](https://github.com/ChrisK91/CopilotMapCreator/issues).

## Two examples

**A road trip in five minutes.** Five stops, a title and a few photos. No camera settings touched.

[![Road trip through Portugal](docs/readme/road-trip.webp)](docs/readme/road-trip.mp4)

**Everything turned up.** *The Alpine Race, episode 1*: three teams race from Munich to Venice by car, bike and plane. A gate changes, a tyre goes flat, the water taxis strike, and Fox, who arrives last, still wins on points. 3D terrain, a camera that glides over the mountains, rides along on the flight with the plane, leaves it for a close look at the peaks, circles San Marco at the end and flies over to whoever has news. There are also camera moves, a coffee stop with a caption, points and arrival photos.

[![The Alpine Race](docs/readme/alpine-race.webp)](docs/readme/alpine-race.mp4)

The Alpine Race preview above plays at 5× speed. Watch the [full 75-second version](docs/readme/alpine-race.mp4) (MP4), or click any preview to open its video.

## Make your first video

1. **Add places.** Type a city, an address or a flight number like `LH400`. Or right-click the map (long-press on a phone). Or let the app build the trip from where and when your photos were taken.
2. **Pick how you travelled.** Each leg is road, bike, walk, train, flight, boat or your own GPX track. Roads and rails follow the real network.
3. **Pick a look.** Ten map styles, from clean and simple to night and blueprint.
4. **Export.** Choose 16:9, 9:16, 1:1 or 4:5 and press export. The preview is exactly what you get.

That's it. Everything else is optional and stays out of the way until you need it.

![The editor with a three-team race](docs/readme/editor.jpg)

## When you want more

The simple path stays simple. The extras sit in folded sections, menus and the timeline.

| | |
|---|---|
| **Camera** | Presets (Calm overview, Close follow, Chase cam, Cinematic), or set zoom, marker position, look-ahead and how steady it stays on winding roads yourself. Each leg can follow the marker, show the whole leg or look at a fixed place. Add camera moves, detours and waits at any moment with *Add at …*. |
| **Timeline** | The whole video under the map. Click a moment to see it, switch between *Map* and *Video* while you edit, and drag legs and pauses longer or shorter. Say how long the video should be (e.g. 30 seconds) and it fits. A close-up shows everything on one leg, and *Items* shows camera moves, waits and detours on the map; drag them in either. On a phone, tap the timeline in the preview and use − and +. |
| **3D** | Tilt the map, turn it with the route, add terrain and 3D buildings. The camera glides smoothly over ridges and valleys, and planes fly in an arc. |
| **Teams** | Several markers race at once. Routes split and join, a leaderboard keeps score (by progress, or by points you give for challenges and penalties), and events like "Penalty: flat tyre" show as banners. The camera can switch from one team to another at any moment, and fly over to a team that has news. |
| **Trip clock** | Give legs real times of day. Teams can wait, start late and meet up. |
| **Photos** | Up to six photos per stop play when the marker arrives. Your photos never leave your browser. |
| **Export** | 720p, 1080p or 4K at 25, 30 or 60 fps. Export a marked stretch or split the trip into parts. |
| **For your own edit** | One video per camera (each team, everyone in view) to cut between, a timecode track, a marker list and YouTube chapters, a picture at every arrival, and the route or the text alone on a key colour. |
| **Map style** | Fine-tune 20 map layers: colour, strength and from which zoom they show. Save and share your styles. |

<p>
  <img src="docs/readme/video-tab.jpg" alt="The Video tab" width="49%">
  <img src="docs/readme/style-tab.jpg" alt="The Map style tab" width="49%">
</p>

## Works on your phone

The editor turns into a sheet under the map, and the preview goes full screen. After exporting, share the video straight to WhatsApp or Instagram. 4K exports may fail on phones; 720p always works.

<p>
  <img src="docs/readme/phone.jpg" alt="The editor on a phone" width="32%">
  <img src="docs/readme/phone-preview.jpg" alt="The preview on a phone" width="32%">
</p>

## Your data

There is no server and no account. Your trip lives in your browser; save it as a file to keep it or move it to another device.

The app only talks to the internet when you ask it to, and only to free community services:

| For | Service |
|---|---|
| Map tiles | [OpenFreeMap](https://openfreemap.org), with [OpenStreetMap](https://www.openstreetmap.org/copyright) data |
| Terrain and hill shading | Mapzen terrain tiles on AWS Open Data |
| Place search | OpenStreetMap Nominatim |
| Road, bike and walking routes | OSRM and routing.openstreetmap.de (FOSSGIS) |
| Train routes | BRouter, with Overpass to find stations |
| Flight numbers | adsbdb |

These services are run by volunteers and have limits. The app remembers routes it has already found, so the same leg isn't asked for twice. If a route can't be found, the leg is drawn as a straight line and the app tells you.

Videos show the map credits, as the OpenStreetMap licence asks. You can switch them off, but only for videos you keep to yourself.

## Run it yourself

You need Node.js 22 or newer.

```sh
npm install
npm run dev
```

`npm run build` checks the types and builds the static site into `dist/`. Pushes to `main` publish it to GitHub Pages (set **Settings → Pages → Source** to **GitHub Actions**).

Want to dig into the code? Start with [ARCHITECTURE.md](ARCHITECTURE.md). The design rules are in [DESIGN.md](DESIGN.md), and how the app is tested is in [tests/README.md](tests/README.md).

## Credits

- Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), tiles by [OpenFreeMap](https://openfreemap.org) and [OpenMapTiles](https://openmaptiles.org)
- Rendering by [MapLibre GL JS](https://maplibre.org), video encoding by [Mediabunny](https://mediabunny.dev), photo locations by [exifr](https://github.com/MikeKovarik/exifr), flags by [country-flag-icons](https://www.npmjs.com/package/country-flag-icons), timeline icons from [Material Icons](https://fonts.google.com/icons) (Apache License 2.0)
- The photos in the example videos are from [Unsplash](https://unsplash.com) and used under the [Unsplash License](https://unsplash.com/license)
