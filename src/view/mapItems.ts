import * as maplibregl from "maplibre-gl";
import type { Route } from "../model/Route";
import type { LatLng } from "../model/types";
import { behindGlobe } from "./EditorMap";
import { h, roving, tabStop } from "./dom";
import { icon } from "./icons";
import { placePins, type MapPin, type Placed, type Point, type Spot } from "./mapPins";
import { showMenu } from "./popover";
import { MARK_ICONS } from "./timelineBar";

// The items of the trip as pins on the editor map: camera moves, waits and detours at their places (view/mapPins.ts
// works them out). They are MapLibre markers in a box of their own, never part of a map style, so the video can't
// show them. Where labels go and what becomes a count depends on the zoom, so that is worked out again as it changes.

export interface MapItemActions {
  /** A click or Enter (`keyboard`: the focus goes on in the card). */
  pick(pin: MapPin, keyboard: boolean): void;
  /** A press: a drag once the hand moves. `hand`: the place on the route (progress) under it, `around` where the item is now. */
  press(pin: MapPin, event: PointerEvent, hand: (event: PointerEvent, around: number, from: number, to: number) => number): void;
  /** Shift and an arrow key. */
  nudge(pin: MapPin, direction: 1 | -1): void;
  /** The time an item is at, for the list of a count. */
  says(pin: MapPin): string;
}

export interface MapItemsState {
  pins: MapPin[];
  /** A leg is picked: labels, else small icons. */
  labels: boolean;
  /** The keys of the picked item and of the one that is dragged, and the words that show meanwhile. */
  picked: string | null;
  held: { key: string; main: string; rest: string } | null;
  /** The team's route and its stops on the map. */
  route: Route;
  stops: LatLng[];
  /** The other stops on the map, small pins: hidden ones and those of other teams. */
  small: LatLng[];
}

interface Entry { marker: maplibregl.Marker; button: HTMLButtonElement; pins: MapPin[]; placed: Placed }

/** Room between an item's place and its label (px). The picked one leaves room for the play head's ring. */
const GAP = { item: 13, picked: 24 };
/** Pixels between the points of the route that a label keeps clear of, and how many each way. */
const CLEAR = { step: 12, count: 14 };
/** Around a small stop's pin (px from its middle) no label. */
const SMALL_ROOM = 10;
/** What a label has around its words (px): padding, frame, icon and gap. */
const AROUND_TEXT = 43;
const ruler = document.createElement("canvas").getContext("2d");

export class MapItems {
  /** Holds the pins and, while one is dragged, the pointer. */
  readonly box = h("div", { class: "map-items", role: "toolbar", "aria-label": "Items on the map" });
  private entries = new Map<string, Entry>();
  private state: MapItemsState | null = null;
  /** A pin is held down (not with the right button, or Ctrl on a Mac). */
  private pressed = false;

  constructor(private readonly map: maplibregl.Map, private readonly actions: MapItemActions) {
    map.getCanvasContainer().append(this.box);
    // The map would pan, zoom or add a stop as well.
    for (const type of ["mousedown", "touchstart", "click", "dblclick"]) this.box.addEventListener(type, (event) => event.stopPropagation());
    // A finger that rests on a pin (a long press) holds it: no map menu under a drag. A right-click still opens it.
    this.box.addEventListener("contextmenu", (event) => {
      if (!this.pressed) return;
      event.preventDefault();
      event.stopPropagation();
    });
    for (const type of ["pointerup", "pointercancel"]) window.addEventListener(type, () => { this.pressed = false; }, true);
    roving(this.box, () => this.buttons());
    // MapLibre listens for the arrow keys on the box around this one.
    this.box.addEventListener("keydown", (event) => { if (event.key.startsWith("Arrow")) event.stopPropagation(); });
    // The keyboard can go to an item that is out of the picture.
    this.box.addEventListener("focusin", (event) => {
      const entry = [...this.entries.values()].find(({ button }) => button === event.target);
      if (!entry) return;
      tabStop(this.buttons(), entry.button);
      if (entry.button.matches(":focus-visible") && (!map.getBounds().contains(entry.marker.getLngLat()) || behindGlobe(map)(entry.pins[0].at))) map.easeTo({ center: entry.marker.getLngLat(), duration: 300 });
    });
    let seen = "";
    // Panned, the globe turns: other places go behind it.
    const look = () => `${map.getZoom()} ${map.getPitch()} ${map.getBearing()} ${map.getProjection()?.type === "globe" ? map.getCenter() : ""}`;
    map.on("move", () => { if (look() !== seen) { seen = look(); this.layout(); } });
    // A label at the edge changes sides once the map stands still.
    map.on("moveend", () => this.layout());
    map.on("resize", () => this.layout());
  }

  draw(state: MapItemsState | null) {
    this.state = state;
    this.layout();
  }

  /** The buttons in the order of the trip. */
  private buttons() {
    const order = new Map(this.state?.pins.map(({ key }, i) => [key, i]));
    return [...this.entries.values()].sort((a, b) => order.get(a.pins[0].key)! - order.get(b.pins[0].key)!).map(({ button }) => button);
  }

  private project([lat, lng]: LatLng): Point {
    // The copy of the world in the middle of the picture, as the markers do.
    const middle = this.map.getCenter().lng;
    return this.map.project([middle + ((((lng - middle + 180) % 360) + 360) % 360) - 180, lat]);
  }

  private layout() {
    const { state } = this;
    if (!state) {
      this.entries.forEach(({ marker }) => marker.remove());
      this.entries.clear();
      return;
    }
    const { route, labels, picked, held } = state;
    const zoom = this.map.getZoom();
    const focused = [...this.entries.values()].find(({ button }) => button === document.activeElement);
    /** Several items never become one again while the keyboard is on one of them. */
    const own = focused?.pins.length === 1 ? focused.pins[0].key : null;
    const { fontSize, fontFamily } = getComputedStyle(this.box);
    if (ruler) ruler.font = `700 ${fontSize} ${fontFamily}`;
    const widthOf = (text: string) => AROUND_TEXT + Math.ceil(ruler?.measureText(text).width ?? text.length * 7);
    const hidden = behindGlobe(this.map);
    const spotOf = (pin: MapPin): Spot => {
      const text = this.words(pin, true);
      const step = CLEAR.step * route.progressPerPixel(pin.spot, zoom);
      const around = Array.from({ length: 2 * CLEAR.count + 1 }, (_, k) => pin.spot + (k - CLEAR.count) * step).filter((at) => at >= 0 && at <= 1);
      return {
        key: pin.key, ...this.project(pin.at), arrival: pin.arrival, alone: pin.key === picked || pin.key === held?.key || pin.key === own,
        stays: pin.key === picked || pin.key === held?.key,
        width: labels || held?.key === pin.key ? widthOf(text) : 26, gap: pin.key === picked || pin.key === held?.key ? GAP.picked : GAP.item,
        route: around.map((at) => this.project(route.pointAt(at))),
      };
    };
    const { clientWidth: width, clientHeight: height } = this.map.getContainer();
    // What the planet hides shares no count with what shows, and takes no room from it. (It stays there for the keyboard.)
    const placed = [false, true].flatMap((behind) => {
      const there = (at: LatLng) => hidden(at) === behind;
      const stops = state.stops.filter(there);
      return placePins(state.pins.filter(({ at }) => there(at)).map(spotOf), labels, stops.map((stop) => this.project(stop)), { width, height }, state.small.filter(there).map((stop) => ({ ...this.project(stop), room: SMALL_ROOM })))
        .map((place) => ({ place, on: place.stop === null ? null : stops[place.stop] }));
    });
    const byKey = new Map(state.pins.map((pin) => [pin.key, pin]));
    const gone = new Set(this.entries.keys());
    for (const { place, on } of placed) {
      const pins = place.keys.map((key) => byKey.get(key)!);
      const id = pins.length > 1 ? `count:${pins[0].key}` : pins[0].key;
      gone.delete(id);
      let entry = this.entries.get(id);
      if (!entry) this.entries.set(id, entry = this.create(id, pins, place));
      Object.assign(entry, { pins, placed: place });
      // Beside a stop it hangs on the stop.
      const [lat, lng] = on ?? pins[0].at;
      entry.marker.setLngLat([lng, lat]);
      this.dress(entry);
    }
    let lost: string | null = null;
    for (const id of gone) {
      const entry = this.entries.get(id)!;
      if (entry === focused) lost = entry.pins[0].key;
      entry.marker.remove();
      this.entries.delete(id);
    }
    const buttons = this.buttons();
    // The keyboard goes on at the pin its item is in now.
    const next = lost && [...this.entries.values()].find(({ pins }) => pins.some(({ key }) => key === lost))?.button;
    if (next) next.focus({ preventScroll: true });
    const pick = [...this.entries.values()].find(({ pins }) => pins[0].key === picked)?.button;
    tabStop(buttons, buttons.find((button) => button === document.activeElement) ?? pick ?? buttons[0]);
  }

  private words(pin: MapPin, all = false) {
    const { held, labels } = this.state!;
    if (held?.key === pin.key) return all ? `${held.main} · ${held.rest}` : held.main;
    return labels ? pin.label : "";
  }

  private create(id: string, pins: MapPin[], placed: Placed): Entry {
    const button = h("button", { type: "button", "data-key": id, tabindex: "-1", on: {
      click: (event: MouseEvent) => this.open(entry, event.detail === 0),
      pointerdown: (event: PointerEvent) => { if (entry.pins.length === 1) this.grab(entry.pins[0], event); },
      keydown: (event: KeyboardEvent) => {
        const direction = ({ ArrowRight: 1, ArrowLeft: -1 } as const)[event.key];
        if (!direction || !(event.altKey || event.shiftKey) || event.ctrlKey || event.metaKey) return;
        // Also when nothing changes: Alt and ← would leave the page.
        event.preventDefault();
        if (event.shiftKey && !event.altKey && entry.pins.length === 1) this.actions.nudge(entry.pins[0], direction);
      },
    } }) as HTMLButtonElement;
    const element = h("div", { class: "map-item-marker" }, button);
    const marker = new maplibregl.Marker({ element }).setLngLat([pins[0].at[1], pins[0].at[0]]).addTo(this.map);
    // Together in the toolbar, over the stops' pins.
    this.box.append(element);
    const entry: Entry = { marker, button, pins, placed };
    return entry;
  }

  /** What a pin shows: a dot on the route with its label, an icon alone, or a count. */
  private dress({ marker, button, pins, placed }: Entry) {
    const { picked, held, labels } = this.state!;
    const [pin] = pins;
    const { item } = pin;
    const several = pins.length > 1;
    const isHeld = held?.key === pin.key && !several;
    const isPicked = picked === pin.key && !several;
    const text = several ? String(pins.length) : this.words(pin);
    const dot = placed.stop === null && placed.side !== "centre";
    const kinds = new Set(pins.map((other) => other.drag.kind));
    const inside = [
      several && kinds.size > 1 ? null : icon(MARK_ICONS[item.kind as keyof typeof MARK_ICONS], 15),
      text ? h("span", {}, isHeld ? h("b", {}, text) : text, isHeld && held!.rest ? ` · ${held!.rest}` : "") : null,
    ].filter(Boolean) as Node[];
    button.className = `map-item${dot ? " is-dot" : " map-item-chip"}${several ? " is-count" : ""}${text ? "" : " is-icon"}${isPicked ? " is-picked" : ""}${isHeld ? " is-held" : ""}${item.idle && !several ? " is-idle" : ""}`;
    const chip = dot ? h("span", { class: "map-item-chip" }) : button;
    chip.classList.toggle("is-tucked", placed.tucked && Boolean(text));
    chip.dataset.side = placed.side;
    chip.style.setProperty("--gap", `${placed.gap}px`);
    chip.style.setProperty("--row", `${placed.row}px`);
    if (!dot) button.replaceChildren(...inside);
    else {
      delete button.dataset.side;
      chip.append(...inside);
      button.replaceChildren(chip);
    }
    const title = several ? `${pins.length} items here: ${pins.map((other) => other.item.title).join("; ")}` : `${item.title}${item.idle ? ", doesn't play here" : ""}`;
    button.setAttribute("aria-label", title);
    button.title = several ? title : `${title}\nPlace: drag it along the route, or press Shift + ← →`;
    if (several) { button.removeAttribute("aria-pressed"); button.removeAttribute("aria-keyshortcuts"); button.setAttribute("aria-haspopup", "menu"); }
    else { button.setAttribute("aria-pressed", String(isPicked)); button.setAttribute("aria-keyshortcuts", "Shift+ArrowLeft Shift+ArrowRight"); }
    marker.getElement().style.setProperty("--z", isHeld ? "3" : isPicked ? "2" : labels && several ? "1" : "0");
  }

  private open({ pins, button }: Entry, keyboard: boolean) {
    if (pins.length === 1) return this.actions.pick(pins[0], keyboard);
    showMenu(button, pins.map((pin) => ({
      label: pin.item.title, detail: `${this.actions.says(pin)} · ${pin.label}`, icon: icon(MARK_ICONS[pin.item.kind as keyof typeof MARK_ICONS], 18), action: () => this.actions.pick(pin, keyboard),
    })), `${pins.length} items here`, { start: true });
  }

  private grab(pin: MapPin, event: PointerEvent) {
    if (event.button !== 0 || (event.ctrlKey && event.pointerType === "mouse")) return;
    this.pressed = true;
    const box = this.map.getContainer().getBoundingClientRect();
    // The hand holds the label or the dot's edge: it stays as far from the place as it began.
    const from = this.project(pin.at);
    const off = { x: event.clientX - box.left - from.x, y: event.clientY - box.top - from.y };
    const { route } = this.state!;
    this.actions.press(pin, event, (next, around, first, last) => {
      const { lat, lng } = this.map.unproject([next.clientX - box.left - off.x, next.clientY - box.top - off.y]).wrap();
      return (this.state?.route ?? route).nearest([lat, lng], around, this.map.getZoom(), first, last);
    });
  }
}
