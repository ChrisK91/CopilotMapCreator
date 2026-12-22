import { describe, expect, it } from "vitest";
import { defaultTheme } from "../../../src/model/themes";
import { buildStyle } from "../../../src/view/mapStyle";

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
