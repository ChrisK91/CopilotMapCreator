import type { MarkerRing, MarkerShape, PictureCrop } from "../model/types";

// The shapes of the moving marker. Each one is painted on a square canvas, with the map point it
// stands on ("anchor") given as a share of that canvas, so the overlay can put the right spot
// of the picture on the right spot of the map. The icon (emoji, text or picture) sits in the
// middle of the shape's body, whatever the shape.

export const SHAPES: MarkerShape[] = ["round", "pin", "tile", "flag", "dot", "float"];

/** Names and one-line descriptions for the pickers. */
export const SHAPE_NAMES: Record<MarkerShape, string> = { round: "Round", pin: "Pin", tile: "Tile", flag: "Flag", dot: "Dot", float: "Float" };
export const SHAPE_HINTS: Record<MarkerShape, string> = {
  round: "The classic round marker",
  pin: "A map pin; its tip is the place",
  tile: "A rounded square, good for pictures",
  flag: "A flag on a pole; the pole's foot is the place",
  dot: "Only a dot with a halo (no icon)",
  float: "Hovers above its place on a stem. Tilted and 3D views only",
};

export const RING_NAMES: Record<MarkerRing, string> = {
  classic: "Classic",
  edge: "Colour with a white edge",
  team: "Team colour",
  band: "White with a colour band",
  white: "White (no team colour)",
};

/** How a shape is placed: its canvas size (device pixels at size 1), anchor and ground shadow. */
interface Geometry {
  size: number;
  /** The map point, as a share of the canvas (x from the left, y from the top). */
  anchor: [number, number];
  /** Ground shadow for tilted views: its centre below the anchor and its half width, as shares of the display size. */
  shadow: { dy: number; w: number };
}

export const GEOMETRY: Record<MarkerShape, Geometry> = {
  round: { size: 96, anchor: [0.5, 0.5], shadow: { dy: 0.42, w: 0.34 } },
  pin: { size: 96, anchor: [0.5, 0.96], shadow: { dy: 0, w: 0.14 } },
  tile: { size: 96, anchor: [0.5, 0.5], shadow: { dy: 0.42, w: 0.34 } },
  flag: { size: 128, anchor: [0.2, 0.96], shadow: { dy: 0, w: 0.16 } },
  dot: { size: 96, anchor: [0.5, 0.5], shadow: { dy: 0, w: 0.2 } },
  float: { size: 112, anchor: [0.5, 0.946], shadow: { dy: 0, w: 0.28 } },
};

export interface ShapeStyle {
  shape: MarkerShape;
  ring: MarkerRing;
  crop: PictureCrop;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * The style part of an icon name ("shape:ring:zoom:x:y"), or "" for the look from before the
 * shapes (round, classic ring, whole picture), which keeps its own painter and so stays exact.
 */
export function styleKey({ shape, ring, crop }: ShapeStyle): string {
  if (shape === "round" && ring === "classic" && crop.zoom === 1 && !crop.x && !crop.y) return "";
  return `${shape}:${ring}:${round2(crop.zoom)}:${round2(crop.x)}:${round2(crop.y)}`;
}

export function readStyleKey(key: string): ShapeStyle | null {
  if (!key) return null;
  const [shape, ring, zoom, x, y] = key.split(":");
  if (!SHAPES.includes(shape as MarkerShape)) return null;
  return { shape: shape as MarkerShape, ring: (ring as MarkerRing) || "edge", crop: { zoom: Number(zoom) || 1, x: Number(x) || 0, y: Number(y) || 0 } };
}

/** Where an icon stands and how it casts a shadow. Without a style: the round marker's. */
export const geometryOf = (key: string) => GEOMETRY[readStyleKey(key)?.shape ?? "round"];

export interface Helpers {
  /** Draws text centred on its visible shape. */
  fillCentered: (context: CanvasRenderingContext2D, text: string, x: number, y: number) => void;
  markFont: string;
  emojiFont: string;
}

export interface Content {
  /** An emoji or short text for the body; empty for none. */
  text: string;
  picture: HTMLImageElement | undefined;
  color: string;
  /** The travel-mode badge's emoji, or "". */
  mode: string;
}

const NEUTRAL = "#6b665c";

const inked = new Map<string, { canvas: HTMLCanvasElement; dx: number; dy: number }>();

/**
 * Draws text so that the middle of what is actually drawn (the glyph's ink, measured in pixels)
 * sits on (x, y). Font metrics alone leave emoji low or high of the middle on some devices.
 */
export function fillInked(context: CanvasRenderingContext2D, text: string, x: number, y: number) {
  const key = `${context.font}|${context.fillStyle}|${text}`;
  let entry = inked.get(key);
  if (!entry) {
    const size = Math.ceil(parseFloat(/(\d+(?:\.\d+)?)px/.exec(context.font)?.[1] ?? "40") * 2.4) + 8;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const own = canvas.getContext("2d", { willReadFrequently: true })!;
    own.font = context.font;
    own.fillStyle = context.fillStyle;
    own.textAlign = "center";
    own.textBaseline = "middle";
    own.fillText(text, size / 2, size / 2);
    const data = own.getImageData(0, 0, size, size).data;
    let x0 = size, y0 = size, x1 = -1, y1 = -1;
    for (let row = 0; row < size; row += 1) for (let col = 0; col < size; col += 1) {
      if (data[(row * size + col) * 4 + 3] > 24) { x0 = Math.min(x0, col); x1 = Math.max(x1, col); y0 = Math.min(y0, row); y1 = Math.max(y1, row); }
    }
    entry = { canvas, dx: x1 < 0 ? 0 : (x0 + x1 + 1) / 2 - size / 2, dy: y1 < 0 ? 0 : (y0 + y1 + 1) / 2 - size / 2 };
    inked.set(key, entry);
  }
  context.drawImage(entry.canvas, x - entry.canvas.width / 2 - entry.dx, y - entry.canvas.height / 2 - entry.dy);
}

/** Paints a marker of the given style on a canvas of its shape's size. */
export function paintShape(context: CanvasRenderingContext2D, style: ShapeStyle, content: Content, helpers: Helpers) {
  const N = GEOMETRY[style.shape].size;
  const unit = N / 96;
  const { color, picture } = content;
  // The ring of a picture marker shows the team colour in the chosen way; an emoji or text
  // marker has the team colour as its body and a white ring.
  const ring = style.ring === "classic" ? "edge" : style.ring;
  const lw = 6 * unit;
  let box = { x: 0, y: 0, w: 0, h: 0 };
  const setBox = (x: number, y: number, w: number, h: number) => { box = { x, y, w, h }; };

  /** Fills the body (the path), puts the picture in it, and draws its outline. */
  const body = (path: () => void, pictureArea: () => void = path) => {
    path();
    context.fillStyle = color;
    context.fill();
    if (picture) {
      context.save();
      pictureArea();
      context.clip();
      const scale = Math.max(box.w / picture.naturalWidth, box.h / picture.naturalHeight) * style.crop.zoom;
      const w = picture.naturalWidth * scale;
      const h = picture.naturalHeight * scale;
      context.drawImage(picture, box.x + box.w / 2 - w / 2 + style.crop.x * box.w, box.y + box.h / 2 - h / 2 + style.crop.y * box.h, w, h);
      context.restore();
    }
    context.lineJoin = "round";
    if (!picture || ring === "white") {
      path(); context.lineWidth = lw; context.strokeStyle = "#ffffff"; context.stroke();
    } else if (ring === "team") {
      path(); context.lineWidth = lw + unit; context.strokeStyle = color; context.stroke();
    } else if (ring === "band") {
      path(); context.lineWidth = lw + 2 * unit; context.strokeStyle = "#ffffff"; context.stroke();
      context.save(); path(); context.clip(); path(); context.lineWidth = lw * 1.9; context.strokeStyle = color; context.stroke(); context.restore();
    } else {
      path(); context.lineWidth = lw + 5 * unit; context.strokeStyle = "#ffffff"; context.stroke();
      path(); context.lineWidth = lw; context.strokeStyle = color; context.stroke();
    }
  };
  /** The icon in the middle of the body. */
  const icon = (x: number, y: number, size: number) => {
    if (picture || !content.text) return;
    let font = size;
    context.font = `800 ${font}px ${helpers.markFont}`;
    const width = context.measureText(content.text).width;
    const room = size * 1.55;
    if (width > room) font *= room / width;
    context.font = `800 ${font}px ${helpers.markFont}`;
    context.fillStyle = "#ffffff";
    fillInked(context, content.text, x, y);
  };
  const badge = (x: number, y: number, r: number) => {
    if (!content.mode) return;
    context.beginPath();
    context.arc(x, y, r, 0, Math.PI * 2);
    context.fillStyle = "#ffffff";
    context.fill();
    context.lineWidth = 2.5 * unit;
    context.strokeStyle = picture && ring === "white" ? NEUTRAL : color;
    context.stroke();
    context.font = `${r * 1.15}px ${helpers.emojiFont}`;
    context.fillStyle = "#161512";
    fillInked(context, content.mode, x, y);
  };
  const circle = (x: number, y: number, r: number) => () => { context.beginPath(); context.arc(x, y, r, 0, Math.PI * 2); };

  switch (style.shape) {
    case "round": {
      const R = N / 2 - 6 * unit;
      setBox(N / 2 - R, N / 2 - R, 2 * R, 2 * R);
      body(circle(N / 2, N / 2, R));
      icon(N / 2, N / 2, N * 0.42);
      badge(N - 0.2 * N - 1, N - 0.2 * N - 1, 0.2 * N);
      break;
    }
    case "tile": {
      const T = N - 12 * unit;
      setBox(N / 2 - T / 2, N / 2 - T / 2, T, T);
      body(() => { context.beginPath(); context.roundRect(N / 2 - T / 2, N / 2 - T / 2, T, T, T * 0.27); });
      icon(N / 2, N / 2, N * 0.42);
      badge(N - 0.2 * N - 1, N - 0.2 * N - 1, 0.2 * N);
      break;
    }
    case "pin": {
      // Straight sides run smoothly into the circle (tangents from the tip), like a map pin.
      const r = N * 0.325;
      const d = r * 1.8;
      const tipY = N * GEOMETRY.pin.anchor[1];
      const cx = N / 2;
      const cy = tipY - d;
      const length = Math.sqrt(d * d - r * r);
      const sin = r / d;
      const cos = Math.sqrt(1 - sin * sin);
      const tx = length * sin;
      const ty = -length * cos;
      setBox(cx - r, cy - r, 2 * r, 2 * r);
      body(() => {
        context.beginPath();
        context.moveTo(cx, tipY);
        context.lineTo(cx + tx, tipY + ty);
        context.arc(cx, cy, r, Math.atan2(tipY + ty - cy, tx), Math.atan2(tipY + ty - cy, -tx), true);
        context.closePath();
      }, circle(cx, cy, r));
      icon(cx, cy, N * 0.4);
      badge(cx + r * 0.8, cy + r * 0.8, N * 0.19);
      break;
    }
    case "flag": {
      const poleX = N * GEOMETRY.flag.anchor[0];
      const footY = N * GEOMETRY.flag.anchor[1];
      const h = N * 0.8;
      const cw = N * 0.62;
      const ch = N * 0.44;
      const notch = ch * 0.25;
      const top = footY - h;
      // The pole: a white edge under a dark line.
      context.lineCap = "round";
      context.strokeStyle = "#ffffff"; context.lineWidth = 7 * unit;
      context.beginPath(); context.moveTo(poleX, footY); context.lineTo(poleX, top); context.stroke();
      context.strokeStyle = "#3a3a3a"; context.lineWidth = 3.5 * unit;
      context.beginPath(); context.moveTo(poleX, footY); context.lineTo(poleX, top); context.stroke();
      setBox(poleX, top, cw, ch);
      body(() => {
        context.beginPath();
        context.moveTo(poleX, top);
        context.lineTo(poleX + cw, top);
        context.lineTo(poleX + cw - notch, top + ch / 2);
        context.lineTo(poleX + cw, top + ch);
        context.lineTo(poleX, top + ch);
        context.closePath();
      });
      icon(poleX + cw / 2 - notch / 4, top + ch / 2, N * 0.3);
      badge(poleX + cw - 2 * unit, top + 2 * unit, N * 0.12);
      break;
    }
    case "dot": {
      // Only a dot with a soft halo, no icon or badge.
      const cx = N / 2;
      context.fillStyle = color;
      context.globalAlpha = 0.14;
      context.beginPath(); context.arc(cx, cx, N * 0.44, 0, Math.PI * 2); context.fill();
      context.globalAlpha = 0.22;
      context.beginPath(); context.arc(cx, cx, N * 0.32, 0, Math.PI * 2); context.fill();
      context.globalAlpha = 1;
      context.beginPath(); context.arc(cx, cx, N * 0.13, 0, Math.PI * 2); context.fill();
      context.lineWidth = 4.5 * unit;
      context.strokeStyle = "#ffffff";
      context.stroke();
      break;
    }
    case "float": {
      // A flat body hovering above its place on a thin stem.
      const R = N * 0.33;
      const cx = N / 2;
      const cy = R + 6 * unit;
      const footY = N * GEOMETRY.float.anchor[1];
      context.strokeStyle = "rgba(255, 255, 255, 0.92)";
      context.lineWidth = 3 * unit;
      context.lineCap = "round";
      context.beginPath(); context.moveTo(cx, footY); context.lineTo(cx, cy + R); context.stroke();
      setBox(cx - R, cy - R, 2 * R, 2 * R);
      body(circle(cx, cy, R));
      icon(cx, cy, N * 0.36);
      badge(cx + R * 0.78, cy + R * 0.78, N * 0.15);
      break;
    }
  }
}
