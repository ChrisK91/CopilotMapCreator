import { buildTimeline } from "../model/clock";
import { onDraft, shownProject } from "../model/draft";
import { onPlayhead, playhead } from "../model/playhead";
import { legRuns } from "../model/runs";
import { store, type Change } from "../model/store";
import { isMark, placeAtSpot, placeOf, spotOf, wayOn, type MarkItem } from "../model/timelineEdit";
import { stopById } from "../model/project";
import type { LatLng } from "../model/types";
import { $, COVERING, previewCovers, setStatus } from "../view/dom";
import type { EditorMap } from "../view/EditorMap";
import { dragWords, legView, spokenWords, type LegItem } from "../view/legItems";
import { MapItems } from "../view/mapItems";
import { mapPins, moveStretch, type MapPin } from "../view/mapPins";
import type { Hand, Held } from "./lengths";
import { setupViewFrame } from "./viewFrame";

// The items on the map (computers): the *Items* switch in the map's tools, which items show, and what picking, dragging
// and the arrow keys do with them. The picked item is the panel's open card, as in the close-up; a drag is that of the
// timeline (controller/lengths.ts), only that the hand moves along the route.

const KEY = "waypoint-slop:map-items";
/** An item this close (px along the route) to something it sticks to goes there; at most this many seconds. */
const STICK = 6;
const STICK_SECONDS = 0.6;

export interface MapItemsHooks {
  /** The leg that is open in the list, or null. */
  selected(): number | null;
  /** The item of leg `leg` that is picked: "move:0". */
  picked(leg: number): string | null;
  pick(leg: number, item: LegItem, keyboard: boolean): void;
  held(): Held | null;
  slide(item: MarkItem, box: HTMLElement, hand: Hand, event: PointerEvent): void;
  /** False when the item is at the end of its range. */
  nudge(item: MarkItem, direction: 1 | -1): boolean;
  /** The project has a new view for a detour: show it everywhere and take it as an edit. */
  written(): void;
  /** Opens the card of an item, with the keyboard. */
  open(item: MarkItem): void;
  /** A moment as the play head says it. */
  says(time: number): string;
}

export function setupMapItems(editorMap: EditorMap, hooks: MapItemsHooks) {
  const button = $<HTMLButtonElement>("#items-button");
  const said = $("#items-said");
  let wanted = false;
  try { wanted = localStorage.getItem(KEY) === "on"; } catch { /* off */ }
  /** *Edit on map* is on: a drag there means stops and bend points. */
  let editing = false;
  const timelineOf = (project = shownProject()) => buildTimeline(project, store.routes, store.paths);

  /** The words of a place, as the close-up says them. `item` as it is in the project that shows. */
  function wordsOf(item: MarkItem) {
    const [now, before] = [shownProject(), store.project].map((project) => legView(project, timelineOf(project), store.routes, item.team, item.leg));
    return now && before ? dragWords(shownProject(), timelineOf(), now, before, item, "place") : { main: "", rest: "" };
  }

  const items = new MapItems(editorMap.map, {
    pick: (pin, keyboard) => hooks.pick(pin.leg, pin.item, keyboard),
    says: (pin) => hooks.says(pin.item.start),
    press(pin, event, place) {
      if (!viewFrame.held) hooks.slide(pin.drag, items.box, handOf(pin.drag, place), event);
    },
    nudge(pin, direction) {
      const moved = hooks.nudge(pin.drag, direction);
      said.textContent = spokenWords(wordsOf(pin.drag), moved);
    },
  });

  /** The view the picked detour holds. */
  const viewFrame = setupViewFrame(editorMap, {
    written: hooks.written, open: hooks.open, busy: () => hooks.held() !== null, say: (words) => { said.textContent = words; },
  });

  /** The hand on the map, as seconds the item is moved by: the place nearest to it on the item's own leg. */
  function handOf(item: MarkItem, place: (event: PointerEvent, around: number, from: number, to: number) => number): Hand {
    return (event) => {
      const route = store.routes[item.team];
      const timeline = timelineOf(store.project);
      const way = wayOn(store.project, timeline, route, item.team, item.leg);
      const shown = shownProject();
      const shownWay = wayOn(shown, timelineOf(shown), route, item.team, item.leg);
      if (!way || !shownWay) return null;
      const progress = place(event, spotOf(shown, timelineOf(shown), shownWay, item), way.from, way.to);
      const pixel = route.progressPerPixel(progress, editorMap.map.getZoom());
      // Back where it was: also a move at a moment when the marker waits there.
      if (Math.abs(progress - spotOf(store.project, timeline, way, item)) < pixel) return { moved: 0, reach: 0 };
      const at = (spot: number) => placeAtSpot(store.project, timeline, way, item, spot);
      const near = (at(Math.min(way.to, progress + STICK * pixel)) - at(Math.max(way.from, progress - STICK * pixel))) / 2;
      return { moved: at(progress) - placeOf(store.project, timeline, item).value, reach: Math.min(STICK_SECONDS, Math.max(0, near)) };
    };
  }

  const shows = () => wanted && !editing && playhead.view === "map" && !previewCovers();

  function drawNow() {
    button.setAttribute("aria-pressed", String(wanted));
    button.disabled = editing;
    button.title = editing ? "Not while Edit on map is on" : "Show the camera moves, waits and detours on the map, and the view a picked detour holds";
    const project = shownProject();
    const route = store.routes[store.activeTeam];
    const team = project.teams[store.activeTeam];
    if (!shows() || !team || !route || route.isEmpty) {
      items.draw(null);
      viewFrame.draw(null);
      editorMap.showStretch([]);
      return;
    }
    const timeline = timelineOf();
    const leg = hooks.selected();
    const first = leg === null ? null : legRuns(project, team)[leg]?.first ?? null;
    const pins = mapPins(project, timeline, store.routes, store.activeTeam, first);
    const open = first === null ? null : hooks.picked(first);
    const picked = open === null ? null : `${first}:${open}`;
    const held = hooks.held();
    const key = held && isMark(held.item) && held.part === "place" ? `${held.item.leg}:${held.item.kind}:${held.item.index}` : null;
    const words = key && held?.where === "map" ? wordsOf(held.item as MarkItem) : null;
    items.draw({
      pins, labels: first !== null, picked: words ? key : picked, route,
      held: words && { key: key!, main: words.main, rest: [words.rest, held!.what].filter(Boolean).join(" · ") },
      small: [
        ...team.stopIds.map((id) => stopById(project, id)).filter((stop) => stop && !stop.showMarker),
        ...project.teams.flatMap((other) => other.stopIds.filter((id) => !team.stopIds.includes(id))).map((id) => stopById(project, id)).filter((stop) => stop?.showMarker),
      ].map((stop): LatLng => [stop!.lat, stop!.lng]),
      stops: team.stopIds.map((id) => stopById(project, id)).filter((stop) => stop?.showMarker).map((stop): LatLng => [stop!.lat, stop!.lng]),
    });
    const shown: MapPin | undefined = pins.find((pin) => pin.key === (key ?? picked));
    viewFrame.draw(shown?.drag.kind === "detour" ? { item: shown.drag, from: shown.at } : null);
    editorMap.showStretch(shown ? moveStretch(project, timeline, store.routes, shown) : []);
  }

  /** Several changes in one go (an edit, its list, its timeline) are drawn once. */
  let pending = 0;
  const draw = () => { pending ||= requestAnimationFrame(() => { pending = 0; drawNow(); }); };

  button.addEventListener("click", () => {
    wanted = !wanted;
    try { localStorage.setItem(KEY, wanted ? "on" : "off"); } catch { /* not kept, still applied */ }
    const none = !store.project.teams[store.activeTeam]?.legs.some((leg) => leg.keys.length || leg.waits.length || leg.cameraStops.length);
    if (wanted && none) setStatus("Items on: there are no camera moves, waits or detours yet. Right-click the route to add one.");
    draw();
  });
  let view = playhead.view;
  onPlayhead(() => { if (playhead.view !== view) { view = playhead.view; draw(); } });
  onDraft(draw);
  matchMedia(COVERING).addEventListener("change", draw);
  draw();

  return {
    draw,
    /** The project changed: a drag of a view goes on with it, or ends. */
    changed: (change: Change) => viewFrame.changed(change),
    setEditing(on: boolean) { editing = on; draw(); },
  };
}
