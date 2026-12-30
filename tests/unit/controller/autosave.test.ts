// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "../../../src/model/types";
import { fakeLocks, FakeIndexedDB } from "../helpers/fakeBrowser";

const OLD = "waypoint-slop:autosave";
const NEW = "waypoint-slop:autosave2";
const RESCUE = "waypoint-slop:rescue";

/** A picture of its own for each `n`. */
const photo = (n: number, size = 60) => `data:image/jpeg;base64,${String(n).padStart(4, "0")}${"A".repeat(size)}`;
const TRACK = Array.from({ length: 50 }, (_, i): [number, number] => [47 + i / 1000, 11.123456 + i / 1000]);

let idb: FakeIndexedDB;

/** Lets every promise that can go on do so. */
const flush = async () => { for (let i = 0; i < 80; i += 1) await Promise.resolve(); };
const status = () => document.querySelector("#status")!.textContent ?? "";
const kept = (key: string) => localStorage.getItem(key);
const button = (name: string) => Array.from(document.querySelectorAll<HTMLButtonElement>("#restore-dialog button")).find((item) => item.textContent === name)!;

/** From here on `localStorage` holds this many characters, as a browser with about 5 MB does. */
function limitStorage(room: number) {
  const real = localStorage;
  const names = [OLD, NEW, RESCUE];
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => real.getItem(key),
    removeItem: (key: string) => real.removeItem(key),
    setItem: (key: string, value: string) => {
      if (value.length + names.filter((name) => name !== key).reduce((sum, name) => sum + (real.getItem(name)?.length ?? 0), 0) > room) throw new Error("QuotaExceededError");
      real.setItem(key, value);
    },
  });
}

/** Opens the app as `main.ts` does (a reload keeps `localStorage` and `idb`), up to the last trip. */
async function visit() {
  vi.resetModules();
  document.body.innerHTML = `<button id="undo-button"></button><button id="redo-button"></button><div id="status"></div>`;
  const model = await import("../../../src/model/project");
  const { defaultLeg } = await import("../../../src/model/modes");
  const { store, notify } = await import("../../../src/model/store");
  const history = await import("../../../src/controller/history");
  const autosave = await import("../../../src/controller/autosave");
  const blobs = await import("../../../src/services/blobStore");
  autosave.claimSaves();
  const last = autosave.lastTrip();
  const begin = async () => {
    const trip = await last;
    history.setupHistory();
    trip.say();
    store.project = trip.project ?? model.emptyProject();
    notify("load");
    autosave.offerRescue();
  };
  const addStop = (name: string) => {
    const stop = model.createStop(name, 47 + store.project.stops.length / 1000, 11);
    store.project.stops.push(stop);
    const [team] = store.project.teams;
    team.stopIds.push(stop.id);
    if (team.stopIds.length > 1) team.legs.push(defaultLeg("road"));
    notify("route");
    return stop;
  };
  const addPhoto = (n: number, size?: number) => { store.project.stops[0].photos.push(photo(n, size)); notify("stops"); };
  const addTrack = () => { Object.assign(store.project.teams[0].legs[0], { mode: "gpx", track: TRACK }); notify("route"); };
  return { ...history, ...autosave, ...blobs, model, store, notify, last, begin, addStop, addPhoto, addTrack };
}

/** A visit that is under way, on an empty trip or the last one. */
async function app() {
  const visited = await visit();
  await visited.begin();
  return visited;
}

/** A trip of two stops with a photo and a GPX track, saved with references. */
async function savedTrip() {
  const a = await app();
  a.addStop("A"); a.addStop("B"); a.addPhoto(1); a.addTrack();
  await flush();
  expect(kept(NEW)).toContain("blob:");
  return a;
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  idb = new FakeIndexedDB();
  vi.stubGlobal("indexedDB", idb);
  vi.stubGlobal("navigator", Object.assign(Object.create(navigator), {}));
  Object.defineProperty(navigator, "locks", { value: fakeLocks(), configurable: true });
});
afterEach(() => { vi.clearAllTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("undo with photos and tracks", () => {
  it("undo and redo bring a photo and a GPX leg back, and Undo never gets stuck on them", async () => {
    const a = await app();
    const text = () => JSON.stringify(a.store.project.teams[0].legs.map((leg) => leg.track));
    a.addStop("A"); a.addStop("B"); a.addPhoto(1); a.addTrack(); a.addPhoto(2);
    a.undo();
    expect(a.store.project.stops[0].photos).toEqual([photo(1)]);
    a.undo(); expect(text()).toBe("[null]");
    a.undo(); expect(a.store.project.stops[0].photos).toEqual([]);
    a.undo(); a.undo();
    expect([a.store.project.stops.length, a.historySteps().past.length]).toEqual([0, 0]);
    for (let i = 0; i < 5; i += 1) a.redo();
    expect(text()).toBe(JSON.stringify([TRACK]));
    expect(a.store.project.stops[0].photos).toEqual([photo(1), photo(2)]);
    expect(a.historySteps().future).toBe(0);
  });

  it("no step holds a picture or a track, one used twice is stored once, and changes keep their names", async () => {
    const a = await app();
    a.addStop("A"); a.addStop("B"); a.addTrack(); a.addPhoto(1);
    expect(a.historySteps().now.label).toBe("Edited a stop");
    a.store.project.teams[0].image = photo(1);
    a.notify("look"); a.settle();
    expect(a.historySteps().now.label).toBe("Changed a team");
    const packed = JSON.stringify(a.pack(a.store.project));
    expect(packed).not.toMatch(/data:image|11\.123456/);
    await flush();
    expect(idb.writes.filter((value) => value === photo(1))).toHaveLength(1);
    expect(idb.disk.size).toBe(2);
  });

  it("every picture and track field is packed, unpacked as it was, and a saved file still holds everything", async () => {
    const a = await visit();
    const project: Project = a.model.emptyProject();
    const stops = [1, 2].map((n) => ({ ...a.model.createStop(`S${n}`, n, n), image: photo(n), photos: [photo(10 + n), photo(20 + n)] }));
    project.stops.push(...stops);
    const { defaultLeg } = await import("../../../src/model/modes");
    Object.assign(project.teams[0], { image: photo(3), stopIds: stops.map((stop) => stop.id), legs: [{ ...defaultLeg("gpx"), track: TRACK }] });
    project.pictures.push({ ...{ id: "p", lat: 1, lng: 2, label: "", size: 1, appearAt: 0 }, image: photo(4) } as Project["pictures"][number]);
    const file = JSON.stringify(a.model.serializeProject(project));
    const packed = JSON.stringify(a.model.serializeProject(a.pack(project)));
    // (Any picture or track field added later shows up here: nothing long is left.)
    expect(packed).not.toMatch(/data:|\[\[/);
    expect(a.references(JSON.parse(packed)).size).toBe(9);
    expect(JSON.stringify(a.unpack(JSON.parse(packed)).data)).toBe(file);
    expect(JSON.stringify(a.model.serializeProject(project))).toBe(file);
    expect(file.match(/data:image/g)).toHaveLength(8);
  });
});

describe("the autosave", () => {
  // Guard: "A reference saved before its picture is on disk".
  it("has the picture itself until the browser's storage has it for sure, and only then a reference", async () => {
    idb.writing = "hold";
    const a = await app();
    a.addStop("A"); a.addPhoto(1);
    await flush();
    expect(kept(OLD)).toContain(photo(1));
    expect(kept(NEW)).toBeNull();
    // A later edit doesn't change that, nor write the picture again.
    a.addStop("B");
    await flush();
    expect(kept(OLD)).toContain(photo(1));
    expect(idb.writes).toEqual([photo(1)]);
    idb.finish();
    await flush();
    expect(kept(OLD)).toBeNull();
    expect(kept(NEW)).not.toContain("data:image");
    expect(JSON.parse(kept(NEW)!).stops).toHaveLength(2);
    // The next picture stands next to the first one's reference, and once nothing is referred to the old save is back.
    idb.writing = "hold";
    a.addPhoto(2);
    expect([kept(NEW)!.includes(photo(2)), kept(NEW)!.includes(photo(1))]).toEqual([true, false]);
    a.store.project.stops[0].photos = [];
    a.notify("stops");
    expect([kept(OLD)!.includes("blob:"), kept(NEW)]).toEqual([false, null]);
  });

  it.each(["abort", "no IndexedDB", "error", "never"])("keeps pictures in the save when storing them fails (%s), and a reload has them", async (how) => {
    if (how === "abort") idb.writing = "abort";
    else if (how === "no IndexedDB") vi.stubGlobal("indexedDB", undefined);
    else idb.opening = how as "error" | "never";
    let a = await app();
    a.addStop("A"); a.addStop("B"); a.addPhoto(1); a.addTrack();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(kept(OLD)).toContain(photo(1));
    expect(kept(NEW)).toBeNull();
    a = await visit();
    expect(a.last, "restores at once").not.toBeInstanceOf(Promise);
    await a.begin();
    expect(a.store.project.stops[0].photos).toEqual([photo(1)]);
    expect(a.store.project.teams[0].legs[0].track).toEqual(TRACK);
  });

  it("a trip that doesn't fit while its photo is stored keeps the save before, says nothing, and is saved right after", async () => {
    idb.writing = "hold";
    limitStorage(20_000);
    const a = await app();
    a.addStop("A");
    const before = kept(OLD);
    a.addPhoto(1, 30_000);
    await flush();
    expect(kept(OLD)).toBe(before);
    expect(status()).not.toContain("too big");
    idb.finish();
    await flush();
    expect(a.references(JSON.parse(kept(NEW)!)).size).toBe(1);
    expect(status()).not.toContain("too big");
    // A photo that can't be stored at all: now it says so, and the save before stays.
    idb.writing = "abort";
    const good = kept(NEW);
    a.addPhoto(2, 30_000);
    await flush();
    expect(status()).toMatch(/too big to keep.*deleting old versions/);
    expect(kept(NEW)).toBe(good);
  });

  it("the big old save makes room when it and the small new one don't fit next to each other", async () => {
    const a = await visit();
    const project = a.model.emptyProject();
    project.stops.push({ ...a.model.createStop("A", 1, 2), photos: [photo(1, 30_000)] });
    project.teams[0].stopIds.push(project.stops[0].id);
    const text = JSON.stringify(a.model.serializeProject(project));
    localStorage.setItem(OLD, text);
    limitStorage(text.length + 50);
    await app();
    await flush();
    expect(kept(OLD)).toBeNull();
    expect(JSON.parse(kept(NEW)!).stops[0].photos[0]).toMatch(/^blob:/);
  });
});

describe("saving again without an edit", () => {
  const OTHER = JSON.stringify({ format: "waypoint-slop-project", version: 3, stops: [], teams: [{ stopIds: [] }], note: "another tab's" });

  it.each(["the save had the photo in it", "the save didn't fit"])("never replaces what another tab saved meanwhile (%s)", async (how) => {
    idb.writing = "hold";
    if (how === "the save didn't fit") limitStorage(20_000);
    const a = await app();
    a.addStop("A"); a.addPhoto(1, how === "the save didn't fit" ? 30_000 : 60);
    await flush();
    localStorage.setItem(OLD, OTHER);
    idb.finish();
    await flush();
    expect([kept(OLD), kept(NEW)]).toEqual([OTHER, null]);
    a.addStop("B"); // an edit here is newer again
    expect([kept(OLD), JSON.parse(kept(NEW)!).stops.length]).toEqual([null, 2]);
  });

  it("writes everything again when the stored pictures are deleted while the app is open", async () => {
    const a = await savedTrip();
    idb.writing = "hold";
    idb.delete();
    expect(kept(OLD), "whole until they are stored again").toContain(photo(1));
    await flush();
    idb.finish();
    await flush();
    expect(kept(NEW)).toContain("blob:");
    expect([...idb.disk.values()].map(({ value }) => value).sort()).toEqual([JSON.stringify(TRACK), photo(1)].sort());
    // Also a picture that was just being written into the deleted database: that write doesn't count.
    a.addPhoto(2);
    await flush();
    idb.writing = "abort";
    idb.delete();
    await flush();
    expect(kept(OLD)).toContain(photo(2));
    idb.writing = "hold";
    a.addStop("C");
    await flush();
    idb.finish();
    await flush();
    expect(idb.disk.size).toBe(3);
    expect((await app()).store.project.stops[0].photos).toEqual([photo(1), photo(2)]);
  });

  it("not when another tab saved since", async () => {
    await savedTrip();
    localStorage.removeItem(NEW);
    localStorage.setItem(OLD, OTHER);
    idb.delete();
    await flush();
    expect([kept(OLD), kept(NEW)]).toEqual([OTHER, null]);
  });
});

describe("a damaged save", () => {
  const press = (name: string) => Array.from(document.querySelectorAll<HTMLButtonElement>("#rescue-dialog button")).find((item) => item.textContent === name)!.click();
  let files: Blob[];
  beforeEach(() => {
    files = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    vi.spyOn(URL, "createObjectURL").mockImplementation((file) => { files.push(file as Blob); return "blob:x"; });
  });
  /** Damages the save of a trip with a photo and a track: text cut short, or readable but no project. */
  async function damage(how: string) {
    await savedTrip();
    localStorage.setItem(NEW, how === "cut short" ? kept(NEW)!.slice(0, -5) : kept(NEW)!.replace('"version":3', '"version":99'));
    return app();
  }

  it.each(["cut short", "no project"])("is offered on each visit, and saved as a file with its photo and track (%s)", async (how) => {
    await damage(how);
    press("Not now");
    await app();
    expect(kept(RESCUE)).not.toBeNull();
    press("Save as file");
    await flush();
    const text = await files[0].text();
    expect(text).not.toContain("blob:");
    expect(text).toContain(JSON.stringify(photo(1)));
    expect(text).toContain(JSON.stringify(TRACK));
    expect(status()).toBe("Saved the damaged trip as a file.");
    expect(kept(RESCUE)).toBeNull();
    await app();
    expect(document.querySelector("#rescue-dialog")).toBeNull();
  });

  it("says when photos aren't in the file, and stays while they may still be readable", async () => {
    await damage("cut short");
    idb.reading = "error";
    press("Save as file");
    await flush();
    expect(status()).toContain("can't be read right now and aren't in it");
    expect(kept(RESCUE)).not.toBeNull();
    idb.reading = "now";
    idb.disk.clear();
    await app();
    press("Save as file");
    await flush();
    expect(status()).toContain("without 2 of its photos and GPX tracks");
    expect(kept(RESCUE)).toBeNull();
  });

  it("goes when it is deleted", async () => {
    await damage("cut short");
    press("Delete it");
    expect([kept(RESCUE), files.length]).toEqual([null, 0]);
  });
});

describe("the last visit's trip", () => {
  it("comes back with its photo and track, whose references stay the same", async () => {
    const before = await savedTrip();
    const ids = before.references(JSON.parse(kept(NEW)!));
    const writes = idb.writes.length;
    const a = await app();
    expect(a.store.project.stops[0].photos).toEqual([photo(1)]);
    expect(a.store.project.teams[0].legs[0].track).toEqual(TRACK);
    expect(status()).toContain("Welcome back");
    a.addStop("C");
    await flush();
    expect(a.references(JSON.parse(kept(NEW)!))).toEqual(ids);
    expect(idb.writes).toHaveLength(writes);
  });

  it("of an older version of the app opens at once, and its pictures move out of it", async () => {
    let a = await visit();
    const project = a.model.emptyProject();
    project.stops.push({ ...a.model.createStop("A", 1, 2), photos: [photo(1)] });
    project.teams[0].stopIds.push(project.stops[0].id);
    localStorage.setItem(OLD, JSON.stringify(a.model.serializeProject(project)));
    idb.writing = "hold";
    a = await visit();
    expect(a.last).not.toBeInstanceOf(Promise);
    await a.begin();
    await flush();
    expect(kept(OLD), "still whole while the picture is stored").toContain(photo(1));
    idb.finish();
    await flush();
    expect([kept(OLD), kept(NEW)!.includes("blob:")]).toEqual([null, true]);
  });

  it("with both saves there, an older version wrote last: its trip counts, unless it is empty", async () => {
    await savedTrip();
    const recent = kept(NEW)!;
    const { emptyProject, createStop, serializeProject } = await import("../../../src/model/project");
    const project = emptyProject();
    localStorage.setItem(OLD, JSON.stringify(serializeProject(project)));
    expect((await app()).store.project.stops.map((stop) => stop.name)).toEqual(["A", "B"]);
    localStorage.setItem(NEW, recent);
    project.stops.push(createStop("Older", 1, 2));
    project.teams[0].stopIds.push(project.stops[0].id);
    localStorage.setItem(OLD, JSON.stringify(serializeProject(project)));
    expect((await app()).store.project.stops.map((stop) => stop.name)).toEqual(["Older"]);
    expect(kept(NEW)).toBeNull();
  });

  it("opens without a photo and a track that are gone, and says how many", async () => {
    await savedTrip();
    idb.disk.clear();
    const a = await app();
    expect(a.store.project.stops.map((stop) => [stop.name, stop.photos.length])).toEqual([["A", 0], ["B", 0]]);
    expect(a.store.project.teams[0].legs[0]).toMatchObject({ mode: "gpx", track: null });
    expect(status()).toContain("but 1 photo and 1 GPX track are gone from this browser");
  });

  it.each(["a read error", "an open error", "no answer"])("%s never touches the save: it asks, and trying again has everything", async (how) => {
    await savedTrip();
    const before = kept(NEW);
    if (how === "a read error") idb.reading = "error";
    else idb.opening = how === "no answer" ? "never" : "error";
    const a = await visit();
    const started = a.begin();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(button("Try again")).toBeTruthy();
    expect([kept(NEW), kept(OLD)]).toEqual([before, null]);
    // Closed in any other way, it asks again.
    document.querySelector<HTMLDialogElement>("#restore-dialog")!.close();
    expect(document.querySelector<HTMLDialogElement>("#restore-dialog")!.open).toBe(true);
    idb.reading = "now"; idb.opening = "now";
    button("Try again").click();
    await flush();
    await started;
    expect(a.store.project.stops[0].photos).toEqual([photo(1)]);
    expect(a.store.project.teams[0].legs[0].track).toEqual(TRACK);
  });

  it("opens without them only when told to", async () => {
    await savedTrip();
    idb.reading = "error";
    const a = await visit();
    const started = a.begin();
    await flush();
    button("Open without them").click();
    await started;
    expect(a.store.project.stops.map((stop) => stop.photos.length)).toEqual([0, 0]);
    expect(status()).toContain("1 photo and 1 GPX track are gone");
  });

  it("that is damaged is put aside before anything is saved, and its pictures stay", async () => {
    await savedTrip();
    const broken = kept(NEW)!.slice(0, -5);
    localStorage.setItem(NEW, broken);
    let a = await app();
    expect(kept(RESCUE)).toBe(broken);
    a.addStop("New");
    a = await app();
    await flush();
    expect(kept(RESCUE)).toBe(broken);
    expect(idb.disk.size).toBe(2);
  });
});

describe("cleaning up at start", () => {
  /** A saved trip whose photo was swapped for another: the first one is no longer needed. */
  async function leftOver() {
    const a = await savedTrip();
    a.store.project.stops[0].photos = [photo(2)];
    a.notify("stops");
    await flush();
    expect(idb.disk.size).toBe(3);
  }

  it("removes what the save doesn't refer to and keeps the rest", async () => {
    await leftOver();
    const a = await app();
    await flush();
    expect([...idb.disk.values()].map(({ value }) => value).sort()).toEqual([JSON.stringify(TRACK), photo(2)].sort());
    expect(a.store.project.stops[0].photos).toEqual([photo(2)]);
  });

  it.each(["another tab is open", "no Web Locks", "no save", "a damaged save"])("removes nothing: %s", async (why) => {
    await leftOver();
    if (why === "another tab is open") Object.defineProperty(navigator, "locks", { value: fakeLocks(1), configurable: true });
    if (why === "no Web Locks") Object.defineProperty(navigator, "locks", { value: undefined, configurable: true });
    if (why === "no save") localStorage.clear();
    if (why === "a damaged save") localStorage.setItem(NEW, "{");
    const a = await visit(); // (up to where it would save)
    await a.last;
    await flush();
    expect(idb.disk.size).toBe(3);
  });
});
