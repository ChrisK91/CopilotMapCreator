import { MAX_IMAGE_LENGTH } from "../model/project";

/** The long side of arrival photos: sharp in a 1080p video, small enough for a project file. */
export const PHOTO_SIDE = 1200;
/** The long side of pictures for markers, stops and the map. */
export const PICTURE_SIDE = 256;

const QUALITIES = [0.85, 0.75, 0.65];

/**
 * A picture as a data URL shorter than `maxLength` (a project takes no longer ones), at most `side` pixels: first with
 * less quality, then smaller. WebP; browsers that can't write it (they hand back a PNG) get a JPEG on white for photos,
 * whose PNG would be several MB, and that PNG for small pictures, which keep their transparency.
 */
export function encode(source: ImageBitmap, side: number, maxLength = MAX_IMAGE_LENGTH): string {
  const long = Math.max(source.width, source.height);
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d")!;
  for (let size = Math.min(side, long); ; size *= 0.8) {
    const scale = size / long;
    canvas.width = Math.max(1, Math.round(source.width * scale));
    canvas.height = Math.max(1, Math.round(source.height * scale));
    context.imageSmoothingQuality = "high";
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    let type = "image/webp";
    let url = "";
    // (Once it has to be smaller, the lowest quality is enough.)
    for (const quality of size === Math.min(side, long) ? QUALITIES : QUALITIES.slice(-1)) {
      url = canvas.toDataURL(type, quality);
      if (type === "image/webp" && !url.startsWith("data:image/webp") && side > PICTURE_SIDE) {
        type = "image/jpeg";
        context.globalCompositeOperation = "destination-over";
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.globalCompositeOperation = "source-over";
        url = canvas.toDataURL(type, quality);
      }
      if (url.length < maxLength) return url;
    }
    if (size <= 16) return url;
  }
}
