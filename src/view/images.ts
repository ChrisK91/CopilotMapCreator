import type * as maplibregl from "maplibre-gl";

// Pictures for markers and the map. They are stored in the project as small data URLs;
// this module shrinks new ones, decodes them once and paints the map icons from them.

const MAX_SIDE = 256;
const MAX_FILE_BYTES = 15 * 1024 * 1024;
const EMOJI_FONT = '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';

const urls = new Map<string, string>();
const decoded = new Map<string, HTMLImageElement>();
const loading = new Map<string, Promise<void>>();

/** Short stable id for a data URL, used in map image names. */
export function imageKey(url: string): string {
  let hash = 5381;
  for (let i = 0; i < url.length; i += 7) hash = ((hash * 33) ^ url.charCodeAt(i)) >>> 0;
  const key = `${hash.toString(36)}${url.length.toString(36)}`;
  urls.set(key, url);
  return key;
}

function decode(key: string): Promise<void> {
  if (decoded.has(key)) return Promise.resolve();
  let promise = loading.get(key);
  if (!promise) {
    const element = new Image();
    element.src = urls.get(key)!;
    promise = element.decode().then(
      () => { decoded.set(key, element); },
      () => undefined,
    ).finally(() => loading.delete(key));
    loading.set(key, promise);
  }
  return promise;
}

/** Starts decoding pictures before the map asks for them, so exported frames are complete. */
export function preloadImages(list: string[]) {
  for (const url of list) decode(imageKey(url));
}

/** A decoded picture for drawing on a canvas, once it is ready. */
export const decodedImage = (url: string) => decoded.get(imageKey(url));

/** Resolves when every picture that is being decoded is ready (export waits for this). */
export const imagesReady = () => Promise.all(loading.values()).then(() => undefined);

/** Lets the person pick an image file and returns it shrunk to at most 256 px as a data URL. */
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
        resolve(await shrink(file));
      } catch (error) {
        reject(error instanceof Error ? error : new Error("This picture can't be read."));
      }
    });
    input.click();
  });
}

async function shrink(file: File): Promise<string> {
  const source = await createImageBitmap(file).catch(() => { throw new Error("This picture can't be read."); });
  const scale = Math.min(1, MAX_SIDE / Math.max(source.width, source.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = Math.max(1, Math.round(source.height * scale));
  canvas.getContext("2d")!.drawImage(source, 0, 0, canvas.width, canvas.height);
  source.close();
  // WebP keeps files small and transparent; browsers that can't write it return PNG.
  return canvas.toDataURL("image/webp", 0.85);
}

// --- Map icons -----------------------------------------------------------------
// Icon names: "traveler|<emoji>|<color>", "traveler-img|<key>|<color>", "stop-img|<key>", "pic|<key>".

export const travelerIcon = (emoji: string, color: string, image: string | null) =>
  image ? `traveler-img|${imageKey(image)}|${color}` : `traveler|${emoji}|${color}`;
export const stopIcon = (image: string) => `stop-img|${imageKey(image)}`;
export const pictureIcon = (image: string) => `pic|${imageKey(image)}`;

const SIZES: Record<string, number> = { traveler: 96, "traveler-img": 96, "stop-img": 72, pic: 160 };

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
  if (kind === "traveler" || kind === "traveler-img") {
    const color = parts[1];
    circle(5);
    context.fillStyle = color;
    context.fill();
    if (picture) {
      circle(9);
      fillWith(context, picture, 0, 0, size);
    } else if (kind === "traveler") {
      context.font = `${size * 0.48}px ${EMOJI_FONT}`;
      context.fillStyle = "#ffffff";
      fillCentered(context, parts[0], size / 2, size / 2);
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

/** Paints marker and picture icons on demand. Pictures that still decode are filled in afterwards. */
export function enableMapImages(map: maplibregl.Map) {
  map.on("styleimagemissing", ({ id }) => {
    if (map.hasImage(id)) return;
    const [kind, ...parts] = id.split("|");
    const size = SIZES[kind];
    if (!size) return;
    map.addImage(id, paint(kind, parts, size), { pixelRatio: 2 });
    if (kind !== "traveler" && urls.has(parts[0]) && !decoded.has(parts[0])) {
      decode(parts[0]).then(() => {
        if (map.hasImage(id)) map.updateImage(id, paint(kind, parts, size));
      });
    }
  });
}

/**
 * Draws text centered on its visible shape. Emoji fonts differ a lot in where they put the glyph
 * inside the text box, so "middle"/"center" alone leaves icons off center on some devices.
 */
export function fillCentered(context: CanvasRenderingContext2D, text: string, x: number, y: number) {
  context.textAlign = "left";
  context.textBaseline = "alphabetic";
  const box = context.measureText(text);
  const width = box.actualBoundingBoxLeft + box.actualBoundingBoxRight;
  const height = box.actualBoundingBoxAscent + box.actualBoundingBoxDescent;
  if (!width || !height) {
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(text, x, y);
    return;
  }
  context.fillText(text, x - width / 2 + box.actualBoundingBoxLeft, y + height / 2 - box.actualBoundingBoxDescent);
}
