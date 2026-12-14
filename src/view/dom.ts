/** Sucht ein Element, das in index.html vorhanden sein muss. */
function query<T extends HTMLElement>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Element ${selector} fehlt in index.html`);
  return element;
}

/** Alle festen Elemente der Seite, einmal typisiert. */
export const elements = {
  searchForm: query<HTMLFormElement>("#search-form"),
  searchInput: query<HTMLInputElement>("#place-search"),
  mode: query<HTMLSelectElement>("#stop-mode"),
  label: query<HTMLInputElement>("#stop-label"),
  timelineControl: query<HTMLElement>("#timeline-control"),
  stopList: query<HTMLOListElement>("#stop-list"),
  stopCount: query<HTMLElement>("#stop-count"),
  routeStatus: query<HTMLElement>("#route-status"),
  editMapButton: query<HTMLButtonElement>("#edit-map-button"),
  routeMode: query<HTMLSelectElement>("#route-mode"),
  routeModeHint: query<HTMLElement>("#route-mode-hint"),
  gpxInput: query<HTMLInputElement>("#gpx-file"),
  resolution: query<HTMLSelectElement>("#resolution"),
  duration: query<HTMLInputElement>("#duration"),
  mapView: query<HTMLSelectElement>("#map-view"),
  fullScreenExport: query<HTMLInputElement>("#full-screen-export"),
  showExportHeadline: query<HTMLInputElement>("#show-export-headline"),
  exportHeadline: query<HTMLInputElement>("#export-headline"),
  showExportSubtitle: query<HTMLInputElement>("#show-export-subtitle"),
  exportSubtitle: query<HTMLInputElement>("#export-subtitle"),
  showExportStopLabels: query<HTMLInputElement>("#show-export-stop-labels"),
  followStopMarkers: query<HTMLInputElement>("#follow-stop-markers"),
  showFollowMarker: query<HTMLInputElement>("#show-follow-marker"),
  followMarkerIcon: query<HTMLInputElement>("#follow-marker-icon"),
  followMarkerColor: query<HTMLInputElement>("#follow-marker-color"),
  followMarkerSize: query<HTMLInputElement>("#follow-marker-size"),
  followMarkerSizeValue: query<HTMLOutputElement>("#follow-marker-size-value"),
  exportSettingsButton: query<HTMLButtonElement>("#export-settings-button"),
  importSettingsButton: query<HTMLButtonElement>("#import-settings-button"),
  shareSettingsButton: query<HTMLButtonElement>("#share-settings-button"),
  settingsInput: query<HTMLInputElement>("#settings-file"),
  settingsStatus: query<HTMLElement>("#settings-status"),
  previewButton: query<HTMLButtonElement>("#preview-button"),
  exportButton: query<HTMLButtonElement>("#export-button"),
  exportStatus: query<HTMLElement>("#export-status"),
  fitButton: query<HTMLButtonElement>("#fit-button"),
  terrainToggle: query<HTMLInputElement>("#terrain-toggle"),
  mapTitle: query<HTMLElement>("#map-title"),
  mapAttribution: query<HTMLElement>("#map-attribution"),
  emptyMap: query<HTMLElement>("#map-empty"),
  previewStage: query<HTMLElement>("#preview-stage"),
  previewCanvas: query<HTMLCanvasElement>("#preview-canvas"),
  canvas: query<HTMLCanvasElement>("#export-canvas"),
};
