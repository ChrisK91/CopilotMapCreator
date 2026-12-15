import { departuresFrom, teamSchedule } from "../model/clock";
import { exampleProject } from "../model/example";
import { parseGpx, MAX_GPX_BYTES } from "../model/gpx";
import { changeMode, defaultLeg } from "../model/modes";
import { createStop, createTeam, joinOptions, joinTeam, legKey, MAX_PICTURES, MAX_STOPS, newId, pruneStops, stopById, syncSharedLeg, teamStops } from "../model/project";
import { activeTeam, allRoutePoints, notify, onChange, photosEnabled, store, teamsEnabled } from "../model/store";
import type { Leg, LegMode, Stop, Team } from "../model/types";
import { lookupPlace } from "../services/geocoding";
import type { Airport } from "../services/flights";
import { pathKm } from "../model/geo";
import { applyPace } from "../model/pace";
import { setupSearch } from "./search";
import { setupStyle } from "./style";
import { $, bindForms, h, isPhone, setStatus } from "../view/dom";
import { EditorMap } from "../view/EditorMap";
import { pickImage } from "../view/images";
import { renderItinerary, renderPictures, renderSummary, renderTeams, updateClockChips, updateLegNotes, type ItineraryActions, type PictureActions, type TeamActions } from "../view/itinerary";
import { routeData } from "../view/mapStyle";
import { renderTimeline } from "../view/timelineBar";
import { legStates, retryRouting, scheduleRouting } from "./routing";

const project = () => store.project;
const clockMode = () => project().timing.mode === "clock";
/** Trip clock times of every team (null in seconds mode). */
const schedules = () => (clockMode() ? project().teams.map((team, t) => teamSchedule(team, store.paths[t])) : null);
const activeSchedule = () => schedules()?.[store.activeTeam] ?? null;

// --- Stops and legs of the active team -------------------------------------------

/** New legs follow the previous leg's mode; with several teams they take the team color. */
function newLeg(team: Team): Leg {
  const leg = defaultLeg(team.legs[team.legs.length - 1]?.mode ?? "road");
  if (project().teams.length > 1) leg.color = team.color;
  return leg;
}

function appendStop(team: Team, stop: Stop) {
  team.stopIds.push(stop.id);
  if (team.stopIds.length > 1) team.legs.push(newLeg(team));
}

/** "Add after this stop": index of the stop new stops go after, or null for the end. */
let insertAfter: number | null = null;
let onInsertChange: () => void = () => {};
function setInsertAfter(index: number | null) {
  insertAfter = index;
  onInsertChange();
}

/**
 * Puts a new stop at the end, or after the chosen stop. In between, the leg that led on is split:
 * the part to the new stop keeps its settings, the part after it gets a copy.
 * `mode` sets the travel mode of the leg into the new stop.
 */
function placeStop(team: Team, stop: Stop, mode?: LegMode) {
  const count = team.stopIds.length;
  const at = insertAfter === null || insertAfter >= count - 1 ? count : insertAfter + 1;
  if (at === count) {
    appendStop(team, stop);
  } else {
    team.stopIds.splice(at, 0, stop.id);
    const before = team.legs[at - 1];
    // A GPX track no longer fits once a stop is put in the middle of it.
    if (before.mode === "gpx") changeMode(before, "line");
    team.legs.splice(at, 0, { ...structuredClone(before), depart: null, arrive: null, autoDuration: true });
  }
  if (mode && at > 0) changeMode(team.legs[at - 1], mode);
  // Several stops in a row (a list, a flight) go in one after another.
  if (insertAfter !== null) setInsertAfter(at);
}

function addStop(name: string, lat: number, lng: number, mode?: LegMode, label = "") {
  if (project().stops.length >= MAX_STOPS) {
    setStatus(`A trip can have up to ${MAX_STOPS} stops.`);
    return null;
  }
  const stop = createStop(name, lat, lng);
  stop.label = label;
  project().stops.push(stop);
  placeStop(activeTeam(), stop, mode);
  notify("route");
  return stop;
}

/**
 * A flight: the departure airport (unless the trip is already there) and the arrival airport,
 * joined by a flight leg labelled with the flight number.
 */
function addFlight(from: Airport, to: Airport, label: string) {
  const team = activeTeam();
  const lastIndex = insertAfter ?? team.stopIds.length - 1;
  const last = stopById(project(), team.stopIds[lastIndex]);
  const atAirport = last && pathKm([[last.lat, last.lng], [from.lat, from.lng]]) < 3;
  if (!atAirport) addStop(`${from.name} (${from.code})`, from.lat, from.lng);
  addStop(`${to.name} (${to.code})`, to.lat, to.lng, "flight", label);
}

/** The active team also goes to another team's stop (e.g. to meet again). */
function joinStop(stopId: string) {
  const team = activeTeam();
  if (team.stopIds.at(-1) === stopId) return;
  appendStop(team, stopById(project(), stopId)!);
  setStatus(`${team.name} now also goes to ${stopById(project(), stopId)!.name}.`);
  notify("route");
}

/**
 * Splits a leg with a hidden shaping point; both halves keep the leg's settings.
 * Teams that share the leg get the same point, so they stay on one line.
 */
function insertStop(teamIndex: number, legIndex: number, lat: number, lng: number) {
  const clicked = project().teams[teamIndex];
  if (!clicked?.legs[legIndex]) return;
  if (clicked.legs[legIndex].mode === "gpx") {
    setStatus("GPX legs follow their track and can't be split.");
    return;
  }
  if (project().stops.length >= MAX_STOPS) return;
  const key = legKey(clicked, legIndex);
  const point = createStop("Shaping point", lat, lng, false);
  project().stops.push(point);
  for (const team of project().teams) {
    const index = team.legs.findIndex((_, i) => legKey(team, i) === key);
    if (index < 0) continue;
    const leg = team.legs[index];
    // The halves share the leg: the first keeps its departure, the second its arrival.
    const second: Leg = { ...structuredClone(leg), duration: Math.max(1, Math.round(leg.duration / 2)), depart: null };
    leg.duration = Math.max(1, leg.duration - second.duration);
    leg.arrive = null;
    team.stopIds.splice(index + 1, 0, point.id);
    team.legs.splice(index + 1, 0, second);
  }
  notify("route");
}

function dropStop(stopId: string, lat: number, lng: number) {
  const stop = stopById(project(), stopId);
  if (!stop) return;
  stop.lat = lat;
  stop.lng = lng;
  notify("route");
}

async function loadLegGpx(legIndex: number, file: File) {
  try {
    if (file.size > MAX_GPX_BYTES) throw new Error("GPX files can be up to 5 MB.");
    const { points } = parseGpx(await file.text());
    const team = activeTeam();
    const stops = teamStops(project(), team);
    const leg = team.legs[legIndex];
    changeMode(leg, "gpx");
    leg.track = points;
    syncSharedLeg(project(), team, legIndex);
    // The stops move to the ends of the track so the route stays connected.
    [stops[legIndex].lat, stops[legIndex].lng] = points[0];
    [stops[legIndex + 1].lat, stops[legIndex + 1].lng] = points[points.length - 1];
    setStatus(`GPX track loaded for leg ${legIndex + 1}.`);
    notify("route");
  } catch (error) {
    setStatus((error as Error).message);
  }
}

/** Adds a GPX file as new stops at the end of the active team's trip, joined by a GPX leg. */
async function importTrip(file: File) {
  try {
    if (file.size > MAX_GPX_BYTES) throw new Error("GPX files can be up to 5 MB.");
    const { name, points } = parseGpx(await file.text());
    if (project().stops.length + 2 > MAX_STOPS) throw new Error(`A trip can have up to ${MAX_STOPS} stops.`);
    const team = activeTeam();
    const start = createStop(`${name} start`, ...points[0]);
    const end = createStop(`${name} end`, ...points[points.length - 1]);
    project().stops.push(start, end);
    if (team.stopIds.length) team.legs.push(defaultLeg("line"));
    team.stopIds.push(start.id, end.id);
    const leg = defaultLeg("gpx", 12);
    leg.track = points;
    team.legs.push(leg);
    setStatus(`Imported “${name}” (${points.length} points).`);
    fitNext = true;
    notify("route");
  } catch (error) {
    setStatus((error as Error).message);
  }
}

async function choosePicture(apply: (image: string) => void) {
  try {
    const image = await pickImage();
    if (!image) return;
    apply(image);
    notify("stops");
  } catch (error) {
    setStatus((error as Error).message);
  }
}

// --- Wiring -----------------------------------------------------------------

let fitNext = true;

function setupTabs() {
  const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.tabs [role="tab"]'));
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
  return () => select(tabs[0]);
}

/** "Camera follows" in the video tab; only useful with several teams. */
function renderFollow() {
  const { teams, video } = project();
  const select = $<HTMLSelectElement>("#follow-select");
  select.replaceChildren(
    h("option", { value: "all" }, "All teams (keep everyone in view)"),
    ...teams.map((team) => h("option", { value: team.id }, team.name)));
  if (video.follow !== "all" && !teams.some((team) => team.id === video.follow)) video.follow = "all";
  select.value = video.follow;
  $("#follow-field").hidden = teams.length < 2;
  $("#overlap-field").hidden = teams.length < 2;
  $("#overlap-hint").hidden = teams.length < 2;
}

export function setupEditor() {
  const editorMap = new EditorMap($("#editor-map"), {
    addStop: (lat, lng) => addStop(`Point ${teamStops(project(), activeTeam()).length + 1}`, lat, lng),
    joinStop,
    insertStop,
    moveStop: dropStop,
    movePicture: (id, lat, lng) => {
      const picture = project().pictures.find((candidate) => candidate.id === id);
      if (!picture) return;
      picture.lat = lat;
      picture.lng = lng;
      notify("look");
    },
  }, $("#zoom-readout"));

  let editing = false;
  const editButton = $("#edit-button");
  editButton.addEventListener("click", () => {
    editing = !editing;
    editButton.setAttribute("aria-pressed", String(editing));
    $("#map-hint").hidden = !editing;
    editorMap.setEditing(editing);
  });
  $("#fit-button").addEventListener("click", () => {
    const points = allRoutePoints();
    editorMap.fit(points.length ? points : project().stops.map((stop) => [stop.lat, stop.lng]));
  });

  const showRouteTab = setupTabs();
  const style = setupStyle(editorMap);
  const refreshForms = bindForms($(".panel"), project, (path) => {
    if (path.startsWith("theme.")) style.changed();
    // Switching timing changes what the itinerary shows (seconds or times).
    notify(path === "timing.mode" ? "stops" : "look");
  });

  const search = setupSearch({
    add(place) {
      fitNext = true;
      addStop(place.name, place.lat, place.lng);
    },
    addFlight(from, to, label) {
      fitNext = true;
      addFlight(from, to, label);
    },
    preview: (points) => editorMap.preview(points),
    cancelInsert: () => setInsertAfter(null),
    replace(stop, place) {
      Object.assign(stop, { name: place.name, lat: place.lat, lng: place.lng });
      fitNext = true;
      notify("route");
    },
  });
  onInsertChange = () => {
    const stop = insertAfter === null ? null : stopById(project(), activeTeam().stopIds[insertAfter]);
    const inMiddle = Boolean(stop) && insertAfter! < activeTeam().stopIds.length - 1;
    search.showInsert(inMiddle ? stop!.name : null);
    $("#itinerary").querySelectorAll(".stop").forEach((element, k) => element.classList.toggle("is-insert-point", inMiddle && k === insertAfter));
  };
  const tripInput = $<HTMLInputElement>("#gpx-trip");
  tripInput.addEventListener("change", () => {
    const file = tripInput.files?.[0];
    tripInput.value = "";
    if (file) importTrip(file);
  });

  // --- Actions for the views ---

  const actions: ItineraryActions = {
    stopChanged: (redraw) => notify(redraw ? "stops" : "look"),
    moveStop(from, to) {
      const ids = activeTeam().stopIds;
      ids.splice(to, 0, ...ids.splice(from, 1));
      notify("route");
    },
    removeStop(index) {
      const team = activeTeam();
      const name = stopById(project(), team.stopIds[index])?.name ?? "Stop";
      team.stopIds.splice(index, 1);
      team.legs.splice(Math.max(0, index - 1), 1);
      pruneStops(project());
      notify("route");
      setStatus(`Removed ${name}.`, true);
    },
    findAgain: (stop) => search.replaceStop(stop),
    addAfter: (index) => setInsertAfter(index),
    choosePhoto: (stop) => choosePicture((image) => { stop.photo = image; }),
    photosEnabled,
    teamsEnabled,
    chooseStopImage: (stop) => choosePicture((image) => { stop.image = image; }),
    setMode(index: number, mode: LegMode) {
      changeMode(activeTeam().legs[index], mode);
      syncSharedLeg(project(), activeTeam(), index);
      notify("route");
    },
    legChanged: (index, route) => {
      syncSharedLeg(project(), activeTeam(), index);
      notify(route ? "route" : "look");
    },
    joinOptions: () => (teamsEnabled() ? joinOptions(project(), activeTeam()) : []),
    join(option) {
      const team = activeTeam();
      joinTeam(team, option, () => newLeg(team));
      setStatus(option.kind === "ride" ? `${team.name} rides with ${option.team.name}.` : `${team.name} meets ${option.team.name}.`);
      notify("route");
    },
    loadGpx: loadLegGpx,
    findPlace: async (query) => {
      const { name, lat, lng } = await lookupPlace(query);
      return { name, lat, lng };
    },
    mapZoom: () => editorMap.zoom,
    schedule: activeSchedule,
    departures: (index) => departuresFrom(project(), schedules() ?? [], activeTeam(), index),
    loadExample(kind) {
      store.project = exampleProject(kind);
      if (isPhone()) store.project.video.quality = 720;
      store.activeTeam = 0;
      notify("load");
      setStatus(`Loaded an example ${kind === "solo" ? "trip" : "race"}. Press Preview to watch it, or change anything you like.`);
    },
  };

  const teamActions: TeamActions = {
    select(index) {
      store.activeTeam = index;
      setInsertAfter(null);
      notify("team");
    },
    add(shared) {
      const source = activeTeam();
      const team = createTeam(project().teams.length);
      team.stopIds = source.stopIds.slice(0, shared);
      // Shared legs keep their mode so both teams use (and draw) the same stretch.
      team.legs = structuredClone(source.legs.slice(0, Math.max(0, shared - 1)));
      project().teams.push(team);
      store.activeTeam = project().teams.length - 1;
      setStatus(shared ? `${team.name} starts together with ${source.name}. Add its own stops from there.` : `${team.name} added. Search places to build its route.`);
      notify("route");
    },
    remove(index) {
      const [removed] = project().teams.splice(index, 1);
      pruneStops(project());
      store.activeTeam = Math.max(0, Math.min(store.activeTeam, project().teams.length - 1));
      setStatus(`${removed.name} deleted.`, true);
      notify("route");
    },
    changed: (redraw) => notify(redraw ? "stops" : "look"),
    chooseImage: (team) => choosePicture((image) => { team.image = image; }),
    openTiming() {
      $("#tab-video").click();
      const section = $<HTMLDetailsElement>("#timing-section");
      section.open = true;
      section.scrollIntoView({ behavior: "smooth", block: "start" });
    },
  };

  const pictureActions: PictureActions = {
    add: () => {
      if (project().pictures.length >= MAX_PICTURES) {
        setStatus(`A trip can have up to ${MAX_PICTURES} pictures.`);
        return;
      }
      choosePicture((image) => {
        const [lat, lng] = editorMap.center();
        project().pictures.push({ id: newId(), lat, lng, image, label: "", size: 1, appearAt: 0 });
        setStatus("Picture added in the middle of the map. Switch on Edit to drag it into place.");
      });
    },
    remove: (index) => {
      project().pictures.splice(index, 1);
      notify("stops");
    },
    // Size changes redraw the map pins only, so the − and + buttons keep their focus.
    changed: (redraw) => {
      if (redraw) editorMap.setMarkers(project(), store.activeTeam);
      notify("look");
    },
  };

  // --- Drawing ---

  const list = $("#itinerary");
  list.addEventListener("click", (event) => {
    if ((event.target as HTMLElement).closest("[data-retry]")) retryRouting();
  });
  const drawList = () => {
    renderItinerary(list, project(), activeTeam(), legStates(activeTeam()), actions);
    onInsertChange();
    renderSummary($("#summary"), project(), activeTeam(), activeSchedule());
  };
  const drawTeams = () => renderTeams($("#teams"), project(), store.activeTeam, teamsEnabled(), teamActions);
  const drawPictures = () => renderPictures($("#pictures"), project().pictures, pictureActions);
  const drawTimeline = () => renderTimeline($("#timeline"), project(), store.activeTeam, schedules(), {
    select(teamIndex, legIndex) {
      showRouteTab();
      if (teamIndex !== store.activeTeam) teamActions.select(teamIndex);
      const details = list.querySelector<HTMLDetailsElement>(`[data-leg="${legIndex}"] details`);
      if (!details) return;
      details.open = true;
      details.closest("li")!.scrollIntoView({ behavior: "smooth", block: "center" });
    },
    changed() {
      drawList();
      notify("look");
    },
  });
  const drawRoute = () => editorMap.setData({
    route: routeData(project(), store.routes, null, "show", project().teams.length > 1 ? store.activeTeam : null),
  });
  const applyLook = () => {
    editorMap.setLook(project().theme, project().video.view);
    drawRoute();
  };
  const drawEverything = () => {
    drawTeams();
    drawList();
    drawPictures();
    drawTimeline();
    renderFollow();
    editorMap.setMarkers(project(), store.activeTeam);
  };

  onChange((change) => {
    switch (change) {
      case "load":
        fitNext = true;
        setInsertAfter(null);
      // falls through
      case "history":
        store.activeTeam = Math.min(store.activeTeam, project().teams.length - 1);
        renderFollow();
        refreshForms();
        style.draw();
        applyLook();
        drawEverything();
        $("#clock-settings").hidden = !clockMode();
        $("#pace-section").hidden = clockMode();
        $("#photo-seconds-field").hidden = !photosEnabled();
        scheduleRouting();
        break;
      case "route":
        drawEverything();
        scheduleRouting();
        break;
      case "stops":
      case "team":
        drawEverything();
        drawRoute();
        $("#photo-seconds-field").hidden = !photosEnabled();
        $("#clock-settings").hidden = !clockMode();
        $("#pace-section").hidden = clockMode();
        break;
      case "notes":
        updateLegNotes(list, activeTeam().legs, legStates(activeTeam()));
        break;
      case "look":
        if (applyPace(project(), store.paths)) drawList();
        applyLook();
        renderFollow();
        drawTimeline();
        renderSummary($("#summary"), project(), activeTeam(), activeSchedule());
        updateClockChips(list, activeSchedule());
        $("#clock-settings").hidden = !clockMode();
        $("#pace-section").hidden = clockMode();
        break;
      case "geometry": {
        // Automatic durations follow the routed distances.
        if (applyPace(project(), store.paths)) {
          drawList();
          drawTimeline();
        }
        drawRoute();
        // Estimated times depend on the routed distances.
        if (clockMode()) {
          drawTimeline();
          renderSummary($("#summary"), project(), activeTeam(), activeSchedule());
          updateClockChips(list, activeSchedule());
        }
        const points = allRoutePoints();
        if (fitNext && points.length) {
          editorMap.fit(points);
          fitNext = false;
        }
        break;
      }
    }
  });
}
