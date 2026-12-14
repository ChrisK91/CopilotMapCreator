import * as maplibregl from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import "maplibre-gl/dist/maplibre-gl.css";
import { setupEditor } from "./controller/editor";
import { setupFiles } from "./controller/files";
import { setupPlayer } from "./controller/player";
import { notify } from "./model/store";

// MapLibre runs tile decoding in a web worker; Vite copies the worker file and gives us its URL.
maplibregl.setWorkerUrl(workerUrl);

setupEditor();
setupPlayer();
setupFiles();
notify("load");
