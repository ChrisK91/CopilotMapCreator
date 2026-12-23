# Architecture

## Decisions

- **One stylesheet with design tokens.** `styles.css` starts with the tokens (colour, type, shape, elevation, motion) and uses only them; `design.html` is a second Vite page that shows every token and control in light and dark. DESIGN.md has the rules.
- **Vite + strict TypeScript, no UI framework.** Little configuration; the output is a static site. `base: "./"` makes it work under any GitHub Pages path.
- **MapLibre GL JS with vector tiles from OpenFreeMap.** Raster tiles can't be recolored or have parts hidden. With vector tiles the app builds its own small style (`view/mapStyle.ts`), so every color and every layer group is a setting. MapLibre also brings the globe projection.
- **One renderer for preview and export.** The `Stage` is a MapLibre map at a fixed frame size (short side 540 CSS px). Preview scales it to fit the screen; export raises its pixel ratio to reach a user defined resolution. Map labels and overlay therefore look the same in preview and video.
- **Frame-by-frame MP4 export** with WebCodecs via [Mediabunny](https://mediabunny.dev). Each frame waits until the map has finished loading, so nothing is dropped. H.264 plays on WhatsApp and Instagram; VP9 is the fallback when a browser has no H.264 encoder. Mediabunny is loaded only when exporting.
- **Per-leg travel modes.** Each leg has its own mode, marker, style, camera and timing. Hidden stops (`showMarker: false`) shape free-form paths. GPX tracks belong to a leg.
- **Declarative forms.** Inputs in `index.html` carry `data-bind="video.headline"` and are synced with the project by `bindForms` (`view/dom.ts`). A new setting is one line of HTML plus the field in `model/types.ts`. Only the itinerary is built in code.
- **Teams share stops by id.** `project.stops` is a pool; each team has its own ordered `stopIds` and legs (`legs[i]` goes from `stopIds[i]` to `stopIds[i + 1]`). Where two teams list the same stops they travel the same stretch, where the lists differ the route splits, and a shared stop later joins them again. See [Teams](docs/areas/teams.md).
- **Undo, redo and autosave use whole-project snapshots** (the same JSON as a saved file). That is simpler and safer than recording each edit, and projects are small. Structural edits are one step each; quick style tweaks within half a second are grouped. The latest snapshot is kept in `localStorage`, in this browser only.
- **Pictures are embedded** as small data URLs (shrunk to 256 px as WebP), so a project file stays self-contained and nothing is uploaded. Trips with pictures are usually too big for a share link and are shared as a file instead.
- **A look is a list of layers.** `theme.layers` holds, for each of 26 layers, whether it shows, its color, its strength, the zoom it appears from and, if wanted, the zoom it fades out again (`until`, read with `untilOf`; only country names have one by default) (`model/themes.ts`). A style (`PRESETS`) is a palette plus a detail level and a few extras; a detail level only switches layers and their zooms, so colors survive changing it. The tab and the style builder both read the same `LAYERS` list, so adding a layer means one entry there and one in `mapLayers`/`nameLayers`. Looks from older files (eight colors and a few switches) are converted on opening. **A layer that a file, saved style or link doesn't have is read as off** (`readTheme`), whatever its style shows today, so a new layer never changes a finished video. Natural ground is one switch over four map layers, one per class (ice, rock, sand, wetland), each in a color of the style's palette (`color` is rock, `colors` the others). Peaks are one text (triangle, name, height), the highest placed first; the tiles' cliffs, ridges and saddles are left out. Height colors have four colors and the height of the last one, hill shading a kind of light, contour lines a spacing (normal, wider, closer); how they are made is in [3D view, terrain heights and flight arcs](docs/areas/3d.md). A look can also travel alone: a style file (`format: "waypoint-slop-style"`, `version: 1`, `name`, `theme`) or a `#style=` link; both are read with the same checks as a project's look (`readStyle`) and are added to the receiver's saved styles. Fine-tuning edits the project directly through `data-bind`, so the map redraws as you drag; restyles are coalesced to one per frame.
- **Colors, strengths and zooms go through one place.** `inkOf` in `view/mapStyle.ts` turns the look into the values of the map's layers; no layer reads a color or a strength from the theme itself. Mixing two looks (TODO.md, "A look per leg") then only changes that place: a mix by global state works for every color and strength the style uses, also those of hill shading and the sky (tried with the real map). `tests/fixtures/contract/map-styles.json` holds a hash of every style as built, so a change to that code can't alter finished videos unnoticed.
- **Fades instead of pop-in.** Layers that start at a zoom level fade in over one zoom level, and out over the level after their end zoom (`zoomCurve` in `view/mapStyle.ts`), and hill shading grows in gently. Export can't use MapLibre's time-based fading, because every frame must be complete when it is copied. The tiles themselves switch level at every whole zoom, and each level brings whole classes of features (roads, woods, rank bands of names). In the video those groups fade in time instead: `levelFades` (`view/scene.ts`) looks at the camera's zoom 0.6 s either side of the moment, and the Stage sets one global-state value per level (`FADE_LEVELS` in `view/mapStyle.ts`). Features fade in after the zoom rises into their level and out before it falls below it. It depends only on the camera over time, so preview, scrubbing and export agree, and a camera that stays on one level looks as before. Editor maps keep every level at 1. The style's own transitions are 0, so a changed color or fade is complete in the frame that is copied.

## Layers

| Layer | Folder | Rules |
|---|---|---|
| Model | `src/model/` | Data and pure functions. No DOM, no MapLibre. |
| Services | `src/services/` | Network calls (search, routing). No DOM. |
| View | `src/view/` | Builds elements, map styles and frames. Decides nothing about the project. |
| Controller | `src/controller/` | Reacts to input, changes the project, tells views to redraw. |

### Data flow

```
input ──► controller changes store.project ──► notify(change)
                                                  │
     ┌────────────────────────────────────────────┤
     ▼                                            ▼
routing.ts: new leg paths ──► notify("geometry")  editor.ts / player.ts redraw
```

`model/store.ts` holds the project, the active team and the calculated routes (one per team). `notify(change)` tells listeners what changed (`route`, `stops`, `look`, `geometry`, `notes`, `team`, `load`, `history`), so they can skip work: a color change doesn't re-route, a re-route doesn't rebuild forms, undo keeps the map where it is.
