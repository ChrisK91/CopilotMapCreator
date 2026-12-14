import type { SectionSettings } from "./types";

export const defaultSection = (duration: number): SectionSettings => ({
  mode: "follow",
  place: "",
  lat: null,
  lng: null,
  duration,
  defaultDuration: true,
  zoom: 4,
  easing: "ease",
  freezeMode: "none",
  freezeDuration: 2,
  color: "#e89562",
  lineStyle: "solid",
  weight: 4,
});
