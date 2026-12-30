import { describeFrame, frameSize, SHORT_SIDE } from "../view/scene";
import { renderVideoSummaries } from "../view/videoSummary";
import { onFlagReady } from "../view/flags";
import { buildTimeline, formatClock, teamSchedule, travelMinutes } from "../model/clock";
import { checkTrip, type Issue } from "../model/check";
import { cameraAngle, isFree, MAX_PITCH, normalizeBearing, terrainOn, TILT_PITCH } from "../model/view3d";
import { applyPreset, CAMERA_PRESETS, isStandardCamera, matchingPreset } from "../model/cameraPresets";
import { TILT_EVENT } from "../view/stopsField";
import { VIEW3D_EVENT } from "../view/stylePanel";
import { mountCameraMotion } from "../view/curvePicker";
import { exampleProject } from "../model/example";
import { rememberPaths } from "../services/routing";
import { addTracks, hasImportName, joinTracks, namePlaces, parseGpx, sortTracks, MAX_GPX_BYTES, type Track } from "../model/gpx";
import { changeMode, defaultLeg, MODES, setActivity as setLegActivity } from "../model/modes";
import { ARROW_STEADY, createStop, createTeam, joinOptions, joinTeam, legKey, moveStopInTeam, removeStopFromTeam, MARKER_FINE, MAX_CAMERA_KEYS, MAX_PICTURES, MAX_STOP_PHOTOS, MAX_STOPS, newId, pruneStops, removeTeam, stopById, syncSharedLeg, teamStops, usesShape } from "../model/project";
import { onPlayhead, pictures, pictureView, playhead } from "../model/playhead";
import { activeTeam, allRoutePoints, notify, onChange, photosEnabled, store, teamsEnabled, type Change } from "../model/store";
import type { Leg, LegMode, Project, Stop, Team, LatLng } from "../model/types";
import { lookupPlace, placeNameAt } from "../services/geocoding";
import type { Airport } from "../services/flights";
import { pathKm } from "../model/geo";
import { applyPace, fitLength } from "../model/pace";
import { openedTrip, Places, tripTimes } from "../model/places";
import { Route } from "../model/Route";
import { endingSeconds } from "../model/ending";
import { chooseEnding, drawEndingChoice, endingHint, mapShown, takeEndView } from "../view/endingField";
import { autoLength, isMark, isSwitch, lengthOf, setLength, timeAtSpot, wayOn } from "../model/timelineEdit";
import { draft, shownProject } from "../model/draft";
import { legRuns, syncRun, tidyRuns } from "../model/runs";
import { cutDepartures, partTeam } from "../model/parts";
import { canStartSection, joinSection, moveSection, renameSection, sectionsFromDays, setSectionTitle, sectionsOf, startSection, tidyMessage, tidySections } from "../model/sections";
import { MAX_CAMERA_STOPS, pauseAt, playingStops, reconcileStops, replaceShot, stopHiddenSeconds, timedStops } from "../model/cameraStops";
import { nextWait, runSeconds } from "../model/waits";
import { setupSearch } from "./search";
import { setupGuide } from "./guide";
import { setupPlanDialog } from "./planDialog";
import { applyPlan } from "../model/planText";
import { setupPhotos, type PhotoPlan } from "./photos";
import { setupStopPhotos } from "./stopPhotos";
import { ensureSheet, setupSheet } from "./sheet";
import { setupShortcuts } from "./shortcuts";
import { LOOK_EVENT, savedStyles, setupStyle } from "./style";
import { setupLookMoments } from "./lookMoments";
import { hiddenLook, lookById } from "../model/looks";
import { hiddenWords, lookSelect, type LookActions } from "../view/lookField";
import { $, addStatus, setBusy, bindForms, h, isPhone, previewCovers, removeButton, renameSaid, setStatus, stepper } from "../view/dom";
import { icon } from "../view/icons";
import { EditorMap, type MapTarget } from "../view/EditorMap";
import { pickImage } from "../view/images";
import { MOMENT_EVENT, PICK_EVENT, PLAY_EVENT, SECTION_TEAM_EVENT, SEEK_EVENT, SHOW_EVENT, WATCH_EVENT } from "./player";
import { setupCloseup } from "./closeup";
import { MOVES_EVENT, moveOffer, reasons, waitOffer, type Add, type Item, type Now } from "./moment";
import { applyCalm, calmSaid, hasteWords, isRush, movesHaste } from "../model/calmMoves";
import { cameraPace, tooFast } from "../model/cameraPace";
import { moveOnSeconds } from "../model/timeline";
import { cameraElsewhere, itemMoments, whyUnseen } from "../model/itemMoment";
import { forgetCard, itemId, keepPicks, onPick, openCard, pickedItem, samePick, VIDEO, type ItemKind } from "../view/itemCard";
import { tidySwitches } from "../model/follow";
import { autoZoom, markerLeaves, turnBetween } from "../model/camera";
import { hasPicture, markerLook, markerPreview, markerSettings } from "../view/marker";
import { SHAPES, SHAPE_HINTS, SHAPE_NAMES } from "../view/markerShape";
import { closeLegSettings, openLegSettings, openTeamSettings, refreshOpenLegs, renderItinerary, renderPictures, renderSummary, renderTeams, updateLegNotes, updateLegTimes, updateSectionInfos, type ItineraryActions, type PictureActions, type Selection, type TeamActions } from "../view/itinerary";
import { showMenu, showPanel, type MenuItem } from "../view/popover";
import { fitCircle, fitPause, fitPhotos, settlePauses } from "../model/pause";
import { markTip, renderTip } from "../view/tips";
import { routeData } from "../view/mapStyle";
import { markIndex, markItem, markMoment, markPicked, pickOnBar, renderTimeline } from "../view/timelineBar";
import { DETOUR_KINDS, momentWords, timeOfDay, videoClock, type TimelineMark } from "../view/timelineMarks";
import { legView, type LegItem } from "../view/legItems";
import { videoLengthField } from "../view/videoLength";
import { knownPaths, legStates, retryRouting, routeState, scheduleRouting } from "./routing";
import { absorb, nameStep, settle } from "./history";
import { setupLengths } from "./lengths";
import { legTimes, openTimes, refreshTimesPanel } from "./legTimes";
import { setupMapItems } from "./mapItems";
import { laterCameras, useCameraLater } from "../model/laterCamera";
import { trackPlaces } from "../model/splitTrack";
import { makeTrackStop, noTrackStop, playheadOnTrack } from "./trackStop";

const project = () => store.project;
const clockMode = () => project().timing.mode === "clock";
/** Trip clock times of every team (null in seconds mode). */
const schedules = () => (clockMode() ? project().teams.map((team, t) => teamSchedule(team, store.paths[t], legRuns(project(), team))) : null);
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
    // Camera stops stay with the leg's first part: the run from the new stop on starts without them.
    const run = legRuns(project(), team)[at];
    for (let k = at; k <= (run?.last ?? at); k += 1) team.legs[k].cameraStops = [];
  }
  if (mode && at > 0) changeMode(team.legs[at - 1], mode);
  // Several stops in a row (a list, a flight) go in one after another.
  if (insertAfter !== null) setInsertAfter(at);
}

/** `quiet`: the caller adds several in a row and calls `notify` itself once (one undo step). */
function addStop(name: string, lat: number, lng: number, mode?: LegMode, label = "", quiet = false) {
  if (project().stops.length >= MAX_STOPS) {
    setStatus(`A trip can have up to ${MAX_STOPS} stops.`);
    return null;
  }
  const stop = createStop(name, lat, lng);
  stop.label = label;
  project().stops.push(stop);
  // A stop put into a stretch that other teams share makes this team's route split there.
  const team = activeTeam();
  const at = insertAfter;
  const splits = at !== null && at < team.legs.length
    ? project().teams.filter((other) => other !== team && other.legs.some((_, i) => legKey(other, i) === legKey(team, at))).map((other) => other.name)
    : [];
  placeStop(team, stop, mode);
  if (quiet) return stop;
  notify("route");
  // After the caller's own "Added …" message, which this note includes.
  if (splits.length) {
    window.setTimeout(() => setStatus(`Added ${stop.name}: only ${team.name} goes via there; ${splits.join(" and ")} still go${splits.length === 1 ? "es" : ""} straight on.`, true));
  }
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
    setStatus("A GPX leg follows its track, so it can't be bent. Right-click the track to make a stop on it.");
    return;
  }
  if (project().stops.length >= MAX_STOPS) return;
  const key = legKey(clicked, legIndex);
  const point = createStop("Bend point", lat, lng, false);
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

/**
 * A stop put on the map by hand: it is called "Point 3" at first and gets the name of the
 * place there once Nominatim answers (unless it was renamed meanwhile).
 * `after` puts it after that stop instead of where new stops go now.
 */
function addStopHere(lat: number, lng: number, after: number | null | undefined, onNamed: () => void) {
  const before = insertAfter;
  if (after !== undefined) insertAfter = after;
  // The first free number: after a removal, the count alone would repeat a name in use.
  const taken = new Set(project().stops.map((stop) => stop.name));
  let number = teamStops(project(), activeTeam()).length + 1;
  while (taken.has(`Point ${number}`)) number += 1;
  const placeholder = `Point ${number}`;
  const stop = addStop(placeholder, lat, lng);
  if (after !== undefined) setInsertAfter(before);
  if (!stop) return;
  placeNameAt(lat, lng).then((name) => {
    if (!name || stop.name !== placeholder || !project().stops.includes(stop)) return;
    stop.name = name;
    absorb();
    renameSaid(placeholder, name);
    onNamed();
  });
}

function dropStop(stopId: string, lat: number, lng: number) {
  const stop = stopById(project(), stopId);
  if (!stop) return;
  stop.lat = lat;
  stop.lng = lng;
  notify("route");
}

async function readGpx(file: File) {
  if (file.size > MAX_GPX_BYTES) throw new Error("GPX files can be up to 5 MB.");
  return parseGpx(await file.text());
}

async function loadLegGpx(legIndex: number, file: File) {
  try {
    const { points, top, activity } = await readGpx(file);
    const team = activeTeam();
    const stops = teamStops(project(), team);
    const leg = team.legs[legIndex];
    changeMode(leg, "gpx");
    leg.track = points;
    setLegActivity(leg, activity ?? null);
    if (top) leg.top = top;
    else delete leg.top;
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

/** "Name the places" for the stops that still have the names an import gave them. */
function nameAction(team: Team) {
  const stops = teamStops(project(), team).filter(hasImportName);
  return stops.length ? { label: "Name the places", run: () => void nameStops(stops) } : undefined;
}

/** The trip (`opens`) whose places are being looked up, -1 for none. */
let naming = -1;

/**
 * Looks up what is at these stops and names them after it, in one undo step. A tap only: ends of rides are often homes,
 * so nothing more is asked for once another trip is open or an undo took the stops away.
 */
async function nameStops(stops: Stop[]) {
  if (naming === opens) return;
  const trip = naming = opens;
  const all = stops.map(keepStop);
  const names: (string | null)[] = [];
  for (const [i, again] of all.entries()) {
    const stop = again();
    if (stop) setBusy("search", `Naming places ${i + 1}/${all.length}…`);
    names.push(stop ? await placeNameAt(stop.lat, stop.lng) : null);
    if (opens !== trip) break;
  }
  // (Those of the trip that is open now may be on their way already.)
  if (naming === trip) {
    naming = -1;
    setBusy("search", "");
  }
  if (opens !== trip) return;
  const found = all.flatMap((again, i) => { const stop = again(); return stop ? [{ id: stop.id, name: names[i] }] : []; });
  if (!found.length) return;
  const named = namePlaces(project(), found);
  if (!named) { setStatus("No names found for these places."); return; }
  setStatus(`Named ${named} place${named === 1 ? "" : "s"}.`, true);
  nameStep("Named the places");
  notify("stops");
}

/**
 * Adds GPX files as new stops at the end of the active team's trip, each joined by a GPX leg, in the order they were
 * recorded. A track that begins where the trip ends goes on from that stop. The joins are an undo step of their own:
 * Undo takes back only them, and the files stay.
 */
async function importTrips(files: File[]) {
  const tracks: (Track & { file: string })[] = [];
  const failed: string[] = [];
  for (const file of files) {
    try {
      tracks.push({ ...(await readGpx(file)), file: file.name });
    } catch (error) {
      failed.push(files.length > 1 ? `${file.name}: ${(error as Error).message}` : (error as Error).message);
    }
  }
  const problems = failed.length ? ` ${failed.join(" ")}` : "";
  if (!tracks.length) { setStatus(problems.trim()); return; }
  const room = Math.floor((MAX_STOPS - project().stops.length) / 2);
  if (tracks.length > room) {
    setStatus(`A trip can have up to ${MAX_STOPS} stops, and a track needs two: ${room ? `only ${room} of these ${tracks.length} tracks would fit` : "there is no room for another one"}.${problems}`);
    return;
  }
  const team = activeTeam();
  const starts = addTracks(project(), team, sortTracks(tracks));
  const [{ name, points }] = tracks;
  const imported = tracks.length > 1 ? `Imported ${tracks.length} tracks.` : `Imported “${name}” (${points.length} points).`;
  setStatus(`${imported}${problems}`, false, nameAction(team));
  fitNext = true;
  nameStep(tracks.length > 1 ? `Imported ${tracks.length} GPX tracks` : "Imported a GPX track");
  notify("route");
  const joined = joinTracks(project(), team, starts);
  if (!joined.length) return;
  const away = (metres: number) => (metres < 1 ? "less than 1 m" : `${metres} m`);
  const farthest = Math.max(...joined.map(({ metres }) => metres));
  setStatus(`${tracks.length > 1 ? `${imported} ` : ""}Joined ${joined.length > 1 ? `${joined.length} where they meet (up to ${away(farthest)} apart)` : `to ${joined[0].to.name} (${away(farthest)} apart)`}.${problems}`, true, nameAction(team));
  nameStep("Joined GPX tracks");
  notify("route");
}

/** Goes up when another trip is opened: what was meant for the one before must not land in it. */
let opens = 0;

/** Finds this stop again after a wait: an undo makes new stops of all. Null when it is gone, or another trip is open. */
function keepStop(stop: Stop): () => Stop | null {
  const began = opens;
  const at = project().stops.indexOf(stop);
  return () => {
    const { stops } = project();
    if (stops.includes(stop)) return stop;
    if (opens !== began) return null;
    const here = stops.filter(({ lat, lng }) => lat === stop.lat && lng === stop.lng);
    if (here.length === 1) return here[0];
    // Visited twice, or the undo moved it.
    return stops[at] && (here.includes(stops[at]) || (!here.length && stops[at].name === stop.name)) ? stops[at] : null;
  };
}

/** `apply` returns false when what the picture was for isn't there any more. */
async function choosePicture(apply: (image: string) => boolean) {
  try {
    const image = await pickImage();
    if (!image) return;
    if (apply(image)) notify("stops");
    else setStatus("The trip changed while the picture was being read, so it wasn't added. Choose it again.");
  } catch (error) {
    setStatus((error as Error).message);
  }
}

/** After a leg changed: the rest of its run (bend points) and the teams sharing those legs follow. */
function syncRunAndShared(index: number) {
  const team = activeTeam();
  syncRun(project(), team, index);
  const run = legRuns(project(), team)[index];
  for (let k = run?.first ?? index; k <= (run?.last ?? index); k += 1) syncSharedLeg(project(), team, k);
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
    // The video tab shows the video frame on the map.
    document.body.dataset.tab = tab.id.replace("tab-", "");
    window.dispatchEvent(new Event("tabchange"));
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
  return (index = 0) => select(tabs[index]);
}

/**
 * Who the camera follows later in the video: one row per switch (when, whom, remove). They are
 * added in the preview (Move), where you see the moment; here they can be checked and adjusted.
 */
function renderSwitches() {
  const { teams, video } = project();
  const list = $("#switch-list");
  // With switches, the select is who the camera follows until the first one.
  $("#follow-field .field-label").textContent = video.switches.length ? "Camera follows at the start" : "Camera follows";
  list.hidden = teams.length < 2;
  if (list.hidden) return list.replaceChildren();
  const changed = () => { tidySwitches(video); notify("look"); renderSwitches(); };
  const target = (value: string, onChange: (value: string) => void, label: string) => {
    const select = h("select", { "aria-label": label },
      h("option", { value: "all" }, "Everyone"),
      ...teams.map((team) => h("option", { value: team.id }, team.name))) as HTMLSelectElement;
    select.value = value;
    select.addEventListener("change", () => onChange(select.value));
    return select;
  };
  list.replaceChildren(
    ...video.switches.map((item, i) => h("div", { class: "switch-row", on: { focusin: () => openCard(VIDEO, "follow", i) } },
      h("span", { class: "mini-label" }, "From"),
      stepper({ value: item.at, min: 0, max: 100000, step: 0.5, unit: "s", label: `Time of switch ${i + 1} (seconds into the video)`, onChange: (value: number) => {
        item.at = value;
        // Past another switch it takes that one's place in the list.
        video.switches.sort((a, b) => a.at - b.at);
        const now = video.switches.indexOf(item);
        if (now !== i) openCard(VIDEO, "follow", now);
        notify("look");
        if (now !== i) renderSwitches();
      } }),
      h("span", { class: "mini-label clock-at" }),
      h("span", { class: "keep-together" },
        h("span", { class: "mini-label" }, "follow"),
        target(item.follow, (value) => { item.follow = value; changed(); }, `Who the camera follows from switch ${i + 1}`),
        removeButton(`Remove switch ${i + 1}`, () => { video.switches.splice(i, 1); forgetCard(VIDEO); changed(); })))),
    h("p", { class: "hint" }, video.switches.length
      ? "The camera flies over to the new team in 1.5 s. Times are seconds into the video, opening included."
      : previewCovers() ? "To switch teams during the video, pause the preview where it should happen and press Add."
      : "To switch teams during the video, move the play head there and press “Add at …” under the map."));
  markSwitch();
  drawSwitchTimes();
}
/** On the trip clock: the time of day beside the seconds of each switch. */
function drawSwitchTimes() {
  const timeline = buildTimeline(project(), store.routes, store.paths);
  document.querySelectorAll("#switch-list .clock-at").forEach((element, i) => { element.textContent = timeOfDay(timeline, project().video.switches[i]?.at ?? 0); });
}

/** The picked camera switch is marked in the list too. */
function markSwitch() {
  document.querySelectorAll("#switch-list .switch-row").forEach((row, i) => row.classList.toggle("is-picked", pickedItem(VIDEO) === itemId("follow", i)));
}

/** Where the panel has what the timeline shows: the drawer's tab (none: the leg's or stop's own card), the field, and the item it is. */
const PLACES: Record<string, { tab?: string; field: string; item?: ItemKind }> = {
  move: { tab: "Camera", field: ".camera-moves", item: "move" },
  detour: { tab: "Camera", field: ".camera-stops", item: "detour" },
  wait: { tab: "Timing", field: ".leg-waits", item: "wait" },
  points: { tab: "Teams", field: "[data-edit='points']" },
  pause: { field: "[data-edit='pause']", item: "pause" },
  event: { field: "[data-edit='event']", item: "event" },
  photos: { field: ".stop-photos", item: "photos" },
};
for (const kind of DETOUR_KINDS) PLACES[kind] = PLACES.detour;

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
  $("#follow-hint").hidden = teams.length < 2 || video.follow !== "all";
  // News only matters when the camera follows one team (at the start, or after a switch).
  const news = teams.length < 2 || (video.follow === "all" && video.switches.every((item) => item.follow === "all"));
  $("#news-field").hidden = news;
  $("#news-hint").hidden = news;
  renderSwitches();
  $("#leaderboard-field").hidden = teams.length < 2;
  $("#points-field").hidden = teams.length < 2;
  $("#points-hint").hidden = teams.length < 2 || !video.points;
}

/** The key of a leg's cards ("team:first leg of its run"): it stays the same through undo, which makes new legs. */
const cardKey = (team: Team, index: number) => `${team.id}:${legRuns(store.project, team)[index]?.first ?? index}`;

export function setupEditor() {
  const editorMap = new EditorMap($("#editor-map"), {
    addStop: (lat, lng) => { fitNext = false; addStopHere(lat, lng, undefined, renamed); },
    select: (target) => selectOnMap(target),
    menu: (lat, lng, screen, near) => mapMenu(lat, lng, screen, near),
    angleChanged(pitch, bearing) {
      // A tilt or turn by hand edits what the map shows: the open leg's own angle, or the video's.
      const leg = angleLeg();
      if (leg?.angle) {
        if (leg.angle.pitch === pitch && leg.angle.bearing === bearing) return;
        leg.angle.pitch = Math.min(MAX_PITCH, pitch);
        if (leg.angle.bearing !== "route") leg.angle.bearing = normalizeBearing(bearing);
        drawList();
        notify("look");
        return;
      }
      const view3d = project().video.view3d;
      // A hand-made tilt or turn in 2D or Tilted switches the video to Free 3D.
      const switching = view3d.mode !== "free";
      if (!switching && view3d.pitch === pitch && view3d.bearing === bearing) return;
      if (switching) setStatus("Tilted or turned by hand: the video is now Free 3D, at this angle (Video tab to change it).", true);
      view3d.mode = "free";
      view3d.pitch = Math.min(MAX_PITCH, pitch);
      view3d.bearing = normalizeBearing(bearing);
      refreshForms();
      document.dispatchEvent(new Event(VIEW3D_EVENT));
      notify("look");
    },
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
    mapItems.setEditing(editing);
  });
  $("#fit-button").addEventListener("click", () => {
    const points = allRoutePoints();
    editorMap.fit(points.length ? points : project().stops.map((stop) => [stop.lat, stop.lng]));
  });

  const showTab = setupTabs();
  const showRouteTab = () => showTab(0);
  setupSheet();
  const style = setupStyle(editorMap);
  mountCameraMotion($(".panel"));
  const refreshForms = bindForms($(".panel"), style.target, (path) => {
    if (path.startsWith("theme.")) style.changed();
    if (path === "video.view") document.dispatchEvent(new Event(VIEW3D_EVENT));
    // Open legs say what the video's camera is ("Video setting: 6").
    if (path.startsWith("video.camera")) drawList();
    // The 3D mode and who the camera follows decide what an open leg offers and says (Turns, "doesn't play").
    if (path === "video.view3d.mode" || path === "video.follow") drawList();
    // Team chips and leg previews show the marker as the video draws it.
    if (path.startsWith("video.traveler.")) { drawList(); drawTeams(); }
    // Switching timing changes what the itinerary shows (seconds or times).
    notify(path === "timing.mode" ? "stops" : "look");
  });

  // "Switch to Tilted" beside a circle in a flat video.
  document.addEventListener(TILT_EVENT, () => {
    project().video.view3d.mode = "tilt";
    refreshForms();
    document.dispatchEvent(new Event(VIEW3D_EVENT));
    drawList();
    setStatus("The whole video is tilted now (Map style → 3D view).", true);
    notify("look");
  });

  /** The video's zoom on leg `index` of the active team: the set one, or the automatic one. */
  function videoZoom(index: number) {
    const route = store.routes[store.activeTeam];
    const set = project().video.camera.zoom;
    if (set !== null || !route || route.isEmpty || index + 1 >= route.legStarts.length) return set ?? 6;
    const run = legRuns(project(), activeTeam())[index] ?? { first: index, last: index };
    return autoZoom(route, route.legStarts[run.first], route.legStarts[run.last + 1]);
  }
  /** The Video tab's zoom: "Auto" while it is automatic, and a way back to that once set. */
  function drawVideoZoom() {
    const input = $<HTMLInputElement>('[data-bind="video.camera.zoom"]');
    // What − and + start from while the box is empty.
    input.dataset.auto = String(videoZoom(0));
    $("#camera-zoom-auto").hidden = project().video.camera.zoom === null;
  }
  $("#camera-zoom-auto").addEventListener("click", () => {
    project().video.camera.zoom = null;
    refreshForms();
    drawList();
    notify("look");
  });

  $("#camera-map-zoom").addEventListener("click", () => {
    project().video.camera.zoom = frameZoom();
    refreshForms();
    drawList();
    notify("look");
  });
  // The video's opening can start on the map's view. The map isn't the size of the video frame:
  // what the frame guide covers is what the video shows, so the zoom is raised by the size ratio.
  function drawStartView() {
    const { startView, intro } = project().video;
    const guide = !$("#frame-guide").hidden;
    $("#start-view-name").textContent = startView?.name ?? "Whole trip";
    $("#start-view-clear").hidden = !startView;
    $<HTMLButtonElement>("#start-view-set").disabled = !(intro > 0) || !guide;
    $("#start-view-note").hidden = intro > 0;
    drawEnding();
  }
  /** The ending: its seconds (empty while automatic, with what that comes to), what it shows and what that means. */
  function drawEnding() {
    const { outro, endShows } = project().video;
    const input = $<HTMLInputElement>('[data-bind="video.outro"]');
    input.placeholder = input.dataset.auto = String(endingSeconds(project()));
    $("#ending-auto-word").hidden = outro !== null;
    $("#ending-auto").hidden = outro === null;
    drawEndingChoice(endShowsSelect, project());
    $("#end-view-set").hidden = endShows !== "view";
    $<HTMLButtonElement>("#end-view-set").disabled = !mapShown();
    const hint = $("#ending-hint");
    const words = endingHint(project(), lookChanged);
    hint.hidden = !words.length;
    hint.replaceChildren(...words);
  }
  const lookChanged = () => { refreshForms(); notify("look"); };
  $("#ending-auto").addEventListener("click", () => {
    autoLength(project(), { kind: "ending" });
    lookChanged();
  });
  const endShowsSelect = $<HTMLSelectElement>("#end-shows");
  const chosen = (done: boolean) => {
    if (done) return lookChanged();
    drawEnding();
    setStatus("The map isn't on screen yet, so its view can't be used. Show the map and choose again.");
  };
  endShowsSelect.addEventListener("change", () => chosen(chooseEnding(project(), endShowsSelect.value as Project["video"]["endShows"])));
  $("#end-view-set").addEventListener("click", () => chosen(takeEndView(project())));
  // Whether the map's view can be taken follows what the picture shows.
  let endingFor = playhead.view;
  onPlayhead(() => { if (playhead.view !== endingFor) { endingFor = playhead.view; drawEnding(); } });
  /**
   * What the editor map shows inside the video frame, as a camera view (the zoom raised from the
   * map's size to the frame's). The frame guide is only drawn in the Video tab, so its box is
   * worked out from the stage and the guide's margins (`guideBox`). Null while it has no size.
   */
  function mapFrameView() {
    const box = guideBox();
    if (!(box.width > 0 && box.height > 0)) return null;
    const map = editorMap.map;
    const canvas = map.getContainer().getBoundingClientRect();
    const middle = map.unproject([box.left + box.width / 2 - canvas.left, box.top + box.height / 2 - canvas.top]).wrap();
    return {
      center: [middle.lat, middle.lng] as [number, number],
      zoom: Math.max(1, Math.min(18, map.getZoom() + Math.log2(SHORT_SIDE / Math.min(box.width, box.height)))),
      pitch: Math.max(0, Math.min(MAX_PITCH, map.getPitch())),
      bearing: normalizeBearing(map.getBearing()),
    };
  }
  pictures.map = mapFrameView;
  /** The zoom the video shows where the frame guide is (the map's, raised by the frame's size), to 0.5 like the zoom steppers. */
  function frameZoom() {
    const view = mapFrameView();
    return view ? Math.max(1, Math.min(18, Math.round(view.zoom * 2) / 2)) : editorMap.zoom;
  }
  $("#start-view-set").addEventListener("click", () => {
    const view = mapFrameView();
    if (!view) return;
    project().video.startView = { name: "Your view", ...view };
    refreshForms();
    notify("look");
  });
  $("#start-view-clear").addEventListener("click", () => {
    project().video.startView = null;
    refreshForms();
    notify("look");
  });
  $("#camera-center").addEventListener("click", () => {
    Object.assign(project().video.camera, { offsetX: 0, offsetY: 0, lookAhead: 0 });
    refreshForms();
    notify("look");
  });

  // --- Camera presets and the angle link (Video tab) ---

  const presetBox = $("#camera-presets");
  function drawPresets() {
    const video = project().video;
    const current = matchingPreset(video);
    presetBox.replaceChildren(...CAMERA_PRESETS.map((preset) => h("button", {
      type: "button", class: "preset-button", "aria-pressed": String(current?.id === preset.id), "data-preset": preset.id,
      on: { click: () => {
        applyPreset(project().video, preset);
        refreshForms();
        document.dispatchEvent(new Event(VIEW3D_EVENT));
        drawList();
        notify("look");
        setStatus(`Camera: ${preset.name}.`, true);
      } },
    }, h("b", {}, preset.name), h("small", {}, preset.hint))));
    // What the row means right now; tilted styles also say what 3D costs, and with every team in
    // view, that tilt and turn wait for one followed team.
    const tilted = video.view3d.mode !== "2d";
    // A matching preset needs no words (its card is pressed); "legs keep their own camera" is the cards' title.
    const presetHint = $("#camera-preset-hint");
    presetHint.textContent = [
      current ? "" : isStandardCamera(video) ? "The standard camera: follows the marker, zoomed to fit each leg, flat." : "Your own camera (Fine-tuning → Camera).",
      tilted && terrainOn(video) ? "Terrain makes exports several times slower (Map style → 3D view)." : "",
      tilted && project().teams.length > 1 && video.follow === "all" ? "Tilt and turn apply when the camera follows one team." : "",
    ].filter(Boolean).join(" ");
    presetHint.hidden = !presetHint.textContent;
    const { mode, pitch, bearing, turn } = video.view3d;
    $("#camera-angle-value").textContent = mode === "2d" ? "flat (2D)" : mode === "tilt" ? `tilted ${TILT_PITCH}°`
      : `free 3D, ${pitch}° tilt, ${turn === "route" ? "turns with the route" : `turned ${bearing}°`}`;
  }
  // --- Marker shape (Video tab): a row of the shapes, each drawn with the active team's marker ---

  const shapeBox = $("#marker-shapes");
  const ringBox = $<HTMLInputElement>("#marker-ring");
  function drawShapes() {
    const video = project().video;
    const team = activeTeam();
    const multi = project().teams.length > 1;
    const flat = video.view3d.mode === "2d";
    shapeBox.replaceChildren(...SHAPES.map((shape) => {
      const used = video.traveler.shape === shape;
      const needsTilt = shape === "float" && flat;
      return h("button", {
        type: "button", role: "radio", class: needsTilt ? "shape-button needs-tilt" : "shape-button", "aria-checked": String(used), "data-shape": shape,
        title: SHAPE_HINTS[shape],
        on: { click: () => {
          video.traveler.shape = shape;
          drawShapes();
          // Team settings and legs name the video's shape ("Video setting (Pin)").
          drawList();
          drawTeams();
          notify("look");
          setStatus(needsTilt ? "Float hovers above the ground, so it needs a tilted view; until then the marker is round." : `Marker: ${SHAPE_NAMES[shape]}.`, true);
        } },
      }, markerPreview(markerLook(team, team.legs[0], multi, markerSettings({ ...video, view3d: { ...video.view3d, mode: "tilt" } }, { markerShape: shape })), 40, "marker-preview shape-preview"), h("small", {}, SHAPE_NAMES[shape]));
    }));
    // The fine-tuning shows the active team's marker in the video's shape (a leg's or the team's own aside).
    $("#marker-fine-preview").replaceChildren(markerPreview(markerLook(team, team.legs[0], multi, markerSettings({ ...video, view3d: { ...video.view3d, mode: "tilt" } }, undefined, team)), 64, "marker-preview"));
    // "Classic" (the ring from before the shapes) is offered only while the trip uses it.
    $<HTMLOptionElement>('#marker-ring-select option[value="classic"]').hidden = video.traveler.ring !== "classic";
    $("#marker-pulse-field").hidden = !usesShape(project(), "dot");
    $("#marker-steady-field").hidden = !usesShape(project(), "arrow");
    const wanted = video.traveler.shape;
    $("#marker-shape-hint").textContent = `${SHAPE_HINTS[wanted]}.${wanted === "float" && flat ? " Round until the view is tilted (Map style → 3D view)." : ""} A leg can have its own shape (All settings → Look).`;
    const picture = project().teams.some(hasPicture);
    $("#marker-ring-field").hidden = !picture;
    $("#marker-ring-select-field").hidden = !picture;
    ringBox.checked = video.traveler.ring !== "white";
  }
  ringBox.addEventListener("change", () => {
    const traveler = project().video.traveler;
    traveler.ring = ringBox.checked ? (traveler.ring === "white" ? "edge" : traveler.ring) : "white";
    refreshForms();
    notify("look");
    drawShapes();
  });
  $("#marker-fine-reset").addEventListener("click", () => {
    Object.assign(project().video.traveler, MARKER_FINE, { shadowOpacity: 0.26, steady: ARROW_STEADY });
    refreshForms();
    drawList();
    drawTeams();
    notify("look");
    setStatus("Marker look reset.", true);
  });
  drawShapes();
  onChange((change) => { if (change === "look" || change === "load" || change === "history" || change === "team" || change === "stops") drawShapes(); });

  // "Turn with the route" and the tilt live with the map's projection (Map style tab).
  $("#camera-angle-open").addEventListener("click", () => {
    showTab(1);
    const section = document.querySelector<HTMLDetailsElement>("#style-panel details.view3d");
    if (!section) return;
    section.open = true;
    section.scrollIntoView({ block: "nearest", behavior: "smooth" });
    section.querySelector<HTMLInputElement>("input:checked")?.focus({ preventScroll: true });
  });
  drawPresets();
  drawVideoZoom();
  onChange((change) => {
    if (change === "look" || change === "load" || change === "history" || change === "team" || change === "route") drawPresets();
    // The automatic zoom follows the routes too.
    if (change !== "notes") drawVideoZoom();
  });

  const search = setupSearch({
    add(place) {
      fitNext = true;
      addStop(place.name, place.lat, place.lng);
    },
    addMany(places, lines = []) {
      fitNext = true;
      let added = 0;
      // Every place goes in before anything is drawn or stored, so the list is one step in the history.
      for (const [i, place] of places.entries()) {
        const line = lines[i];
        const stop = addStop(place.name, place.lat, place.lng, line?.mode, "", true);
        if (!stop) break;
        added += 1;
        // Seconds and a pause the list asked for belong to the leg into this stop.
        const team = activeTeam();
        const leg = team.legs[team.stopIds.indexOf(stop.id) - 1];
        if (leg && line?.seconds !== undefined) { leg.duration = line.seconds; leg.autoDuration = false; }
        if (leg && line?.pause !== undefined) leg.hold = line.pause;
      }
      if (added) notify("route");
      return added;
    },
    addFlight(from, to, label) {
      fitNext = true;
      addFlight(from, to, label);
    },
    preview: (points) => editorMap.preview(points),
    nextMode() {
      const team = activeTeam();
      if (!team.stopIds.length) return null;
      const at = insertAfter === null || insertAfter >= team.stopIds.length - 1 ? team.legs.length : insertAfter;
      return team.legs[at - 1]?.mode ?? team.legs[at]?.mode ?? defaultLeg().mode;
    },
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
  /** The pause (or the opening) follows a stop's photos, and the status says so, after `what` happened. */
  function photosChanged(stop: Stop, what = "") {
    const said = [what, fitPhotos(project(), stop.id)].filter(Boolean).join(" ");
    notify("stops");
    if (!said) return;
    refreshForms();
    setStatus(said, true);
  }

  /** Adds the places from photos to the active team: stops, legs with guessed modes, times and photos. */
  function applyPhotos(plan: PhotoPlan) {
    const team = activeTeam();
    setInsertAfter(null);
    if (plan.replace) {
      team.stopIds = [];
      team.legs = [];
      pruneStops(project());
    }
    const planned = plan.stops.slice(0, Math.max(0, MAX_STOPS - project().stops.length));
    planned.forEach((place, k) => {
      const stop = createStop(place.name, place.lat, place.lng);
      stop.label = place.label;
      stop.photos = place.photos;
      project().stops.push(stop);
      team.stopIds.push(stop.id);
      if (team.stopIds.length < 2) return;
      const leg = defaultLeg(place.mode);
      if (project().teams.length > 1) leg.color = team.color;
      // Arrives with the first photo here. Photos only show when someone was somewhere, so it
      // leaves as long before as the trip probably took (not before the last photo there):
      // an overnight stay is a wait, not an 18-hour drive.
      if (plan.useClock && k > 0) {
        const before = planned[k - 1];
        const travel = travelMinutes(place.mode, pathKm([[before.lat, before.lng], [place.lat, place.lng]]));
        leg.arrive = place.arrive;
        leg.depart = Math.min(place.arrive - 1, Math.max(before.depart, place.arrive - travel));
      }
      team.legs.push(leg);
    });
    if (plan.useClock) project().timing.mode = "clock";
    for (const id of team.stopIds) if (stopById(project(), id)?.photos.length) fitPhotos(project(), id);
    // "load" redraws everything, fits the map and refreshes the forms (timing may have changed).
    notify("load");
    setStatus(`Added ${planned.length} place${planned.length === 1 ? "" : "s"} from your photos${planned.length < plan.stops.length ? ` (a trip can have up to ${MAX_STOPS} stops)` : ""}. Check the travel modes on the legs.`, true);
  }
  setupPlanDialog({
    project, team: activeTeam,
    shared: () => project().teams.some((other) => other !== activeTeam() && other.stopIds.some((id) => activeTeam().stopIds.includes(id))),
    apply(slots, places, mode) {
      selected = null;
      setInsertAfter(null);
      fitNext = true;
      const result = applyPlan(project(), activeTeam(), slots, places, mode);
      notify("route");
      const bits = [
        result.added ? `${result.added} added` : "",
        result.removed ? `${result.removed} removed` : "",
        result.legsReset ? `${result.legsReset} ${result.legsReset === 1 ? "leg" : "legs"} made new` : "",
        result.skipped ? `${result.skipped} skipped (no place)` : "",
      ].filter(Boolean);
      setStatus(`Trip text applied${bits.length ? `: ${bits.join(", ")}` : ": nothing changed"}.`, true);
      return result;
    },
  });
  const stopPhotos = setupStopPhotos({
    openStop() {
      const stop = selected?.kind === "stop" ? stopById(project(), activeTeam().stopIds[selected.index]) : undefined;
      return stop?.showMarker && list.querySelector<HTMLElement>(".stop.is-open .stop-photos")?.offsetParent ? stop : null;
    },
    photosEnabled,
    keep: keepStop,
    changed: photosChanged,
  });
  const photos = setupPhotos({ hasTrip: () => activeTeam().stopIds.length > 0, apply: applyPhotos, stopArea: stopPhotos });
  $("#photos-item").addEventListener("click", () => photos.choose());

  const tripInput = $<HTMLInputElement>("#gpx-trip");
  tripInput.addEventListener("change", () => {
    const files = Array.from(tripInput.files ?? []);
    tripInput.value = "";
    if (files.length) importTrips(files);
  });

  // --- Actions for the views ---

  setupGuide();

  /** After a header's change the list is drawn again: the keyboard goes on at that header. */
  const SECTION_MORE = "button[aria-haspopup]";
  const focusSection = (at: number, target: string) => requestAnimationFrame(() =>
    list.querySelectorAll<HTMLElement>(".section-head")[at]?.querySelector<HTMLElement>(target)?.focus());

  const lookActions: LookActions = {
    project,
    savedStyles,
    editLook(id) {
      showTab(1);
      ensureSheet("half");
      style.edit(id);
    },
  };
  const endLook = lookSelect({
    label: "Map look of the ending", none: () => "Stays as it was", main: true,
    get: () => project().video.endLook, set: (id) => { project().video.endLook = id; notify("look"); },
  }, lookActions);
  $("#end-look").append(endLook);
  const lookMoments = setupLookMoments(lookActions, () => buildTimeline(project(), store.routes, store.paths));
  const actions: ItineraryActions = {
    select(selection) {
      selected = selection;
      // One selection: it takes the place of a camera switch or a map look.
      forgetCard(VIDEO);
      if (selection?.kind === "leg") markTip("open-leg");
      showSelection(true);
    },
    focusSearch() {
      showRouteTab();
      ensureSheet("half");
      $("#search-input").focus();
    },
    importGpx: () => $("#gpx-trip").click(),
    sectionTeam: () => document.dispatchEvent(new Event(SECTION_TEAM_EVENT)),
    fromPhotos: () => photos.choose(),
    stopChanged: (redraw) => notify(redraw ? "stops" : "look"),
    moveStop(from, to) {
      const team = activeTeam();
      const name = stopById(project(), team.stopIds[from])?.name ?? "The stop";
      const dropped = moveStopInTeam(team, from, to, project().stops);
      selected = null;
      setInsertAfter(null);
      notify("route");
      setStatus(`${name} moved, with the leg that leads to it.${dropped ? " A GPX track no longer fitted and is now a straight line." : ""}`, true);
    },
    removeStop(index) {
      selected = null;
      setInsertAfter(null);
      const team = activeTeam();
      const stop = stopById(project(), team.stopIds[index]);
      const paused = team.legs[index - 1]?.hold ?? 0;
      const { track, lost, joined } = removeStopFromTeam(team, index, project().stops, project().timing.mode === "clock");
      pruneStops(project());
      // Its photos stay while the trip, or another team, still goes there.
      const both = track && lost.includes("a GPX track");
      if (both) lost.splice(lost.indexOf("a GPX track"), 1);
      const photos = stop && !project().stops.includes(stop) ? stop.photos.length : 0;
      if (photos) lost.push(photos === 1 ? "a photo" : `${photos} photos`);
      notify("route");
      const went = lost.length > 1 ? `${lost.slice(0, -1).join(", ")} and ${lost.at(-1)}` : lost[0];
      setStatus(`Removed ${stop?.name ?? "Stop"}.${joined ? ` The GPX tracks before and after it are one leg now.${paused && !lost.includes("a pause") && project().timing.mode !== "clock" ? " The pause there is a wait on the way." : ""}` : ""}${both ? " Both GPX tracks at this stop are gone, and the leg is now a straight line." : track ? " The GPX track after it no longer fitted and is now a straight line." : ""}${went ? ` ${went[0].toUpperCase()}${went.slice(1)} went with it.` : ""}`, true);
    },
    findAgain: (stop) => search.replaceStop(stop),
    addAfter: (index) => setInsertAfter(index),
    // Sections are made in the list of the team they follow (its headers are there).
    canStartSection: (stopId) => partTeam(project()) === activeTeam() && canStartSection(project(), stopId),
    startSection(stopId) {
      if (!startSection(project(), stopId)) return;
      notify("stops");
      const stop = stopById(project(), stopId);
      setStatus(`A new section starts at ${stop?.name ?? "this stop"}. Name it in the list; each section is a part when you export in parts.`, true);
      // The new header: its name is what comes next.
      focusSection(sectionsOf(project()).findIndex((section) => section.key === stopId), ".section-name");
    },
    renameSection(key, name) {
      renameSection(project(), key, name);
      notify("look");
      drawTimeline();
    },
    setSectionTitle(key, on) {
      setSectionTitle(project(), key, on);
      notify("stops");
      focusSection(sectionsOf(project()).findIndex((section) => section.key === key), SECTION_MORE);
      setStatus(on ? "This section opens with a title card in the video (2.5 s, as the team leaves)." : "No title card for this section.", true);
    },
    joinSection(key) {
      const at = sectionsOf(project()).findIndex((section) => section.key === key);
      const name = joinSection(project(), key);
      notify("stops");
      focusSection(at - 1, SECTION_MORE);
      setStatus(`Joined ${name ? `“${name}”` : "the section"} with the one before.`, true);
    },
    watchSection(key) {
      const at = cutDepartures(project(), buildTimeline(project(), store.routes, store.paths)).get(key) ?? 0;
      document.dispatchEvent(new CustomEvent(WATCH_EVENT, { detail: Math.max(0, at - 0.5) }));
    },
    moveSection(key, step) {
      const at = sectionsOf(project()).findIndex((section) => section.key === key);
      if (!moveSection(project(), key, step)) return;
      notify("stops");
      focusSection(at, SECTION_MORE);
    },
    looks: lookActions,
    hiddenLook(index) {
      if (!activeTeam().legs[index]?.look) return "";
      const run = legRuns(project(), activeTeam())[index];
      const timeline = buildTimeline(project(), store.routes, store.paths);
      return hiddenWords(hiddenLook(project(), timeline, store.activeTeam, run?.first ?? index, run?.last ?? index), (at) => momentWords(timeline, at));
    },
    videoCamera: () => project().video.camera,
    videoZoom: (index) => videoZoom(index),
    videoLegDefaults: () => { const { overlap, view3d } = project().video; return { overlap, pitch: view3d.pitch, bearing: view3d.bearing, turn: view3d.turn }; },
    otherTeamsAt(stopId) {
      return project().teams.filter((team) => team !== activeTeam() && team.stopIds.includes(stopId)).map((team) => team.name);
    },
    legsAfter(index) {
      const team = activeTeam();
      const run = legRuns(project(), team)[index];
      return Math.max(0, team.legs.length - 1 - (run?.last ?? index));
    },
    setShapeFrom(index) {
      const team = activeTeam();
      const shape = team.legs[index]?.markerShape;
      if (!shape) return;
      for (let k = index; k < team.legs.length; k += 1) team.legs[k].markerShape = shape;
      // Keep every touched run in step (a leg in the middle of a run changes its earlier parts too).
      const runs = legRuns(project(), team);
      for (let k = index; k < team.legs.length; k += 1) if (k === index || runs[k]?.first === k) syncRun(project(), team, k);
      const later = team.legs.length - 1 - index;
      setStatus(shape === "auto" ? `This leg and ${later} later leg${later === 1 ? "" : "s"} use the default marker shape.` : `This leg and ${later} later leg${later === 1 ? "" : "s"} use the ${SHAPE_NAMES[shape]} shape.`);
      notify("look");
    },
    runOf(index) {
      const team = activeTeam();
      const run = legRuns(project(), team)[index];
      if (!run || run.first === run.last) return null;
      const name = (i: number) => stopById(project(), team.stopIds[i])?.name ?? "";
      return { from: name(run.first), to: name(run.last + 1), endsAtBend: index < run.last };
    },
    choosePhoto: (stop) => void stopPhotos.choose(stop),
    pastePhoto: stopPhotos.paste,
    photoLink: stopPhotos.link,
    removePhoto(stop, k) {
      stop.photos.splice(k, 1);
      photosChanged(stop);
    },
    photosEnabled,
    teamsEnabled,
    pointsOn: () => project().video.points && project().teams.length > 1,
    followsAll: () => project().teams.length > 1 && !project().teams.some((team) => team.id === project().video.follow),
    markerTeam: () => ({ team: activeTeam(), multi: project().teams.length > 1 }),
    markerOf: (leg, team = activeTeam()) => markerSettings(project().video, leg, team),
    chooseStopImage: (stop) => {
      const again = keepStop(stop);
      return choosePicture((image) => {
        const now = again();
        if (now) now.image = image;
        return now !== null;
      });
    },
    setMode(index: number, mode: LegMode) {
      changeMode(activeTeam().legs[index], mode);
      syncRunAndShared(index);
      notify("route");
    },
    autoDuration: (index) => autoLength(project(), { kind: "leg", team: store.activeTeam, leg: index }),
    legChanged: (index, route) => {
      syncRunAndShared(index);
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
    setActivity(index, activity) {
      setLegActivity(activeTeam().legs[index], activity);
      syncRunAndShared(index);
      notify("route");
    },
    placesToName(index) {
      const stops = teamStops(project(), activeTeam()).slice(index, index + 2).filter(hasImportName);
      return stops.length ? () => void nameStops(stops) : null;
    },
    trackStops(index) {
      const t = store.activeTeam;
      const leg = activeTeam().legs[index];
      const open = (share: number, name?: string) => () => {
        const made = makeTrackStop(t, index, share, name);
        if (!made) return;
        showAt(made.time);
        // The leg to it: its pause and "After arriving" are what comes next.
        openInList(t, { kind: "leg", index });
      };
      const places = trackPlaces(leg);
      const now = playheadOnTrack(t, index, playhead.time);
      const full = noTrackStop(t, index, places[0]?.share ?? now ?? 0.5);
      if (full) return full;
      return [
        ...places.map((place) => ({ label: place.label, detail: `${place.km.toFixed(1)} km from the start${place.label === "Turning point" ? ": the farthest place from there" : ""}`, add: open(place.share, place.label) })),
        ...(now !== null ? [{ label: "At the play head", detail: `${Math.round(now * 100)}\u00a0% of the way · ${saysTime(playhead.time)}`, add: open(now) }] : []),
      ];
    },
    laterCameras: (index) => laterCameras(project(), activeTeam(), index),
    useCameraLater(index) {
      const { changed, full } = useCameraLater(project(), activeTeam(), index);
      setStatus(`${changed} later ${MODES[activeTeam().legs[index].mode].label} leg${changed === 1 ? " has" : "s have"} this camera now.${full ? ` ${full} already had ${MAX_CAMERA_KEYS} camera moves, so without the zoom on arrival.` : ""}`, true);
      notify("look");
    },
    findArea: async (query) => {
      const place = await lookupPlace(query);
      // Without an outline from the search, a small area around the place.
      const bounds: [number, number, number, number] = place.bounds ?? [place.lat - 0.02, place.lng - 0.03, place.lat + 0.02, place.lng + 0.03];
      return { name: place.name, bounds };
    },
    openShot(stopIndex) {
      if (stopIndex < 1) return;
      openLegSettings(activeTeam().id, stopIndex - 1, "Camera");
      openInList(store.activeTeam, { kind: "leg", index: stopIndex - 1 });
      const field = list.querySelector<HTMLElement>(`[data-shot="${stopIndex - 1}"]`);
      // The drawer shows in the next frame.
      requestAnimationFrame(() => {
        field?.scrollIntoView({ behavior: "smooth", block: "center" });
        field?.querySelector<HTMLElement>("input:checked")?.focus({ preventScroll: true });
      });
    },
    findPlace: async (query) => {
      const { name, lat, lng } = await lookupPlace(query);
      return { name, lat, lng };
    },
    mapZoom: frameZoom,
    freeView: () => isFree(project().video),
    mapAngle: () => editorMap.angle,
    pictureView,
    viewOfOther() {
      const other = playhead.view === "video" ? cameraElsewhere(project(), store.activeTeam, playhead.time) : null;
      return other && other !== "all" ? other.name : "";
    },
    cardKey: (index) => cardKey(activeTeam(), index),
    moments: (index) => (store.routes.length ? itemMoments(project(), buildTimeline(project(), store.routes, store.paths), store.activeTeam, index) : { moves: [], detours: [], waits: [] }),
    editInPreview(time, leg, kind, index) {
      document.dispatchEvent(new CustomEvent(MOMENT_EVENT, { detail: time }));
      // Where the preview covers the panel, the item's card is under the bar.
      if (playhead.covers) pickOnPhone(store.activeTeam, leg, kind, index);
    },
    playStretch: (span) => document.dispatchEvent(new CustomEvent(PLAY_EVENT, { detail: span })),
    runStart: (index) => legRuns(project(), activeTeam())[index]?.first ?? index,
    legPlace(index) {
      const stop = stopById(project(), activeTeam().stopIds[index + 1]);
      return { center: stop ? [stop.lat, stop.lng] : [0, 0], name: stop?.name ?? "" };
    },
    stopInfo(index) {
      const p = project();
      const team = activeTeam();
      const run = legRuns(p, team)[index];
      const lead = run ? team.legs[run.first] : null;
      if (!run || !lead?.cameraStops.length) return [];
      const timeline = buildTimeline(p, store.routes, store.paths);
      const timed = timedStops(p, timeline).filter((stop) => stop.team === store.activeTeam && stop.leg === run.first);
      const playing = new Set(playingStops(p, timeline).map((stop) => stop.id));
      const frame = frameSize(p);
      return lead.cameraStops.map((cameraStop, k) => {
        const stop = timed.find((candidate) => candidate.index === k);
        if (!stop) return { start: null, away: 0, skipped: "", room: null };
        let skipped = "";
        if (!playing.has(stop.id)) {
          const why = whyUnseen(p, store.activeTeam, stop.start, stop.view.look);
          skipped = `${why}${why.startsWith("Doesn't") ? " (Video tab → Camera follows)" : ""}.`;
        }
        // Without an ending the video stops at its last frame: how long this stop has until then.
        const room = timeline.phase(timeline.duration).outro === null ? timeline.duration - stop.start : null;
        return { start: stop.start, away: playing.has(stop.id) ? stopHiddenSeconds(p, timeline, store.routes, stop, frame) : 0, skipped, room };
      });
    },
    stopPause(index) {
      const run = legRuns(project(), activeTeam())[index];
      if (!run) return null;
      return pauseAt(buildTimeline(project(), store.routes, store.paths), store.activeTeam, run.last);
    },
    arrivalZoom(index) {
      const { legs } = activeTeam();
      const last = legRuns(project(), activeTeam())[index]?.last ?? index;
      const own = legs[index].zoom ?? videoZoom(index);
      const next = legs[last + 1] ? legs[last + 1].zoom ?? videoZoom(last + 1) : 0;
      return Math.min(18, Math.round((next > own ? next : own + 2) * 2) / 2);
    },
    zoomShown(index) {
      const none = { leg: null, arrival: null, moves: [] };
      const p = project();
      const t = store.activeTeam;
      const run = legRuns(p, activeTeam())[index];
      const route = store.routes[t];
      const lead = run && activeTeam().legs[run.first];
      // With every team in view the frame is the teams'; and a route still on its way has other legs.
      if (!lead || !p.video.camera.maxSpeed || (p.teams.length > 1 && !p.teams.some((team) => team.id === p.video.follow)) || !route || route.isEmpty || route.legStarts.length !== activeTeam().legs.length + 1) return none;
      const timeline = buildTimeline(p, store.routes, store.paths);
      const pace = cameraPace(p, timeline, route, t, frameSize(p));
      const { at: arrive, hold } = timeline.arrivals.find((arrival) => arrival.team === t && arrival.leg === run.last)!;
      const middle = arrive - runSeconds(p, activeTeam(), timeline.schedules?.[t] ?? null, run.first) / 2;
      const moves = itemMoments(p, timeline, t, index).moves;
      const set = lead.zoom ?? p.video.camera.zoom;
      // In a pause it still comes to rest: whether the zoom is there at any moment of it.
      const arrival = [0, 0.25, 0.5, 0.75].map((share) => tooFast(pace, arrive - 1e-3 + share * hold, lead.keys.at(-1)?.zoom ?? undefined)).reduce((best, now) => (best && (!now || now.shown > best.shown) ? now : best));
      return {
        // (While a camera move is changing the zoom, its own note counts.)
        leg: set !== null && Math.abs((pace.wanted(middle) ?? set) - set) < 0.05 ? tooFast(pace, middle) : null,
        arrival,
        moves: lead.keys.map((key, k) => (key.zoom === null || moves[k] === null ? null : key.at >= 1 ? arrival : tooFast(pace, moves[k]!))),
      };
    },
    movesHaste: (index) => movesHaste(project(), buildTimeline(project(), store.routes, store.paths), store.routes[store.activeTeam], store.activeTeam, index, frameSize(project())),
    calmMoves(index) {
      const p = project();
      const { fix } = movesHaste(p, buildTimeline(p, store.routes, store.paths), store.routes[store.activeTeam], store.activeTeam, index, frameSize(p));
      if (!fix) return;
      settle();
      applyCalm(p, store.activeTeam, index, fix);
      if (fix.seconds === null) notify("look");
      else lengths.written();
      setStatus(calmSaid(fix), true);
    },
    movesOn(index) {
      const p = project();
      const t = store.activeTeam;
      const { legs } = activeTeam();
      const run = legRuns(p, activeTeam())[index];
      if (!run || run.last >= legs.length - 1) return null;
      const timeline = buildTimeline(p, store.routes, store.paths);
      const { at: arrive, hold: pause } = timeline.arrivals.find((arrival) => arrival.team === t && arrival.leg === run.last)!;
      const travel = runSeconds(p, activeTeam(), timeline.schedules?.[t] ?? null, run.first);
      const last = legs[run.last];
      const seconds = moveOnSeconds(last, travel, pause, p.video.camera);
      const ends = arrive + pause;
      let fast = "";
      // Said only of what was set by hand, and when automatic would be calmer.
      const route = store.routes[t];
      if (last.moveOn !== null && seconds < moveOnSeconds({ ...last, moveOn: null }, travel, pause, p.video.camera) && !cameraElsewhere(p, t, ends) && route && !route.isEmpty && route.legStarts.length === legs.length + 1) {
        const [from, to] = [ends - seconds, ends + 1e-3].map((time) => describeFrame(p, store.routes, store.paths, time).camera);
        const [zoom, turn, tilt] = [Math.abs(to.zoom - from.zoom), Math.abs(turnBetween(from.bearing, to.bearing)), Math.abs(to.pitch - from.pitch)];
        const rush = { zoom: isRush("zoom", zoom, seconds) ? zoom : 0, turn: isRush("turn", turn, seconds) ? turn : 0, tilt: isRush("turn", tilt, seconds) ? tilt : 0 };
        if (rush.zoom || rush.turn || rush.tilt) fast = hasteWords({ ...rush, seconds });
      }
      return { seconds, travel, pause, ends, step: Boolean(last.shot) && pause > 0, fast };
    },
    keepZooms() {
      project().video.camera.maxSpeed = 0;
      refreshForms();
      setStatus("Every leg now keeps the zoom you set (Video tab → Fast legs).", true);
      notify("look");
    },
    fitCircle(index, grown) {
      syncRun(project(), activeTeam(), index);
      const said = fitCircle(project(), activeTeam(), index, grown, activeSchedule());
      if (said) setStatus(said, true);
    },
    fitPause(index, wants) {
      syncRun(project(), activeTeam(), index);
      return fitPause(project(), activeTeam(), index, wants);
    },
    viewMode: () => project().video.view3d.mode,
    replaceShot(index) {
      const replaced = replaceShot(project(), activeTeam(), index);
      if (replaced) addStatus(`The camera now circles the stop: it replaced the camera step (${replaced}).`, true);
      return replaced;
    },
    schedule: activeSchedule,
    lengthen(index, seconds) {
      const item = { kind: "leg" as const, team: store.activeTeam, leg: index };
      settle();
      if (!setLength(project(), item, lengthOf(project(), item) + seconds)) return;
      lengths.written();
      setStatus(`The leg lasts ${lengthOf(project(), item)} s now, so the marker is as fast as without the wait.`, true);
    },
    runSeconds: (index) => runSeconds(project(), activeTeam(), activeSchedule(), index),
    legTimes: (index) => legTimes(store.activeTeam, index, "card"),
    async loadExample(kind) {
      // The demo's routes come with the app; without them (offline) they are asked for as usual.
      const paths = await import("../model/examplePaths.json").catch(() => null);
      if (paths) rememberPaths(paths.default as unknown as Record<string, LatLng[]>);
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
      selected = null;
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
      // A new team's name and marker are the first things to set.
      openTeamSettings();
      setStatus(shared ? `${team.name} starts together with ${source.name}. Add its own stops from there.` : `${team.name} added. Search places to build its route.`);
      notify("route");
    },
    remove(index) {
      const removed = removeTeam(project(), index);
      store.activeTeam = Math.max(0, Math.min(store.activeTeam, project().teams.length - 1));
      setStatus(`${removed.name} deleted.`, true);
      notify("route");
    },
    changed: (redraw) => notify(redraw ? "stops" : "look"),
    chooseImage: (team) => {
      const began = opens;
      return choosePicture((image) => {
        // (Teams keep their ids across an undo.)
        const now = opens === began ? project().teams.find(({ id }) => id === team.id) : undefined;
        if (now) Object.assign(now, { image, imageCrop: { zoom: 1, x: 0, y: 0 } });
        return now !== undefined;
      });
    },
    markerOf: (leg, team = activeTeam()) => markerSettings(project().video, leg, team),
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
      const began = opens;
      void choosePicture((image) => {
        if (opens !== began) return false;
        const [lat, lng] = editorMap.center();
        project().pictures.push({ id: newId(), lat, lng, image, label: "", size: 1, appearAt: 0 });
        setStatus("Picture added in the middle of the map. Switch on Edit to drag it into place.");
        return true;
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
  // Camera moves added or changed in the preview: the open leg shows them on return.
  document.addEventListener(MOVES_EVENT, () => { drawList(); renderSwitches(); });
  // Points scoring on or off: open legs show or hide their points; the hint follows.
  $("#points-switch").addEventListener("change", () => setTimeout(() => { renderFollow(); drawList(); }));
  const drawList = () => {
    // A selection that no longer exists (stops removed, undo) is dropped.
    if (selected && !(selected.kind === "stop" ? activeTeam().stopIds[selected.index] : activeTeam().legs[selected.index])) selected = null;
    renderItinerary(list, project(), activeTeam(), legStates(activeTeam()), actions, selected);
    onInsertChange();
    renderSummary($("#summary"), project(), activeTeam(), activeSchedule());
    renderTip($("#tip"), project(), {
      daySections() {
        const made = sectionsFromDays(project());
        notify("stops");
        setStatus(made ? `Made ${made + 1} sections from your day labels. Rename or join them in the list.` : "No section could start at those labels.", made > 0);
      },
    });
    showSelection(false);
  };
  /** After a stop got its place name from the map: the list shows it (`absorb`: one undo step with the stop). */
  // (Not "look" or "stops": the history would take the seconds that arrive with the route for a new step.)
  const renamed = () => notify("team");
  const drawTeams = () => renderTeams($("#teams"), $("#marker-settings"), project(), store.activeTeam, teamsEnabled(), teamActions);
  const drawPictures = () => renderPictures($("#pictures"), project().pictures, pictureActions);
  function drawTimeline() {
    const shown = shownProject();
    const held = lengths.held;
    renderTimeline($("#timeline"), shown, store.activeTeam, buildTimeline(shown, store.routes, store.paths), {
      select: (teamIndex, legIndex) => openInList(teamIndex, { kind: "leg", index: legIndex }),
      hold: lengths.start,
      times: (team, leg, end, from) => openTimes(from, team, leg, end),
      step: lengths.step,
      pick: pickMark,
      edit: (teamIndex, legIndex, kind, index) => editFromTimeline(teamIndex, legIndex, kind, index),
      show: showAt,
      watch: (time) => document.dispatchEvent(new CustomEvent(WATCH_EVENT, { detail: time })),
    }, held && draft() ? { item: held.where !== "bar" || isMark(held.item) || isSwitch(held.item) ? null : held.item, value: held.value, what: held.what, scale: draft()!.scale, shift: draft()!.shift } : null);
    markSegment();
  }
  /** A moment as the play head says it: seconds of the video, or the time of day on the trip clock. */
  const saysTime = (time: number) => timeOfDay(buildTimeline(project(), store.routes, store.paths), time) || videoClock(time, true);
  const seek = (time: number) => document.dispatchEvent(new CustomEvent(SEEK_EVENT, { detail: time }));
  /** Shows the moment of something picked: also outside the previewed part, which ends then. */
  const showAt = (time: number) => document.dispatchEvent(new CustomEvent(SHOW_EVENT, { detail: time }));
  /** The item of leg `leg` whose card is open (or whose field was picked), while that leg or its stop is what is open. */
  function pickedOn(leg: number): string | null {
    // A camera switch or a map look belongs to the video, not to a leg.
    const ofVideo = pickedItem(VIDEO);
    if (ofVideo) return ofVideo;
    const run = legRuns(project(), activeTeam())[leg];
    const item = pickedItem(cardKey(activeTeam(), leg));
    if (!run || !item || !selected) return null;
    // The photos belong to the stop at the leg's end.
    if (item === itemId("photos", 0)) return selected.kind === "stop" && selected.index === run.last + 1 ? item : null;
    return selected.kind === "leg" && selected.index >= run.first && selected.index <= run.last ? item : null;
  }
  const closeup = setupCloseup({
    selected() {
      if (selected?.kind === "leg") return selected.index;
      // Photos picked: their stop is open, and the close-up stays on the leg that arrives there.
      const into = selected?.kind === "stop" ? selected.index - 1 : -1;
      return into >= 0 && pickedOn(into) === itemId("photos", 0) ? into : null;
    },
    picked: pickedOn,
    pick: (leg, item, keyboard) => pickItem(leg, item, keyboard),
    open: (leg) => openInList(store.activeTeam, { kind: "leg", index: legRuns(project(), activeTeam())[leg]?.first ?? leg }),
    show: showAt,
    seek,
    held: () => lengths.held,
    press: (press, event) => lengths.press(press, event),
    nudge: (item, part, direction, fine) => (part === "place" && (isMark(item) || isSwitch(item)) ? lengths.shift(item, direction) : lengths.step(item, direction, fine)),
    times: (leg, end, from) => openTimes(from, store.activeTeam, leg, end),
  });
  /** An item in the close-up or on the map: its card, and the moment it shows. `reveal`: the map moves to its leg. */
  function pickItem(leg: number, item: LegItem, keyboard: boolean, reveal = true) {
    if (!item.pick) return;
    // The pause and the event are on the leg into the stop, the last part of a leg joined at bend points.
    const at = item.pick.kind === "pause" || item.pick.kind === "event" ? legRuns(project(), activeTeam())[leg]?.last ?? leg : leg;
    editFromTimeline(store.activeTeam, at, item.pick.kind, item.pick.index, keyboard, reveal);
    showAt(item.show);
  }
  const mapItems = setupMapItems(editorMap, {
    selected: () => (selected?.kind === "leg" ? selected.index : null),
    picked: pickedOn,
    // What was clicked is in sight already: the map stays.
    pick: (leg, item, keyboard) => pickItem(leg, item, keyboard, false),
    held: () => lengths.held,
    slide: (item, box, hand, event) => lengths.slide(item, box, hand, event),
    nudge: (item, direction) => lengths.shift(item, direction),
    written: () => lengths.written(),
    open: (item) => editFromTimeline(item.team, item.leg, item.kind, item.index, true, false),
    says: saysTime,
  });
  /** A phone's preview: the item is picked on the bar, which shows its team. */
  function pickOnPhone(team: number, leg: number, kind: string, index: number) {
    if (team !== store.activeTeam) teamActions.select(team);
    pickOnBar({ team, id: kind === "leg" ? `leg:${legRuns(project(), project().teams[team])[leg]?.first ?? leg}` : kind === "look" ? `look:${index}` : `${kind}:${legRuns(project(), project().teams[team])[leg]?.first ?? leg}:${index}` });
  }
  /** A mark on the bar: its card, and the moment the video shows it. */
  function pickMark(mark: TimelineMark, keyboard: boolean) {
    editFromTimeline(mark.team, mark.leg, mark.kind, markIndex(mark) ?? 0, keyboard);
    const items = legView(project(), buildTimeline(project(), store.routes, store.paths), store.routes, mark.team, mark.leg)?.lanes.flatMap((lane) => lane.rows.flat()) ?? [];
    showAt(items.find((item) => item.pick && itemId(item.pick.kind, item.pick.index) === markItem(mark))?.show ?? (mark.kind === "look" ? markMoment(mark) : mark.time));
  }
  // Something added at the play head shows its card.
  document.addEventListener(PICK_EVENT, (event) => {
    const { team, leg, kind, index, focus } = (event as CustomEvent<Item & { focus: boolean }>).detail;
    if (playhead.covers) return pickOnPhone(team, leg, kind, index);
    editFromTimeline(team, leg, kind, index, focus);
  });
  onPick(() => { drawPicked(); closeup.draw(); mapItems.draw(); if (project().looks.length) showLook(); });
  /** The open card's item is marked on the bar. */
  function drawPicked() {
    const run = selected?.kind === "leg" ? legRuns(project(), activeTeam())[selected.index] : null;
    markPicked($("#timeline"), run?.first ?? 0, run?.last ?? 0, pickedItem(VIDEO) ?? (run ? pickedOn(run.first) : null));
    markSwitch();
    lookMoments.mark();
  }
  /** The open leg is marked in the timeline too, and shown in the close-up. */
  function markSegment() {
    document.querySelectorAll("#timeline .timeline-row.is-active .segment").forEach((segment, i) =>
      segment.classList.toggle("is-selected", selected?.kind === "leg" && selected.index === i));
    drawPicked();
    closeup.draw();
    mapItems.draw();
  }

  // --- Lengths and timing ---

  const places = new Places();
  /** The trip clock's times need the routes: not those of the trip or the stops before a change. */
  let routed = false;
  /** The project the times are kept for: another one was opened (or came back with an undo). */
  let opened: Project | null = null;
  const timesOf = (trip: Project, paths = store.paths, routes = store.routes) => tripTimes(trip, buildTimeline(trip, routes, paths));
  const timed = () => routed || (!clockMode() && !places.waiting);
  /**
   * After any change: automatic seconds follow the distances, and camera switches and timed pictures stay at their
   * place in the trip. Not after an undo or on opening a trip, whose seconds are right as they are; a trip from photos
   * is an edit, though it says "load" too. True if any changed.
   */
  /** As the last change left it: a new value lengthens the pauses at stops with photos. */
  let photoSeconds = 0;
  function retime(change: Change): boolean {
    if (change === "geometry") routed = !routeState().waiting;
    else if (change === "load" || change === "history" || change === "route") routed = false;
    if (project() !== opened) {
      // The picked items: number for number, but not on something the undone step had added.
      const before = change === "history" ? opened : null;
      const legAt = (trip: Project | null, team: string, index: number) => trip?.teams.find((item) => item.id === team)?.legs[index];
      keepPicks((key, id) => {
        // A camera switch or a map look: the same number while there are as many of them.
        const list = id.startsWith("look") ? "lookMoments" : "switches";
        if (key === VIDEO) return before && before.video[list].length === project().video[list].length ? id : null;
        const cut = key.lastIndexOf(":");
        const [team, index] = [key.slice(0, cut), Number(key.slice(cut + 1))];
        return samePick(legAt(before, team, index), before ? legAt(project(), team, index) : undefined, id);
      });
      opened = project();
      // A drag on the trip that was open ends here.
      lengths.changed(change);
      mapItems.changed(change);
      if (clockMode()) {
        const before = openedTrip(opened);
        places.reset(() => {
          const paths = knownPaths(before);
          return timesOf(before, paths, paths.map((team) => new Route(team)));
        });
      } else places.reset(timesOf(opened));
      return false;
    }
    // The paths don't belong to the new stops yet.
    const paced = change !== "route" && change !== "load" && applyPace(project(), store.paths);
    const moved = timed() && places.follow(project(), timesOf(project()));
    // On its own (a route arrived) it joins the last undo step; after an edit it is part of that edit's step.
    if ((paced || moved) && (change === "geometry" || change === "team")) absorb();
    if (paced) drawList();
    if (moved) {
      renderFollow();
      drawPictures();
    }
    lengths.changed(change);
    mapItems.changed(change);
    return paced || moved;
  }
  const lengths = setupLengths({
    draw: drawTimeline,
    follow: (copy) => { if (timed()) places.follow(project(), timesOf(copy), copy); },
    written() {
      refreshForms();
      drawList();
      notify("look");
    },
    dropped(item, where) {
      if (isSwitch(item)) return editFromTimeline(store.activeTeam, 0, item.kind, item.index, false, false);
      if (item.kind === "wait") nextWait.seconds = project().teams[item.team].legs[item.leg].waits[item.index].seconds;
      editFromTimeline(item.team, item.leg, item.kind, item.index, false, where !== "map");
    },
  });

  const tripLength = () => (project().teams.some((team) => team.legs.length) ? buildTimeline(project(), store.routes, store.paths).duration : 0);
  const lengthHooks = {
    length: tripLength,
    endHold: () => project().video.endHold,
    fit(seconds: number) {
      if (Math.abs(seconds - tripLength()) < 0.05) return {};
      if (routeState().waiting) return { note: "The route is still being worked out. Try again in a moment." };
      const { value, nearest } = fitLength(project(), store.routes, store.paths, seconds);
      if (value === null) return { nearest };
      settle();
      if (clockMode()) project().timing.scale = value;
      else project().timing.paceFactor = value;
      refreshForms();
      notify("look");
      settle();
      setStatus(`The video is ${Math.round(tripLength() * 10) / 10} s long.`, true);
      return {};
    },
  };
  /** "Video length" in the Video tab, and at the total time while that is open. */
  const lengthField = videoLengthField(lengthHooks);
  $("#video-length").append(lengthField.element);
  let openField: typeof lengthField | null = null;
  $("#time-total").addEventListener("click", () => {
    openField = videoLengthField(lengthHooks);
    showPanel($("#time-total"), "Video length", openField.element);
  });
  function drawLength() {
    $("#video-length").hidden = !tripLength();
    lengthField.refresh();
    if (openField?.element.isConnected) openField.refresh();
    else openField = null;
  }

  /** The ring on the map: where the open team is in the video at the play head (none at the very start, where its first pin is). */
  function drawPlayhead() {
    const route = store.routes[store.activeTeam];
    const show = playhead.view === "map" && playhead.time > 0 && route && !route.isEmpty && activeTeam().legs.length > 0;
    editorMap.showPlayhead(show ? route.pointAt(buildTimeline(shownProject(), store.routes, store.paths).team(store.activeTeam, playhead.time).moment.progress) : null);
  }
  onPlayhead(drawPlayhead);
  const smooth = (): ScrollBehavior => (window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");
  /**
   * Opens what the timeline shows in the panel: the leg with the right card open and in view (a follow switch or a map look: the
   * Video tab; photos: the stop). `focus`: the keyboard goes on there; a click leaves it on the timeline or the map.
   */
  function editFromTimeline(teamIndex: number, legIndex: number, kind: string | null, index?: number, focus = true, reveal = true) {
    if (kind === "follow" || kind === "look") {
      if (index !== undefined) openCard(VIDEO, kind, index);
      showTab(2);
      const field = document.querySelectorAll<HTMLElement>(kind === "look" ? "#look-list .look-row" : "#switch-list .switch-row")[index ?? -1] ?? $(kind === "look" ? "#look-list" : "#follow-field");
      field.scrollIntoView({ behavior: smooth(), block: "center" });
      if (focus) field.querySelector<HTMLElement>("input, select")?.focus({ preventScroll: true });
      return;
    }
    const team = project().teams[teamIndex];
    if (!team) return;
    const place = kind ? PLACES[kind] : undefined;
    if (teamIndex !== store.activeTeam) teamActions.select(teamIndex);
    // The pause and the event sit on the glance card: no drawer over them. The rest opens its tab.
    if (place?.tab) openLegSettings(team.id, legIndex, place.tab);
    else if (place) closeLegSettings();
    // A move, a detour or a wait: its own card opens. The other fields are only marked on the timeline.
    if (place?.item && index !== undefined) openCard(cardKey(team, legIndex), place.item, index);
    const run = legRuns(project(), team)[legIndex];
    openInList(teamIndex, kind === "photos" ? { kind: "stop", index: (run?.last ?? legIndex) + 1 } : { kind: "leg", index: legIndex }, reveal);
    const group = place ? list.querySelector<HTMLElement>(`.is-open ${place.field}`) : null;
    const target = group?.querySelector<HTMLElement>("details[open]") ?? group;
    if (!target) return;
    for (let node: HTMLElement | null = target; node && node !== list; node = node.parentElement) if (node instanceof HTMLDetailsElement) node.open = true;
    requestAnimationFrame(() => {
      target.scrollIntoView({ behavior: smooth(), block: "center" });
      if (focus) (target.matches("details") ? target.querySelector("summary") : target.querySelector<HTMLElement>("input, select, button"))?.focus({ preventScroll: true });
    });
  }
  const drawRoute = () => editorMap.setData({
    route: routeData(project(), store.routes, null, "show", project().teams.length > 1 ? store.activeTeam : null,
      selected?.kind === "leg" && activeTeam().legs[selected.index] ? legKey(activeTeam(), selected.index) : null),
  });
  /** The open leg, if it has its own angle in free 3D: the map shows and edits that angle. */
  function angleLeg() {
    if (!isFree(project().video) || selected?.kind !== "leg") return null;
    const leg = activeTeam().legs[selected.index];
    return leg?.angle ? leg : null;
  }
  /** Puts the editor map at the angle of what is being edited. */
  function showEditorAngle() {
    const video = project().video;
    const own = angleLeg()?.angle;
    const { pitch, bearing } = own ? { pitch: own.pitch, bearing: typeof own.bearing === "number" ? own.bearing : video.view3d.bearing } : cameraAngle(video);
    editorMap.showAngle(video.view3d.mode, pitch, bearing);
  }
  const applyLook = () => {
    showLook();
    showEditorAngle();
    drawRoute();
  };
  /** The map shows the look that is being edited: the Map style tab's, in the Video tab the picked moment's, else the open leg's; else the video's. */
  const showLook = () => {
    const { looks, theme, video } = project();
    const leg = selected?.kind === "leg" ? activeTeam().legs[selected.index] : undefined;
    const picked = /^look:(\d+)$/.exec(pickedItem(VIDEO) ?? "");
    const { tab } = document.body.dataset;
    const moment = tab === "video" && picked && video.lookMoments[Number(picked[1])];
    const look = tab === "style" ? style.editedLook() : lookById(project(), (moment ? moment.look : leg?.look) ?? null);
    editorMap.setLook((looks.length && look ? look : { theme }).theme, video, theme);
  };
  for (const event of ["tabchange", LOOK_EVENT]) window.addEventListener(event, showLook);
  // --- Selection: the open stop or leg, highlighted on the map ---

  let selected: Selection = null;
  let shownSelection = "";

  /** Highlights the selection on the map; `reveal` also moves the map to it if it's out of view. */
  function showSelection(reveal: boolean) {
    const team = activeTeam();
    const key = JSON.stringify([team.id, selected]);
    const stops = teamStops(project(), team);
    editorMap.selectStop(selected?.kind === "stop" ? team.stopIds[selected.index] ?? null : null, reveal);
    showEditorAngle();
    if (project().looks.length) showLook();
    markSegment();
    if (key !== shownSelection) {
      shownSelection = key;
      drawRoute();
    }
    if (reveal && selected?.kind === "leg") {
      const ends = [stops[selected.index], stops[selected.index + 1]].filter(Boolean).map((stop) => [stop.lat, stop.lng] as [number, number]);
      editorMap.reveal(ends);
    }
  }

  /** Opens a stop or leg in the list (from the map, the timeline or a shortcut) and scrolls to it. */
  function openInList(teamIndex: number, selection: Selection, reveal = true) {
    showRouteTab();
    ensureSheet("half");
    if (teamIndex !== store.activeTeam) teamActions.select(teamIndex);
    selected = selection;
    forgetCard(VIDEO);
    if (selection?.kind === "leg") markTip("open-leg");
    drawList();
    showSelection(reveal);
    list.querySelector(".is-open")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  function selectOnMap(target: MapTarget | null) {
    if (!target) {
      forgetCard(VIDEO);
      if (!selected) return;
      selected = null;
      drawList();
      return;
    }
    if (target.kind === "leg") return openInList(target.teamIndex, { kind: "leg", index: target.legIndex });
    const teamIndex = target.teamIndex ?? store.activeTeam;
    const index = project().teams[teamIndex]?.stopIds.indexOf(target.stopId) ?? -1;
    if (index >= 0) openInList(teamIndex, { kind: "stop", index });
  }

  /** "Wait here" and "Camera move here" on a route line, with the rules of *Add at …*; or what is there already, or why not. */
  function momentItems({ teamIndex, legIndex, lines = [] }: Extract<MapTarget, { kind: "leg" }>, lat: number, lng: number): MenuItem[] {
    // The same stretch can be travelled twice, or by another team too, whose line is then the one that was hit: the
    // open leg comes first, then the open team.
    const key = legKey(project().teams[teamIndex], legIndex);
    const keys = new Set([key, ...lines.map((line) => legKey(project().teams[line.teamIndex], line.legIndex))]);
    const run = selected?.kind === "leg" ? legRuns(project(), activeTeam())[selected.index] : null;
    const open = run ? activeTeam().legs.findIndex((_, i) => i >= run.first && i <= run.last && keys.has(legKey(activeTeam(), i))) : -1;
    const mine = open >= 0 ? open : activeTeam().legs.findIndex((_, i) => legKey(activeTeam(), i) === key);
    const [t, index] = mine >= 0 ? [store.activeTeam, mine] : [teamIndex, legIndex];
    const timeline = buildTimeline(project(), store.routes, store.paths);
    const route = store.routes[t];
    const way = wayOn(project(), timeline, route, t, index);
    if (!way) return [];
    const [from, to] = [route.legStarts[index], route.legStarts[index + 1]];
    const zoom = editorMap.map.getZoom();
    let spot = route.nearest([lat, lng], null, zoom, from, to);
    // Up and down the same way: the pass the play head is on, while it is on the open leg.
    if (open >= 0) {
      const { legIndex: on, progress } = timeline.team(t, playhead.time).moment;
      const near = on === index ? route.nearest([lat, lng], progress, zoom, from, to) : spot;
      const [a, b] = [spot, near].map((at) => editorMap.map.project([...route.pointAt(at)].reverse() as [number, number]));
      if (Math.hypot(a.x - b.x, a.y - b.y) <= 10) spot = near;
    }
    const first = legRuns(project(), project().teams[t])[index].first;
    const time = timeAtSpot(project(), timeline, way, t, first, spot);
    const now: Now = { at: time, part: null, time, view: null, team: t };
    const [wait, move] = [waitOffer(now), moveOffer(now)];
    const show = (item: Item) => {
      showAt(item.time);
      editFromTimeline(item.team, item.leg, item.kind, item.index, false, false);
      if (item.note) setStatus(item.note, true);
    };
    const add = (offer: Add, label: string, detail: string): MenuItem => ({ icon: icon(offer.icon, 18), label, detail, action: () => { markTip("map-menu"); const item = offer.run(); if (item) show(item); } });
    const at = `${Math.round(way.wayAt(spot) * 100)}\u00a0% · ${saysTime(time)}`;
    const items = [
      ...wait.adds.map((offer) => add(offer, "Wait here", `${offer.label.replace("Wait ", "")} at ${at}`)),
      ...move.adds.map((offer) => add(offer, "Camera move here", at)),
    ];
    const there = (label: string, kind: "wait" | "move", k: number) => items.push({ icon: icon(kind === "wait" ? "hourglass_empty" : "videocam", 18), label: `${label} ${k + 1}`, detail: "Here already: open its card", action: () => show({ team: t, leg: first, kind, index: k, time }) });
    if (wait.spot && wait.spot.inWait !== null) there("Wait", "wait", wait.spot.inWait);
    if (move.spot?.key) there("Camera move", "move", project().teams[t].legs[first].keys.indexOf(move.spot.key));
    const share = (spot - from) / Math.max(1e-9, to - from);
    const noStop = project().teams[t].legs[index].track ? noTrackStop(t, index, share) : "";
    if (noStop === null) items.unshift({
      icon: icon("place", 18), label: "Make a stop here", detail: `Cuts the track in two at ${at}`,
      action: () => { markTip("map-menu"); const made = makeTrackStop(t, index, share); if (made) { showAt(made.time); openInList(t, { kind: "leg", index }, false); } },
    });
    const why = [noStop, reasons(now, move, wait, { adds: [] })].filter(Boolean).join(" ");
    if (why) items.push({ label: "", detail: why, icon: icon("info", 16) });
    return items;
  }

  /** Right-click or long-press on the map: what can go there. */
  function mapMenu(lat: number, lng: number, screen: { x: number; y: number }, near: MapTarget | null) {
    const team = activeTeam();
    const count = team.stopIds.length;
    const nameAt = (index: number | null) => (index === null ? "" : stopById(project(), team.stopIds[index])?.name ?? "");
    const here = () => { fitNext = false; markTip("map-menu"); };
    const items: (MenuItem | null)[] = [];
    if (near?.kind === "stop") {
      const owner = near.teamIndex ?? store.activeTeam;
      const index = team.stopIds.indexOf(near.stopId);
      const name = stopById(project(), near.stopId)?.name ?? "Stop";
      if (index >= 0) {
        items.push({ icon: "✎", label: `Open ${name}`, action: () => openInList(store.activeTeam, { kind: "stop", index }) });
        items.push({ icon: icon("delete", 18), label: `Remove ${name}`, danger: true, action: () => actions.removeStop(index) });
      } else if (owner !== store.activeTeam) {
        items.push({ icon: "⇄", label: `Send ${team.name} here too`, detail: `${name} becomes ${team.name}'s next stop`, action: () => joinStop(near.stopId) });
      }
    } else {
      const where = insertAfter !== null && insertAfter < count - 1 ? `after ${nameAt(insertAfter)}` : count ? "at the end of the route" : "as the first stop";
      items.push({ icon: "＋", label: "Add a stop here", detail: where, action: () => { here(); addStopHere(lat, lng, undefined, renamed); } });
      if (selected?.kind === "stop" && selected.index < count - 1 && selected.index !== insertAfter) {
        const after = selected.index;
        items.push({ icon: "↳", label: `Add after ${nameAt(after)}`, action: () => { here(); addStopHere(lat, lng, after, renamed); } });
      }
      if (near?.kind === "leg") {
        // (A GPX leg follows its track: it can get a stop there, below, but no bend.)
        if (project().teams[near.teamIndex].legs[near.legIndex].mode !== "gpx") items.push({ icon: "○", label: "Bend the route here", detail: "The route passes this point; no stop, no pause", action: () => { here(); insertStop(near.teamIndex, near.legIndex, lat, lng); } });
        items.push(...momentItems(near, lat, lng));
      }
    }
    if (!items.length) return;
    showMenu(screen, items.filter(Boolean) as MenuItem[], near?.kind === "leg" ? "On the route" : "On the map");
  }

  // --- Trip check ---

  const checkButton = $<HTMLButtonElement>("#trip-check");
  let issues: Issue[] = [];
  function drawCheck() {
    const duration = store.routes.length ? buildTimeline(project(), store.routes, store.paths).duration : 0;
    issues = checkTrip(project(), (t) => legStates(project().teams[t]).failed, schedules(), duration);
    const warnings = issues.filter((issue) => issue.level === "warn").length;
    checkButton.hidden = !issues.length || !project().teams.some((team) => team.legs.length);
    checkButton.classList.toggle("is-warn", warnings > 0);
    checkButton.textContent = warnings ? `⚠ ${warnings}` : `ⓘ ${issues.length}`;
    checkButton.setAttribute("aria-label", `Trip check: ${issues.length} thing${issues.length === 1 ? "" : "s"} to look at`);
  }
  checkButton.addEventListener("click", () => {
    showMenu(checkButton, issues.map((issue) => ({
      icon: issue.level === "warn" ? "⚠" : "ⓘ",
      label: issue.text,
      action: issue.target ? () => {
        const target = issue.target!;
        if (target.kind === "video") {
          showTab(2);
          ensureSheet("half");
        } else openInList(target.team, { kind: target.kind, index: target.index });
      } : undefined,
    })), "Before you export");
  });

  // --- Video frame on the map (video tab) ---

  const frame = $("#frame-guide");
  const frameBox = $("#frame-box");
  const cameraSection = $<HTMLDetailsElement>("#camera-section");
  /** Marker far off the middle plus look-ahead: the camera can run the marker out of the frame. Say so. */
  function drawEdgeWarning() {
    const { camera, aspect, traveler } = project().video;
    const sides = camera.mode === "follow" || project().teams.some((team) => team.legs.some((leg) => leg.camera === "follow")) ? markerLeaves(camera, aspect, traveler.size) : [];
    const warning = $("#camera-edge-warning");
    warning.hidden = !sides.length;
    if (sides.length) {
      const list = sides.length > 1 ? `${sides.slice(0, -1).join(", ")} or ${sides.at(-1)}` : sides[0];
      warning.textContent = `In ${aspect}, the marker can slip out of the frame at the ${list} edge when the camera looks ahead of it. Move the marker towards the middle or look less far ahead.`;
    }
    return sides;
  }
  /**
   * Where the frame guide's box is (viewport pixels), worked out from the map stage and the
   * guide's margins in CSS, so it needs neither the guide to be shown nor any DOM change.
   */
  function guideBox() {
    const [w, h] = project().video.aspect.split(":").map(Number);
    const stage = $(".map-stage").getBoundingClientRect();
    const style = getComputedStyle(frame);
    const margin = (side: "top" | "right" | "bottom" | "left") => parseFloat(style[side]) || 0;
    const width = stage.width - margin("left") - margin("right");
    const height = stage.height - margin("top") - margin("bottom");
    const scale = Math.min(width / w, height / h);
    const boxWidth = Math.max(0, Math.floor(w * scale));
    const boxHeight = Math.max(0, Math.floor(h * scale));
    return { w, scale, width: boxWidth, height: boxHeight,
      left: stage.left + margin("left") + (width - boxWidth) / 2, top: stage.top + margin("top") + (height - boxHeight) / 2 };
  }
  function sizeFrame() {
    const box = guideBox();
    frameBox.style.width = `${box.width}px`;
    frameBox.style.height = `${box.height}px`;
    return box;
  }
  function drawFrame() {
    const sides = drawEdgeWarning();
    const visible = document.body.dataset.tab === "video" && project().teams.some((team) => team.stopIds.length);
    frame.hidden = !visible;
    drawStartView();
    if (!visible) return;
    const { w, scale } = sizeFrame();
    $("#frame-label").textContent = `Video frame · ${project().video.aspect}`;
    // While the camera settings are open: where a following camera keeps the marker, and the
    // circle it may lead it by (look ahead), so the sliders show what they do at once.
    const camera = project().video.camera;
    const marker = $("#frame-marker");
    marker.hidden = !(cameraSection.open && camera.mode === "follow");
    if (marker.hidden) return;
    marker.style.left = `${(0.5 + camera.offsetX) * 100}%`;
    marker.style.top = `${(0.5 + camera.offsetY) * 100}%`;
    const ahead = $("#frame-ahead");
    const diameter = 2 * camera.lookAhead * Math.floor(w * scale);
    ahead.hidden = diameter < 4;
    ahead.style.width = ahead.style.height = `${diameter}px`;
    ahead.classList.toggle("is-out", sides.length > 0);
    $("#frame-marker-label").textContent = sides.length ? "marker · can leave the frame" : camera.lookAhead ? "marker · looks ahead" : "marker";
  }
  cameraSection.addEventListener("toggle", drawFrame);
  window.addEventListener("tabchange", drawFrame);
  new ResizeObserver(drawFrame).observe($(".map-stage"));

  setupShortcuts({
    step(direction) {
      // With a leg's settings drawer open, J and K go from leg to leg and keep it open.
      const drawer = Boolean(list.querySelector(".is-open .leg-drawer:not([hidden])"));
      const items = Array.from(list.querySelectorAll<HTMLElement>(":scope > [data-kind]")).filter((item) => !item.hidden && (!drawer || item.dataset.kind === "leg"));
      if (!items.length) return;
      const now = items.findIndex((item) => item.classList.contains("is-open"));
      const next = items[now < 0 ? (direction > 0 ? 0 : items.length - 1) : Math.max(0, Math.min(items.length - 1, now + direction))];
      if (drawer) openLegSettings(activeTeam().id, Number(next.dataset.index));
      openInList(store.activeTeam, { kind: next.dataset.kind as "stop" | "leg", index: Number(next.dataset.index) });
      next.querySelector<HTMLElement>(".stop-badge, .leg-summary")?.focus();
    },
    section(direction) {
      const heads = Array.from(list.querySelectorAll<HTMLElement>(".section-head"));
      if (!heads.length) return;
      const now = heads.findIndex((head) => head.contains(document.activeElement));
      const next = heads[now < 0 ? (direction > 0 ? 0 : heads.length - 1) : Math.max(0, Math.min(heads.length - 1, now + direction))];
      const button = next.querySelector<HTMLElement>(".section-fold");
      button?.focus();
      button?.scrollIntoView({ block: "nearest" });
    },
    removeSelected() {
      if (selected?.kind === "stop") actions.removeStop(selected.index);
    },
    clearSelection() {
      if (!selected) return;
      selected = null;
      drawList();
    },
    showTab,
    focusSearch: actions.focusSearch,
  });

  const drawEverything = () => {
    drawTeams();
    drawList();
    drawPictures();
    drawTimeline();
    renderFollow();
    editorMap.setMarkers(project(), store.activeTeam);
    showSelection(false);
    drawCheck();
    drawFrame();
  };

  // A flag marker's picture arrives a moment after it is typed: show it everywhere.
  onFlagReady(() => notify("team"));
  // Each team's runs as last seen: camera stops follow their run when a bend point is shown or hidden.
  const runsSeen = new Map<string, { first: number; last: number }[]>();
  onChange((change) => {
    if (change === "load") opens += 1;
    // A leg into a bend point has no pause or camera step of its own (they belong to the end of the leg).
    if (change === "route" || change === "stops" || change === "load") tidyRuns(project());
    // Part cuts and section names follow the stops: not on a bend point (it would split a joined leg), none on a stop that is gone.
    if (change === "route" || change === "stops" || change === "load") {
      const said = tidyMessage(tidySections(project()));
      if (said) addStatus(said, change !== "load");
    }
    if (change === "stops" || change === "route") {
      const dropped = project().teams.reduce((sum, team) => sum + reconcileStops(project(), team, runsSeen.get(team.id) ?? []), 0);
      if (dropped) addStatus(`The joined leg had more than ${MAX_CAMERA_STOPS} camera detours: ${dropped} ${dropped === 1 ? "was" : "were"} removed.`, true);
    }
    // Photos that stay longer need longer pauses.
    if (change === "look" && project().video.photoSeconds !== photoSeconds) {
      for (const stop of project().stops) if (stop.photos.length) fitPhotos(project(), stop.id);
      refreshForms();
    }
    photoSeconds = project().video.photoSeconds;
    if (change === "stops" || change === "route" || change === "look") {
      const intro = project().video.intro;
      const settled = settlePauses(project());
      if (settled) addStatus(settled, true);
      if (project().video.intro !== intro) refreshForms();
    }
    if (change !== "geometry" && change !== "notes") for (const team of project().teams) runsSeen.set(team.id, legRuns(project(), team).map((run) => ({ ...run })));
    const retimed = change !== "notes" && retime(change);
    if (change !== "geometry" && change !== "notes") { renderVideoSummaries(project(), photosEnabled()); drawStartView(); endLook.refresh(); lookMoments.draw(); $("#end-look").hidden = !endingSeconds(project()); }
    if (change !== "geometry" && change !== "notes" && change !== "load" && change !== "history") style.sync();
    switch (change) {
      case "load":
        fitNext = true;
        selected = null;
        style.forget();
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
        drawCheck();
        break;
      case "look":
        applyLook();
        renderFollow();
        drawTimeline();
        renderSummary($("#summary"), project(), activeTeam(), activeSchedule());
        updateLegTimes(list, activeTeam().legs, activeSchedule());
        updateSectionInfos(list, project(), activeTeam(), actions);
        // The closed rows' pills (pause, detours, moves, waits, points) follow the change in place.
        updateLegNotes(list, activeTeam().legs, legStates(activeTeam()));
        $("#clock-settings").hidden = !clockMode();
        $("#pace-section").hidden = clockMode();
        drawCheck();
        drawFrame();
        // Open legs' notes (camera stops, waits, "Moves on") follow Pause, Duration, the ending ...
        refreshOpenLegs();
        break;
      case "geometry": {
        drawRoute();
        // Estimated times depend on the routed distances.
        if (retimed || clockMode()) {
          drawTimeline();
          // The times of day beside them, too.
          drawSwitchTimes();
          lookMoments.draw();
          style.sync();
          renderSummary($("#summary"), project(), activeTeam(), activeSchedule());
          updateLegTimes(list, activeTeam().legs, activeSchedule());
        }
        drawCheck();
        refreshOpenLegs();
        const points = allRoutePoints();
        if (fitNext && points.length) {
          editorMap.fit(points);
          fitNext = false;
        }
        break;
      }
    }
    if (change !== "notes") { drawPlayhead(); drawLength(); mapItems.draw(); refreshTimesPanel(); }
  });
}
