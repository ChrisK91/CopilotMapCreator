import { describe, expect, it } from "vitest";
import { applyCalm, movesHaste } from "../../../src/model/calmMoves";
import { insertKey, newMoveAt } from "../../../src/model/cameraKeys";
import { buildTimeline } from "../../../src/model/clock";
import { exampleProject } from "../../../src/model/example";
import type { CameraKey, Project } from "../../../src/model/types";
import { frameSize } from "../../../src/view/scene";
import { straightTrip } from "../../fixtures/trip";
import { trip, turn } from "../helpers/frames";

const move = (at: number, bearing: number | null, zoom: number | null = null, extra: Partial<CameraKey> = {}): CameraKey => ({ at, zoom, angle: bearing === null ? null : { pitch: 50, bearing }, look: null, ...extra });
function turning(seconds: number, keys: CameraKey[]) {
  const { project, team } = straightTrip([seconds, 8], "line");
  Object.assign(project.video.view3d, { mode: "free", pitch: 50 });
  Object.assign(project.video.camera, { zoom: 8, maxSpeed: 0 });
  team.legs[0].keys = keys;
  return project;
}
const hasteOf = (project: Project, index = 0, t = 0) => {
  const { routes, paths } = trip(project);
  return movesHaste(project, buildTimeline(project, routes, paths), routes[t], t, index, frameSize(project));
};
/** Degrees and levels a frame at most, at 30 frames a second, on the first leg. */
const fastest = (project: Project) => {
  const cameras = trip(project).sweep(0, project.teams[0].legs[0].duration, 1 / 30).map(({ frame }) => frame.camera);
  const most = (by: (a: (typeof cameras)[number], b: (typeof cameras)[number]) => number) => Math.max(...cameras.slice(1).map((camera, i) => Math.abs(by(cameras[i], camera))));
  return { turn: most((a, b) => turn(a.bearing, b.bearing)), zoom: most((a, b) => b.zoom - a.zoom) };
};
const plain = (words: string[]) => words.map((text) => text.replace(/\u00a0/g, " "));

describe("camera moves too close together", () => {
  it("says so on the move, and spreads them with one tap: only as far as needed, in order", () => {
    const project = turning(6, [move(0.2, 0), move(0.5, 0), move(0.55, 90)]);
    project.teams[0].legs[0].easing = "linear";
    const { words, fix } = hasteOf(project);
    expect(plain(words)).toEqual(["", "", "Turns 90° in 0.3 s: very fast."]);
    expect(fix!.label).toBe("Spread the moves");
    expect(fastest(project).turn).toBeGreaterThan(12);
    const [first, second, third] = project.teams[0].legs[0].keys;
    applyCalm(project, 0, 0, fix!);
    // (The same objects: an open card holds on to them.)
    expect(project.teams[0].legs[0].keys).toEqual([first, second, third]);
    expect([first.at, second.at]).toEqual([0.2, 0.5]);
    expect(third.at).toBeCloseTo(0.688, 2);
    expect(fastest(project).turn).toBeLessThan(5.5);
    expect(hasteOf(project)).toEqual({ words: ["", "", ""], fix: null });
  });

  it("near the leg's end the moves before give way; a zoom counts too, and a short \"Takes\" gets longer", () => {
    const project = turning(6, [move(0.93, null, 8), move(0.97, null, 4)]);
    expect(plain(hasteOf(project).words)[1]).toMatch(/^Zooms 4 levels in 0\.\d s: very fast\.$/);
    applyCalm(project, 0, 0, hasteOf(project).fix!);
    const { keys } = project.teams[0].legs[0];
    expect(keys[0].at).toBeLessThan(0.93);
    expect(keys[1].at).toBeLessThanOrEqual(0.99);
    expect(fastest(project).zoom).toBeLessThan(0.25);
    const timed = turning(8, [move(0.5, 120, null, { seconds: 0.5, anchor: "centre" })]);
    const { fix } = hasteOf(timed);
    expect(fix).toMatchObject({ label: "Take 1.5 s", seconds: null });
    applyCalm(timed, 0, 0, fix!);
    expect(timed.teams[0].legs[0].keys[0]).toMatchObject({ at: 0.5, seconds: 1.5 });
    expect(hasteOf(timed).fix).toBeNull();
  });

  it("a leg too short for its moves gets longer with the same tap; on the trip clock there is only the note", () => {
    const keys = () => [move(0.3, 170), move(0.5, 0), move(0.7, 170)];
    const project = turning(2, keys());
    const { fix } = hasteOf(project);
    expect(fix!.label).toBe(`Make the leg ${fix!.seconds} s long`);
    applyCalm(project, 0, 0, fix!);
    expect(project.teams[0].legs[0].duration).toBe(fix!.seconds);
    expect(hasteOf(project).words.join("")).toBe("");
    const clock = turning(2, keys());
    Object.assign(clock.timing, { mode: "clock", scale: 1 });
    Object.assign(clock.teams[0].legs[0], { depart: 600, arrive: 720 });
    expect(hasteOf(clock).words.some(Boolean)).toBe(true);
    expect(hasteOf(clock).fix).toBeNull();
  });

  it("whatever the moves are, a tap always helps", () => {
    let seed = 7;
    const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const labels = new Set<string>();
    for (let round = 0; round < 250; round += 1) {
      const project = turning(1 + Math.round(random() * 18) / 2, []);
      const [leg] = project.teams[0].legs;
      leg.easing = random() < 0.5 ? "ease" : "linear";
      if (random() < 0.3) leg.waits = [{ at: 0.4, seconds: 1, note: "" }];
      leg.flowing = random() < 0.3;
      for (let k = 0; k < 1 + random() * 5; k += 1) {
        const at = Math.round((0.02 + random() * 0.97) * 100) / 100;
        const own = random() < 0.4 ? { seconds: 0.5 + Math.round(random() * 4) / 2, anchor: (["end", "centre", "start"] as const)[Math.floor(random() * 3)] } : {};
        insertKey(leg, at, { zoom: random() < 0.6 ? 4 + Math.round(random() * 10) : null, angle: random() < 0.6 ? { pitch: 50, bearing: Math.round(random() * 360) - 180 } : null, look: null, ...own }, 0.01);
      }
      const { words, fix } = hasteOf(project);
      if (!words.some(Boolean)) continue;
      expect(fix, `${round}: ${words} ${JSON.stringify(leg)}`).not.toBeNull();
      labels.add(fix!.label.replace(/[\d.]+/, "n"));
      applyCalm(project, 0, 0, fix!);
      expect(hasteOf(project).words.join(""), `${round}`).toBe("");
      expect(leg.keys.every((key, k) => !k || key.at - leg.keys[k - 1].at > 0.0099), `${round}`).toBe(true);
    }
    expect(labels.size).toBeGreaterThan(2);
  });

  it("the demos and ordinary moves aren't spoken of, nor a leg that doesn't follow the marker", () => {
    for (const kind of ["solo", "race"] as const) {
      const project = exampleProject(kind);
      project.teams.forEach((team, t) => team.legs.forEach((_, i) => expect(hasteOf(project, i, t).words.join("")).toBe("")));
    }
    expect(hasteOf(turning(6, [move(0.3, 0), move(0.6, 90, 10), move(1, null, 12, { seconds: 3, anchor: "end" })])).words.join("")).toBe("");
    const idle = turning(6, [move(0.5, 0), move(0.51, 170)]);
    idle.teams[0].legs[0].camera = "overview";
    expect(hasteOf(idle).words.join("")).toBe("");
  });

  it("nor a move the video doesn't show: with the camera on another team or on everyone", () => {
    const project = turning(6, [move(0.2, 0), move(0.25, 150)]);
    const other = structuredClone(project.teams[0]);
    other.id = "other";
    project.teams.push(other);
    const said = (follow: string, switches: { at: number; follow: string }[] = []) => {
      Object.assign(project.video, { follow, switches });
      return hasteOf(project).words.filter(Boolean).length;
    };
    const own = project.teams[0].id;
    expect([said(own), said("all"), said("other")]).toEqual([1, 0, 0]);
    // It counts where the camera is as the move plays, not as the leg begins.
    expect(said("all", [{ at: 0.2, follow: own }])).toBe(1);
    expect(said(own, [{ at: 0.2, follow: "all" }])).toBe(0);
  });

  it("\"Add a move\" puts one where there is room, not ever closer to the last", () => {
    const keys: CameraKey[] = [];
    const places: number[] = [];
    for (let k = 0; k < 6; k += 1) {
      const at = newMoveAt(keys)!;
      places.push(at);
      keys.push(move(at, null, 8));
      keys.sort((a, b) => a.at - b.at);
    }
    expect(places.slice(0, 3)).toEqual([0.5, 0.75, 0.25]);
    expect(Math.min(...keys.slice(1).map((key, k) => key.at - keys[k].at))).toBeGreaterThan(0.09);
    expect(newMoveAt([move(1, null, 10)])).toBe(0.5);
  });
});
