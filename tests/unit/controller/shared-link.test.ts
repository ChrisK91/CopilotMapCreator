// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { compress } from "../../../src/controller/links";
import { fakeLocks, FakeIndexedDB } from "../helpers/fakeBrowser";

const PHOTO = `data:image/jpeg;base64,${"A".repeat(80)}`;
let idb: FakeIndexedDB;
/** The app before no longer hears of links. */
let leave = () => {};

/** The app with a trip of these stops open (the first has a photo), and a way to open links. */
async function app(stops: string[], lost = "", link = "") {
  leave();
  vi.resetModules();
  document.body.innerHTML = `<button id="undo-button"></button><button id="redo-button"></button><div id="status"></div><details id="menu"><summary></summary></details><button id="history-item"></button><input id="project-file"><button id="save-project"></button><button id="open-project"></button><button id="new-project"></button><button id="share-project"></button><button id="share-item"></button><dialog id="history-panel"></dialog>`;
  const model = await import("../../../src/model/project");
  const { store, notify } = await import("../../../src/model/store");
  const { defaultLeg } = await import("../../../src/model/modes");
  const history = await import("../../../src/controller/history");
  const files = await import("../../../src/controller/files");
  const versions = await import("../../../src/controller/versions");
  const project = (names: string[]) => {
    const made = model.emptyProject();
    names.forEach((name, i) => { made.stops.push(model.createStop(name, 47 + i, 11)); made.teams[0].stopIds.push(made.stops[i].id); if (i) made.teams[0].legs.push(defaultLeg("road")); });
    return made;
  };
  history.setupHistory();
  store.project = project(stops);
  store.project.stops[0]?.photos.push(PHOTO);
  notify("load");
  versions.setupVersions(files.openVersion);
  window.location.hash = link;
  const listen = vi.spyOn(window, "addEventListener");
  files.setupFiles();
  files.openFromLinks(lost);
  const [, onLink] = listen.mock.calls.find(([type]) => type === "hashchange")!;
  listen.mockRestore();
  leave = () => window.removeEventListener("hashchange", onLink as EventListener);
  const linkTo = async (trip: object) => `#trip=${await compress(JSON.stringify(model.serializeProject(trip as never)))}`;
  const open = (hash: string) => { window.location.hash = hash; window.dispatchEvent(new Event("hashchange")); };
  const text = (trip: object) => JSON.stringify(model.serializeProject(trip as never));
  const pick = (json: string, name = "trip.json") => {
    const input = document.querySelector<HTMLInputElement>("#project-file")!;
    Object.defineProperty(input, "files", { value: [new File([json], name)], configurable: true });
    input.dispatchEvent(new Event("change"));
  };
  return { text, pick, ...history, ...versions, model, store, notify, project, link: linkTo, open, names: () => store.project.stops.map(({ name }) => name) };
}
const status = () => document.querySelector("#status")!.textContent ?? "";
const button = (name: string) => Array.from(document.querySelectorAll<HTMLButtonElement>("#link-dialog button")).find((item) => item.textContent === name)!;
const saved = () => [...idb.versions.values()].map(({ name, auto, json }) => ({ name, auto, trip: JSON.parse(json) }));

beforeEach(() => {
  localStorage.clear();
  window.location.hash = "";
  idb = new FakeIndexedDB();
  vi.stubGlobal("indexedDB", idb);
  Object.defineProperty(navigator, "locks", { value: fakeLocks(), configurable: true });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it("a shared trip opens once the current one is a version with its photos; a link that can't be read changes nothing", async () => {
  const a = await app(["Mine", "Too"]);
  const mine = a.store.project;
  a.open("#trip=broken");
  await vi.waitFor(() => expect(status()).toContain("doesn't contain a valid trip"));
  expect(a.store.project).toBe(mine);
  expect(idb.versions.size).toBe(0);
  expect(window.location.hash).toBe("");

  idb.writing = "hold";
  const link = await a.link(a.project(["Theirs", "Other"]));
  a.open(link);
  a.open(link); // one at a time
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(a.store.project, "not before the version is on disk").toBe(mine);
  // An edit in the meantime goes into the version too.
  a.store.project.stops[1].name = "Changed"; a.notify("stops");
  idb.writing = "now"; idb.finish();
  await vi.waitFor(() => expect(a.names()).toEqual(["Theirs", "Other"]));
  expect(status()).toBe("Opened the shared trip. Your trip is under History & versions.");
  expect(saved()).toMatchObject([{ name: "Before the shared trip: Mine – Changed", auto: true, trip: { stops: [{ name: "Mine", photos: [PHOTO] }, { name: "Changed" }] } }]);

  // The same link again: that trip is open already, also when its route set the seconds in the meantime.
  a.store.project.teams[0].legs[0].duration += 3; a.absorb();
  a.open(link);
  await vi.waitFor(() => expect(status()).toContain("the one that is open"));
  expect(idb.versions.size).toBe(1);
  a.undo();
  expect(a.names()).toEqual(["Mine", "Changed"]);
});

it("a trip that can't be kept as a version is only replaced when the person says so", async () => {
  const a = await app(["Mine"]);
  const mine = a.store.project;
  const link = await a.link(a.project(["Theirs"]));
  idb.writing = "abort";
  a.open(link);
  await vi.waitFor(() => expect(button("Keep my trip")).toBeTruthy());
  expect(a.store.project).toBe(mine);
  button("Keep my trip").click();
  await vi.waitFor(() => expect(status()).toBe("Your trip stays open."));
  expect(a.store.project).toBe(mine);

  a.open(link);
  await vi.waitFor(() => expect(button("Save my trip as a file")).toBeTruthy());
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  const file = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
  button("Save my trip as a file").click();
  expect(file).toHaveBeenCalledOnce();
  expect(a.store.project, "saving the file doesn't replace it").toBe(mine);
  button("Open the shared trip").click();
  await vi.waitFor(() => expect(a.names()).toEqual(["Theirs"]));
  expect(status()).toBe("Opened the shared trip.");
});

it("only trips with edits of their own become versions, and those stay until the person deletes them", async () => {
  const a = await app(["Mine"]);
  const [one, two] = [await a.link(a.project(["One"])), await a.link(a.project(["Two"]))];
  const follow = async (link: string, name: string) => { a.open(link); await vi.waitFor(() => expect(a.names()).toEqual([name])); await vi.waitFor(() => expect(window.location.hash).toBe("")); };
  for (let i = 0; i < 12; i += 1) await follow(i % 2 ? two : one, i % 2 ? "Two" : "One");
  expect(saved().map(({ name }) => name)).toEqual(["Before the shared trip: Mine"]);
  // The person's own trip again, as the version has it: it isn't saved twice.
  a.store.project = a.model.readProject(saved()[0].trip); a.notify("load");
  await follow(one, "One");
  expect(idb.versions.size).toBe(1);
  expect(status()).toContain("Your trip is under History & versions.");
  // Edited shared trips are work.
  for (let i = 0; i < 12; i += 1) {
    a.store.project.stops[0].label = `Edit ${i}`; a.notify("stops");
    await follow(i % 2 ? one : two, i % 2 ? "One" : "Two");
  }
  await a.tidyVersions();
  expect(idb.versions.size).toBe(13);
  expect(saved()[0].trip.stops).toMatchObject([{ name: "Mine", photos: [PHOTO] }]);
  await a.saveVersion("By hand", "{}");
  for (let i = 0; i < 30; i += 1) await a.saveVersion(`Version ${i}`, "{}");
  await a.tidyVersions();
  const list = await a.listVersions();
  expect(list).toHaveLength(43);
  expect(list.map(({ name }) => name)).not.toContain("By hand");
  expect(list[0]).not.toHaveProperty("json");
});

it("History & versions shows the new version when it is open already, and keeps the name being typed", async () => {
  const a = await app(["Mine"]);
  document.querySelector<HTMLButtonElement>("#history-item")!.click();
  const dialog = document.querySelector("#history-panel")!;
  await vi.waitFor(() => expect(dialog.querySelector("input")).toBeTruthy());
  dialog.querySelector("input")!.value = "My na";
  a.open(await a.link(a.project(["Theirs"])));
  await vi.waitFor(() => expect(dialog.querySelector(".version-list")!.textContent).toContain("Before the shared trip: Mine"));
  expect(dialog.querySelector("input")!.value).toBe("My na");
});

it("storage that opens but never answers ends in the question, not in waiting", async () => {
  vi.useFakeTimers();
  const a = await app(["Mine"]);
  idb.writing = "hold";
  a.open(await a.link(a.project(["Theirs"])));
  await vi.waitFor(() => expect(status()).toBe("Opening the shared trip…"));
  await vi.advanceTimersByTimeAsync(20_000);
  await vi.waitFor(() => expect(button("Keep my trip")).toBeTruthy());
  expect(a.names()).toEqual(["Mine"]);
  button("Keep my trip").click();
  vi.useRealTimers();
});

it("what the last trip lost is still said when a link opens over it", async () => {
  const first = await app([]);
  const link = await first.link(first.project(["Theirs"]));
  const lost = "Your last trip was restored, but 2 photos are gone from this browser.";
  await app(["Mine"], lost, link);
  await vi.waitFor(() => expect(status()).toBe(`Opened the shared trip. Your trip is under History & versions. ${lost}`));
  await app(["Mine"], lost, "#trip=broken");
  await vi.waitFor(() => expect(status()).toMatch(/valid trip.*2 photos are gone/));
});

it("a project file opens once the current trip is a version with its photos; a broken one changes nothing", async () => {
  const a = await app(["Mine", "Too"]);
  const mine = a.store.project;
  a.pick("{ not json");
  await vi.waitFor(() => expect(status()).toBe("This file is not valid JSON."));
  a.pick('{"format":"something else"}');
  await vi.waitFor(() => expect(status()).not.toContain("JSON"));
  expect(a.store.project).toBe(mine);
  expect(idb.versions.size).toBe(0);

  idb.writing = "hold";
  const theirs = a.text(a.project(["Theirs"]));
  a.pick(theirs);
  await vi.waitFor(() => expect(status()).toBe("Opening trip.json…"));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(a.store.project, "not before the version is on disk").toBe(mine);
  idb.writing = "now"; idb.finish();
  await vi.waitFor(() => expect(a.names()).toEqual(["Theirs"]));
  expect(status()).toBe("Opened trip.json. Your trip is under History & versions. Undo");
  expect(saved()).toMatchObject([{ name: "Before opening trip.json: Mine – Too", auto: true, trip: { stops: [{ photos: [PHOTO] }, {}] } }]);

  // The same file again, and then another over the unedited one: nothing to keep.
  a.pick(theirs);
  await vi.waitFor(() => expect(status()).toBe("The trip in trip.json is the one that is open."));
  a.pick(a.text(a.project(["Third"])), "third.json");
  await vi.waitFor(() => expect(a.names()).toEqual(["Third"]));
  expect(status()).toBe("Opened third.json. Undo");
  expect(idb.versions.size).toBe(1);
  a.undo(); a.undo();
  expect(a.names()).toEqual(["Mine", "Too"]);
});

it("a file over a trip that can't be kept asks first", async () => {
  const a = await app(["Mine"]);
  idb.writing = "abort";
  a.pick(a.text(a.project(["Theirs"])));
  await vi.waitFor(() => expect(button("Keep my trip")).toBeTruthy());
  expect(document.querySelector("#link-dialog")!.textContent).toContain("The trip in the file would take the place of yours");
  button("Keep my trip").click();
  await vi.waitFor(() => expect(status()).toBe("Your trip stays open."));
  expect(a.names()).toEqual(["Mine"]);
  a.pick(a.text(a.project(["Theirs"])));
  await vi.waitFor(() => expect(button("Open the file anyway")).toBeTruthy());
  button("Open the file anyway").click();
  await vi.waitFor(() => expect(a.names()).toEqual(["Theirs"]));
});

it("a link during the opening of a file waits for its turn; what was edited in between is kept too", async () => {
  const a = await app(["Mine"]);
  const link = await a.link(a.project(["Linked"]));
  idb.writing = "hold";
  a.pick(a.text(a.project(["Filed"])));
  await vi.waitFor(() => expect(status()).toBe("Opening trip.json…"));
  a.open(link);
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(a.names()).toEqual(["Mine"]);
  // Edited as soon as the file is open: the link finds an edited trip.
  const { onChange } = await import("../../../src/model/store");
  const seen: string[] = [];
  onChange((change) => { if (change === "load") { seen.push(a.names()[0]); if (seen.length === 1) queueMicrotask(() => { a.store.project.stops[0].name = "Filed and edited"; }); } });
  idb.writing = "now"; idb.finish();
  await vi.waitFor(() => expect(a.names()).toEqual(["Linked"]));
  expect(seen).toEqual(["Filed", "Linked"]);
  expect(saved().map(({ name }) => name)).toEqual(["Before opening trip.json: Mine", "Before the shared trip: Filed and edited"]);
  await vi.waitFor(() => expect(window.location.hash).toBe(""));
});

it("a new trip and a version open once the current trip is kept, and only edits make a version", async () => {
  const a = await app(["Mine", "Too"]);
  const mine = a.store.project;
  const fresh = () => document.querySelector<HTMLButtonElement>("#new-project")!.click();
  const openVersion = async (name: string) => {
    document.querySelector<HTMLButtonElement>("#history-item")!.click();
    const row = () => Array.from(document.querySelectorAll("#history-panel .version-list li")).find((item) => item.textContent!.startsWith(name));
    await vi.waitFor(() => expect(row()).toBeTruthy());
    row()!.querySelector<HTMLButtonElement>("button")!.click();
  };
  const versions = () => saved().map(({ name }) => name);
  idb.writing = "hold";
  fresh();
  await vi.waitFor(() => expect(status()).toBe("Starting a new trip…"));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(a.store.project, "not before the version is on disk").toBe(mine);
  // A link meanwhile waits: it finds the new trip.
  a.open(await a.link(a.project(["Linked"])));
  await new Promise((resolve) => setTimeout(resolve, 30));
  idb.writing = "now"; idb.finish();
  await vi.waitFor(() => expect(a.names()).toEqual(["Linked"]));
  expect(versions()).toEqual(["Before a new trip: Mine – Too"]);
  expect(saved()[0]).toMatchObject({ auto: true, trip: { stops: [{ photos: [PHOTO] }, {}] } });

  // Nothing to keep of the unedited link's trip, of an empty one, and of the version's own trip.
  fresh();
  await vi.waitFor(() => expect(a.names()).toEqual([]));
  expect(status()).toBe("Started a new trip. Undo");
  await openVersion("Before a new trip");
  await vi.waitFor(() => expect(a.names()).toEqual(["Mine", "Too"]));
  expect(status()).toBe("Opened “Before a new trip: Mine – Too”. Undo");
  await openVersion("Before a new trip");
  await vi.waitFor(() => expect(status()).toBe("“Before a new trip: Mine – Too” is the trip that is open."));
  fresh();
  await vi.waitFor(() => expect(a.names()).toEqual([]));
  expect(status()).toBe("Started a new trip. Your trip is under History & versions. Undo");
  // Again: it is new already, and the message stays with its Undo.
  const empty = a.store.project;
  fresh(); fresh();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(a.store.project).toBe(empty);
  expect(status()).toBe("Started a new trip. Your trip is under History & versions. Undo");
  expect(versions()).toHaveLength(1);

  // An edited trip is kept before a version opens. A version that was deleted holds nothing any more.
  a.undo();
  a.store.project.stops[0].name = "Edited"; a.notify("stops");
  await openVersion("Before a new trip");
  await vi.waitFor(() => expect(a.names()).toEqual(["Mine", "Too"]));
  expect(versions()[1]).toMatch(/^Before opening Mine – Too: Edited – Too$/);
  idb.versions.delete([...idb.versions.keys()][0]);
  fresh();
  await vi.waitFor(() => expect(a.names()).toEqual([]));
  expect(versions()).toEqual([expect.stringContaining("Edited"), "Before a new trip: Mine – Too"]);
});

it("a new trip or a version over a trip that can't be kept asks first", async () => {
  const a = await app(["Mine"]);
  await a.saveVersion("Old one", a.text(a.project(["Old"])));
  idb.writing = "abort";
  document.querySelector<HTMLButtonElement>("#new-project")!.click();
  await vi.waitFor(() => expect(button("Start a new trip anyway")).toBeTruthy());
  expect(document.querySelector("#link-dialog p")!.textContent).toBe("A new trip would take the place of yours, and this browser can't keep yours as a version.");
  expect(document.querySelector("#link-dialog")!.textContent).toContain("deleting old versions frees some");
  button("Keep my trip").click();
  await vi.waitFor(() => expect(status()).toBe("Your trip stays open."));
  expect(a.names()).toEqual(["Mine"]);
  document.querySelector<HTMLButtonElement>("#history-item")!.click();
  await vi.waitFor(() => expect(document.querySelector("#history-panel .version-list button")).toBeTruthy());
  document.querySelector<HTMLButtonElement>("#history-panel .version-list button")!.click();
  await vi.waitFor(() => expect(button("Open the version anyway")).toBeTruthy());
  expect(a.names()).toEqual(["Mine"]);
  button("Open the version anyway").click();
  await vi.waitFor(() => expect(a.names()).toEqual(["Old"]));
});

it("the same demo started twice is one trip, also with the camera on one of its teams", async () => {
  await app([]);
  const { exampleProject } = await import("../../../src/model/example");
  const { tripPrint } = await import("../../../src/model/sameTrip");
  const demo = (team: number) => { const trip = exampleProject("race"); trip.video.follow = trip.teams[team].id; return tripPrint(trip); };
  expect(demo(0)).toBe(demo(0));
  expect(demo(1)).not.toBe(demo(0));
});
