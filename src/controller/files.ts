import { lostLooks, readProject, serializeProject } from "../model/project";
import { notify, store } from "../model/store";
import { $, download, setStatus } from "../view/dom";
import { compress, decompress } from "./links";

const MAX_PROJECT_BYTES = 50 * 1024 * 1024;
/** A link's trip, unpacked: nobody makes bigger ones (`MAX_LINK_LENGTH`), so this only stops hostile links. */
const MAX_LINK_TRIP = 5 * 1024 * 1024;
/** Longer links get cut off by some messengers; bigger projects (long GPX tracks) are shared as a file. */
const MAX_LINK_LENGTH = 30000;
const LINK_PREFIX = "#trip=";

function projectJson() {
  return JSON.stringify(serializeProject(store.project));
}

function projectFile(type = "application/json") {
  return new File([projectJson()], `waypoint-project-${new Date().toISOString().slice(0, 10)}.json`, { type });
}

// ---- Links: the whole project, compressed into the part after "#" ----------
// The part after "#" never reaches a server, so a shared trip stays between the people who have the link.

async function shareLink(): Promise<string> {
  return `${location.origin}${location.pathname}${LINK_PREFIX}${await compress(projectJson())}`;
}

/** A warning for a file this app would refuse to open again, "" for any other. */
const tooBig = (file: File) => (file.size > MAX_PROJECT_BYTES ? ` But at ${Math.ceil(file.size / 1024 / 1024)} MB it is too big to open here again (50 MB at most): take out some photos and save it once more.` : "");

/** Reads and opens a project; returns what of it was missing, for the message ("" for nothing). */
function open(json: string): string {
  const data = JSON.parse(json);
  store.project = readProject(data);
  store.activeTeam = 0;
  const lost = lostLooks(data, store.project);
  notify("load");
  return lost ? ` ${lost === 1 ? "One map look is" : `${lost} map looks are`} missing in it: the video's look shows there.` : "";
}

/** Opens a project from a shared link, then removes it from the address bar. */
async function openFromLink() {
  if (!location.hash.startsWith(LINK_PREFIX)) return;
  try {
    const missing = open(await decompress(location.hash.slice(LINK_PREFIX.length), MAX_LINK_TRIP));
    setStatus(`Opened the shared trip.${missing}`);
  } catch {
    setStatus("This link doesn't contain a valid trip. It may have been cut off when it was sent.");
  }
  history.replaceState(null, "", location.pathname + location.search);
}

/** Shares a link to the trip; falls back to a file for big projects, and to copying or saving where sharing is missing. */
async function share() {
  try {
    const url = await shareLink();
    if (url.length <= MAX_LINK_LENGTH) {
      if (navigator.share) return await navigator.share({ title: "Waypoint trip", url });
      await navigator.clipboard.writeText(url);
      return setStatus("Link copied. Anyone with the link can open this trip.");
    }
    // Many share targets accept only plain text files, not JSON.
    const file = projectFile("text/plain");
    if (navigator.canShare?.({ files: [file] })) return await navigator.share({ files: [file], title: "Waypoint trip" });
    download(projectFile(), file.name);
    setStatus(`This trip is too big for a link, so it was saved as a file. Send that file instead.${tooBig(file)}`);
  } catch (error) {
    if ((error as Error).name === "AbortError") return;
    download(projectFile(), projectFile().name);
    setStatus("Sharing didn't work here, so the trip was saved as a file instead.");
  }
}

/** Save, open and share projects. Old files from the first version still open. */
export function setupFiles() {
  const input = $<HTMLInputElement>("#project-file");
  $("#save-project").addEventListener("click", () => {
    const file = projectFile();
    download(file, file.name);
    setStatus(tooBig(file) ? `Project saved as JSON.${tooBig(file)}` : "Project saved as JSON. Open it again any time.");
  });
  $("#open-project").addEventListener("click", () => input.click());
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    try {
      if (file.size > MAX_PROJECT_BYTES) throw new Error("Project files can be up to 50 MB.");
      const missing = open(await file.text());
      setStatus(`Opened ${file.name}.${missing}`);
    } catch (error) {
      setStatus(error instanceof SyntaxError ? "This file is not valid JSON." : (error as Error).message);
    }
  });

  $("#share-project").addEventListener("click", share);
  $("#share-item").addEventListener("click", share);
  openFromLink();
  window.addEventListener("hashchange", openFromLink);
}
