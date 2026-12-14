(function () {
  "use strict";

  const MAX_STOPS = 50;
  const MAX_ROUTED_STOPS = 25;
  const MAX_GPX_POINTS = 10000;
  const MAX_GPX_BYTES = 5 * 1024 * 1024;
  const MAX_SETTINGS_BYTES = 5 * 1024 * 1024;
  const stops = [];
  let map;
  let routeLines = [];
  let routeMarkers = [];
  let movingMarker;
  let routeCoordinates = [];
  let importedTrack = null;
  let routeRequest = 0;
  let mapEditMode = false;
  let timelinePlayhead;
  let currentRouteProgress = 0;
  let animationFrame = 0;
  let previewRequest = 0;
  let previewPreparing = false;
  let lastSearchAt = 0;
  let previousRecorder;
  let cachedRoute = null;
  let cachedSegments = [];
  let cachedRouteLength = 0;
  let cachedCumulativeLengths = [];
  let cachedStopFractions = null;
  let draggedStopId = null;
  const cameraPlan = new Map();
  const exportTileCache = new Map();
  const globeTextureCache = new Map();
  const loadedGlobeTextures = new Map();
  let globeRenderCanvas = null;
  let terrainLayer;
  let streetLayer;

  const elements = {
    searchForm: document.querySelector("#search-form"),
    searchInput: document.querySelector("#place-search"),
    mode: document.querySelector("#stop-mode"),
    label: document.querySelector("#stop-label"),
    timelineControl: document.querySelector("#timeline-control"),
    stopList: document.querySelector("#stop-list"),
    stopCount: document.querySelector("#stop-count"),
    routeStatus: document.querySelector("#route-status"),
    editMapButton: document.querySelector("#edit-map-button"),
    routeMode: document.querySelector("#route-mode"),
    routeModeHint: document.querySelector("#route-mode-hint"),
    gpxInput: document.querySelector("#gpx-file"),
    resolution: document.querySelector("#resolution"),
    duration: document.querySelector("#duration"),
    mapView: document.querySelector("#map-view"),
    fullScreenExport: document.querySelector("#full-screen-export"),
    showExportHeadline: document.querySelector("#show-export-headline"),
    exportHeadline: document.querySelector("#export-headline"),
    showExportSubtitle: document.querySelector("#show-export-subtitle"),
    exportSubtitle: document.querySelector("#export-subtitle"),
    showExportStopLabels: document.querySelector("#show-export-stop-labels"),
    followStopMarkers: document.querySelector("#follow-stop-markers"),
    showFollowMarker: document.querySelector("#show-follow-marker"),
    followMarkerIcon: document.querySelector("#follow-marker-icon"),
    followMarkerColor: document.querySelector("#follow-marker-color"),
    followMarkerSize: document.querySelector("#follow-marker-size"),
    followMarkerSizeValue: document.querySelector("#follow-marker-size-value"),
    exportSettingsButton: document.querySelector("#export-settings-button"),
    importSettingsButton: document.querySelector("#import-settings-button"),
    shareSettingsButton: document.querySelector("#share-settings-button"),
    settingsInput: document.querySelector("#settings-file"),
    settingsStatus: document.querySelector("#settings-status"),
    previewButton: document.querySelector("#preview-button"),
    exportButton: document.querySelector("#export-button"),
    exportStatus: document.querySelector("#export-status"),
    fitButton: document.querySelector("#fit-button"),
    terrainToggle: document.querySelector("#terrain-toggle"),
    mapTitle: document.querySelector("#map-title"),
    mapAttribution: document.querySelector("#map-attribution"),
    emptyMap: document.querySelector("#map-empty"),
    previewStage: document.querySelector("#preview-stage"),
    previewCanvas: document.querySelector("#preview-canvas"),
    canvas: document.querySelector("#export-canvas")
  };

  function setRouteMessage(message) {
    elements.routeStatus.textContent = message;
  }

  function setMapAttribution(terrain) {
    const dataLink = document.createElement("a");
    dataLink.href = "https://www.openstreetmap.org/copyright";
    dataLink.target = "_blank";
    dataLink.rel = "noreferrer";
    dataLink.textContent = "OpenStreetMap contributors";
    elements.mapAttribution.replaceChildren("Map data © ", dataLink);
    if (terrain) {
      const styleLink = document.createElement("a");
      styleLink.href = "https://opentopomap.org";
      styleLink.target = "_blank";
      styleLink.rel = "noreferrer";
      styleLink.textContent = "OpenTopoMap";
      elements.mapAttribution.append(", SRTM | Map style © ", styleLink, " (CC-BY-SA)");
    }
  }

  function makeMarkerIcon(emoji, isMoving, color = "#a9ecce", size = 38) {
    const marker = document.createElement("span");
    marker.textContent = emoji;
    marker.style.setProperty("--marker-color", color);
    marker.style.setProperty("--marker-size", `${size}px`);
    return L.divIcon({
      className: isMoving ? "moving-route-marker" : "route-stop-marker",
      html: marker,
      iconSize: isMoving ? [size, size] : [30, 30],
      iconAnchor: isMoving ? [size / 2, size / 2] : [15, 15]
    });
  }

  function initMap() {
    if (!window.L) {
      setRouteMessage("The map library did not load. Check your connection and refresh.");
      return;
    }
    if (animationFrame) stopPreview();

    map = L.map("map", { zoomControl: false, preferCanvas: true, fadeAnimation: false }).setView([25, 0], 2);
    streetLayer = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      keepBuffer: 6,
      updateWhenIdle: false,
      updateWhenZooming: false,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
    }).addTo(map);
    terrainLayer = L.tileLayer("https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", {
      maxZoom: 17,
      keepBuffer: 6,
      updateWhenIdle: false,
      updateWhenZooming: false,
      attribution: 'Map data: &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, SRTM | Map style: &copy; <a href="https://opentopomap.org">OpenTopoMap</a>'
    });
    L.control.zoom({ position: "bottomright" }).addTo(map);
    map.whenReady(() => requestAnimationFrame(() => map.invalidateSize({ pan: false })));
    window.addEventListener("resize", () => map.invalidateSize({ pan: false }));
    const mapContainer = map.getContainer();
    mapContainer.addEventListener("keydown", (event) => {
      if (!mapEditMode || event.target !== mapContainer || event.key !== "Enter") return;
      event.preventDefault();
      const center = map.getCenter();
      addStop({ name: `Map point ${stops.length + 1}`, lat: center.lat, lng: center.lng, icon: "📍" }, true);
    });
    map.on("click", (event) => {
      if (!mapEditMode) return;
      const { lat, lng } = event.latlng;
      if (!validPoint(lat, lng)) return;
      addStop({ name: `Map point ${stops.length + 1}`, lat, lng, icon: "📍" }, true);
      setRouteMessage("Map point added to the route.");
    });
  }

  function setMapEditMode(enabled) {
    mapEditMode = enabled;
    elements.editMapButton.setAttribute("aria-pressed", String(enabled));
    elements.editMapButton.innerHTML = enabled
      ? '<span aria-hidden="true">✓</span> Done editing'
      : '<span aria-hidden="true">✎</span> Edit route';
    if (map) {
      map.getContainer().classList.toggle("route-editing", enabled);
      routeMarkers.forEach((marker) => {
        if (marker.dragging) marker.dragging[enabled ? "enable" : "disable"]();
      });
    }
    setRouteMessage(enabled
      ? "Edit mode: drag stops or click the map to add route points."
      : "Route editing finished.");
  }

  function renderStops() {
    cachedStopFractions = null;
    elements.stopList.replaceChildren();
    stops.forEach((stop, index) => {
      const item = document.createElement("li");
      item.className = "stop-item";
      item.dataset.stopId = stop.id;

      const dragHandle = document.createElement("button");
      dragHandle.type = "button";
      dragHandle.className = "stop-drag";
      dragHandle.textContent = "⠿";
      dragHandle.draggable = true;
      dragHandle.setAttribute("aria-label", `Drag to reorder ${stop.name}`);
      dragHandle.title = "Drag to reorder";
      dragHandle.addEventListener("dragstart", (event) => {
        draggedStopId = stop.id;
        item.classList.add("dragging");
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", stop.id);
      });
      dragHandle.addEventListener("dragend", () => {
        draggedStopId = null;
        item.classList.remove("dragging");
        elements.stopList.querySelectorAll(".drag-over").forEach((row) => row.classList.remove("drag-over"));
      });
      item.addEventListener("dragover", (event) => {
        if (!draggedStopId || draggedStopId === stop.id) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        item.classList.add("drag-over");
      });
      item.addEventListener("dragleave", (event) => {
        if (!item.contains(event.relatedTarget)) item.classList.remove("drag-over");
      });
      item.addEventListener("drop", (event) => {
        event.preventDefault();
        item.classList.remove("drag-over");
        const sourceId = event.dataTransfer.getData("text/plain") || draggedStopId;
        const sourceIndex = stops.findIndex((entry) => entry.id === sourceId);
        const targetIndex = stops.findIndex((entry) => entry.id === stop.id);
        if (sourceIndex === -1 || targetIndex === -1 || sourceIndex === targetIndex) return;
        const rowBounds = item.getBoundingClientRect();
        const insertAfter = event.clientY > rowBounds.top + rowBounds.height / 2;
        let insertionIndex = targetIndex + (insertAfter ? 1 : 0);
        if (sourceIndex < insertionIndex) insertionIndex -= 1;
        moveStop(sourceIndex, insertionIndex);
      });

      const marker = document.createElement("span");
      marker.className = "stop-marker";
      marker.textContent = stop.icon;
      marker.setAttribute("aria-hidden", "true");
      marker.style.backgroundColor = stop.color || "#a9ecce";

      const description = document.createElement("div");
      const name = document.createElement("div");
      name.className = "stop-name";
      name.textContent = `${String(index + 1).padStart(2, "0")}  ${stop.name}`;
      const coordinates = document.createElement("div");
      coordinates.className = "stop-coordinates";
      coordinates.textContent = stop.label
        ? `${stop.label} · ${stop.lat.toFixed(3)}, ${stop.lng.toFixed(3)}`
        : `${stop.lat.toFixed(3)}, ${stop.lng.toFixed(3)}`;
      description.append(name, coordinates);

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "remove-stop";
      remove.textContent = "×";
      remove.setAttribute("aria-label", `Remove ${stop.name}`);
      remove.addEventListener("click", () => removeStop(stop.id));

      const edit = document.createElement("details");
      edit.className = "stop-edit";
      const editSummary = document.createElement("summary");
      editSummary.textContent = index < stops.length - 1 ? "Waypoint & section settings" : "Waypoint details";
      const editFields = document.createElement("form");
      editFields.className = "stop-edit-fields";
      const labelInput = document.createElement("input");
      labelInput.type = "text";
      labelInput.maxLength = 40;
      labelInput.value = stop.label;
      labelInput.placeholder = "Label";
      labelInput.setAttribute("aria-label", `Label for ${stop.name}`);
      const iconInput = document.createElement("input");
      iconInput.type = "text";
      iconInput.maxLength = 8;
      iconInput.value = stop.icon;
      iconInput.setAttribute("aria-label", `Marker icon for ${stop.name}`);
      const colorInput = document.createElement("input");
      colorInput.type = "color";
      colorInput.value = stop.color || "#a9ecce";
      colorInput.setAttribute("aria-label", `Marker color for ${stop.name}`);
      const save = document.createElement("button");
      save.type = "submit";
      save.textContent = "Save";
      editFields.append(labelInput, iconInput, colorInput, save);
      editFields.addEventListener("submit", (event) => {
        event.preventDefault();
        stop.label = labelInput.value.trim();
        stop.icon = iconInput.value.trim() || "📍";
        stop.color = colorInput.value;
        const markerLayer = routeMarkers[index];
        if (markerLayer) {
          markerLayer.setIcon(makeMarkerIcon(stop.icon, false, stop.color));
          const tooltip = document.createElement("span");
          tooltip.textContent = stop.label ? `${stop.name} · ${stop.label}` : stop.name;
          markerLayer.setTooltipContent(tooltip);
        }
        renderStops();
      });
      const reorder = document.createElement("div");
      reorder.className = "stop-reorder";
      const moveUp = document.createElement("button");
      moveUp.type = "button";
      moveUp.textContent = "Move up";
      moveUp.setAttribute("aria-label", `Move ${stop.name} up`);
      moveUp.disabled = index === 0;
      moveUp.addEventListener("click", () => moveStop(index, index - 1));
      const moveDown = document.createElement("button");
      moveDown.type = "button";
      moveDown.textContent = "Move down";
      moveDown.setAttribute("aria-label", `Move ${stop.name} down`);
      moveDown.disabled = index === stops.length - 1;
      moveDown.addEventListener("click", () => moveStop(index, index + 1));
      reorder.append(moveUp, moveDown);

      const cameraSettings = document.createElement("div");
      cameraSettings.className = "stop-camera";
      edit.append(editSummary, editFields, cameraSettings);
      item.append(dragHandle, marker, description, remove, edit, reorder);
      elements.stopList.append(item);
    });

    elements.stopCount.textContent = `${stops.length} ${stops.length === 1 ? "stop" : "stops"}`;
    elements.previewButton.disabled = routeCoordinates.length < 2;
    elements.exportButton.disabled = routeCoordinates.length < 2;
    elements.fitButton.disabled = routeCoordinates.length === 0;
    const hasStops = stops.length > 0;
    elements.emptyMap.classList.toggle("hidden", hasStops);
    elements.emptyMap.setAttribute("aria-hidden", String(hasStops));
    elements.mapTitle.textContent = stops.length > 1
      ? `${stops[0].name}  →  ${stops[stops.length - 1].name}`.toUpperCase()
      : stops.length === 1 ? stops[0].name.toUpperCase() : "ROUTE PREVIEW";
    renderCameraSegments();
    renderTimeline();
  }

  function cameraKey(from, to) {
    return [from.id, to.id].sort().join("|");
  }

  function renderCameraSegments() {
    for (let i = 0; i < stops.length - 1; i += 1) {
      const from = stops[i];
      const to = stops[i + 1];
      const stopItem = elements.stopList.children[i];
      if (!stopItem) continue;
      const cameraSettings = stopItem.querySelector(".stop-camera");
      cameraSettings.replaceChildren();
      const key = cameraKey(from, to);
      if (!cameraPlan.has(key)) {
        cameraPlan.set(key, {
          mode: "follow",
          place: "",
          lat: null,
          lng: null,
          duration: Number(elements.duration.value) || 15,
          defaultDuration: true,
          zoom: 4,
          easing: "ease",
          freezeMode: "none",
          freezeDuration: 2,
          color: "#e89562",
          lineStyle: "solid",
          weight: 4
        });
      }
      const settings = cameraPlan.get(key);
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
      durationInput.value = String(settings.duration || Number(elements.duration.value) || 15);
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
        const duration = Math.max(1, Math.min(60, Number(durationInput.value) || Number(elements.duration.value) || 15));
        settings.duration = duration;
        settings.defaultDuration = false;
        durationInput.value = String(duration);
        renderTimeline();
      });
      zoomInput.addEventListener("input", () => {
        settings.zoom = Number(zoomInput.value);
        zoomOutput.value = zoomInput.value;
        zoomOutput.textContent = `Zoom ${zoomInput.value}`;
        previewCameraSection(i, settings.zoom);
      });
      easing.addEventListener("change", () => {
        settings.easing = easing.value;
        renderTimeline();
      });
      freeze.addEventListener("change", () => {
        settings.freezeMode = freeze.value;
        freezeDuration.hidden = settings.freezeMode !== "hold";
        renderTimeline();
      });
      freezeDurationInput.addEventListener("change", () => {
        settings.freezeDuration = Math.max(0, Math.min(30, Number(freezeDurationInput.value) || 0));
        freezeDurationInput.value = String(settings.freezeDuration);
        renderTimeline();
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
        drawRouteLines();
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
          status.textContent = error.message || "Could not find that place.";
        }
      });

      section.append(leg);
      cameraSettings.append(section);
    }
  }

  function renderTimeline() {
    const timeline = animationTimeline();
    elements.timelineControl.replaceChildren();
    timelinePlayhead = null;
    const hasRoute = Boolean(timeline && timeline.legs.length);
    if (!hasRoute) return;

    const playhead = document.createElement("input");
    playhead.type = "range";
    playhead.className = "timeline-playhead";
    playhead.min = "0";
    playhead.max = "1000";
    playhead.value = "0";
    playhead.disabled = !hasRoute;
    playhead.setAttribute("aria-label", "Playback position");
    timelinePlayhead = playhead;
    playhead.addEventListener("input", () => seekTimeline(Number(playhead.value) / 1000));

    const track = document.createElement("div");
    track.className = "timeline-track";
    track.setAttribute("role", "group");
    track.setAttribute("aria-label", "Timeline sections; use arrows to adjust section duration");
    timeline.legs.forEach((section, index) => {
      const segment = document.createElement("div");
      segment.className = "timeline-segment";
      segment.style.flexGrow = String(section.duration + section.freezeDuration);
      const shorten = document.createElement("button");
      shorten.type = "button";
      shorten.className = "timeline-shorter";
      shorten.textContent = "‹";
      shorten.setAttribute("aria-label", `Shorten ${stops[index].name} to ${stops[index + 1].name} section`);
      shorten.disabled = section.duration <= 1;
      shorten.addEventListener("click", () => adjustSectionDuration(index, -1));
      const length = document.createElement("span");
      length.textContent = `${index + 1} · ${section.duration}s${section.freezeDuration ? ` + ${section.freezeDuration}s` : ""}`;
      const lengthen = document.createElement("button");
      lengthen.type = "button";
      lengthen.className = "timeline-longer";
      lengthen.textContent = "›";
      lengthen.setAttribute("aria-label", `Lengthen ${stops[index].name} to ${stops[index + 1].name} section`);
      lengthen.disabled = section.duration >= 60;
      lengthen.addEventListener("click", () => adjustSectionDuration(index, 1));
      segment.append(shorten, length, lengthen);
      track.append(segment);
    });
    const total = document.createElement("output");
    total.className = "timeline-total";
    total.textContent = `Total ${timeline.duration}s`;
    elements.timelineControl.append(playhead, track, total);
  }

  function adjustSectionDuration(index, amount) {
    const settings = cameraPlan.get(cameraKey(stops[index], stops[index + 1]));
    if (!settings) return;
    settings.duration = Math.max(1, Math.min(60, settings.duration + amount));
    settings.defaultDuration = false;
    renderTimeline();
  }

  function previewCameraSection(index, zoom) {
    if (!map || !routeCoordinates.length) return;
    const fractions = stopRouteFractions();
    const center = pointOnRoute((fractions[index] + fractions[index + 1]) / 2);
    map.setView(center, zoom, { animate: false });
    setRouteMessage(`Previewing ${stops[index].name} to ${stops[index + 1].name} at zoom ${zoom}.`);
  }

  function seekTimeline(fraction) {
    const timeline = animationTimeline();
    if (!timeline || !map) return;
    const elapsed = timeline.duration * fraction;
    const progress = routeProgressAtTime(elapsed, timeline);
    const camera = cameraForProgress(progress, timeline);
    map.setView(camera.center, camera.zoom, { animate: false });
    updateRouteMarkers(progress);
    updateFollowMarker(progress);
  }

  function addStop(place, preserveMapView = false) {
    if (stops.length >= MAX_STOPS) {
      setRouteMessage(`You can add up to ${MAX_STOPS} stops.`);
      return;
    }
    importedTrack = null;
    stops.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      name: place.name,
      lat: place.lat,
      lng: place.lng,
      icon: place.icon || elements.mode.value,
      color: place.color || "#a9ecce",
      label: place.label || ""
    });
    elements.label.value = "";
    renderStops();
    refreshRoute(preserveMapView);
  }

  function removeStop(id) {
    const index = stops.findIndex((stop) => stop.id === id);
    if (index === -1) return;
    stops.splice(index, 1);
    importedTrack = null;
    renderStops();
    refreshRoute();
  }

  function moveStop(fromIndex, toIndex) {
    if (fromIndex < 0 || fromIndex >= stops.length || toIndex < 0 || toIndex >= stops.length || fromIndex === toIndex) return;
    const [stop] = stops.splice(fromIndex, 1);
    stops.splice(toIndex, 0, stop);
    if (importedTrack && stops.length === 2) importedTrack.reverse();
    renderStops();
    refreshRoute();
    setRouteMessage(`${stop.name} moved to position ${toIndex + 1}.`);
  }

  async function snapStopsToRail(waypoints) {
    const aroundQueries = stops.map((stop) =>
      `way(around:500,${stop.lat},${stop.lng})["railway"~"^(rail|light_rail|subway|tram|narrow_gauge)$"];`
    );
    const query = `[out:json][timeout:25];(${aroundQueries.join("")});out geom;`;
    const endpoints = [
      "https://overpass-api.de/api/interpreter",
      "https://overpass.kumi.systems/api/interpreter",
      "https://overpass.private.coffee/api/interpreter"
    ];
    let data;
    let railWays;
    let lastError;
    for (const endpoint of endpoints) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 28000);
      try {
        const response = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
          body: `data=${encodeURIComponent(query)}`,
          signal: controller.signal
        });
        if (!response.ok) throw new Error(`Rail data service returned ${response.status}.`);
        const responseText = await response.text();
        if (responseText.length > 5 * 1024 * 1024) throw new Error("Rail data response was too large.");
        data = JSON.parse(responseText);
        railWays = (data.elements || []).filter((element) => element.geometry && element.geometry.length > 1);
        if (!railWays.length) {
          lastError = new Error("No nearby rail tracks were found.");
          data = null;
          continue;
        }
        break;
      } catch (error) {
        lastError = error;
      } finally {
        clearTimeout(timeout);
      }
    }
    if (!data) throw new Error(lastError && lastError.message ? lastError.message : "Rail data is unavailable.");
    return waypoints.map(([lat, lng]) => {
      let closest = null;
      let closestDistance = Infinity;
      railWays.forEach((way) => {
        way.geometry.slice(1).forEach((point, index) => {
          const first = way.geometry[index];
          const scaleLng = Math.cos(lat * Math.PI / 180) * 111320;
          const scaleLat = 111320;
          const dx = (point.lon - first.lon) * scaleLng;
          const dy = (point.lat - first.lat) * scaleLat;
          const denominator = dx * dx + dy * dy;
          const ratio = denominator ? Math.max(0, Math.min(1, (((lng - first.lon) * scaleLng * dx) + ((lat - first.lat) * scaleLat * dy)) / denominator)) : 0;
          const snappedLat = first.lat + (point.lat - first.lat) * ratio;
          const snappedLng = first.lon + (point.lon - first.lon) * ratio;
          const distance = Math.hypot((snappedLat - lat) * scaleLat, (snappedLng - lng) * scaleLng);
          if (distance < closestDistance) {
            closestDistance = distance;
            closest = [snappedLat, snappedLng];
          }
        });
      });
      if (!closest || closestDistance > 500) throw new Error("A stop is more than 500 m from a mapped rail track.");
      return closest;
    });
  }

  async function fetchJson(url, timeoutMs = 20000) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error(`Routing service returned ${response.status}.`);
      return await response.json();
    } finally {
      clearTimeout(timeout);
    }
  }

  function routeCoordinatesFromResponse(data) {
    const coordinates = data.routes && data.routes[0] && data.routes[0].geometry
      ? data.routes[0].geometry.coordinates
      : data.features && data.features[0] && data.features[0].geometry
        ? data.features[0].geometry.coordinates
        : data.geometry && data.geometry.coordinates;
    if (!Array.isArray(coordinates) || coordinates.length < 2 || coordinates.some(([lng, lat]) => !validPoint(lat, lng))) {
      throw new Error("The routing service returned invalid route geometry.");
    }
    return coordinates.map(([lng, lat]) => [lat, lng]);
  }

  function setRouteModeHint() {
    const hints = {
      straight: "Connects stops directly along great-circle arcs; no route service is used.",
      manual: "Enable Edit route, then click the map to add route points or drag stops.",
      road: "Road routing uses the public OSRM demo service.",
      cycle: "Cycling tries two community routers; unavailable requests fall back to direct lines.",
      rail: "Snaps stops within 500 m of mapped tracks; no rail-network path is calculated."
    };
    elements.routeModeHint.textContent = hints[elements.routeMode.value];
  }

  async function lookupPlace(query) {
    if (Date.now() - lastSearchAt < 1000) {
      throw new Error("Please wait a moment before searching again.");
    }
    lastSearchAt = Date.now();
    const params = new URLSearchParams({ q: query, format: "jsonv2", limit: "1" });
    const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
      headers: { "Accept-Language": navigator.language || "en" }
    });
    if (!response.ok) throw new Error("Place search is temporarily unavailable.");
    const results = await response.json();
    if (!results.length) throw new Error("No matching place found. Try a nearby city or town.");
    const match = results[0];
    const lat = Number(match.lat);
    const lng = Number(match.lon);
    if (!validPoint(lat, lng)) throw new Error("That place returned invalid coordinates.");
    return {
      name: match.name || match.display_name.split(",")[0],
      lat,
      lng
    };
  }

  async function searchPlace(query) {
    setRouteMessage("Looking up that place…");
    try {
      const result = await lookupPlace(query);
      result.label = elements.label.value.trim();
      addStop(result);
      elements.searchInput.value = "";
      setRouteMessage("Place added. Search for another stop or import a GPX route.");
    } catch (error) {
      setRouteMessage(error.message || "Could not search for that place. Please try again.");
    }
  }

  function displayStopPosition(stop, index) {
    if (elements.routeMode.value === "rail" && routeCoordinates.length > 1) return pointOnRoute(stopRouteFractions()[index] || 0);
    return [stop.lat, stop.lng];
  }

  function wrappedLongitudeDelta(from, to) {
    return ((to - from + 540) % 360) - 180;
  }

  function normalizeLongitude(longitude) {
    return ((longitude + 540) % 360) - 180;
  }

  function greatCirclePath(points) {
    if (points.length < 2) return points.slice();
    const path = [points[0]];
    for (let index = 1; index < points.length; index += 1) {
      const start = points[index - 1];
      const end = points[index];
      const toRadians = Math.PI / 180;
      const toVector = ([lat, lng]) => {
        const phi = lat * toRadians;
        const lambda = lng * toRadians;
        return [Math.cos(phi) * Math.cos(lambda), Math.cos(phi) * Math.sin(lambda), Math.sin(phi)];
      };
      const first = toVector(start);
      const last = toVector(end);
      const dot = Math.max(-1, Math.min(1, first[0] * last[0] + first[1] * last[1] + first[2] * last[2]));
      const angle = Math.acos(dot);
      const samples = Math.max(1, Math.min(180, Math.ceil(angle / (Math.PI / 90))));
      for (let step = 1; step <= samples; step += 1) {
        const ratio = step / samples;
        let vector;
        if (angle < 1e-8) {
          vector = first.map((value, axis) => value + (last[axis] - value) * ratio);
        } else if (Math.PI - angle < 1e-6) {
          const lat = start[0] + (end[0] - start[0]) * ratio;
          const lng = start[1] + wrappedLongitudeDelta(start[1], end[1]) * ratio;
          path.push([lat, normalizeLongitude(lng)]);
          continue;
        } else {
          const denominator = Math.sin(angle);
          const firstWeight = Math.sin((1 - ratio) * angle) / denominator;
          const lastWeight = Math.sin(ratio * angle) / denominator;
          vector = first.map((value, axis) => firstWeight * value + lastWeight * last[axis]);
        }
        const latitude = Math.atan2(vector[2], Math.hypot(vector[0], vector[1])) / toRadians;
        const longitude = Math.atan2(vector[1], vector[0]) / toRadians;
        path.push([latitude, normalizeLongitude(longitude)]);
      }
    }
    return path;
  }

  function routeCoordinatesBetween(startProgress, endProgress) {
    if (routeCoordinates.length < 2) return routeCoordinates.slice();
    ensureRouteMetrics();
    const startDistance = cachedRouteLength * startProgress;
    const endDistance = cachedRouteLength * endProgress;
    const coordinates = [pointOnRoute(startProgress)];
    cachedCumulativeLengths.forEach((distance, index) => {
      if (distance > startDistance && distance < endDistance) coordinates.push(routeCoordinates[index + 1]);
    });
    coordinates.push(pointOnRoute(endProgress));
    return coordinates;
  }

  function lineDashForStyle(style, weight = 4) {
    if (style === "dashed") return `${weight * 3} ${weight * 2}`;
    if (style === "dotted") return `1 ${weight * 2}`;
    return null;
  }

  function drawRouteLines() {
    if (!map) return;
    routeLines.forEach((line) => map.removeLayer(line));
    routeLines = [];
    if (routeCoordinates.length < 2) return;
    const fractions = stopRouteFractions();
    for (let i = 0; i < fractions.length - 1; i += 1) {
      const settings = cameraPlan.get(cameraKey(stops[i], stops[i + 1])) || {};
      const weight = Math.max(1, Math.min(12, Number(settings.weight) || 4));
      const line = L.polyline(routeCoordinatesBetween(fractions[i], fractions[i + 1]), {
        color: settings.color || "#e89562",
        weight,
        opacity: 0.9,
        dashArray: lineDashForStyle(settings.lineStyle, weight),
        lineCap: settings.lineStyle === "dotted" ? "round" : "butt",
        lineJoin: "round"
      }).addTo(map);
      routeLines.push(line);
    }
  }

  function drawRoute(fit = true) {
    if (!map) return;
    routeMarkers.forEach((marker) => map.removeLayer(marker));
    routeMarkers = [];
    if (movingMarker) {
      map.removeLayer(movingMarker);
      movingMarker = null;
    }

    drawRouteLines();
    stops.forEach((stop, index) => {
      const tooltip = document.createElement("span");
      tooltip.textContent = stop.label ? `${stop.name} · ${stop.label}` : stop.name;
      const marker = L.marker(displayStopPosition(stop, index), {
        icon: makeMarkerIcon(stop.icon, false, stop.color),
        draggable: mapEditMode,
        autoPan: true
      })
        .bindTooltip(tooltip, { direction: "top", offset: [0, -9] })
        .addTo(map);
      marker.on("dragend", () => {
        const position = marker.getLatLng();
        if (!validPoint(position.lat, position.lng)) {
          marker.setLatLng(displayStopPosition(stop, index));
          return;
        }
        stop.lat = position.lat;
        stop.lng = position.lng;
        if (importedTrack && index === 0) importedTrack[0] = [position.lat, position.lng];
        if (importedTrack && index === stops.length - 1) importedTrack[importedTrack.length - 1] = [position.lat, position.lng];
        renderStops();
        refreshRoute(true);
        setRouteMessage(`${stop.name} moved. Route updated.`);
      });
      routeMarkers.push(marker);
    });
    renderStops();
    if (fit && routeCoordinates.length && stops.length) fitRoute(false);
  }

  async function refreshRoute(preserveMapView = false) {
    const requestId = ++routeRequest;
    cachedStopFractions = null;
    stopPreview();
    elements.exportStatus.textContent = "";
    if (importedTrack) {
      routeCoordinates = greatCirclePath(importedTrack);
      drawRoute(!preserveMapView);
      setRouteMessage(`GPX route loaded · ${routeCoordinates.length} track points`);
      return;
    }
    const waypoints = stops.map((stop) => [stop.lat, stop.lng]);
    if (waypoints.length < 2) {
      routeCoordinates = waypoints;
      drawRoute(!preserveMapView);
      setRouteMessage(waypoints.length ? "Add another stop to create a route." : "Search for a place to add your first stop.");
      return;
    }

    const routeMode = elements.routeMode.value;
    if (routeMode === "straight" || routeMode === "manual") {
      routeCoordinates = greatCirclePath(waypoints);
      drawRoute(!preserveMapView);
      setRouteMessage(routeMode === "manual"
        ? "Manual route ready. Enable Edit route to add map points."
        : "Straight-line route ready.");
      return;
    }

    setRouteMessage(routeMode === "rail" ? "Finding nearby train tracks…" : routeMode === "cycle" ? "Finding a cycling route…" : "Finding a road route…");
    try {
      if (waypoints.length > MAX_ROUTED_STOPS) throw new Error(`Public routing supports up to ${MAX_ROUTED_STOPS} stops at a time.`);
      if (routeMode === "rail") {
        const snappedPoints = await snapStopsToRail(waypoints);
        if (requestId !== routeRequest) return;
        routeCoordinates = greatCirclePath(snappedPoints);
        drawRoute(!preserveMapView);
        setRouteMessage("Stops snapped to nearby tracks; sections connect directly and do not follow a rail network.");
        return;
      }
      const path = stops.map((stop) => `${stop.lng},${stop.lat}`).join(";");
      let coordinates;
      let cycleFallback = false;
      if (routeMode === "cycle") {
        const router = "https://routing.openstreetmap.de/routed-bike/route/v1/driving";
        try {
          const data = await fetchJson(`${router}/${path}?overview=full&geometries=geojson&steps=false`);
          if (data.code !== "Ok" || !data.routes || !data.routes[0]) throw new Error("The cycling router found no route.");
          coordinates = routeCoordinatesFromResponse(data);
        } catch (primaryError) {
          try {
            const parameters = new URLSearchParams({
              lonlats: stops.map((stop) => `${stop.lng},${stop.lat}`).join("|"),
              profile: "trekking",
              alternativeidx: "0",
              format: "geojson"
            });
            const fallback = await fetchJson(`https://brouter.de/brouter?${parameters}`);
            coordinates = routeCoordinatesFromResponse(fallback);
            cycleFallback = true;
          } catch (fallbackError) {
            throw new Error(`Cycling route unavailable (${primaryError.message}; fallback: ${fallbackError.message}).`);
          }
        }
      } else {
        const data = await fetchJson(`https://router.project-osrm.org/route/v1/driving/${path}?overview=full&geometries=geojson&steps=false`);
        if (data.code !== "Ok" || !data.routes || !data.routes[0]) throw new Error("No road route was found.");
        coordinates = routeCoordinatesFromResponse(data);
      }
      if (requestId !== routeRequest) return;
      routeCoordinates = coordinates;
      drawRoute(!preserveMapView);
      setRouteMessage(routeMode === "cycle"
        ? cycleFallback ? "Cycling route ready (BRouter community fallback)." : "Cycling route ready."
        : "Road route ready.");
    } catch (error) {
      if (requestId !== routeRequest) return;
      routeCoordinates = greatCirclePath(waypoints);
      drawRoute(!preserveMapView);
      const fallback = routeMode === "cycle" ? "Cycling route unavailable" : routeMode === "rail" ? "Train-track snapping unavailable" : "Road routing unavailable";
      setRouteMessage(`${fallback} (${error.message || "request failed"}); showing direct lines between stops.`);
    }
  }

  function fitRoute(animate = true) {
    if (!map || !routeCoordinates.length) return;
    const bounds = L.latLngBounds(routeCoordinates);
    map.fitBounds(bounds, { padding: [55, 55], maxZoom: 12, animate });
  }

  function pointOnRoute(progress) {
    if (routeCoordinates.length < 2) return routeCoordinates[0];
    ensureRouteMetrics();
    let distance = cachedRouteLength * progress;
    for (let i = 0; i < cachedSegments.length; i += 1) {
      if (distance <= cachedSegments[i] || i === cachedSegments.length - 1) {
        const ratio = cachedSegments[i] ? Math.min(1, distance / cachedSegments[i]) : 0;
        const [lat1, lng1] = routeCoordinates[i];
        const [lat2, lng2] = routeCoordinates[i + 1];
        return [lat1 + (lat2 - lat1) * ratio, normalizeLongitude(lng1 + wrappedLongitudeDelta(lng1, lng2) * ratio)];
      }
      distance -= cachedSegments[i];
    }
    return routeCoordinates[routeCoordinates.length - 1];
  }

  function ensureRouteMetrics() {
    if (cachedRoute !== routeCoordinates) {
      cachedRoute = routeCoordinates;
      cachedSegments = [];
      cachedCumulativeLengths = [];
      cachedRouteLength = 0;
      for (let i = 1; i < routeCoordinates.length; i += 1) {
        const [lat1, lng1] = routeCoordinates[i - 1];
        const [lat2, lng2] = routeCoordinates[i];
        const length = Math.hypot(lat2 - lat1, wrappedLongitudeDelta(lng1, lng2) * Math.cos((lat1 + lat2) * Math.PI / 360));
        cachedSegments.push(length);
        cachedRouteLength += length;
        cachedCumulativeLengths.push(cachedRouteLength);
      }
    }
  }

  function stopRouteFractions() {
    if (cachedStopFractions) return cachedStopFractions;
    ensureRouteMetrics();
    if (stops.length < 2 || routeCoordinates.length < 2 || !cachedRouteLength) {
      cachedStopFractions = [0, 1];
      return cachedStopFractions;
    }
    const fractions = [0];
    let previousIndex = 0;
    for (let stopIndex = 1; stopIndex < stops.length - 1; stopIndex += 1) {
      const stop = stops[stopIndex];
      let closestIndex = previousIndex;
      let closestDistance = Infinity;
      for (let i = previousIndex; i < routeCoordinates.length; i += 1) {
        const [lat, lng] = routeCoordinates[i];
        const distance = Math.hypot(lat - stop.lat, wrappedLongitudeDelta(stop.lng, lng) * Math.cos(stop.lat * Math.PI / 180));
        if (distance < closestDistance) {
          closestDistance = distance;
          closestIndex = i;
        }
      }
      previousIndex = closestIndex;
      fractions.push(cachedCumulativeLengths[Math.max(0, closestIndex - 1)] / cachedRouteLength || 0);
    }
    fractions.push(1);
    cachedStopFractions = fractions;
    return fractions;
  }

  function routeLegIndexForProgress(progress, fractions = stopRouteFractions()) {
    for (let i = 0; i < fractions.length - 1; i += 1) {
      if (progress <= fractions[i + 1] || i === fractions.length - 2) return i;
    }
    return Math.max(0, fractions.length - 2);
  }

  function animationTimeline() {
    if (stops.length < 2 || routeCoordinates.length < 2) return null;
    const fractions = stopRouteFractions();
    const legs = [];
    let startTime = 0;
    for (let i = 0; i < stops.length - 1; i += 1) {
      const settings = cameraPlan.get(cameraKey(stops[i], stops[i + 1]));
      const duration = Math.max(1, Math.min(60, Number(settings && settings.duration) || Number(elements.duration.value) || 15));
      const freezeDuration = settings && settings.freezeMode === "hold"
        ? Math.max(0, Math.min(30, Number(settings.freezeDuration) || 0))
        : 0;
      legs.push({
        startTime,
        duration,
        freezeDuration,
        easing: settings && settings.easing || "ease",
        startProgress: fractions[i],
        endProgress: fractions[i + 1]
      });
      startTime += duration + freezeDuration;
    }
    return { legs, duration: startTime };
  }

  function routeProgressAtTime(elapsedSeconds, timeline) {
    if (!timeline || !timeline.legs.length) {
      const duration = Math.max(1, Number(elements.duration.value) || 15);
      return easedProgress(Math.min(1, elapsedSeconds / duration), "ease");
    }
    const leg = timeline.legs.find((item) => elapsedSeconds < item.startTime + item.duration + item.freezeDuration) || timeline.legs[timeline.legs.length - 1];
    if (elapsedSeconds >= leg.startTime + leg.duration && leg.freezeDuration) return leg.endProgress;
    const legProgress = Math.min(1, Math.max(0, (elapsedSeconds - leg.startTime) / leg.duration));
    return leg.startProgress + (leg.endProgress - leg.startProgress) * easedProgress(legProgress, leg.easing);
  }

  function stopMarkerPositions(progress) {
    if (!elements.followStopMarkers.checked || stops.length < 2 || routeCoordinates.length < 2) {
      return stops.map(displayStopPosition);
    }
    const fractions = stopRouteFractions();
    const activeLeg = routeLegIndexForProgress(progress, fractions);
    return stops.map((stop, index) => {
      if (index === stops.length - 1) return pointOnRoute(fractions[index]);
      if (index < activeLeg) return pointOnRoute(fractions[index + 1]);
      if (index === activeLeg) return pointOnRoute(progress);
      return pointOnRoute(fractions[index]);
    });
  }

  function updateRouteMarkers(progress) {
    if (!elements.followStopMarkers.checked) return;
    stopMarkerPositions(progress).forEach((position, index) => {
      if (routeMarkers[index]) routeMarkers[index].setLatLng(position);
    });
  }

  function cameraForProgress(progress) {
    const fractions = stopRouteFractions();
    const legIndex = routeLegIndexForProgress(progress, fractions);
    const start = fractions[legIndex] || 0;
    const end = fractions[legIndex + 1] || 1;
    const setting = stops.length > legIndex + 1
      ? cameraPlan.get(cameraKey(stops[legIndex], stops[legIndex + 1]))
      : null;
    const nextSetting = legIndex + 1 < stops.length - 1
      ? cameraPlan.get(cameraKey(stops[legIndex + 1], stops[legIndex + 2]))
      : null;
    const legProgress = end > start ? (progress - start) / (end - start) : 1;
    let zoom = Number(setting && setting.zoom) || 4;
    if (nextSetting && legProgress > 0.75) {
      const blend = easedProgress((legProgress - 0.75) / 0.25, setting.easing || "ease");
      zoom += ((Number(nextSetting.zoom) || 4) - zoom) * blend;
    }
    const isFrozen = setting && setting.freezeMode === "camera";
    const isFixed = setting && setting.mode === "fixed";
    const center = isFixed
      ? setting.lat === null ? midpoint(stops[legIndex], stops[legIndex + 1]) : [setting.lat, setting.lng]
      : isFrozen ? pointOnRoute(start) : pointOnRoute(progress);
    return { mode: isFixed || isFrozen ? "fixed" : "follow", center, zoom, legIndex, legProgress };
  }

  function midpoint(first, second) {
    const midpointPath = greatCirclePath([[first.lat, first.lng], [second.lat, second.lng]]);
    return midpointPath[Math.floor(midpointPath.length / 2)];
  }

  function easedProgress(progress, easing = "ease") {
    const value = Math.max(0, Math.min(1, progress));
    if (easing === "linear") return value;
    if (easing === "ease-in") return value * value;
    if (easing === "ease-out") return 1 - (1 - value) * (1 - value);
    return value * value * (3 - 2 * value);
  }

  function updateFollowMarker(progress) {
    currentRouteProgress = progress;
    if (!map || !elements.showFollowMarker.checked) {
      if (movingMarker && map) map.removeLayer(movingMarker);
      movingMarker = null;
      return;
    }
    const icon = makeMarkerIcon(
      elements.followMarkerIcon.value.trim() || "✦",
      true,
      elements.followMarkerColor.value,
      Number(elements.followMarkerSize.value) || 38
    );
    if (!movingMarker) {
      movingMarker = L.marker(pointOnRoute(progress), { icon, interactive: false }).addTo(map);
    } else {
      movingMarker.setLatLng(pointOnRoute(progress));
      movingMarker.setIcon(icon);
    }
  }

  function stopPreview(updateLabel = true) {
    previewRequest += 1;
    previewPreparing = false;
    if (animationFrame) cancelAnimationFrame(animationFrame);
    animationFrame = 0;
    elements.previewStage.hidden = true;
    if (movingMarker && map) map.removeLayer(movingMarker);
    movingMarker = null;
    currentRouteProgress = 0;
    if (timelinePlayhead) timelinePlayhead.value = "0";
    routeMarkers.forEach((marker, index) => {
      if (stops[index]) marker.setLatLng(displayStopPosition(stops[index], index));
    });
    if (updateLabel) elements.previewButton.innerHTML = '<span aria-hidden="true">▶</span> Preview route';
  }

  function waitForMapTiles(layer) {
    return new Promise((resolve) => {
      let sawTileRequest = false;
      let finished = false;
      const finish = (ready) => {
        if (finished) return;
        finished = true;
        clearTimeout(noRequestTimer);
        clearTimeout(timeout);
        layer.off("tileloadstart", onTileStart);
        layer.off("load", onLoad);
        resolve(ready);
      };
      const onTileStart = () => { sawTileRequest = true; };
      const onLoad = () => finish(true);
      layer.on("tileloadstart", onTileStart);
      layer.once("load", onLoad);
      const noRequestTimer = setTimeout(() => {
        if (!sawTileRequest) finish(true);
      }, 500);
      const timeout = setTimeout(() => finish(false), 5000);
    });
  }

  async function previewRoute() {
    if (animationFrame || previewPreparing) {
      stopPreview();
      return;
    }
    if (!map || routeCoordinates.length < 2) return;
    const timeline = animationTimeline();
    const duration = (timeline ? timeline.duration : Math.max(1, Number(elements.duration.value) || 15)) * 1000;
    elements.previewButton.innerHTML = '<span aria-hidden="true">■</span> Stop preview';
    if (elements.mapView.value === "3d") {
      const requestId = ++previewRequest;
      previewPreparing = true;
      try {
        await prepareGlobeTexture(elements.terrainToggle.checked);
      } catch (error) {
        setRouteMessage(`Globe map imagery failed to load: ${error.message || "using the fallback globe"}`);
      }
      if (requestId !== previewRequest) return;
      previewPreparing = false;
      const start = performance.now();
      const canvas = elements.previewCanvas;
      canvas.width = Math.max(720, Math.round(canvas.clientWidth * Math.min(window.devicePixelRatio || 1, 2)));
      canvas.height = Math.max(405, Math.round(canvas.clientHeight * Math.min(window.devicePixelRatio || 1, 2)));
      elements.previewStage.hidden = false;
      const context = canvas.getContext("2d", { alpha: false });
      const renderGlobe = (now) => {
        const elapsed = Math.min(duration / 1000, (now - start) / 1000);
        const progress = routeProgressAtTime(elapsed, timeline);
        drawCanvasFrame(context, canvas.width, canvas.height, progress, "3d", cameraForProgress(progress));
        if (timelinePlayhead && timeline) timelinePlayhead.value = String(Math.round(elapsed / (duration / 1000) * 1000));
        if (elapsed < duration / 1000) {
          animationFrame = requestAnimationFrame(renderGlobe);
        } else {
          stopPreview();
        }
      };
      animationFrame = requestAnimationFrame(renderGlobe);
      return;
    }
    previewPreparing = true;
    const requestId = ++previewRequest;
    const firstCamera = cameraForProgress(0);
    const activeLayer = elements.terrainToggle.checked ? terrainLayer : streetLayer;
    const tilesReady = waitForMapTiles(activeLayer);
    map.setView(firstCamera.center, firstCamera.zoom, { animate: false });
    const mapReady = await tilesReady;
    if (requestId !== previewRequest) return;
    previewPreparing = false;
    if (!mapReady) setRouteMessage("Map tiles are still loading; preview will continue.");
    const start = performance.now();
    let previousCameraLeg = -1;
    let lastCameraUpdate = 0;
    const tick = (now) => {
      const elapsed = Math.min(duration / 1000, (now - start) / 1000);
      const progress = routeProgressAtTime(elapsed, timeline);
      const camera = cameraForProgress(progress);
      updateFollowMarker(progress);
      updateRouteMarkers(progress);
      if (camera.legIndex !== previousCameraLeg || now - lastCameraUpdate >= 120) {
        map.setView(camera.center, camera.zoom, { animate: true, duration: 0.2, easeLinearity: 0.2 });
        lastCameraUpdate = now;
      }
      previousCameraLeg = camera.legIndex;
      if (timelinePlayhead && timeline) timelinePlayhead.value = String(Math.round(elapsed / (duration / 1000) * 1000));
      if (elapsed < duration / 1000) {
        animationFrame = requestAnimationFrame(tick);
      } else {
        stopPreview();
      }
    };
    animationFrame = requestAnimationFrame(tick);
  }

  function validPoint(lat, lng) {
    return Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
  }

  function sampleCoordinates(coordinates, limit) {
    if (coordinates.length <= limit) return coordinates;
    const sampled = [];
    const step = (coordinates.length - 1) / (limit - 1);
    for (let i = 0; i < limit; i += 1) sampled.push(coordinates[Math.round(i * step)]);
    return sampled;
  }

  function projectData() {
    return {
      format: "waypoint-slop-project",
      version: 1,
      stops: stops.map((stop) => ({ ...stop })),
      newStop: { icon: elements.mode.value, label: elements.label.value },
      routeMode: elements.routeMode.value,
      importedTrack: importedTrack ? importedTrack.map((point) => point.slice()) : null,
      segments: stops.slice(0, -1).flatMap((from, index) => {
        const to = stops[index + 1];
        const settings = cameraPlan.get(cameraKey(from, to));
        return settings ? [{ from: from.id, to: to.id, settings: { ...settings } }] : [];
      }),
      video: {
        resolution: elements.resolution.value,
        duration: Number(elements.duration.value),
        mapView: elements.mapView.value,
        fullScreenExport: elements.fullScreenExport.checked,
        showExportHeadline: elements.showExportHeadline.checked,
        exportHeadline: elements.exportHeadline.value,
        showExportSubtitle: elements.showExportSubtitle.checked,
        exportSubtitle: elements.exportSubtitle.value,
        showExportStopLabels: elements.showExportStopLabels.checked,
        followStopMarkers: elements.followStopMarkers.checked,
        showFollowMarker: elements.showFollowMarker.checked,
        followMarkerIcon: elements.followMarkerIcon.value,
        followMarkerColor: elements.followMarkerColor.value,
        followMarkerSize: Number(elements.followMarkerSize.value),
        terrain: elements.terrainToggle.checked
      }
    };
  }

  function normalizeProjectData(data) {
    const invalid = () => { throw new Error("This is not a valid Waypoint Slop project file."); };
    if (!data || typeof data !== "object" || data.format !== "waypoint-slop-project" || data.version !== 1) invalid();
    if (!Array.isArray(data.stops) || data.stops.length > MAX_STOPS) invalid();
    const ids = new Set();
    const importedStops = data.stops.map((stop) => {
      if (!stop || typeof stop !== "object" ||
        typeof stop.id !== "string" || !/^[A-Za-z0-9_-]{1,100}$/.test(stop.id) || ids.has(stop.id) ||
        typeof stop.name !== "string" || !stop.name.trim() || stop.name.length > 200 ||
        typeof stop.icon !== "string" || stop.icon.length > 8 ||
        typeof (stop.label || "") !== "string" || (stop.label || "").length > 40 ||
        !validPoint(stop.lat, stop.lng) ||
        (stop.color !== undefined && !/^#[0-9a-f]{6}$/i.test(stop.color))) invalid();
      ids.add(stop.id);
      return {
        id: stop.id,
        name: stop.name.trim(),
        lat: stop.lat,
        lng: stop.lng,
        icon: stop.icon || "📍",
        color: stop.color || "#a9ecce",
        label: stop.label || ""
      };
    });
    const newStop = data.newStop;
    if (!newStop || typeof newStop.icon !== "string" ||
      !Array.from(elements.mode.options).some((option) => option.value === newStop.icon) ||
      typeof newStop.label !== "string" || newStop.label.length > 40) invalid();
    const routeModes = ["straight", "manual", "road", "cycle", "rail"];
    if (!routeModes.includes(data.routeMode)) invalid();
    let track = null;
    if (data.importedTrack !== null) {
      if (!Array.isArray(data.importedTrack) || data.importedTrack.length < 2 || data.importedTrack.length > MAX_GPX_POINTS ||
        importedStops.length !== 2 ||
        data.importedTrack.some((point) => !Array.isArray(point) || point.length !== 2 || !validPoint(point[0], point[1]))) invalid();
      track = data.importedTrack.map((point) => point.slice());
    }

    if (!Array.isArray(data.segments) || data.segments.length > Math.max(0, importedStops.length - 1)) invalid();
    const adjacentPairs = new Set(importedStops.slice(0, -1).map((stop, index) => `${stop.id}|${importedStops[index + 1].id}`));
    const seenPairs = new Set();
    const segments = data.segments.map((segment) => {
      const settings = segment && segment.settings;
      const pair = segment && `${segment.from}|${segment.to}`;
      if (!segment || !adjacentPairs.has(pair) || seenPairs.has(pair) || !settings ||
        !["follow", "fixed"].includes(settings.mode) ||
        typeof settings.place !== "string" || settings.place.length > 100 ||
        !Number.isInteger(settings.duration) || settings.duration < 1 || settings.duration > 60 ||
        typeof settings.defaultDuration !== "boolean" ||
        !Number.isInteger(settings.zoom) || settings.zoom < 2 || settings.zoom > 12 ||
        !["ease", "linear", "ease-in", "ease-out"].includes(settings.easing) ||
        !["none", "hold", "camera"].includes(settings.freezeMode) ||
        !Number.isInteger(settings.freezeDuration) || settings.freezeDuration < 0 || settings.freezeDuration > 30 ||
        !/^#[0-9a-f]{6}$/i.test(settings.color) ||
        !["solid", "dashed", "dotted"].includes(settings.lineStyle) ||
        !Number.isInteger(settings.weight) || settings.weight < 1 || settings.weight > 12 ||
        !((settings.lat === null && settings.lng === null) || validPoint(settings.lat, settings.lng))) invalid();
      seenPairs.add(pair);
      return { from: segment.from, to: segment.to, settings: { ...settings } };
    });
    const video = data.video;
    if (!video || typeof video !== "object" ||
      !["1280x720", "1920x1080", "3840x2160"].includes(video.resolution) ||
      !Number.isInteger(video.duration) || video.duration < 1 || video.duration > 60 ||
      !["2d", "3d"].includes(video.mapView) ||
      (video.fullScreenExport !== undefined && typeof video.fullScreenExport !== "boolean") ||
      (video.showExportHeadline !== undefined && typeof video.showExportHeadline !== "boolean") ||
      (video.exportHeadline !== undefined && (typeof video.exportHeadline !== "string" || video.exportHeadline.length > 120)) ||
      (video.showExportSubtitle !== undefined && typeof video.showExportSubtitle !== "boolean") ||
      (video.exportSubtitle !== undefined && (typeof video.exportSubtitle !== "string" || video.exportSubtitle.length > 200)) ||
      (video.showExportStopLabels !== undefined && typeof video.showExportStopLabels !== "boolean") ||
      typeof video.followStopMarkers !== "boolean" || typeof video.showFollowMarker !== "boolean" ||
      typeof video.followMarkerIcon !== "string" || video.followMarkerIcon.length > 8 ||
      !/^#[0-9a-f]{6}$/i.test(video.followMarkerColor) ||
      !Number.isInteger(video.followMarkerSize) || video.followMarkerSize < 24 || video.followMarkerSize > 64 ||
      typeof video.terrain !== "boolean") invalid();

    return {
      stops: importedStops,
      newStop: { icon: newStop.icon, label: newStop.label },
      routeMode: data.routeMode,
      importedTrack: track,
      segments,
      video: {
        ...video,
        fullScreenExport: video.fullScreenExport === true,
        showExportHeadline: video.showExportHeadline === true,
        exportHeadline: video.exportHeadline || "",
        showExportSubtitle: video.showExportSubtitle === true,
        exportSubtitle: video.exportSubtitle || "",
        showExportStopLabels: video.showExportStopLabels === true
      }
    };
  }

  function downloadProject() {
    const contents = JSON.stringify(projectData(), null, 2);
    const blob = new Blob([contents], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `waypoint-project-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    elements.settingsStatus.textContent = "Project settings downloaded as JSON.";
  }

  async function shareProject() {
    try {
      const contents = JSON.stringify(projectData(), null, 2);
      const file = new File([contents], `waypoint-project-${new Date().toISOString().slice(0, 10)}.json`, { type: "application/json" });
      if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ title: "Waypoint Slop project", files: [file] });
        elements.settingsStatus.textContent = "Project settings shared.";
        return;
      }
      if (!navigator.clipboard || !navigator.clipboard.writeText) {
        elements.settingsStatus.textContent = "Sharing is unavailable here. Use Export settings to download the project JSON.";
        return;
      }
      await navigator.clipboard.writeText(contents);
      elements.settingsStatus.textContent = "Project settings copied as JSON.";
    } catch (error) {
      elements.settingsStatus.textContent = error.name === "AbortError"
        ? "Sharing cancelled."
        : `Could not share project settings: ${error.message || "sharing failed"}`;
    }
  }

  async function importProject(file) {
    if (!file) return;
    if (file.size > MAX_SETTINGS_BYTES) {
      elements.settingsStatus.textContent = "Project files must be 5 MB or smaller.";
      elements.settingsInput.value = "";
      return;
    }
    try {
      const project = normalizeProjectData(JSON.parse(await file.text()));
      stops.splice(0, stops.length, ...project.stops);
      elements.mode.value = project.newStop.icon;
      elements.label.value = project.newStop.label;
      importedTrack = project.importedTrack;
      cameraPlan.clear();
      project.segments.forEach((segment) => cameraPlan.set(cameraKey({ id: segment.from }, { id: segment.to }), segment.settings));
      elements.routeMode.value = project.routeMode;
      elements.resolution.value = project.video.resolution;
      elements.duration.value = String(project.video.duration);
      elements.mapView.value = project.video.mapView;
      elements.fullScreenExport.checked = project.video.fullScreenExport;
      elements.showExportHeadline.checked = project.video.showExportHeadline;
      elements.exportHeadline.value = project.video.exportHeadline;
      elements.showExportSubtitle.checked = project.video.showExportSubtitle;
      elements.exportSubtitle.value = project.video.exportSubtitle;
      elements.showExportStopLabels.checked = project.video.showExportStopLabels;
      elements.followStopMarkers.checked = project.video.followStopMarkers;
      elements.showFollowMarker.checked = project.video.showFollowMarker;
      elements.followMarkerIcon.value = project.video.followMarkerIcon;
      elements.followMarkerColor.value = project.video.followMarkerColor;
      elements.followMarkerSize.value = String(project.video.followMarkerSize);
      elements.followMarkerSizeValue.value = String(project.video.followMarkerSize);
      elements.followMarkerSizeValue.textContent = String(project.video.followMarkerSize);
      elements.terrainToggle.checked = project.video.terrain;
      elements.terrainToggle.dispatchEvent(new Event("change"));
      setRouteModeHint();
      renderStops();
      await refreshRoute();
      elements.settingsStatus.textContent = "Project settings loaded.";
    } catch (error) {
      elements.settingsStatus.textContent = error instanceof SyntaxError
        ? "This file is not valid JSON."
        : error.message || "Could not load project settings.";
    } finally {
      elements.settingsInput.value = "";
    }
  }

  async function importGpx(file) {
    if (!file) return;
    if (file.size > MAX_GPX_BYTES) {
      setRouteMessage("GPX files must be 5 MB or smaller.");
      elements.gpxInput.value = "";
      return;
    }
    try {
      const xml = new DOMParser().parseFromString(await file.text(), "application/xml");
      if (xml.querySelector("parsererror") || xml.documentElement.localName !== "gpx") throw new Error("This file is not valid GPX.");
      const trackPoints = Array.from(xml.querySelectorAll("trkpt, rtept")).slice(0, MAX_GPX_POINTS);
      const sourcePoints = trackPoints.length ? trackPoints : Array.from(xml.querySelectorAll("wpt")).slice(0, MAX_GPX_POINTS);
      const coords = sourcePoints.map((point) => [Number(point.getAttribute("lat")), Number(point.getAttribute("lon"))]).filter(([lat, lng]) => validPoint(lat, lng));
      if (coords.length < 2) throw new Error("The GPX file needs at least two valid track points.");

      importedTrack = sampleCoordinates(coords, 1000);
      stops.splice(0, stops.length,
        { id: `${Date.now()}-start`, name: file.name.replace(/\.gpx$/i, "") + " · Start", lat: coords[0][0], lng: coords[0][1], icon: "📍", label: "" },
        { id: `${Date.now()}-finish`, name: file.name.replace(/\.gpx$/i, "") + " · Finish", lat: coords[coords.length - 1][0], lng: coords[coords.length - 1][1], icon: "🏁", label: "" }
      );
      renderStops();
      await refreshRoute();
      setRouteMessage(`GPX route loaded · ${coords.length.toLocaleString()} source points`);
    } catch (error) {
      setRouteMessage(error.message || "Could not read this GPX file.");
    } finally {
      elements.gpxInput.value = "";
    }
  }

  const continents = [
    [[-168, 70], [-145, 72], [-125, 55], [-117, 33], [-104, 22], [-98, 16], [-84, 10], [-79, 24], [-88, 30], [-80, 44], [-59, 52], [-73, 62], [-96, 72], [-123, 75]],
    [[-81, 12], [-68, 10], [-50, -2], [-35, -8], [-40, -23], [-51, -34], [-66, -55], [-75, -40], [-80, -12]],
    [[-11, 36], [-8, 58], [9, 70], [31, 69], [42, 55], [30, 46], [42, 38], [34, 30], [20, 36], [9, 36]],
    [[-17, 35], [8, 37], [35, 29], [50, 12], [42, -12], [32, -34], [17, -35], [5, -28], [-1, -8], [-15, 12]],
    [[35, 70], [66, 75], [103, 70], [145, 60], [178, 52], [161, 41], [133, 34], [122, 18], [105, 5], [80, 8], [70, 25], [56, 27], [42, 42]],
    [[112, -11], [132, -10], [153, -25], [145, -39], [125, -35], [114, -24]],
    [[-52, 60], [-34, 72], [-21, 70], [-24, 60], [-42, 58]]
  ];

  function tileWorldPosition(lat, lng, zoom) {
    const worldSize = 256 * 2 ** zoom;
    const latitude = Math.max(-85.05112878, Math.min(85.05112878, lat)) * Math.PI / 180;
    return [
      (lng + 180) / 360 * worldSize,
      (1 - Math.asinh(Math.tan(latitude)) / Math.PI) / 2 * worldSize
    ];
  }

  function exportTileUrl(zoom, x, y, terrain) {
    const tileCount = 2 ** zoom;
    const wrappedX = ((x % tileCount) + tileCount) % tileCount;
    const host = terrain ? "a.tile.opentopomap.org" : "tile.openstreetmap.org";
    return `https://${host}/${zoom}/${wrappedX}/${y}.png`;
  }

  function requestExportTile(zoom, x, y, terrain) {
    const tileCount = 2 ** zoom;
    if (y < 0 || y >= tileCount) return null;
    const url = exportTileUrl(zoom, x, y, terrain);
    if (exportTileCache.has(url)) {
      const cached = exportTileCache.get(url);
      exportTileCache.delete(url);
      exportTileCache.set(url, cached);
      return cached;
    }
    if (exportTileCache.size >= 256) {
      const oldestSettled = Array.from(exportTileCache.entries()).find(([, entry]) => entry.settled);
      if (oldestSettled) exportTileCache.delete(oldestSettled[0]);
      else return null;
    }

    const image = new Image();
    image.crossOrigin = "anonymous";
    const entry = { image: null, promise: null, settled: false };
    entry.promise = new Promise((resolve) => {
      image.onload = () => {
        entry.image = image;
        entry.settled = true;
        resolve(image);
      };
      image.onerror = () => {
        entry.settled = true;
        resolve(null);
      };
    });
    exportTileCache.set(url, entry);
    image.src = url;
    return entry;
  }

  function visibleMapTiles(camera, left, top, width, height, terrain) {
    const zoom = Math.max(0, Math.min(16, Math.floor(camera.zoom)));
    const center = tileWorldPosition(camera.center[0], camera.center[1], zoom);
    const scale = 2 ** (camera.zoom - zoom);
    const halfWidth = width / (2 * scale);
    const halfHeight = height / (2 * scale);
    const firstX = Math.floor((center[0] - halfWidth) / 256);
    const lastX = Math.floor((center[0] + halfWidth) / 256);
    const firstY = Math.max(0, Math.floor((center[1] - halfHeight) / 256));
    const lastY = Math.min(2 ** zoom - 1, Math.floor((center[1] + halfHeight) / 256));
    const tiles = [];

    for (let x = firstX; x <= lastX; x += 1) {
      for (let y = firstY; y <= lastY; y += 1) {
        const entry = requestExportTile(zoom, x, y, terrain);
        if (!entry) continue;
        tiles.push({
          entry,
          x: left + (x * 256 - center[0]) * scale + width / 2,
          y: top + (y * 256 - center[1]) * scale + height / 2,
          size: 256 * scale
        });
      }
    }

    return tiles;
  }

  function waitForTiles(entries, timeout = 6000) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve([]), timeout);
      Promise.all(entries.map((entry) => entry.promise)).then((images) => {
        clearTimeout(timer);
        resolve(images);
      });
    });
  }

  async function prepareGlobeTexture(terrain) {
    const key = terrain ? "terrain" : "street";
    if (globeTextureCache.has(key)) {
      const texture = await globeTextureCache.get(key);
      if (texture) loadedGlobeTextures.set(key, texture);
      return texture;
    }

    const zoom = 2;
    const entries = [];
    for (let x = 0; x < 2 ** zoom; x += 1) {
      for (let y = 0; y < 2 ** zoom; y += 1) {
        const entry = requestExportTile(zoom, x, y, terrain);
        if (entry) entries.push({ entry, x, y });
      }
    }
    const texturePromise = (async () => {
      await waitForTiles(entries.map(({ entry }) => entry));
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 256 * 2 ** zoom;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.fillStyle = "#17343a";
      context.fillRect(0, 0, canvas.width, canvas.height);
      let loaded = 0;
      entries.forEach(({ entry, x, y }) => {
        if (!entry.image) return;
        context.drawImage(entry.image, x * 256, y * 256);
        loaded += 1;
      });
      return loaded ? { canvas, pixels: context.getImageData(0, 0, canvas.width, canvas.height) } : null;
    })();
    globeTextureCache.set(key, texturePromise);
    const texture = await texturePromise;
    if (texture) loadedGlobeTextures.set(key, texture);
    return texture;
  }

  async function prepareVisibleMapTiles(camera, width, height, terrain, fullScreen = elements.fullScreenExport.checked) {
    const left = fullScreen ? 0 : width * 0.075;
    const hasHeader = (elements.showExportHeadline.checked && elements.exportHeadline.value.trim()) ||
      (elements.showExportSubtitle.checked && elements.exportSubtitle.value.trim());
    const top = fullScreen ? 0 : height * (hasHeader ? 0.21 : 0.06);
    const mapWidth = fullScreen ? width : width - left * 2;
    const mapHeight = (fullScreen ? height : height * 0.85) - top;
    const tiles = visibleMapTiles(camera, left, top, mapWidth, mapHeight, terrain);
    await waitForTiles(tiles.map(({ entry }) => entry));
    return tiles.some(({ entry }) => Boolean(entry.image));
  }

  function drawGlobeTexture(context, cx, cy, radius, camera, texture) {
    if (!texture) return false;
    const size = Math.max(256, Math.min(texture.canvas.width, Math.ceil(radius * 2)));
    if (!globeRenderCanvas) globeRenderCanvas = document.createElement("canvas");
    if (globeRenderCanvas.width !== size || globeRenderCanvas.height !== size) {
      globeRenderCanvas.width = globeRenderCanvas.height = size;
    }
    const globeContext = globeRenderCanvas.getContext("2d", { willReadFrequently: true });
    const image = globeContext.createImageData(size, size);
    const pixels = texture.pixels.data;
    const sourceSize = texture.canvas.width;
    const lat0 = camera.center[0] * Math.PI / 180;
    const lon0 = camera.center[1] * Math.PI / 180;
    const half = size / 2;

    for (let y = 0; y < size; y += 1) {
      const ny = 1 - (y + 0.5) / half;
      for (let x = 0; x < size; x += 1) {
        const nx = (x + 0.5) / half - 1;
        const radiusSquared = nx * nx + ny * ny;
        if (radiusSquared > 1) continue;

        const depth = Math.sqrt(1 - radiusSquared);
        const latitude = Math.asin(ny * Math.cos(lat0) + depth * Math.sin(lat0));
        const longitude = lon0 + Math.atan2(nx, depth * Math.cos(lat0) - ny * Math.sin(lat0));
        const [worldX, worldY] = tileWorldPosition(latitude * 180 / Math.PI, longitude * 180 / Math.PI, 2);
        const sourceX = ((Math.floor(worldX) % sourceSize) + sourceSize) % sourceSize;
        const sourceY = Math.max(0, Math.min(sourceSize - 1, Math.floor(worldY)));
        const sourceIndex = (sourceY * sourceSize + sourceX) * 4;
        const targetIndex = (y * size + x) * 4;
        const light = 0.62 + 0.38 * Math.max(0, (nx * -0.35) + (ny * 0.45) + (depth * 0.75));
        image.data[targetIndex] = pixels[sourceIndex] * light;
        image.data[targetIndex + 1] = pixels[sourceIndex + 1] * light;
        image.data[targetIndex + 2] = pixels[sourceIndex + 2] * light;
        image.data[targetIndex + 3] = 255;
      }
    }

    globeContext.putImageData(image, 0, 0);
    context.save();
    context.beginPath();
    context.arc(cx, cy, radius, 0, Math.PI * 2);
    context.clip();
    context.drawImage(globeRenderCanvas, cx - radius, cy - radius, radius * 2, radius * 2);
    context.restore();
    return true;
  }

  function drawWrappedText(context, text, x, y, maxWidth, lineHeight, maxLines) {
    const words = text.trim().split(/\s+/);
    let line = "";
    let lines = 0;
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (line && context.measureText(candidate).width > maxWidth) {
        context.fillText(line, x, y + lines * lineHeight, maxWidth);
        lines += 1;
        line = word;
        if (lines >= maxLines) return lines;
      } else {
        line = candidate;
      }
    }
    if (line && lines < maxLines) {
      context.fillText(line, x, y + lines * lineHeight, maxWidth);
      lines += 1;
    }
    return lines;
  }

  function drawCanvasFrame(
    context,
    width,
    height,
    progress,
    view,
    camera,
    terrain = elements.terrainToggle.checked,
    fullScreen = elements.fullScreenExport.checked
  ) {
    const background = context.createLinearGradient(0, 0, width, height);
    background.addColorStop(0, "#10262b");
    background.addColorStop(1, "#17202a");
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);

    const margin = fullScreen ? 0 : width * 0.075;
    const showHeadline = !fullScreen && elements.showExportHeadline.checked && elements.exportHeadline.value.trim();
    const showSubtitle = !fullScreen && elements.showExportSubtitle.checked && elements.exportSubtitle.value.trim();
    let headerBottom = fullScreen ? 0 : height * 0.06;
    if (showHeadline || showSubtitle) {
      let textY = height * 0.085;
      if (showHeadline) {
        const fontSize = Math.max(19, width * 0.027);
        context.fillStyle = "#e7eee9";
        context.font = `600 ${fontSize}px sans-serif`;
        const lineCount = drawWrappedText(context, elements.exportHeadline.value, margin, textY, width - margin * 2, fontSize * 1.12, 2);
        textY += lineCount * fontSize * 1.12 + height * 0.012;
      }
      if (showSubtitle) {
        const fontSize = Math.max(12, width * 0.012);
        context.fillStyle = "#a9ecce";
        context.font = `400 ${fontSize}px sans-serif`;
        const lineCount = drawWrappedText(context, elements.exportSubtitle.value, margin, textY, width - margin * 2, fontSize * 1.25, 3);
        textY += lineCount * fontSize * 1.25;
      }
      headerBottom = Math.max(height * 0.21, textY + height * 0.025);
    }

    const left = fullScreen ? 0 : margin;
    const top = fullScreen ? 0 : headerBottom;
    const right = fullScreen ? width : width - margin;
    const bottom = fullScreen ? height : height * 0.85;
    const mapWidth = right - left;
    const mapHeight = bottom - top;
    let project;
    let globeRadius;
    let visible;

    if (view === "3d") {
      const cx = width / 2;
      const cy = top + mapHeight / 2;
      globeRadius = fullScreen
        ? (Math.hypot(width, height) / 2 + 2) * 1.12 ** ((camera ? camera.zoom : 4) - 2)
        : Math.min(mapWidth * 0.49, mapHeight * 0.7) * 1.12 ** ((camera ? camera.zoom : 4) - 4);
      const center = camera ? camera.center : routeCoordinates[Math.floor(routeCoordinates.length / 2)] || [0, 0];
      const lat0 = center[0] * Math.PI / 180;
      const lon0 = center[1] * Math.PI / 180;
      project = ([lat, lng]) => {
        const phi = lat * Math.PI / 180;
        const delta = lng * Math.PI / 180 - lon0;
        const cosc = Math.sin(lat0) * Math.sin(phi) + Math.cos(lat0) * Math.cos(phi) * Math.cos(delta);
        if (cosc < 0) return null;
        return [
          cx + globeRadius * Math.cos(phi) * Math.sin(delta),
          cy - globeRadius * (Math.cos(lat0) * Math.sin(phi) - Math.sin(lat0) * Math.cos(phi) * Math.cos(delta))
        ];
      };
      context.save();
      context.beginPath();
      context.arc(cx, cy, globeRadius, 0, Math.PI * 2);
      context.clip();
      const globeFill = context.createRadialGradient(cx - globeRadius * 0.32, cy - globeRadius * 0.38, globeRadius * 0.05, cx, cy, globeRadius * 1.1);
      globeFill.addColorStop(0, "#23555a");
      globeFill.addColorStop(1, "#102a34");
      context.fillStyle = globeFill;
      context.fillRect(cx - globeRadius, cy - globeRadius, globeRadius * 2, globeRadius * 2);
      const textureKey = terrain ? "terrain" : "street";
      if (!drawGlobeTexture(context, cx, cy, globeRadius, camera || { center }, loadedGlobeTextures.get(textureKey))) {
        for (const shape of continents) {
          context.beginPath();
          let started = false;
          shape.forEach(([lng, lat]) => {
            const point = project([lat, lng]);
            if (point) {
              if (!started) context.moveTo(...point); else context.lineTo(...point);
              started = true;
            } else {
              started = false;
            }
          });
          context.closePath();
          context.fillStyle = "#77a68d30";
          context.fill();
          context.strokeStyle = "#a9ecce52";
          context.stroke();
        }
      }
      context.strokeStyle = "#a9ecce30";
      context.lineWidth = Math.max(1, width * 0.0007);
      for (let lat = -60; lat <= 60; lat += 30) {
        context.beginPath();
        let open = false;
        for (let lng = -180; lng <= 180; lng += 3) {
          const point = project([lat, lng]);
          if (!point) { open = false; continue; }
          if (!open) context.moveTo(...point); else context.lineTo(...point);
          open = true;
        }
        context.stroke();
      }
      for (let lng = -150; lng <= 180; lng += 30) {
        context.beginPath();
        let open = false;
        for (let lat = -90; lat <= 90; lat += 3) {
          const point = project([lat, lng]);
          if (!point) { open = false; continue; }
          if (!open) context.moveTo(...point); else context.lineTo(...point);
          open = true;
        }
        context.stroke();
      }
      context.restore();
      context.beginPath();
      context.arc(cx, cy, globeRadius, 0, Math.PI * 2);
      context.strokeStyle = "#b1d5c373";
      context.lineWidth = Math.max(1, width * 0.001);
      context.stroke();
      visible = (point) => project(point);
    } else {
      const mapCenter = camera ? camera.center : stops.length
        ? [stops[0].lat, stops[0].lng]
        : [0, 0];
      const zoom = camera ? camera.zoom : 4;
      const tileZoom = Math.max(0, Math.min(16, Math.floor(zoom)));
      const worldSize = 256 * 2 ** tileZoom;
      const centerWorld = tileWorldPosition(mapCenter[0], mapCenter[1], tileZoom);
      const scale = 2 ** (zoom - tileZoom);
      project = ([lat, lng]) => {
        const [worldX, worldY] = tileWorldPosition(lat, lng, tileZoom);
        let deltaX = worldX - centerWorld[0];
        while (deltaX > worldSize / 2) deltaX -= worldSize;
        while (deltaX < -worldSize / 2) deltaX += worldSize;
        return [
          left + mapWidth / 2 + deltaX * scale,
          top + mapHeight / 2 + (worldY - centerWorld[1]) * scale
        ];
      };
      context.save();
      context.beginPath();
      context.rect(left, top, mapWidth, mapHeight);
      context.clip();
      context.fillStyle = "#17232a";
      context.fillRect(left, top, mapWidth, mapHeight);
      context.strokeStyle = "#9dcdb21c";
      context.lineWidth = Math.max(1, width * 0.0006);
      for (const shape of continents) {
        context.beginPath();
        shape.forEach(([lng, lat], index) => {
          const point = project([lat, lng]);
          if (index === 0) context.moveTo(...point); else context.lineTo(...point);
        });
        context.closePath();
        context.fillStyle = "#72a18c18";
        context.fill();
        context.strokeStyle = "#a9ecce25";
        context.stroke();
      }
      const tileLayout = visibleMapTiles(camera || { center: mapCenter, zoom }, left, top, mapWidth, mapHeight, terrain);
      tileLayout.forEach(({ entry, x, y, size }) => {
        if (entry.image) context.drawImage(entry.image, x - 1, y - 1, size + 2, size + 2);
      });
      context.restore();
      visible = project;
    }

    if (view === "2d") {
      context.save();
      context.beginPath();
      context.rect(left, top, mapWidth, mapHeight);
      context.clip();
    }
    ensureRouteMetrics();
    const fractions = stopRouteFractions();
    const strokePath = (coordinates, color, thickness, dash = []) => {
      context.beginPath();
      let penDown = false;
      coordinates.map(visible).forEach((point) => {
        if (!point) { penDown = false; return; }
        if (!penDown) { context.moveTo(...point); penDown = true; } else context.lineTo(...point);
      });
      context.strokeStyle = color;
      context.lineWidth = thickness;
      context.lineCap = "round";
      context.lineJoin = "round";
      context.setLineDash(dash);
      context.stroke();
      context.setLineDash([]);
    };
    for (let i = 0; i < fractions.length - 1; i += 1) {
      const settings = cameraPlan.get(cameraKey(stops[i], stops[i + 1])) || {};
      const thickness = Math.max(2, width * 0.0018) * (Math.max(1, Math.min(12, Number(settings.weight) || 4)) / 4);
      const dash = settings.lineStyle === "dashed"
        ? [thickness * 3, thickness * 2]
        : settings.lineStyle === "dotted" ? [1, thickness * 2] : [];
      strokePath(routeCoordinatesBetween(fractions[i], fractions[i + 1]), settings.color || "#e89562", thickness, dash);
    }
    if (progress > 0) strokePath(routeCoordinatesBetween(0, progress), "#ffc38f", Math.max(3, width * 0.0026));

    const markerPositions = stopMarkerPositions(progress);
    stops.forEach((stop, index) => {
      const point = visible(markerPositions[index]);
      if (!point) return;
      const radius = Math.max(7, width * 0.006);
      context.beginPath();
      context.arc(point[0], point[1], radius, 0, Math.PI * 2);
      context.fillStyle = stop.color || "#a9ecce";
      context.fill();
      context.strokeStyle = "#e8eee9";
      context.lineWidth = Math.max(2, width * 0.0013);
      context.stroke();
      if (!fullScreen && elements.showExportStopLabels.checked) {
        context.fillStyle = "#e8eee9";
        context.font = `500 ${Math.max(12, width * 0.009)}px sans-serif`;
        context.fillText(`${stop.icon}  ${(stop.label || stop.name).slice(0, 24)}`, point[0] + radius * 1.6, point[1] - radius * 1.3);
        if (index === 0 || index === stops.length - 1) {
          context.fillStyle = "#a9ecce";
          context.font = `500 ${Math.max(9, width * 0.006)}px monospace`;
          context.fillText(index === 0 ? "START" : "FINISH", point[0] + radius * 1.6, point[1] + radius * 1.4);
        }
      }
    });

    const traveler = pointOnRoute(progress);
    const travelerPoint = visible(traveler);
    if (elements.showFollowMarker.checked && travelerPoint) {
      const radius = Math.max(8, width * 0.007) * (Number(elements.followMarkerSize.value) / 38);
      context.beginPath();
      context.arc(travelerPoint[0], travelerPoint[1], radius * 2.2, 0, Math.PI * 2);
      context.fillStyle = "#ffc38f25";
      context.fill();
      context.beginPath();
      context.arc(travelerPoint[0], travelerPoint[1], radius, 0, Math.PI * 2);
      context.fillStyle = elements.followMarkerColor.value;
      context.fill();
      context.strokeStyle = "#fff1df";
      context.lineWidth = 2;
      context.stroke();
      context.fillStyle = "#17241f";
      context.font = `600 ${Math.max(10, width * 0.008)}px sans-serif`;
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(elements.followMarkerIcon.value.trim() || "✦", travelerPoint[0], travelerPoint[1]);
      context.textAlign = "left";
      context.textBaseline = "alphabetic";
    }
    if (view === "2d") context.restore();

    const attribution = terrain
      ? "Map data © OpenStreetMap contributors, SRTM | Map style © OpenTopoMap (CC-BY-SA)"
      : "Map data © OpenStreetMap contributors";
    if (fullScreen) {
      const fontSize = Math.max(8, width * 0.0035);
      const padding = Math.max(3, fontSize * 0.45);
      const maxWidth = width * 0.7;
      context.font = `400 ${fontSize}px sans-serif`;
      const textWidth = Math.min(context.measureText(attribution).width, maxWidth);
      const creditWidth = textWidth + padding * 2;
      const creditHeight = fontSize + padding * 2;
      context.fillStyle = "#101a22cc";
      context.fillRect(width - creditWidth, height - creditHeight, creditWidth, creditHeight);
      context.fillStyle = "#e8eee9";
      context.textAlign = "right";
      context.fillText(attribution, width - padding, height - padding, maxWidth);
      context.textAlign = "left";
    } else {
      const barY = height * 0.91;
      context.fillStyle = "#a9ecce28";
      context.fillRect(margin, barY, width - margin * 2, Math.max(3, height * 0.003));
      context.fillStyle = "#a9ecce";
      context.fillRect(margin, barY, (width - margin * 2) * progress, Math.max(3, height * 0.003));
      context.fillStyle = "#dce5df";
      context.font = `400 ${Math.max(8, width * 0.005)}px sans-serif`;
      context.fillText(attribution, margin, height * 0.98, width - margin * 2);
    }
  }

  async function exportVideo() {
    if (routeCoordinates.length < 2) return;
    if (!window.MediaRecorder || !elements.canvas.captureStream) {
      elements.exportStatus.textContent = "Video export is not supported in this browser. Try a recent version of Chrome or Firefox.";
      return;
    }
    if (previousRecorder && previousRecorder.state === "recording") {
      elements.exportStatus.textContent = "An export is already in progress.";
      return;
    }

    const [width, height] = elements.resolution.value.split("x").map(Number);
    const exportView = elements.mapView.value;
    const exportTerrain = elements.terrainToggle.checked;
    const exportFullScreen = elements.fullScreenExport.checked;
    const timeline = animationTimeline();
    const durationSeconds = timeline ? timeline.duration : Math.max(1, Math.min(60, Number(elements.duration.value) || 15));
    const firstCamera = cameraForProgress(0);
    elements.exportButton.disabled = true;
    elements.exportStatus.textContent = "Loading map imagery…";
    let mapImageryReady = false;
    try {
      if (exportView === "3d") {
        mapImageryReady = Boolean(await prepareGlobeTexture(exportTerrain));
      } else {
        mapImageryReady = await prepareVisibleMapTiles(firstCamera, width, height, exportTerrain, exportFullScreen);
      }
    } catch (error) {
      elements.exportStatus.textContent = `Map imagery failed to load: ${error.message || "using the fallback map"}`;
    }

    const canvas = elements.canvas;
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { alpha: false });
    const stream = canvas.captureStream(30);
    const mimeType = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find((type) => MediaRecorder.isTypeSupported(type));
    if (!mimeType) {
      stream.getTracks().forEach((track) => track.stop());
      elements.exportStatus.textContent = "This browser cannot encode WebM video.";
      elements.exportButton.disabled = false;
      return;
    }

    const chunks = [];
    let recorder;
    try {
      recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: width >= 3840 ? 18000000 : width >= 1920 ? 8000000 : 4500000 });
    } catch (_error) {
      stream.getTracks().forEach((track) => track.stop());
      elements.exportStatus.textContent = "Could not start the video encoder in this browser.";
      elements.exportButton.disabled = false;
      return;
    }
    previousRecorder = recorder;
    elements.exportStatus.textContent = mapImageryReady
      ? "Recording your route… keep this tab open."
      : "Map tiles unavailable; recording with the fallback map.";
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    recorder.onerror = () => {
      stream.getTracks().forEach((track) => track.stop());
      elements.exportButton.disabled = false;
      elements.exportStatus.textContent = "Video export failed. Please try again at a lower resolution.";
    };
    recorder.onstop = () => {
      stream.getTracks().forEach((track) => track.stop());
      const blob = new Blob(chunks, { type: "video/webm" });
      if (blob.size) {
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `waypoint-route-${new Date().toISOString().slice(0, 10)}.webm`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        elements.exportStatus.textContent = mapImageryReady
          ? `Your ${width >= 3840 ? "4K" : width >= 1920 ? "1080p" : "720p"} WebM video is ready.`
          : "Video ready; map imagery was unavailable, so the fallback map was used.";
      } else {
        elements.exportStatus.textContent = "No video data was recorded. Please try again.";
      }
      elements.exportButton.disabled = routeCoordinates.length < 2;
    };

    const start = performance.now();
    recorder.start(250);
    const render = (now) => {
      const elapsedSeconds = Math.min(durationSeconds, (now - start) / 1000);
      const progress = routeProgressAtTime(elapsedSeconds, timeline);
      drawCanvasFrame(context, width, height, progress, exportView, cameraForProgress(progress), exportTerrain, exportFullScreen);
      if (timelinePlayhead && timeline) timelinePlayhead.value = String(Math.round(elapsedSeconds / durationSeconds * 1000));
      const elapsedProgress = elapsedSeconds / durationSeconds;
      elements.exportStatus.textContent = `Recording your route… ${Math.round(elapsedProgress * 100)}%`;
      if (elapsedSeconds < durationSeconds && recorder.state === "recording") {
        animationFrame = requestAnimationFrame(render);
      } else if (recorder.state === "recording") {
        animationFrame = 0;
        recorder.stop();
      }
    };
    animationFrame = requestAnimationFrame(render);
  }

  elements.searchForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const query = elements.searchInput.value.trim();
    if (query) searchPlace(query);
  });
  elements.routeMode.addEventListener("change", () => {
    setRouteModeHint();
    refreshRoute();
  });
  elements.gpxInput.addEventListener("change", () => importGpx(elements.gpxInput.files[0]));
  elements.exportSettingsButton.addEventListener("click", () => {
    try {
      downloadProject();
    } catch (error) {
      elements.settingsStatus.textContent = `Could not export project settings: ${error.message || "download failed"}`;
    }
  });
  elements.importSettingsButton.addEventListener("click", () => elements.settingsInput.click());
  elements.settingsInput.addEventListener("change", () => importProject(elements.settingsInput.files[0]));
  elements.shareSettingsButton.addEventListener("click", shareProject);
  elements.previewButton.addEventListener("click", previewRoute);
  elements.exportButton.addEventListener("click", exportVideo);
  elements.fitButton.addEventListener("click", () => fitRoute());
  elements.editMapButton.addEventListener("click", () => setMapEditMode(!mapEditMode));
  elements.terrainToggle.addEventListener("change", () => {
    if (!map) return;
    if (elements.terrainToggle.checked) {
      if (map.hasLayer(streetLayer)) map.removeLayer(streetLayer);
      terrainLayer.addTo(map);
    } else {
      if (map.hasLayer(terrainLayer)) map.removeLayer(terrainLayer);
      streetLayer.addTo(map);
    }
    setMapAttribution(elements.terrainToggle.checked);
  });
  elements.mapView.addEventListener("change", () => {
    if (map) setRouteMessage(elements.mapView.value === "3d"
      ? "The interactive map stays 2D; your preview and export use the globe view."
      : "2D map selected.");
  });
  elements.duration.addEventListener("change", () => {
    const duration = Math.max(1, Math.min(60, Number(elements.duration.value) || 15));
    elements.duration.value = String(duration);
    cameraPlan.forEach((settings) => {
      if (settings.defaultDuration) settings.duration = duration;
    });
    renderCameraSegments();
    renderTimeline();
  });
  elements.followStopMarkers.addEventListener("change", () => {
    if (elements.followStopMarkers.checked) {
      updateRouteMarkers(currentRouteProgress);
    } else {
      routeMarkers.forEach((marker, index) => {
        if (stops[index]) marker.setLatLng(displayStopPosition(stops[index], index));
      });
    }
  });
  elements.showFollowMarker.addEventListener("change", () => {
    updateFollowMarker(currentRouteProgress);
  });
  elements.followMarkerIcon.addEventListener("input", () => updateFollowMarker(currentRouteProgress));
  elements.followMarkerColor.addEventListener("input", () => updateFollowMarker(currentRouteProgress));
  elements.followMarkerSize.addEventListener("input", () => {
    elements.followMarkerSizeValue.value = elements.followMarkerSize.value;
    elements.followMarkerSizeValue.textContent = elements.followMarkerSize.value;
    updateFollowMarker(currentRouteProgress);
  });

  setRouteModeHint();
  initMap();
  renderStops();
})();
