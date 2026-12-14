import { parseGpx, MAX_GPX_BYTES } from "../model/gpx";
import { changeMode, defaultLeg } from "../model/modes";
import { createStop, MAX_STOPS } from "../model/project";
import { notify, onChange, store } from "../model/store";
import { PRESETS } from "../model/themes";
import type { Leg, LegMode } from "../model/types";
import { lookupPlace } from "../services/geocoding";
import { $, bindForms, h, setBusy, setStatus } from "../view/dom";
import { EditorMap } from "../view/EditorMap";
import { renderItinerary, renderSummary, updateLegNotes, type ItineraryActions } from "../view/itinerary";
import { routeData } from "../view/mapStyle";
import { failedLegs, pendingLegs, scheduleRouting } from "./routing";

const project = () => store.project;

// --- Stops and legs ---------------------------------------------------------

function addStop(name: string, lat: number, lng: number) {
  const { stops, legs } = project();
  if (stops.length >= MAX_STOPS) {
    setStatus(`A route can have up to ${MAX_STOPS} stops.`);
    return;
  }
  stops.push(createStop(name, lat, lng));
  if (stops.length > 1) legs.push(defaultLeg(legs[legs.length - 1]?.mode ?? "road"));
  notify("route");
}

/** Splits a leg with a hidden shaping point; both halves keep the leg's settings. */
function insertStop(legIndex: number, lat: number, lng: number) {
  const { stops, legs } = project();
  const leg = legs[legIndex];
  if (leg.mode === "gpx") {
    setStatus("GPX legs follow their track and can't be split.");
    return;
  }
  if (stops.length >= MAX_STOPS) return;
  const second: Leg = { ...structuredClone(leg), duration: Math.max(1, Math.round(leg.duration / 2)) };
  leg.duration = Math.max(1, leg.duration - second.duration);
  stops.splice(legIndex + 1, 0, createStop("Shaping point", lat, lng, false));
  legs.splice(legIndex + 1, 0, second);
  notify("route");
}

function dropStop(index: number, lat: number, lng: number) {
  const stop = project().stops[index];
  stop.lat = lat;
  stop.lng = lng;
  notify("route");
}

async function loadLegGpx(legIndex: number, file: File) {
  try {
    if (file.size > MAX_GPX_BYTES) throw new Error("GPX files can be up to 5 MB.");
    const { points } = parseGpx(await file.text());
    const { stops, legs } = project();
    const leg = legs[legIndex];
    changeMode(leg, "gpx");
    leg.track = points;
    // The stops move to the ends of the track so the route stays connected.
    [stops[legIndex].lat, stops[legIndex].lng] = points[0];
    [stops[legIndex + 1].lat, stops[legIndex + 1].lng] = points[points.length - 1];
    setStatus(`GPX track loaded for leg ${legIndex + 1}.`);
    notify("route");
  } catch (error) {
    setStatus((error as Error).message);
  }
}

/** Adds a GPX file as new stops at the end of the trip, joined by a GPX leg. */
async function importTrip(file: File) {
  try {
    if (file.size > MAX_GPX_BYTES) throw new Error("GPX files can be up to 5 MB.");
    const { name, points } = parseGpx(await file.text());
    const { stops, legs } = project();
    if (stops.length + 2 > MAX_STOPS) throw new Error(`A route can have up to ${MAX_STOPS} stops.`);
    const start = createStop(`${name} start`, ...points[0]);
    const end = createStop(`${name} end`, ...points[points.length - 1]);
    if (stops.length) legs.push(defaultLeg("line"));
    stops.push(start, end);
    const leg = defaultLeg("gpx", 12);
    leg.track = points;
    legs.push(leg);
    setStatus(`Imported “${name}” (${points.length} points).`);
    fitNext = true;
    notify("route");
  } catch (error) {
    setStatus((error as Error).message);
  }
}

const actions: ItineraryActions = {
  stopChanged: (_, redraw) => notify(redraw ? "stops" : "look"),
  moveStop(index, step) {
    const { stops } = project();
    [stops[index], stops[index + step]] = [stops[index + step], stops[index]];
    notify("route");
  },
  removeStop(index) {
    const { stops, legs } = project();
    stops.splice(index, 1);
    legs.splice(Math.max(0, index - 1), 1);
    notify("route");
  },
  setMode(index: number, mode: LegMode) {
    changeMode(project().legs[index], mode);
    notify("route");
  },
  legChanged: (_, route) => notify(route ? "route" : "look"),
  loadGpx: loadLegGpx,
  findPlace: lookupPlace,
};

// --- Wiring -----------------------------------------------------------------

let fitNext = true;

function setupTabs() {
  const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  const select = (tab: HTMLButtonElement) => {
    for (const other of tabs) {
      const selected = other === tab;
      other.setAttribute("aria-selected", String(selected));
      other.tabIndex = selected ? 0 : -1;
      $(`#${other.getAttribute("aria-controls")}`).hidden = !selected;
    }
  };
  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => select(tab));
    tab.addEventListener("keydown", (event) => {
      const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
      if (!step) return;
      const next = tabs[(i + step + tabs.length) % tabs.length];
      select(next);
      next.focus();
    });
  });
}

function renderPresets(refreshForms: () => void) {
  const theme = project().theme;
  $("#presets").replaceChildren(...Object.entries(PRESETS).map(([id, preset]) => h("button", {
    type: "button", class: "preset", role: "radio", "aria-checked": String(theme.preset === id),
    on: { click: () => {
      theme.preset = id;
      theme.colors = { ...preset.colors };
      refreshForms();
      renderPresets(refreshForms);
      notify("look");
    } },
  },
  h("span", { class: "swatch", "aria-hidden": "true" },
    ...[preset.colors.land, preset.colors.water, preset.colors.park, preset.colors.border, preset.colors.label]
      .map((color) => h("span", { style: `background:${color}` }))),
  preset.label)));
}

export function setupEditor() {
  const editorMap = new EditorMap($("#editor-map"), {
    addStop: (lat, lng) => addStop(`Point ${project().stops.length + 1}`, lat, lng),
    insertStop,
    moveStop: dropStop,
  });
  let editing = false;
  const editButton = $("#edit-button");
  editButton.addEventListener("click", () => {
    editing = !editing;
    editButton.setAttribute("aria-pressed", String(editing));
    $("#map-hint").hidden = !editing;
    editorMap.setEditing(editing);
  });
  $("#fit-button").addEventListener("click", () => editorMap.fit(store.route.points.length ? store.route.points : project().stops.map((s) => [s.lat, s.lng])));

  setupTabs();
  const refreshForms = bindForms($(".panel"), project, (path) => {
    if (path.startsWith("theme.colors")) {
      project().theme.preset = "custom";
      renderPresets(refreshForms);
    }
    notify("look");
  });

  $<HTMLFormElement>("#search-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const input = $<HTMLInputElement>("#search-input");
    const query = input.value.trim();
    if (!query) return;
    setStatus("Searching…");
    setBusy("search", `Searching “${query.slice(0, 40)}”…`);
    try {
      const place = await lookupPlace(query);
      input.value = "";
      fitNext = true;
      addStop(place.name, place.lat, place.lng);
      setStatus(`Added ${place.name}.`);
    } catch (error) {
      setStatus((error as Error).message);
    } finally {
      setBusy("search", "");
    }
  });
  const tripInput = $<HTMLInputElement>("#gpx-trip");
  tripInput.addEventListener("change", () => {
    const file = tripInput.files?.[0];
    tripInput.value = "";
    if (file) importTrip(file);
  });

  const drawItinerary = () => renderItinerary($("#itinerary"), $("#summary"), project(), { pending: pendingLegs, failed: failedLegs }, actions);
  const drawRoute = () => editorMap.setRoute(routeData(project().legs, store.route, null, "show"));
  const applyLook = () => {
    editorMap.setLook(project().theme, project().video.view);
    drawRoute();
  };

  onChange((change) => {
    switch (change) {
      case "load":
        refreshForms();
        renderPresets(refreshForms);
        applyLook();
        fitNext = true;
      // falls through
      case "route":
        drawItinerary();
        editorMap.setStops(project().stops);
        scheduleRouting();
        break;
      case "stops":
        drawItinerary();
        editorMap.setStops(project().stops);
        break;
      case "notes":
        updateLegNotes($("#itinerary"), project().legs, { pending: pendingLegs, failed: failedLegs });
        break;
      case "look":
        applyLook();
        renderSummary($("#summary"), project());
        break;
      case "geometry":
        drawRoute();
        if (fitNext && store.route.points.length) {
          editorMap.fit(store.route.points);
          fitNext = false;
        }
        break;
    }
  });
}
