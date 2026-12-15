import { fitPoints, mix, overviewFrame, sceneCamera, teamsZoomLimit, type Camera, type FrameSize, type TeamState } from "../model/camera";
import { cameraAngle, isFree, terrainOn } from "../model/view3d";
import { pathKm } from "../model/geo";
import { MODES } from "../model/modes";
import { legKey } from "../model/project";
import { Route } from "../model/Route";
import { buildTimeline, formatClock, formatWait } from "../model/clock";
import { stopById } from "../model/project";
import type { Aspect, LatLng, Project } from "../model/types";
import { attributionFor, legEnds, pictureData, routeData, stopData, travelerData, type TripData } from "./mapStyle";
import type { OverlayInfo } from "./overlay";
import { partDuration, type Part } from "../model/parts";

/** Frame sizes in CSS pixels; the short side is always 540 so preview and export match. */
export const SHORT_SIDE = 540;
const ASPECT_SIZE: Record<Aspect, [number, number]> = {
  "16:9": [960, 540],
  "9:16": [540, 960],
  "1:1": [540, 540],
  "4:5": [540, 675],
};

export function frameSize(project: Project): FrameSize {
  const [width, height] = ASPECT_SIZE[project.video.aspect];
  const hasTitle = Boolean(project.video.headline || project.video.subtitle);
  const free = isFree(project.video);
  return { width, height, insetTop: hasTitle ? 0.18 : 0, ...cameraAngle(project.video), free, turnWithRoute: free && project.video.view3d.turn === "route" };
}

/** Everything needed to draw one video frame. */
export interface FrameState {
  camera: Camera;
  data: Required<TripData>;
  overlay: OverlayInfo;
  space: string;
  /** Pictures used in this frame, so they can be decoded before drawing. */
  images: string[];
}

/** How long a meet-up stays highlighted (video seconds). */
const MEETUP_SECONDS = 2.2;

/** Seconds over which the marker fades into a new leg's look. */
const MARKER_FADE = 0.5;

/** How long the "Part 2/4 · Berlin → Prague" label stays at the start of a part. */
const PART_LABEL_SECONDS = 3;

/**
 * One frame at `at` seconds into the video. With a `part`, `at` counts from the start of
 * that part: it has its own opening and ending, framed on its stretch of the route.
 */
export function describeFrame(project: Project, routes: Route[], paths: LatLng[][][], at: number, part: Part | null = null): FrameState {
  const { video, theme, teams, timing } = project;
  const frame = frameSize(project);
  const timeline = buildTimeline(project, routes, paths);
  const duration = timeline.duration;
  // Time on the whole video's timeline, and the opening/ending share (of the part, or of the whole video).
  let time = at;
  let phase = timeline.phase(at);
  if (part) {
    const length = part.end - part.start;
    time = Math.max(part.start, Math.min(part.end, part.start + at - part.intro));
    phase = {
      intro: part.intro && at < part.intro ? at / part.intro : null,
      outro: part.outro && at > part.intro + length ? Math.min(1, (at - part.intro - length) / part.outro) : null,
    };
  }
  const clockMode = timing.mode === "clock";

  const waitingByTeam = new Map<(typeof teams)[number], number | null>();
  // Where every team is, and how much of each leg is travelled (shared legs: the furthest team).
  const states: TeamState[] = teams.map((team, t) => {
    const route = routes[t] ?? new Route([]);
    const { moment, waiting } = timeline.team(t, time);
    waitingByTeam.set(team, waiting);
    return { team, route, moment, point: !route.isEmpty && team.legs.length === route.legStarts.length - 1 ? route.pointAt(moment.progress) : null };
  });
  // In a part, the camera stays with the part's last leg instead of moving on to the next
  // one (which opens the next part); otherwise it would zoom there and back for the ending.
  const forCamera = (state: TeamState, t: number): TeamState => {
    if (!part || part.lastLeg === null || t !== part.team || state.moment.legIndex < part.lastLeg) return state;
    const beyond = state.moment.legIndex > part.lastLeg;
    return { ...state, moment: { ...state.moment, legIndex: part.lastLeg, legT: beyond ? 1 : state.moment.legT, blend: 0 } };
  };
  const travelled = new Map<string, number>();
  states.forEach(({ team, moment }) => team.legs.forEach((_, i) => {
    const share = i < moment.legIndex ? 1 : i > moment.legIndex ? 0 : moment.legT;
    const key = legKey(team, i);
    travelled.set(key, Math.max(travelled.get(key) ?? 0, share));
  }));

  // Opening: the whole trip (or part), then the camera flies to the first leg. Ending: back out to it.
  const ease = (t: number) => { const x = Math.max(0, Math.min(1, t)); return x * x * (3 - 2 * x); };
  // With every team in view, the zoom limit is averaged over the surrounding two seconds,
  // so a team starting a leg with a different zoom doesn't make the whole view lurch.
  const followsAll = teams.length > 1 && !teams.some((team) => team.id === video.follow);
  let zoomLimit: number | undefined;
  if (followsAll) {
    const samples = [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1].map((offset) => {
      // Within a part, only its own window counts.
      const at = Math.max(part ? part.start : 0, Math.min(part ? part.end : duration, time + offset));
      return teamsZoomLimit(teams.map((team, t) => {
        const route = routes[t] ?? new Route([]);
        const { moment } = timeline.team(t, at);
        return forCamera({ team, route, moment, point: !route.isEmpty && team.legs.length === route.legStarts.length - 1 ? route.pointAt(moment.progress) : null }, t);
      }), frame);
    }).filter(Number.isFinite);
    if (samples.length) zoomLimit = samples.reduce((sum, zoom) => sum + zoom, 0) / samples.length;
  }
  const tripCamera = sceneCamera(states.map(forCamera), video.follow, frame, zoomLimit);
  const overview = (insetBottom = 0) => fitPoints(part?.focus.length ? part.focus : routes.flatMap((route) => route.points), overviewFrame(frame), 14, insetBottom);
  // The distance card closes the whole video, or the last part.
  const showStats = video.stats && (!part || part.index === part.count - 1);
  const camera = phase.intro !== null ? mix(overview(), tripCamera, ease((phase.intro - 0.35) / 0.65), frame)
    // The ending keeps the lower part free for the distance card.
    : phase.outro !== null ? mix(tripCamera, overview(showStats ? 0.24 : 0), ease(phase.outro / 0.6), frame)
    : tripCamera;
  const quiet = phase.intro !== null || phase.outro !== null;
  const moving = states.filter((state) => state.point);
  const marks = video.traveler.show
    ? moving.map(({ team, moment, point }) => {
      const t = teams.indexOf(team);
      // In a part, the marker keeps its last leg's look: the part ends as it leaves the stop.
      const legIndex = part && part.lastLeg !== null && t === part.team ? Math.min(moment.legIndex, part.lastLeg) : moment.legIndex;
      const leg = team.legs[legIndex];
      // With several teams the marker ring shows the team color, so teams stay recognisable on shared legs.
      const waiting = clockMode && timing.showWaiting ? waitingByTeam.get(team) : null;
      // The marker shows the team's picture, else its own text, else the leg's emoji. With its
      // own marker, a small badge can show the travel mode.
      const own = Boolean(team.image || team.mark);
      const look = (l: typeof leg) => ({
        icon: team.mark || l.icon, color: team.image || teams.length > 1 ? team.color : l.color, image: team.image,
        mode: own && team.modeBadge ? l.icon : "",
      });
      const now = look(leg);
      // A new leg's look (e.g. 🚆 → ✈️) fades in over the first half second instead of switching.
      const before = legIndex > 0 && legIndex === moment.legIndex ? look(team.legs[legIndex - 1]) : null;
      const changes = before && (before.icon !== now.icon || before.color !== now.color || before.mode !== now.mode);
      const fade = changes && moment.elapsed !== undefined ? Math.min(1, Math.max(0, moment.elapsed / MARKER_FADE)) : 1;
      return {
        point: point!, ...now,
        ...(fade < 1 ? { from: before!, fade } : {}),
        badge: waiting && waiting >= 1 ? `⏸ ${formatWait(waiting)}` : "",
        overlap: leg.overlap,
      };
    })
    : [];

  // Caption: the followed team's leg; with several teams in view, a small legend instead.
  const followed = moving.length === 1 ? moving[0] : moving.find((state) => state.team.id === video.follow);
  let caption: OverlayInfo["caption"] = null;
  if (video.legCaption && followed && !quiet) {
    const t = teams.indexOf(followed.team);
    const leg = followed.team.legs[followed.moment.legIndex];
    const [from, to] = legEnds(project, t, followed.moment.legIndex);
    if (leg && from && to) caption = { icon: leg.icon, text: `${from.name} → ${to.name}`, color: leg.color };
  }
  const legend = video.legCaption && !followed && !quiet && moving.length > 1
    ? moving.map(({ team, moment }) => ({ icon: team.legs[moment.legIndex].icon, text: team.name, color: team.color }))
    : null;

  // Meet-ups: a ring that grows around the stop and a short note at the top.
  const pulses: GeoJSON.Feature[] = [];
  let toast: OverlayInfo["toast"] = null;
  if (clockMode && timing.showMeetups) {
    for (const meetUp of timeline.meetUps) {
      const age = time - meetUp.at;
      if (age < 0 || age > MEETUP_SECONDS) continue;
      const stop = stopById(project, meetUp.stopId);
      if (!stop) continue;
      const share = age / MEETUP_SECONDS;
      pulses.push({
        type: "Feature",
        properties: { radius: 14 + 46 * share, opacity: 1 - share, color: meetUp.teams[1].color },
        geometry: { type: "Point", coordinates: [stop.lng, stop.lat] },
      });
      toast = { icon: "🤝", text: `${meetUp.teams[0].name} meets ${meetUp.teams[1].name} · ${stop.name}`, opacity: Math.min(1, (1 - share) * 2.5) };
    }
  }
  const clock = clockMode && timing.showClock ? timeline.clockAt(time) : null;
  if (part && part.count > 1 && video.partLabel && !toast && at < PART_LABEL_SECONDS) {
    toast = { icon: "🎬", text: `Part ${part.index + 1}/${part.count} · ${part.from} → ${part.to}`, opacity: Math.min(1, at / 0.3, (PART_LABEL_SECONDS - at) / 0.4) };
  }

  // Ending card: distance (shared stretches once) and stops, split by travel mode.
  let stats: OverlayInfo["stats"] = null;
  if (phase.outro !== null && showStats) {
    const byMode = new Map<string, number>();
    const seen = new Set<string>();
    teams.forEach((team, t) => team.legs.forEach((leg, i) => {
      const key = legKey(team, i);
      if (seen.has(key)) return;
      seen.add(key);
      byMode.set(leg.mode, (byMode.get(leg.mode) ?? 0) + pathKm(paths[t]?.[i] ?? []));
    }));
    const total = [...byMode.values()].reduce((sum, km) => sum + km, 0);
    const km = (value: number) => `${Math.round(value).toLocaleString("en")} km`;
    const stops = project.stops.filter((stop) => stop.showMarker).length;
    const modes = [...byMode.entries()].filter(([, value]) => value >= 1).sort((a, b) => b[1] - a[1]);
    stats = {
      big: km(total),
      small: [
        `${stops} stop${stops === 1 ? "" : "s"}`,
        // With one travel mode the split would only repeat the total; show its icon instead.
        ...(modes.length > 1
          ? modes.slice(0, 4).map(([mode, value]) => `${MODES[mode as keyof typeof MODES].icon} ${km(value)}`)
          : modes.map(([mode]) => `by ${MODES[mode as keyof typeof MODES].label.toLowerCase()} ${MODES[mode as keyof typeof MODES].icon}`)),
      ].join("  ·  "),
      opacity: ease((phase.outro - 0.3) / 0.3),
    };
  }

  // Arrival photo: shown for a few seconds (or the whole pause) after a marker reaches a stop with a photo.
  let photo: OverlayInfo["photo"] = null;
  for (const arrival of timeline.arrivals) {
    const stop = stopById(project, arrival.stopId);
    if (!stop?.photo) continue;
    const age = time - arrival.at;
    const length = Math.max(video.photoSeconds, arrival.hold);
    if (age < 0 || age > length) continue;
    photo = { image: stop.photo, title: stop.label ? `${stop.name} · ${stop.label}` : stop.name, opacity: Math.min(1, age / 0.35, (length - age) / 0.35) };
  }

  const images = [
    ...project.stops.flatMap((stop) => (stop.photo ? [stop.photo] : [])),
    ...project.stops.flatMap((stop) => (stop.image ? [stop.image] : [])),
    ...project.pictures.map((picture) => picture.image),
    ...teams.flatMap((team) => (team.image ? [team.image] : [])),
  ];
  return {
    camera,
    data: {
      route: routeData(project, routes, travelled, video.routeAhead),
      stops: stopData(project, video.stopNames),
      pictures: pictureData(project.pictures, time),
      traveler: travelerData(marks, video.traveler.size, camera, video.overlap),
      pulses: { type: "FeatureCollection", features: pulses },
    },
    overlay: {
      headline: video.headline.trim(),
      subtitle: video.subtitle.trim(),
      progress: !video.progressBar ? null : part ? Math.min(1, at / partDuration(project, part)) : duration ? Math.min(1, time / duration) : null,
      caption,
      legend,
      stats,
      photo,
      clock: clock === null ? null : formatClock(clock),
      toast,
      attribution: video.credits ? attributionFor(theme, terrainOn(video)) : "",
    },
    space: theme.space,
    images,
  };
}
