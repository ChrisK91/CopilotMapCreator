import { fillCentered } from "./images";
interface Chip {
  icon: string;
  text: string;
  color: string;
}

/** What is drawn on top of the map in every frame. */
export interface OverlayInfo {
  headline: string;
  subtitle: string;
  /** 0..1 share of the video time, or null to hide the bar. */
  progress: number | null;
  /** The leg currently travelled, or null to hide the caption. */
  caption: Chip | null;
  /** With several teams in view: one chip per team instead of the caption. */
  legend: Chip[] | null;
  /** Trip clock, e.g. "09:40" (trip clock mode). */
  clock: string | null;
  /** Short note at the top, e.g. a meet-up. */
  toast: { text: string; opacity: number } | null;
  attribution: string;
}

const FONT = '"Archivo", "Helvetica Neue", Arial, sans-serif';
const MONO = '"IBM Plex Mono", ui-monospace, monospace';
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
    // Leave room for the trip clock on the right.
    const maxWidth = Math.min(width - pad * 2 - (info.clock ? u(120) : 0), u(460));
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

  // Trip clock, top right, and the meet-up note below it.
  let right = pad;
  if (info.clock) {
    context.font = `600 ${u(20)}px ${MONO}`;
    const width_ = context.measureText(info.clock).width + u(24);
    context.fillStyle = "rgba(17, 17, 17, 0.88)";
    roundedRect(context, width - pad - width_, pad, width_, u(36), u(8));
    context.fillStyle = "#ffffff";
    context.textBaseline = "middle";
    context.fillText(info.clock, width - pad - width_ + u(12), pad + u(18));
    context.textBaseline = "top";
    right = pad + u(44);
  }
  if (info.toast && info.toast.opacity > 0) {
    context.save();
    context.globalAlpha = info.toast.opacity;
    context.font = `700 ${u(14)}px ${FONT}`;
    const text = `🤝 ${info.toast.text}`;
    const textWidth = Math.min(context.measureText(text).width, width - pad * 2 - u(24));
    context.fillStyle = "rgba(228, 87, 46, 0.95)";
    roundedRect(context, width - pad - textWidth - u(24), right, textWidth + u(24), u(32), u(16));
    context.fillStyle = "#ffffff";
    context.textBaseline = "middle";
    context.fillText(text, width - pad - textWidth - u(12), right + u(16), textWidth);
    context.restore();
  }

  // Leg caption, bottom left: "🚆 Berlin → Paris". With several teams: a row of team chips.
  const bottom = height - pad - (info.progress !== null ? u(10) : 0);
  const drawChip = (chipInfo: Chip, x: number, y: number, maxText: number) => {
    const chip = u(34);
    context.font = `700 ${u(15)}px ${FONT}`;
    const textWidth = Math.min(context.measureText(chipInfo.text).width, maxText);
    const boxWidth = chip + textWidth + u(22);
    context.fillStyle = "rgba(17, 17, 17, 0.88)";
    roundedRect(context, x, y, boxWidth, chip + u(8), (chip + u(8)) / 2);
    context.fillStyle = chipInfo.color;
    context.beginPath();
    context.arc(x + u(4) + chip / 2, y + u(4) + chip / 2, chip / 2, 0, Math.PI * 2);
    context.fill();
    context.font = `${u(17)}px ${EMOJI}`;
    context.fillStyle = "#ffffff";
    fillCentered(context, chipInfo.icon, x + u(4) + chip / 2, y + u(4) + chip / 2);
    context.textAlign = "left";
    context.textBaseline = "middle";
    context.font = `700 ${u(15)}px ${FONT}`;
    context.fillText(chipInfo.text, x + chip + u(12), y + u(4) + chip / 2, textWidth);
    context.textBaseline = "top";
    return boxWidth;
  };
  const chipHeight = u(42);
  if (info.caption) {
    drawChip(info.caption, pad, bottom - chipHeight, width - pad * 2 - u(58));
  } else if (info.legend) {
    // Lay the chips out in rows from the bottom up.
    let x = pad;
    let y = bottom - chipHeight;
    context.font = `700 ${u(15)}px ${FONT}`;
    for (const chip of info.legend) {
      const estimate = u(56) + Math.min(context.measureText(chip.text).width, u(160));
      if (x > pad && x + estimate > width - pad) {
        x = pad;
        y -= chipHeight + u(6);
      }
      x += drawChip(chip, x, y, u(160)) + u(6);
    }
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
