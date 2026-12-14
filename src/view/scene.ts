import { cameraAt, type Camera, type FrameSize } from "../model/camera";
import type { Route } from "../model/Route";
import { momentAt, totalDuration } from "../model/timeline";
import type { Aspect, Project } from "../model/types";
import { attributionFor, routeData, stopData, travelerData } from "./mapStyle";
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
  route: GeoJSON.FeatureCollection;
  stops: GeoJSON.FeatureCollection;
  traveler: GeoJSON.FeatureCollection;
  overlay: OverlayInfo;
  space: string;
}

export function describeFrame(project: Project, route: Route, time: number): FrameState {
  const { legs, stops, video, theme } = project;
  const frame = frameSize(project);
  const duration = totalDuration(legs);
  const moment = momentAt(time, legs, route);
  const leg = legs[moment.legIndex];
  const from = stops[moment.legIndex];
  const to = stops[moment.legIndex + 1];
  const point = route.isEmpty ? null : route.pointAt(moment.progress);
  return {
    camera: cameraAt(moment, legs, route, frame),
    route: routeData(legs, route, moment.progress, video.routeAhead),
    stops: stopData(stops, video.stopNames),
    traveler: video.traveler.show ? travelerData(point, leg, video.traveler.size) : travelerData(null, undefined, 1),
    overlay: {
      headline: video.headline.trim(),
      subtitle: video.subtitle.trim(),
      progress: video.progressBar && duration ? Math.min(1, time / duration) : null,
      caption: video.legCaption && leg && from && to ? { icon: leg.icon, text: `${from.name} → ${to.name}`, color: leg.color } : null,
      attribution: video.credits ? attributionFor(theme) : "",
    },
    space: theme.colors.space,
  };
}
