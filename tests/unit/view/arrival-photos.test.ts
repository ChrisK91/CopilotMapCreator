import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTeam } from "../../../src/model/project";
import { defaultLeg } from "../../../src/model/modes";
import { partDuration, videoParts, type Part } from "../../../src/model/parts";
import type { FrameState } from "../../../src/view/scene";
import { straightTrip } from "../../fixtures/trip";
import { trip } from "../helpers/frames";

/** (Long enough that pictures differ where their keys look.) */
const photo = (name: string) => `data:image/webp;base64,${name.repeat(20)}`;

/** Five stops, three photos at each, an opening long enough for the first ones. */
function album() {
  const { project, team } = straightTrip([6, 6, 6, 6]);
  project.video.intro = 10;
  project.video.photoSeconds = 2;
  project.stops.forEach((stop, i) => { stop.photos = ["a", "b", "c"].map((letter) => photo(`${letter}${i}`)); stop.image = photo(`stop${i}`); });
  team.legs.forEach((leg) => { leg.hold = 7.5; });
  team.image = photo("team");
  return { project, team };
}

/** Every frame has the photo it shows, and no photo that doesn't show within 3 s. */
function check(frames: { at: number; frame: FrameState }[]) {
  const times = new Map<string, number[]>();
  for (const { at, frame } of frames) {
    const shown = frame.overlay.photo?.image;
    if (!shown) continue;
    expect(frame.images, `at ${at}`).toContain(shown);
    times.set(shown, [...(times.get(shown) ?? []), at]);
  }
  for (const { at, frame } of frames) {
    for (const image of frame.photos) expect(times.get(image)?.some((time) => time >= at - 0.11 && time <= at + 3.11), `${image} at ${at}`).toBe(true);
    // The next one is on its way before it shows.
    for (const [image, [first]] of times) if (first > at && first <= at + 2.9) expect(frame.images, `${image} at ${at}`).toContain(image);
  }
  return times;
}

it("a frame needs only the photos of its moment: opening, arrivals, a part", () => {
  const { project } = album();
  const t = trip(project);
  const frames = t.sweep(0, t.duration, 0.1);
  expect(check(frames).size).toBe(15);
  expect(frames[0].frame.photos).toEqual([]);
  // Everything else of the trip is there all the time.
  for (const { frame } of frames) expect(frame.images).toEqual(expect.arrayContaining([photo("team"), photo("stop0"), photo("stop4")]));

  project.video.cuts = [project.stops[2].id];
  const part: Part = videoParts(project, t.routes, t.paths)[1];
  expect(check(trip(project).sweep(0, partDuration(project, part), 0.1, part)).size).toBeGreaterThan(3);
  // A look without texts shows none.
  project.video.layers = "map";
  expect(t.frame(20).photos).toEqual([]);
});

it("two teams: the photos of both, also when they come at the same time", () => {
  const { project, team } = album();
  const other = { ...createTeam(1), stopIds: [team.stopIds[4], team.stopIds[3], team.stopIds[1]], legs: [0, 1].map(() => ({ ...defaultLeg("road", 5), hold: 7.5, autoDuration: false })) };
  project.teams.push(other);
  project.video.news = "all";
  const t = trip(project);
  const frames = t.sweep(0, t.duration, 0.1);
  for (const { frame } of frames) if (frame.overlay.photo) expect(frame.images).toContain(frame.overlay.photo.image);
  const middle = t.frame(10 + 5 + 1); // the second team is at a stop, the first arrives in a second... its next photos come soon
  expect(middle.photos).toEqual(expect.arrayContaining([photo("a3"), photo("a1")]));
  expect(middle.photos).not.toContain(photo("a2"));
});

// ---- Decoding ----

class FakeImage {
  static made: string[] = [];
  static broken = new Set<string>();
  src = "";
  decode() { FakeImage.made.push(this.src); return FakeImage.broken.has(this.src) ? Promise.reject(new Error("no")) : Promise.resolve(); }
}
beforeEach(() => { vi.resetModules(); FakeImage.made = []; FakeImage.broken.clear(); vi.stubGlobal("Image", FakeImage); });
afterEach(() => { vi.unstubAllGlobals(); });

it("the last 8 photos stay decoded, all of the current frame's, and every other picture", async () => {
  const images = await import("../../../src/view/images");
  const all = Array.from({ length: 30 }, (_, i) => photo(`p${i}`));
  const others = Array.from({ length: 12 }, (_, i) => photo(`marker${i}`));
  const load = async (list: string[]) => { await images.preloadImages([...list, ...others], list); };
  for (const one of all) await load([one]);
  const left = () => all.filter((one) => images.decodedImage(one));
  expect(left()).toEqual(all.slice(-8));
  expect(others.every((one) => images.decodedImage(one))).toBe(true);
  await load(all.slice(0, 10));
  expect(left(), "a frame's own photos are never dropped").toEqual(all.slice(0, 10));
  expect(images.preloadImages([...all.slice(0, 10), ...others], all.slice(0, 10)), "nothing to wait for").toBeNull();
});

it("a photo that can't be decoded is tried once, and again for an export", async () => {
  const images = await import("../../../src/view/images");
  FakeImage.broken.add(photo("bad"));
  for (let i = 0; i < 5; i += 1) await images.preloadImages([photo("bad")], [photo("bad")]);
  expect(FakeImage.made).toHaveLength(1);
  FakeImage.broken.clear();
  images.retryImages();
  await images.preloadImages([photo("bad")], [photo("bad")]);
  expect(images.decodedImage(photo("bad"))).toBeTruthy();
});
