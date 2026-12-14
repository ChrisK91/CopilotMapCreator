import type { MapColors, MapTheme } from "./types";

/** Starting points for the map look. Every color can be changed afterwards. */
export const PRESETS: Record<string, { label: string; colors: MapColors }> = {
  atlas: {
    label: "Atlas (light)",
    colors: { land: "#f3ede2", water: "#a9cfe8", park: "#d5e6c5", road: "#ffffff", rail: "#9a8f80", border: "#b39b86", label: "#4b4237", space: "#0d1620" },
  },
  night: {
    label: "Night",
    colors: { land: "#1d2731", water: "#0f1820", park: "#223428", road: "#34424f", rail: "#56606b", border: "#5b6b78", label: "#c8d3dc", space: "#05080c" },
  },
  paper: {
    label: "Paper (mono)",
    colors: { land: "#f5f4f0", water: "#d9dde0", park: "#e8e8e2", road: "#ffffff", rail: "#a5a5a5", border: "#9a9a9a", label: "#3a3a3a", space: "#1a1a1a" },
  },
  pop: {
    label: "Pop",
    colors: { land: "#fff4c7", water: "#53c5ef", park: "#b8e68a", road: "#ffd166", rail: "#ef476f", border: "#e07a5f", label: "#1d3557", space: "#102a43" },
  },
};

export function defaultTheme(): MapTheme {
  return {
    preset: "atlas",
    colors: { ...PRESETS.atlas.colors },
    show: { labels: true, roads: true, rail: false, borders: true, parks: true, hillshade: false, streetNames: false, districtNames: false },
    labelZoom: { streets: 14, districts: 11 },
  };
}
