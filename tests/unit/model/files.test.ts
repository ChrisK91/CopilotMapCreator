// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { MAX_TRACK_POINTS } from "../../../src/model/project";
import { emptyProject, readProject, serializeProject } from "../../../src/model/project";
import { changeMode } from "../../../src/model/modes";
import { addTracks, namePlaces, parseGpx, sortTracks } from "../../../src/model/gpx";
import { crc32, zip } from "../../../src/model/zip";
import { startFrame, timecodeLabel } from "../../../src/model/timecode";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("zip", () => {
  it("crc32 matches the standard check value", () => {
    expect(crc32(bytes("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array())).toBe(0);
  });

  it("writes a stored archive that lists every file with its size and checksum", () => {
    const files = [{ name: "a.txt", data: bytes("hello") }, { name: "ü/b.csv", data: bytes("x,y\n1,2\n") }];
    const out = zip(files, new Date(2026, 5, 15, 10, 30, 20));
    const view = new DataView(out.buffer);
    // End of central directory: the last 22 bytes.
    const end = out.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(2);
    // Walk the central directory.
    let at = view.getUint32(end + 16, true);
    const names: string[] = [];
    files.forEach((file) => {
      expect(view.getUint32(at, true)).toBe(0x02014b50);
      expect(view.getUint32(at + 16, true)).toBe(crc32(file.data));
      expect(view.getUint32(at + 24, true)).toBe(file.data.length);
      const nameLength = view.getUint16(at + 28, true);
      names.push(new TextDecoder().decode(out.slice(at + 46, at + 46 + nameLength)));
      // The file's local header sits at the stored offset, its data right after the name.
      const local = view.getUint32(at + 42, true);
      expect(view.getUint32(local, true)).toBe(0x04034b50);
      expect(out.slice(local + 30 + nameLength, local + 30 + nameLength + file.data.length)).toEqual(file.data);
      at += 46 + nameLength;
    });
    expect(names).toEqual(["a.txt", "ü/b.csv"]);
    expect(at).toBe(end);
  });

  it("an empty archive is just the end record", () => {
    expect(zip([]).length).toBe(22);
  });
});

describe("timecode", () => {
  it("labels frames as HH:MM:SS:FF", () => {
    expect(timecodeLabel(0, 30)).toBe("00:00:00:00");
    expect(timecodeLabel(30 * 3600 + 30 * 12 + 15, 30)).toBe("01:00:12:15");
    expect(timecodeLabel(25 * 61 + 24, 25)).toBe("00:01:01:24");
  });
  it("a clip starts at zero, or at one hour, plus where it begins in the whole video", () => {
    expect(startFrame("zero", 0, 30)).toBe(0);
    expect(startFrame("zero", 10, 30)).toBe(300);
    expect(startFrame("hour", 10.5, 25)).toBe(3600 * 25 + 262.5 + 0.5);
    expect(startFrame("hour", -3, 30)).toBe(108000);
  });
});

describe("GPX", () => {
  const gpx = (inner: string) => `<?xml version="1.0"?><gpx>${inner}</gpx>`;
  const pts = (tag: string, n: number) => Array.from({ length: n }, (_, i) => `<${tag} lat="${47 + i * 0.001}" lon="${11 + i * 0.001}"/>`).join("");

  it("reads a track with its name", () => {
    const track = parseGpx(gpx(`<trk><name> Alpine hike </name><trkseg>${pts("trkpt", 5)}</trkseg></trk>`));
    expect(track.name).toBe("Alpine hike");
    expect(track.points).toHaveLength(5);
    expect(track.points[0]).toEqual([47, 11]);
    expect(track.top).toBeUndefined();
    const heights = [900, 1500, 1200].map((ele, i) => `<trkpt lat="${47 + i}" lon="11"><ele>${ele}</ele></trkpt>`).join("");
    expect(parseGpx(gpx(`<trk><trkseg>${heights}</trkseg></trk>`)).top).toEqual([48, 11]);
  });
  it("falls back to route points, then way points, and to a default name", () => {
    expect(parseGpx(gpx(`<rte>${pts("rtept", 3)}</rte>`)).points).toHaveLength(3);
    const waypoints = parseGpx(gpx(pts("wpt", 2)));
    expect(waypoints.points).toHaveLength(2);
    expect(waypoints.name).toBe("GPX track");
  });
  it("drops invalid points and needs two valid ones", () => {
    const mixed = gpx(`<trk><trkseg><trkpt lat="95" lon="0"/><trkpt lat="1" lon="1"/><trkpt lat="2" lon="2"/></trkseg></trk>`);
    expect(parseGpx(mixed).points).toEqual([[1, 1], [2, 2]]);
    expect(() => parseGpx(gpx(pts("trkpt", 1)))).toThrow(/at least two/);
  });
  it("says how a track was travelled: from its type, else from its speed", () => {
    const timed = (type: string, hours: number) => gpx(`<trk>${type && `<type>${type}</type>`}<trkseg><trkpt lat="47" lon="11"><time>2026-06-01T08:00:00Z</time></trkpt><trkpt lat="47.09" lon="11"><time>2026-06-01T${String(8 + hours).padStart(2, "0")}:00:00Z</time></trkpt></trkseg></trk>`);
    const says = (type: string, hours = 1) => parseGpx(timed(type, hours)).activity;
    expect(["cycling", "mountain_biking", "motorcycling", "trail running", "rail", "sailing"].map((type) => says(type))).toEqual(["bike", "bike", "road", "walk", "rail", "boat"]);
    // 10 km in one, two and no hours.
    expect([says("", 1), says("", 2), says("", 0)]).toEqual(["bike", "walk", undefined]);
  });
  it("names the stops after places while they are called after the file", () => {
    const project = emptyProject();
    const team = project.teams[0];
    addTracks(project, team, [{ ...parseGpx(gpx(`<trk><name>Ride</name><trkseg>${pts("trkpt", 3)}</trkseg></trk>`)), activity: "bike" }]);
    expect([team.legs[0].activity, team.legs[0].icon]).toEqual(["bike", "🚲"]);
    const [start, end] = project.stops;
    end.name = "Home";
    expect(namePlaces(project, [{ id: start.id, name: "Home" }, { id: end.id, name: "Elsewhere" }])).toBe(1);
    expect([start.name, end.name]).toEqual(["Home 2", "Home"]);
    const read = readProject(serializeProject(project));
    expect(read.teams[0].legs[0].activity).toBe("bike");
    changeMode(team.legs[0], "line");
    expect([team.legs[0].activity, team.legs[0].icon]).toEqual([undefined, "✦"]);
  });
  it("rejects what is not XML", () => {
    expect(() => parseGpx("<gpx><trk>")).toThrow(/not valid GPX/);
  });
  it("puts several files in the order they were recorded, else by name", () => {
    const file = (name: string, time: string) => ({ ...parseGpx(gpx(`<trk><trkseg><trkpt lat="1" lon="1">${time && `<time>${time}</time>`}</trkpt><trkpt lat="2" lon="2"/></trkseg></trk>`)), file: name });
    const order = (...files: ReturnType<typeof file>[]) => sortTracks(files).map((track) => track.file);
    expect(order(file("a.gpx", "2026-05-02T09:00:00Z"), file("b.gpx", "2026-05-01T09:00:00Z"))).toEqual(["b.gpx", "a.gpx"]);
    expect(order(file("day 10.gpx", ""), file("day 2.gpx", "2026-05-01T09:00:00Z"))).toEqual(["day 2.gpx", "day 10.gpx"]);
  });
  it("thins out long tracks", () => {
    const long = parseGpx(gpx(`<trk><trkseg>${pts("trkpt", 5000)}</trkseg></trk>`));
    expect(long.points.length).toBeLessThanOrEqual(2000);
    expect(long.points.length).toBeLessThan(MAX_TRACK_POINTS);
    expect(long.points.at(-1)![0]).toBeCloseTo(47 + 4999 * 0.001, 9);
  });
});
