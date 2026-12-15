import type { Leg, Team } from "../model/types";
import { iconCanvas, imagesReady, travelerIcon } from "./images";
import { flagPicture } from "./flags";

// What a team's moving marker looks like. Used by the video and by the editor (team chips,
// marker settings, legend), so the app always shows the marker exactly as the video does.

export interface MarkerLook {
  icon: string;
  color: string;
  image: string | null;
  /** Small travel-mode badge, or "" for none. */
  mode: string;
}

/**
 * The team's picture, else its own text (a single flag is drawn from a bundled flag picture),
 * else the leg's emoji. With several teams, or a picture, the ring shows the team colour.
 */
export function markerLook(team: Team, leg: Pick<Leg, "icon" | "color"> | undefined, multi: boolean): MarkerLook {
  const picture = team.image ?? (team.mark ? flagPicture(team.mark) : null);
  const own = Boolean(team.image || team.mark);
  return {
    icon: team.mark || leg?.icon || "📍",
    color: picture || multi || !leg ? team.color : leg.color,
    image: picture,
    mode: own && team.modeBadge && leg ? leg.icon : "",
  };
}

export const hasOwnMarker = (team: Team) => Boolean(team.image || team.mark);

export const markerName = (look: MarkerLook) => travelerIcon(look.icon, look.color, look.image, look.mode);

/** A small copy of the marker for the editor, painted from the same icon as the video's. */
export function markerPreview(look: MarkerLook, size: number, className = "marker-preview"): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.className = className;
  canvas.setAttribute("aria-hidden", "true");
  const ratio = Math.min(3, window.devicePixelRatio || 1);
  canvas.width = canvas.height = Math.round(size * ratio);
  canvas.style.width = canvas.style.height = `${size}px`;
  const paint = () => {
    const source = iconCanvas(markerName(look));
    const context = canvas.getContext("2d");
    if (!source || !context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
  };
  paint();
  // A picture that is still decoding is filled in when it is ready.
  if (look.image) imagesReady().then(paint);
  return canvas;
}
