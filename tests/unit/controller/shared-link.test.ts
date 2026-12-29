// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { compress } from "../../../src/controller/links";
import { fakeLocks, FakeIndexedDB } from "../helpers/fakeBrowser";

const PHOTO = `data:image/jpeg;base64,${"A".repeat(80)}`;
let idb: FakeIndexedDB;

/** The app with a trip of these stops open (the first has a photo), and a way to open links. */
async function app(stops: string[]) {
  vi.resetModules();
  document.body.innerHTML = `<button id="undo-button"></button><button id="redo-button"></button><div id="status"></div>`;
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
  files.openFromLinks();
  const link = async (trip: object) => `#trip=${await compress(JSON.stringify(model.serializeProject(trip as never)))}`;
  const open = (hash: string) => { window.location.hash = hash; window.dispatchEvent(new Event("hashchange")); };
  return { ...history, ...versions, store, notify, project, link, open, names: () => store.project.stops.map(({ name }) => name) };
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
  expect(saved()).toMatchObject([{ name: "Before the shared trip", auto: true, trip: { stops: [{ name: "Mine", photos: [PHOTO] }, { name: "Changed" }] } }]);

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

it("versions the app saved by itself never push out the person's own", async () => {
  const a = await app(["Mine"]);
  await a.saveVersion("By hand", "{}");
  for (let i = 0; i < 35; i += 1) await a.saveVersion(`Auto ${i}`, "{}", { auto: true });
  await a.tidyVersions();
  const list = await a.listVersions();
  expect(list.map(({ name }) => name)).toEqual([...Array.from({ length: 10 }, (_, i) => `Auto ${34 - i}`), "By hand"]);
  expect(list[0]).not.toHaveProperty("json");
  for (let i = 0; i < 30; i += 1) await a.saveVersion(`Mine ${i}`, "{}");
  await a.tidyVersions();
  const after = (await a.listVersions()).map(({ name }) => name);
  expect(after).toHaveLength(40);
  expect(after).not.toContain("By hand");
  expect(after).toContain("Auto 25");
});
