import { describe, expect, it } from "vitest";
import { defaultTheme } from "../../../src/model/themes";
import { greatCirclePath } from "../../../src/model/geo";
import { defaultLeg } from "../../../src/model/modes";
import { createStop, emptyProject, legKey } from "../../../src/model/project";
import { Route } from "../../../src/model/Route";
import type { LatLng } from "../../../src/model/types";
import { buildStyle, routeData, travelerData, type TravelerMark } from "../../../src/view/mapStyle";
import { trip, turn } from "../helpers/frames";

describe("named stops and the map's own place names", () => {
  it("an invisible blocker above the map's names hides the one that would sit under a stop", () => {
    for (const routeOnTop of [false, true]) {
      const theme = defaultTheme();
      theme.effects.routeOnTop = routeOnTop;
      const layers = buildStyle(theme, "flat").layers;
      const ids = layers.map((layer) => layer.id);
      // Symbols higher up are placed first: above every place name, below the stop names.
      const blocker = ids.indexOf("stop-clear");
      const cities = ids.findIndex((id) => id.startsWith("cityNames"));
      expect(cities).toBeGreaterThanOrEqual(0);
      expect(blocker).toBeGreaterThan(cities);
      expect(blocker).toBeLessThan(ids.indexOf("stop-names"));
      const layer = layers[blocker] as any;
      // Invisible, only for named stops, and it must take up room.
      expect(layer.paint["text-opacity"]).toBe(0);
      expect(layer.filter).toEqual(["has", "title"]);
      expect(layer.layout["text-ignore-placement"]).toBeUndefined();
    }
  });
});

describe("a flight across the date line", () => {
  it("is drawn the short way, flown and ahead, never back round the world", () => {
    for (const [from, to] of [[[34.4, 135.2], [37.8, -122.4]], [[37.8, -122.4], [34.4, 135.2]]] as LatLng[][]) {
      const project = emptyProject();
      const stops = [createStop("From", ...from), createStop("To", ...to)];
      project.stops = stops;
      Object.assign(project.teams[0], { stopIds: stops.map((s) => s.id), legs: [defaultLeg("flight")] });
      const routes = [new Route([greatCirclePath([from, to])])];
      for (const share of [0.2, 0.9]) {
        const { features } = routeData(project, routes, new Map([[legKey(project.teams[0], 0), share]]), "faint");
        expect(features).toHaveLength(2);
        for (const { geometry } of features) {
          const lngs = (geometry as GeoJSON.LineString).coordinates.map((c) => c[0]);
          expect(Math.max(...lngs.slice(1).map((lng, i) => Math.abs(lng - lngs[i])))).toBeLessThan(10);
        }
      }
    }
  });

  it("the arrow keeps pointing the way it flies, eastwards and westwards, with a fixed and a turning camera", () => {
    for (const [turning, steady] of [["fixed", 0], ["route", 0], ["fixed", 0.5]] as const) {
      for (const [from, to] of [[[34.4, 135.2], [37.8, -122.4]], [[37.8, -122.4], [34.4, 135.2]]] as LatLng[][]) {
        const project = emptyProject();
        const stops = [createStop("From", ...from), createStop("To", ...to)];
        project.stops = stops;
        Object.assign(project.teams[0], { stopIds: stops.map((s) => s.id), legs: [{ ...defaultLeg("flight"), duration: 4, autoDuration: false }] });
        Object.assign(project.video, { intro: 0, outro: 0 });
        project.video.traveler.shape = "arrow";
        project.video.view3d.turn = turning;
        project.video.traveler.steady = steady;
        const headings = trip(project).sweep(0.2, 3.8, 1 / 30).map(({ frame }) => Number(/:h(\d+)/.exec(frame.data.traveler.features[0].properties!.image)![1]));
        expect(headings.length).toBeGreaterThan(100);
        expect(Math.max(...headings.slice(1).map((heading, i) => Math.abs(turn(headings[i], heading))))).toBeLessThan(10);
      }
    }
  });

  it("two teams on either side of it meet like anywhere else", () => {
    const mark = (lng: number): TravelerMark => ({ point: [0, lng], icon: "A", color: "#ff0000", image: null });
    const places = (lngs: number[], centre: number) => travelerData(lngs.map(mark), 1, { center: [0, centre], zoom: 8, pitch: 0, bearing: 0 }, "combine").features
      .map((feature) => (feature.geometry as GeoJSON.Point).coordinates[0]);
    const inland = places([-0.05, 0.05], 0);
    expect(inland).toHaveLength(3);
    const across = places([179.95, -179.95], -179.98);
    expect(across).toHaveLength(3);
    across.forEach((lng, i) => expect(turn(180, lng)).toBeCloseTo(inland[i], 6));
  });
});
