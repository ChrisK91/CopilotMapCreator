import { buildTimeline } from "../model/clock";
import { shownProject } from "../model/draft";
import { onPlayhead, playhead } from "../model/playhead";
import { store } from "../model/store";
import { legAtTime, legSpans } from "../model/timelineEdit";
import { $ } from "../view/dom";
import { laneCount, legView, timeAt, type LegItem, type LegView } from "../view/legItems";
import { drawLegHead, drawLegTicks, renderLegLanes } from "../view/legLanes";
import { setupSeek } from "../view/playhead";

// The close-up of a leg in the dock (computers): its button, which leg it shows, and its play head. Open or closed
// is remembered; what is picked in it is the panel's open card (view/itemCard.ts).

const KEY = "waypoint-slop:closeup";

export interface CloseupHooks {
  /** The leg that is open in the list, or null. */
  selected(): number | null;
  /** The item of leg `leg` that is picked: "move:0". */
  picked(leg: number): string | null;
  pick(leg: number, item: LegItem, keyboard: boolean): void;
  /** Opens a leg in the list. */
  open(leg: number): void;
  /** Shows the moment of a leg or an item (seconds of the whole video), also outside the previewed part. */
  show(time: number): void;
  /** Moves the play head (seconds of the whole video). */
  seek(time: number): void;
}

export function setupCloseup(hooks: CloseupHooks) {
  const root = $("#leg-closeup");
  const button = $<HTMLButtonElement>("#closeup-button");
  const tracks = $("#closeup-tracks");
  let wanted = false;
  try { wanted = localStorage.getItem(KEY) === "on"; } catch { /* closed */ }
  let view: LegView | null = null;
  /** The item marked last: one picked elsewhere scrolls into view, once. */
  let marked: string | null = null;
  const timelineNow = () => buildTimeline(shownProject(), store.routes, store.paths);

  /** The leg open in the list; else the one shown while the play head is on it; else the one under the play head. */
  function legNow(): number | null {
    const team = shownProject().teams[store.activeTeam];
    if (!team?.legs.length) return null;
    const open = hooks.selected();
    if (open !== null) return open;
    const { time } = playhead;
    if (view && view.team === store.activeTeam && team.legs[view.first] && time >= view.start - 0.01 && time <= view.end + 0.01) return view.first;
    return legAtTime(legSpans(shownProject(), timelineNow(), store.activeTeam), time);
  }

  function draw() {
    const leg = legNow();
    button.disabled = leg === null || playhead.rendering;
    const project = shownProject();
    const timeline = timelineNow();
    view = wanted && leg !== null ? legView(project, timeline, store.routes, store.activeTeam, leg) : null;
    root.hidden = !view;
    button.setAttribute("aria-expanded", String(Boolean(view)));
    const segments = document.querySelectorAll("#timeline .timeline-row.is-active .segment");
    segments.forEach((segment, i) => segment.classList.toggle("is-closeup", view !== null && i >= view.first && i <= view.last));
    if (!view) return;
    const shown = view;
    const picked = hooks.picked(leg!);
    const team = project.teams[store.activeTeam];
    renderLegLanes(root, { view, timeline, team: project.teams.length > 1 ? team : null, color: team.legs[view.first].color, room: laneCount(project, store.activeTeam), picked }, {
      pick: (item, keyboard) => hooks.pick(leg! >= shown.first && leg! <= shown.last ? leg! : shown.first, item, keyboard),
      step(direction) {
        const next = direction > 0 ? shown.last + 1 : shown.first - 1;
        if (!team.legs[next]) return;
        hooks.open(next);
        // The picture goes along, unless it is there already.
        if (view && (playhead.time < view.start || playhead.time > view.until)) hooks.show(view.start);
      },
    });
    drawLegHead(root, view, playhead.time);
    if (picked !== marked) root.querySelector(".is-picked")?.scrollIntoView({ block: "nearest" });
    marked = picked;
  }

  button.addEventListener("click", () => {
    wanted = !wanted;
    try { localStorage.setItem(KEY, wanted ? "on" : "off"); } catch { /* not kept, still applied */ }
    draw();
  });
  // A press on the bar moves the play head at once. Drawing another leg then could move the bar away from under the
  // pointer (more lanes, a higher dock) and lose the click that opens the leg: it waits for the release or a drag.
  let pressed = false;
  document.addEventListener("pointerdown", () => { pressed = true; }, true);
  for (const over of ["pointerup", "pointercancel"]) document.addEventListener(over, () => { pressed = false; setTimeout(follow); }, true);
  function follow() {
    if (!view) return;
    // With no leg open in the list it follows the play head from leg to leg.
    const leg = legNow();
    const other = leg !== null && (leg < view.first || leg > view.last || view.team !== store.activeTeam);
    if (other && !(pressed && !document.querySelector(".is-seeking"))) return draw();
    drawLegHead(root, view, playhead.time);
  }
  onPlayhead(follow);
  setupSeek(tracks, $(".closeup-plane", root), {
    ready: () => Boolean(view) && !playhead.rendering,
    only: () => false,
    seek: (share) => { if (view) hooks.seek(timeAt(view, share)); },
  });
  let width = 0;
  new ResizeObserver(() => {
    if (!view || tracks.clientWidth === width) return;
    width = tracks.clientWidth;
    drawLegTicks(root, view, timelineNow());
  }).observe(tracks);

  return { draw };
}
