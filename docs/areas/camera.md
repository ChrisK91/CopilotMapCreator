# Camera

The route camera: the video-wide camera that legs inherit, leg cameras (follow, whole leg, fixed), camera steps, blends, presets and zoom names, start view, steadiness, follow switches, the fast-leg speed limit and screen distances. Camera moves and waits along a leg are in camera-moves.md, camera detours and circling a stop in camera-detours.md, 3D angles and heights in 3d.md.

## Requirements

- The Video tab's **Camera** section is the default for all legs ("Video setting"): follow or whole leg, zoom, marker position in the frame, look-ahead, and how it moves on to the next leg.
- **Zoom is automatic** in a new trip: each leg gets a zoom from its length (close for a city walk, far for a flight), so the marker visibly moves. Choosing a zoom (or a preset with one) sets it for all legs; ↺ goes back to automatic. A leg's own zoom wins over both.
- A leg's own camera follows the marker, shows the whole leg, or looks at a fixed place (which stands still for the whole leg). A followed leg can change its zoom along the way.
- **Camera steps** (*After arriving*) show an area or the whole trip during the pause at the end of a leg.
- The camera follows one team or keeps all teams in view; with all teams in view, each leg's camera still widens the frame, and tilt and turn stay the video's (the UI says so).
- **Fast legs:** a following camera zooms out when the map would scroll too fast; "Keep my zoom" turns it off.
- **Start view** (Opening & ending → *Opening starts on* → *Use the map's view*): the opening starts on your view instead of the whole trip. It needs an opening.
- **Ending shows** (Opening & ending; phones: the preview's *Ending* card): *Automatic*, *Turning globe* (globe only), *The map's view* or *The last stop*, all with the distance card.
- **On the globe** the whole trip is seen from its best side, and the distance card stands below the globe. A trip that doesn't fit on one side is shown by the globe turning once.
- **The ending's length** is automatic (6 s when the globe turns, else 3 s) until it is set; ↺ or *Make it automatic* goes back.
- Opening hold, ending flight and the still end of an export are adjustable (Opening & ending → Camera timing).
- **Camera presets** (Calm overview, Close follow, Chase cam, Cinematic) set the camera and the 3D angle at once; any other values read "Your own camera". Every zoom shows a name (World … Street).
- **Steadiness** (Normal, Steady, Very steady): serpentines don't sway a following camera.
- **Follow switches:** from a moment of the video the camera follows another team (or everyone), flying over in 1.5 s; added at the play head with *Add at …* ("Camera follows …"; phones: *Add* in the preview, where a tap on the switch moves or changes it), dragged in the close-up's *Camera with* lane (computers, timeline.md), edited under Camera follows in the Video tab, marked 📹 on the timeline. It keeps its place in the trip when legs get longer or shorter (timeline.md → Lengths).
- While the Camera section is open, the frame guide on the editor map shows where the marker sits and how far the camera looks ahead, and warns (orange, naming the edge) when the marker can run out of the frame.

## Design

### Camera

Each leg picks a camera: **follow** (smoothed position along the route, so small zigzags don't shake the picture), **whole leg** (fits the leg into the frame, below the title) or **fixed**. In the last part of a leg (20 % by default; the video camera's *blend* share and curve, or the leg's own) — or during its pause — the camera blends to the next leg's view; legs joined at a bend point don't blend between them. Every blend (opening, ending, camera steps, leg to leg) follows the smooth zoom-and-pan path of van Wijk and Nuij, the one MapLibre's `flyTo` uses (`mix`): far-apart views zoom out on the way like a short flight, and a zoom-in pans only as fast as the new zoom allows. Mixing center and zoom separately swung the marker far off screen in the opening (more than 1,700 px at zoom 11) and whipped it back in. Turns take the short way round, but a blend keeps the way it began (`mix(…, turn)`, from the cameras at the blend's start): a chase view's heading wobbling around the opposite direction otherwise flipped it, and the map spun in one frame. Turning with the route, a leg's blend goes to the camera the next run has when it starts (`moment.nextStart`), which holds still.

### Video camera

`video.camera` is the default for every leg: view (follow or whole leg), zoom, where the marker sits in the frame (`offsetX`, `offsetY`, shares of the frame), how far a following camera looks ahead along the route (`lookAhead`; the lead grows from nothing over three times its length after a run starts and shrinks the same way before it ends, so the camera arrives with the marker and never jumps ahead at the next leg) and how it moves on to the next leg (`blend`, the share of the leg, and `blendCurve`). Legs store `camera: "auto"`, `zoom: null` and `blend: null` for "Video setting"; `legMode` and `legZoom` resolve them. Files from before keep their explicit per-leg values.

**Automatic zoom** (`video.camera.zoom: null`, `autoZoom`): the zoom at which the run's length is 810 frame pixels (1.5 short sides), in half levels from 3 to 14. Length, not the area covered, so a round trip is shown close too; legs joined at bend points share it. It depends only on the route, so preview, export and every frame shape agree. `null` is written to the file; files from before have a number (or none, read as 6), so they play as before. Because legs now differ, a flight followed by a walk zooms in by many levels: the move on and the speed limit carry it. The offset is applied with `unproject`; tilted, a few correction rounds make the marker land where asked.

### Camera steps, fixed views and blends

- **Fixed camera** (`legCamera`): stands still for the whole leg, at the leg's zoom or less if the leg wouldn't fit around the place (it used to zoom out frame by frame to keep the marker in view).
- **Follow → follow blends** (`cameraAt`): the camera keeps following the marker and only blends zoom, tilt and turn. Blending towards the next leg's start made it race ahead at high zoom. The following camera is worked out again at the blended zoom and angle (`legCamera(…, angle)`), because smoothing, look-ahead and the marker offset are measured in screen pixels; keeping the old center let the marker drift during the blend and jump by up to 160 px when the next leg started.
- **Zoom along a leg** (`leg.zoomEnd`) and **camera shots** (`leg.shot`: an area with bounds from Nominatim's bounding box, or the whole trip) during the pause (`moment.pause`, also the wait with the trip clock): 30 % move there, hold, 30 % move on. A shot isn't pulled towards the marker (`camera.shot` skips `keepInView`).
- **Video frame guide:** the dimming around the frame is a large box-shadow, clipped by the map stage so it never greys the sidebar.
- **Tilted views** (`steadyTilt`): at most 2 zoom levels on screen (MapLibre's default is 4), so distant areas pop in and change less.

### For video editors: steadiness and follow switches

- **Steadiness** (`video.camera.damping`, seconds: Normal 0, Steady 1, Very steady 2.5): a following camera aims at the raised-cosine weighted average of the marker's route position over ± the chosen seconds (`moment.trail`, set by the scene every 0.125 s; coarser samples aliased with tight bends; `dampedCenter` in `model/camera.ts`). On a GPX serpentine at zoom 12 the camera's sideways travel fell from 1.48° to 0.03° with "Very steady". It is still a pure function of time, so preview, scrubbing and export agree.
- **Follow switches** (`video.switches`, `model/follow.ts`; `video.follow` is who the camera follows at the start). They are added with *Add at …* (Camera follows …) and listed under *Camera follows* in the Video tab; the dock's "Follow: …" sets the start. `followAt` gives who the camera follows at a moment and, for 1.5 s after a switch, the team before; the scene mixes both teams' cameras along the van Wijk path. Captions follow whoever the blend is closer to. A switch made while the camera is still flying over starts from where the camera is then (`followBlends`), so switches close together never jump; a visit followed by another within 3 s goes straight on to it. Readers remap switches to unknown teams to "everyone" and drop ones that change nothing.

### Fast legs

A close camera on a long, fast leg scrolled the map 100–170 px per frame (the race demo at zoom 12): blurred, strobing, and tiles arrived late. `video.camera.maxSpeed` caps how fast the map may scroll (frame CSS pixels per second; 240 / 480 / 960, or 0 = "Keep my zoom"). The scene sets each moment's `speed`, the route progress per second over the surrounding three seconds (`withMotion`, the same window as the chase view's `sweep`), and `speedLimit` lowers a following camera's zoom just enough, easing in over 0.75 zoom levels so the zoom never bends sharply. The averaged speed makes the camera zoom out as the marker sets off and back in as it slows down. New projects use 480; files from before keep their zoom (0). "Every team in view" uses the limited zooms too. The pace is the fastest within ±2 s, so short slow-downs don't zoom the camera in and out, and a limited zoom up to 0.2 below a whole number stays on it (`steadyLevel`, handing back smoothly over the next 0.4): the map switches tile detail at every whole zoom, and a wavering limit switched it back and forth every few seconds.

### Distances on screen

Smoothing, look-ahead, the chase view's heading window and the speed limit are set in screen pixels, while route progress is measured in ground degrees. `Route.progressPerPixel` converts with the Web Mercator stretch (1 / cos latitude) at the marker; before, a pixel counted as an equator pixel, so these distances came out up to twice as large on screen at 60° N.

### Start view

`video.startView` (name, centre, zoom, tilt, turn; null = whole trip; old files null) replaces the overview as the camera the opening mix starts from (`openingView` in `view/scene.ts`), for the whole video and part 0 only; other parts keep the overview. Its tilt and turn are applied through the video's 3D mode (`cameraAngle`; Free 3D keeps them, clamped to `MAX_PITCH`). The turn of the fly-in is memoised once (`introTurn`, from the cameras where the fly-in starts, set to undefined first), because the chase heading changes during the opening and the way round must not depend on which frame is asked first. The editor sets it from the frame guide's box (`#start-view-set`, `mapFrameView` in `controller/editor.ts`, shared with camera detours): the centre is the map point under the guide's middle, the zoom the map's plus `log2(SHORT_SIDE / guide short side)`. The folded section's summary says "on your view". An opening of 0 s disables the row.

### Ending, and the whole trip on the globe

- **What it shows** (`endingView` in `view/scene.ts`): `video.endShows` is `auto`, `turn`, `view` (the camera in `video.endView`, saved like `startView`; taken from the map when it is chosen) or `stop` (at least zoom 10, with the tilt and turn the trip ends with). A chosen view closes the whole video or its last part; the other parts keep their overview, and with `stop` each ends on its own last stop. The flat map can't turn, so `turn` shows the overview there. An unknown value or a `view` without a camera opens as `auto`.
- **Which side** (`tripOnGlobe` in `model/ending.ts`): the smallest circle on the sphere around every team's route, with its middle within 60° of the equator (small trips further north too). A radius over 60° means the trip *goes around*.
- **On one side** (`globeFrame`): up to 12° across the middle the flat sums hold and the picture is as on the flat map, tilt and all. Larger ones are seen from straight above, sized by where the globe really shows the route (`globeView`). Where both rims of the planet would be in the frame, all of it is, above the distance card and clear of the title (`roomOf`, `wholeGlobe`).
- **Around:** the opening shows the whole planet from the first stop's side and stands still; the ending turns it. The camera flies out first (in 45 % of the share under *Camera timing* → *Ending*), then only its longitude goes on, one full turn the way the trip goes (`direction`: the net degrees east), eased in and out (`turned`), so the globe keeps its size and place. A trip that comes home ends on home, others on the side that shows most of it. If that side lies behind the last stop, the camera flies straight up and the turn itself ends there, that much shorter than 360°: flying back first and then turning the other way looked like a mistake.
- **Moving the globe up:** a tilt moves it *down*, under the card. `Camera.shift` (frame pixels) moves the whole picture instead; the Stage gives it to MapLibre as padding, and `mix` blends it.
- **Length** (`endingSeconds`): `video.outro` is null while automatic. Everything that needs the ending's seconds asks `endingSeconds`, never `video.outro`. Whether a trip goes around is worked out from the stops and drawn tracks only, so the video's length doesn't change when routes arrive. Each part decides for its own stretch. Files from before keep their seconds; under 4 s a turning globe comes with a hint and *Take 6 s*.
- "Whole trip" camera steps and "whole leg" cameras still use the flat sums on the globe.

### Camera presets and zoom names

Four presets (`model/cameraPresets.ts`) set the video camera and the 3D angle together: *Calm overview* (whole legs, flat), *Close follow* (zoom 11, flat), *Chase cam* (Free 3D, 60° tilt, turning with the route, marker low in the frame) and *Cinematic* (tilted, zoom 9, look-ahead, long slow moves, early speed limit). They sit in view in the Video tab; the one the settings match is marked, so after fine-tuning the row says "Your own camera". Legs with their own camera keep it. Every zoom in the editor (camera, legs, map readout, preview) carries a name from World to Street (`zoomName`). The Camera section links to Map style → 3D view, where tilt and "Turn with the route" live, and says what they are set to. While it is open, the frame guide shows a dot where a following camera keeps the marker and a circle as wide as the look-ahead.

### Easing curves

- All curves live in `model/easing.ts` (`ease`, `unease`, `readCurve`, `EASING_IDS`): Smooth (`ease`), Gentle, Snappy, Steady (`linear`), Slow start (`ease-in`), Slow end (`ease-out`). The first four old ids are bit-exact; Gentle (sine) and Snappy (smootherstep) are new and not yet in the UI. `geo.easedProgress` / `uneasedProgress` delegate to it, and the former smoothstep copies (camera, follow, scene, timeline, orbit) call `ease("ease", t)`.
- Curves must start at 0, end at 1 and only rise (`unease` bisects). Ease one progress value, then `mix`; never ease centre, zoom, tilt and turn separately.

### Camera motion (curves per video and leg)

- **Requirements:** the video's **Camera motion** (Video tab → Fine-tuning → Camera) sets how camera moves, detours, camera steps and moving on to the next leg speed up and slow down: Smooth, Gentle, Snappy, Steady, Slow start, Slow end. A leg can have its own (first menu item "Video setting"). The leg's **Marker motion** (Timing) uses the same chip and curves.
- **Fields:** `video.camera.curve` and `leg.curve` (`null` = the video's; shared along a run, in `SHARED`). `cameraCurve(leg, camera)` resolves it. The video chip writes `curve` and `blendCurve` together (`mountCameraMotion`); a leg's own `curve` also shapes its move on (`legs[run.last].curve ?? blendCurve` in `momentAt` and the trip clock). Old files have no `curve`: Smooth, so moves, detours and camera steps play exactly as before; their `blendCurve` still rules the move on.
- **Where it is applied:** `between()` for a leg's camera moves (zoom, tilt, turn, look-at), camera step shots (`cameraAt`, `legArea`), and detour fly in and out (`applyStops`). The opening and ending flights and the glide when the camera follows another team use the **video's** curve (`video.camera.curve`; a leg's own doesn't apply there). Orbit and waits keep Smooth: the orbit speed cap is derived from it.
- **UI:** one chip component (`curveChip`, `view/popover.ts` menu with `checked`), `bindForms` refresh syncs it (`bindsync` event). A move's card in a phone's preview shows the leg's camera motion as the same chip and has **Play this** (plays the move's real span, then pauses). Detour cards have the same Motion chip in their More fold; a file whose move-on curve differs (older `blendCurve`) shows a note under the chip.

