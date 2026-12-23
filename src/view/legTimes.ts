import { DAY, dayOf, MAX_DAYS } from "../model/clock";
import { type EndTime, type TimeEnd, type TimeNews } from "../model/legTimes";
import { h } from "./dom";
import { icon } from "./icons";

// "Leaves" and "Arrives" of a leg on the trip clock: the same fields in the leg's card, in the panel that a leg's end
// on the timeline opens, and on a phone's card. A typed time has a solid frame, an estimated one a dashed one with "~".
// Under them stands what a change did to the rest. What it writes is in controller/legTimes.ts.

export interface LegTimesState {
  depart: EndTime;
  arrive: EndTime;
  /** Each time has a day: the trip goes on after its first day, or another day was asked for. */
  days: boolean;
  /** Other teams that leave from the same stop once this one is there. */
  together: { team: string; minutes: number; text: string }[];
  /** What the last change here did. */
  news: TimeNews | null;
}

export interface LegTimesHooks {
  /** Null when the leg is gone. */
  read(): LegTimesState | null;
  /** A time was typed (minutes after midnight; on `day`, when that was chosen), or goes back to the estimate. */
  set(end: TimeEnd, timeOfDay: number | null, day?: number): void;
  /** The field was left: the next change is another one. */
  done(): void;
  leaveWith(minutes: number): void;
  stick(): void;
  later(): void;
  showDays(): void;
}

const toInput = (minutes: number) => `${String(Math.floor((minutes % DAY) / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const fromInput = (value: string) => {
  const match = /^(\d{1,2}):(\d{2})/.exec(value);
  return match ? (Number(match[1]) % 24) * 60 + Number(match[2]) : null;
};
const LABELS: Record<TimeEnd, string> = { depart: "Leaves", arrive: "Arrives" };

/** The fields of one leg; `where` names it for screen readers ("leg 2"). `refresh` brings them up to date in place, so typing goes on. */
export function legTimesField(where: string, hooks: LegTimesHooks) {
  const first = hooks.read();
  const rows = (["depart", "arrive"] as const).map((end) => {
    const label = LABELS[end];
    const input = h("input", { type: "time", "aria-label": `${label}, ${where}` });
    const box = h("label", { class: "time-box" }, h("span", { class: "time-about", "aria-hidden": "true" }, "~"), input);
    const day = h("select", { class: "time-day", "aria-label": `${label} on day, ${where}` }) as HTMLSelectElement;
    const auto = h("span", { class: "time-auto" }, "estimated");
    const reset = h("button", { type: "button", class: "time-reset", title: "Back to the estimate", "aria-label": `${label}: back to the estimate, ${where}`, on: { click: () => { hooks.done(); hooks.set(end, null); hooks.done(); input.focus(); } } },
      h("span", { "aria-hidden": "true" }, "↺"), h("span", { class: "time-word" }, " estimate"));
    input.addEventListener("change", () => {
      const minutes = fromInput(input.value);
      // Half cleared while typing it says nothing yet; emptied, it is an estimate again.
      if (minutes === null && input.validity.badInput) return;
      hooks.set(end, minutes);
    });
    input.addEventListener("blur", () => { hooks.done(); refresh(); });
    day.addEventListener("change", () => { hooks.done(); hooks.set(end, (fromInput(input.value) ?? 0), Number(day.value)); hooks.done(); });
    const draw = (state: EndTime, days: boolean) => {
      const text = toInput(state.minutes);
      const typing = document.activeElement === input && input.value === "" && input.validity.badInput;
      if (input.value !== text && !typing) input.value = text;
      box.classList.toggle("is-estimated", state.estimated);
      box.classList.toggle("is-early", state.moved !== null);
      auto.hidden = !state.estimated;
      reset.hidden = state.estimated;
      day.hidden = !days;
      const now = dayOf(state.minutes);
      const options = `${state.firstDay}:${now}`;
      if (days && day.dataset.options !== options) {
        day.dataset.options = options;
        day.replaceChildren(...Array.from({ length: MAX_DAYS - state.firstDay }, (_, k) => h("option", { value: String(state.firstDay + k) }, `Day ${state.firstDay + k + 1}`)));
        day.value = String(now);
      }
    };
    return { end, draw, element: h("div", { class: "time-row", "data-end": end }, h("span", { class: "time-label", "aria-hidden": "true" }, label), box, day, auto, reset) };
  });
  const otherDay = h("button", { type: "button", class: "link-button time-days", on: { click: () => { hooks.showDays(); refresh(); rows[0].element.querySelector("select")?.focus(); } } }, "On another day…");
  const together = h("div", { class: "time-together" });
  const said = h("div", { class: "time-news", role: "status", hidden: true });
  let saidNow = "";
  let togetherNow = "";

  function drawNews(news: TimeNews | null) {
    const key = JSON.stringify(news);
    if (key === saidNow) return;
    saidNow = key;
    said.hidden = !news || !(news.lines.length || news.warn || news.later);
    said.replaceChildren(...(news ? ([
      news.warn ? h("p", { class: "time-warn" }, icon("warning", 16), h("span", {}, `${news.warn} `,
        news.stick ? h("button", { type: "button", class: "link-button", on: { click: () => hooks.stick() } }, news.stick.label) : null)) : null,
      ...news.lines.map((line) => h("p", { class: "time-line" }, icon(line.icon, 16), h("span", {}, line.text))),
      news.later ? h("button", { type: "button", class: "button button-small time-later", on: { click: () => hooks.later() } }, news.later.label) : null,
    ] as (HTMLElement | null)[]).filter((node) => node !== null) : []));
  }

  function refresh(state = hooks.read()) {
    if (!state) return;
    for (const row of rows) row.draw(state[row.end], state.days);
    element.classList.toggle("has-days", state.days);
    otherDay.hidden = state.days;
    const key = JSON.stringify(state.together);
    if (key !== togetherNow) {
      togetherNow = key;
      together.hidden = !state.together.length;
      together.replaceChildren(...state.together.map(({ team, minutes, text }) => h("button", { type: "button", class: "button button-small button-ghost", on: { click: () => hooks.leaveWith(minutes) } }, `⇄ Leave with ${team} (${text})`)));
    }
    drawNews(state.news);
  }

  const element = h("div", { class: "clock-fields" }, ...rows.map((row) => row.element), otherDay, together, said);
  refresh(first);
  return { element, refresh: () => refresh() };
}
