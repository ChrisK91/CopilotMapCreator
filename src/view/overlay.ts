import { CARD_HEIGHT, CARD_RAISE, FRAME_PAD } from "../model/ending";
import { decodedImage, fillCentered, iconCanvas, iconFrame } from "./images";
interface Chip {
  icon: string;
  text: string;
  color: string;
  /** A team's marker icon: the legend shows each team exactly as its marker on the map. */
  marker?: string;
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
  /** A short note at the top: a meet-up (🤝) or the part label (🎬). */
  toast: { text: string; opacity: number; icon: string } | null;
  /** A section's title card (top third): kicker, name, route. */
  title?: { kicker: string; name: string; route: string; opacity: number } | null;
  /** Ending card with the distance travelled. */
  stats: { big: string; small: string; opacity: number } | null;
  /** Several teams: who leads, who has finished. */
  /** `gain`: a change of score just now (points scoring), shown next to the value. */
  leaderboard: { rank: number; name: string; value: string; color: string; marker: string; done: boolean; gain?: { text: string; opacity: number; up: boolean } | null }[] | null;
  /** A challenge, penalty or other event at the end of a leg, as a banner above the caption. */
  event: { text: string; color: string; opacity: number } | null;
  /** Arrival photo card. */
  photo: { image: string; title: string; opacity: number } | null;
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

/** A title in at most two lines: smaller letters before anything is cut or squeezed. */
function titleLines(context: CanvasRenderingContext2D, text: string, maxWidth: number, scale: number) {
  let size = 28;
  for (; size > 20; size -= 2) {
    context.font = `800 ${size * scale}px ${FONT}`;
    if (wrap(context, text, maxWidth, Infinity).length <= 2) break;
  }
  context.font = `800 ${size * scale}px ${FONT}`;
  return { size, lines: wrap(context, text, maxWidth, 2) };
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
/** A marker's look on screen. Every shape has a canvas and an anchor of its own. */
export interface MarkerLookOnScreen {
  icon: HTMLCanvasElement;
  /** Display size of the canvas in CSS pixels. */
  size: number;
  /** The map point on the icon, as shares of it (x from the left, y from the top); the middle for the classic round marker. */
  anchor: [number, number];
  /** The ground shadow in tilted views: its centre below the point and its half width (shares of the size). */
  ground: { dy: number; w: number };
}

/** A moving marker on screen: where (CSS pixels), its look and how visible. */
export interface ScreenMarker extends MarkerLookOnScreen {
  x: number;
  y: number;
  /** The previous leg's look while it fades into this one (share of the new look: `fade`). */
  from?: MarkerLookOnScreen;
  fade?: number;
  opacity: number;
  badge: string;
  /** Shows the ground shadow: the camera's tilt in degrees, and how dark. */
  shadow?: { tilt: number; opacity: number };
  /** A Dot's pulse: a ring in `color` that grows and fades as `phase` goes from 0 to 1, around a dot of this size. */
  pulse?: { phase: number; color: string; size: number; strength: number };
}

let blendCanvas: HTMLCanvasElement | null = null;

/**
 * One look dissolving into the next, each at its own size, drawn as one picture: where both cover
 * the map it doesn't show through, and what only one of them covers fades out or in.
 */
function drawBlend(context: CanvasRenderingContext2D, scale: number, marker: ScreenMarker, from: MarkerLookOnScreen, fade: number) {
  const boxes = ([[from, 1 - fade], [marker, fade]] as const).map(([look, share]) => {
    const size = look.size * scale;
    return { icon: look.icon, share, size, x: marker.x * scale - look.anchor[0] * size, y: marker.y * scale - look.anchor[1] * size };
  });
  const left = Math.floor(Math.min(...boxes.map(({ x }) => x)));
  const top = Math.floor(Math.min(...boxes.map(({ y }) => y)));
  blendCanvas ??= document.createElement("canvas");
  // Setting the size also clears it.
  blendCanvas.width = Math.ceil(Math.max(...boxes.map(({ x, size }) => x + size))) - left;
  blendCanvas.height = Math.ceil(Math.max(...boxes.map(({ y, size }) => y + size))) - top;
  const blend = blendCanvas.getContext("2d")!;
  blend.globalCompositeOperation = "lighter";
  for (const { icon, share, size, x, y } of boxes) {
    blend.globalAlpha = share;
    blend.drawImage(icon, x - left, y - top, size, size);
  }
  context.drawImage(blendCanvas, left, top);
}

/**
 * The moving markers. They are drawn here, on top of the map, at positions the map itself
 * computed for this exact camera, so they never lag behind it (map data updates arrive a
 * frame or more later, which made the marker jump at high zoom).
 */
function drawMarkers(context: CanvasRenderingContext2D, scale: number, markers: ScreenMarker[]) {
  for (const marker of markers) {
    if (marker.opacity <= 0.01) continue;
    const size = marker.size * scale;
    const { from, fade = 1 } = marker;
    /** A length that changes with the look. */
    const between = (of: (look: MarkerLookOnScreen) => number) => (from ? of(from) + (of(marker) - of(from)) * fade : of(marker)) * scale;
    if (marker.shadow && marker.shadow.tilt > 1) {
      // The ground shadow, flatter the more the view looks along the ground.
      const rx = between((look) => look.ground.w * look.size);
      context.globalAlpha = Math.min(1, marker.opacity) * marker.shadow.opacity;
      context.fillStyle = "#000000";
      context.beginPath();
      context.ellipse(marker.x * scale, marker.y * scale + between((look) => look.ground.dy * look.size), rx, rx * (0.15 + 0.5 * Math.sin((marker.shadow.tilt * Math.PI) / 180)), 0, 0, Math.PI * 2);
      context.fill();
    }
    if (marker.pulse) {
      // A ring leaves the dot, grows and fades (the dot's middle is the place).
      const { phase, color, strength } = marker.pulse;
      const dot = marker.pulse.size * scale;
      context.globalAlpha = Math.min(1, marker.opacity) * 0.75 * (1 - phase) * strength;
      context.strokeStyle = color;
      context.lineWidth = Math.max(1, dot * 0.035);
      context.beginPath();
      context.arc(marker.x * scale, marker.y * scale, dot * (0.13 + 0.52 * phase), 0, Math.PI * 2);
      context.stroke();
    }
    context.globalAlpha = Math.min(1, marker.opacity);
    if (from) drawBlend(context, scale, marker, from, fade);
    else context.drawImage(marker.icon, marker.x * scale - marker.anchor[0] * size, marker.y * scale - marker.anchor[1] * size, size, size);
    if (marker.badge) {
      context.font = `700 ${12 * scale}px ${FONT}`;
      context.textAlign = "center";
      context.textBaseline = "bottom";
      context.lineJoin = "round";
      context.lineWidth = 6 * scale;
      context.strokeStyle = "#161512";
      const y = marker.y * scale - marker.anchor[1] * size - 4 * scale;
      const x = marker.x * scale + (0.5 - marker.anchor[0]) * size;
      context.strokeText(marker.badge, x, y);
      context.fillStyle = "#ffffff";
      context.fillText(marker.badge, x, y);
    }
  }
  context.globalAlpha = 1;
  context.textAlign = "left";
}

/** A line drawn over the map (a flight's arc), in CSS pixels. */
export interface ScreenLine {
  points: ([number, number] | null)[];
  color: string;
  width: number;
  line: string;
  /** Points up to this index (fractional) are flown; the rest shows at `ahead` opacity. */
  split: number;
  ahead: number;
}

function drawLines(context: CanvasRenderingContext2D, scale: number, lines: ScreenLine[]) {
  const dash: Record<string, number[]> = { dashed: [2, 1.5], dotted: [0, 2] };
  for (const line of lines) {
    const draw = (from: number, to: number, opacity: number) => {
      if (opacity <= 0 || to <= from) return;
      context.save();
      context.globalAlpha = opacity;
      context.strokeStyle = line.color;
      context.lineWidth = line.width * scale;
      context.lineCap = line.line === "dashed" ? "butt" : "round";
      context.lineJoin = "round";
      context.setLineDash((dash[line.line] ?? []).map((value) => value * line.width * scale));
      context.beginPath();
      let open = false;
      const at = (index: number): [number, number] | null => {
        const i = Math.floor(index);
        const a = line.points[i];
        const b = line.points[Math.min(line.points.length - 1, i + 1)];
        if (!a || !b) return a ?? null;
        const f = index - i;
        return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
      };
      const indices = [from, ...line.points.map((_, i) => i).filter((i) => i > from && i < to), to];
      for (const index of indices) {
        const point = at(index);
        if (!point) { open = false; continue; }
        if (open) context.lineTo(point[0] * scale, point[1] * scale);
        else context.moveTo(point[0] * scale, point[1] * scale);
        open = true;
      }
      context.stroke();
      context.restore();
    };
    const last = line.points.length - 1;
    const split = Math.max(0, Math.min(last, line.split));
    draw(0, split, 1);
    draw(split, last, line.ahead);
  }
}

export function drawOverlay(context: CanvasRenderingContext2D, width: number, height: number, scale: number, info: OverlayInfo, markers: ScreenMarker[] = [], lines: ScreenLine[] = []) {
  const u = (value: number) => value * scale;
  const pad = u(FRAME_PAD);
  context.save();
  drawLines(context, scale, lines);
  drawMarkers(context, scale, markers);
  context.textBaseline = "top";

  // A section's title card has the top of the frame for its 2.5 s: the video's title and the leaderboard
  // fade out where it would cover them (as the part chip does).
  const card = info.title && info.title.opacity > 0 ? info.title : null;
  const cardWidth = Math.min(width - pad * 2, u(380));
  const title = titleLines(context, card?.name ?? "", cardWidth - u(24), scale);
  const cardHeight = (card?.route === "" ? u(76) : u(96)) + Math.max(0, title.lines.length - 1) * u(title.size + 3);
  const cardX = (width - cardWidth) / 2;
  const cardY = height * 0.14;
  const overCard = (x: number, y: number, w: number, h: number) =>
    card !== null && x < cardX + cardWidth && x + w > cardX && y < cardY + cardHeight && y + h > cardY;
  const besideCard = (x: number, y: number, w: number, h: number) => (overCard(x, y, w, h) ? 1 - card!.opacity : 1);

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
    context.globalAlpha = besideCard(pad, pad, boxWidth, boxHeight);
    context.fillStyle = "rgba(17, 17, 17, 0.88)";
    roundedRect(context, pad, pad, boxWidth, boxHeight, u(10));
    let y = pad + u(12);
    context.fillStyle = "#ffffff";
    context.font = `800 ${u(26)}px ${FONT}`;
    for (const line of headLines) { context.fillText(line, pad + u(14), y); y += u(30); }
    context.fillStyle = "#d8d3c8";
    context.font = `500 ${u(14)}px ${FONT}`;
    for (const line of subLines) { context.fillText(line, pad + u(14), y); y += u(19); }
    context.globalAlpha = 1;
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
  /** Where a meet-up note went to make room for a title card (the leaderboard keeps clear of it too). */
  let movedNote: { x: number; y: number; w: number; h: number } | null = null;
  if (info.toast && info.toast.opacity > 0) {
    context.save();
    context.globalAlpha = info.toast.opacity;
    context.font = `700 ${u(14)}px ${FONT}`;
    const text = `${info.toast.icon} ${info.toast.text}`;
    const textWidth = Math.min(context.measureText(text).width, width - pad * 2 - u(24));
    const w = textWidth + u(24), h = u(32);
    let x = width - pad - w, y = right;
    // A meet-up is short, so it doesn't fade for a title card: it slides under it, in the middle, and back.
    // (The part label does fade: the card says the same.)
    if (card && info.toast.icon === "🤝" && overCard(x, y, w, h)) {
      x += ((width - w) / 2 - x) * card.opacity;
      y += (cardY + cardHeight + u(8) - y) * card.opacity;
      movedNote = { x, y, w, h };
    }
    context.fillStyle = "rgba(228, 87, 46, 0.95)";
    roundedRect(context, x, y, w, h, u(16));
    context.fillStyle = "#ffffff";
    context.textBaseline = "middle";
    context.fillText(text, x + u(12), y + u(16), textWidth);
    context.restore();
  }

  // A section's title card: dark, centred in the top third of the frame.
  if (card) {
    context.save();
    context.globalAlpha = card.opacity;
    const y = cardY + (1 - card.opacity) * u(-8);
    context.fillStyle = "rgba(17, 17, 17, 0.86)";
    roundedRect(context, cardX, y, cardWidth, cardHeight, u(14));
    context.textAlign = "center";
    context.textBaseline = "top";
    context.fillStyle = "#e4572e";
    context.font = `800 ${u(11)}px ${FONT}`;
    context.fillText(card.kicker.toUpperCase(), width / 2, y + u(12), cardWidth - u(24));
    context.fillStyle = "#ffffff";
    context.font = `800 ${u(title.size)}px ${FONT}`;
    title.lines.forEach((line, i) => context.fillText(line, width / 2, y + u(28) + i * u(title.size + 3), cardWidth - u(24)));
    context.fillStyle = "#d8d3c8";
    context.font = `500 ${u(13)}px ${FONT}`;
    context.fillText(card.route, width / 2, y + cardHeight - u(28), cardWidth - u(24));
    context.restore();
  }

  // Leaderboard, top right under the clock and note: rank, marker, team, share done or 🏁.
  if (info.leaderboard?.length) {
    const rowHeight = u(26);
    context.font = `700 ${u(13)}px ${FONT}`;
    const nameWidth = Math.min(u(120), Math.max(...info.leaderboard.map((row) => context.measureText(row.name).width)));
    const boxWidth = u(28) + u(24) + nameWidth + u(58);
    const x = width - pad - boxWidth;
    let y = right + (info.toast && info.toast.opacity > 0 ? u(40) : 0);
    const boxHeight = rowHeight * info.leaderboard.length + u(10);
    const underNote = card && movedNote && movedNote.x + movedNote.w > x && movedNote.y < y + boxHeight && movedNote.y + movedNote.h > y;
    const shown = underNote ? 1 - card.opacity : besideCard(x, y, boxWidth, boxHeight);
    context.globalAlpha = shown;
    context.fillStyle = "rgba(17, 17, 17, 0.82)";
    roundedRect(context, x, y, boxWidth, rowHeight * info.leaderboard.length + u(10), u(10));
    y += u(5);
    context.textBaseline = "middle";
    for (const row of info.leaderboard) {
      const middle = y + rowHeight / 2;
      context.fillStyle = row.done ? "#ffd166" : "#d8d3c8";
      context.font = `700 ${u(12)}px ${MONO}`;
      context.textAlign = "right";
      context.fillText(String(row.rank), x + u(22), middle);
      context.textAlign = "left";
      const marker = iconCanvas(row.marker);
      if (marker) context.drawImage(marker, ...iconFrame(row.marker), x + u(26), middle - u(11), u(22), u(22));
      context.fillStyle = "#ffffff";
      context.font = `700 ${u(13)}px ${FONT}`;
      context.fillText(row.name, x + u(52), middle, nameWidth);
      context.fillStyle = row.done ? "#ffd166" : "#d8d3c8";
      context.font = `600 ${u(12)}px ${MONO}`;
      context.textAlign = "right";
      context.fillText(row.value, x + boxWidth - u(10), middle);
      if (row.gain && row.gain.opacity > 0) {
        // "+3" floats left of the box, rising a little as it fades.
        context.save();
        context.globalAlpha = row.gain.opacity * shown;
        context.font = `800 ${u(14)}px ${FONT}`;
        const gainWidth = context.measureText(row.gain.text).width + u(14);
        context.fillStyle = row.gain.up ? "#2f9e44" : "#e03131";
        roundedRect(context, x - gainWidth - u(6), middle - u(11) - (1 - row.gain.opacity) * u(6), gainWidth, u(22), u(11));
        context.fillStyle = "#ffffff";
        context.textAlign = "center";
        context.fillText(row.gain.text, x - u(6) - gainWidth / 2, middle - (1 - row.gain.opacity) * u(6));
        context.restore();
      }
      context.textAlign = "left";
      y += rowHeight;
    }
    context.globalAlpha = 1;
    context.textBaseline = "top";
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
    const marker = chipInfo.marker ? iconCanvas(chipInfo.marker) : null;
    if (marker) {
      context.drawImage(marker, ...iconFrame(chipInfo.marker!), x + u(2), y + u(2), chip + u(4), chip + u(4));
    } else {
      context.fillStyle = chipInfo.color;
      context.beginPath();
      context.arc(x + u(4) + chip / 2, y + u(4) + chip / 2, chip / 2, 0, Math.PI * 2);
      context.fill();
      context.font = `${u(17)}px ${EMOJI}`;
      context.fillStyle = "#ffffff";
      fillCentered(context, chipInfo.icon, x + u(4) + chip / 2, y + u(4) + chip / 2);
    }
    context.fillStyle = "#ffffff";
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

  // Event banner: centered above the caption row, in the team's colour.
  if (info.event && info.event.opacity > 0) {
    context.save();
    context.globalAlpha = info.event.opacity;
    context.font = `800 ${u(19)}px ${FONT}`;
    const lines = wrap(context, info.event.text, Math.min(width - pad * 2, u(560)) - u(40), 2);
    const textWidth = Math.max(...lines.map((line) => context.measureText(line).width));
    const boxWidth = textWidth + u(40);
    const boxHeight = lines.length * u(24) + u(22);
    const x = (width - boxWidth) / 2;
    const y = bottom - chipHeight - u(14) - boxHeight;
    context.fillStyle = "rgba(17, 17, 17, 0.9)";
    roundedRect(context, x, y, boxWidth, boxHeight, u(10));
    context.fillStyle = info.event.color;
    roundedRect(context, x, y, u(6), boxHeight, u(3));
    context.fillStyle = "#ffffff";
    context.textAlign = "center";
    lines.forEach((line, k) => context.fillText(line, width / 2 + u(3), y + u(11) + k * u(24)));
    context.restore();
    context.textBaseline = "top";
  }

  // Arrival photo: a white card with the photo and the stop name, right of center.
  if (info.photo && info.photo.opacity > 0) {
    const picture = decodedImage(info.photo.image);
    if (picture) {
      const box = Math.min(width, height) * 0.42;
      const ratio = picture.naturalWidth / picture.naturalHeight;
      const photoWidth = ratio >= 1 ? box : box * ratio;
      const photoHeight = ratio >= 1 ? box / ratio : box;
      const border = u(8);
      const cardWidth = photoWidth + border * 2;
      const cardHeight = photoHeight + border * 2 + u(26);
      const x = width - pad - cardWidth;
      const y = (height - cardHeight) / 2;
      context.save();
      context.globalAlpha = info.photo.opacity;
      context.translate(x + cardWidth / 2, y + cardHeight / 2);
      context.rotate(0.03);
      context.scale(0.92 + 0.08 * info.photo.opacity, 0.92 + 0.08 * info.photo.opacity);
      context.translate(-cardWidth / 2, -cardHeight / 2);
      context.shadowColor = "rgba(0, 0, 0, 0.4)";
      context.shadowBlur = u(18);
      context.shadowOffsetY = u(6);
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, cardWidth, cardHeight);
      context.shadowColor = "transparent";
      context.imageSmoothingQuality = "high"; // it is several times as large as its card
      context.drawImage(picture, border, border, photoWidth, photoHeight);
      context.fillStyle = "#161512";
      context.font = `700 ${u(13)}px ${FONT}`;
      context.textBaseline = "middle";
      context.fillText(info.photo.title, border, border + photoHeight + u(13), photoWidth);
      context.restore();
      context.textBaseline = "top";
    }
  }

  // Ending card: the distance, big, in the middle.
  if (info.stats && info.stats.opacity > 0) {
    context.save();
    context.globalAlpha = info.stats.opacity;
    context.font = `500 ${u(14)}px ${FONT}`;
    const smallWidth = Math.min(context.measureText(info.stats.small).width, width - pad * 2 - u(40));
    context.font = `900 ${u(44)}px ${FONT}`;
    const bigWidth = context.measureText(info.stats.big).width;
    const cardWidth = Math.max(bigWidth, smallWidth) + u(48);
    const cardHeight = u(CARD_HEIGHT);
    const x = (width - cardWidth) / 2;
    const y = height - pad - cardHeight - u(CARD_RAISE);
    context.fillStyle = "rgba(17, 17, 17, 0.9)";
    roundedRect(context, x, y, cardWidth, cardHeight, u(14));
    context.fillStyle = "#ffffff";
    context.textAlign = "center";
    context.fillText(info.stats.big, width / 2, y + u(14));
    context.fillStyle = "#d8d3c8";
    context.font = `500 ${u(14)}px ${FONT}`;
    context.fillText(info.stats.small, width / 2, y + u(74), smallWidth);
    context.restore();
    context.textBaseline = "top";
    context.textAlign = "left";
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
  const credits = info.attribution.split("\n");
  const textWidth = Math.min(Math.max(...credits.map((text) => context.measureText(text).width)), width - u(16));
  const lineHeight = u(11);
  const boxHeight = u(4) + credits.length * lineHeight;
  const y = height - boxHeight - (info.progress !== null ? u(5) : 0);
  context.fillStyle = "rgba(255, 255, 255, 0.72)";
  context.fillRect(width - textWidth - u(10), y, textWidth + u(10), boxHeight);
  context.fillStyle = "#333333";
  context.textBaseline = "middle";
  credits.forEach((text, i) => context.fillText(text, width - textWidth - u(5), y + u(2) + (i + 0.5) * lineHeight, textWidth));
  context.restore();
}
