import { describe, expect, it } from "vitest";
import { FOLLOW_BLEND, MAX_SWITCHES, followAt, followBlends, followTargets, tidySwitches } from "../../../src/model/follow";

const video = (follow: string, switches: { at: number; follow: string }[] = []) => ({ follow, switches });

describe("followAt", () => {
  it("follows the video's target when nothing is switched", () => {
    expect(followAt(video("all"), 5)).toEqual({ to: "all", from: "all", blend: 1 });
  });
  it("flies over to the new target in FOLLOW_BLEND seconds", () => {
    const v = video("a", [{ at: 10, follow: "b" }]);
    expect(followAt(v, 9.9)).toEqual({ to: "a", from: "a", blend: 1 });
    expect(followAt(v, 10)).toMatchObject({ to: "b", from: "a", blend: 0 });
    expect(followAt(v, 10 + FOLLOW_BLEND / 2).blend).toBeCloseTo(0.5, 9);
    expect(followAt(v, 10 + FOLLOW_BLEND)).toMatchObject({ to: "b", blend: 1 });
  });
  it("sorts switches that are mid-edit and out of order", () => {
    const v = video("a", [{ at: 20, follow: "c" }, { at: 5, follow: "b" }]);
    expect(followAt(v, 6).to).toBe("b");
    expect(followAt(v, 30)).toMatchObject({ to: "c", from: "b" });
  });
  it("a switch to the team already followed does not blend", () => {
    expect(followAt(video("a", [{ at: 5, follow: "a" }]), 5.2).blend).toBe(1);
  });
});

describe("followBlends", () => {
  // Guard: "A follow switch during a fly-over starts from the camera". The second switch mixes from where the camera
  // is at that moment, not from the team before, so the picture never jumps.
  it("a switch during a fly-over stacks on the first: base stays, both blends run", () => {
    const v = video("a", [{ at: 10, follow: "b" }, { at: 10.5, follow: "c" }]);
    const mid = followBlends(v, 10.75);
    expect(mid.base).toBe("a");
    expect(mid.steps.map((s) => s.to)).toEqual(["b", "c"]);
    expect(mid.steps[0].blend).toBeGreaterThan(mid.steps[1].blend);
    expect(mid.steps.every((s) => s.blend > 0 && s.blend < 1)).toBe(true);
  });
  it("the mixed camera is continuous at the moment of the second switch", () => {
    const v = video("a", [{ at: 10, follow: "b" }, { at: 10.5, follow: "c" }]);
    const before = followBlends(v, 10.5 - 1e-6);
    const after = followBlends(v, 10.5);
    // Positions of the targets on a line: a = 0, b = 100, c = 1000. Mix in turn, as the scene does.
    const place: Record<string, number> = { a: 0, b: 100, c: 1000 };
    const position = (r: ReturnType<typeof followBlends>) => r.steps.reduce((at, s) => at + (place[s.to] - at) * s.blend, place[r.base]);
    expect(Math.abs(position(after) - position(before))).toBeLessThan(0.01);
  });
  it("finished flights become the base", () => {
    const v = video("a", [{ at: 10, follow: "b" }, { at: 20, follow: "c" }]);
    expect(followBlends(v, 15)).toEqual({ base: "b", steps: [] });
    expect(followBlends(v, 20.2)).toMatchObject({ base: "b", steps: [{ to: "c" }] });
    expect(followBlends(v, 40)).toEqual({ base: "c", steps: [] });
  });
});

describe("tidySwitches and targets", () => {
  it("sorts, drops switches that change nothing, and lets the later of two close switches win", () => {
    const v = video("a", [{ at: 30, follow: "b" }, { at: 5, follow: "a" }, { at: 10, follow: "b" }, { at: 10.1, follow: "c" }]);
    tidySwitches(v);
    expect(v.switches).toEqual([{ at: 10.1, follow: "c" }, { at: 30, follow: "b" }]);
  });
  it("keeps at most MAX_SWITCHES", () => {
    const v = video("a", Array.from({ length: 100 }, (_, i) => ({ at: i * 2, follow: i % 2 ? "a" : "b" })));
    tidySwitches(v);
    expect(v.switches.length).toBe(MAX_SWITCHES);
  });
  it("lists every followed target once", () => {
    expect(followTargets(video("all", [{ at: 1, follow: "a" }, { at: 9, follow: "all" }, { at: 12, follow: "b" }]))).toEqual(["all", "a", "b"]);
  });
});
