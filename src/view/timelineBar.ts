import { lookById, lookWords, nightTimes, noMap } from "../model/looks";
import { swatchOf } from "../model/themes";
import { formatClock, formatWait, type LegTimes, type Timeline } from "../model/clock";
import { legKey, stopById } from "../model/project";
import { markerLook, markerPreview, markerSettings } from "./marker";
import { totalDuration } from "../model/timeline";
import { legRuns } from "../model/runs";
import { partTeam } from "../model/parts";
import { sectionsOf } from "../model/sections";
import type { Project } from "../model/types";
import { $, h, previewCovers, roving } from "./dom";
import { itemId } from "./itemCard";
import { icon, type IconName } from "./icons";
import { clearUnderBubble } from "./playhead";
import { LARGER_SCREEN, largerScreenSeen } from "./tips";
import { showMenu, type MenuItem } from "./popover";
import type { TimeEnd } from "../model/legTimes";
import { edgeTime, legAtTime, legSpans, lengthOf, isAutoLength, lengthRange, type LegSpan, type LengthItem } from "../model/timelineEdit";
import { endingSeconds } from "../model/ending";
import { playhead } from "../model/playhead";
import { barSteps, barTicks, clusterMarks, DETOUR_KINDS, legTimesText, secs, timelineMarks, videoClock, type MarkKind, type TimelineMark } from "./timelineMarks";

export interface TimelineActions {
  /** Click on a leg: show that leg in the itinerary. */
  select(teamIndex: number, legIndex: number): void;
  /** A press on the edge of a leg, a pause, the opening or the ending, on a bar this wide (px): its length is dragged. */
  hold(item: LengthItem, event: PointerEvent, width: number): void;
  /** Trip clock: a click on a leg's end, or an attempt to drag it. `from`: the end as it is drawn now. */
  times(team: number, leg: number, end: TimeEnd, from: () => HTMLElement | null): void;
  /** An arrow key on such an edge: one step longer (+1) or shorter (−1), `fine` with Alt. */
  step(item: LengthItem, direction: 1 | -1, fine: boolean): void;
  /** A click on a mark (computers): its card in the panel, and the play head on it; `keyboard`: the focus goes on in the card. */
  pick(mark: TimelineMark, keyboard: boolean): void;
  /** Phones: edit what a mark shows, in the leg and the right fold (or the Video tab for a follow switch). */
  edit(teamIndex: number, legIndex: number, kind: MarkKind | null, index?: number): void;
  /** Open the preview at this video second. */
  watch(time: number): void;
  /** A phone's preview: go to this video second, paused. */
  show(time: number): void;
}

/** While something is dragged: which length and what its label says (null: it is in the close-up, with its own label), and the bar as it was before the drag (`Draft`). */
export interface Dragged { item: LengthItem | null; value: number; what: string; scale: number; shift: number }

/** Marks closer than this (px) become one "+n" pill. */
const CLUSTER_GAP = 22;
/** A tap this close (px) to a mark picks it. */
const REACH = 22;

export const MARK_ICONS: Record<MarkKind, IconName> = {
  look: "palette", move: "videocam", hold: "alt_route", zoom: "zoom_in", circle: "360", follow: "visibility",
  wait: "hourglass_empty", pause: "pause", clockwait: "schedule", points: "emoji_events", event: "campaign",
};

/** Where a leg goes, short ("Salzburg Hbf"), so a bar can be told apart without tapping it. */
const destination = (project: Project, stopId: string | undefined) => (stopId ? stopById(project, stopId)?.name.split(",")[0].trim() ?? "" : "");

/** The team column: the team's marker, name and how long it travels (the marker alone where space is short); its title says `when`. */
const teamLabel = (team: Project["teams"][number], video: Project["video"], when: string, length = "") =>
  h("span", { class: "timeline-team", title: [team.name, when].filter(Boolean).join(" · ") }, markerPreview(markerLook(team, team.legs[0], true, markerSettings(video, team.legs[0], team)), 18, "marker-preview timeline-marker"),
    h("span", { class: "timeline-team-name" }, team.name), length ? h("span", { class: "timeline-team-total" }, length) : null);

/** Emoji, destination (its stop number, as on the map pins, when the bar is narrow) and the value. */
const segmentLabel = (emoji: string, together: boolean, name: string, stop: number) => {
  const value = h("span", { class: "segment-value" });
  const label = h("span", { class: "segment-label" },
    together ? h("span", { class: "segment-together", "data-kind": "together" }, icon("group", 14)) : null,
    h("span", { class: "segment-icon" }, emoji),
    h("span", { class: "segment-num", title: name }, String(stop)), h("span", { class: "segment-name" }, name), value);
  /** The seconds with their unit, and the edit icon when they were set by hand (they stay when the pace changes). */
  const setValue = (text: string, byHand: boolean) => value.replaceChildren(text, byHand ? h("span", { class: "segment-hand", "data-kind": "edit" }, icon("edit", 11)) : "");
  return { label, setValue };
};
const total = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;
const isPhone = () => window.matchMedia("(max-width: 760px)").matches;

/**
 * What is picked on a phone's bar (`BarStep.id`): the detail line under the map says it, and in the preview its card
 * changes it (controller/phoneCard.ts). Kept across redraws.
 */
let picked: { team: number; id: string } | null = null;
const pickers = new Set<() => void>();
export const barPick = () => picked;
/** Marks the pick again: the preview has a card for it, the bar under the map a line. */
export const drawPick = () => redrawDetail();
/** Another item is picked on the bar, or none. */
export const onBarPick = (listener: () => void) => { pickers.add(listener); };
export function pickOnBar(next: { team: number; id: string } | null) {
  picked = next;
  redrawDetail();
  pickers.forEach((listener) => listener());
}

/**
 * One bar per team with a segment per leg, in the time of the whole video: its opening and ending are
 * blocks around the legs, and everything (legs, marks, labels, play head) sits at its second over the
 * video's length, on the trip clock too. The edge of a leg, a pause, the opening or the ending can be dragged
 * (or moved with the arrow keys) to change its length (`controller/lengths.ts`; no legs on the trip clock).
 * The active team also gets a Look lane (map looks at a moment, nights), a camera lane above its bar (moves, detours,
 * follow switches) and a strip under it (waits, points, events). A click on a mark opens its card in the panel and moves the play head there;
 * on phones a tap says what it is, with Edit and Watch.
 * The tracks and the play head over them stay in place (index.html): only their rows are drawn again, so a
 * drag or the keyboard focus on the play head outlives a change.
 */
export function renderTimeline(root: HTMLElement, project: Project, active: number, real: Timeline, actions: TimelineActions, dragged: Dragged | null = null) {
  // During a drag the bar keeps its scale, so the edge stays under the hand; what gets longer runs out of it.
  const timeline = dragged ? { ...real, duration: dragged.scale } : real;
  const { schedules, duration } = timeline;
  if (!duration || !project.teams.some((team) => team.legs.length)) {
    root.hidden = true;
    return;
  }
  root.hidden = false;
  root.style.setProperty("--slide", dragged?.shift ? `${(-dragged.shift / duration) * 100}%` : "0%");
  const tripEnd = real.duration - endingSeconds(project);
  const focused = focusKey(root);
  const allMarks = project.teams.map((_, t) => timelineMarks(project, t, timeline));
  const several = project.teams.length > 1;
  const rows = project.teams.map((_, t) => (schedules ? clockRow(project, t, active, timeline, tripEnd, actions) : secondsRow(project, t, active, timeline, tripEnd, actions)));
  // The active team's marks: tappable in the lane and the strip.
  const marks = allMarks[active] ?? [];
  const row = rows[active];
  const lane = band("lane", marks.filter((mark) => mark.band === "lane"), "Camera marks");
  const looks = band("looks", marks.filter((mark) => mark.band === "looks"), "Map looks");
  const strip = band("strip", marks.filter((mark) => mark.band === "strip"), "Waits, points and events");
  if (row) {
    // The trip's sections, named above the camera lane (on the team the sections follow).
    const sections = project.teams[active] === partTeam(project) ? sectionBands(project, row.spans, duration) : null;
    if (sections) row.element.prepend(sections);
    row.element.prepend(looks.element, lane.element);
    row.element.append(strip.element);
    // Pauses, waits and the trip clock's waiting are drawn on the bar itself (stripes: the marker stands still).
    for (const mark of marks.filter((item) => item.kind === "wait")) row.track.append(waitStripe(mark));
  }
  rows.forEach((other, t) => {
    if (t === active) return;
    for (const mark of allMarks[t].filter((item) => item.kind === "wait")) other.track.append(waitStripe(mark));
  });

  // The header: a title and the total on phones, and the key ("What the marks mean").
  const rowsKinds = keyRows(project, allMarks, schedules);
  const keyButton = rowsKinds.length ? h("button", {
    type: "button", class: "icon-button timeline-key", "aria-label": "What the marks mean", title: "What the marks mean", "aria-haspopup": "menu",
    on: { click: () => showMenu(keyButton!, [...rowsKinds, { label: `${onBar() ? "Tap" : "Click"} a mark to see it or change it.`, icon: "" }, ...(previewCovers() && largerScreenSeen() ? [{ label: LARGER_SCREEN, icon: "" }] : [])], "What the marks mean", { className: "popover-key" }) },
  }, icon("info", 20)) : null;
  const headTotal = schedules
    ? (() => { const all = schedules.flat(); return `${formatClock(Math.min(...all.map((x) => x.depart)))}–${formatClock(Math.max(...all.map((x) => x.arrive)))}`; })()
    : total(real.duration);
  const head = h("div", { class: "timeline-head" }, h("span", { class: "timeline-head-title" }, "Timeline"), h("span", { class: "timeline-head-total" }, headTotal), keyButton);
  const hover = h("span", { class: "timeline-hover", "aria-hidden": "true", hidden: true });
  const detail = h("div", { class: "timeline-detail", hidden: true });
  const tracks = $(".timeline-tracks", root);
  const ruler = $(".timeline-ruler", root);
  for (const old of Array.from(root.children)) if (old !== tracks) old.remove();
  $(".timeline-rows", root).replaceChildren(...rows.map((item) => item.element));
  tracks.before(head);
  tracks.after(hover, detail);
  root.classList.toggle("has-teams", several);
  root.setAttribute("aria-label", schedules ? "Timeline on the trip clock: click to move the play head" : "Timeline: click to move the play head, drag the end of a leg to change its seconds");
  if (dragged?.item) dragLabel(project, real, dragged as Dragged & { item: LengthItem }, rows, active);

  /** Everything the phone's ‹ › go through: the active team's marks and legs, in time order. */
  const steps = barSteps(project, timeline, active, marks);
  /** On a phone what is tapped is picked: for the detail line under the map, or for the card in the preview. */
  const onBar = () => isPhone() || playhead.covers;
  const clusterOf = (mark: TimelineMark) => [...looks.clusters, ...lane.clusters, ...strip.clusters].find((group) => group.includes(mark) && group.length > 1) ?? null;
  const showLeg = (leg: number) => {
    pickOnBar({ team: active, id: `leg:${legRuns(project, project.teams[active])[leg]?.first ?? leg}` });
  };
  const openMark = (mark: TimelineMark, keyboard: boolean) => {
    if (!onBar()) return actions.pick(mark, keyboard);
    // Under the map a second tap closes the line; the card in the preview has its × for that.
    const again = picked?.id === mark.id && picked.team === active && !playhead.covers;
    if (playhead.covers) actions.show(markMoment(mark));
    pickOnBar(again ? null : { team: active, id: mark.id });
  };
  const leadTo = (leg: number) => destination(project, project.teams[active].stopIds[(legRuns(project, project.teams[active])[leg]?.last ?? leg) + 1]);

  const clearLegs = () => root.querySelectorAll(".segment.is-marked").forEach((segment) => segment.classList.remove("is-marked"));

  /** Phones: one line under the bar says what is picked, with ‹ ›, Edit and Watch. */
  function drawDetail() {
    // On computers the panel's open card is the pick (`markPicked`).
    root.querySelectorAll(".is-picked").forEach((element) => element.classList.remove("is-picked"));
    root.querySelectorAll(".timeline-guide").forEach((element) => element.remove());
    if (!onBar()) { detail.hidden = true; drawMarked(root); return; }
    const team = project.teams[active];
    if (!picked || picked.team !== active || !team || !row) {
      detail.hidden = true;
      clearLegs();
      return;
    }
    const list = steps;
    const index = list.findIndex((item) => item.id === picked!.id);
    if (index < 0) {
      // The opening and the ending are only picked in the preview, whose card says when an item is gone.
      if (!playhead.covers) picked = null;
      clearLegs();
      detail.hidden = true;
      return;
    }
    const item = list[index];
    const go = (step: number) => {
      pickOnBar({ team: active, id: list[(index + step + list.length) % list.length].id });
      (detail.querySelector(step < 0 ? "[data-step='-1']" : "[data-step='1']") as HTMLElement | null)?.focus();
    };
    const runs = legRuns(project, team);
    let heading: Node[];
    let line: string;
    let leg: number;
    let kind: MarkKind | null = null;
    let time: number;
    if (item.mark) {
      const mark = item.mark;
      const group = clusterOf(mark);
      heading = [icon(MARK_ICONS[mark.kind], 20), h("strong", {}, `${mark.title}${group ? ` · ${group.indexOf(mark) + 1} of ${group.length}` : ""}`)];
      line = mark.detail;
      leg = mark.leg;
      kind = mark.kind;
      time = mark.time;
      const element = [...looks.elements, ...lane.elements, ...strip.elements].find((entry) => entry.mark === mark)?.element;
      element?.classList.add("is-picked");
      row.element.append(h("span", { class: "timeline-guide", style: `--at: ${(mark.at * 100).toFixed(2)}%` }));
    } else {
      leg = item.leg!;
      const data = team.legs[leg];
      const from = destination(project, team.stopIds[runs[leg]?.first ?? leg]);
      const to = destination(project, team.stopIds[(runs[leg]?.last ?? leg) + 1]);
      heading = [h("span", { class: "timeline-detail-emoji", "aria-hidden": "true" }, data.icon), h("strong", {}, `Leg ${leg + 1}${from || to ? ` · ${from || "Start"} → ${to || "End"}` : ""}`)];
      const { hold } = team.legs[runs[leg].last];
      const events = marks.filter((mark) => runs[mark.leg]?.first === leg && mark.band === "strip").length;
      line = schedules
        ? `${formatClock(schedules[active][leg]?.depart ?? 0)} → ${formatClock(schedules[active][runs[leg].last]?.arrive ?? 0)}`
        : [`${secs(lengthOf(project, { kind: "leg", team: active, leg }))} ${data.autoDuration ? "auto" : "set by you"}`, hold ? `pause ${secs(hold)}` : "", events ? `${events} mark${events === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ");
      time = row.spans[leg]?.start ?? 0;
    }
    root.querySelectorAll<HTMLElement>(".timeline-row.is-active .segment").forEach((segment, i) => segment.classList.toggle("is-marked", runs[i]?.first === runs[leg]?.first));
    // The preview has the item's card in place of the line.
    if (playhead.covers) { detail.hidden = true; return; }
    const button = (label: string, name: IconName, attrs: Record<string, unknown>, text = "") =>
      h("button", { type: "button", "aria-label": label, title: label, ...attrs }, icon(name, 20), text);
    detail.replaceChildren(
      h("div", { class: "timeline-detail-head" }, ...heading,
        button("Close", "close", { class: "icon-button timeline-detail-close", on: { click: () => pickOnBar(null) } })),
      h("p", { class: "timeline-detail-line" }, line),
      h("div", { class: "timeline-detail-actions" },
        button("Previous mark", "chevron_left", { class: "timeline-step", "data-step": "-1", on: { click: () => go(-1) } }),
        button("Next mark", "chevron_right", { class: "timeline-step", "data-step": "1", on: { click: () => go(1) } }),
        button(kind === "follow" ? "Edit who the camera follows (Video tab)" : kind === "look" ? "Edit the map look (Video tab)" : `Edit in the leg${leadTo(leg) ? ` to ${leadTo(leg)}` : ""}`, "edit",
          { class: "button button-small timeline-edit", on: { click: () => actions.edit(active, leg, kind, item.mark && markIndex(item.mark)) } }, "Edit"),
        button(`Watch from ${videoClock(time)} in the video`, "play_arrow",
          { class: "button button-small button-light timeline-watch", on: { click: () => actions.watch(time) } }, "Watch")));
    detail.hidden = false;
  }

  /** A band of marks (the Look lane, the camera lane or the strip): one tab stop, ← → between marks, Enter opens. */
  function band(kind: "looks" | "lane" | "strip", list: TimelineMark[], label: string) {
    const holds = kind === "looks" ? lookHolds(project, timeline) : [];
    const element = h("div", { class: `timeline-${kind}${list.length ? "" : " has-no-marks"}`, role: "toolbar", "aria-label": label, hidden: !list.length && !holds.length }, ...holds);
    const elements: { mark: TimelineMark; element: HTMLElement }[] = list.map((mark, i) => ({ mark, element: markElement(mark, i === 0) }));
    element.append(...elements.map((entry) => entry.element));
    const result = { element, elements, clusters: [] as TimelineMark[][] };
    roving(element, () => elements.map((entry) => entry.element));
    // A tap near a mark picks it (marks are small); on the strip, elsewhere picks the leg there (phones).
    element.addEventListener("click", (event) => {
      if (event.target !== element) return;
      const box = element.getBoundingClientRect();
      const x = event.clientX - box.left;
      let best: { mark: TimelineMark; element: HTMLElement; distance: number } | null = null;
      for (const entry of elements) {
        const distance = Math.abs(entry.mark.at * box.width - x);
        if (distance <= REACH && (!best || distance < best.distance)) best = { ...entry, distance };
      }
      if (best) openMark(best.mark, false);
      else if (kind === "strip" && onBar() && row) {
        showLeg(legAtTime(row.spans, (x / box.width) * duration));
      }
    });
    return result;
  }

  function markElement(mark: TimelineMark, first: boolean) {
    const point = !mark.span || !DETOUR_KINDS.includes(mark.kind);
    const classes = { look: "look-mark", move: "move-tick", hold: "stop-mark", zoom: "stop-mark", circle: "stop-mark", follow: "switch-mark", wait: "wait-icon", points: "points-mark", event: "event-mark", pause: "", clockwait: "" }[mark.kind];
    const style = point
      ? `left: ${(mark.at * 100).toFixed(2)}%`
      : `left: ${(mark.at * 100).toFixed(2)}%; width: ${(mark.span * 100).toFixed(2)}%; --in: ${((mark.flyIn ?? 0) * 100).toFixed(1)}%; --out: ${((mark.flyOut ?? 0) * 100).toFixed(1)}%`;
    const element = h("button", {
      type: "button", class: `tl-mark ${classes}${point ? " is-point" : " is-band"}`, style, "data-kind": mark.kind, "data-leg": mark.leg, "data-key": mark.id,
      "data-time": mark.time.toFixed(2), "data-item": markItem(mark), "aria-label": mark.label, tabindex: first ? "0" : "-1",
      on: {
        click: (event: MouseEvent) => { event.stopPropagation(); openMark(mark, event.detail === 0); },
        pointerenter: (event: PointerEvent) => { if (event.pointerType === "mouse") showHover(mark, element); },
        pointerleave: () => { hover.hidden = true; },
        focus: () => showHover(mark, element),
        blur: () => { hover.hidden = true; },
      },
    }, h("span", { class: "tl-chip" }, icon(MARK_ICONS[mark.kind], 16)),
    mark.value ? h("span", { class: "tl-value" }, mark.value) : null);
    return element;
  }
  function showHover(mark: TimelineMark, element: HTMLElement) {
    if (onBar()) return;
    hover.textContent = mark.label;
    hover.hidden = false;
    const base = root.getBoundingClientRect();
    const box = (element.querySelector(".tl-chip") ?? element).getBoundingClientRect();
    const width = hover.offsetWidth;
    const centre = box.left + box.width / 2 - base.left;
    hover.style.left = `${Math.max(4, Math.min(base.width - width - 4, centre - width / 2))}px`;
    hover.style.top = `${box.top - base.top - hover.offsetHeight - 4}px`;
  }

  // Marks closer than 22 px become one pill with their count; worked out again when the width changes.
  const layout = () => {
    ruler.replaceChildren(...(isPhone() ? [] : barTicks(timeline, ruler.clientWidth)).map((tick) =>
      h("span", { class: tick.at ? "timeline-tick" : "timeline-tick is-start", style: `left: ${(tick.at * 100).toFixed(3)}%` }, h("span", {}, tick.text))));
    clearUnderBubble($("#timeline-plane", root));
    for (const item of [looks, lane, strip]) {
      item.element.querySelectorAll(".tl-cluster").forEach((pill) => pill.remove());
      const width = item.element.clientWidth;
      if (!width) continue;
      item.clusters = clusterMarks(item.elements.map((entry) => entry.mark), width, CLUSTER_GAP);
      for (const entry of item.elements) entry.element.classList.toggle("is-clustered", item.clusters.some((group) => group.length > 1 && group.includes(entry.mark)));
      for (const group of item.clusters) {
        if (group.length < 2) continue;
        const at = group.reduce((sum, mark) => sum + mark.at, 0) / group.length;
        const pill = h("button", {
          type: "button", class: "tl-cluster", style: `left: ${(at * 100).toFixed(2)}%`, "data-kind": "cluster", tabindex: "-1",
          "aria-label": `${group.length} marks: ${group.map((mark) => mark.title).join("; ")}`,
          on: {
            click: (event: Event) => {
              event.stopPropagation();
              if (onBar()) { openMark(group[0], false); return; }
              showMenu(pill, group.map((mark) => ({ label: mark.title, detail: mark.detail, icon: icon(MARK_ICONS[mark.kind], 18), action: () => openMark(mark, false) })), `${group.length} marks here`);
            },
          },
        }, String(group.length));
        item.element.append(pill);
      }
    }
    drawDetail();
  };
  redrawDetail = drawDetail;
  observer?.disconnect();
  // Only a new width moves the marks. Opening the detail line changes the height: drawing again then would
  // replace the buttons under the finger (a lost tap or focus).
  let width = root.clientWidth;
  observer = new ResizeObserver(() => {
    if (root.clientWidth === width) return;
    width = root.clientWidth;
    layout();
  });
  observer.observe(root);
  layout();
  if (focused) refocus(root, focused);

  // Phones: a tap on a leg also says what it is in the detail line.
  if (row) {
    row.element.querySelectorAll<HTMLElement>(".segment").forEach((segment, leg) => segment.addEventListener("click", () => { if (onBar()) showLeg(leg); }));
    for (const end of ["opening", "ending"]) row.element.querySelector(`.is-${end}`)?.addEventListener("click", () => { if (playhead.covers) pickOnBar({ team: active, id: end }); });
  }
  root.onkeydown = (event) => {
    if (event.key === "Escape" && !detail.hidden) pickOnBar(null);
  };
}

/** The handle or mark that has the keyboard: the same one gets it back when the rows are drawn again. */
const focusKey = (root: HTMLElement) => (root.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.key ?? null : null);
function refocus(root: HTMLElement, key: string) {
  const all = Array.from(root.querySelectorAll<HTMLElement>("[data-key]"));
  // A pause of 0 s is gone: its leg's edge is next to where it was. Without an opening or ending: the next edge.
  const next = all.find((element) => element.dataset.key === key) ?? all.find((element) => element.dataset.key === key.replace("pause", "leg")) ?? root.querySelector<HTMLElement>(".segment-handle");
  if (!next) return;
  if (next.classList.contains("tl-mark")) next.parentElement!.querySelectorAll(".tl-mark").forEach((mark) => mark.setAttribute("tabindex", mark === next ? "0" : "-1"));
  next.focus({ preventScroll: true });
}

/** The value beside the dragged edge, what it sticks to and how long the video gets. */
function dragLabel(project: Project, real: Timeline, { item, value, what, scale, shift }: Dragged & { item: LengthItem }, rows: Row[], active: number) {
  const row = rows["team" in item ? item.team : active] ?? rows[0];
  const at = Math.max(0, Math.min(1, (edgeTime(project, real, item) - shift) / scale));
  row.element.append(h("span", { class: "timeline-length", "aria-hidden": "true", style: `left: ${at * 100}%; transform: translateX(${-at * 100}%)` },
    h("b", {}, secs(value)), what ? ` · ${what}` : "", h("small", {}, ` · video ${videoClock(real.duration, true)}`)));
  row.element.querySelector(`[data-key="${handleKey(item)}"]`)?.classList.add("is-held");
}

/**
 * Trip clock: a leg's end. Its times are typed, not dragged: a click, or a drag that comes to nothing otherwise, opens
 * them (`open` gets the end as it is drawn now, in `root`).
 */
export function timeEdge({ end, key, at, words, inside, name = "", tab = true }: { end: TimeEnd; key: string; at: string; words: string; inside: "start" | "end"; name?: string; tab?: boolean }, open: (from: () => HTMLElement | null) => void, root: HTMLElement) {
  const show = () => open(() => root.querySelector<HTMLElement>(`[data-key="${key}"]`));
  let pressed = false;
  const button: HTMLButtonElement = h("button", {
    type: "button", class: `time-edge is-${inside}`, style: `left: ${at}`, tabindex: tab ? "0" : "-1", "data-key": key, "data-end": end, "aria-haspopup": "dialog",
    "aria-label": `${name}${end === "depart" ? "Leaves" : "Arrives"}: ${words}`, title: `${words}\nClick to change when it leaves and arrives (on the trip clock, times are typed)`,
    on: {
      pointerdown: (event: PointerEvent) => { if (event.button === 0) { pressed = true; button.setPointerCapture(event.pointerId); } },
      pointerup: () => { if (pressed) show(); pressed = false; },
      pointercancel: () => { pressed = false; },
      // The pointer has opened it already; Enter and Space say no detail.
      click: (event: MouseEvent) => { event.stopPropagation(); if (event.detail === 0) show(); },
    },
  });
  return button;
}

const handleKey = (item: LengthItem) => ("team" in item ? `${item.kind}:${item.team}:${item.leg}` : item.kind);

/** The edge of a leg, pause, opening or ending: drag it, or focus it and press the arrow keys. */
function lengthHandle(project: Project, item: LengthItem, name: string, track: HTMLElement, actions: TimelineActions, extra = "", style = "") {
  const value = lengthOf(project, item);
  const { min, max } = lengthRange(project, item);
  const auto = isAutoLength(project, item);
  let pressed = NaN;
  return h("button", {
    type: "button", class: `segment-handle${extra}`, role: "slider", style, "data-key": handleKey(item), "data-handle": item.kind,
    "aria-label": name, "aria-valuemin": min, "aria-valuemax": max, "aria-valuenow": value, "aria-valuetext": `${value} seconds${auto ? ", automatic" : ""}`,
    title: `${name}: ${secs(value)}. Drag, or press ← →; with Alt in tenths of a second`,
    on: {
      // Under a phone's map the edge covers up to half of a short leg: a tap on it picks the leg, like one beside it.
      click: (event: MouseEvent) => { if (!isPhone() || item.kind !== "leg" || Math.abs(event.clientX - pressed) > 3) event.stopPropagation(); },
      keydown: (event: KeyboardEvent) => {
        const direction = ({ ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 } as const)[event.key];
        if (!direction || event.ctrlKey || event.metaKey) return;
        event.preventDefault();
        actions.step(item, direction, event.altKey);
      },
      pointerdown: (event: PointerEvent) => { pressed = event.clientX; actions.hold(item, event, track.clientWidth); },
    },
  });
}

/** The number of a mark's item: on its leg, or in the video's list (a camera switch, a map look). */
export const markIndex = (mark: TimelineMark) => mark.index ?? (mark.kind === "follow" || mark.kind === "look" ? Number(mark.id.split(":")[1]) : undefined);
/** The second of the video that shows what a mark does: a move at its point, a detour while it stays, a look once it is there. */
export const markMoment = (mark: TimelineMark) => mark.time + (mark.kind === "move" ? 0 : mark.kind === "look" ? mark.length + 0.02 : (mark.flyIn ?? 0) * mark.length + 0.02);

/** The panel's card (or field) a mark belongs to, if it has one. */
export const markItem = (mark: TimelineMark) => (DETOUR_KINDS.includes(mark.kind) ? itemId("detour", mark.index ?? 0)
  : mark.kind === "move" || mark.kind === "wait" ? itemId(mark.kind, mark.index ?? 0) : mark.kind === "event" ? itemId("event", 0) : mark.kind === "follow" || mark.kind === "look" ? itemId(mark.kind, markIndex(mark)!) : undefined);
/** Computers: the mark of the picked item on legs `first` to `last` (none: `null`), the same one as the open card and in the close-up. */
export function markPicked(root: HTMLElement, first: number, last: number, item: string | null) {
  marked = { first, last, item };
  if (!isPhone() && !playhead.covers) drawMarked(root);
}
/** What `markPicked` was told last: a window made wider than a phone's shows it again. */
let marked: { first: number; last: number; item: string | null } = { first: 0, last: 0, item: null };
function drawMarked(root: HTMLElement) {
  const { first, last, item } = marked;
  root.querySelectorAll<HTMLElement>(".tl-mark").forEach((mark) => mark.classList.toggle("is-picked", item !== null && mark.dataset.item === item && (mark.dataset.kind === "follow" || mark.dataset.kind === "look" || (Number(mark.dataset.leg) >= first && Number(mark.dataset.leg) <= last))));
}

let observer: ResizeObserver | null = null;
/** The latest drawing's detail line (a tap on a leg can redraw the timeline before it is shown). */
let redrawDetail = () => {};

/** A wait on the way: a low striped band on the bar (stripes: the marker stands still). */
const waitStripe = (mark: TimelineMark) => h("span", {
  class: "wait-mark", style: `left: ${(mark.at * 100).toFixed(3)}%; width: ${(mark.span * 100).toFixed(3)}%`, "aria-hidden": "true", title: mark.title,
});

/** How long looks hold, as thin lines in the Look lane in the colors of their maps: those of moments, and the nights they don't cover. */
function lookHolds(project: Project, timeline: Timeline) {
  const { duration } = timeline;
  const { lookMoments, night, layers, endLook } = project.video;
  if (noMap({ layers })) return [];
  // The ending's own look lies over all of them.
  const last = duration - (endLook ? endingSeconds(project) : 0);
  const line = (from: number, until: number, id: string | null, name: string, title: string) => {
    const { land, water } = swatchOf(lookById(project, id)?.theme ?? project.theme);
    return h("span", { class: `look-hold ${name}`, style: `left: ${(from / duration) * 100}%; width: ${(Math.max(0, Math.min(last, until) - from) / duration) * 100}%; --land: ${land}; --water: ${water}`, title });
  };
  const nights = lookById(project, night.look) ? nightTimes(project, timeline) : [];
  return [
    ...nights.filter(({ from }) => from < last).map(({ from, until }) => line(from, until, night.look, "is-night", `Night look ${lookWords(project, night.look)} · ${formatClock(night.from)} to ${formatClock(night.until)}`)),
    ...lookMoments.flatMap((item, k) => (item.look === null || item.at >= last ? [] : [line(item.at, lookMoments[k + 1]?.at ?? duration, item.look, "is-moment", `Map look ${lookWords(project, item.look)}`)])),
  ];
}

/** The rows of the key: only marks this trip has. */
function keyRows(project: Project, allMarks: TimelineMark[][], schedules: LegTimes[][] | null): MenuItem[] {
  const kinds = new Set(allMarks.flat().map((mark) => mark.kind));
  const legs = project.teams.flatMap((team) => team.legs);
  const several = project.teams.length > 1;
  const keyCount = new Map<string, number>();
  const stopCount = new Map<string, number>();
  for (const team of project.teams) {
    team.legs.forEach((_, i) => keyCount.set(legKey(team, i), (keyCount.get(legKey(team, i)) ?? 0) + 1));
    new Set(team.stopIds).forEach((id) => stopCount.set(id, (stopCount.get(id) ?? 0) + 1));
  }
  const together = several && [...keyCount.values()].some((count) => count > 1);
  const meets = several && project.teams.some((team) => team.stopIds.slice(1).some((id) => (stopCount.get(id) ?? 0) > 1));
  const swatch = (name: string, child?: Node) => h("span", { class: `key-swatch key-${name}` }, child ?? "");
  const rows: MenuItem[] = [];
  const add = (show: boolean, iconNode: Node, label: string, detail?: string) => { if (show) rows.push({ icon: iconNode, label, detail }); };
  add(kinds.has("pause") || kinds.has("wait") || kinds.has("clockwait"), swatch("stripes"), "Stripes: the marker stands still", "A pause at a stop, or a wait on the way");
  add(kinds.has("wait"), icon("hourglass_empty", 18), "Wait on the way", "The marker stops for a moment; the video goes on");
  add(kinds.has("pause"), icon("pause", 18), "Pause at the stop", "The marker stands still at the stop");
  add(kinds.has("clockwait"), icon("schedule", 18), "Waiting at the stop", "On the trip clock, until the team leaves");
  add(kinds.has("move"), icon("videocam", 18), "Camera move", "From here the camera changes its zoom, angle or what it looks at");
  add(kinds.has("hold"), swatch("band", icon("alt_route", 14)), "Camera detour", "The camera flies off, stays, and flies back to the route");
  add(kinds.has("zoom"), icon("zoom_in", 18), "Detour: zoom in for a moment");
  add(kinds.has("circle"), icon("360", 18), "Detour: circle the stop");
  add(kinds.has("look"), icon("palette", 18), "The map changes its look here", "Until the next one, or back to the legs' looks");
  add(!kinds.has("look") && schedules !== null && project.video.night.on, swatch("night"), "Night: the map has its night look");
  add(kinds.has("follow"), icon("visibility", 18), "Camera follows another team from here");
  add(together, icon("group", 18), "Travelling together", "with another team");
  add(meets, swatch("ring"), "Meets another team here");
  add(kinds.has("points"), icon("emoji_events", 18), "Points given here");
  add(kinds.has("event"), icon("campaign", 18), "Event shown here");
  add(!schedules && legs.some((leg) => !leg.autoDuration), icon("edit", 18), "Seconds set by you", "They stay when the pace changes");
  return rows;
}

interface Row {
  element: HTMLElement;
  track: HTMLElement;
  /** When each leg starts, arrives and is over, in seconds of the video. */
  spans: LegSpan[];
}

/** The sections as named bands over the journey bar. */
function sectionBands(project: Project, spans: LegSpan[], duration: number): HTMLElement | null {
  const sections = sectionsOf(project);
  if (!sections.length) return null;
  return h("div", { class: "timeline-sections", "aria-label": "Sections", role: "group" }, ...sections.map((section) => {
    const from = spans[section.from]?.start ?? 0;
    const width = (spans[section.to - 1]?.until ?? from) - from;
    const name = section.name || `Section ${section.number}`;
    return h("span", {
      class: `timeline-section${section.number % 2 ? "" : " is-even"}`, style: `left:${(from / duration) * 100}%;width:${(width / duration) * 100}%`,
      title: `Section ${section.number}${section.name ? `: ${name}` : ""}${section.title ? " (title card)" : ""}`,
    }, section.name ? `${section.number} · ${name}` : name);
  }));
}

/** The opening or the ending, a plain block at its end of the bar; `edge`: with a handle for its length (once, on the active team's bar). */
function endBlock(project: Project, kind: "opening" | "ending", duration: number, track: HTMLElement, edge: boolean, actions: TimelineActions) {
  const seconds = kind === "opening" ? project.video.intro : endingSeconds(project);
  if (!seconds) return null;
  const name = kind === "opening" ? "Opening" : "Ending";
  return h("div", { class: `segment-end is-${kind}`, style: `width: ${(seconds / duration) * 100}%`, title: `${name} · ${secs(seconds)}${kind === "ending" ? project.video.outro === null ? ", set automatically" : ", set by you" : ""}` }, h("span", {}, name),
    edge ? lengthHandle(project, { kind }, name, track, actions, " is-inside") : null);
}

/** Seconds mode: a segment per leg, with its pause, and a handle for the length of each. */
function secondsRow(project: Project, t: number, active: number, timeline: Timeline, tripEnd: number, actions: TimelineActions): Row {
  const { duration } = timeline;
  const team = project.teams[t];
  const several = project.teams.length > 1;
  // Stretches and stops more than one team uses: shown as "together" and "meet" marks.
  const keyCount = new Map<string, number>();
  const stopCount = new Map<string, number>();
  for (const other of project.teams) {
    other.legs.forEach((_, i) => keyCount.set(legKey(other, i), (keyCount.get(legKey(other, i)) ?? 0) + 1));
    new Set(other.stopIds).forEach((id) => stopCount.set(id, (stopCount.get(id) ?? 0) + 1));
  }
  const track = h("div", { class: "timeline-track" });
  // A leg into a bend point is labelled with where the whole leg goes, numbered like the map pins.
  const runs = legRuns(project, team);
  let visible = 0;
  const pinNumber = team.stopIds.map((id) => (stopById(project, id)?.showMarker === false ? visible : (visible += 1)));
  const spans = legSpans(project, timeline, t);
  const opening = endBlock(project, "opening", duration, track, t === active, actions);
  if (opening) track.append(opening);
  team.legs.forEach((leg, i) => {
    const length = leg.duration + leg.hold;
    const together = several && (keyCount.get(legKey(team, i)) ?? 0) > 1;
    const meets = several && (stopCount.get(team.stopIds[i + 1]) ?? 0) > 1;
    const end = runs[i]?.last ?? i;
    const to = destination(project, team.stopIds[end + 1]);
    const { label, setValue } = segmentLabel(leg.icon, together, to, pinNumber[end + 1]);
    // Seconds set by hand stay when the pace changes; only "auto" legs follow it
    // (bars are drawn relative to the total, so a kept leg's bar still gets shorter or longer).
    setValue(secs(leg.duration), !leg.autoDuration);
    const title = `${to ? `To ${to}` : `Leg ${i + 1}`} · ${secs(leg.duration)}, ${leg.autoDuration ? "set automatically" : "set by you (stays when the pace changes)"}${leg.hold ? ` · pause ${secs(leg.hold)}` : ""}${together ? " · together with another team" : ""}${meets ? ` · meets another team${to ? ` at ${to}` : ""}` : ""}`;
    const look = lookById(project, leg.look);
    const segment = h("div", {
      class: `segment${together ? " is-together" : ""}${meets ? " meets" : ""}${look ? " has-look" : ""}`, style: `--leg-color: ${leg.color}; width: ${(length / duration) * 100}%`,
      title: look ? `${title} · map look ${look.name}` : title,
      on: { click: () => { if (!playhead.covers) actions.select(t, i); } },
    },
    h("span", { class: "segment-travel", style: `flex: ${leg.duration}` }, label),
    leg.hold ? h("span", { class: "segment-hold", style: `flex: ${leg.hold}`, "data-kind": "pause" }, h("span", { class: "segment-hold-icon" }, icon("pause", 14))) : null);
    // A run of legs joined at bend points is one leg: its edge is at its end, for all of its parts.
    if (i === end) {
      const who = several ? `${team.name}: ` : "";
      const isLast = i === team.legs.length - 1;
      const share = leg.duration / length;
      // Beside a pause, the ending or the end of the bar the edge lies on its own side, so that the two can be told apart.
      const inside = leg.hold > 0 || isLast;
      segment.append(lengthHandle(project, { kind: "leg", team: t, leg: i }, `${who}Seconds of the leg${to ? ` to ${to}` : ` ${i + 1}`}`, track, actions,
        inside ? " is-inside" : "", `left: ${share * 100}%; width: min(var(--grip), ${share * 50}%)`));
      if (leg.hold) {
        segment.append(lengthHandle(project, { kind: "pause", team: t, leg: i }, `${who}Pause${to ? ` at ${to}` : ` after leg ${i + 1}`}`, track, actions,
          isLast ? " is-inside" : "", `left: 100%; width: min(var(--grip), ${isLast ? (1 - share) * 60 : 50}%)`));
      }
    }
    track.append(segment);
  });
  const ending = endBlock(project, "ending", duration, track, t === active, actions);
  if (ending) {
    // A team that arrives earlier waits for the others.
    ending.style.marginLeft = `${Math.max(0, (tripEnd - (spans.at(-1)?.until ?? 0)) / duration) * 100}%`;
    track.append(ending);
  }
  const element = h("div", { class: t === active ? "timeline-row is-active" : "timeline-row", style: `--team-color: ${team.color}` },
    several ? teamLabel(team, project.video, `travels ${total(totalDuration(team.legs))}`, total(totalDuration(team.legs))) : null, track);
  return { element, track, spans };
}

/**
 * Trip clock: the same bar, with every leg where the video shows it, so waits, late starts and meet-ups
 * line up and a quiet stretch the video skips is as narrow as it plays (marked as a break).
 * A click opens the leg; one on its end its times (`timeEdge`).
 */
function clockRow(project: Project, t: number, active: number, timeline: Timeline, tripEnd: number, actions: TimelineActions): Row {
  const { duration } = timeline;
  const place = (from: number, to: number) => `left: ${(from / duration) * 100}%; width: ${((to - from) / duration) * 100}%`;
  const several = project.teams.length > 1;
  const team = project.teams[t];
  const track = h("div", { class: "timeline-track timeline-clock" });
  const opening = endBlock(project, "opening", duration, track, t === active, actions);
  if (opening) track.append(opening);
  const spans = legSpans(project, timeline, t);
  const times = timeline.schedules?.[t] ?? [];
  const runs = legRuns(project, team);
  const root = $("#timeline");
  /** A leg's end that opens its times: one per leg (a run is one), the start only where the arrival before is somewhere else. */
  const edge = (i: number, end: TimeEnd, at: number, inside: "start" | "end") => {
    const { first, last } = runs[i];
    return timeEdge({ end, key: `time:${t}:${first}:${end}`, at: `${(at / duration) * 100}%`, inside, words: legTimesText(times, first, last), name: `${several ? `${team.name}, ` : ""}leg to ${destination(project, team.stopIds[last + 1])}: ` },
      (from) => actions.times(t, first, end, from), root);
  };
  spans.forEach((span, i) => {
    const leg = team.legs[i];
    const look = lookById(project, leg.look);
    const to = destination(project, team.stopIds[i + 1]);
    track.append(h("div", {
      class: `segment segment-at${look ? " has-look" : ""}`, style: `--leg-color: ${leg.color}; ${place(span.start, span.arrive)}`,
      title: `${to ? `To ${to}` : `Leg ${i + 1}`} · ${formatClock(times[i].depart)} → ${formatClock(times[i].arrive)}${look ? ` · map look ${look.name}` : ""}`,
      on: { click: () => { if (!playhead.covers) actions.select(t, i); } },
    }, h("span", { class: "segment-travel" }, segmentLabel(leg.icon, false, to, i + 2).label)));
    if (i === runs[i].first && (!i || spans[i - 1].until > spans[i - 1].arrive)) track.append(edge(i, "depart", span.start, "start"));
    if (i === runs[i].last) track.append(edge(i, "arrive", span.arrive, "end"));
    if (span.until > span.arrive) {
      track.append(h("div", {
        class: "segment-wait", "data-kind": "clockwait", style: place(span.arrive, span.until),
        title: `Waits${to ? ` at ${to}` : ""} · ${Math.round(times[i + 1].depart - times[i].arrive)} min`,
      }));
    }
  });
  for (const quiet of timeline.skipped) {
    track.append(h("div", { class: "timeline-break", style: place(quiet.at, quiet.until), title: `Nobody travels for ${formatWait(Math.round(quiet.to - quiet.from))}: the video skips it` }));
  }
  const ending = endBlock(project, "ending", duration, track, t === active, actions);
  if (ending) {
    ending.style.left = `${(tripEnd / duration) * 100}%`;
    track.append(ending);
  }
  const element = h("div", { class: t === active ? "timeline-row is-active" : "timeline-row", style: `--team-color: ${team.color}` },
    several ? teamLabel(team, project.video, times.length ? `${formatClock(times[0].depart)}–${formatClock(times[times.length - 1].arrive)}` : "") : null, track);
  return { element, track, spans };
}
