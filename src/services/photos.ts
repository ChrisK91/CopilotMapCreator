import { validPoint } from "../model/geo";

// Reads where and when photos were taken, from the EXIF data cameras and phones write into
// them. Everything happens in the browser: the photos are never uploaded anywhere.

/** Most photos read at once. */
export const MAX_PHOTOS = 1000;

export interface PhotoInfo {
  file: File;
  lat: number;
  lng: number;
  /** Wall-clock time where the photo was taken, as if it were UTC (ms). Good for times of day. */
  local: number;
  /** The real moment (ms since 1970), if the photo says its time zone; otherwise null. */
  absolute: number | null;
}

export interface PhotoReading {
  photos: PhotoInfo[];
  /** Photos without a location or time (e.g. sent through a messenger, which removes them). */
  skipped: number;
  /** Of all photos read: how many had a time, a location, and how many couldn't be read at all. */
  withTime: number;
  withLocation: number;
  unreadable: number;
}

/**
 * Time from a camera file name when the photo has none inside: "IMG_20261129_142938.jpg",
 * "PXL_20261129_142938123.jpg", "20261129_142938.jpg" (Android, Pixel, Samsung).
 */
export function timeFromName(name: string): Date | null {
  const match = /(?:^|[^\d])(20\d{2})(\d{2})(\d{2})[_-](\d{2})(\d{2})(\d{2})/.exec(name);
  if (!match) return null;
  const [, y, mo, d, h, mi, s] = match.map(Number);
  const date = new Date(y, mo - 1, d, h, mi, s);
  return date.getMonth() === mo - 1 && date.getDate() === d && h < 24 && mi < 60 && s < 60 ? date : null;
}

/** "+02:00" → 120 minutes. */
function offsetMinutes(value: unknown): number | null {
  const match = typeof value === "string" ? /^([+-])(\d{2}):?(\d{2})$/.exec(value.trim()) : null;
  return match ? (match[1] === "-" ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) : null;
}

/** Reads location and time of each photo; `onProgress` gets how many are done. */
export async function readPhotos(files: File[], onProgress: (done: number) => void): Promise<PhotoReading> {
  // Loaded only when photos are used.
  const { default: exifr } = await import("exifr/dist/lite.esm.mjs");
  const photos: PhotoInfo[] = [];
  let skipped = 0;
  let withTime = 0;
  let withLocation = 0;
  let unreadable = 0;
  for (const [i, file] of files.slice(0, MAX_PHOTOS).entries()) {
    try {
      const data = await exifr.parse(file, { gps: true, exif: true, tiff: true, xmp: false, icc: false, iptc: false, jfif: false, ihdr: false, ifd1: false });
      const inside: unknown = data?.DateTimeOriginal ?? data?.CreateDate ?? data?.DateTime;
      const date = inside instanceof Date && !Number.isNaN(inside.getTime()) ? inside : timeFromName(file.name);
      const lat = Number(data?.latitude);
      const lng = Number(data?.longitude);
      const located = validPoint(lat, lng) && !(lat === 0 && lng === 0);
      if (date) withTime += 1;
      if (located) withLocation += 1;
      if (!date || !located) {
        skipped += 1;
      } else {
        // exifr reads the time as local time of this browser; take its wall-clock parts.
        const local = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds());
        const offset = offsetMinutes(data?.OffsetTimeOriginal ?? data?.OffsetTime);
        photos.push({ file, lat, lng, local, absolute: offset === null ? null : local - offset * 60000 });
      }
    } catch {
      skipped += 1;
      unreadable += 1;
    }
    onProgress(i + 1);
  }
  skipped += Math.max(0, files.length - MAX_PHOTOS);
  photos.sort((a, b) => (a.absolute ?? a.local) - (b.absolute ?? b.local));
  return { photos, skipped, withTime, withLocation, unreadable };
}

/**
 * A small preview of a photo as a data URL (at most `side` pixels), or null if this browser
 * can't show the format (e.g. HEIC outside Safari) and the photo has no embedded preview.
 */
export async function photoPreview(file: File, side = 256): Promise<string | null> {
  let bitmap: ImageBitmap | null = await createImageBitmap(file).catch(() => null);
  if (!bitmap) {
    const { default: exifr } = await import("exifr/dist/lite.esm.mjs");
    const thumb = await exifr.thumbnail(file).catch(() => undefined);
    if (thumb) bitmap = await createImageBitmap(new Blob([thumb as BlobPart], { type: "image/jpeg" })).catch(() => null);
  }
  if (!bitmap) return null;
  const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/webp", 0.85);
}
