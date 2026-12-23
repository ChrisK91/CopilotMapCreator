# Looks: the map changes with the leg

The video has one map look; a leg or the ending can show another one, and the map fades from look to look. What a look is made of (styles, layers, satellite pictures): ARCHITECTURE.md.

## Requirements

- **Map look** in a leg's card: the video's look (muted, until another is chosen), one of the video's other looks, or any style or saved style. The map fades over as the leg starts. The leg after it goes back to the video's look, or stays when it has the same one.
- **Look change** (a fold, only where the look changes): seconds, curve, and how long before or after the start of the leg; each is the video's until it is touched. The video's own values are in Map style → *Change between looks*.
- **Up to four more looks**, each fully editable in the Map style tab (style, detail, every layer, saved styles). Once there is one, chips at the top say which look is being changed and where it shows; add, rename and delete are there too.
- **The ending** can keep what showed, go back to the video's look or have its own (Video → Opening & ending → *Map look*).
- With several teams, the map shows the look of the leg of the team the camera follows; with everyone in view, the video's look.
- The editor map shows the look of the open leg, and in the Map style tab the look that is being changed.
- A closed leg's row names its look, and its bar on the timeline has a light edge along the top.
- Place names (language, size), *Route over place names*, projection and 3D are the same in the whole video.
- Videos without a map (plain, key colour, text only) have no other looks. The credits name every source the video shows somewhere.

## Design

- **Data:** `project.looks` (`id`, `name`, `theme`), `leg.look`, `leg.lookChange` (only what the leg has of its own), `video.lookChange`, `video.endLook` (null: it stays; `"main"`: the video's). Look ids are kept when a file is read. An id that isn't there falls back to the video's look, with a message on opening (`lostLooks`). Legs joined at bend points share both (`SHARED` in `runs.ts`); a stretch that teams share doesn't, as each team's camera has its own look. Four looks add about 1.5 kB to a share link (at most 30 kB).
- **Which look when** (`model/looks.ts`): `lookPlan` lists the changes of the whole video, from the departures (seconds or trip clock) of the team that is followed and from the follow switches, visits for news included. `looksAt` folds them into a share for every look at a moment: each change starts from the mix there is, so one that begins during another never jumps, and the shares add up to exactly 1. It knows only the time, so preview, scrubbing, parts and export agree. A change at the very start of the video is already done. The ending's look lies over everything, also in the ending of each part; while a part ends, a change that had begun goes on. *A look at a moment* (TODO.md) is another list of steps between the legs' and the ending's.
- **One style holds every used look** (`buildStyle` with several themes; `Ink` in `view/ink.ts`): each color, strength and width is the sum of the looks' values by their shares, which the Stage sets as global state for each frame. Zoom curves are summed at the zooms where one of them has a stop. A video with one look gets exactly the style it always had (`map-styles.json`), and a mixed one shows a look exactly as it is alone while its share is 1 (unit test, at every quarter zoom).
- **What can't be summed gets a layer for each kind** (`Ink.split`): height colors (the ramp), the light of hill shading, the spacing of contour lines (with a source each). Height colors in two layers are drawn stronger under one another (`stacked`), so nothing shines through halfway. Roads and borders get a second layer only when two satellite looks disagree on what lies on the pictures. The glow has a strength per leg, so its share is in the route's data, which changes with every frame anyway.
- **Names are there once** and change color in the middle of a change, in a fifth of its time (`names` in `LookMix`): two sets would show each name twice, and a slow change would leave text and outline the same grey. So size, font, language and place in the order are the video's look's.
- **Loading:** a layer at opacity 0 still loads its tiles. Satellite pictures, heights and contour lines are therefore hidden (`visibility`) until 2 s before their look shows. Names no look shows are hidden too, as they would push others away unseen. These switches change only as a change begins and ends, never per frame: except for pictures, each makes MapLibre work through its tiles again.
- **Choosing** (`view/lookField.ts`): a style picked for a leg becomes a look of the video, with the video's detail level; the same style again is the same look. Looks nobody changed or uses any more go away by themselves (`dropUntouched`), so trying styles doesn't fill the four places.
- **Editing** (`controller/style.ts`): the tab's inputs stay bound to `theme.…`; `target()` puts the look that is being changed there.
