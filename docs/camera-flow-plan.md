# Camera flow: implementation plan

Reviewed by Opus against the code and revised. "You" is the owner. Line numbers are from commit `78b3251`.

## Your decisions

1. **Arrival zoom:** a smarter speed limit, so the set zoom is reached by the landing.
2. **Pauses:** a pause holds the camera, which moves on at its end. All projects.
3. **GPX files that meet:** join automatically, with a message and Undo.
4. **Circle:** sets the pause itself (only ever longer). Speed and easing are yours to set.
5. No public users yet, so old files need little care.

6. A zoom on arrival that needs a pause gets a 2 s one, says so, and can be undone.

A smooth video comes first: no jumps, pop-in, flashes or jitter.

## Progress

Working document for branch `camera-control-improvements`; delete it when all is done.

- [x] Batch A
- [x] Batch B (also: Free 3D turn-with-route bearing flips ~145° in one frame at an out-and-back summit, found during A)
- [x] Batch C
- [ ] Smoothness left from B (both older than this branch): a fast leg straight into a close *Whole leg* view without a pause snaps (22-70 levels/s); *Close follow* + *Very steady* wobbles 0.4 levels at sharp bends
- [ ] Batch D
- [ ] Final review, README

## The batches

- **A. Small fixes:** airport codes, phone warning, keeping GPX tracks, joining GPX files.
- **B. Arrivals:** pauses hold, speed limit, zoom on arrival.
- **C. Circle:** speed, easing, its own pause.
- **D. Bigger additions:** a stop on a GPX track, reusing a leg's camera.

## Rules for every batch

- Branch `camera-control-improvements`. One batch at a time, pushed after each batch's review. No PR unless asked.
- Read the area's `docs/areas` file and `docs/pitfalls.md` section first; update the area file in the same commit.
- `npm run build` before every commit; run only the tests of touched code. Each new check must fail without its change. Guards in `tests/guards.json` stay.
- Check camera changes frame by frame.
- One side-by-side before/after image per batch, phone and computer.
- Your GPX files stay out of the repository.

---

## Batch A: small fixes

### A1. Airport codes
- `lookupAirport` reads `extratags.iata`; the live server now has it in `namedetails.iata`.
- `services/geocoding.ts`: send `namedetails=1` with extra tags and add it to the result type. `services/flights.ts`: match `namedetails?.iata ?? extratags?.iata`.
- Test: the fake (`tests/browser/fakes/api.ts:81`) answers like the live server.

### A2. Circle without enough pause: warn on the phone too
- Move the arithmetic of `orbitWait` (`view/stopsField.ts:281`) into `model/cameraStops.ts`.
- Show the same words and one-tap *Pause N s* in `detourBody` (`controller/phoneCard.ts:276`), using `setLength(project, { kind: "pause", … })`.
- Test: `creator-circle.spec`, phone.

### A3. Removing or moving a stop keeps GPX tracks
- Cause: the removed stop takes the leg before it, and `newStart` drops any GPX track after it (`model/project.ts:874`).
- If the leg after the removed stop is under 50 m without a track, drop that leg instead.
- A GPX leg whose new start is within 50 m of its first point keeps its track. Same rule in `moveStopInTeam`.
- When a short leg goes: keep the longer pause, and say what else went (event, camera step, detours, photos).
- `removeStopFromTeam` returns what it dropped; `editor.ts` `removeStop` builds the status from that. Stop positions are an optional argument, so existing tests still call it.
- Tests: `project-files.test.ts`, the three-leg case.

### A4. Join GPX files on import
- `importTrip` (`controller/editor.ts:252`): if the team's last stop is within 50 m of the track's start, add only the end stop and the GPX leg. No stop is moved.
- Two undo steps: the separate import, then the join. So Undo keeps the file and takes back only the join.
- Status: "Joined to Wandern end (2 m apart)."
- Several files at once (`multiple` on `#gpx-trip`), sorted by first time (`parseGpx` returns it), else by name; all joins are the second step.
- Tests: 3 m apart joins; 80 m apart stays separate; Undo after a join.

---

## Batch B: arrivals

Built in this order, because the later numbers depend on pauses holding.

### B1. A pause holds the camera
- Cause: the move to the next leg is spread over the whole pause (`model/timeline.ts:99`; trip clock `model/clock.ts:357, 368`).
- One shared function: the camera holds, then moves on over the last **2 s** of the pause (the whole pause if shorter). Fixed, not "about 1.5 s": a flight followed by a walk would rush.
- Trip clock: if a wait is shorter than the move, the move starts before the arrival, so the camera doesn't cut.
- *Zoom in* and *Hold this view* added during a pause fit their stay to it, or lengthen the pause, so the camera doesn't leave while they "stay".
- Legs without a pause and camera steps play as before.
- Text: the sentence at `index.html:268` and the comment at `itinerary.ts:528`.
- Check: turn with the route, every team in view, parts, follow switches, detours.
- Tests: `timeline.test.ts`, `leg-times.test.ts` (a 0.2 s wait), *Zoom in* in a 4 s pause.

### B2. Speed limit near arrivals (one commit)
- **Only where wanted:** runs with a zoom on arrival, or followed by a much slower run (under half the pace). Ordinary stops behave as today, or the zoom wavering comes back.
- **Fade, not a shorter window:** over the last 2–3 s of such a run, blend smoothly from the limited zoom to the wanted one.
- After landing, the previous run's pace no longer counts, and the blend aims at the next run's own pace (set `nextStart` when the limit is on). If it can't be found, use today's pace.
- Without a pause, the move to the next leg must respect the limit too. Today's code skips it there.
- **Accept when:** zoom changes at most about 5 levels/s; scrolling at most about 2 × the limit near a paused arrival; the set zoom is reached within 0.5; the wavering guard test passes; level changes on its fixture stay at 1.
- Legs without a pause get their own measured numbers.
- With linear marker motion the limit stays, and B4 warns.
- **If these numbers can't all be met, stop and show the measurements.**

### B3. Zoom on arrival
Replaces "Zoom changes along the leg", including the start time you missed.
- **Stored as a camera move at 100 %** (`{ at: 1, zoom, seconds: 3, anchor: "end" }`), so it has the timeline, phone card, *Takes*, dragging and Undo already. `leg.zoomEnd` goes; `readLeg` converts it.
- Allow 1 in `readKeys` (`project.ts:302, 312`), `LIMITS.move` (`timelineEdit.ts:243`), `freeKeyAt` and `moveSpot` (`cameraKeys.ts:27, 114`) and the panel stepper. This also gives moves that end exactly on arrival.
- With *Flowing* on, *Takes* is ignored today: add a holding point where the move starts.
- UI: a checkbox, zoom and *Takes* (default 3 s). It zooms **in** (next leg's zoom if closer, else +2) and adds a 2 s pause when needed (see *Still open*). On the trip clock it only warns.
- A leg with 8 moves already: the checkbox is off and says why.
- Note in the docs: a first length on a leg slightly changes how its other moves are timed.

### B4. Say when a zoom is cut short
- "Too fast for zoom 10: shows 7.2", with *Keep my zoom for all legs*.

---

## Batch C: circle

### C1. Speed and easing
- `StopView.speed?` (°/s, 15–120) and `StopView.curve?`.
- **No speed set = as today:** the turn fills the stay, at most 45°/s. A chosen speed finishes earlier and then holds still. A flat video's push-in still uses the stay.
- The way back uses the higher of the speed and 45°/s, so slow circles don't need a 12 s return.
- `applyStops` passes a share of the stay into the orbit; that changes with it.
- UI (panel and phone): *Turns*, *Speed*, "360° takes 4 s", and the curve chip.
- **Check first:** map and terrain tiles at the *peak* speed (up to about 1.9 × the average with Snappy); lower the maximum if gaps show.

### C2. The circle sets the pause
- `fitOrbitPause(project, team, lead, stop, endsVideo)`: pause = the longer of the current one and fly-in + stay (+ way back at the video's end).
- Call it from every way of making or changing a circle, including inside `setPlace` and `setMarkLength` (so a drag is one undo step), the *At* stepper, arrow keys and the "Stay N s" fix.
- At a wait: change it through `editWaits`; if it doesn't fit in the leg, warn.
- Offer *Circle the stop* in the last 5 % of a leg too ("Adds a pause"), not on the trip clock. In a flat video, a *Switch to Tilted* link.

---

## Batch D: bigger additions

### D1. Make a stop on a GPX track
- Route menu on a GPX leg. Splits at the nearest point; on out-and-back tracks, the open leg's play head picks the pass, else the first pass.
- Event, pause and camera step go to the second half. Moves, waits, detours and points go to their half, rescaled. The second half starts at the zoom reached at the split.
- Hand-set durations split by distance; automatic ones are worked out again. Needs its own path, because splitting normally drops detours. Teams sharing the leg get the same split.

### D2. Use this leg's camera for later legs
- Copies view, zoom, zoom on arrival, motion, flowing and angle to later legs of the same travel mode.

---

## Risks

- **B2 is the least certain item.** Measured alternatives trade zoom speed against map scrolling; near an arrival the map will scroll up to about twice the limit.
- **B1 changes how every project plays.** You accepted this.
- **A longer pause lengthens the video** and shifts other teams.
