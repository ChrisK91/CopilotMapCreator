import { sceneCamera, type Camera, type FrameSize, type TeamState } from "../model/camera";
import { legKey } from "../model/project";
import { Route } from "../model/Route";
import { buildTimeline, formatClock, formatWait } from "../model/clock";
import { stopById } from "../model/project";
import type { Aspect, LatLng, Project } from "../model/types";
import { attributionFor, legEnds, pictureData, routeData, stopData, travelerData, type TripData } from "./mapStyle";
import type { OverlayInfo } from "./overlay";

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
  return { width, height, insetTop: hasTitle ? 0.18 : 0 };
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

export function describeFrame(project: Project, routes: Route[], paths: LatLng[][][], time: number): FrameState {
  const { video, theme, teams, timing } = project;
  const frame = frameSize(project);
  const timeline = buildTimeline(project, routes, paths);
  const duration = timeline.duration;
  const clockMode = timing.mode === "clock";

  const waitingByTeam = new Map<(typeof teams)[number], number | null>();
  // Where every team is, and how much of each leg is travelled (shared legs: the furthest team).
  const states: TeamState[] = teams.map((team, t) => {
    const route = routes[t] ?? new Route([]);
    const { moment, waiting } = timeline.team(t, time);
    waitingByTeam.set(team, waiting);
    return { team, route, moment, point: !route.isEmpty && team.legs.length === route.legStarts.length - 1 ? route.pointAt(moment.progress) : null };
  });
  const travelled = new Map<string, number>();
  states.forEach(({ team, moment }) => team.legs.forEach((_, i) => {
    const share = i < moment.legIndex ? 1 : i > moment.legIndex ? 0 : moment.legT;
    const key = legKey(team, i);
    travelled.set(key, Math.max(travelled.get(key) ?? 0, share));
  }));

  const camera = sceneCamera(states, video.follow, frame);
  const moving = states.filter((state) => state.point);
  const marks = video.traveler.show
    ? moving.map(({ team, moment, point }) => {
      const leg = team.legs[moment.legIndex];
      // With several teams the marker ring shows the team color, so teams stay recognisable on shared legs.
      const waiting = clockMode && timing.showWaiting ? waitingByTeam.get(team) : null;
      return {
        point: point!, icon: leg.icon, color: team.image || teams.length > 1 ? team.color : leg.color, image: team.image,
        badge: waiting && waiting >= 1 ? `⏸ ${formatWait(waiting)}` : "",
      };
    })
    : [];

  // Caption: the followed team's leg; with several teams in view, a small legend instead.
  const followed = moving.length === 1 ? moving[0] : moving.find((state) => state.team.id === video.follow);
  let caption: OverlayInfo["caption"] = null;
  if (video.legCaption && followed) {
    const t = teams.indexOf(followed.team);
    const leg = followed.team.legs[followed.moment.legIndex];
    const [from, to] = legEnds(project, t, followed.moment.legIndex);
    if (leg && from && to) caption = { icon: leg.icon, text: `${from.name} → ${to.name}`, color: leg.color };
  }
  const legend = video.legCaption && !followed && moving.length > 1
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
      toast = { text: `${meetUp.teams[0].name} meets ${meetUp.teams[1].name} · ${stop.name}`, opacity: Math.min(1, (1 - share) * 2.5) };
    }
  }
  const clock = clockMode && timing.showClock ? timeline.clockAt(time) : null;

  const images = [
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
      traveler: travelerData(marks, video.traveler.size, camera),
      pulses: { type: "FeatureCollection", features: pulses },
    },
    overlay: {
      headline: video.headline.trim(),
      subtitle: video.subtitle.trim(),
      progress: video.progressBar && duration ? Math.min(1, time / duration) : null,
      caption,
      legend,
      clock: clock === null ? null : formatClock(clock),
      toast,
      attribution: video.credits ? attributionFor(theme) : "",
    },
    space: theme.colors.space,
    images,
  };
}
