(function () {
  "use strict";

  const MAX_STOPS = 50;
  const MAX_ROUTED_STOPS = 25;
  const MAX_GPX_POINTS = 10000;
  const MAX_GPX_BYTES = 5 * 1024 * 1024;
  const stops = [];
  let map;
  let routeLines = [];
  let routeMarkers = [];
  let movingMarker;
  let routeCoordinates = [];
  let importedTrack = null;
  let routeRequest = 0;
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
  const cameraPlan = new Map();
  let terrainLayer;
  let streetLayer;

  const elements = {
    searchForm: document.querySelector("#search-form"),
    searchInput: document.querySelector("#place-search"),
    mode: document.querySelector("#stop-mode"),
    label: document.querySelector("#stop-label"),
    cameraZoom: document.querySelector("#camera-zoom"),
    cameraZoomValue: document.querySelector("#camera-zoom-value"),
    cameraSegments: document.querySelector("#camera-segments"),
    stopList: document.querySelector("#stop-list"),
    stopCount: document.querySelector("#stop-count"),
    routeStatus: document.querySelector("#route-status"),
    routeMode: document.querySelector("#route-mode"),
    routeModeHint: document.querySelector("#route-mode-hint"),
    gpxInput: document.querySelector("#gpx-file"),
    resolution: document.querySelector("#resolution"),
    duration: document.querySelector("#duration"),
    easing: document.querySelector("#easing"),
    mapView: document.querySelector("#map-view"),
    followStopMarkers: document.querySelector("#follow-stop-markers"),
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

  function makeMarkerIcon(emoji, isMoving, color = "#a9ecce") {
    const marker = document.createElement("span");
    marker.textContent = emoji;
    marker.style.setProperty("--marker-color", color);
    return L.divIcon({
      className: isMoving ? "moving-route-marker" : "route-stop-marker",
      html: marker,
      iconSize: isMoving ? [38, 38] : [30, 30],
      iconAnchor: isMoving ? [19, 19] : [15, 15]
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
    map.on("click", (event) => {
      if (elements.routeMode.value !== "manual") return;
      const { lat, lng } = event.latlng;
      if (!validPoint(lat, lng)) return;
      addStop({ name: `Manual point ${stops.length + 1}`, lat, lng, icon: "📍" });
      setRouteMessage("Manual route point added.");
    });
  }

  function renderStops() {
    cachedStopFractions = null;
    elements.stopList.replaceChildren();
    stops.forEach((stop, index) => {
      const item = document.createElement("li");
      item.className = "stop-item";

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
      editSummary.textContent = "Edit label and marker";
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
      edit.append(editSummary, editFields);

      item.append(marker, description, remove, edit);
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
  }

  function cameraKey(from, to) {
    return `${from.id}|${to.id}`;
  }

  function renderCameraSegments() {
    elements.cameraSegments.replaceChildren();
    if (stops.length < 2) {
      const hint = document.createElement("p");
      hint.className = "hint";
      hint.textContent = "Add two stops to set how the camera moves between them.";
      elements.cameraSegments.append(hint);
      return;
    }

    for (let i = 0; i < stops.length - 1; i += 1) {
      const from = stops[i];
      const to = stops[i + 1];
      const key = cameraKey(from, to);
      if (!cameraPlan.has(key)) {
        cameraPlan.set(key, {
          mode: "follow",
          place: "",
          lat: null,
          lng: null,
          duration: Number(elements.duration.value) || 15,
          defaultDuration: true,
          color: "#e89562",
          lineStyle: "solid",
          weight: 4
        });
      }
      const settings = cameraPlan.get(key);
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

      elements.cameraSegments.append(leg);
    }
  }

  function addStop(place) {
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
    refreshRoute();
  }

  function removeStop(id) {
    const index = stops.findIndex((stop) => stop.id === id);
    if (index === -1) return;
    stops.splice(index, 1);
    importedTrack = null;
    renderStops();
    refreshRoute();
  }

  async function snapStopsToRail(waypoints) {
    const aroundQueries = stops.map((stop) =>
      `way(around:300,${stop.lat},${stop.lng})["railway"~"^(rail|light_rail|subway|tram|narrow_gauge)$"];`
    );
    const query = `[out:json][timeout:25];(${aroundQueries.join("")});out geom;`;
    const response = await fetch("https://overpass-api.de/api/interpreter", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
      body: `data=${encodeURIComponent(query)}`
    });
    if (!response.ok) throw new Error("Rail data is unavailable.");
    const responseText = await response.text();
    if (responseText.length > 5 * 1024 * 1024) throw new Error("Rail data response was too large.");
    const data = JSON.parse(responseText);
    const railWays = (data.elements || []).filter((element) => element.geometry && element.geometry.length > 1);
    if (!railWays.length) throw new Error("No nearby rail tracks were found.");
    return waypoints.map(([lat, lng]) => {
      let closest = null;
      let closestDistance = Infinity;
      railWays.forEach((way) => {
        way.geometry.slice(1).forEach((point, index) => {
          const first = way.geometry[index];
          const meanLat = (lat + first.lat + point.lat) / 3;
          const scaleLng = Math.cos(meanLat * Math.PI / 180);
          const dx = (point.lon - first.lon) * scaleLng;
          const dy = point.lat - first.lat;
          const denominator = dx * dx + dy * dy;
          const ratio = denominator ? Math.max(0, Math.min(1, (((lng - first.lon) * scaleLng * dx) + ((lat - first.lat) * dy)) / denominator)) : 0;
          const snappedLat = first.lat + (point.lat - first.lat) * ratio;
          const snappedLng = first.lon + (point.lon - first.lon) * ratio;
          const distance = Math.hypot((snappedLat - lat), (snappedLng - lng) * scaleLng);
          if (distance < closestDistance) {
            closestDistance = distance;
            closest = [snappedLat, snappedLng];
          }
        });
      });
      if (!closest || closestDistance > 0.003) throw new Error("A stop is too far from a mapped rail track to snap safely.");
      return closest;
    });
  }

  function setRouteModeHint() {
    const hints = {
      straight: "Connects stops with direct straight lines; no route service is used.",
      manual: "Click the map to add route points; each click adds a stop along your hand-drawn path.",
      road: "Road routing uses the public OSRM demo service.",
      cycle: "Cycling routes use a community routing service and may be unavailable.",
      rail: "Snaps each stop to a nearby mapped railway; lines between stops remain straight."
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
    if (elements.routeMode.value === "rail" && routeCoordinates.length === stops.length) return routeCoordinates[index];
    return [stop.lat, stop.lng];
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

  function drawRoute() {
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
      const marker = L.marker(displayStopPosition(stop, index), { icon: makeMarkerIcon(stop.icon, false, stop.color) })
        .bindTooltip(tooltip, { direction: "top", offset: [0, -9] })
        .addTo(map);
      routeMarkers.push(marker);
    });
    renderStops();
    if (routeCoordinates.length && stops.length) fitRoute(false);
  }

  async function refreshRoute() {
    const requestId = ++routeRequest;
    cachedStopFractions = null;
    stopPreview();
    elements.exportStatus.textContent = "";
    if (importedTrack) {
      routeCoordinates = importedTrack.slice();
      drawRoute();
      setRouteMessage(`GPX route loaded · ${routeCoordinates.length} track points`);
      return;
    }
    const waypoints = stops.map((stop) => [stop.lat, stop.lng]);
    if (waypoints.length < 2) {
      routeCoordinates = waypoints;
      drawRoute();
      setRouteMessage(waypoints.length ? "Add another stop to create a route." : "Search for a place to add your first stop.");
      return;
    }

    const routeMode = elements.routeMode.value;
    if (routeMode === "straight" || routeMode === "manual") {
      routeCoordinates = waypoints;
      drawRoute();
      setRouteMessage(routeMode === "manual"
        ? "Manual route ready. Click the map to add route points."
        : "Straight-line route ready.");
      return;
    }

    setRouteMessage(routeMode === "rail" ? "Finding nearby train tracks…" : routeMode === "cycle" ? "Finding a cycling route…" : "Finding a road route…");
    try {
      if (waypoints.length > MAX_ROUTED_STOPS) throw new Error(`Public routing supports up to ${MAX_ROUTED_STOPS} stops at a time.`);
      if (routeMode === "rail") {
        const snappedPoints = await snapStopsToRail(waypoints);
        if (requestId !== routeRequest) return;
        routeCoordinates = snappedPoints;
        drawRoute();
        setRouteMessage("Stops snapped to nearby rail tracks. Sections between them are straight lines.");
        return;
      }
      const path = stops.map((stop) => `${stop.lng},${stop.lat}`).join(";");
      const router = routeMode === "cycle"
        ? "https://routing.openstreetmap.de/routed-bike/route/v1/driving"
        : "https://router.project-osrm.org/route/v1/driving";
      const response = await fetch(`${router}/${path}?overview=full&geometries=geojson&steps=false`);
      if (!response.ok) throw new Error(routeMode === "cycle" ? "Cycling routing is unavailable." : "Road routing is unavailable.");
      const data = await response.json();
      if (data.code !== "Ok" || !data.routes || !data.routes[0]) {
        throw new Error(routeMode === "cycle" ? "No cycling route was found." : "No road route was found.");
      }
      if (requestId !== routeRequest) return;
      routeCoordinates = data.routes[0].geometry.coordinates.map(([lng, lat]) => [lat, lng]);
      drawRoute();
      setRouteMessage(routeMode === "cycle" ? "Cycling route ready." : "Road route ready.");
    } catch (error) {
      if (requestId !== routeRequest) return;
      routeCoordinates = waypoints;
      drawRoute();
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
        return [lat1 + (lat2 - lat1) * ratio, lng1 + (lng2 - lng1) * ratio];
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
        const length = Math.hypot(lat2 - lat1, (lng2 - lng1) * Math.cos((lat1 + lat2) * Math.PI / 360));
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
        const distance = Math.hypot(lat - stop.lat, (lng - stop.lng) * Math.cos(stop.lat * Math.PI / 180));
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
      legs.push({ startTime, duration, startProgress: fractions[i], endProgress: fractions[i + 1] });
      startTime += duration;
    }
    return { legs, duration: startTime };
  }

  function routeProgressAtTime(elapsedSeconds, timeline) {
    if (!timeline || !timeline.legs.length) {
      const duration = Math.max(1, Number(elements.duration.value) || 15);
      return easedProgress(Math.min(1, elapsedSeconds / duration));
    }
    const leg = timeline.legs.find((item) => elapsedSeconds < item.startTime + item.duration) || timeline.legs[timeline.legs.length - 1];
    const legProgress = Math.min(1, Math.max(0, (elapsedSeconds - leg.startTime) / leg.duration));
    return leg.startProgress + (leg.endProgress - leg.startProgress) * easedProgress(legProgress);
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
    const zoom = Number(elements.cameraZoom.value) || 4;
    const fractions = stopRouteFractions();
    const legIndex = routeLegIndexForProgress(progress, fractions);
    const start = fractions[legIndex] || 0;
    const end = fractions[legIndex + 1] || 1;
    const setting = stops.length > legIndex + 1
      ? cameraPlan.get(cameraKey(stops[legIndex], stops[legIndex + 1]))
      : null;
    const isFixed = setting && setting.mode === "fixed";
    const center = isFixed
      ? setting.lat === null ? midpoint(stops[legIndex], stops[legIndex + 1]) : [setting.lat, setting.lng]
      : pointOnRoute(progress);
    return { mode: isFixed ? "fixed" : "follow", center, zoom, legIndex, legProgress: end > start ? (progress - start) / (end - start) : 1 };
  }

  function midpoint(first, second) {
    return [(first.lat + second.lat) / 2, (first.lng + second.lng) / 2];
  }

  function easedProgress(progress) {
    return elements.easing.value === "linear" ? progress : progress * progress * (3 - 2 * progress);
  }

  function stopPreview(updateLabel = true) {
    previewRequest += 1;
    previewPreparing = false;
    if (animationFrame) cancelAnimationFrame(animationFrame);
    animationFrame = 0;
    elements.previewStage.hidden = true;
    if (movingMarker && map) map.removeLayer(movingMarker);
    movingMarker = null;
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
    movingMarker = L.marker(routeCoordinates[0], { icon: makeMarkerIcon("✦", true), interactive: false }).addTo(map);
    const tick = (now) => {
      const elapsed = Math.min(duration / 1000, (now - start) / 1000);
      const progress = routeProgressAtTime(elapsed, timeline);
      const camera = cameraForProgress(progress);
      movingMarker.setLatLng(pointOnRoute(progress));
      updateRouteMarkers(progress);
      if (camera.legIndex !== previousCameraLeg || (camera.mode === "follow" && now - lastCameraUpdate >= 100)) {
        map.panTo(camera.center, { animate: true, duration: 0.18, easeLinearity: 0.25 });
        lastCameraUpdate = now;
      }
      previousCameraLeg = camera.legIndex;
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

  function drawCanvasFrame(context, width, height, progress, view, camera) {
    const background = context.createLinearGradient(0, 0, width, height);
    background.addColorStop(0, "#10262b");
    background.addColorStop(1, "#17202a");
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);

    const titleSize = Math.max(19, width * 0.027);
    const margin = width * 0.075;
    context.fillStyle = "#a9ecce";
    context.font = `500 ${Math.max(11, width * 0.009)}px monospace`;
    context.fillText("WAYPOINT  /  JOURNEY FILM", margin, height * 0.09);
    context.fillStyle = "#e7eee9";
    context.font = `600 ${titleSize}px sans-serif`;
    const routeTitle = stops.length > 1 ? `${stops[0].name}  →  ${stops[stops.length - 1].name}` : "My travel route";
    context.fillText(routeTitle.slice(0, 64), margin, height * 0.15);

    const left = margin;
    const top = height * 0.21;
    const right = width - margin;
    const bottom = height * 0.85;
    const mapWidth = right - left;
    const mapHeight = bottom - top;
    let project;
    let globeRadius;
    let visible;

    if (view === "3d") {
      const cx = width / 2;
      const cy = top + mapHeight / 2;
      globeRadius = Math.min(mapWidth * 0.41, mapHeight * 0.48) * Math.min(1.7, Math.max(0.65, 2 ** ((camera ? camera.zoom : 4) - 4) * 0.2));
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
      context.restore();
      context.beginPath();
      context.arc(cx, cy, globeRadius, 0, Math.PI * 2);
      context.strokeStyle = "#b1d5c373";
      context.lineWidth = Math.max(1, width * 0.001);
      context.stroke();
      visible = (point) => project(point);
    } else {
      let coords = routeCoordinates.length ? routeCoordinates : stops.map((stop) => [stop.lat, stop.lng]);
      let unwrapped = [];
      coords.forEach(([lat, lng], index) => {
        let adjusted = lng;
        if (index) {
          while (adjusted - unwrapped[index - 1][1] > 180) adjusted -= 360;
          while (adjusted - unwrapped[index - 1][1] < -180) adjusted += 360;
        }
        unwrapped.push([lat, adjusted]);
      });
      let minLat = Infinity;
      let maxLat = -Infinity;
      let minLng = Infinity;
      let maxLng = -Infinity;
      for (const [lat, lng] of unwrapped) {
        minLat = Math.min(minLat, lat);
        maxLat = Math.max(maxLat, lat);
        minLng = Math.min(minLng, lng);
        maxLng = Math.max(maxLng, lng);
      }
      const latPadding = Math.max((maxLat - minLat) * 0.2, 2);
      const lngPadding = Math.max((maxLng - minLng) * 0.2, 2);
      minLat = Math.max(-85, minLat - latPadding);
      maxLat = Math.min(85, maxLat + latPadding);
      minLng -= lngPadding;
      maxLng += lngPadding;
      const midLat = (maxLat + minLat) / 2;
      const centerLat = camera ? camera.center[0] : (maxLat + minLat) / 2;
      const centerLng = camera ? camera.center[1] : (maxLng + minLng) / 2;
      const cosLat = Math.max(0.15, Math.cos((camera ? centerLat : midLat) * Math.PI / 180));
      const spanLng = Math.max((maxLng - minLng) * cosLat, 1);
      const spanLat = Math.max(maxLat - minLat, 1);
      const zoomSpan = camera ? 360 / (2 ** (camera.zoom - 1)) : 0;
      const zoomLatSpan = camera ? 170 / (2 ** (camera.zoom - 1)) : 0;
      const scale = camera
        ? Math.min(mapWidth / Math.max(zoomSpan * Math.max(0.15, Math.cos(centerLat * Math.PI / 180)), 1), mapHeight / Math.max(zoomLatSpan, 1))
        : Math.min(mapWidth / spanLng, mapHeight / spanLat);
      const centerX = (left + right) / 2;
      const centerY = (top + bottom) / 2;
      project = ([lat, lng]) => {
        let adjusted = lng;
        while (adjusted - centerLng > 180) adjusted -= 360;
        while (adjusted - centerLng < -180) adjusted += 360;
        return [centerX + (adjusted - centerLng) * cosLat * scale, centerY - (lat - centerLat) * scale];
      };
      context.save();
      context.beginPath();
      context.rect(left, top, mapWidth, mapHeight);
      context.clip();
      context.strokeStyle = "#9dcdb21c";
      context.lineWidth = Math.max(1, width * 0.0006);
      for (let i = 0; i <= 8; i += 1) {
        const x = left + mapWidth * i / 8;
        const y = top + mapHeight * i / 6;
        context.beginPath(); context.moveTo(x, top); context.lineTo(x, bottom); context.stroke();
        if (i <= 6) { context.beginPath(); context.moveTo(left, y); context.lineTo(right, y); context.stroke(); }
      }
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
      context.fillStyle = "#e8eee9";
      context.font = `500 ${Math.max(12, width * 0.009)}px sans-serif`;
      context.fillText(`${stop.icon}  ${(stop.label || stop.name).slice(0, 24)}`, point[0] + radius * 1.6, point[1] - radius * 1.3);
      if (index === 0 || index === stops.length - 1) {
        context.fillStyle = "#a9ecce";
        context.font = `500 ${Math.max(9, width * 0.006)}px monospace`;
        context.fillText(index === 0 ? "START" : "FINISH", point[0] + radius * 1.6, point[1] + radius * 1.4);
      }
    });

    const traveler = pointOnRoute(progress);
    const travelerPoint = visible(traveler);
    if (travelerPoint) {
      const radius = Math.max(8, width * 0.007);
      context.beginPath();
      context.arc(travelerPoint[0], travelerPoint[1], radius * 2.2, 0, Math.PI * 2);
      context.fillStyle = "#ffc38f25";
      context.fill();
      context.beginPath();
      context.arc(travelerPoint[0], travelerPoint[1], radius, 0, Math.PI * 2);
      context.fillStyle = "#ffc38f";
      context.fill();
      context.strokeStyle = "#fff1df";
      context.lineWidth = 2;
      context.stroke();
    }
    if (view === "2d") context.restore();

    const barY = height * 0.91;
    context.fillStyle = "#a9ecce28";
    context.fillRect(margin, barY, width - margin * 2, Math.max(3, height * 0.003));
    context.fillStyle = "#a9ecce";
    context.fillRect(margin, barY, (width - margin * 2) * progress, Math.max(3, height * 0.003));
    context.fillStyle = "#91a09c";
    context.font = `400 ${Math.max(10, width * 0.007)}px monospace`;
    context.fillText(view === "3d" ? "ORTHOGRAPHIC GLOBE" : "ROUTE FILM  ·  2D", margin, height * 0.95);
    context.textAlign = "right";
    context.fillText(`${Math.round(progress * 100)}%`, width - margin, height * 0.95);
    context.textAlign = "left";
  }

  function exportVideo() {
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
    const timeline = animationTimeline();
    const durationSeconds = timeline ? timeline.duration : Math.max(1, Math.min(60, Number(elements.duration.value) || 15));
    const canvas = elements.canvas;
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { alpha: false });
    const stream = canvas.captureStream(30);
    const mimeType = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find((type) => MediaRecorder.isTypeSupported(type));
    if (!mimeType) {
      stream.getTracks().forEach((track) => track.stop());
      elements.exportStatus.textContent = "This browser cannot encode WebM video.";
      return;
    }

    const chunks = [];
    let recorder;
    try {
      recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: width >= 3840 ? 18000000 : width >= 1920 ? 8000000 : 4500000 });
    } catch (_error) {
      stream.getTracks().forEach((track) => track.stop());
      elements.exportStatus.textContent = "Could not start the video encoder in this browser.";
      return;
    }
    previousRecorder = recorder;
    elements.exportButton.disabled = true;
    elements.exportStatus.textContent = "Recording your route… keep this tab open.";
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
        elements.exportStatus.textContent = `Your ${width >= 3840 ? "4K" : width >= 1920 ? "1080p" : "720p"} WebM video is ready.`;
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
      drawCanvasFrame(context, width, height, progress, elements.mapView.value, cameraForProgress(progress));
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
  elements.previewButton.addEventListener("click", previewRoute);
  elements.exportButton.addEventListener("click", exportVideo);
  elements.fitButton.addEventListener("click", () => fitRoute());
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
  });
  elements.followStopMarkers.addEventListener("change", () => {
    if (!elements.followStopMarkers.checked) {
      routeMarkers.forEach((marker, index) => {
        if (stops[index]) marker.setLatLng(displayStopPosition(stops[index], index));
      });
    }
  });
  elements.cameraZoom.addEventListener("input", () => {
    elements.cameraZoomValue.value = elements.cameraZoom.value;
    elements.cameraZoomValue.textContent = elements.cameraZoom.value;
  });

  setRouteModeHint();
  initMap();
  renderStops();
})();
