# Plan: an editing timeline

Status: complete. All stages, 1 to 7, are built; what differs from the plan is under each stage's "as built" (Stages, below). The owner decided the open questions on 2026-12-23 (Decisions, below). Mocks are in `docs/plans/timeline/` (HTML and PNG).

## In short

- **The missing piece is a play head, not more handles.** Today you change a time in one place and check it in another (the preview, which covers the timeline). Stage 1 puts the two together.
- **Computers:** a bar of the whole video, a close-up of one leg on demand, and a switch that shows the leg's items on the map. The video plays in place of the map, so no second live map is needed.
- **Phones:** a reduced version: play head, tap an item, − and +.
- **The timeline owns *when* and *how long*; the leg's card owns *what*; the map owns *where*.** All three show one selection.
- **Every change says what it did to the rest,** above all for waits and the trip clock.
- Seven stages, one PR each, in order. No stage changes the file format.

## Decisions

| | Decided |
|---|---|
| Layout on computers | C, the whole video plus a close-up of one leg; and F, the items on the map, as a switch |
| Phones | Reduced timeline (P1), with a hint that larger screens offer finer control. No vertical list |
| Where the video plays | In place of the map: *Map \| Video* |
| Scope | All stages, in order, one PR each |
| Camera switches and timed map pictures | Move along when timing changes |
| Moment bar | Replaced on computers by "Add at …"; phones keep an equivalent |
| Stretching a wait | The marker travels faster, leg and video keep their length; the app must show that |
| Trip clock | Only waits and camera items can be dragged; the app shows why, and times can be typed from the timeline |
| Close-up | Opens with a button, remembered |
| Video length | A setting, built with the length handles |
| Mini | Removed once the video plays in place of the map (stage 1) |
| Detour that holds a view | A frame on the map to drag and zoom, as its own PR after stage 5 (5b) |
| Typed trip times after a change | They stay; one tap moves later legs too |
| Video length after adding a stop | Fitted once; the video grows, and can be fitted again. No file format change |
| Play while the map shows | Switches to the video and plays |

## What can be timed today, and where

| Thing | Stored as | Panel | Preview | Timeline today |
|---|---|---|---|---|
| Leg length | seconds, `autoDuration` | stepper, ↺ | – | drag or arrow keys (seconds mode) |
| All leg lengths | `paceFactor`, `pace` | Video tab | – | – |
| Pause at a stop | `hold`, seconds | stepper | – | shown |
| Wait on the way | share of the way + seconds | card (Timing) | Moment bar | shown |
| Camera move | share of the way (of the *time* with waits or lengths) + optional seconds and anchor | card (Camera) | Moment bar | a tick, without its length |
| Camera detour | share of the way + three lengths in seconds | card (Camera) | Moment bar | a band |
| Camera step after arriving | 30/40/30 % of the pause | After arriving | – | **not shown** |
| Zoom at the leg's end, move on to the next leg | end of leg; share of leg or the pause | Camera | – | **not shown** |
| Camera follows another team | seconds of the whole video | Video tab list | Moment bar | a mark |
| Motion curves | per leg and video | curve chip | move card | **not shown** |
| Opening, ending | seconds | Video tab | – | **not shown**, so its total differs from the video's |
| Event | on arrival, shown 3–6 s | leg | – | a mark |
| Points | share of the leg | leg (Teams) | Moment bar | a mark |
| Arrival photos | on arrival, `photoSeconds` or the pause | stop | – | **not shown** |
| Map picture | seconds of the whole video (`appearAt`) | Pictures | – | **not shown** |
| Sections, parts | a stop | list, Parts | Parts | bands (seconds mode) |
| In and out | seconds, not saved | – | In/out | – |
| Trip clock | times of day | leg | – | bars in trip time, not video time |

So nothing *can't* be timed. What is missing is seeing and changing time in one place, and exact total length ("make it 30 seconds": only a × 0.25 step factor exists).

## Findings

Checked in the code and the running app.

1. **Camera switches and map pictures don't follow the trip.** `video.switches[].at` and `appearAt` are seconds of the whole video. In the race demo, making the first leg 4 s longer left "follow Team Blue" at 0:14, now 4 s too early. Any change of a leg, pause, pace or the opening does this, today. See `hard-cases.png`.
2. **The bar isn't the video.** `projectDuration` leaves out opening and ending; with the trip clock the bar is in trip minutes, while the video skips quiet hours (`TimeMap`). A play head would drift or jump.
3. **A short leg's `min-width` (18 px) breaks the scale** on long trips. A 5-minute video on a 900 px bar is 3 px per second: a 2 s move is 6 px wide.
4. **Legs with bend points have a handle per part.** Dragging one makes only that part hand-set (and at least 1 s), so the marker changes speed at the bend. `applyPace` treats the run as one.
5. **A cancelled drag is kept** (`pointercancel` calls `finish`), and Escape doesn't stop a drag.
6. **A drag writes to the project live.** If the 500 ms undo timer of an earlier edit, or a routing answer (`geometry` → `applyPace` → `absorb`), lands during a drag, half a drag becomes an undo step, or the handle is redrawn under the finger.
7. **Trips of several days lose the day** (fixed in stage 7). The time fields know only hours and minutes (`toInput`, `fromInput`). Editing a leg that a photo trip put on day 3 stores a time on the day of the leg before, and the legs after it shift. Time editing from the timeline has to fix this first.
8. **Speed is fine.** Describing a frame while a leg's length changes takes 1–4 ms (2 teams × 33 legs: 4 ms; playing it: 13 ms). A live picture during a drag is realistic; the map drawing on weak graphics is the limit, not our code.

## Why dragging is hard here

- **Shares, not seconds.** A move at 30 % of the way is not at 30 % of the time: the marker's curve lies between. With Smooth, 30 % is at 36 % of the time; with Slow start, 55 %. A drag has to convert back (`ease`), and **changing the curve moves the items in time**.
- **The grid is uneven.** Moves and waits sit on whole percents (detours on 0.1 %). Near a leg's start 1 % of the way is 6 % of the time: 0.4 s on a 7.5 s leg, 3.5 s on a 60 s one. Drags would stick, so they need a finer grid (0.1 %).
- **Three measures for moves.** Share of way; share of time when the leg has waits; time again once any move has its own length. `carryMoves` already converts when the first wait comes or the last goes.
- **Ripple.** A longer leg pushes everything after it. Items on the leg keep their place, so they spread; their own seconds stay.
- **A wait takes its time out of the leg.** Pull a wait's right edge and the travel parts squeeze, so its *left* edge slides too. That is correct, but looks odd under a finger.
- **Detours start on the way or on arrival** (`at` ≤ 1), never in the middle of a pause. Overlaps play, but the preview refuses to make them. A circle turns at most 45°/s, so shortening it turns less.
- **Automatic values.** A drag makes a leg "yours" (✎); the way back must sit on the same item. An automatic move has no length; dragging its left edge gives it one.
- **Teams** run at the same time, with their own lengths, even on a shared stretch. Lengthening one changes who is on screen, where they meet and possibly the video's length.
- **Trip clock:** a leg's length is a consequence of times and the scale. Dragging its edge would mean changing a timetable, with later legs following or not.
- **After an undo** all stop ids are new and objects are replaced: a selection must be kept as team, leg, kind and number.
- **In a part** (✂) the preview has its own time, with its own opening.

## Layouts considered

C was chosen, with F as a switch.

`layouts.png` shows them with the same trip; B and C also have full mocks.

| | Good | Weak | Phone |
|---|---|---|---|
| **A. One bar, improved** | Smallest step, always in view | Marks crowd; a 2 s item is too small to drag | Yes, as an overview |
| **B. Track editor** (lane per kind, whole video) | Familiar to video editors; everything at once | Tiny items, so zoom and sideways scrolling; mostly empty lanes; teams × lanes explode | No |
| **C. Whole video + close-up of a leg** ★ | Readable at any trip length; no scrolling; one selection with the list; other teams stay thin | One leg at a time; two scales to understand; 330 px high when open | The bar yes, the close-up no |
| **D. Storyboard** (card per leg with a still) | Friendliest; works on phones | No time inside a leg; stills cost a map drawing each; doubles the itinerary | Yes |
| **E. Itinerary stretched over time** (vertical) | One list instead of two views; room for names; touch scrolls naturally | Long; short legs still need a minimum height; poor for comparing teams | Best |
| **F. On the map** | Matches "at this place"; intuitive for waits and detours | No seconds, no lengths; crowded on short legs and round trips | Hard to hit |

**C on computers** (`desktop-closeup.png`)**.** A leg is 2–20 s, so at 890 px an item of 1 s is 45 px or more: big enough to drag and label, without zoom controls. The overview answers "where am I", the close-up "what happens here". B (`desktop-tracks.png`) is the traditional answer and suits people from Premiere, but asks everyone else to learn zoom and scroll. D adds little to the itinerary. F adds what C can't show: *where* on the trip something happens.

### Screen budget

| Window | Today | C closed | C with the close-up |
|---|---|---|---|
| 1440 × 900, 16:9 video | 990 px wide | about 990 px | about 830 px |
| 1366 × 768 | about 910 px | about 910 px | about 640 px |

The figures are the video's width: 990 px today is measured, 830 px is from the mock, the others are worked out. The close-up opens with its button, so the first view stays as calm as today.

## Design

**One dock, two pictures.** The dock (play button, time, *Map | Video*, bar, close-up) sits under the picture. *Video* is today's preview; *Map* the editor map. *Preview & export* opens *Video* and plays. The play head and the selection stay when you switch. In *Map*, a ring on the route shows where the marker is at the play head. On computers this replaces the preview's position slider and Mini.

**Bar.** The whole video including opening and ending, in video time, always. With the trip clock the labels are times of day and a skipped quiet stretch is a narrow break. Click to move the play head. Lanes the trip doesn't use aren't there.

**Close-up.** A button in the dock opens it for the picked leg (or the one under the play head); open or closed is remembered. Lanes *Marker* (travel, waits, pause), *Moves* (with the zoom as a thin line), *Detours*, *On screen* (event, wait caption, photos); empty lanes are left out. Picking an item opens its existing card in the panel, and the other way round.

**What a drag writes:**

| Item | Drag the end | Drag the item | Reset |
|---|---|---|---|
| Leg (a run counts as one, shared out over its parts); not with the trip clock | `duration`, ✎ | – (the order is set in the list) | ↺ auto |
| Pause, opening, ending | `hold`, `intro`, `outro` | – | – |
| Wait | `seconds` | `at` | – |
| Move | `seconds` (an auto move gets one) | `at` | ↺ auto length |
| Detour | `hold` (flights stay in the card) | `at`; sticks to the arrival | – |
| Camera switch | – | `at` | – |
| Event, photo, camera step | – (shown only) | – | – |

Steps of 0.5 s for lengths, as in the steppers (Alt: 0.1 s); it sticks to stops, other items and the play head. While dragging, a label shows the value and the video shows that moment. Escape or a cancelled touch puts it back. One drag is one undo step. An item stops at its neighbour rather than pushing it.

**One source of truth.** New pure functions in `model/timelineEdit.ts` take the project, an item and a new time, and return what to write. Drag handles, steppers and phone buttons all call them; then `syncRun` and `notify("look")` as now. During a drag the change goes to a working copy that only the dock and the video read; the project is written once at the end. That solves findings 5 and 6.

**Things keep their place in the trip.** When timing changes, switches and map pictures are moved from the old timeline to the new one (same team, same share of the leg; the team the camera is on). They stay stored as seconds, so files don't change. It must not run on undo or on opening a file.

**Keyboard.** Each lane is one tab stop as now; ← → go between items, Enter opens the card, Shift + ← → moves an item, Alt + ← → changes its length, Space plays. Every handle is a slider with a spoken value.

### Items on the map

`map-items.png`. A switch **Items** in the map's tool row, in the place Mini leaves. Off at first, remembered, computers only.

- **What it shows:** camera moves, waits and detours. With a leg picked, its items with labels; the picked move also marks the stretch of the way it takes. With no leg picked, small icons for the whole trip of the active team. Not shown: events, points and camera switches (they belong to a stop or to the video, and the bar has them).
- **What it does:** a click selects, exactly like a click in the close-up: the card opens, the play head goes there. Dragging slides an item along its own leg; the label shows the place and the second ("42 % · from 0:23.5"), and the close-up moves with it. An item on arrival sits beside the stop; pulling a detour back from there puts it on the way. Lengths can't be changed on the map. Right-click on the route also offers "Wait here" and "Camera move here".
- **In Video view** nothing is drawn: the video shows exactly what will be exported. The switch is in the map's tool row, so it goes with the map. The selection stays, and the items are there again after switching back.
- **While *Edit on map* is on,** the items are hidden: a drag there means stops and bend points.
- **Crowding:** items closer than 22 px become a count, as on the bar; a click on it lists them. Labels go to the free side of the route, the picked one on top. Several items on one arrival stack beside the stop.
- **Several teams:** only the active team's items, also on a shared stretch, because timing and camera belong to a team.
- **Keyboard:** the items are one tab stop, with the keys of the lanes: ← → between items, Shift + ← → moves, Enter opens the card.

**Pitfalls.** A drag looks for the nearest place on the route only near where the item is: on an out-and-back trip the nearest place overall can be the way home. A share of the way is not always a share of the distance: on a run with hand-set parts it follows their seconds (`momentAt`). Moves on a leg with waits are stored as a share of time, so two of them can sit at one place. All conversions live in `timelineEdit.ts` (`placeOf`, `shareAt`) beside those for time. The pins are MapLibre markers of the editor map only, never part of the video's style.

One button in a card, "Use this view", takes what the picture shows: the map's view in *Map*, the video's camera in *Video*. Today these are two buttons in two places.

### Showing what a wait does

`clarity.png`, top left. The leg keeps its length, so a longer wait makes the marker faster.

- **While dragging:** both travel parts visibly shrink, the old wait stays as a dashed box, a bracket says "the leg stays 7.5 s", and the label reads "Lunch 3.5 s · the way takes 4 s instead of 5.5 s". The wait's left edge moves too; the dashed box explains it. The length follows how far the hand moves, not where the edge ends up.
- **In the card, always:** "Comes out of the leg's 7.5 s: the marker does the way in 4 s, 1.9 × as fast as without waits." It ends with **Make the leg 3.5 s longer** for those who want the other behaviour; that makes the leg hand-set (✎). With the trip clock the link is left out.
- **At the limit** (waits take at most 80 % of a leg) the handle stops, and the card says why, instead of shortening the wait silently as today.
- **On phones** the card has the same line; no dragging.

### Trip clock: times from the timeline

`clarity.png`, middle left and the first phone. Leg ends have no handle. Their pointer is a clock, and a click (or an attempt to drag) opens the leg's times instead of doing nothing.

- **The fields:** *Leaves* and *Arrives*, the same control as in the leg's card. A typed time is solid, an estimated one dashed with "~", ↺ goes back to the estimate. In trips of more than a day each field also has a day. In the close-up they stand in its header. On a run they are the departure of the first part and the arrival of the last.
- **It applies at once** and is one undo step. Up to three lines then say what it did to the rest: the wait at the stop, the next typed time, the video's length, a meeting with another team gained or lost.

**What happens to the following legs** (the rules `teamSchedule` already has, now made visible):

1. Estimated times follow.
2. A typed time stays; the wait before it gets shorter or longer.
3. A typed time that is now up to 6 hours too early moves to the arrival. Today only a ⚠ says so; it will name the leg and offer "Leave at 12:40" to make it stick.
4. A typed time that is more than 6 hours too early counts as the *next day*. That can quietly add most of a day, so it gets a warning with both ways out: leave right away, or move later legs too.

**Move later legs too (+44 min)** shifts every later typed time of this team by the same amount, once. Other teams never move; a lost meeting is named.

**On phones** a tap on a leg in the bar opens the same fields and lines, with the phone's own time picker and 44 px targets.

### Video length

A click on the total time opens it ("Video length" also stands in the Video tab under Pace). It sets the length factor so the automatic legs fill what pauses, opening, ending and hand-set legs leave. Legs are then rounded to 0.1 s instead of 0.5 s so the total is met; trips that never use it keep their seconds. If the total can't be met (legs last 1–60 s), it says the nearest possible length and offers it. With several teams the longest one counts. With the trip clock it sets the seconds per trip hour; skipped quiet stretches (at most 0.8 s each) stay as they are.

### Who edits what

| Place | Keeps | Loses |
|---|---|---|
| Timeline | When and how long; typed trip times; add at the play head: move, wait, detour, camera switch, points | The Edit/Watch popover (a click selects and moves the play head) |
| Map, with *Items* on | Where on the way | – |
| Leg card and drawer | What: zoom, angle, place, motion, note; exact numbers | The move card's small span strip (computers) |
| Moment bar | Phones: became *Add* and the item card (stage 6) | Computers: goes, once "Use this view" is in the card and "Add at 0:27.2" in the dock |
| Mini | – | Goes on computers |

### Phones

`phones.png`, P1: video, play button, bar with play head (drag anywhere on it), and the picked item with 44 px − and +. It reuses today's bar and detail line. *Items* and the close-up are not there.

**The hint about larger screens** (`clarity.png`, second phone) must help, not nag:

- **When:** once, after the third change in a row with − and + on one item. That is when finer control is missed.
- **What:** "On a larger screen you can drag items and see a leg close up. Take the trip along as a file.", with **Save as file**, because a trip lives only in this browser.
- **Where:** below the item's card, never over the video. × or Save ends it for good (`view/tips.ts`, which already does "once, then never again").
- **After that** the key (ⓘ) keeps one quiet line, so it can still be found.

It goes by window width (760 px and less), not by device: a tablet gets the full timeline, with wider handles for fingers.

## Weaknesses and risks

- **Who is it for?** The experts, the smallest group. For a holiday maker the leg stepper is enough. Only the play head and "make it 30 s" help everyone.
- **It can work against "simple first".** The dock must look no busier than today's bar until a leg is picked.
- **The preview's double role.** Today it is a dialog with its own keys, parts, range and focus. Making it a view beside a live timeline is the riskiest change; most browser specs open it.
- **More ways to break timing.** Dragging makes legs hand-set, and those no longer follow the pace. ✎ and ↺ must stay visible.
- **Precision:** a drag is worse than a stepper for "exactly 2 s". Both stay.
- **Three places show one item** (lanes, map, card). Only a shared selection and one set of write functions keep them from drifting apart.
- **Explanations can become clutter.** They appear for the change just made or while a condition holds, never as standing text (DESIGN.md, Writing).
- **Browser drag tests** are slow and fragile; the arithmetic belongs in unit tests.

**Not worth building:** a graph editor for zoom or motion curves (six curves do it); dragging fly-in and fly-out; reordering legs on the timeline (it re-routes; the list does it); selecting several items; changing times of day by dragging; a full track editor; the vertical list for phones.

**A natural place to stop,** should it be needed, is after stage 2.

## Stages

Each is one PR, in this order. Sizes: S up to 300 changed lines, M up to 800, L more.

| | Scope | Code | Tests | Size, risk |
|---|---|---|---|---|
| **1. Play head** (built) | Bar in video time with opening and ending; the dock with play, click to seek and *Map \| Video*; ring on the map; Mini goes. Phones: the bar replaces the slider in the preview. No new editing | `timelineBar.ts`, `timelineMarks.ts` (one time scale), `player.ts` (time in a shared store, no longer modal on computers), `miniPreview.ts` goes, `index.html`, `styles.css` | Unit: scale and marks in both modes. Browser: `timeline`, `editor`, `phone` | M–L, medium |
| **2. Lengths** (built) | Live picture while dragging; handles for legs (one per run), pause, opening, ending; Escape; switches and pictures move along; Video length | New `model/timelineEdit.ts`, `pace.ts`, `editor.ts`, `history.ts` | Unit: every write and its inverse, moving along, fitting a length, undo. Browser: one drag, one undo step | M, medium |
| **3. Close-up** (built) | Button and lanes, one selection with the list, "Add at …" with everything the Moment bar offers (also switches and points), one "Use this view"; the Moment bar goes on computers | New `view/legLanes.ts`, `itinerary.ts`, `itemCard.ts`, `player.ts` | Browser: selection both ways; move the Moment bar checks (check `guards.json` first) | L, medium |
| **4. Dragging in the close-up** (built) | Moves, waits, detours; what a wait does, while dragging and in the card; finer grid | `timelineEdit.ts`, `waits.ts`, `cameraKeys.ts`, `project.ts` (reads 0.1 %) | Unit: time → share → time for all six curves, with and without waits; the wait's sentence. Browser: one drag per kind | M–L, high |
| **5. Items on the map** (built) | The switch, pins, selecting, sliding along the leg, map menu, keyboard | New `view/mapItems.ts`, `EditorMap.ts`, `Route.ts` (nearest place near a share), `timelineEdit.ts` | Unit: place → share → place, on an out-and-back route and a run. Browser: `map-controls` | M, medium |
| **5b. View frames** (built) | A holding detour's view as a frame on the map: drag to move, pull to zoom, keyboard too | New `model/`, `view/` and `controller/viewFrame.ts`, `mapItems.ts`, `cameraStops.ts` | Unit: frame ↔ view. Browser: a drag, a corner, a finger, keys | M, medium |
| **6. Phones** (built) | Item card with − and +, which replaces the Moment bar there; the hint | `timelineBar.ts`, `player.ts`, `tips.ts` | `phone`: 44 px, no sideways scrolling, the hint shows once | M, low |
| **7. Teams and trip clock** (built) | *Camera with* lane and "camera is with Team Blue"; typing times from the timeline on computers and phones, what changed, "Move later legs too", days | `clock.ts` (what changed, shifting, days), a shared time control out of `itinerary.ts`, `legLanes.ts`, `follow.ts` | Unit: the four rules, shifting, days, meetings. `teams`, `clock` | M–L, medium |

**Stage 1 as built** (`docs/areas/timeline.md`). Decided on the way:

- *Preview & export* plays from the play head, and from the start when that is at the end; on phones always from the start. Another trip starts at 0:00.
- The dock is light like the editor; only the ground around the video stays dark. Its row is Play, time, *Map | Video*, then the preview's tools, which show only with the video.
- With a part selected the bar stays the whole video and dims the rest, instead of becoming the part.
- An export renders from a copy of the project and locks the editor, since the preview no longer covers it.
- Phones on their side (up to 500 px high) get the full-screen preview too: a dock beside the panel left no room for the video.
- On phones the play head is only in the preview; under the map the bar keeps its taps for legs and marks until stage 6.
- The ring follows the active team only, and isn't shown at 0:00, where it would lie on the first pin.

**Stage 2 as built** (`docs/areas/timeline.md` → Lengths). Decided on the way:

- The ending's handle is on its left edge and the bar's content moves left as it grows: at the right edge there is no room.
- A drag sticks to the play head and other teams' stops only; the team's own items move along.
- A switch or picture keeps its share of the *time* between two stops, so a change inside a leg (a wait, a curve) doesn't move it.
- *Video length* marks a fitted factor by a tiny extra amount in its last decimals, and only those trips use tenths. Factors now go from 0.05 to 25 (older versions of the app read them as 0.25 to 4).
- The field leaves out the export's still last frame, like the total time, and says so.
- Phones keep only the leg's handle under the map until stage 6; *Video length* works there too.
- Fixed on the way: an edit that changed automatic seconds (Leg length, hiding a stop) got no undo step.

**Stage 3 as built** (`docs/areas/timeline.md` → Close-up, Add at …). Decided on the way:

- With the video or the close-up showing, the leg's drawer lies over the list, not beside it: beside it would cover the picture.
- The video is about 610 px wide at 1366 × 768 with the close-up open (640 planned); in low windows the picture keeps 34–40 % of the height and the close-up scrolls; the close-up keeps room for the team's fullest leg, so the picture doesn't change size between legs.
- The close-up is a little longer than the leg when an item goes on after it (a circle on arrival, a banner).
- ‹ › count legs as the viewer sees them ("leg 2 of 4", a run is one). Points stay on the bar's strip: they aren't in *On screen*.
- A picked item is the panel's open card, so there is no second selection. The pause, the event and the photos can be picked too.
- A click leaves the keyboard on the timeline, so Space plays; Enter goes on in the card.
- A new camera move takes the video's zoom at that moment, also over the map; *Hold this view* and *Use this view* take what the picture shows.
- *Use the map's angle*, *Use map zoom* (a leg's own camera) and the opening's *Use the map's view* stay: they are not cards and say what they take.
- The rules of the Moment bar moved to `controller/moment.ts`, shared by the menu and the phones' bar.

**Stage 4 as built** (`docs/areas/timeline.md` → Dragging in the close-up). Decided on the way:

- Camera switches can't be dragged yet: the close-up doesn't show them. That comes with the *Camera with* lane (stage 7).
- A move's edge is on the side away from its point: left for "Ends here" and automatic moves, right for "Starts here", both for "Centred". The point itself moves with the item.
- Detours stop at each other with their flights, also those of the legs before and after; one that is dragged into a wait goes to its nearer side.
- The label lies over the close-up's title and the bracket in place of the times, so neither covers a lane. The dashed box shows for moves and detours too.
- A wait's stepper stops at the limit too (80 % of the leg). Waits of a file that are longer than that show as they play and the card says how long they are.
- *Make the leg … longer* adds what is still missing for the marker's old speed, and goes away once it was used.
- After a pause the close-up shows at least a second more, greyed: at the window's edge there would be no room to pull it on.
- Arrow keys: Shift moves by 0.1 s, Alt changes the length by 0.5 s, both by 0.1 s. The edges aren't tab stops of their own; the value is said by a status line.
- *Add at …* still puts new moves and waits on whole percents.

**Stage 5 as built** (`docs/areas/timeline.md` → Items on the map). Decided on the way:

- With a leg open only its items show; those of other legs come back as small icons when it is closed.
- The label of a drag has the close-up's words ("Lunch from 0:23.5 · 42 % of the way"), so both say the same.
- A drag sticks to the same things as in the close-up (the play head, arrival, other items, other teams' stops), within 6 px along the route.
- Picking or dropping an item on the map doesn't move the map, unlike a click in the close-up, which brings the leg into view.
- *Items* can't be pressed while *Edit on map* is on. In a trip without items it says how to add one.
- *Wait here* and *Camera move here* belong to the team whose line was clicked (the open one on a shared stretch), also when the camera is with another team; a move that wouldn't show is refused with the reason. They are in the long-press menu of phones too, and use whole percents like *Add at …*.
- More than three detours on one arrival (a stop passed several times) become a count.
- The leg isn't dotted while dragging, as the mock had it: the open leg is drawn wider already.

**Stage 5b as built** (`docs/areas/camera-detours.md` → The view as a frame). Decided on the way:

- Only the **picked** detour has a frame, and only one that holds a view: all of them at once would cover the map.
- The frame is the ground the video shows, not a fixed rectangle: with a tilt it is a trapezoid, and turned when the view faces another way than the map. Tilt and turn are changed in the card, not by the frame.
- A corner zooms about the middle, in the card's half steps (Alt: tenths). There are four corners, the mock had one.
- Its inside holds it only while it is small (a third of the map); a larger one is moved by its edge or its label, so the map can still be panned and its stops and routes clicked.
- A frame out of the picture leaves its label at the edge of the map; a click goes there. The map doesn't move by itself when a detour is picked.
- Found on the way: a drag that starts on something over the map can end with a click on empty map, which closed the leg. Dropped now, for the items too.

**Stage 6 as built** (`docs/areas/timeline.md` → Phones). Decided on the way:

- The play head is only in the preview, as in the mock. Under the map a tap picks, and *Preview* starts at the beginning, so a line there would say nothing.
- The Moment bar is two things now: **Add** in the preview (the menu of computers) and the **card** of what is tapped on the bar. The card also has legs (seconds, pause), the opening and the ending, which had no − and + in the preview before.
- With the camera's team not the one on the bar, *Add* still lists what is there; opening it switches the bar to that team.
- A pencil leaves for the panel, where typing and the map are needed (tilt, a place, times of day until stage 7).
- While a card is open upright, the tools (In/out, Export …) make room for it.
- The hint is used up when it shows, not only with × or Save, so it can never come twice. It counts changed values.
- Low windows (up to 500 px) get the card too, beside the picture, and the hint in it.
- Found on the way: "Ends here | Centred | Starts here" broke into two lines and stood left on every screen. It has a line of its own over the card's width now; *Pace*, *Route ahead of the marker*, *News* and *Teams close together* broke on phones too.

**Stage 7 as built** (`docs/areas/teams.md` → Typing times, `docs/areas/timeline.md` → Camera switches in the close-up). Decided on the way:

- The close-up's title shows the times as a button that opens the fields in a panel, instead of holding the fields: with the days and the lines they would take the lanes' room. The leg's ends on the bar and in the lane open the same panel.
- *Leaves* has an end of its own on the bar only where the team waited before (or on the first leg); elsewhere it is the arrival before it.
- The day shows on trips over a day, and after *On another day…* on shorter ones.
- The edited time itself warns too when it means the next day and the wait is longer than a night (12 h). "Leave with Team X" isn't offered any more for a team that has left before this one arrives.
- *Move later legs too* isn't offered when a time would go past the last day (31).
- The *Camera with* lane shows the video's own switches; news visits come on top and aren't in it.
- *Use this view* of a detour stays on while the video shows another team: it holds a place, which is right whoever is followed.
- Found on the way: finding 7 also hit *Leave with Team X* (it dropped the day); a switch to a deleted team kept a dead id until the file was opened again.

**Why the play head is stage 1:** everything else needs it, it helps everyone at once, and it changes no project data. It also settles the hardest question, whether video and timeline live well side by side, before any drag code exists.

**Why the map comes after the dragging:** it writes the same values through the same functions; only the way from a pointer to a place is new.

**In between:** the trip-clock bar is in video time from stage 1. Old versions of the app would round a wait's finer place (stage 4) to a whole percent: harmless.

*Camera handles on the timeline* and *Camera switches on the timeline* have left TODO.md.
