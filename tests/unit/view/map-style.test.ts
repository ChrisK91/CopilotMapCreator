import { describe, expect, it } from "vitest";
import { defaultTheme } from "../../../src/model/themes";
import { greatCirclePath } from "../../../src/model/geo";
import { defaultLeg } from "../../../src/model/modes";
import { createStop, emptyProject, legKey } from "../../../src/model/project";
import { Route } from "../../../src/model/Route";
import type { LatLng } from "../../../src/model/types";
import { buildStyle, routeData } from "../../../src/view/mapStyle";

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
});
