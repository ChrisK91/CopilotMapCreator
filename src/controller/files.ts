import { readProject, serializeProject } from "../model/project";
import { notify, store } from "../model/store";
import { $, download, setStatus } from "../view/dom";

const MAX_PROJECT_BYTES = 5 * 1024 * 1024;

function projectFile() {
  const json = JSON.stringify(serializeProject(store.project), null, 2);
  return new File([json], `waypoint-project-${new Date().toISOString().slice(0, 10)}.json`, { type: "application/json" });
}

/** Save, open and share project files (JSON). Old files from the first version still open. */
export function setupFiles() {
  const input = $<HTMLInputElement>("#project-file");
  $("#save-project").addEventListener("click", () => {
    const file = projectFile();
    download(file, file.name);
    setStatus("Project saved as JSON. Open it again any time.");
  });
  $("#open-project").addEventListener("click", () => input.click());
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    try {
      if (file.size > MAX_PROJECT_BYTES) throw new Error("Project files can be up to 5 MB.");
      store.project = readProject(JSON.parse(await file.text()));
      notify("load");
      setStatus(`Opened ${file.name}.`);
    } catch (error) {
      setStatus(error instanceof SyntaxError ? "This file is not valid JSON." : (error as Error).message);
    }
  });

  // Sharing files works on most phones; the button only shows where it is supported.
  const share = $("#share-project");
  share.hidden = !navigator.canShare?.({ files: [projectFile()] });
  share.addEventListener("click", async () => {
    try {
      await navigator.share({ files: [projectFile()], title: "Waypoint route" });
    } catch (error) {
      if ((error as Error).name !== "AbortError") setStatus("Sharing is not available here. Use Save instead.");
    }
  });
}
