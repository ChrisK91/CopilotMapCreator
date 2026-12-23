import { describe, expect, it } from "vitest";
import { globeView, raisedOnGlobe } from "../../../src/model/globe";
import type { LatLng, Project } from "../../../src/model/types";
import { frameSize } from "../../../src/view/scene";
import { demo } from "../../fixtures/demo";
import { trip, turn } from "../helpers/frames";

// Flight arcs on the globe, frame by frame: the camera, the plane and its arrow, and the map's detail.

/** Istanbul → Tokyo → San Francisco (over the date line), 5 s each, in the 3D globe view. */
function flights(steady = 0): Project {
  const project = demo("solo", 5);
  const team = project.teams[0];
  team.stopIds = team.stopIds.slice(0, 3);
  ([[41, 29], [35.5, 139.8], [37.6, -122.4]] as LatLng[]).forEach(([lat, lng], i) => Object.assign(project.stops.find((stop) => stop.id === team.stopIds[i])!, { lat, lng }));
  team.legs = team.legs.slice(0, 2).map((leg) => Object.assign(leg, { mode: "flight", track: null, zoom: 3 }));
  Object.assign(project.video, { view: "globe", intro: 0, outro: 0, routeAhead: "show" });
  Object.assign(project.video.view3d, { mode: "tilt", terrain: true, arc: 0.08 });
  Object.assign(project.video.traveler, { shape: "arrow", steady });
  return project;
}

/** A frame with its arcs as the stage places them. */
function seen(project: Project, step = 1 / 30) {
  const { sweep, duration } = trip(project);
  const size = frameSize(project);
  return sweep(0, duration - 0.01, step).map(({ at, frame }) => {
    const camera = raisedOnGlobe(frame.camera, size, frame.camera.elevation ?? 0);
    const marker = frame.data.traveler.features[0];
    const [lng, lat] = (marker.geometry as GeoJSON.Point).coordinates;
    const view = globeView(camera, size);
    const place: LatLng = [lat, lng];
    return { at, frame, camera, view, place, plane: view(place, marker.properties!.altitude ?? 0)!, heading: Number(/:h(\d+)/.exec(marker.properties!.image)![1]) };
  });
}

describe("a flight's arc on the globe", () => {
  it("the camera rises with the plane, which keeps its place on screen and stays on its arc, over the date line too", () => {
    const project = flights();
    const size = frameSize(project);
    const frames = seen(project);
    for (const { frame, place, plane, view } of frames) {
      // Exactly where the place under it would be for the camera on the ground.
      const { elevation: _, ...ground } = frame.camera;
      const below = globeView(ground, size)(place)!;
      expect(Math.hypot(plane.x - below.x, plane.y - below.y)).toBeLessThan(1e-6);
      const arc = frame.arcs.find(({ travelled }) => travelled > 0 && travelled < 1);
      if (!arc) continue;
      const i = Math.floor(arc.travelled * (arc.points.length - 1));
      const [a, b] = [view(arc.points[i], arc.heights[i])!, view(arc.points[i + 1], arc.heights[i + 1])!];
      // The plane is on the line between the two points of the arc around it.
      expect(Math.hypot(a.x - plane.x, a.y - plane.y) + Math.hypot(b.x - plane.x, b.y - plane.y) - Math.hypot(b.x - a.x, b.y - a.y)).toBeLessThan(0.5);
    }
    const zooms = frames.map(({ camera }) => camera.zoom);
    expect(Math.min(...zooms)).toBeLessThan(2.7);
    expect(Math.max(...zooms.slice(1).map((zoom, i) => Math.abs(zoom - zooms[i])))).toBeLessThan(0.05);
  });

  it("a fixed view and a view of the whole leg stand still while the plane rises", () => {
    for (const camera of ["fixed", "overview"] as const) {
      const project = flights();
      project.teams[0].legs.forEach((leg) => { leg.camera = camera; });
      const middle = seen(project, 0.1).filter(({ at }) => at > 1 && at < 3.5).map(({ camera }) => camera.zoom);
      expect(Math.max(...middle) - Math.min(...middle), camera).toBeLessThan(1e-9);
    }
  });

  it("the arrow points along the arc, also where it climbs and comes down", () => {
    for (const { frame, view, heading } of seen(flights(), 0.1)) {
      const arc = frame.arcs.find(({ travelled }) => travelled > 0.03 && travelled < 0.97);
      if (!arc) continue;
      const i = Math.floor(arc.travelled * (arc.points.length - 1));
      const [a, b] = [view(arc.points[i], arc.heights[i])!, view(arc.points[i + 1], arc.heights[i + 1])!];
      expect(Math.abs(turn(heading, (Math.atan2(b.x - a.x, a.y - b.y) * 180) / Math.PI))).toBeLessThan(5);
    }
  });

  it("map detail fades with the zoom the higher camera really has", () => {
    // Close in, the camera rises through tile levels: a level is drawn in full only while the map has it.
    const project = flights();
    project.teams[0].legs.forEach((leg) => { leg.zoom = 6.4; });
    project.video.camera.maxSpeed = 0;
    const fading = seen(project, 0.1).filter(({ frame }) => Object.values(frame.levels).some((share) => share < 1));
    expect(fading.length).toBeGreaterThan(0);
    for (const { frame, camera } of fading) expect(Math.min(...Object.keys(frame.levels).map(Number))).toBeLessThanOrEqual(Math.floor(camera.zoom));
  });
});
