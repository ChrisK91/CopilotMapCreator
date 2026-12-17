import type { Leg, MarkerFine, MarkerRing, MarkerShape, Team, VideoSettings } from "../model/types";
import { iconCanvas, iconFrame, imagesReady, travelerIcon } from "./images";
import { flagPicture } from "./flags";
import { PREVIEW_HEADING, styleKey } from "./markerShape";

// What a team's moving marker looks like. Used by the video and by the editor (team chips,
// marker settings, legend), so the app always shows the marker exactly as the video does.

export interface MarkerLook {
  icon: string;
  color: string;
  image: string | null;
  /** Small travel-mode badge, or "" for none. */
  mode: string;
  /** The shape and ring (see `styleKey`), or "" for the round marker from before the shapes. */
  style: string;
}

/** The video's, the team's and the leg's choices for the marker's shape, ring and fine-tuning. */
export interface MarkerSettings {
  shape: MarkerShape;
  ring: MarkerRing;
  fine: MarkerFine;
  /** An arrow's direction on screen (degrees clockwise from up); the editor's previews use a fixed one. */
  heading?: number;
}

/**
 * Which shape a leg's marker has: the leg's own, else the team's, else the video's. A floating
 * marker needs a tilted view and is round in a flat one.
 */
export function markerSettings(video: Pick<VideoSettings, "traveler" | "view3d">, leg: Pick<Leg, "markerShape"> | undefined, team?: Pick<Team, "markerShape">): MarkerSettings {
  const wanted = leg && leg.markerShape !== "auto" ? leg.markerShape : team && team.markerShape !== "auto" ? team.markerShape : video.traveler.shape;
  const { border, icon, iconX, iconY, badge, badgeSize } = video.traveler;
  return { shape: wanted === "float" && video.view3d.mode === "2d" ? "round" : wanted, ring: video.traveler.ring, fine: { border, icon, iconX, iconY, badge, badgeSize } };
}

/**
 * The team's picture, else its own text (a single flag is drawn from a bundled flag picture),
 * else the leg's emoji. With several teams, or a picture, the ring shows the team colour.
 */
export function markerLook(team: Team, leg: Pick<Leg, "icon" | "color"> | undefined, multi: boolean, settings?: MarkerSettings): MarkerLook {
  const picture = team.image ?? (team.mark ? flagPicture(team.mark) : null);
  const own = Boolean(team.image || team.mark);
  return {
    icon: team.mark || leg?.icon || "📍",
    color: picture || multi || !leg ? team.color : leg.color,
    image: picture,
    mode: own && team.modeBadge && leg ? leg.icon : "",
    // The ring only matters for a picture; without one the marker's key stays that of its shape.
    style: settings ? styleKey({ shape: settings.shape, ring: picture ? settings.ring : "classic", crop: picture ? team.imageCrop : { zoom: 1, x: 0, y: 0 }, fine: settings.fine, heading: settings.heading ?? PREVIEW_HEADING }) : "",
  };
}

export const hasOwnMarker = (team: Team) => Boolean(team.image || team.mark);

/** A team whose marker is a picture (its own or a flag): the ring shows the team colour for these. */
export const hasPicture = (team: Team) => Boolean(team.image || (team.mark && flagPicture(team.mark)));

export const markerName = (look: MarkerLook) => travelerIcon(look.icon, look.color, look.image, look.mode, look.style);

/** A small copy of the marker for the editor, painted from the same icon as the video's. */
export function markerPreview(look: MarkerLook, size: number, className = "marker-preview"): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.className = className;
  canvas.setAttribute("aria-hidden", "true");
  const ratio = Math.min(3, window.devicePixelRatio || 1);
  canvas.width = canvas.height = Math.round(size * ratio);
  canvas.style.width = canvas.style.height = `${size}px`;
  const paint = () => {
    const name = markerName(look);
    const source = iconCanvas(name);
    const context = canvas.getContext("2d");
    if (!source || !context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    const [x, y, w, h] = iconFrame(name);
    context.drawImage(source, x, y, w, h, 0, 0, canvas.width, canvas.height);
  };
  paint();
  // A picture that is still decoding is filled in when it is ready.
  if (look.image) imagesReady().then(paint);
  return canvas;
}
