# Area docs

The full requirements and design of each area of Waypoint Slop. These files are not loaded at the start of a session (CLAUDE.md, AGENTS.md and ARCHITECTURE.md are): read the one for the area you change, and name it in subagent briefs. Each file has **Requirements** (what the app must do, from the owner's point of view) and **Design** (how and why it is built that way).

| File | Covers |
|---|---|
| [camera.md](camera.md) | Video camera, leg cameras, camera steps and blends, presets and zoom names, start view, steadiness, follow switches, fast legs, screen distances |
| [camera-moves.md](camera-moves.md) | Camera moves along a leg (`leg.keys`) and waits along a leg (`leg.waits`) |
| [camera-detours.md](camera-detours.md) | Camera detours (`leg.cameraStops`) and circling a stop |
| [timeline.md](timeline.md) | The timeline under the map |
| [markers.md](markers.md) | The moving marker, shapes, team markers, flags, marker path, on-screen text, stop names |
| [export.md](export.md) | MP4 export, options, layers, perspectives, timecode, markers and chapters, in/out, parts, estimates |
| [teams.md](teams.md) | Teams, the video's team features, points, news, trip clock |
| [3d.md](3d.md) | 3D view, terrain heights, flight arcs |
| [services.md](services.md) | Routing, search and flights, trip from photos |
| [editor.md](editor.md) | Itinerary, bend points, selection, editing, status line, getting started, undo and versions, reordering, Style tab |

Pitfalls and lessons learned, by area: [../pitfalls.md](../pitfalls.md) (read the section for the area you change).

Earlier batches: [../history.md](../history.md).
