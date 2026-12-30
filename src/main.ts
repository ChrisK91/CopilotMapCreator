import * as maplibregl from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import { claimSaves, lastTrip, offerRescue, type LastTrip } from "./controller/autosave";
import { setupChrome } from "./controller/chrome";
import { setupEditor } from "./controller/editor";
import { openFromLinks, openVersion, setupFiles } from "./controller/files";
import { setupHistory } from "./controller/history";
import { setupVersions } from "./controller/versions";
import { setupPlayer } from "./controller/player";
import { CONTOUR_SCHEME } from "./model/contours";
import { notify, store } from "./model/store";
import { contourTile } from "./services/contours";
import { fillIcons, isPhone } from "./view/dom";

// MapLibre runs tile decoding in a web worker; Vite copies the worker file and gives us its URL.
maplibregl.setWorkerUrl(workerUrl);
maplibregl.addProtocol(CONTOUR_SCHEME, contourTile);

// Icons of buttons written in index.html (data-icon), before anything reads their words.
fillIcons();
setupChrome();

// Pick up where the last visit ended. Everything that edits or saves starts only once the last trip is there with its
// pictures and tracks: an earlier save would lose them. Also with a shared link, which opens over it afterwards.
claimSaves();
const last = lastTrip();
if (last instanceof Promise) void last.then(start);
else start(last);

function start(last: LastTrip) {
  setupEditor();
  setupPlayer();
  setupFiles();
  setupHistory();
  setupVersions(openVersion);
  last.say();
  if (last.project?.stops.length) {
    store.project = last.project;
  } else if (isPhone()) {
    // Phones often fail to export 1080p, so new trips start at 720p there.
    store.project.video.quality = 720;
  }
  notify("load");
  offerRescue();
  openFromLinks(last.lost);
}
