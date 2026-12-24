import * as maplibregl from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import { setupChrome } from "./controller/chrome";
import { setupEditor } from "./controller/editor";
import { setupFiles } from "./controller/files";
import { savedProject, setupHistory } from "./controller/history";
import { setupVersions } from "./controller/versions";
import { setupPlayer } from "./controller/player";
import { CONTOUR_SCHEME } from "./model/contours";
import { notify, store } from "./model/store";
import { contourTile } from "./services/contours";
import { fillIcons, isPhone, setStatus } from "./view/dom";

// MapLibre runs tile decoding in a web worker; Vite copies the worker file and gives us its URL.
maplibregl.setWorkerUrl(workerUrl);
maplibregl.addProtocol(CONTOUR_SCHEME, contourTile);

// Icons of buttons written in index.html (data-icon), before anything reads their words.
fillIcons();
setupChrome();
setupEditor();
setupPlayer();
setupFiles();
setupHistory();
setupVersions();

// Pick up where the last visit ended (a shared link wins; it loads itself).
const saved = location.hash.startsWith("#trip=") ? null : savedProject();
if (saved?.stops.length) {
  store.project = saved;
  setStatus("Welcome back! Your last trip is restored. Start over from the ⋯ menu.");
} else if (isPhone()) {
  // Phones often fail to export 1080p, so new trips start at 720p there.
  store.project.video.quality = 720;
}
notify("load");
