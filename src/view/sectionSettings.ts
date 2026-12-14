import { lookupPlace } from "../services/geocoding";
import type { SectionSettings, Stop } from "../model/types";

export interface SectionActions {
  defaultDuration(): number;
  changed(): void;
  previewZoom(index: number, zoom: number): void;
  restyle(): void;
}

/** Einstellungen für den Abschnitt `from` → `to`. Ändert `settings` direkt. */
export function createSectionSettings(from: Stop, to: Stop, settings: SectionSettings, i: number, actions: SectionActions): HTMLDetailsElement {
  const section = document.createElement("details");
  section.className = "stop-section-settings";
  const sectionSummary = document.createElement("summary");
  sectionSummary.textContent = `Section settings → ${to.name}`;
  section.append(sectionSummary);
  const leg = document.createElement("div");
  leg.className = "camera-leg";

  const heading = document.createElement("div");
  heading.className = "camera-leg-heading";
  heading.textContent = `${from.name} → ${to.name}`;
  const controls = document.createElement("div");
  controls.className = "camera-leg-controls";
  const mode = document.createElement("select");
  mode.setAttribute("aria-label", `Camera movement from ${from.name} to ${to.name}`);
  mode.innerHTML = '<option value="follow">Follow route</option><option value="fixed">Fixed on place</option>';
  mode.value = settings.mode;
  const staticHint = document.createElement("span");
  staticHint.className = "field-label";
  staticHint.textContent = settings.place ? `Fixed: ${settings.place}` : "Camera follows traveler";
  controls.append(mode, staticHint);
  leg.append(heading, controls);
  const sectionDuration = document.createElement("label");
  sectionDuration.className = "camera-leg-duration";
  const durationLabel = document.createElement("span");
  durationLabel.textContent = "Section duration";
  const durationInput = document.createElement("input");
  durationInput.type = "number";
  durationInput.min = "1";
  durationInput.max = "60";
  durationInput.step = "1";
  durationInput.value = String(settings.duration || actions.defaultDuration());
  durationInput.setAttribute("aria-label", `Section duration from ${from.name} to ${to.name} in seconds`);
  sectionDuration.append(durationLabel, durationInput);
  leg.append(sectionDuration);

  const zoomSetting = document.createElement("label");
  zoomSetting.className = "camera-leg-setting";
  const zoomLabel = document.createElement("span");
  zoomLabel.textContent = "Section zoom";
  const zoomInput = document.createElement("input");
  zoomInput.type = "range";
  zoomInput.min = "2";
  zoomInput.max = "12";
  zoomInput.step = "1";
  zoomInput.value = String(settings.zoom || 4);
  zoomInput.setAttribute("aria-label", `Camera zoom from ${from.name} to ${to.name}`);
  const zoomOutput = document.createElement("output");
  zoomOutput.value = zoomInput.value;
  zoomOutput.textContent = `Zoom ${zoomInput.value}`;
  zoomSetting.append(zoomLabel, zoomInput, zoomOutput);
  leg.append(zoomSetting);

  const transitionChoices = document.createElement("div");
  transitionChoices.className = "camera-leg-choices";
  const easing = document.createElement("select");
  easing.setAttribute("aria-label", `Transition easing from ${from.name} to ${to.name}`);
  easing.innerHTML = '<option value="ease">Ease in &amp; out</option><option value="linear">Linear</option><option value="ease-in">Ease in</option><option value="ease-out">Ease out</option>';
  easing.value = settings.easing || "ease";
  const freeze = document.createElement("select");
  freeze.setAttribute("aria-label", `Section freeze behavior from ${from.name} to ${to.name}`);
  freeze.innerHTML = '<option value="none">No freeze</option><option value="hold">Pause traveler at end</option><option value="camera">Lock camera at start</option>';
  freeze.value = settings.freezeMode || "none";
  transitionChoices.append(easing, freeze);
  leg.append(transitionChoices);
  const freezeDuration = document.createElement("label");
  freezeDuration.className = "timeline-freeze-duration";
  const freezeDurationLabel = document.createElement("span");
  freezeDurationLabel.textContent = "Freeze duration";
  const freezeDurationInput = document.createElement("input");
  freezeDurationInput.type = "number";
  freezeDurationInput.min = "0";
  freezeDurationInput.max = "30";
  freezeDurationInput.step = "1";
  freezeDurationInput.value = String(settings.freezeDuration ?? 2);
  freezeDurationInput.setAttribute("aria-label", `Freeze duration from ${from.name} to ${to.name} in seconds`);
  freezeDuration.hidden = settings.freezeMode !== "hold";
  freezeDuration.append(freezeDurationLabel, freezeDurationInput);
  leg.append(freezeDuration);

  const placeForm = document.createElement("form");
  placeForm.className = "camera-place-form";
  placeForm.hidden = settings.mode !== "fixed";
  const placeInput = document.createElement("input");
  placeInput.type = "search";
  placeInput.maxLength = 100;
  placeInput.placeholder = "Country or camera center";
  placeInput.value = settings.place;
  placeInput.setAttribute("aria-label", `Fixed camera center for ${from.name} to ${to.name}`);
  const findPlace = document.createElement("button");
  findPlace.type = "submit";
  findPlace.textContent = "Set";
  placeForm.append(placeInput, findPlace);
  const status = document.createElement("p");
  status.className = "camera-place-status";
  status.setAttribute("role", "status");
  status.textContent = settings.place ? `Camera holds on ${settings.place}.` : "If unset, the camera holds midway between these stops.";
  leg.append(placeForm, status);

  mode.addEventListener("change", () => {
    settings.mode = mode.value;
    placeForm.hidden = settings.mode !== "fixed";
    staticHint.textContent = settings.mode === "fixed"
      ? (settings.place ? `Fixed: ${settings.place}` : "Fixed camera")
      : "Camera follows traveler";
  });
  durationInput.addEventListener("change", () => {
    const duration = Math.max(1, Math.min(60, Number(durationInput.value) || actions.defaultDuration()));
    settings.duration = duration;
    settings.defaultDuration = false;
    durationInput.value = String(duration);
    actions.changed();
  });
  zoomInput.addEventListener("input", () => {
    settings.zoom = Number(zoomInput.value);
    zoomOutput.value = zoomInput.value;
    zoomOutput.textContent = `Zoom ${zoomInput.value}`;
    actions.previewZoom(i, settings.zoom);
  });
  easing.addEventListener("change", () => {
    settings.easing = easing.value;
    actions.changed();
  });
  freeze.addEventListener("change", () => {
    settings.freezeMode = freeze.value;
    freezeDuration.hidden = settings.freezeMode !== "hold";
    actions.changed();
  });
  freezeDurationInput.addEventListener("change", () => {
    settings.freezeDuration = Math.max(0, Math.min(30, Number(freezeDurationInput.value) || 0));
    freezeDurationInput.value = String(settings.freezeDuration);
    actions.changed();
  });
  const styleControls = document.createElement("div");
  styleControls.className = "route-style-controls";
  const colorInput = document.createElement("input");
  colorInput.type = "color";
  colorInput.value = settings.color || "#e89562";
  colorInput.setAttribute("aria-label", `Route color from ${from.name} to ${to.name}`);
  const lineStyle = document.createElement("select");
  lineStyle.setAttribute("aria-label", `Line style from ${from.name} to ${to.name}`);
  lineStyle.innerHTML = '<option value="solid">Solid</option><option value="dashed">Dashed</option><option value="dotted">Dotted</option>';
  lineStyle.value = settings.lineStyle || "solid";
  const weightInput = document.createElement("input");
  weightInput.type = "number";
  weightInput.min = "1";
  weightInput.max = "12";
  weightInput.step = "1";
  weightInput.value = String(settings.weight || 4);
  weightInput.setAttribute("aria-label", `Line thickness from ${from.name} to ${to.name}`);
  styleControls.append(colorInput, lineStyle, weightInput);
  leg.append(styleControls);
  const updateStyle = () => {
    settings.color = colorInput.value;
    settings.lineStyle = lineStyle.value;
    settings.weight = Math.max(1, Math.min(12, Number(weightInput.value) || 4));
    weightInput.value = String(settings.weight);
    actions.restyle();
  };
  colorInput.addEventListener("input", updateStyle);
  lineStyle.addEventListener("change", updateStyle);
  weightInput.addEventListener("change", updateStyle);
  placeForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const query = placeInput.value.trim();
    if (!query) {
      status.textContent = "Enter a place to set the camera center.";
      return;
    }
    status.textContent = "Finding camera center…";
    try {
      const result = await lookupPlace(query);
      settings.place = result.name;
      settings.lat = result.lat;
      settings.lng = result.lng;
      staticHint.textContent = `Fixed: ${settings.place}`;
      status.textContent = `Camera holds on ${settings.place}.`;
    } catch (error) {
      status.textContent = (error as Error).message || "Could not find that place.";
    }
  });

  section.append(leg);
  return section;
}
