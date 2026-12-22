import { ambiguous, commaList, formatStopLine, parseList, parseStopLine, type PlanLine } from "../model/plan";
import { MODES } from "../model/modes";
import type { LatLng, LegMode, Stop } from "../model/types";
import { airportPairIn, clearlyAirportCodes, flightNumberIn, lookupAirport, lookupFlight, type Airport, type Flight } from "../services/flights";
import { PlaceNotFound, searchPlaces, type Place } from "../services/geocoding";
import { $, h, setBusy, setStatus } from "../view/dom";
import { icon } from "../view/icons";

// The search box. It shows a short list whenever there is more than one real choice (entrances
// and platforms are folded into their station), previews each result on the map while you look
// through the list, adds whole lists of places ("Berlin; Prague; Vienna"), and turns a flight
// number (LH400) or two airport codes (FRA-JFK) into two airports joined by a flight.
// It can also replace a stop that landed in the wrong place.

export interface SearchHandlers {
  add(place: Place): void;
  /** Adds places in a row as one change; says how many went in (a trip has at most 100 stops). */
  addMany(places: Place[], lines?: PlanLine[]): number;
  addFlight(from: Airport, to: Airport, label: string): void;
  replace(stop: Stop, place: Place): void;
  /** Shows points on the map while a result is highlighted; null clears it. */
  preview(points: LatLng[] | null): void;
  /** How the leg into the next added stop travels if the list doesn't say; null when there is none. */
  nextMode(): LegMode | null;
  /** Stops "add after this stop" (the ✕ on its chip). */
  cancelInsert(): void;
}

let replacing: Stop | null = null;

export function setupSearch(handlers: SearchHandlers) {
  const form = $<HTMLFormElement>("#search-form");
  const input = $<HTMLInputElement>("#search-input");
  const results = $("#search-results");
  const chip = $("#insert-chip");
  const defaultPlaceholder = input.placeholder;

  const close = () => {
    results.hidden = true;
    results.replaceChildren();
    handlers.preview(null);
  };
  const stopReplacing = () => {
    replacing = null;
    input.placeholder = defaultPlaceholder;
    form.classList.remove("is-replacing");
  };

  const choose = (place: Place) => {
    close();
    input.value = "";
    if (replacing) {
      handlers.replace(replacing, place);
      setStatus(`Moved the stop to ${place.name}.`);
      stopReplacing();
    } else {
      handlers.add(place);
      setStatus(`Added ${place.name}.`);
    }
  };

  const chooseFlight = (from: Airport, to: Airport, label: string) => {
    close();
    input.value = "";
    handlers.addFlight(from, to, label);
    setStatus(`Added ${label}: ${from.name} → ${to.name}. The flight is drawn as an arc between the airports.`);
  };

  /** The list as text again (what goes back into the box when something is left). */
  const asText = (lines: PlanLine[]) => lines.map(formatStopLine).join("; ");
  /** Puts a list back into the box, after what was typed there meanwhile. */
  const putBack = (lines: PlanLine[]) => {
    input.value = [input.value.trim(), asText(lines)].filter(Boolean).join("; ");
  };

  /** Puts the chosen places in (one step to undo); what didn't go in stays in the box, to fix and send again. */
  function commit(lines: PlanLine[], picks: (Place | null)[], silent: Set<PlanLine>) {
    const index = picks.flatMap((place, i) => (place ? [i] : []));
    const missing = lines.filter((_, i) => !picks[i]);
    const added = handlers.addMany(index.map((i) => picks[i]!), index.map((i) => lines[i]));
    const left = [...missing, ...index.slice(added).map((i) => lines[i])];
    putBack(left);
    const noRoom = index.length - added;
    const names = (which: PlanLine[]) => which.map((line) => line.name).join(", ");
    const unknown = missing.filter((line) => !silent.has(line)), unanswered = missing.filter((line) => silent.has(line));
    setStatus(left.length
      ? `Added ${added} ${added === 1 ? "place" : "places"}.${unknown.length ? ` Not found: ${names(unknown)}.` : ""}${unanswered.length ? ` The search didn't answer for ${names(unanswered)}: try again.` : ""}${noRoom ? ` No room for ${noRoom} more (a trip has up to 100 stops).` : ""} The rest is still in the search box.`
      : `Added ${added} places. Wrong one? Pick “Find the right place” in the stop's ⋯ menu.`);
    // After a long review the box can be out of view: it holds what is left.
    if (left.length) form.scrollIntoView({ block: "nearest" });
  }

  /** A list with a name that could be several places: each one's best match, to check before it goes in. */
  function review(lines: PlanLine[], found: Place[][], silent: Set<PlanLine>) {
    const picks: (Place | null)[] = found.map((places) => places[0] ?? null);
    // The list is in the box while it is checked, so closing the results (Escape, a click on the map) loses nothing.
    const typed = input.value;
    putBack(lines);
    const boxed = input.value;
    // A line without a mode travels like the one before it: each row says how.
    let mode = handlers.nextMode();
    const rows = lines.map((line, i) => {
      const places = found[i];
      const detail = (place: Place) => [place.name, place.context].filter(Boolean).join(" · ");
      if (!places.length) return h("li", { class: "review-row is-missing" }, h("span", { class: "review-mark", "aria-hidden": "true" }, "⚠"), h("b", {}, line.name), h("span", {}, silent.has(line) ? "The search didn't answer: stays in the box" : "Not found: stays in the box"));
      mode = line.mode ?? mode;
      // The very first stop of a trip has no leg into it.
      const by = mode && (i > 0 || handlers.nextMode()) ? h("span", { class: "review-mode" }, `Leg into it: ${MODES[mode].label}`) : null;
      const unsure = ambiguous(places);
      const mark = h("span", { class: "review-mark", "aria-hidden": "true" }, unsure ? "⚠" : "✓");
      const select = h("select", {
        "aria-label": `Which ${line.name}?`,
        on: { change: () => { picks[i] = places[Number(select.value)]; handlers.preview([[picks[i]!.lat, picks[i]!.lng]]); } },
      }, ...places.map((place, k) => h("option", { value: String(k) }, detail(place))));
      const choice = unsure ? select : h("span", {}, detail(places[0]));
      return h("li", { class: `review-row${unsure ? " is-unsure" : ""}` }, mark, h("b", {}, line.name), choice, by);
    });
    const count = () => picks.filter(Boolean).length;
    const finish = (add: boolean) => {
      close();
      // The keyboard goes on in the box (not on phones, where it would open the on-screen one).
      if (!window.matchMedia("(pointer: coarse)").matches) input.focus();
      if (add) {
        if (input.value === boxed) input.value = typed;
        commit(lines, picks, silent);
      } else { setStatus("Nothing was added; the list is still in the search box."); }
    };
    results.replaceChildren(
      h("li", { class: "review-title" }, h("b", {}, "Check the places"), h("span", {}, "Some names fit more than one place. Pick the right one, then add.")),
      ...rows,
      h("li", { class: "review-actions" },
        h("button", { type: "button", class: "button", on: { click: () => finish(true) } }, `Add ${count()} ${count() === 1 ? "stop" : "stops"}`),
        h("button", { type: "button", class: "button button-ghost", on: { click: () => finish(false) } }, "Cancel")));
    results.hidden = false;
    results.querySelector<HTMLElement>("select")?.focus();
  }

  async function addList(lines: PlanLine[]) {
    close();
    input.value = "";
    let cancelled = false;
    const found: Place[][] = [];
    /** Lines the search gave no answer for (offline, a busy server): not the same as no such place. */
    const silent = new Set<PlanLine>();
    // Each name gets its best matches; a clean list goes in together afterwards (one step to undo). The
    // lookups wait 1.1 s each (a polite pace for the free service), so say how long is left.
    for (const [i, line] of lines.entries()) {
      if (cancelled) break;
      const left = Math.ceil((lines.length - i) * 1.1);
      setBusy("search", `Looking up ${i + 1} of ${lines.length}: ${line.name}…${lines.length > 4 ? ` about ${left} s left` : ""}`, () => { cancelled = true; });
      try {
        found.push(await searchPlaces(line.name, 5));
      } catch (error) {
        if (!(error instanceof PlaceNotFound)) silent.add(line);
        found.push([]);
      }
    }
    setBusy("search", "");
    if (cancelled) {
      // Nothing is lost: the list goes back into the box.
      putBack(lines);
      setStatus("Stopped. Nothing was added; the list is still in the search box.");
      return;
    }
    // Only a name that could be several places asks first; a clean list goes straight in, as before.
    if (found.some(ambiguous)) review(lines, found, silent);
    else commit(lines, found.map((places) => places[0] ?? null), silent);
  }

  /** A result button; highlighting it (mouse or keyboard) previews it on the map. */
  const resultButton = (points: LatLng[], onChoose: () => void, ...content: (Node | string | null)[]) => {
    const button = h("button", { type: "button", class: "result", on: { click: onChoose } }, ...content);
    const show = () => handlers.preview(points);
    button.addEventListener("mouseenter", show);
    button.addEventListener("focus", show);
    return h("li", {}, button);
  };

  function showResults(places: Place[], listNames: PlanLine[] | null, flight: Flight | null) {
    const items: HTMLElement[] = [];
    if (flight) {
      const { from, to } = flight;
      items.push(resultButton([[from.lat, from.lng], [to.lat, to.lng]], () => chooseFlight(from, to, `✈ ${flight.number}`),
        h("b", {}, `✈ ${flight.number}${flight.airline ? ` · ${flight.airline}` : ""}`),
        h("span", {}, `${from.name} (${from.code}) → ${to.name} (${to.code})`)));
    }
    if (listNames) {
      items.push(h("li", {}, h("button", { type: "button", class: "result result-list", on: { click: () => addList(listNames) } },
        h("b", {}, `＋ Add ${listNames.length} stops`), h("span", {}, listNames.map((line) => line.name).join(" → ")))));
    }
    for (const place of places) {
      items.push(resultButton([[place.lat, place.lng]], () => choose(place),
        h("span", { class: "result-title" }, h("b", {}, place.name), h("span", { class: "kind" }, place.kind)),
        h("span", {}, [place.context, place.parts ? `incl. ${place.parts} entrance${place.parts > 1 ? "s" : ""}/platform${place.parts > 1 ? "s" : ""}` : ""].filter(Boolean).join(" · "))));
    }
    results.replaceChildren(...items);
    results.hidden = false;
    results.querySelector<HTMLButtonElement>("button")?.focus();
  }

  /** Places already found for a query (an airport-looking place name), so it isn't searched twice. */
  let prefetched: { query: string; places: Place[] } | null = null;

  async function searchFlight(query: string) {
    const pair = airportPairIn(query);
    // "Neu-Ulm" looks like two codes (see clearlyAirportCodes): then places come first.
    if (pair && !clearlyAirportCodes(query)) {
      setBusy("search", `Searching “${query.slice(0, 40)}”…`);
      const places = await searchPlaces(query).catch(() => [] as Place[]);
      setBusy("search", "");
      if (places.length) {
        // The normal search below uses these instead of asking again.
        prefetched = { query, places };
        return false;
      }
    }
    if (pair) {
      setBusy("search", `Looking up ${pair[0]} and ${pair[1]}…`);
      try {
        const [from, to] = [await lookupAirport(pair[0]), await lookupAirport(pair[1])];
        if (!from || !to) throw new Error(`No airport found for ${!from ? pair[0] : pair[1]}. Use three-letter codes like FRA or JFK.`);
        showResults([], null, { number: `${pair[0]}–${pair[1]}`, airline: "", from, to });
      } catch (error) {
        setStatus((error as Error).message);
      } finally {
        setBusy("search", "");
      }
      return true;
    }
    const number = flightNumberIn(query);
    if (!number) return false;
    setBusy("search", `Looking up flight ${number}…`);
    // A flight number can also be a place name ("A1", "M25"): show both when the place search finds something.
    const [flight, places] = await Promise.all([
      lookupFlight(number).catch(() => null),
      searchPlaces(query, 6).catch(() => [] as Place[]),
    ]);
    setBusy("search", "");
    if (!flight && !places.length) {
      setStatus(`Flight ${number} wasn't found. Try the two airport codes instead, like “FRA - JFK”.`);
      return true;
    }
    showResults(places, null, flight);
    if (!flight) setStatus(`No flight ${number} found; showing places instead. For a flight, try the airport codes, like “FRA - JFK”.`);
    return true;
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const query = input.value.trim();
    if (!query) return;
    if (!replacing && await searchFlight(query)) return;
    const parts = replacing ? null : parseList(query);
    if (parts) {
      addList(parts);
      return;
    }
    // One stop with a mode ("Prague · rail") is a list of one.
    const single = replacing ? null : parseStopLine(query);
    if (single && single.name !== query) {
      addList([single]);
      return;
    }
    // "Berlin, Prague, Vienna" could also be one address; offer both.
    const listNames = replacing ? null : commaList(query);
    setBusy("search", `Searching “${query.slice(0, 40)}”…`);
    try {
      const places = prefetched?.query === query ? prefetched.places : await searchPlaces(query);
      prefetched = null;
      // One clear match is added right away; anything more is a choice.
      if (places.length === 1 && !listNames) choose(places[0]);
      else showResults(places, listNames, null);
    } catch (error) {
      if (listNames) addList(listNames);
      else setStatus((error as Error).message);
    } finally {
      setBusy("search", "");
    }
  });

  // Lines pasted into the one-line box would turn into spaces; keep them apart.
  input.addEventListener("paste", (event) => {
    const text = event.clipboardData?.getData("text") ?? "";
    if (!text.includes("\n")) return;
    event.preventDefault();
    input.value = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).join("; ");
  });

  // Keyboard: arrows move through the results, Escape closes them (and cancels replacing).
  form.addEventListener("keydown", (event) => {
    const buttons = Array.from(results.querySelectorAll<HTMLButtonElement>("button"));
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    // In the review's selects the arrows pick a place.
    if (event.target instanceof HTMLSelectElement && event.key !== "Escape") return;
    if (event.key === "Escape") {
      if (!results.hidden) close();
      else if (replacing) stopReplacing();
      else handlers.cancelInsert();
      input.focus();
    } else if (event.key === "ArrowDown" && buttons.length) {
      event.preventDefault();
      buttons[(index + 1) % buttons.length].focus();
    } else if (event.key === "ArrowUp" && buttons.length) {
      event.preventDefault();
      if (index <= 0) input.focus();
      else buttons[index - 1].focus();
    }
  });
  results.addEventListener("mouseleave", () => {
    const focused = results.querySelector<HTMLButtonElement>("button:focus");
    if (focused) focused.dispatchEvent(new Event("focus"));
  });
  document.addEventListener("click", (event) => {
    if (!form.contains(event.target as Node) && !chip.contains(event.target as Node)) close();
  });

  return {
    /** Starts "find the right place" for a stop: the next search replaces its position. */
    replaceStop(stop: Stop) {
      replacing = stop;
      form.classList.add("is-replacing");
      input.placeholder = `Where is “${stop.name}” really? Search…`;
      input.value = stop.name;
      input.focus();
      input.select();
      form.scrollIntoView({ behavior: "smooth", block: "center" });
    },
    /** Shows "Adding after …" above the box, or hides it. */
    showInsert(afterName: string | null) {
      chip.hidden = !afterName;
      if (!afterName) return;
      chip.replaceChildren(
        h("span", {}, `New stops go after `, h("b", {}, afterName)),
        h("button", { type: "button", class: "icon-button", "aria-label": "Add at the end instead", title: "Add at the end instead", on: { click: () => handlers.cancelInsert() } }, icon("close", 16)));
      input.focus();
      form.scrollIntoView({ behavior: "smooth", block: "center" });
    },
  };
}
