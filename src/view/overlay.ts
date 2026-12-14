import { fillCentered } from "./mapStyle";
/** What is drawn on top of the map in every frame. */
export interface OverlayInfo {
  headline: string;
  subtitle: string;
  /** 0..1 share of the video time, or null to hide the bar. */
  progress: number | null;
  /** The leg currently travelled, or null to hide the caption. */
  caption: { icon: string; text: string; color: string } | null;
  attribution: string;
}

const FONT = '"Archivo", "Helvetica Neue", Arial, sans-serif';
const EMOJI = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';

/** Breaks text into at most `maxLines` lines that fit `maxWidth`. */
function wrap(context: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const lines: string[] = [];
  let current = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const candidate = current ? `${current} ${word}` : word;
    if (context.measureText(candidate).width <= maxWidth || !current) current = candidate;
    else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] += "…";
  }
  return lines;
}

function roundedRect(context: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  context.beginPath();
  context.roundRect(x, y, w, h, r);
  context.fill();
}

/**
 * Draws the overlay. All sizes are in CSS pixels of the frame (short side 540) and
 * multiplied by `scale`, so preview and export look the same at any resolution.
 */
export function drawOverlay(context: CanvasRenderingContext2D, width: number, height: number, scale: number, info: OverlayInfo) {
  const u = (value: number) => value * scale;
  const pad = u(22);
  context.save();
  context.textBaseline = "top";

  // Title card, top left.
  if (info.headline || info.subtitle) {
    const maxWidth = Math.min(width - pad * 2, u(460));
    context.font = `800 ${u(26)}px ${FONT}`;
    const headLines = info.headline ? wrap(context, info.headline, maxWidth - u(28), 2) : [];
    context.font = `500 ${u(14)}px ${FONT}`;
    const subLines = info.subtitle ? wrap(context, info.subtitle, maxWidth - u(28), 2) : [];
    const boxHeight = u(14) + headLines.length * u(30) + subLines.length * u(19) + u(12);
    const boxWidth = Math.max(
      ...headLines.map((line) => (context.font = `800 ${u(26)}px ${FONT}`, context.measureText(line).width)),
      ...subLines.map((line) => (context.font = `500 ${u(14)}px ${FONT}`, context.measureText(line).width)),
    ) + u(28);
    context.fillStyle = "rgba(17, 17, 17, 0.88)";
    roundedRect(context, pad, pad, boxWidth, boxHeight, u(10));
    let y = pad + u(12);
    context.fillStyle = "#ffffff";
    context.font = `800 ${u(26)}px ${FONT}`;
    for (const line of headLines) { context.fillText(line, pad + u(14), y); y += u(30); }
    context.fillStyle = "#d8d3c8";
    context.font = `500 ${u(14)}px ${FONT}`;
    for (const line of subLines) { context.fillText(line, pad + u(14), y); y += u(19); }
  }

  // Leg caption, bottom left: "🚆 Berlin → Paris".
  const bottom = height - pad - (info.progress !== null ? u(10) : 0);
  if (info.caption) {
    const chip = u(34);
    context.font = `700 ${u(15)}px ${FONT}`;
    const textWidth = Math.min(context.measureText(info.caption.text).width, width - pad * 2 - chip - u(24));
    const boxWidth = chip + textWidth + u(22);
    const y = bottom - chip - u(8);
    context.fillStyle = "rgba(17, 17, 17, 0.88)";
    roundedRect(context, pad, y, boxWidth, chip + u(8), (chip + u(8)) / 2);
    context.fillStyle = info.caption.color;
    context.beginPath();
    context.arc(pad + u(4) + chip / 2, y + u(4) + chip / 2, chip / 2, 0, Math.PI * 2);
    context.fill();
    context.font = `${u(17)}px ${EMOJI}`;
    fillCentered(context, info.caption.icon, pad + u(4) + chip / 2, y + u(4) + chip / 2);
    context.textAlign = "left";
    context.textBaseline = "middle";
    context.font = `700 ${u(15)}px ${FONT}`;
    context.fillStyle = "#ffffff";
    context.fillText(info.caption.text, pad + chip + u(12), y + u(4) + chip / 2, textWidth);
    context.textBaseline = "top";
  }

  // Progress bar along the bottom edge.
  if (info.progress !== null) {
    const barHeight = u(5);
    context.fillStyle = "rgba(17, 17, 17, 0.35)";
    context.fillRect(0, height - barHeight, width, barHeight);
    context.fillStyle = info.caption?.color ?? "#e4572e";
    context.fillRect(0, height - barHeight, width * info.progress, barHeight);
  }

  // The map data licences require credits whenever the video is shared; see the "Map credits" switch.
  if (!info.attribution) {
    context.restore();
    return;
  }
  context.font = `500 ${u(8.5)}px ${FONT}`;
  const textWidth = Math.min(context.measureText(info.attribution).width, width - u(16));
  const boxHeight = u(15);
  const y = height - boxHeight - (info.progress !== null ? u(5) : 0);
  context.fillStyle = "rgba(255, 255, 255, 0.72)";
  context.fillRect(width - textWidth - u(10), y, textWidth + u(10), boxHeight);
  context.fillStyle = "#333333";
  context.textBaseline = "middle";
  context.fillText(info.attribution, width - textWidth - u(5), y + boxHeight / 2, textWidth);
  context.restore();
}
