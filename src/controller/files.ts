import { readProject, serializeProject } from "../model/project";
import { notify, store } from "../model/store";
import { $, download, setStatus } from "../view/dom";

const MAX_PROJECT_BYTES = 5 * 1024 * 1024;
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

async function compress(text: string): Promise<string> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("deflate-raw"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let binary = "";
  bytes.forEach((byte) => (binary += String.fromCharCode(byte)));
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function decompress(code: string): Promise<string> {
  const binary = atob(code.replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  const reader = stream.pipeThrough(new TextDecoderStream()).getReader();
  let text = "";
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    text += chunk.value;
    if (text.length > MAX_PROJECT_BYTES) throw new Error("This link is too large.");
  }
  return text;
}

async function shareLink(): Promise<string> {
  return `${location.origin}${location.pathname}${LINK_PREFIX}${await compress(projectJson())}`;
}

/** Opens a project from a shared link, then removes it from the address bar. */
async function openFromLink() {
  if (!location.hash.startsWith(LINK_PREFIX)) return;
  try {
    store.project = readProject(JSON.parse(await decompress(location.hash.slice(LINK_PREFIX.length))));
    store.activeTeam = 0;
    notify("load");
    setStatus("Opened the shared trip.");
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
    setStatus("This trip is too big for a link, so it was saved as a file. Send that file instead.");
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
      store.activeTeam = 0;
      notify("load");
      setStatus(`Opened ${file.name}.`);
    } catch (error) {
      setStatus(error instanceof SyntaxError ? "This file is not valid JSON." : (error as Error).message);
    }
  });

  $("#share-project").addEventListener("click", share);
  openFromLink();
  window.addEventListener("hashchange", openFromLink);
}
