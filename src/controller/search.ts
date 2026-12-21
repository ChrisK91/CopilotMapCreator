import type { LatLng, Stop } from "../model/types";
import { airportPairIn, clearlyAirportCodes, flightNumberIn, lookupAirport, lookupFlight, type Airport, type Flight } from "../services/flights";
import { searchPlaces, type Place } from "../services/geocoding";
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
  addMany(places: Place[]): number;
  addFlight(from: Airport, to: Airport, label: string): void;
  replace(stop: Stop, place: Place): void;
  /** Shows points on the map while a result is highlighted; null clears it. */
  preview(points: LatLng[] | null): void;
  /** Stops "add after this stop" (the ✕ on its chip). */
  cancelInsert(): void;
}

/** Separators that always mean "several places". Commas are ambiguous ("Paris, Texas"), see below. */
const LIST_SEPARATORS = /\n|;|→|->|\s+-\s+/;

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

  async function addList(names: string[]) {
    close();
    input.value = "";
    let cancelled = false;
    const found: { name: string; place: Place }[] = [];
    const missing: string[] = [];
    // Each name takes the best match; the places go in together afterwards (one step to undo).
    for (const [i, name] of names.entries()) {
      if (cancelled) break;
      setBusy("search", `Looking up ${i + 1} of ${names.length}: ${name}…`, () => { cancelled = true; });
      try {
        const [place] = await searchPlaces(name, 3);
        if (!place) throw new Error("not found");
        found.push({ name, place });
      } catch {
        missing.push(name);
      }
    }
    setBusy("search", "");
    if (cancelled) {
      // Nothing is lost: the list goes back into the box.
      input.value = names.join("; ");
      setStatus("Stopped. Nothing was added; the list is still in the search box.");
      return;
    }
    const added = handlers.addMany(found.map((item) => item.place));
    // What didn't go in (not found, or no room left) stays in the box, to fix and send again.
    const left = names.filter((name) => missing.includes(name) || found.slice(added).some((item) => item.name === name));
    input.value = left.join("; ");
    const noRoom = found.length - added;
    setStatus(left.length
      ? `Added ${added} ${added === 1 ? "place" : "places"}.${missing.length ? ` Not found: ${missing.join(", ")}.` : ""}${noRoom ? ` No room for ${noRoom} more (a trip has up to 100 stops).` : ""} They are still in the search box.`
      : `Added ${added} places. Wrong one? Pick “Find the right place” in the stop's ⋯ menu.`);
  }

  /** A result button; highlighting it (mouse or keyboard) previews it on the map. */
  const resultButton = (points: LatLng[], onChoose: () => void, ...content: (Node | string | null)[]) => {
    const button = h("button", { type: "button", class: "result", on: { click: onChoose } }, ...content);
    const show = () => handlers.preview(points);
    button.addEventListener("mouseenter", show);
    button.addEventListener("focus", show);
    return h("li", {}, button);
  };

  function showResults(places: Place[], listNames: string[] | null, flight: Flight | null) {
    const items: HTMLElement[] = [];
    if (flight) {
      const { from, to } = flight;
      items.push(resultButton([[from.lat, from.lng], [to.lat, to.lng]], () => chooseFlight(from, to, `✈ ${flight.number}`),
        h("b", {}, `✈ ${flight.number}${flight.airline ? ` · ${flight.airline}` : ""}`),
        h("span", {}, `${from.name} (${from.code}) → ${to.name} (${to.code})`)));
    }
    if (listNames) {
      items.push(h("li", {}, h("button", { type: "button", class: "result result-list", on: { click: () => addList(listNames) } },
        h("b", {}, `＋ Add ${listNames.length} stops`), h("span", {}, listNames.join(" → ")))));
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
    const parts = query.split(LIST_SEPARATORS).map((part) => part.trim()).filter(Boolean);
    if (parts.length > 1 && !replacing) {
      addList(parts);
      return;
    }
    // "Berlin, Prague, Vienna" could also be one address; offer both.
    const commaParts = query.split(",").map((part) => part.trim()).filter(Boolean);
    const listNames = commaParts.length > 1 && !replacing ? commaParts : null;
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
