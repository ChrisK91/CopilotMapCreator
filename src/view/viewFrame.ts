import * as maplibregl from "maplibre-gl";
import { fromWorld, toWorld } from "../model/camera";
import type { LatLng } from "../model/types";
import { areaOf, flatSurface, frameCorners, inBox, movedView, nearestCopy, pulledZoom, reachOf, type Point, type Spot, type Surface, type View } from "../model/viewFrame";
import { h } from "./dom";
import { icon } from "./icons";

// The view of the picked camera detour as a frame on the editor map (model/viewFrame.ts has the sums): its edge and its
// label move it, a corner makes it larger or smaller. It lies under the stops' pins and the items, and the map under it
// goes on working: only a small frame is also held by its inside, a larger one would leave no room to pan the map.

export interface ViewFrameState {
  view: View;
  /** The video's frame (px). */
  frame: { width: number; height: number };
  label: string;
  /** What screen readers hear. */
  name: string;
  /** Where the detour is on the route: a line leads from there to the frame. */
  from: LatLng;
}

function svg(tag: string, props: Record<string, string>, ...children: Node[]) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(props)) element.setAttribute(name, value);
  element.append(...children);
  return element;
}

/** What a drag makes of the view it began with. */
export type Pull = (event: PointerEvent) => Partial<Pick<View, "center" | "zoom">>;

export interface ViewFrameActions {
  /** A press: a drag once the hand moves. `box` holds the pointer meanwhile. */
  press(event: PointerEvent, box: HTMLElement, pull: Pull): void;
  /** Stops a press that hasn't become a drag yet (a second finger). False while one is dragged. */
  drop(): boolean;
  /** An arrow key. `moved` gives a view's middle after it: the next key can come before this one is drawn, so it is for the view as it is by then. */
  nudge(moved: (view: View) => LatLng): void;
  zoom(direction: 1 | -1, fine: boolean): void;
  /** Enter: on in the card. */
  open(): void;
}

/** A frame that takes at most this share of the map is also held by its inside. */
const HOLD_INSIDE = 1 / 3;
/** Pixels for an arrow key, and with Alt. */
const NUDGE = { step: 10, fine: 1 };
/** The label stays this far inside the map; at the top the map's tools are there. */
const ROOM = { left: 12, right: 12, top: 64, bottom: 40 };
/** On the globe, places further than this from the middle (degrees) are behind it. */
const GLOBE_EDGE = 75;

export class ViewFrame {
  private readonly lead = svg("path", { class: "view-frame-lead" });
  private readonly inside = svg("path", { class: "view-frame-inside" });
  private readonly lines = ["grip", "line", "ink"].map((name) => svg("path", { class: `view-frame-${name}` }));
  /** At the middle of the edge that is up in the video, when the map isn't turned the same way. */
  private readonly up = svg("path", { class: "view-frame-up" });
  private readonly picture = svg("svg", { "aria-hidden": "true" }, this.lead, this.inside, ...this.lines, this.up);
  private readonly corners = [0, 1, 2, 3].map(() => h("div", { class: "view-frame-corner" }));
  private readonly text = h("span", {});
  private readonly label = h("button", { type: "button", class: "view-frame-label", "aria-keyshortcuts": "ArrowLeft ArrowRight ArrowUp ArrowDown + -" }, icon("alt_route", 15), this.text) as HTMLButtonElement;
  private readonly box = h("div", { class: "view-frame", hidden: true, role: "group", "aria-label": "The view of the picked camera detour" }, this.picture, ...this.corners, this.label);
  private state: ViewFrameState | null = null;
  /** None of it is on the map now: its label waits at the edge, and a click goes there. */
  private away = false;

  constructor(private readonly map: maplibregl.Map, private readonly actions: ViewFrameActions) {
    // Under every pin: those are added after it.
    map.getCanvas().after(this.box);
    const { box, inside } = this;
    const mine = (event: Event) => event.target !== inside;
    // On the frame itself the map does nothing. Inside, it still hears clicks (a route there can be picked), but doesn't pan.
    for (const type of ["mousedown", "click", "dblclick"]) box.addEventListener(type, (event) => { if (mine(event)) event.stopPropagation(); });
    map.on("mousedown", (event) => { if (event.originalEvent.target === inside) event.preventDefault(); });
    box.addEventListener("touchstart", (event) => { if (event.touches.length < 2 || !actions.drop()) event.stopPropagation(); });
    let finger = false;
    for (const type of ["pointerup", "pointercancel"]) window.addEventListener(type, () => { finger = false; }, true);
    // No map menu under a finger that holds the frame; a right-click opens it.
    box.addEventListener("contextmenu", (event) => { if (finger) { event.preventDefault(); event.stopPropagation(); } });
    box.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || (event.ctrlKey && event.pointerType === "mouse") || !this.state || this.away) return;
      finger = event.pointerType !== "mouse";
      actions.press(event, box, this.pullOf(event, this.corners.findIndex((corner) => corner === event.target)));
    });
    this.label.addEventListener("click", (event) => {
      if (this.away) this.show();
      else if (event.detail === 0) actions.open();
    });
    this.label.addEventListener("focus", () => { if (this.away && this.label.matches(":focus-visible")) this.show(); });
    this.label.addEventListener("keydown", (event) => this.key(event));
    map.on("move", () => this.layout());
    map.on("resize", () => this.layout());
    map.on("styledata", () => this.layout());
  }

  draw(state: ViewFrameState | null) {
    this.state = state;
    this.layout();
  }

  private size() {
    const { clientWidth: width, clientHeight: height } = this.map.getContainer();
    return { width, height };
  }

  /** Pixels at the left that a leg's settings lie over. */
  private covered() {
    const drawer = document.querySelector(".leg-drawer.is-overlay:not([hidden])")?.getBoundingClientRect();
    return drawer?.width ? Math.max(0, drawer.right - this.map.getContainer().getBoundingClientRect().left) : 0;
  }

  /** The map as it is now: flat by our own sums (they know what is behind the camera), the globe by MapLibre's. */
  private surface(): Surface {
    const { map } = this;
    const { lat, lng } = map.getCenter();
    const size = this.size();
    if (map.getProjection()?.type !== "globe") return flatSurface({ center: [lat, lng], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() }, size);
    const onScreen = (spot: Spot): Point | null => {
      const [atLat, atLng] = fromWorld(spot);
      if (map.getCenter().distanceTo(new maplibregl.LngLat(atLng, atLat)) > GLOBE_EDGE * 111195) return null;
      const { x, y } = map.project([atLng, atLat]);
      return { x: x - size.width / 2, y: y - size.height / 2 };
    };
    return {
      onScreen,
      ground({ x, y }) { const place = map.unproject([x + size.width / 2, y + size.height / 2]); return toWorld([place.lat, place.lng]); },
      // Its edges are bent there.
      shape: (corners) => corners.flatMap((a, i) => {
        const b = corners[(i + 1) % corners.length];
        return Array.from({ length: 12 }, (_, k): Spot => [a[0] + ((b[0] - a[0]) * k) / 12, a[1] + ((b[1] - a[1]) * k) / 12]).map(onScreen).filter((point) => point !== null);
      }),
    };
  }

  /** The frame's corners and middle in the copy of the world the map shows. */
  private spots({ view, frame }: Pick<ViewFrameState, "view" | "frame">): { corners: Spot[]; middle: Spot } {
    const middle = toWorld(view.center);
    const [corners, [there]] = [frameCorners(view, frame), [middle]].map((spots) => nearestCopy(spots, middle[0], toWorld([0, this.map.getCenter().lng])[0]));
    return { corners, middle: there };
  }

  private layout() {
    const { state, box } = this;
    box.hidden = !state;
    if (!state) return;
    const { width, height } = this.size();
    const covered = this.covered();
    const surface = this.surface();
    const { corners, middle } = this.spots(state);
    const shape = surface.shape(corners);
    const seen = inBox(shape, { left: covered - width / 2, right: width / 2, top: -height / 2, bottom: height / 2 });
    this.away = seen.length < 3;
    box.classList.toggle("is-away", this.away);
    this.picture.setAttribute("width", String(width));
    this.picture.setAttribute("height", String(height));
    const put = ({ x, y }: Point) => `${(x + width / 2).toFixed(1)},${(y + height / 2).toFixed(1)}`;
    const path = shape.length > 2 ? `M${shape.map(put).join("L")}Z` : "";
    for (const line of [this.inside, ...this.lines]) line.setAttribute("d", path);
    this.inside.classList.toggle("is-held", !this.away && areaOf(seen) <= (width - covered) * height * HOLD_INSIDE);

    const at = surface.onScreen(middle);
    const [from] = nearestCopy([toWorld(state.from)], toWorld(state.from)[0], middle[0]).map(surface.onScreen);
    const reach = at && from ? reachOf(shape, from, at) : null;
    this.lead.setAttribute("d", from && reach ? `M${put(from)}L${put(reach)}` : "");

    const ends = corners.map((corner) => surface.onScreen(corner));
    this.corners.forEach((element, i) => {
      const end = ends[i];
      element.hidden = !end || this.away;
      if (!end || !at) return;
      element.style.transform = `translate(${end.x + width / 2}px, ${end.y + height / 2}px)`;
      // The arrows point the way the corner goes.
      const way = (((Math.atan2(end.y - at.y, end.x - at.x) * 180) / Math.PI) + 360) % 180;
      element.style.cursor = way < 22.5 || way > 157.5 ? "ew-resize" : way < 67.5 ? "nwse-resize" : way < 112.5 ? "ns-resize" : "nesw-resize";
    });

    // Only when "up" isn't up: a frame that is turned against the map.
    const [left, right] = ends;
    const top = left && right ? { x: (left.x + right.x) / 2, y: (left.y + right.y) / 2 } : null;
    const angle = left && right ? Math.atan2(right.y - left.y, right.x - left.x) : 0;
    const turned = top && Math.abs(angle) > 0.1;
    this.up.setAttribute("d", turned ? "M-8,1L0,-12L8,1Z" : "");
    if (turned) this.up.setAttribute("transform", `translate(${put(top)}) rotate(${(angle * 180) / Math.PI})`);

    this.text.textContent = this.away ? `${state.label} · show` : state.label;
    this.label.setAttribute("aria-label", this.away ? `${state.name}, out of the picture: show it` : state.name);
    this.label.title = this.away ? "Move the map to this view" : "What the camera shows here. Drag it or press the arrow keys to move it; pull a corner or press + and − to zoom (Alt: finer)";
    // Its top left, or as near to it as the map shows; above a frame that is too small for it.
    const best = (this.away ? shape : seen).reduce<Point>((a, b) => (b.x + b.y < a.x + a.y ? b : a), { x: width, y: height });
    const { offsetWidth, offsetHeight } = this.label;
    const across = (of: (point: Point) => number) => Math.max(...shape.map(of)) - Math.min(...shape.map(of));
    const small = !this.away && (across(({ y }) => y) < offsetHeight * 2.5 || across(({ x }) => x) < offsetWidth + 40);
    const x = best.x + width / 2 + (small ? 0 : 12);
    const y = best.y + height / 2 + (small ? -offsetHeight - 10 : 12);
    this.label.style.transform = `translate(${Math.round(Math.max(covered + ROOM.left, Math.min(width - ROOM.right - offsetWidth, x)))}px, ${Math.round(Math.max(ROOM.top, Math.min(height - ROOM.bottom - offsetHeight, y)))}px)`;
  }

  /** The map goes to the view, with some of what is around it. */
  private show() {
    const { state, map } = this;
    if (!state) return;
    const { width, height } = this.size();
    const { view, frame } = state;
    const covered = this.covered();
    const zoom = view.zoom + Math.log2(Math.min((width - covered) / frame.width, height / frame.height) * 0.6);
    map.easeTo({ center: [view.center[1], view.center[0]], zoom: Math.min(map.getZoom(), zoom), offset: [covered / 2, 0], duration: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 500 });
  }

  /** The place the hand held stays under it, whatever the map does meanwhile. */
  private pullOf(event: PointerEvent, corner: number): Pull {
    const { view } = this.state!;
    const place = ({ clientX, clientY }: PointerEvent) => {
      const { left, top, width, height } = this.map.getContainer().getBoundingClientRect();
      return this.surface().ground({ x: clientX - left - width / 2, y: clientY - top - height / 2 });
    };
    const from = place(event);
    if (corner < 0) return (next) => ({ center: movedView(view, from, place(next)) });
    const { corners, middle } = this.spots(this.state!);
    const [end] = nearestCopy([corners[corner]], middle[0], toWorld(view.center)[0]);
    return (next) => ({ zoom: pulledZoom(view, end, from, place(next), next.altKey) });
  }

  private key(event: KeyboardEvent) {
    const way = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[event.key];
    const closer = ({ "+": 1, "=": 1, "-": -1, "−": -1 } as Record<string, 1 | -1>)[event.key];
    if ((!way && !closer) || event.ctrlKey || event.metaKey || !this.state) return;
    // The map listens for the same keys, and Alt and ← would leave the page.
    event.preventDefault();
    event.stopPropagation();
    if (closer) return this.actions.zoom(closer, event.altKey);
    const by = event.altKey ? NUDGE.fine : NUDGE.step;
    const { frame } = this.state;
    const surface = this.surface();
    this.actions.nudge((view) => {
      const at = surface.onScreen(this.spots({ view, frame }).middle);
      return at ? movedView(view, surface.ground(at), surface.ground({ x: at.x + way[0] * by, y: at.y + way[1] * by })) : view.center;
    });
  }
}
