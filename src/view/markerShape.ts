import { MARKER_FINE, MARKER_SHAPES } from "../model/project";
import type { BadgeCorner, MarkerFine, MarkerRing, MarkerShape, PictureCrop } from "../model/types";

// The shapes of the moving marker. Each one is painted on a square canvas, with the map point it
// stands on ("anchor") given as a share of that canvas, so the overlay can put the right spot
// of the picture on the right spot of the map. The icon (emoji, text or picture) sits in the
// middle of the shape's body, whatever the shape.

export const SHAPES: readonly MarkerShape[] = MARKER_SHAPES;

/** Names and one-line descriptions for the pickers. */
export const SHAPE_NAMES: Record<MarkerShape, string> = { round: "Round", pin: "Pin", tile: "Tile", flag: "Flag", arrow: "Arrow", dot: "Dot", float: "Float" };
export const SHAPE_HINTS: Record<MarkerShape, string> = {
  round: "The classic round marker",
  pin: "A map pin; its tip is the place",
  tile: "A rounded square, good for pictures",
  flag: "A flag on a pole; the pole's foot is the place",
  arrow: "Points the way it travels; its tip is the place",
  dot: "Only a dot with a halo (no icon); it can pulse",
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
  // Painted turned to its heading, with its tip (the place) in the middle, so it has room to turn.
  arrow: { size: 208, anchor: [0.5, 0.5], shadow: { dy: 0, w: 0.05 } },
  dot: { size: 96, anchor: [0.5, 0.5], shadow: { dy: 0, w: 0.2 } },
  float: { size: 112, anchor: [0.5, 0.946], shadow: { dy: 0, w: 0.28 } },
};

export interface ShapeStyle {
  shape: MarkerShape;
  ring: MarkerRing;
  crop: PictureCrop;
  fine: MarkerFine;
  /** An arrow's direction on screen, degrees clockwise from up. */
  heading: number;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/** An arrow's heading as painted: in steps of 3°, so only a few versions are ever painted. */
export const quantHeading = (degrees: number) => ((Math.round(degrees / 3) * 3) % 360 + 360) % 360;

/** The direction an arrow points in the editor's previews. */
export const PREVIEW_HEADING = 30;

export const isStandardFine = (fine: MarkerFine) => (Object.keys(MARKER_FINE) as (keyof MarkerFine)[]).every((key) => fine[key] === MARKER_FINE[key]);

// The fine values in an icon name: a letter and the value, only those that differ from the standard.
const TAGS: [string, keyof MarkerFine][] = [["b", "border"], ["s", "icon"], ["u", "iconX"], ["v", "iconY"], ["c", "badge"], ["k", "badgeSize"]];

/**
 * The style part of an icon name ("shape:ring:zoom:x:y", then the fine values that differ from
 * the standard, e.g. ":b1.5", and an arrow's heading ":h93"), or "" for the look from before the
 * shapes (round, classic ring, whole picture, standard fine values), which keeps its own painter
 * and so stays exact.
 */
export function styleKey({ shape, ring, crop, fine, heading }: ShapeStyle): string {
  if (shape === "round" && ring === "classic" && crop.zoom === 1 && !crop.x && !crop.y && isStandardFine(fine)) return "";
  const tags = TAGS.filter(([, key]) => fine[key] !== MARKER_FINE[key])
    .map(([tag, key]) => `:${tag}${typeof fine[key] === "number" ? round2(fine[key] as number) : fine[key]}`).join("");
  return `${shape}:${ring}:${round2(crop.zoom)}:${round2(crop.x)}:${round2(crop.y)}${tags}${shape === "arrow" ? `:h${quantHeading(heading)}` : ""}`;
}

const CORNERS: BadgeCorner[] = ["auto", "br", "tr", "bl", "tl"];

export function readStyleKey(key: string): ShapeStyle | null {
  if (!key) return null;
  const [shape, ring, zoom, x, y, ...tags] = key.split(":");
  if (!SHAPES.includes(shape as MarkerShape)) return null;
  const fine: MarkerFine = { ...MARKER_FINE };
  let heading = 0;
  for (const tag of tags) {
    const value = tag.slice(1);
    if (tag[0] === "h") heading = Number(value) || 0;
    else if (tag[0] === "c") fine.badge = CORNERS.includes(value as BadgeCorner) ? value as BadgeCorner : "auto";
    else {
      const name = TAGS.find(([letter]) => letter === tag[0])?.[1];
      if (name && name !== "badge" && Number.isFinite(Number(value))) fine[name] = Number(value);
    }
  }
  return { shape: shape as MarkerShape, ring: (ring as MarkerRing) || "edge", crop: { zoom: Number(zoom) || 1, x: Number(x) || 0, y: Number(y) || 0 }, fine, heading };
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
  // Sizes are drawn for a 96-pixel marker; an arrow's canvas is larger only to give it room to turn.
  const unit = (style.shape === "arrow" ? 96 : N) / 96;
  const { color, picture } = content;
  const { fine } = style;
  // The ring of a picture marker shows the team colour in the chosen way; an emoji or text
  // marker has the team colour as its body and a white ring.
  const ring = style.ring === "classic" ? "edge" : style.ring;
  const border = fine.border;
  const lw = 6 * unit * border;
  /** How far round bodies keep from the canvas edge, so a wider outline isn't cut off. */
  const inset = 6 * unit * Math.max(1, border);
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
      path(); context.lineWidth = lw + unit * border; context.strokeStyle = color; context.stroke();
    } else if (ring === "band") {
      path(); context.lineWidth = lw + 2 * unit * border; context.strokeStyle = "#ffffff"; context.stroke();
      context.save(); path(); context.clip(); path(); context.lineWidth = lw * 1.9; context.strokeStyle = color; context.stroke(); context.restore();
    } else {
      path(); context.lineWidth = lw + 5 * unit * border; context.strokeStyle = "#ffffff"; context.stroke();
      path(); context.lineWidth = lw; context.strokeStyle = color; context.stroke();
    }
  };
  /** The icon in the middle of the body (moved and sized by the fine-tuning). */
  const icon = (x: number, y: number, size: number) => {
    if (picture || !content.text) return;
    size *= fine.icon;
    let font = size;
    context.font = `800 ${font}px ${helpers.markFont}`;
    const width = context.measureText(content.text).width;
    const room = size * 1.55;
    if (width > room) font *= room / width;
    context.font = `800 ${font}px ${helpers.markFont}`;
    context.fillStyle = "#ffffff";
    fillInked(context, content.text, x + fine.iconX * 0.25 * box.w, y + fine.iconY * 0.25 * box.h);
  };
  /**
   * The travel-mode badge at a corner of the body: (x, y) is the body's middle, (dx, dy) how far
   * the shape's usual corner (`own`) is from it. Kept inside the canvas.
   */
  const badge = (x: number, y: number, dx: number, dy: number, size: number, own: BadgeCorner = "br") => {
    if (!content.mode) return;
    const corner = fine.badge === "auto" ? own : fine.badge;
    const r = size * fine.badgeSize;
    const room = (value: number) => Math.max(r + unit, Math.min(N - r - unit, value));
    const bx = room(x + (corner.endsWith("l") ? -dx : dx));
    const by = room(y + (corner.startsWith("t") ? -dy : dy));
    context.beginPath();
    context.arc(bx, by, r, 0, Math.PI * 2);
    context.fillStyle = "#ffffff";
    context.fill();
    context.lineWidth = 2.5 * unit;
    context.strokeStyle = picture && ring === "white" ? NEUTRAL : color;
    context.stroke();
    context.font = `${r * 1.15}px ${helpers.emojiFont}`;
    context.fillStyle = "#161512";
    fillInked(context, content.mode, bx, by);
  };
  const circle = (x: number, y: number, r: number) => () => { context.beginPath(); context.arc(x, y, r, 0, Math.PI * 2); };

  switch (style.shape) {
    case "round": {
      const R = N / 2 - inset;
      setBox(N / 2 - R, N / 2 - R, 2 * R, 2 * R);
      body(circle(N / 2, N / 2, R));
      icon(N / 2, N / 2, N * 0.42);
      badge(N / 2, N / 2, 0.3 * N - 1, 0.3 * N - 1, 0.2 * N);
      break;
    }
    case "tile": {
      const T = N - 2 * inset;
      setBox(N / 2 - T / 2, N / 2 - T / 2, T, T);
      body(() => { context.beginPath(); context.roundRect(N / 2 - T / 2, N / 2 - T / 2, T, T, T * 0.27); });
      icon(N / 2, N / 2, N * 0.42);
      badge(N / 2, N / 2, 0.3 * N - 1, 0.3 * N - 1, 0.2 * N);
      break;
    }
    case "pin":
    case "arrow": {
      // Straight sides run smoothly into the circle (tangents from the tip), like a map pin. An
      // arrow is a pin turned to the way it travels: its tip leads, on the place; the circle,
      // and the icon in it, stay upright.
      const arrow = style.shape === "arrow";
      const r = 96 * unit * 0.325;
      const d = r * 1.8;
      const tipX = N * GEOMETRY[style.shape].anchor[0];
      const tipY = N * GEOMETRY[style.shape].anchor[1];
      // Pointing down (a pin) or the way it travels (an arrow): the circle lies behind the tip.
      const turn = arrow ? (style.heading * Math.PI) / 180 : Math.PI;
      const at = (along: number, side: number): [number, number] =>
        [tipX + side * Math.cos(turn) - along * Math.sin(turn), tipY + side * Math.sin(turn) + along * Math.cos(turn)];
      const [cx, cy] = at(d, 0);
      const length = Math.sqrt(d * d - r * r);
      const sin = r / d;
      const cos = Math.sqrt(1 - sin * sin);
      const along = length * cos;
      const side = length * sin;
      setBox(cx - r, cy - r, 2 * r, 2 * r);
      body(() => {
        const [ax, ay] = at(along, side);
        const [bx, by] = at(along, -side);
        context.beginPath();
        context.moveTo(tipX, tipY);
        context.lineTo(ax, ay);
        context.arc(cx, cy, r, Math.atan2(ay - cy, ax - cx), Math.atan2(by - cy, bx - cx), false);
        context.closePath();
      }, circle(cx, cy, r));
      icon(cx, cy, 96 * unit * 0.4);
      badge(cx, cy, r * 0.8, r * 0.8, 96 * unit * 0.19);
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
      // The cloth's white outline would cut the pole under it: draw the pole's dark line over it again.
      context.strokeStyle = "#3a3a3a"; context.lineWidth = 3.5 * unit;
      context.beginPath(); context.moveTo(poleX, top); context.lineTo(poleX, top + ch); context.stroke();
      icon(poleX + cw / 2 - notch / 4, top + ch / 2, N * 0.3);
      // Its usual corner is the cloth's top right, clear of the pole.
      badge(poleX + cw / 2, top + ch / 2, cw / 2 - 2 * unit, ch / 2 - 2 * unit, N * 0.12, "tr");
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
      context.lineWidth = 4.5 * unit * border;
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
      badge(cx, cy, R * 0.78, R * 0.78, N * 0.15);
      break;
    }
  }
}
