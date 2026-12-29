import { fillInked, GEOMETRY, paintShape, readStyleKey } from "./markerShape";
import type * as maplibregl from "maplibre-gl";
import { encode, PHOTO_SIDE, PICTURE_SIDE } from "../services/encode";

// Pictures for markers and the map. They are stored in the project as small data URLs;
// this module shrinks new ones, decodes them once and paints the map icons from them.

const MAX_FILE_BYTES = 15 * 1024 * 1024;
const EMOJI_FONT = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
/** Letters and words in the app's font; emoji and flags fall back to the emoji fonts. */
const MARK_FONT = `"Archivo", "Helvetica Neue", Arial, ${EMOJI_FONT}`;

/** Arrival photos are big (about 6 MB each once decoded): only this many stay, and all of the current frame's. */
const MAX_PHOTOS = 8;

const urls = new Map<string, string>();
const decoded = new Map<string, HTMLImageElement>();
const loading = new Map<string, Promise<void>>();
/** Pictures that can't be decoded: they aren't tried again with every frame. */
const failed = new Set<string>();
/** The keys of the pictures seen: working one out takes a while for a big photo. */
const keys = new Map<string, string>();
/** Arrival photos that are decoded or on their way, the one needed longest ago first. All other pictures stay. */
const photos = new Set<string>();

/** Short stable id for a data URL, used in map image names. */
export function imageKey(url: string): string {
  let key = keys.get(url);
  if (key === undefined) {
    let hash = 5381;
    for (let i = 0; i < url.length; i += 7) hash = ((hash * 33) ^ url.charCodeAt(i)) >>> 0;
    key = `${hash.toString(36)}${url.length.toString(36)}`;
    keys.set(url, key);
    urls.set(key, url);
  }
  return key;
}

/** Whether there is nothing to wait for: the picture is ready, or never will be. */
const done = (key: string) => decoded.has(key) || failed.has(key);

function decode(key: string): Promise<void> {
  if (done(key)) return Promise.resolve();
  let promise = loading.get(key);
  if (!promise) {
    const element = new Image();
    element.src = urls.get(key)!;
    promise = element.decode().then(
      // (A photo may have been dropped in the meantime.)
      () => { if (urls.has(key)) decoded.set(key, element); },
      () => { failed.add(key); },
    ).finally(() => loading.delete(key));
    loading.set(key, promise);
  }
  return promise;
}

/**
 * Starts decoding pictures before the map asks for them, so exported frames are complete. `near` are those of them
 * that are only arrival photos: of these, just the latest stay. Resolves when all of them are ready; null: they are.
 */
export function preloadImages(list: string[], near: string[] = []): Promise<unknown> | null {
  const ahead = new Set(near.map(imageKey));
  const others = list.map(imageKey).filter((key) => !ahead.has(key));
  for (const key of others) photos.delete(key); // needed as another picture too: it stays
  const now = [...ahead].filter((key) => photos.has(key) || !decoded.has(key));
  for (const key of now) { photos.delete(key); photos.add(key); }
  for (const key of photos) {
    if (photos.size <= MAX_PHOTOS) break;
    if (ahead.has(key)) continue;
    photos.delete(key);
    decoded.delete(key);
    keys.delete(urls.get(key)!);
    urls.delete(key);
  }
  const missing = [...others, ...now].filter((key) => !done(key));
  return missing.length ? Promise.all(missing.map(decode)) : null;
}

/** A decoded picture for drawing on a canvas, once it is ready. */
export const decodedImage = (url: string) => decoded.get(imageKey(url));

/** Resolves when every picture that is being decoded is ready (export waits for this). */
export const imagesReady = () => Promise.all(loading.values()).then(() => undefined);

/** Pictures that couldn't be decoded get another chance (as an export starts: a phone may have been short of memory). */
export const retryImages = () => failed.clear();

/** Several photos at once, for a stop, as data URLs of at most `PHOTO_SIDE` pixels; at most `max`. `failed` names those that can't be used, and why. */
export function pickImages(max: number): Promise<{ images: string[]; failed: string[] }> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.multiple = true;
    input.addEventListener("change", async () => {
      const files = Array.from(input.files ?? []).slice(0, max);
      const images: string[] = [];
      const failed: string[] = [];
      for (const file of files) {
        if (file.size > MAX_FILE_BYTES) failed.push(`${file.name} (over 15 MB)`);
        else await shrink(file, PHOTO_SIDE).then((image) => images.push(image), () => failed.push(`${file.name} (can't be read)`));
      }
      resolve({ images, failed });
    });
    input.click();
  });
}

/** Lets the person pick a picture for a marker, a stop or the map; at most `PICTURE_SIDE` pixels. */
export function pickImage(): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      try {
        if (file.size > MAX_FILE_BYTES) throw new Error("Pictures can be up to 15 MB.");
        resolve(await shrink(file, PICTURE_SIDE));
      } catch (error) {
        reject(error instanceof Error ? error : new Error("This picture can't be read."));
      }
    });
    input.click();
  });
}

async function shrink(file: File, side: number): Promise<string> {
  const source = await createImageBitmap(file).catch(() => { throw new Error("This picture can't be read."); });
  try {
    return encode(source, side);
  } finally {
    source.close();
  }
}

// --- Map icons -----------------------------------------------------------------
// Icon names: "traveler|<emoji or text>|<color>|<mode badge>[|<shape style>]", "traveler-img|<key>|<color>|<mode badge>[|<shape style>]", "stop-img|<key>", "pic|<key>".

export const travelerIcon = (emoji: string, color: string, image: string | null, mode = "", style = "") =>
  (image ? `traveler-img|${imageKey(image)}|${color}|${mode}` : `traveler|${emoji}|${color}|${mode}`) + (style ? `|${style}` : "");
export const stopIcon = (image: string) => `stop-img|${imageKey(image)}`;
export const pictureIcon = (image: string) => `pic|${imageKey(image)}`;

const SIZES: Record<string, number> = { traveler: 96, "traveler-img": 96, "stop-img": 72, pic: 160, combo: 104 };

/** The shape style of a marker icon (its last part), or null for the look from before the shapes. */
const styleOf = (kind: string, parts: string[]) => (kind === "traveler" || kind === "traveler-img" ? readStyleKey(parts[3] ?? "") : null);
/** An icon's painted size: marker shapes have their own. */
const sizeOf = (kind: string, parts: string[]) => {
  const style = styleOf(kind, parts);
  return style ? GEOMETRY[style.shape].size : SIZES[kind];
};

/** One slice of a combined marker. */
interface Slice {
  icon: string;
  color: string;
  image: string | null;
  /** 0..1: how far the team has joined; the slice grows with it. */
  share: number;
}

/**
 * A combined marker: a circle with one slice per team. Shares are rounded to eighths so that only
 * a few versions are ever painted. Name: "combo|<picture key or ->~<color>~<emoji>~<eighths>|…".
 */
export function combinedIcon(slices: Slice[]): string {
  return `combo|${slices.map(({ icon, color, image, share }) =>
    `${image ? imageKey(image) : "-"}~${color}~${icon}~${Math.max(1, Math.round(share * 8))}`).join("|")}`;
}

function paintCombined(context: CanvasRenderingContext2D, parts: string[], size: number) {
  const slices = parts.map((part) => {
    const [key, color, emoji, eighths] = part.split("~");
    return { picture: key === "-" ? undefined : decoded.get(key), color, emoji, weight: Number(eighths) || 1 };
  });
  const total = slices.reduce((sum, slice) => sum + slice.weight, 0);
  const center = size / 2;
  const radius = size / 2 - 5;
  let angle = -Math.PI / 2;
  const edges: number[] = [];
  for (const slice of slices) {
    const sweep = (slice.weight / total) * Math.PI * 2;
    context.save();
    context.beginPath();
    context.moveTo(center, center);
    context.arc(center, center, radius, angle, angle + sweep);
    context.closePath();
    context.fillStyle = slice.color;
    context.fill();
    if (slice.picture) {
      fillWith(context, slice.picture, 0, 0, size);
    } else {
      // The emoji sits in the middle of its slice, or in the centre while it is the only one.
      const middle = angle + sweep / 2;
      const distance = slices.length > 1 ? radius * 0.5 : 0;
      context.font = `${size * (slices.length > 2 ? 0.3 : 0.36)}px ${EMOJI_FONT}`;
      context.fillStyle = "#ffffff";
      fillCentered(context, slice.emoji, center + Math.cos(middle) * distance, center + Math.sin(middle) * distance);
    }
    context.restore();
    edges.push(angle);
    angle += sweep;
  }
  // White lines between the slices and a white ring around the marker.
  context.strokeStyle = "#ffffff";
  if (slices.length > 1) {
    context.lineWidth = 3;
    for (const edge of edges) {
      context.beginPath();
      context.moveTo(center, center);
      context.lineTo(center + Math.cos(edge) * radius, center + Math.sin(edge) * radius);
      context.stroke();
    }
  }
  context.beginPath();
  context.arc(center, center, radius, 0, Math.PI * 2);
  context.lineWidth = 6;
  context.stroke();
}

/** Draws `picture` to fill the current path (cropped like CSS object-fit: cover). */
function fillWith(context: CanvasRenderingContext2D, picture: HTMLImageElement, x: number, y: number, size: number) {
  const scale = Math.max(size / picture.naturalWidth, size / picture.naturalHeight);
  const width = picture.naturalWidth * scale;
  const height = picture.naturalHeight * scale;
  context.save();
  context.clip();
  context.drawImage(picture, x + (size - width) / 2, y + (size - height) / 2, width, height);
  context.restore();
}

function paint(kind: string, parts: string[], size: number): ImageData {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const context = canvas.getContext("2d")!;
  const picture = kind === "traveler" ? undefined : decoded.get(parts[0]);
  const circle = (inset: number) => {
    context.beginPath();
    context.arc(size / 2, size / 2, size / 2 - inset, 0, Math.PI * 2);
  };
  if (kind === "combo") {
    paintCombined(context, parts, size);
  } else if ((kind === "traveler" || kind === "traveler-img") && styleOf(kind, parts)) {
    paintShape(context, styleOf(kind, parts)!, { text: kind === "traveler" ? parts[0] : "", picture, color: parts[1], mode: parts[2] }, { fillCentered, markFont: MARK_FONT, emojiFont: EMOJI_FONT });
  } else if (kind === "traveler" || kind === "traveler-img") {
    const color = parts[1];
    circle(5);
    context.fillStyle = color;
    context.fill();
    if (picture) {
      circle(9);
      fillWith(context, picture, 0, 0, size);
    } else if (kind === "traveler") {
      // An emoji or a letter fills the circle; a longer word gets smaller until it fits.
      const content = parts[0];
      let font = size * 0.48;
      context.font = `800 ${font}px ${MARK_FONT}`;
      const room = size * 0.7;
      const width = context.measureText(content).width;
      if (width > room) font *= room / width;
      context.font = `800 ${font}px ${MARK_FONT}`;
      context.fillStyle = "#ffffff";
      fillCentered(context, content, size / 2, size / 2);
    }
    circle(5);
    context.lineWidth = 6;
    context.strokeStyle = kind === "traveler" ? "#ffffff" : color;
    context.stroke();
    if (kind === "traveler-img") {
      circle(1.5);
      context.lineWidth = 3;
      context.strokeStyle = "#ffffff";
      context.stroke();
    }
    // A small badge with the travel mode, bottom right.
    const mode = parts[2];
    if (mode) {
      const r = size * 0.2;
      const x = size - r - 1;
      const y = size - r - 1;
      context.beginPath();
      context.arc(x, y, r, 0, Math.PI * 2);
      context.fillStyle = "#ffffff";
      context.fill();
      context.lineWidth = 2.5;
      context.strokeStyle = color;
      context.stroke();
      context.font = `${r * 1.15}px ${EMOJI_FONT}`;
      context.fillStyle = "#161512";
      fillCentered(context, mode, x, y);
    }
  } else if (kind === "stop-img") {
    circle(4);
    context.fillStyle = "#ffffff";
    context.fill();
    if (picture) {
      circle(8);
      fillWith(context, picture, 0, 0, size);
    }
  } else {
    const radius = size * 0.12;
    context.shadowColor = "rgba(0, 0, 0, 0.35)";
    context.shadowBlur = 8;
    context.shadowOffsetY = 3;
    context.beginPath();
    context.roundRect(8, 6, size - 16, size - 16, radius);
    context.fillStyle = "#ffffff";
    context.fill();
    context.shadowColor = "transparent";
    if (picture) {
      context.beginPath();
      context.roundRect(14, 12, size - 28, size - 28, radius * 0.7);
      fillWith(context, picture, 14, 12, size - 28);
    }
  }
  return context.getImageData(0, 0, size, size);
}

const iconCanvases = new Map<string, { canvas: HTMLCanvasElement; complete: boolean }>();

/**
 * A marker icon as a canvas, for drawing it outside the map (the moving marker in the video).
 * Painted at twice its display size, like the map's icons; repainted once its picture is decoded.
 */
export function iconCanvas(name: string): HTMLCanvasElement | null {
  const [kind, ...parts] = name.split("|");
  const size = sizeOf(kind, parts);
  if (!size) return null;
  const keys = kind === "combo" ? parts.map((part) => part.split("~")[0]).filter((key) => key !== "-") : kind === "traveler" ? [] : [parts[0]];
  const ready = keys.every((key) => !urls.has(key) || done(key));
  const cached = iconCanvases.get(name);
  if (cached && (cached.complete || !ready)) return cached.canvas;
  const canvas = cached?.canvas ?? document.createElement("canvas");
  canvas.width = canvas.height = size;
  canvas.getContext("2d")!.putImageData(paint(kind, parts, size), 0, 0);
  iconCanvases.set(name, { canvas, complete: ready });
  // An arrow is painted once per heading: keep the cache from growing without end.
  if (iconCanvases.size > 600) iconCanvases.delete(iconCanvases.keys().next().value!);
  if (!ready) keys.forEach((key) => { if (urls.has(key) && !done(key)) decode(key); });
  return canvas;
}

/** Where an icon stands on its canvas (the map point, as shares) and how it casts a ground shadow. */
export function iconGeometry(name: string): { anchor: [number, number]; ground: { dy: number; w: number } } {
  const [kind, ...parts] = name.split("|");
  const style = styleOf(kind, parts);
  const geometry = GEOMETRY[style?.shape ?? "round"];
  return { anchor: geometry.anchor, ground: geometry.shadow };
}

/**
 * The part of an icon's canvas that small copies (editor previews, chips) show: all of it, but
 * for an arrow only the square around its body (its canvas leaves room for turning).
 */
export function iconFrame(name: string): [number, number, number, number] {
  const [kind, ...parts] = name.split("|");
  const size = sizeOf(kind, parts) ?? 96;
  const style = styleOf(kind, parts);
  if (style?.shape !== "arrow") return [0, 0, size, size];
  const turn = (style.heading * Math.PI) / 180;
  const reach = 96 * 0.325 * 1.8 * 0.72;
  const side = 116;
  const x = size / 2 - Math.sin(turn) * reach - side / 2;
  const y = size / 2 + Math.cos(turn) * reach - side / 2;
  const clamp = (value: number) => Math.max(0, Math.min(size - side, value));
  return [clamp(x), clamp(y), side, side];
}

/** Display size (CSS pixels) of an icon at size 1. */
export const iconSize = (name: string) => {
  const [kind, ...parts] = name.split("|");
  return (sizeOf(kind, parts) ?? 96) / 2;
};

/** Paints marker and picture icons on demand. Pictures that still decode are filled in afterwards. */
export function enableMapImages(map: maplibregl.Map) {
  map.on("styleimagemissing", ({ id }) => {
    if (map.hasImage(id)) return;
    const [kind, ...parts] = id.split("|");
    const size = sizeOf(kind, parts);
    if (!size) return;
    map.addImage(id, paint(kind, parts, size), { pixelRatio: 2 });
    // Pictures that are still decoding are filled in when ready.
    const keys = kind === "combo" ? parts.map((part) => part.split("~")[0]) : kind === "traveler" ? [] : [parts[0]];
    const missing = keys.filter((key) => urls.has(key) && !done(key));
    if (missing.length) {
      Promise.all(missing.map(decode)).then(() => {
        if (map.hasImage(id)) map.updateImage(id, paint(kind, parts, size));
      });
    }
  });
}

/**
 * Draws text centered on its visible shape. Emoji fonts differ a lot in where they put the glyph
 * inside the text box (and report their box, not their ink), so the middle of the drawn pixels is
 * measured instead (`fillInked`).
 */
export function fillCentered(context: CanvasRenderingContext2D, text: string, x: number, y: number) {
  fillInked(context, text, x, y);
}
