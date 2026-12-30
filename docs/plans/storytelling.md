# Plan: storytelling, first batch (working document)

Items 1, 2, 12, 13, 5 and 6 of the list, as seven steps. Each step is one or more commits that leave the app working, and waits for your go. This file is removed when the batch is done.

| Step | What | List | Size | Needs |
|---|---|---|---|---|
| 1 | A photo is always seen | 1 | S | |
| 2 | Better names and an activity for GPX rides | 2 | M | |
| 3 | Photos and tracks stored once (nothing to see) | 12 | M | |
| 4 | Sharper photos | 12 | S–M | 3 |
| 5 | Paste, drop or link a photo | 13 | S–M | 4 |
| 6 | Add today's ride | 5 | M | 2 helps |
| 7 | Day title and day distance | 6 | S–M | 6 |

Each step: `npm run build`, the unit and browser tests of the touched code, a new or extended check that fails without the change, the `docs/areas` file and `TODO.md`, and one before/after image when something looks different.

**Questions** are marked **Q**. My recommendation applies unless you say otherwise.

---

## Step 1: a photo is always seen (built)

**Now.** A photo shows from the arrival for 2.5 s per photo, or for the whole pause if that is longer. It brings no pause, so it plays while the next leg runs. A part (day clip) that ends at that stop ends first.

**Then.** Adding photos gives the stop a pause as long as they show, and says so: "Added a pause of 2.5 s so the photo is seen." Removing them takes it back. A pause you set yourself is never changed.

**How.** `model/pause.ts` already does this for circles and events: add "photos" as one more reason (`needs`, `fitPause`). Call it when photos are added or removed, after *Trip from photos*, and when the seconds per photo change.

**Watch out**
- The video gets longer: six photos are 15 s. At most 30 s (the pause limit).
- On the trip clock no pause is added, as for circles: the times decide how long the marker waits.
- Existing trips don't change until their photos are touched.
- With several teams only the arriving team waits.

**Also found while planning** (by reading the code, not tried): photos on the **first** stop never show, because nothing "arrives" there.

- **Q1.** Pause as long as the whole slideshow, or a fixed short pause with the rest playing on the way? *Recommended: the whole slideshow.*
- **Q2.** First stop: show its photos at the end of the opening, with the marker waiting? *Recommended: yes, in this step.* It needs its own small change in the timeline.

## Step 2: GPX names and activity (built)

**Now.** Stops are called "Morning Ride start / end", and the ending card says "by gpx 📍".

**Then.**
- After an import the status line offers **Name the places**. One tap looks up the ends and renames only the generated names.
- A GPX leg has **Travelled by**: bike, walk, road, rail, boat. It sets the icon, the colour (unless you changed it) and the words on the ending card. It is guessed from the file's activity type, or from its speed, and can be changed.

**How.** `placeNameAt` (`services/geocoding.ts`) already does the lookup, one per second. New leg field `activity`, read with a default in `readLeg`; cutting and joining tracks keep it (`splitTrack.ts`, `joinTrack.ts`). The leg stays mode "gpx", so routing and shared stretches don't change.

**Watch out**
- The ends of a ride are often someone's home. That is why naming is a tap and not automatic: it sends those points to Nominatim.
- Two ends in the same village give the same name: number them.
- A file with no type and no times stays without an activity, and the card says nothing instead of "by gpx".

## Step 3: photos and tracks stored once (built)

**Why.** Photos are text inside the project. The autosave keeps the project in about 5 MB of browser storage, and undo keeps up to 80 full copies. At 1200 px a photo is roughly 150–400 KB as text (estimate), so a few dozen would break both.

**Then.** You see nothing. Saved files and share links stay as they are, with photos embedded.

**How.** Only the autosave and undo snapshots (`controller/history.ts`) replace each picture with a short reference. The pictures sit once in memory and in IndexedDB (`services/routeCache.ts` shows the pattern). The project model does not change.

**Watch out**
- **This is the step that could lose work**, so it goes alone and gets unit tests for undo, redo, reload and the old autosave format.
- Loading the autosave becomes asynchronous (`main.ts`): nothing may be saved before the restore is done.
- Without IndexedDB (some private modes) pictures stay embedded, as today.
- Unused pictures are removed only at start, and not ones added within the last day (another tab may hold them).

**GPX tracks too.** A ride keeps up to 2,000 points, roughly 45 KB of text. About 100 rides would fill the autosave without any photo, so tracks are stored once the same way (estimate).

**Built, with these changes** (details: `docs/areas/editor.md`, Undo history and versions)
- A picture or track is replaced by a reference in the autosave only once it is stored for sure; until then it stays in the save.
- A save with references has a key of its own, so an older version of the app never reads one.
- A new module and database (`services/blobStore.ts`) instead of the route cache's; the autosave moved to `controller/autosave.ts`.
- If photos can't be read at start, the app asks (*Try again* or *Open without them*) instead of going on without them.
- Unused pictures are removed only by a tab that is alone (Web Lock), not after a day.
- Project files up to 50 MB open now (planned for step 4), so that the app can open what it saves.

## Step 4: sharper photos (built)

**Then.** Stop photos are kept at 1200 px on the long side instead of 256. Markers and pictures on the map stay small.

**How**
- `shrink` (`view/images.ts`) and `photoPreview` (`services/photos.ts`).
- Where the browser can't write WebP, use JPEG; today it falls back to PNG, which would be several MB.
- Higher limit per photo in `model/project.ts` (project files up to 50 MB came with step 3).
- Decode only the photos near the current moment and drop old ones. Today every photo of the trip is decoded at once, too much for a phone at this size.

**Watch out**
- Photos already in a trip stay 256 px; only adding them again helps.
- An export must still wait for each photo, so no frame misses one.
- A trip with photos is too big for a share link and is shared as a file, as today.
- To check on your phone: memory with 30 or more photos.

- **Q3.** 1200 px, or 1920 px (sharp for a future full-screen photo, about twice the size)? *Recommended: 1200.*

**Built, with these changes** (details: `docs/areas/editor.md`, Arrival photos)
- 1200 px. The limit per photo stays 400,000 characters: a photo that would be longer loses quality first, then size.
- *Trip from photos* shares 45 MB among its photos, so that a long trip's file still opens.
- An export's warning names a photo that couldn't be decoded.
- Shared links open over the last trip only once it is kept as a version: a broken link used to delete its photos.

## Step 5: paste, drop or link (built)

**Then.** An open stop offers **Add photos** (files, as today), **Paste** and **From a link**.
- Ctrl+V adds a copied picture to the open stop, unless you are typing in a field.
- A picture dropped **on the stop's photo area** goes to that stop. Dropped elsewhere it starts *Trip from photos*, as today.

**How.** All ways end in one function: check type and size (15 MB), shrink, add, fit the pause (step 1). The link is fetched only on *Add*, without cookies or referrer. One line in the README's network table.

**Watch out**
- **Many sites don't allow loading their pictures from another page.** The app then says: "This site doesn't allow it. Copy the picture and paste it."
- A link to a web page (Instagram, Google Photos) is not a picture: say that.
- The site you link to sees your IP address.
- The *Paste* button asks for clipboard permission; how iPhone and Android behave has to be tried on a device.

**Built, with these changes** (details: `docs/areas/editor.md`, Arrival photos; `docs/areas/services.md`, Photo from a link)
- Copied pictures may have 50 MB. A copied or dragged link goes into the link field and is loaded only on *Add*.
- The browser doesn't say why a picture can't be loaded, so the message names both likely reasons.
- Files that no longer fit are named; before, they vanished without a word.
- Opening a project file now keeps the open trip as a version, as shared links do.

## Step 6: add today's ride

**Then.** When the trip already has a GPX ride, the top of the list shows **Add today's ride**, also above the fold on phones. Pick the file, and:
1. it is added and joined to the trip as an import is today,
2. a new section "Day 4" starts (and "Day 1" is named, the first time),
3. the preview opens on that day's part.

Undo takes it all back in one step. Earlier days are already drawn in each part, so nothing is needed for that.

**How.** Uses `addTracks` / `joinTracks` and `startSection` (`model/sections.ts`). The ride's date is kept on the leg (`leg.date`, from the file), and the day number is counted from the first ride, so **a rest day is skipped by itself** (Day 3, then Day 5). Without dates it is the last day plus one. The name can be changed.

**Watch out**
- **The limit of 32 parts goes** (`MAX_PARTS`). Cuts sit on stops, so the stop limit bounds them already. Sections, Trip as text and the parts dialog are checked with more than 32.
- The **100 stops** stay: with joined rides that is about 99 days.
- Two files from one day make one day.
- GPX times are UTC; the date is taken in your device's time zone. A ride around midnight abroad may need its name changed.
- Posted clips don't change, but if you export Day 3 again after adding Day 4, it no longer ends like the last part.

- **Q4.** If today starts away from where yesterday ended (a train in between), where does that hop go? *Recommended: at the start of today's clip*, because yesterday's is already posted.
- **Q5.** Show the button only once there is a GPX ride (keeps the start simple), or always? *Recommended: only then.*

## Step 7: day title and distance

**Then.** For day sections:
- the title card reads **Day 4** with "Innsbruck → Bolzano" (no "of 4": the total isn't known yet),
- the label at the start of a part reads "Day 4 · …" instead of "Part 4/4 · …",
- **every** day clip ends with **86 km**, "Day 4 · 412 km so far". Today only the last part gets a distance card, and it shows the trip total.

The whole-trip video ends with the total, as today. Sections that aren't days look as before.

**How.** `titleCards` (`model/sections.ts`) and the ending card (`view/scene.ts`); the distance of a day comes from the route stretch each part already knows (`Part.ways`).

**Watch out**
- The card needs the part's ending overview to be on (it is by default).
- With several teams, shared stretches count once, as today.
- Check the card in 9:16 next to a photo.

---

## Delivery

- **Q6.** One pull request for the batch, or two (steps 1–5 photos and fixes, 6–7 days)? *Recommended: two*, so you can use the first while the second is built.

Not in this batch: full-screen photos, miles, kilometres counting up during the ride.
