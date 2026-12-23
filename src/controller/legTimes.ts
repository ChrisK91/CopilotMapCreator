import { buildTimeline, departuresFrom, formatClock } from "../model/clock";
import { endTime, overADay, shiftedNews, shiftLater, standingNews, timeNews, tripClock, typedTime, writeTime, type TimeEnd, type TimeNews, type TripClock } from "../model/legTimes";
import { stopById } from "../model/project";
import { legRuns } from "../model/runs";
import { notify, store } from "../model/store";
import type { Project } from "../model/types";
import { $ } from "../view/dom";
import { legTimesField } from "../view/legTimes";
import { showPanelOver } from "../view/popover";
import { joinStep, settle } from "./history";

// Typing a leg's times of day (trip clock) in its card, from its ends on the timeline, and on a phone's card: a change
// applies at once and is one undo step, however many digits it took, and the fields say what it did to the rest.

/** The change that is being typed, or was made last. */
interface Edit {
  project: Project;
  team: string;
  first: number;
  end: TimeEnd;
  /** The trip before it, and as it was right after it: any other change since then makes the words old. */
  before: TripClock;
  after: string;
  /** Digits that are typed on belong to it, until the field is left. */
  open: boolean;
  news: TimeNews;
  /** Where it was typed: only there it says what it did. */
  where: string;
}

let edit: Edit | null = null;
/** "On another day…" was asked for in this trip. */
let daysFor: Project | null = null;

const timelineNow = () => buildTimeline(store.project, store.routes, store.paths);
const tripNow = () => tripClock(store.project, timelineNow());
const clockOn = (t: number, leg: number) => store.project.timing.mode === "clock" && Boolean(store.project.teams[t]?.legs[leg]);
const stamp = () => JSON.stringify(store.project.teams.map((team) => team.legs.map((leg) => [leg.depart, leg.arrive])));

/** The times of the leg that `leg` of team `t` is part of; `where` tells the places apart that show them ("card", "panel", "phone"). */
export function legTimes(t: number, leg: number, where: string, label = `leg ${leg + 1}`) {
  const run = () => legRuns(store.project, store.project.teams[t])[leg];
  const here = () => edit !== null && edit.project === store.project && edit.team === store.project.teams[t]?.id && edit.first === run()?.first && edit.where === where && edit.after === stamp();

  /** Writes one change: `mutate` with the trip as it was when the typing began. */
  function change(end: TimeEnd, mutate: (before: TripClock) => void, open: boolean, say: (before: TripClock, after: TripClock) => TimeNews) {
    const goesOn = Boolean(edit?.open) && here() && edit!.end === end;
    // What came before gets its undo step now; the next digit then joins the step of the first one.
    settle();
    const was = stamp();
    const before = goesOn ? edit!.before : tripNow();
    mutate(before);
    const { id } = store.project.teams[t];
    const after = tripNow();
    const said = say(before, after);
    // A time of this leg that didn't fit before still says so.
    const standing = said.warn ? null : standingNews(store.project, after.schedules, t, leg);
    edit = { project: store.project, team: id, first: run().first, end, before, after: stamp(), open: open && (goesOn || stamp() !== was), where, news: standing ? { ...said, warn: standing.warn, stick: standing.stick } : said };
    notify("look");
    if (goesOn) joinStep();
  }
  const news = (end: TimeEnd, chosen = false) => (before: TripClock, after: TripClock) => timeNews(store.project, before, after, t, leg, end, chosen);

  return legTimesField(label, {
    read() {
      if (!clockOn(t, leg)) return null;
      const { project } = store;
      const schedules = timelineNow().schedules!;
      const { first } = run();
      return {
        depart: endTime(project, schedules, t, leg, "depart"), arrive: endTime(project, schedules, t, leg, "arrive"),
        days: overADay(schedules) || daysFor === project,
        together: departuresFrom(project, schedules, project.teams[t], first).map(({ team, minutes }) => ({ team: team.name, minutes, text: formatClock(minutes) })),
        news: here() ? edit!.news : standingNews(project, schedules, t, leg),
      };
    },
    set(end, timeOfDay, day) {
      if (!clockOn(t, leg)) return;
      const { project } = store;
      change(end, (before) => writeTime(project, t, leg, end, timeOfDay === null ? null : typedTime(project, before.schedules, t, leg, end, timeOfDay, day)), timeOfDay !== null && day === undefined, news(end, day !== undefined));
    },
    done() { if (edit) edit.open = false; },
    leaveWith: (minutes) => change("depart", () => writeTime(store.project, t, leg, "depart", minutes), false, news("depart")),
    stick() {
      if (!here()) {
        const standing = clockOn(t, leg) ? standingNews(store.project, timelineNow().schedules!, t, leg)?.stick : null;
        if (standing) change(standing.end, () => writeTime(store.project, t, standing.leg, standing.end, standing.minutes), false, news(standing.end));
        return;
      }
      const { stick } = edit!.news;
      if (!stick) return;
      const { end, before } = edit!;
      // The time that didn't fit: here or on a later leg. What it says goes on from the change that led to it.
      change(end, () => writeTime(store.project, t, stick.leg, stick.end, stick.minutes), false, (_, after) => ({ ...timeNews(store.project, before, after, t, leg, end), later: null }));
    },
    later() {
      const later = here() ? edit!.news.later : null;
      if (!later) return;
      const { end, before } = edit!;
      change(end, () => shiftLater(store.project, t, later), false, (_, after) => shiftedNews(store.project, before, after, t, leg, end, later.by));
    },
    showDays() { daysFor = store.project; },
  });
}

/** The panel that is open on a leg's end: it follows every change. */
let panel: (ReturnType<typeof legTimes> & { settle(): void }) | null = null;
export function refreshTimesPanel() {
  if (!panel?.element.isConnected) { panel = null; return; }
  panel.refresh();
  // The leg's end may be somewhere else now, once the bar and the close-up are drawn.
  requestAnimationFrame(panel.settle);
}

/** A click on a leg's end on the timeline, or on its times in the close-up: Leaves and Arrives in a panel there. */
export function openTimes(anchor: () => HTMLElement | null, t: number, leg: number, end: TimeEnd) {
  if (!clockOn(t, leg)) return;
  const { project } = store;
  const team = project.teams[t];
  const { first, last } = legRuns(project, team)[leg];
  const name = (i: number) => stopById(project, team.stopIds[i])?.name.split(",")[0].trim() ?? "";
  const field = legTimes(t, first, "panel", `${name(first)} → ${name(last + 1)}`);
  // Over the dock, whose buttons and times stay in view.
  const settle = showPanelOver($("#dock"), anchor, `${team.legs[first].icon} ${project.teams.length > 1 ? `${team.name} · ` : ""}${name(first)} → ${name(last + 1)}`, field.element);
  panel = { ...field, settle };
  field.element.querySelector<HTMLElement>(`[data-end="${end}"] input`)?.focus();
}
