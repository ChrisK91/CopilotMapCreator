# History of batches

What earlier batches built, moved out of CLAUDE.md section 6. All of it is merged (up to PR #25); the features themselves are described in `docs/areas/`.

**Up to PR #18:** (faster e2e suites, English-only code, the design toolkit).

**PRs #19–#22 (branch `claude/gallant-hawking-gpjaqe`):** improvements for both users and the bugs from the review.
- For the amateur: the four steps to a video, the mini preview, export estimates with a wake lock and a slow-frame warning, several photos per stop, "bend point" wording.
- For the expert: bend-point legs as one leg, the video-wide camera (offset, look-ahead, blend share and curve), per-team export, leaderboard, events, the history list and named versions, reordering that carries legs.
- Fixes: stuck Undo, the frozen marker copy, the undrawn route after reopening the preview, stalls at bend points, `insertAfter` drift, zoom shown for whole-leg views, a part's caption at its end, the team marker in the caption, unique "Point n" names, Escape in dialogs, status notes overwritten by "Route ready.", dark timeline badges, the touch drag handle.
- The owner did **not** want a music track: don't add features that weren't asked for.

**Built after PR #22's review (Dec 2026):** smoothed camera and marker heights on terrain, flight arcs in 3D, news for the team on screen (camera visits), banners capped at 6 s with the newest winning, and the epic video re-scripted as a game show (three acts, calmer, photos only where they show the stop).

**For video editors and experts (Dec 2026, after PR #21):** camera steadiness, follow switches, perspectives, timecode tracks, markers and chapters, pictures at every arrival, text-only video on a key colour, points scoring. The preview's "Save image" is an icon on phones, so the bar keeps two rows with ⋯ More.

**Camera PR (branch `camera-improvements`, Dec 2026):** frame stepping in the preview (`,` `.`), a chosen start view, camera detours from the preview's Move bar (engine, timeline bands, CSV rows) and a fix: a camera step in a part's last pause now holds to the part's end instead of moving on to the next part's leg. Camera detours are also edited in the leg list (C2), and the camera can circle a stop while the marker waits (C3, orbit).

**Built from the camera and export review (Dec 2026), on PR #20:**
- For the amateur: camera presets ("Calm overview", "Close follow", "Chase cam", "Cinematic"), zoom names next to every zoom, a marker dot and look-ahead circle in the frame guide, a link from the camera settings to tilt and turn.
- From the UX review: camera-move ticks on the timeline, "Move" in the preview (add a move at this moment), a warning when the marker can leave the frame.
- For the expert and content creator: 25 / 30 / 60 fps, a bitrate choice ("High · for editing"), in and out points in the preview, camera moves along a leg (zoom, angle, look at a place), and map-only, plain-ground and green-screen videos.
