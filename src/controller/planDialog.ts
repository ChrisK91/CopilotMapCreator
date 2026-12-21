import { ambiguous } from "../model/plan";
import { MAX_STOPS } from "../model/project";
import { matchPlan, planSummary, readPlan, writePlan, type PlanPlace, type PlanResult, type Slot } from "../model/planText";
import type { Project, Team } from "../model/types";
import { PlaceNotFound, searchPlaces, type Place } from "../services/geocoding";
import { $, h } from "../view/dom";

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
  /** What Apply will do, and the trip it was worked out for. */
  let checked: { slots: Slot[]; picks: (Place | null)[]; trip: string } | null = null;
  /** The trip as it was when "Edit the current trip" wrote it into the box. */
  let written: { team: string; text: string } | null = null;
  let session = 0;
  const cache = new Map<string, Place[]>();

  const setMode = (next: "add" | "replace") => {
    mode = next;
    modeNote.textContent = next === "add"
      ? "Adds these stops after the ones in the trip. Sections you write start at the new stops."
      : "Replaces the trip with this text. Stops you take out are removed; stops you keep, with their camera moves, detours, waits and photos, stay.";
    invalidate();
  };
  const invalidate = () => { session += 1; checked = null; check.disabled = false; apply.disabled = true; table.replaceChildren(); };
  /** Tells whether the trip is still the one the check was made for (an undo gives every stop a new id). */
  const tripNow = () => `${handlers.team().id}:${handlers.team().stopIds.join()}`;

  function open() {
    const shared = handlers.shared();
    edit.disabled = shared;
    edit.title = shared ? "Another team uses some of these stops; change them in the list" : "";
    // The text is still there from last time, also after closing by accident. Text written from a trip that
    // changed since would undo those changes: say so, or write it again if nobody edited it.
    if (mode === "replace" && written && !shared && written.team === handlers.team().id) {
      const now = writePlan(handlers.project(), handlers.team());
      const edited = text.value !== written.text;
      if (!edited) { text.value = now; written.text = now; }
      setMode("replace");
      if (edited && now !== written.text) modeNote.textContent += " The trip has changed since this text was written: applying it takes those changes back.";
    } else setMode("add");
    if (!dialog.open) dialog.showModal();
    text.focus();
  }

  edit.addEventListener("click", () => {
    text.value = writePlan(handlers.project(), handlers.team());
    written = { team: handlers.team().id, text: text.value };
    setMode("replace");
    text.focus();
  });
  text.addEventListener("input", invalidate);

  /** The matches for a name, none if there is no such place, or null when the search didn't answer. */
  async function lookup(name: string): Promise<Place[] | null> {
    const key = name.trim().toLowerCase();
    const known = cache.get(key);
    if (known) return known;
    const places = await searchPlaces(name, 5).catch((error) => (error instanceof PlaceNotFound ? [] : null));
    if (places) cache.set(key, places);
    return places;
  }

  check.addEventListener("click", async () => {
    invalidate();
    const entries = readPlan(text.value);
    if (!entries.length) { table.replaceChildren(h("p", { class: "hint" }, "Nothing to check: write one stop per line.")); return; }
    const trip = tripNow();
    const slots = matchPlan(handlers.project(), handlers.team(), entries, mode);
    const current = ++session;
    const needs = slots.map((slot, i) => (!slot.entry.hidden && (!slot.stop || slot.renamed) ? i : -1)).filter((i) => i >= 0);
    const found = new Map<number, Place[] | null>();
    let cancelled = false;
    check.disabled = true;
    const progress = h("span", {});
    if (needs.length) {
      table.replaceChildren(h("div", { class: "plan-progress" }, h("span", { class: "spinner", "aria-hidden": "true" }), progress,
        h("button", { type: "button", class: "button button-small button-ghost", on: { click: () => { cancelled = true; table.replaceChildren(); check.disabled = false; } } }, "Cancel")));
    }
    for (const [n, i] of needs.entries()) {
      if (cancelled || current !== session) break;
      progress.textContent = `Looking up ${n + 1} of ${needs.length}: ${slots[i].entry.name}…${needs.length > 4 ? ` about ${Math.ceil((needs.length - n) * 1.1)} s left` : ""}`;
      found.set(i, await lookup(slots[i].entry.name));
    }
    if (cancelled || current !== session) return;
    check.disabled = false;
    const picks: (Place | null)[] = slots.map((_, i) => found.get(i)?.[0] ?? null);
    checked = { slots, picks, trip };
    draw(slots, found, picks, entries.unused);
    apply.disabled = false;
  });

  function draw(slots: Slot[], found: Map<number, Place[] | null>, picks: (Place | null)[], unused: string[]) {
    const project = handlers.project();
    const summary = planSummary(project, handlers.team(), slots, mode, (i) => Boolean(picks[i]), unused);
    const parts = [
      `Keeps ${summary.kept} ${summary.kept === 1 ? "stop" : "stops"}`,
      summary.added ? `adds ${summary.added}` : "",
      summary.moved ? `puts ${summary.moved} in another order` : "",
      summary.renamed ? `moves ${summary.renamed} to a new place` : "",
      summary.removed ? `removes ${summary.removed}${summary.photos ? ` (with ${summary.photos} ${summary.photos === 1 ? "photo" : "photos"})` : ""}` : "",
    ].filter(Boolean);
    const several = project.teams.length > 1;
    const warnings = [
      summary.lostLegs.length ? `These legs go, with settings the text can't hold: ${summary.lostLegs.join("; ")}.` : "",
      summary.noRoom ? `No room for ${summary.noRoom} more ${summary.noRoom === 1 ? "stop" : "stops"} (a trip has up to ${MAX_STOPS}).` : "",
      summary.lostSections.length ? `No section for ${summary.lostSections.map((name) => (name ? `“${name}”` : "a ## line without a name")).join(", ")}: a section starts at a stop before the last one${several ? ", on the team the sections follow" : ""}.` : "",
    ].filter(Boolean);
    const rows = slots.map((slot, i) => {
      const places = found.get(i);
      const state = slot.entry.hidden
        ? (slot.stop ? h("span", {}, "Hidden point") : h("span", { class: "plan-warn" }, "⚠ A new hidden point needs a place on the map: skipped"))
        : places !== undefined
          ? (!places?.length ? h("span", { class: "plan-warn" }, `⚠ ${places ? "Not found" : "The search didn't answer (check again)"}: ${slot.renamed ? `“${slot.stop!.name}” stays as it is` : "skipped"}`)
            : ambiguous(places) ? placeSelect(places, i, picks)
              : h("span", {}, `${slot.renamed ? "Moves to " : "New: "}${places[0].name}${places[0].context ? ` · ${places[0].context}` : ""}`))
          : h("span", {}, "Kept");
      const leg = [slot.entry.mode ?? "", slot.entry.seconds !== undefined ? `${slot.entry.seconds} s` : "", slot.entry.pause !== undefined ? `pause ${slot.entry.pause} s` : ""].filter(Boolean).join(" · ");
      return h("tr", {}, h("td", {}, String(i + 1)), h("td", {}, slot.entry.name, slot.entry.section !== null ? h("small", {}, ` ▸ section ${slot.entry.section || "(unnamed)"}`) : null, slot.entry.label ? h("small", {}, ` | ${slot.entry.label}`) : null), h("td", {}, state), h("td", {}, leg));
    });
    table.replaceChildren(
      h("p", { class: summary.removed ? "plan-summary plan-warn" : "plan-summary" }, `${parts.join(", ")}.`),
      ...warnings.map((said) => h("p", { class: "plan-warn plan-lost" }, `⚠ ${said}`)),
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
    // The check holds the stops themselves: on another trip they would point nowhere.
    if (checked.trip !== tripNow()) {
      invalidate();
      table.replaceChildren(h("p", { class: "plan-warn" }, "The trip changed since the check. Check the places again."));
      return;
    }
    const { slots, picks } = checked;
    const places = new Map<number, PlanPlace>();
    slots.forEach((_, i) => { const place = picks[i]; if (place) places.set(i, { name: place.name, lat: place.lat, lng: place.lng }); });
    handlers.apply(slots, places, mode);
    text.value = "";
    written = null;
    mode = "add";
    dialog.close();
  });

  dialog.replaceChildren(
    h("h2", { id: "plan-title" }, "Trip as text"),
    modeNote,
    h("div", { class: "plan-grid" }, h("div", { class: "plan-edit" }, text, h("div", { class: "plan-buttons" }, edit)), table),
    h("details", { class: "more plan-help" }, h("summary", {}, "How to write it"),
      h("p", {}, "One stop per line. After the name, ", h("code", {}, "·"), " or ", h("code", {}, "@"), " says how the leg into that stop goes: a mode (road, bike, walk, rail, flight, boat, free), seconds (", h("code", {}, "6s"), ") and a pause (", h("code", {}, "pause 2s"), "), for example ", h("code", {}, "Prague · rail 6s pause 2s"), ". When you edit the trip, a line without seconds takes them automatically, and one without a pause has none."),
      h("p", {}, h("code", {}, "## Name"), " starts a section at the next stop. ", h("code", {}, "| Day 2"), " labels the stop above. ", h("code", {}, "~ Name"), " is a hidden point that only shapes the route.")),
    h("div", { class: "plan-footer" }, h("button", { type: "button", class: "button button-ghost", "data-close": "" }, "Close"), check, apply));
  // Only a click that also began beside the dialog closes it (not text selected past its edge).
  let outside = false;
  dialog.addEventListener("pointerdown", (event) => { outside = event.target === dialog; });
  dialog.addEventListener("click", (event) => { if ((outside && event.target === dialog) || (event.target as HTMLElement).closest("[data-close]")) dialog.close(); });
  dialog.addEventListener("close", () => { session += 1; check.disabled = false; });
  $("#plan-item").addEventListener("click", open);
  return { open };
}
