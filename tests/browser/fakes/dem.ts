import { crc32, deflateSync } from "node:zlib";

/** A grey-free RGB PNG from raw pixels (no dependency: 8-bit truecolour, no filtering). */
export function png(width: number, height: number, rgb: Uint8Array): Buffer {
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    rows[y * (width * 3 + 1)] = 0;
    rows.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * (width * 3 + 1) + 1);
  }
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "ascii");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

/** A satellite tile of one color, unlike anything else on the map. */
export const plainTile = (r: number, g: number, b: number): Buffer => png(256, 256, Uint8Array.from({ length: 256 * 256 * 3 }, (_, i) => [r, g, b][i % 3]));

const cache = new Map<string, Buffer>();
/** Terrarium elevation tile: rolling hills up to ~1800 m (elevation = R*256 + G + B/256 - 32768). */
export function demTile(z: number, x: number, y: number): Buffer {
  const key = `${z}/${x}/${y}`;
  let body = cache.get(key);
  if (!body) {
    const n = 2 ** z;
    const rgb = new Uint8Array(256 * 256 * 3);
    for (let j = 0; j < 256; j += 1) {
      const py = (y + (j + 0.5) / 256) / n;
      for (let i = 0; i < 256; i += 1) {
        const px = (x + (i + 0.5) / 256) / n;
        // Bumps a few kilometres across, like ridges along a road (the camera must not jump over them).
        const e = 900 + 900 * Math.sin(px * 2 * Math.PI * 180) * Math.cos(py * 2 * Math.PI * 140) + 150 * Math.sin(px * 2 * Math.PI * 5000) * Math.cos(py * 2 * Math.PI * 4000);
        const v = e + 32768;
        const r = Math.floor(v / 256);
        const o = (j * 256 + i) * 3;
        rgb[o] = r;
        rgb[o + 1] = Math.floor(v - r * 256);
        rgb[o + 2] = Math.floor((v - Math.floor(v)) * 256);
      }
    }
    body = png(256, 256, rgb);
    cache.set(key, body);
  }
  return body;
}
