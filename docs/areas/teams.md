# Teams, trip clock and news

Several travellers or teams at once: shared stops and stretches, overlap of markers, leaderboard, events, points scoring, news from other teams (camera visits), and the trip clock (times of day, meet-ups).

## Requirements

- **Teams** (switched on in the ⋯ menu):
  - Teams run at the same time. Shared stops make routes split and join, and shared stretches stay in sync (`legKey` / `syncSharedLeg`).
  - When teams come close: *Group* (one marker with "+n"), *Side by side*, or *Combined* (one marker with a slice per team).
  - A team marker is the leg emoji (default), or the team's own text, emoji, flag or picture, with an optional travel-mode badge.
  - A single flag emoji is drawn from a bundled flag picture, because Windows shows flags as two letters.
  - The chips, settings, timeline and video legend all show the real marker.
  - Tapping the active team's chip opens its settings, and a new team opens its settings straight away.
  - A leaderboard in the video (two or more teams), events at the end of a leg (a banner, at least 3 s), and perspectives in the preview's **More** dialog (one video per team or everyone in view, without the follow switches).
  - **Points scoring** (advanced, a switch next to the leaderboard): awards and penalties on legs, with an optional note. The leaderboard then ranks by points. Given in a leg's Teams group (works on phones) or at the play head with *Add at …* → *Points …*.
  - Hiding a shared stop, or putting a stop into a shared stretch, says what it does to the other teams.
  - **News from other teams** (`video.news`, Video tab, shown when the camera follows a team): *Fly there* (new projects) visits a team for its event or noted points and flies back (`withVisits`); *Short note* keeps the camera ("Meanwhile · …"); *Show all* is how files from before behave. Photos show only for the team on screen. A banner shows 3–6 s, the newest wins.
- **Trip clock** (advanced timing): legs leave and arrive at times of day. It handles waits, late starts and meet-ups (a ring and a note), with a clock overlay in the video. Up to 31 days. *Night look after dark* gives the map another look from 20:00 to 6:00 (`docs/areas/looks.md`).
  - **Leaves** and **Arrives** can be typed in the leg's card, at a leg's end on the timeline, in the title of its close-up (computers) and in its card in a phone's preview. A typed time is solid, an estimated one dashed with "~"; ↺ goes back to the estimate. Trips over more than a day (or *On another day…*) have a day for each time.
  - A change says what it did: the wait, the next typed time, the video's length, a meeting gained or lost. A later time that no longer fits, or that now means the next day, gets a warning with one tap to leave right away. **Move later legs too (+44 min)** takes this team's later times along, once.

## Design

### Teams

Teams are optional (⋯ menu → Teams). A trip always has at least one team; with one team the app looks like a plain single-route editor.

- **Split:** "＋ Team" starts a new team at the active team's first stop. In the team settings it can instead copy the first *n* stops and legs ("Together until …"). From there the two lists differ, so the line splits.
- **Join:** at the end of a team's itinerary, *Join another team* offers *Meet Team X at …* (a new leg to the other team's stop) and, when the route ends at a stop the other team also visits, *Ride with Team X to …* (copies the other team's stops and legs from that stop). In edit mode, tapping another team's dot on the map also meets it there.
- **Shared stretches** are legs with the same start, end and mode (`legKey`). They are drawn once; the travelled part is the furthest team's progress. Changing the mode, GPX track or line of a shared leg changes it for every team on it (`syncSharedLeg`), so the line never splits by accident. Timing, camera and marker icon stay per team, because teams can reach the same place at different times.
- **Shaping points** added on a shared stretch go into every team that uses it, and so does a stop made on a shared GPX track.
- **Video:** all teams move at once; the video lasts as long as the slowest team. The camera follows one team or keeps everyone in view (`video.follow`, also switchable in the preview). Markers of teams that come close change smoothly with their distance on screen, so they never jump (`travelerData` in `view/mapStyle.ts`): "group" slides them into the leading marker with a "+n" badge, "side" lets them travel next to each other, "combine" melts them into one round marker with a slice per team (picture, or color and emoji); a slice grows as its team comes closer, rounded to eighths so only a few versions are painted. The video sets the default (`video.overlap`); each leg can override it (`leg.overlap`, "auto" = video setting). For a pair of teams, the earlier team's leg setting wins, then the later team's. With every team in view, the closest zoom is each team's own blended camera zoom, averaged over ±1 s of video, so a team starting a leg doesn't make the view lurch. Each team's leg camera still counts there (`teamArea` in `model/camera.ts`): a followed leg asks for its marker, a whole-leg view for its leg, a fixed view for its place and the marker, a camera step for its area (with the same 30 % moves); the areas blend from leg to leg like the cameras, and the frame fits all of them. Tilt and turn stay the video's (a leg's own angle and "turn with the route" need one followed team); the leg settings and the Video tab say so; with several teams each marker ring has the team color, and the leg caption turns into a team legend.

### Owner team of sections

Sections and parts are cut at the moment one team leaves a stop: `video.sectionTeam` (a select in the Parts dialog, default the first team). The followed team does not matter.

### Teams in the video

- **Leaderboard** (`video.leaderboard`, shown with two or more teams): finished teams in finish order with 🏁, then the rest by progress along their own route. Hidden during the opening.
- **Events** (`leg.event`): a banner above the caption when the team arrives at the end of that leg, for at least 3 s (`EVENT_SECONDS`) and at most 6 s even during a long wait (`EVENT_LONGEST`); the newest wins when banners overlap; in seconds mode, setting one gives the leg a pause of 3 s if it has less than 2 s.
- **Per team:** the preview exports one video per team, each following its team (`video.follow` is restored afterwards); file names end with the team's name.

### Points

- **Points** (`video.points`, `leg.points`: a share of the leg, ±points, a note; `model/points.ts`): an award sits at a share of its leg's travel (1 = on arrival), so it moves with pace and trip-clock changes; `timedAwards` finds its video time by searching the timeline once per change (memoised). The leaderboard then ranks by points (ties: finish order, then progress) and shows a "+n" for 3 s; a note becomes a banner like an event. *Points …* in *Add at …* opens a panel (team, − n +, Why, Give points; `pointsRow` in `controller/addMenu.ts`) that stays open while points are given; on a phone a tap on the cup in the preview changes them. A points stepper steps over 0 (±1 → ∓1; an award of 0 would do nothing), so a penalty is −1, and an award is removed with ×.

### News for the team on screen

`video.news` decides what happens to another team's news (events, noted points, arrival photos) while the camera follows one team. *Fly there* (new projects): `withVisits` (`model/follow.ts`) adds follow switches so the camera arrives as the banner shows, stays as long as it shows (3–6 s) and flies back; a visit that would start during another is left out (its news becomes a note), and the video's own switches inside a visit wait for its end. *Short note*: the camera stays and the banner starts "Meanwhile · Team X:". *Show all* (files from before): everything shows wherever the camera is. A team counts as on screen when the camera follows it or its marker is in the frame; photos of teams off screen don't show. Perspective exports use *Short note*.

### Trip clock

`project.timing.mode` is `"seconds"` (default: every leg lasts its own seconds, all teams start together) or `"clock"` (Video tab → Timing). In clock mode (`model/clock.ts`):

- **Times live on the legs** (`leg.depart`, `leg.arrive`, minutes after midnight, `null` = estimated). Legs already move correctly through every edit, split, join and ride-along, so no extra bookkeeping is needed. Splitting a leg with a shaping point gives the first half the departure and the second half the arrival.
- **Schedule:** `teamSchedule` walks a team's legs. An empty departure means "right after arriving", an empty arrival is estimated from the routed distance and an average speed per mode. Teams start at 9:00 by default. A time earlier than the one before it counts as the same day if it is at most six hours earlier; such a conflict (e.g. leaving before arriving) is pulled forward and flagged with ⚠. Anything earlier counts as the next day.
- **Waiting, late starts, detours and meet-ups need no extra rules:** they follow from the times. Two teams meet when one arrives at a stop while the other is there (`findMeetUps`). "Leave with Team X" copies the other team's departure from the same stop, with its day; it is only offered for one that leaves after this team is there.
- **Trip time → video time:** a piecewise linear `TimeMap`. Stretches where any team moves run at the chosen scale (seconds of video per trip hour). Quiet stretches (nobody moving) run at the same scale, or, with "skip quiet parts", take at most 0.8 s.
- `buildTimeline` gives both modes one interface (`duration`, `team(index, time)`, `clockAt`, `meetUps`), so the scene, camera, preview and export don't care which mode is on. A waiting team's camera holds and moves on to the next leg in the last 2 s of the wait.
- Video extras, each switchable: the trip clock (top right), waiting badges above markers, and a meet-up ring on the map with a short note.

### Typing times

One control everywhere: `legTimesField` (`view/legTimes.ts`), wired by `legTimes` and `openTimes` (`controller/legTimes.ts`); the rules are `model/legTimes.ts` (pure).

- **The four rules** are what `teamSchedule` does to the legs after a change; `timeNews` puts them into words (at most three lines and one warning): (1) estimated times follow; (2) a typed time stays and the wait changes; (3) one that is up to six hours too early moves to the arrival, by name, with *Leave at 12:40* to make that its time; (4) one that is more than six hours too early counts as the next day, with a warning, *Leave at …* and *Move later legs too*. The edited time itself warns when it means the next day and the team would wait more than a night (12 h) for it.
- **Days.** A stored time below 1440 has no day: the schedule places it. From 1440 on it is on that day of the trip and never goes to the next one. `typedTime` takes the first day that fits. Only a day that was *chosen* stays (one the time in the field didn't need, so typing on day 3 stays on day 3), and the warning then says which earlier day would fit too. A day that came with an estimate or that a time needed says nothing about the next one: 02:00 corrected to 14:00 is on day 1 again. The file format didn't change.
- **Move later legs too** (`shiftLater`) starts from the times as they were *asked for* before the change (`departAsked`, `arriveAsked` in `LegTimes`), not from where the schedule had pulled them, so going to and fro comes back exactly. Other teams never move.
- **One undo step.** The browser reports every digit, so digits typed while the field has the focus are one edit: the words compare with the trip before the first one, and `joinStep` (`controller/history.ts`) puts them into one step. A half-cleared field changes nothing; an emptied one is an estimate again.
- **The words** stand only where the time was typed and go away with any other change of times. A typed time that doesn't fit says so in every place, with what would (`standingNews`).
- **A run** (legs joined at bend points) leaves with its first part and arrives with its last; `teamSchedule` places the arrival by the run's departure, and the parts share the way by their estimates, so a run can be faster than those. Times that parts have of their own (from before a stop was hidden) are never erased by typing: they count while they fit between the ends (`timesWithin`), and the words say when they stop doing so. Only ↺ on *Arrives* clears them.
- **On the timeline** a leg's ends are `timeEdge` buttons (`view/timelineBar.ts`), no handles; the start only where the team wasn't just arriving. The panel lies over the dock, never on it (`showPanelOver` in `view/popover.ts`): it grows upwards with what a change did (and scrolls where the window is too low), its tip points down at the leg's end, which has a frame. It finds that end again after every redraw (`settle`), and moves sideways only when the end has left it, so it stays still while typing.
- **A deleted team** (`removeTeam` in `model/project.ts`): the switches and *Camera follows* that named it show everyone, as after opening the file again.
