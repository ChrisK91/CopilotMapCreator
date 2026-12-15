import type { Stop } from "../model/types";
import { searchPlaces, type Place } from "../services/geocoding";
import { $, h, setBusy, setStatus } from "../view/dom";

// The search box: pick the right place from a short list, or add a whole list of places at once
// ("Berlin; Prague; Vienna", one per line, or with arrows). It can also replace a stop that landed
// in the wrong place.

export interface SearchHandlers {
  add(place: Place): void;
  replace(stop: Stop, place: Place): void;
}

/** Separators that always mean "several places". Commas are ambiguous ("Paris, Texas"), see below. */
const LIST_SEPARATORS = /\n|;|→|->|\s+-\s+/;

let replacing: Stop | null = null;

export function setupSearch(handlers: SearchHandlers) {
  const form = $<HTMLFormElement>("#search-form");
  const input = $<HTMLInputElement>("#search-input");
  const results = $("#search-results");
  const defaultPlaceholder = input.placeholder;

  const close = () => {
    results.hidden = true;
    results.replaceChildren();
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

  async function addList(names: string[]) {
    close();
    input.value = "";
    const missing: string[] = [];
    for (const [i, name] of names.entries()) {
      setBusy("search", `Adding ${i + 1} of ${names.length}: ${name}…`);
      try {
        const [place] = await searchPlaces(name, 1);
        handlers.add(place);
      } catch {
        missing.push(name);
      }
    }
    setBusy("search", "");
    setStatus(missing.length
      ? `Added ${names.length - missing.length} places. Not found: ${missing.join(", ")}.`
      : `Added ${names.length} places. Wrong one? Open the stop's “More” and pick “Find the right place”.`);
  }

  function showResults(places: Place[], listNames: string[] | null) {
    const items = places.map((place) => h("li", {},
      h("button", { type: "button", class: "result", on: { click: () => choose(place) } },
        h("b", {}, place.name), place.context ? h("span", {}, place.context) : null)));
    if (listNames) {
      items.unshift(h("li", {}, h("button", { type: "button", class: "result result-list", on: { click: () => addList(listNames) } },
        h("b", {}, `＋ Add ${listNames.length} stops`), h("span", {}, listNames.join(" → ")))));
    }
    results.replaceChildren(...items);
    results.hidden = false;
    results.querySelector<HTMLButtonElement>("button")?.focus();
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const query = input.value.trim();
    if (!query) return;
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
      const places = await searchPlaces(query);
      if (places.length === 1 && !listNames) choose(places[0]);
      else showResults(places, listNames);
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
  document.addEventListener("click", (event) => {
    if (!form.contains(event.target as Node)) close();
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
  };
}
