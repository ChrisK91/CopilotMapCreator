/**
 * Timecodes for editors: the "HH:MM:SS:FF" label of a moment, and a QuickTime timecode track
 * ("tmcd") added to a finished MP4, so Premiere, Resolve and Final Cut place every clip of a
 * trip at the same point of one timeline. Mediabunny can't write such a track, so the file is
 * rewritten here: a small track is added to the movie header and its single sample (the
 * number of the first frame) goes into a new data box at the end of the file.
 */

/** Where a file's timecode starts: off, at 00:00:00:00, or at 01:00:00:00 (common in editing). */
export type TimecodeStart = "off" | "zero" | "hour";

/** The first frame number for a clip that starts `seconds` into the whole video. */
export function startFrame(start: TimecodeStart, seconds: number, fps: number) {
  return (start === "hour" ? 3600 * fps : 0) + Math.max(0, Math.round(seconds * fps));
}

/** "01:00:12:15" for a frame number (non-drop: 25, 30 and 60 fps are whole numbers). */
export function timecodeLabel(frame: number, fps: number) {
  const frames = frame % fps;
  const seconds = Math.floor(frame / fps);
  const two = (value: number) => String(value).padStart(2, "0");
  return `${two(Math.floor(seconds / 3600) % 24)}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}:${two(frames)}`;
}

// --- MP4 boxes ----------------------------------------------------------------------------------

interface Box { type: string; start: number; size: number; header: number }

const text = (bytes: Uint8Array, at: number) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);

/** The boxes directly inside `bytes[from, to)`. */
function boxes(bytes: Uint8Array, from: number, to: number): Box[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const list: Box[] = [];
  let at = from;
  while (at + 8 <= to) {
    let size = view.getUint32(at);
    let header = 8;
    if (size === 1) {
      size = Number(view.getBigUint64(at + 8));
      header = 16;
    } else if (size === 0) size = to - at;
    if (size < header || at + size > to) throw new Error("Unexpected MP4 layout.");
    list.push({ type: text(bytes, at + 4), start: at, size, header });
    at += size;
  }
  return list;
}

const child = (bytes: Uint8Array, parent: Box, type: string) => boxes(bytes, parent.start + parent.header, parent.start + parent.size).find((box) => box.type === type);

/** A box from its type and contents. */
function box(type: string, ...parts: Uint8Array[]): Uint8Array {
  const size = 8 + parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(size);
  new DataView(out.buffer).setUint32(0, size);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  let at = 8;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** Big-endian bytes: numbers are 32 bit unless given as [value, bytes]. */
function data(...values: (number | string | [number, number])[]): Uint8Array {
  const bytes: number[] = [];
  for (const value of values) {
    if (typeof value === "string") for (const char of value) bytes.push(char.charCodeAt(0));
    else {
      const [number, length] = Array.isArray(value) ? value : [value, 4];
      for (let i = length - 1; i >= 0; i -= 1) bytes.push(Math.floor(number / 2 ** (8 * i)) & 255);
    }
  }
  return new Uint8Array(bytes);
}

const MATRIX = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000];

/** The timecode track: one sample, the first frame's number, lasting the whole movie. */
function timecodeTrak(id: number, movieDuration: number, frames: number, fps: number, sampleOffset: number) {
  const tkhd = box("tkhd", data(3 /* version 0, enabled and in the movie */, 0, 0, id, 0, movieDuration, 0, 0, [0, 2], [0, 2], [0, 2], [0, 2], ...MATRIX, 0, 0));
  const mdhd = box("mdhd", data(0, 0, 0, fps, frames, [0x55c4, 2] /* undetermined language */, [0, 2]));
  const hdlr = box("hdlr", data(0, 0, "tmcd", 0, 0, 0), new TextEncoder().encode("TimeCodeHandler\0"));
  const tcmi = box("tcmi", data(0, [0, 2], [0, 2], [12, 2], [0, 2], [0, 2], [0, 2], [0, 2], [0, 2], [0, 2], [0, 2], [0, 1]));
  const gmhd = box("gmhd",
    box("gmin", data(0, [0x40, 2], [0x8000, 2], [0x8000, 2], [0x8000, 2], [0, 2], [0, 2])),
    box("tmcd", tcmi));
  const dinf = box("dinf", box("dref", data(0, 1), box("url ", data(1))));
  const entry = box("tmcd", data(0, [0, 2], [1, 2] /* reserved, data reference */, 0, 0 /* flags: non-drop */, fps, 1, [fps, 1], [0, 1]));
  const stbl = box("stbl",
    box("stsd", data(0, 1), entry),
    box("stts", data(0, 1, 1, frames)),
    box("stsc", data(0, 1, 1, 1, 1)),
    box("stsz", data(0, 4, 1)),
    box("stco", data(0, 1, sampleOffset)));
  return box("trak", tkhd, box("mdia", mdhd, hdlr, box("minf", gmhd, dinf, stbl)));
}

/**
 * The MP4 with a timecode track starting at frame `first`. The video track refers to it, so
 * editors read the timecode of every frame. Returns the file unchanged if its layout is unusual.
 */
export function addTimecodeTrack(file: Uint8Array, first: number, fps: number, frames: number): Uint8Array {
  try {
    const top = boxes(file, 0, file.length);
    const moov = top.find((item) => item.type === "moov");
    if (!moov || moov.header !== 8) return file;
    const inner = boxes(file, moov.start + 8, moov.start + moov.size);
    const mvhd = inner.find((item) => item.type === "mvhd");
    const traks = inner.filter((item) => item.type === "trak");
    const video = traks.find((trak) => {
      const mdia = child(file, trak, "mdia");
      const hdlr = mdia && child(file, mdia, "hdlr");
      return hdlr && text(file, hdlr.start + hdlr.header + 8) === "vide";
    });
    if (!mvhd || !video || traks.length !== 1) return file;
    const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
    const version = file[mvhd.start + 8];
    const duration = version === 1 ? Number(view.getBigUint64(mvhd.start + 32)) : view.getUint32(mvhd.start + 24);
    if (duration > 0xffffffff) return file;
    const nextId = view.getUint32(mvhd.start + mvhd.size - 4);
    const tkhd = child(file, video, "tkhd");
    if (!tkhd) return file;

    // The video track refers to the timecode track.
    const tref = box("tref", box("tmcd", data(nextId)));
    const tkhdEnd = tkhd.start + tkhd.size;
    const growth = tref.length + timecodeTrak(nextId, duration, frames, fps, 0).length;
    // Chunk offsets past the movie header move by what it grows.
    const shifted = file.slice();
    const shiftView = new DataView(shifted.buffer);
    const shift = (parent: Box) => {
      for (const item of boxes(file, parent.start + parent.header, parent.start + parent.size)) {
        if (["mdia", "minf", "stbl"].includes(item.type)) shift(item);
        if (item.type === "stco" || item.type === "co64") {
          const count = view.getUint32(item.start + 12);
          for (let i = 0; i < count; i += 1) {
            if (item.type === "stco") {
              const at = item.start + 16 + i * 4;
              const value = view.getUint32(at);
              if (value > moov.start) shiftView.setUint32(at, value + growth);
            } else {
              const at = item.start + 16 + i * 8;
              const value = view.getBigUint64(at);
              if (value > BigInt(moov.start)) shiftView.setBigUint64(at, value + BigInt(growth));
            }
          }
        }
      }
    };
    shift(video);
    shiftView.setUint32(mvhd.start + mvhd.size - 4, nextId + 1);

    // The sample (the first frame's number) goes into its own data box at the end.
    const sample = box("mdat", data(first));
    const sampleOffset = file.length + growth + 8;
    const trak = timecodeTrak(nextId, duration, frames, fps, sampleOffset);
    const videoEnd = video.start + video.size;
    const newVideoSize = video.size + tref.length;
    const out = new Uint8Array(file.length + growth + sample.length);
    let at = 0;
    const put = (bytes: Uint8Array) => {
      out.set(bytes, at);
      at += bytes.length;
    };
    put(shifted.subarray(0, tkhdEnd));
    put(tref);
    put(shifted.subarray(tkhdEnd, videoEnd));
    put(trak);
    put(shifted.subarray(videoEnd));
    put(sample);
    const outView = new DataView(out.buffer);
    outView.setUint32(moov.start, moov.size + growth);
    outView.setUint32(video.start, newVideoSize);
    // Boxes around the video track (none in Mediabunny's files) would need their sizes raised too.
    return out;
  } catch {
    return file;
  }
}
