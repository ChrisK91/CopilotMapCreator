import { describe, expect, it } from "vitest";
import { fitPhotos, settlePauses } from "../../../src/model/pause";
import { videoParts } from "../../../src/model/parts";
import { readProject, serializeProject } from "../../../src/model/project";
import { straightTrip } from "../../fixtures/trip";
import { trip } from "../helpers/frames";

// Arrival photos are seen: adding them pauses the marker there, those of the first stop lengthen the opening.

const PHOTO = "data:image/png;base64,iVBORw0KGgo=";

function photoTrip(stop: number, count = 1) {
  const { project, team } = straightTrip([6, 6], "line");
  project.video.intro = 2;
  const at = project.stops.find((item) => item.id === team.stopIds[stop])!;
  at.photos = Array(count).fill(PHOTO);
  return { project, team, at };
}

describe("photos on arrival", () => {
  it("pause the marker for the slideshow, and give the pause back", () => {
    const { project, team, at } = photoTrip(1, 2);
    expect(fitPhotos(project, at.id)).toBe("Added a pause of 5 s, so that the photos are seen.");
    expect(team.legs[0].hold).toBe(5);
    at.photos = [];
    expect(fitPhotos(project, at.id)).toBe("The pause of 5 s is gone too.");
    expect(team.legs[0].hold).toBe(0);
  });

  it("show in the part that ends at their stop", () => {
    const { project, at } = photoTrip(1);
    fitPhotos(project, at.id);
    project.video.cuts = [at.id];
    const { paths, routes, frame } = trip(project);
    const [first] = videoParts(project, routes, paths);
    const end = first.intro + first.end - first.start;
    expect(frame(end - 1, first).overlay.photo?.image).toBe(PHOTO);
  });

  it("leave a pause on the trip clock to its times", () => {
    const { project, team, at } = photoTrip(1);
    project.timing.mode = "clock";
    expect(fitPhotos(project, at.id)).toBe("");
    expect(team.legs[0].hold).toBe(0);
  });
});

describe("photos of the first stop", () => {
  it("play while the marker waits through a longer opening", () => {
    const { project, at } = photoTrip(0, 2);
    expect(fitPhotos(project, at.id)).toBe("The opening is now 5 s, so that the first photos are seen.");
    const { frame } = trip(project);
    expect(frame(1).overlay.photo?.image).toBe(PHOTO);
    expect(frame(6).overlay.photo).toBeNull();
    expect(readProject(serializeProject(project)).video.autoIntro).toEqual({ own: 2, given: 5 });
    at.photos = [];
    settlePauses(project);
    expect(project.video.intro).toBe(2);
  });

  it("show at the end of a longer opening, which is left as it is", () => {
    const { project, at } = photoTrip(0);
    project.video.intro = 8;
    expect(fitPhotos(project, at.id)).toBe("");
    const { frame } = trip(project);
    expect(frame(3).overlay.photo).toBeNull();
    expect(frame(6.5).overlay.photo?.image).toBe(PHOTO);
  });
});
