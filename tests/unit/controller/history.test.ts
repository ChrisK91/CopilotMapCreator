// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

// history.ts keeps its steps in module state and finds its buttons in the page: every test starts from a fresh module.
async function start() {
  vi.resetModules();
  document.body.innerHTML = `<button id="undo-button"></button><button id="redo-button"></button><div id="status"></div>`;
  localStorage.clear();
  const model = await import("../../../src/model/project");
  const modes = await import("../../../src/model/modes");
  const { store, notify } = await import("../../../src/model/store");
  const history = await import("../../../src/controller/history");
  store.project = model.emptyProject();
  history.setupHistory();
  notify("load"); // the first snapshot: "Opened a trip"
  /** One more stop for the first team, as the itinerary does it (a structural edit: one step). */
  const addStop = (name: string) => {
    const stop = model.createStop(name, 50 + store.project.stops.length, 10);
    store.project.stops.push(stop);
    store.project.teams[0].stopIds.push(stop.id);
    if (store.project.teams[0].stopIds.length > 1) store.project.teams[0].legs.push(modes.defaultLeg("road"));
    notify("route");
  };
  const stops = () => store.project.teams[0].stopIds.length;
  return { ...history, store, notify, addStop, stops, model };
}

describe("history", () => {
  beforeEach(() => vi.useFakeTimers());

  // Guard: "Stuck Undo (readProject gives stops new ids)". Undo restores through readProject, which gives stops new ids:
  // the restored trip must count as the current state, or the next undo found a "new edit" and stayed on the same step.
  it("undo steps back through every added stop, down to none", async () => {
    const h = await start();
    h.addStop("A"); h.addStop("B"); h.addStop("C");
    expect(h.stops()).toBe(3);
    h.undo(); expect(h.stops()).toBe(2);
    h.undo(); expect(h.stops()).toBe(1);
    h.undo(); expect(h.stops()).toBe(0);
    expect(h.historySteps().past).toHaveLength(0);
  });

  it("redo brings the stops back, one step at a time", async () => {
    const h = await start();
    h.addStop("A"); h.addStop("B");
    h.undo(); h.undo();
    h.redo(); expect(h.stops()).toBe(1);
    h.redo(); expect(h.stops()).toBe(2);
    expect(h.historySteps().future).toBe(0);
  });

  it("a new edit after an undo ends the redo steps", async () => {
    const h = await start();
    h.addStop("A"); h.addStop("B");
    h.undo();
    expect(h.historySteps().future).toBe(1);
    h.addStop("C");
    expect(h.historySteps().future).toBe(0);
  });

  it("an automatic change after an edit does not become a step of its own (absorb)", async () => {
    const h = await start();
    h.addStop("A"); h.addStop("B");
    h.store.project.teams[0].legs[0].duration = 7.5; // routing worked out an automatic time
    h.absorb();
    expect(h.historySteps().past).toHaveLength(2); // opened, A: B is the live one
    h.undo();
    expect(h.stops()).toBe(1);
  });

  it("nor when a tweak was still waiting as the edit came", async () => {
    const h = await start();
    h.addStop("A");
    h.store.project.video.headline = "Trip"; h.notify("look");
    h.addStop("B");
    h.store.project.teams[0].legs[0].duration = 7.5;
    h.absorb();
    h.undo();
    expect(h.stops()).toBe(1);
  });

  it("quick style tweaks are grouped into one step after 500 ms", async () => {
    const h = await start();
    for (const title of ["T", "Tr", "Tri", "Trip"]) { h.store.project.video.headline = title; h.notify("look"); vi.advanceTimersByTime(100); }
    expect(h.historySteps().past).toHaveLength(0); // still waiting: the last tweak was 100 ms ago
    vi.advanceTimersByTime(500);
    const steps = h.historySteps();
    expect(steps.past).toHaveLength(1);
    expect(steps.now.label).toBe("Video settings");
    h.undo();
    expect(h.store.project.video.headline).not.toBe("Trip");
  });

  it("an edit of its own (settle) doesn't share a step with the tweak just before it", async () => {
    const h = await start();
    h.store.project.video.headline = "Trip"; h.notify("look");
    h.settle();
    h.store.project.video.intro = 5; h.notify("look");
    h.settle();
    expect(h.historySteps().past).toHaveLength(2);
    h.undo();
    expect(h.store.project.video).toMatchObject({ headline: "Trip", intro: 2 });
    vi.advanceTimersByTime(600); // the timer is gone with the step
    expect(h.historySteps().past).toHaveLength(1);
  });

  it("the history list names what changed", async () => {
    const h = await start();
    h.addStop("A");
    expect(h.historySteps().now.label).toBe("Added a stop");
  });

  it("autosave keeps the latest trip in the browser", async () => {
    const h = await start();
    h.addStop("A");
    const { lastTrip } = await import("../../../src/controller/autosave");
    expect((await lastTrip()).project?.stops.map((s) => s.name)).toEqual(["A"]);
  });
});

describe("describeChange", () => {
  it("says in a few words what changed between two snapshots", async () => {
    vi.resetModules();
    const { describeChange } = await import("../../../src/controller/history");
    const { emptyProject, createStop, serializeProject } = await import("../../../src/model/project");
    const before = emptyProject();
    const after = structuredClone(before);
    const stop = createStop("A", 1, 2);
    after.stops.push(stop);
    after.teams[0].stopIds.push(stop.id);
    const json = (p: typeof before) => JSON.stringify(serializeProject(p));
    expect(describeChange(json(before), json(after))).toBe("Added a stop");
    expect(describeChange(json(after), json(before))).toBe("Removed a stop");
    expect(describeChange(json(before), "not json")).toBe("Change");
  });
});
