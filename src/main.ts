import * as maplibregl from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import { setupChrome } from "./controller/chrome";
import { setupEditor } from "./controller/editor";
import { setupFiles } from "./controller/files";
import { savedProject, setupHistory } from "./controller/history";
import { setupPlayer } from "./controller/player";
import { notify, store } from "./model/store";
import { setStatus } from "./view/dom";

// MapLibre runs tile decoding in a web worker; Vite copies the worker file and gives us its URL.
maplibregl.setWorkerUrl(workerUrl);

setupChrome();
setupEditor();
setupPlayer();
setupFiles();
setupHistory();

// Pick up where the last visit ended (a shared link wins; it loads itself).
const saved = location.hash.startsWith("#trip=") ? null : savedProject();
if (saved?.stops.length) {
  store.project = saved;
  setStatus("Welcome back! Your last trip is restored. Start over from the ⋯ menu.");
}
notify("load");
