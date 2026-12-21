import { ambiguous } from "../model/plan";
import { matchPlan, planSummary, readPlan, writePlan, type PlanPlace, type PlanResult, type Slot } from "../model/planText";
import type { Project, Team } from "../model/types";
import { searchPlaces, type Place } from "../services/geocoding";
import { $, h, setBusy } from "../view/dom";

// "Trip as text" (desktop): the active team's stops as lines to write, paste and edit, and a table that
// shows what applying them would do before it does. Grammar: model/plan.ts and model/planText.ts.

export interface PlanHandlers {
  project(): Project;
  team(): Team;
  /** Another team uses one of this team's stops: the text can't replace the trip without moving them too. */
  shared(): boolean;
  /** Puts the slots in (one change, one undo step) and says what happened. */
  apply(slots: Slot[], places: Map<number, PlanPlace>, mode: "replace" | "add"): PlanResult;
}

export function setupPlanDialog(handlers: PlanHandlers) {
  const dialog = $<HTMLDialogElement>("#plan-dialog");
  const text = h("textarea", {
    class: "plan-text", rows: 14, spellcheck: false, "aria-label": "Trip as text, one stop per line",
    placeholder: "Berlin\nDresden · rail\n## Austria\nVienna · flight pause 2s\n| Day 3\nSalzburg · rail 8s",
  });
  const modeNote = h("p", { class: "hint plan-mode", role: "status" });
  const table = h("div", { class: "plan-table", "aria-live": "polite" });
  const check = h("button", { type: "button", class: "button" }, "Check places");
  const apply = h("button", { type: "button", class: "button", disabled: true }, "Apply");
  const edit = h("button", { type: "button", class: "button button-ghost" }, "Edit the current trip as text");
  let mode: "add" | "replace" = "add";
  let checked: { slots: Slot[]; picks: (Place | null)[] } | null = null;
  let session = 0;
  const cache = new Map<string, Place[]>();

  const setMode = (next: "add" | "replace") => {
    mode = next;
    modeNote.textContent = next === "add"
      ? "Adds these stops after the ones in the trip. Sections you write start at the new stops."
      : "Replaces the trip with this text. Stops you take out are removed; stops you keep, with their camera moves, detours, waits and photos, stay.";
    invalidate();
  };
  const invalidate = () => { checked = null; apply.disabled = true; table.replaceChildren(); };

  function open() {
    session += 1;
    text.value = "";
    const shared = handlers.shared();
    edit.disabled = shared;
    edit.title = shared ? "Another team uses some of these stops; change them in the list" : "";
    setMode("add");
    if (!dialog.open) dialog.showModal();
    text.focus();
  }

  edit.addEventListener("click", () => {
    text.value = writePlan(handlers.project(), handlers.team());
    setMode("replace");
    text.focus();
  });
  text.addEventListener("input", invalidate);

  async function lookup(name: string): Promise<Place[]> {
    const key = name.trim().toLowerCase();
    const known = cache.get(key);
    if (known) return known;
    const places = await searchPlaces(name, 5).catch(() => [] as Place[]);
    cache.set(key, places);
    return places;
  }

  check.addEventListener("click", async () => {
    const entries = readPlan(text.value);
    if (!entries.length) { table.replaceChildren(h("p", { class: "hint" }, "Nothing to check: write one stop per line.")); return; }
    const slots = matchPlan(handlers.project(), handlers.team(), entries, mode);
    const current = ++session;
    const needs = slots.map((slot, i) => (!slot.entry.hidden && (!slot.stop || slot.renamed) ? i : -1)).filter((i) => i >= 0);
    const found = new Map<number, Place[]>();
    let cancelled = false;
    check.disabled = true;
    for (const [n, i] of needs.entries()) {
      if (cancelled || current !== session) break;
      setBusy("search", `Looking up ${n + 1} of ${needs.length}: ${slots[i].entry.name}…${needs.length > 4 ? ` about ${Math.ceil((needs.length - n) * 1.1)} s left` : ""}`, () => { cancelled = true; });
      found.set(i, await lookup(slots[i].entry.name));
    }
    setBusy("search", "");
    check.disabled = false;
    if (cancelled || current !== session) return;
    const picks: (Place | null)[] = slots.map((_, i) => found.get(i)?.[0] ?? null);
    checked = { slots, picks };
    draw(slots, found, picks);
    apply.disabled = false;
  });

  function draw(slots: Slot[], found: Map<number, Place[]>, picks: (Place | null)[]) {
    const project = handlers.project();
    const summary = planSummary(project, handlers.team(), slots);
    const missing = [...found.entries()].filter(([, places]) => !places.length).length;
    const parts = [
      `Keeps ${summary.kept} ${summary.kept === 1 ? "stop" : "stops"}`,
      summary.added ? `adds ${summary.added - missing < 0 ? 0 : summary.added - missing}` : "",
      summary.renamed ? `moves ${summary.renamed} to a new place` : "",
      summary.removed ? `removes ${summary.removed}${summary.photos ? ` (with ${summary.photos} ${summary.photos === 1 ? "photo" : "photos"})` : ""}` : "",
    ].filter(Boolean);
    const rows = slots.map((slot, i) => {
      const places = found.get(i);
      const state = slot.entry.hidden
        ? (slot.stop ? h("span", {}, "Hidden point") : h("span", { class: "plan-warn" }, "⚠ A new hidden point needs a place on the map: skipped"))
        : places
          ? (!places.length ? h("span", { class: "plan-warn" }, "⚠ Not found: skipped")
            : ambiguous(places) ? placeSelect(places, i, picks)
              : h("span", {}, `${slot.renamed ? "Moves to " : "New: "}${places[0].name}${places[0].context ? ` · ${places[0].context}` : ""}`))
          : h("span", {}, "Kept");
      const leg = [slot.entry.mode ?? "", slot.entry.seconds !== undefined ? `${slot.entry.seconds} s` : "", slot.entry.pause !== undefined ? `pause ${slot.entry.pause} s` : ""].filter(Boolean).join(" · ");
      return h("tr", {}, h("td", {}, String(i + 1)), h("td", {}, slot.entry.name, slot.entry.section !== null ? h("small", {}, ` ▸ section ${slot.entry.section || "(unnamed)"}`) : null, slot.entry.label ? h("small", {}, ` | ${slot.entry.label}`) : null), h("td", {}, state), h("td", {}, leg));
    });
    table.replaceChildren(
      h("p", { class: summary.removed ? "plan-summary plan-warn" : "plan-summary" }, `${parts.join(", ")}.`),
      h("table", {}, h("thead", {}, h("tr", {}, ...["#", "Line", "Place", "Leg into it"].map((title) => h("th", {}, title)))), h("tbody", {}, ...rows)));
  }

  function placeSelect(places: Place[], i: number, picks: (Place | null)[]) {
    const select = h("select", {
      "aria-label": `Which place for line ${i + 1}?`,
      on: { change: () => { picks[i] = places[Number(select.value)]; } },
    }, ...places.map((place, k) => h("option", { value: String(k) }, `⚠ ${[place.name, place.context].filter(Boolean).join(" · ")}`)));
    return select;
  }

  apply.addEventListener("click", () => {
    if (!checked) return;
    const { slots, picks } = checked;
    const places = new Map<number, PlanPlace>();
    slots.forEach((_, i) => { const place = picks[i]; if (place) places.set(i, { name: place.name, lat: place.lat, lng: place.lng }); });
    handlers.apply(slots, places, mode);
    dialog.close();
  });

  dialog.replaceChildren(
    h("h2", { id: "plan-title" }, "Trip as text"),
    modeNote,
    h("div", { class: "plan-grid" }, h("div", { class: "plan-edit" }, text, h("div", { class: "plan-buttons" }, edit)), table),
    h("details", { class: "more plan-help" }, h("summary", {}, "How to write it"),
      h("p", {}, "One stop per line. After the name, ", h("code", {}, "·"), " or ", h("code", {}, "@"), " says how the leg into that stop goes: a mode (road, bike, walk, rail, flight, boat, free), seconds (", h("code", {}, "6s"), ") and a pause (", h("code", {}, "pause 2s"), "), for example ", h("code", {}, "Prague · rail 6s pause 2s"), "."),
      h("p", {}, h("code", {}, "## Name"), " starts a section at the next stop. ", h("code", {}, "| Day 2"), " labels the stop above. ", h("code", {}, "~ Name"), " is a hidden point that only shapes the route.")),
    h("div", { class: "plan-footer" }, h("button", { type: "button", class: "button button-ghost", "data-close": "" }, "Close"), check, apply));
  dialog.addEventListener("click", (event) => { if (event.target === dialog || (event.target as HTMLElement).closest("[data-close]")) dialog.close(); });
  dialog.addEventListener("close", () => { session += 1; setBusy("search", ""); });
  $("#plan-item").addEventListener("click", open);
  return { open };
}
