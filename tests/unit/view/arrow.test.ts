import { describe, expect, it } from "vitest";
import { readProject, serializeProject } from "../../../src/model/project";
import { videoParts } from "../../../src/model/parts";
import type { LatLng, Leg, Project } from "../../../src/model/types";
import { demo } from "../../fixtures/demo";
import { trip, turn } from "../helpers/frames";

// Which way an arrow marker points, frame by frame (`traveler.steady`: its direction averaged over the seconds around).

/** An arrow along these tracks, a leg each, with the map turned north and no opening or ending. */
function arrow(steady: number, tracks: LatLng[][], legs: Partial<Leg>[] = []): Project {
  const project = demo("solo");
  const team = project.teams[0];
  team.stopIds = team.stopIds.slice(0, tracks.length + 1);
  team.stopIds.forEach((id, i) => {
    const [lat, lng] = i ? tracks[i - 1].at(-1)! : tracks[0][0];
    Object.assign(project.stops.find((stop) => stop.id === id)!, { lat, lng });
  });
  team.legs = tracks.map((track, i) => Object.assign(team.legs[i], { mode: "gpx", track, duration: 6, autoDuration: false, hold: 0, camera: "auto", zoom: 9, easing: "linear", keys: [], waits: [], cameraStops: [], ...legs[i] }));
  Object.assign(project.video, { intro: 0, outro: 0 });
  Object.assign(project.video.traveler, { shape: "arrow", steady });
  return project;
}
const line = (...points: LatLng[]) => points;
/** The arrow's heading (degrees) every 1/30 s from `from` to `to`. */
const headings = (project: Project, from: number, to: number) => trip(project).sweep(from, to, 1 / 30).map(({ frame }) => Number(/:h(\d+)/.exec(frame.data.traveler.features[0].properties!.image)![1]));
const steps = (list: number[]) => list.slice(1).map((heading, i) => Math.abs(turn(list[i], heading)));
const at = (project: Project, time: number) => headings(project, time, time)[0];
/** How far a heading is from what it should be. */
const off = (heading: number, wanted: number) => Math.abs(turn(heading, wanted));

/** Sixty bends in a leg, up to 45° each side of north-east. */
const bends = Array.from({ length: 601 }, (_, i): LatLng => [i / 400 + 0.008 * Math.sin(i / 1.6), i / 400 - 0.008 * Math.sin(i / 1.6)]);

describe("a steady arrow", () => {
  it("doesn't swing with every bend, but keeps to the way", () => {
    expect(Math.max(...steps(headings(arrow(0, [bends]), 0.5, 5.5)))).toBeGreaterThan(20);
    const calm = headings(arrow(0.5, [bends]), 0.5, 5.5);
    expect(Math.max(...steps(calm))).toBeLessThanOrEqual(6);
    expect(Math.max(...calm.map((heading) => off(heading, 45)))).toBeLessThan(15);
  });

  it("follows a real turn on time: halfway round at the corner, and all the way soon after", () => {
    const corner = arrow(0.5, [line([0, 0], [1, 0], [1, 1])]);
    expect(off(at(corner, 2), 0)).toBeLessThanOrEqual(3);
    expect(off(at(corner, 3), 45)).toBeLessThanOrEqual(6);
    expect(off(at(corner, 4), 90)).toBeLessThanOrEqual(3);
  });

  it("turns at a stop instead of jumping, and holds still while it waits, also for a way back", () => {
    for (const [there, back] of [[line([0, 0], [1, 0]), line([1, 0], [1, 1])], [line([0, 0], [1, 0]), line([1, 0], [0, 0])]]) {
      for (const hold of [0, 3]) {
        const project = arrow(0.5, [there, back], [{ hold }]);
        const list = headings(project, 0, 12 + hold);
        expect(Math.max(...steps(list))).toBeLessThanOrEqual(15);
        expect(off(list[0], 0)).toBe(0);
        expect(off(list.at(-1)!, back[1][0] === 1 ? 90 : 180)).toBeLessThanOrEqual(3);
        if (hold) expect(new Set(headings(project, 6, 8.4))).toEqual(new Set([0]));
      }
    }
  });

  it("a wait on the way doesn't turn it, and short legs and a leg to the same place don't make it spin", () => {
    const waiting = arrow(0.5, [line([0, 0], [1, 1])], [{ waits: [{ at: 0.5, seconds: 2, label: "", icon: "" } as any] }]);
    expect(new Set(headings(waiting, 1, 5)).size).toBe(1);
    const short = arrow(0.5, [line([0, 0], [1, 0]), line([1, 0], [1, 0]), line([1, 0], [1.01, 0.01]), line([1.01, 0.01], [1.01, 1])], [{}, { duration: 2 }, { duration: 0.3 }]);
    const list = headings(short, 0, 14);
    expect(Math.max(...steps(list))).toBeLessThanOrEqual(12);
    expect(off(at(short, 7), 0)).toBe(0);
    expect(off(list.at(-1)!, 90)).toBeLessThanOrEqual(3);
  });

  it("is the same for a frame on its own as in a playing video, and doesn't change with the zoom", () => {
    const ways = [bends, bends.slice().reverse()];
    const list = headings(arrow(0.5, ways), 5, 7);
    for (const k of [55, 30, 5]) expect(at(arrow(0.5, ways), 5 + k / 30)).toBe(list[k]);
    const zooming = arrow(0.5, ways, [{ zoom: 5 }, { zoom: 13 }]);
    expect(headings(zooming, 5, 7)).toEqual(list);
  });

  it("a part ends with the arrow as it arrived, not on its way to the next part", () => {
    const project = arrow(0.5, [line([0, 0], [1, 0]), line([1, 0], [1, 1])]);
    project.video.cuts = [project.teams[0].stopIds[1]];
    const t = trip(project);
    const [part] = videoParts(project, t.routes, t.paths);
    const image = t.frame(part.intro + part.end - part.start, part).data.traveler.features[0].properties!.image;
    expect(image).toMatch(/:h0$/);
  });

  it("is kept in the file; files from before keep following every bend", () => {
    const project = demo("solo");
    expect(project.video.traveler.steady).toBe(0.5);
    project.video.traveler.steady = 1.2;
    const file = JSON.parse(JSON.stringify(serializeProject(project)));
    expect(readProject(file).video.traveler.steady).toBe(1.2);
    delete file.video.traveler.steady;
    expect(readProject(file).video.traveler.steady).toBe(0);
  });
});
