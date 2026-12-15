import { emptyProject } from "../model/project";
import { notify, onChange, store } from "../model/store";
import { $, isPhone, setStatus } from "../view/dom";

// The app around the editor: light/dark appearance, the tagline and the "⋯" menu.

const APPEARANCE_KEY = "waypoint-slop:appearance";
const TEAMS_KEY = "waypoint-slop:teams";
const PHOTOS_KEY = "waypoint-slop:photos";

/** Honest about how this app was made. Tap the tagline for another one. */
const TAGLINES = [
  "Running on vibes only",
  "Powered by AI and questionable life choices",
  "Hello Reddit, I made this (and by I, I mean Claude)",
  "Hand-crafted by a language model",
  "Now with 100 % more slop",
  "Vibe-coded with love",
  "Built by Copilot, rebuilt by Claude",
  "Like Jet Lag, minus the budget",
  "Certified artisanal slop",
  "Prompted into existence",
  "No developers were harmed in the making of this app",
  "It works on my GPU",
  "Autocomplete, but make it cartography",
];

type Appearance = "auto" | "light" | "dark";

function applyAppearance(appearance: Appearance) {
  const root = document.documentElement;
  if (appearance === "auto") delete root.dataset.theme;
  else root.dataset.theme = appearance;
  const dark = appearance === "dark" || (appearance === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#151412" : "#f4efe6");
}

function readAppearance(): Appearance {
  try {
    const value = localStorage.getItem(APPEARANCE_KEY);
    return value === "light" || value === "dark" ? value : "auto";
  } catch {
    return "auto";
  }
}

export function setupChrome() {
  // Appearance
  const appearance = readAppearance();
  applyAppearance(appearance);
  document.querySelectorAll<HTMLInputElement>('input[name="appearance"]').forEach((input) => {
    input.checked = input.value === appearance;
    input.addEventListener("change", () => {
      const value = input.value as Appearance;
      applyAppearance(value);
      try { localStorage.setItem(APPEARANCE_KEY, value); } catch { /* not kept, still applied */ }
    });
  });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => applyAppearance(readAppearance()));

  // Teams are an extra: off by default, on for trips that already have several teams.
  const teamsSwitch = $<HTMLInputElement>("#teams-switch");
  try { store.teamsWanted = localStorage.getItem(TEAMS_KEY) === "on"; } catch { /* default off */ }
  const syncTeamsSwitch = () => {
    const several = store.project.teams.length > 1;
    teamsSwitch.checked = store.teamsWanted || several;
    teamsSwitch.disabled = several;
    $("#teams-switch-note").textContent = several
      ? "This trip has several teams. Delete the extra teams to switch this off."
      : "Several markers racing at the same time, with routes that split and join.";
  };
  teamsSwitch.addEventListener("change", () => {
    store.teamsWanted = teamsSwitch.checked;
    try { localStorage.setItem(TEAMS_KEY, teamsSwitch.checked ? "on" : "off"); } catch { /* still applies now */ }
    notify("team");
  });
  onChange((change) => { if (change !== "geometry" && change !== "notes") syncTeamsSwitch(); });
  syncTeamsSwitch();

  // Arrival photos: also an extra, off by default.
  const photosSwitch = $<HTMLInputElement>("#photos-switch");
  try { store.photosWanted = localStorage.getItem(PHOTOS_KEY) === "on"; } catch { /* default off */ }
  photosSwitch.checked = store.photosWanted;
  photosSwitch.addEventListener("change", () => {
    store.photosWanted = photosSwitch.checked;
    try { localStorage.setItem(PHOTOS_KEY, photosSwitch.checked ? "on" : "off"); } catch { /* still applies now */ }
    notify("stops");
  });

  // Tagline
  const tagline = $("#tagline");
  let index = Math.floor(Math.random() * TAGLINES.length);
  const show = () => { tagline.textContent = TAGLINES[index]; };
  show();
  tagline.addEventListener("click", () => {
    index = (index + 1 + Math.floor(Math.random() * (TAGLINES.length - 1))) % TAGLINES.length;
    show();
  });

  // Menu: closes after a choice, on Escape and when clicking elsewhere.
  const menu = $<HTMLDetailsElement>("#menu");
  menu.addEventListener("click", (event) => {
    if ((event.target as HTMLElement).closest(".menu-item")) menu.open = false;
  });
  document.addEventListener("click", (event) => {
    if (menu.open && !menu.contains(event.target as Node)) menu.open = false;
  });
  menu.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && menu.open) {
      // Only the menu closes, not the open stop or leg as well.
      event.preventDefault();
      menu.open = false;
      menu.querySelector("summary")?.focus();
    }
  });

  // − / + buttons next to number fields written in index.html (the itinerary builds its own).
  document.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-step]");
    const input = button?.parentElement?.querySelector<HTMLInputElement>("input[type=number]");
    if (!button || !input) return;
    const next = Number(input.value) + Number(button.dataset.step);
    input.value = String(Math.max(Number(input.min), Math.min(Number(input.max), next)));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });

  $("#new-project").addEventListener("click", () => {
    store.project = emptyProject();
    if (isPhone()) store.project.video.quality = 720;
    store.activeTeam = 0;
    notify("load");
    setStatus("Started a new trip.", true);
  });
}
