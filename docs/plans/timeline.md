# Plan: an editing timeline

Status: proposal, nothing built. Mocks are in `docs/plans/timeline/` (HTML and PNG). The questions for the owner are at the end.

## In short

- **The missing piece is a play head, not more handles.** Today you change a time in one place and check it in another (the preview, which covers the timeline). Put the two together first.
- **No second live map is needed.** On a computer the preview only covers the map; the list beside it stays usable. If the timeline stays visible under the preview, the preview *is* the editor's live picture.
- **Recommended layout on a computer: the whole video as one bar, plus a close-up of one leg** (C below). It fits the data: every move, wait and detour is stored on a leg (a run), not on the video.
- **Recommended on phones: a reduced version** (play head, tap an item, − and +). A vertical, scroll-to-scrub list is the right shape if phones should get full editing, but it is a view of its own and comes last.
- **The timeline owns *when* and *how long*; the leg's card owns *what*.** The preview's Moment bar goes on computers, so there are two views of one thing, not four.
- **Fix one defect whatever is decided:** camera switches don't move along when a leg gets longer (see Findings).
- **Stages 1 and 2 are most of the value.** Stopping there is a sound outcome.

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
7. **Speed is fine.** Describing a frame while a leg's length changes takes 1–4 ms (2 teams × 33 legs: 4 ms; playing it: 13 ms). A live picture during a drag is realistic; the map drawing on weak graphics is the limit, not our code.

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

`layouts.png` shows them with the same trip; B and C also have full mocks.

| | Good | Weak | Phone |
|---|---|---|---|
| **A. One bar, improved** | Smallest step, always in view | Marks crowd; a 2 s item is too small to drag | Yes, as an overview |
| **B. Track editor** (lane per kind, whole video) | Familiar to video editors; everything at once | Tiny items, so zoom and sideways scrolling; mostly empty lanes; teams × lanes explode | No |
| **C. Whole video + close-up of a leg** ★ | Readable at any trip length; no scrolling; one selection with the list; other teams stay thin | One leg at a time; two scales to understand; 330 px high when open | The bar yes, the close-up no |
| **D. Storyboard** (card per leg with a still) | Friendliest; works on phones | No time inside a leg; stills cost a map drawing each; doubles the itinerary | Yes |
| **E. Itinerary stretched over time** (vertical) | One list instead of two views; room for names; touch scrolls naturally | Long; short legs still need a minimum height; poor for comparing teams | Best |
| **F. On the map** | Matches "at this place"; intuitive for waits and detours | No seconds, no lengths; crowded on short legs and round trips | Hard to hit |

**C on computers.** A leg is 2–20 s, so at 890 px an item of 1 s is 45 px or more: big enough to drag and label, without zoom controls. The overview answers "where am I", the close-up "what happens here". B is the traditional answer and suits people from Premiere, but asks everyone else to learn zoom and scroll. D adds little to the itinerary. F is a good later addition for waits and detours (the TODO's numbered frames go that way).

### Screen budget

| Window | Today | C closed | C with the close-up |
|---|---|---|---|
| 1440 × 900, 16:9 video | 990 px wide | about 990 px | about 830 px |
| 1366 × 768 | about 910 px | about 910 px | about 640 px |

The figures are the video's width: 990 px today is measured, 830 px is from the mock, the others are worked out. The close-up is closed until a leg is picked and can be folded; that also keeps the first view simple.

## Design (recommended)

**One dock, two pictures.** The dock (play button, time, *Map | Video*, bar, close-up) sits under the picture. *Video* is today's preview; *Map* the editor map. *Preview & export* opens *Video* and plays. The play head stays when you switch. On computers this replaces the preview's position slider and Mini.

**Bar.** The whole video including opening and ending, in video time, always. With the trip clock the labels are times of day and a skipped quiet stretch is a narrow break. Click to move the play head. Lanes the trip doesn't use aren't there.

**Close-up.** Lanes *Marker* (travel, waits, pause), *Moves* (with the zoom as a thin line), *Detours*, *On screen* (event, wait caption, photos); empty lanes are left out. Picking an item opens its existing card in the panel, and the other way round.

**What a drag writes:**

| Item | Drag the end | Drag the item | Reset |
|---|---|---|---|
| Leg (a run counts as one, shared out over its parts) | `duration`, ✎ | – (the order is set in the list) | ↺ auto |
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

### Who edits what

| Place | Keeps | Loses |
|---|---|---|
| Timeline | When and how long; add at the play head | The Edit/Watch popover (a click selects and moves the play head) |
| Leg card and drawer | What: zoom, angle, place, motion, note; exact numbers | The move card's small span strip (computers) |
| Moment bar | Phones: becomes the item card (P1) | Computers: goes, once "Use this view" is in the card and "Add at 0:27.2" in the dock |
| Mini | – | Goes on computers |

### Phones

`phones.png`. **P1 (first):** video, play button, bar with play head (drag anywhere on it), and the picked item with 44 px − and +. It reuses today's bar and detail line. **P2 (later, if wanted):** the trip from top to bottom under a fixed play head line; scrolling scrubs; the picked item has two 44 px handles. Its weak spots: a drag on a handle competes with scrolling, scrolling triggers map drawing constantly, and a 9:16 video, the usual phone format, leaves half the width.

## Weaknesses and risks

- **Who is it for?** The experts, the smallest group. For a holiday maker the leg stepper is enough. Only the play head and "make it 30 s" help everyone.
- **It can work against "simple first".** The dock must look no busier than today's bar until a leg is picked.
- **The preview's double role.** Today it is a dialog with its own keys, parts, range and focus. Making it a view beside a live timeline is the riskiest change; most browser specs open it.
- **More ways to break timing.** Dragging makes legs hand-set, and those no longer follow the pace. ✎ and ↺ must stay visible.
- **Precision:** a drag is worse than a stepper for "exactly 2 s". Both stay.
- **Browser drag tests** are slow and fragile; the arithmetic belongs in unit tests.

**Not worth building:** a graph editor for zoom or motion curves (six curves do it); dragging fly-in and fly-out; reordering legs on the timeline (it re-routes; the list does it); selecting several items; editing times of day by dragging, at least at first; a full track editor.

**Simpler alternative:** stages 1 and 2 only. The bar with a play head under the video, leg and pause handles, and the cards as they are. Roughly a third of the work.

## Stages

Each is one PR. File formats stay compatible throughout: only values that exist today are written. Sizes: S up to 300 changed lines, M up to 800, L more.

| | Scope | Code | Tests | Size, risk |
|---|---|---|---|---|
| **1. Play head** | Bar in video time with opening and ending; it stays under the preview; play, click to seek; *Map \| Video*; play head remembered. Phones: the bar replaces the slider in the preview. No new editing | `timelineBar.ts`, `timelineMarks.ts` (one time scale), `player.ts` (time moves to a shared store, no longer modal on computers), `miniPreview.ts` goes, `index.html`, `styles.css` | Unit: scale and marks in both modes. Browser: `timeline`, `editor`, `phone` | M–L, medium |
| **2. Lengths** | Live picture while dragging; handles for pause, opening, ending; one handle per run; Escape; switches and pictures keep their place; "Video length: 30 s" sets the pace | New `model/timelineEdit.ts`, `model/pace.ts`, `editor.ts`, `history.ts` | Unit: every write and its inverse, keeping place, undo. Browser: one drag, one undo step | M, medium |
| **3. Close-up** | The lanes of the picked leg, selection shared with the list, add at the play head, "Use this view" in the card; Moment bar goes on computers | New `view/legLanes.ts`, `itinerary.ts`, `itemCard.ts`, `player.ts` | Browser: selection both ways; move the Moment bar checks (check `guards.json` first) | L, medium |
| **4. Drag in the close-up** | Moves, waits, detours; finer grid for places | `timelineEdit.ts`, `waits.ts`, `cameraKeys.ts`, `project.ts` (reads 0.1 %) | Unit: time → share → time for all six curves, with and without waits. Browser: one drag per kind | M–L, high |
| **5. Phone item card (P1)** | − and + for the picked item; the Moment bar becomes this card | `timelineBar.ts`, `player.ts` | `phone`, 44 px and no sideways scrolling | M, low |
| **6. Teams and trip clock** | *Camera with* lane, "camera is with Team Blue" in the close-up, clock labels in video time for items | `follow.ts`, `clock.ts`, `legLanes.ts` | Unit: clock and skipped stretches. `teams`, `clock` | M, medium |
| **7. Vertical list (P2)** | Only if chosen | New view | `phone` | L, high |

**Why the play head is stage 1:** everything else needs it, it is useful to everyone at once, and it changes no project data. It also settles the hardest question, whether video and timeline live well side by side, before any drag code exists. If finding 1 bothers you now, its fix can go first as a PR of its own (S).

In stage 1 the trip-clock bar already switches to video time, because the play head needs it. In stage 4, old versions of the app would round a wait's finer place to a whole percent: harmless.

## Open questions

Ordered by how much they change the plan; recommendation first.

**Round 1: the shape**

1. **Which layout on computers?** (`layouts.png`) C whole video + close-up · A one bar · B track editor · E vertical list
2. **What do phones get?** (`phones.png`) P1 reduced · P2 vertical list · today's bar only
3. **Where does the video play?** (`desktop-closeup.png`) In place of the map · small beside the map · preview stays separate
4. **How far should this go?** Stages 1–2, then decide · all through 6 · only the play head

**Round 2: how editing behaves**

5. **What happens to camera switches and pictures when a leg gets longer?** (`hard-cases.png`) Move along · stay · choose each time
6. **Does the preview's Moment bar go on computers?** (`desktop-closeup.png`) Yes · keep both
7. **When a wait is stretched, what gives?** (`desktop-closeup.png`) The marker travels faster · the leg gets longer
8. **What can be dragged with the trip clock?** (`hard-cases.png`) Waits and camera items · also times · nothing

**Round 3: details**

9. **Does the close-up open by itself when a leg is picked?** Only via a button, then remembered · always
10. **Add "Video length" (make it 30 s)?** Yes, in stage 2 · no
11. **Does Mini go when the video can play in place of the map?** Yes · keep it
