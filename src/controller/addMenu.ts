import { signed } from "../model/points";
import { store } from "../model/store";
import { h, removeButton, stepper } from "../view/dom";
import { icon } from "../view/icons";
import { showMenu, showPanel, type MenuItem } from "../view/popover";
import { detourOffer, dropSwitch, followFrom, followHere, moveOffer, pointsHere, reasons, waitOffer, whereOf, type Add, type Item, type Now } from "./moment";

// "Add at 0:27.2" in the dock (phones: "Add" in the preview): everything that can go at the play head, and what is
// there already. What is added or picked opens in the panel, or under a phone's bar, where its card has the rest.

/** The points row of the menu's panel: a team, how many, why, and what it got here (with a trash can). */
export function pointsRow(points: NonNullable<ReturnType<typeof pointsHere>>, value: number, on: { team(id: string): void; value(value: number): void; done(): void }) {
  const team = h("select", { class: "player-follow", "aria-label": "Team that gets the points", on: { change: () => on.team(team.value) } },
    ...points.racing.map((other) => h("option", { value: other.id, selected: other === points.team }, other.name))) as HTMLSelectElement;
  const note = h("input", { type: "text", maxLength: 60, placeholder: "Why (optional)", class: "bar-note", "aria-label": "Why the points are given" }) as HTMLInputElement;
  const give = () => { points.give(value, note.value); on.done(); };
  note.addEventListener("keydown", (event) => { if (event.key === "Enter") give(); });
  const row = h("div", { class: "moment-points" }, team,
    stepper({ value, min: -99, max: 99, label: "Points to give", skipZero: true, onChange: (next) => { value = next; on.value(next); } }),
    note,
    h("button", { type: "button", class: "button button-light button-small", disabled: points.full, on: { click: give } }, "Give points"));
  const awards = points.here.map((award) => h("div", { class: "stop-title" },
    h("span", { class: "range-text stop-chip", role: "status" }, icon("emoji_events", 16), `${signed(award.value)} · ${points.team.name}${award.note ? ` · ${award.note}` : ""}`),
    removeButton(`Remove ${signed(award.value)}${award.note ? `: ${award.note}` : ""}`, () => { points.remove(award); on.done(); })));
  return { row, awards };
}

export interface AddMenuHooks {
  now(): Now;
  /** A moment of the whole video as the play head says it: seconds, or the time of day on the trip clock. */
  says(time: number): string;
  /** Shows an item in the panel: a new one, or the one that is at this moment. */
  show(item: Item): void;
  /** Points or a camera switch changed: the picture and the timeline show it. */
  changed(): void;
}

let pointsTeam = "";
let pointsValue = 1;

export function openAddMenu(anchor: HTMLElement, hooks: AddMenuHooks) {
  const now = hooks.now();
  const [move, wait, detour] = [moveOffer(now), waitOffer(now), detourOffer(now)];
  const teams = store.project.teams;
  const time = hooks.says(now.time);
  /** What is here already, first: its card changes it. */
  const here = (label: string, name: Parameters<typeof icon>[0], team: number, leg: number, kind: Item["kind"], index: number): MenuItem =>
    ({ label, detail: "Here already: open its card", icon: icon(name, 18), action: () => hooks.show({ team, leg, kind, index, time: now.time }) });
  const items: MenuItem[] = [];
  if (move.spot?.key) items.push(here(`Camera move ${teams[move.spot.team].legs[move.spot.leg].keys.indexOf(move.spot.key) + 1}`, "videocam", move.spot.team, move.spot.leg, "move", teams[move.spot.team].legs[move.spot.leg].keys.indexOf(move.spot.key)));
  if (wait.spot && wait.spot.inWait !== null) items.push(here(`Wait ${wait.spot.inWait + 1}`, "hourglass_empty", wait.spot.team, wait.spot.leg, "wait", wait.spot.inWait));
  if (detour.spot?.inStop) items.push(here(`Camera detour ${detour.spot.inStop.index + 1}`, "alt_route", detour.spot.team, detour.spot.leg, "detour", detour.spot.inStop.index));
  const add = (offer: Add): MenuItem => ({ label: offer.label, detail: offer.detail, icon: icon(offer.icon, 18), action: () => {
    const item = offer.run();
    if (item) hooks.show(item);
  } });
  items.push(...[...move.adds, ...wait.adds, ...detour.adds].map(add));

  const follow = followHere(now);
  if (follow) {
    const name = teams.find((team) => team.id === follow.current)?.name ?? "everyone";
    const at = follow.here ? hooks.says(follow.here.at) : time;
    items.push({
      label: follow.here ? `Camera switch at ${at}` : "Camera follows …", detail: follow.here ? `Follows ${name} from there` : `Now ${name}; someone else from here`, icon: icon("visibility", 18),
      action: () => showMenu(anchor, [
        ...[{ id: "all", name: "Everyone" }, ...teams].map((team): MenuItem => ({ label: team.name, checked: team.id === follow.current, action: () => { followFrom(now, team.id); hooks.changed(); } })),
        ...(follow.here ? [{ label: "Remove this switch", danger: true, icon: icon("delete", 18), action: () => { dropSwitch(now); hooks.changed(); } }] : []),
      ], `From ${at} the camera follows`),
    });
  }
  const points = pointsHere(now, pointsTeam);
  if (points && !points.why) items.push({ label: "Points …", detail: points.here.length ? "Given here: change them" : "Give a team points here", icon: icon("emoji_events", 18), action: () => showPoints(anchor, hooks, now) });

  const why = reasons(now, move, wait, detour, points?.why);
  if (why) items.push({ label: "", detail: why, icon: icon("info", 16) });
  const where = whereOf(now);
  showMenu(anchor, items, `At ${time}${where ? ` · ${where}` : ""}`, { className: "popover-add", start: true });
}

/** The points panel: it stays open while points are given and taken away. */
function showPoints(anchor: HTMLElement, hooks: AddMenuHooks, now: Now) {
  const box = h("div", { class: "points-panel" });
  const draw = (focus = "") => {
    const points = pointsHere(now, pointsTeam);
    if (!points) return;
    const { row, awards } = pointsRow(points, pointsValue, {
      team: (id) => { pointsTeam = id; draw("select"); },
      value: (value) => { pointsValue = value; },
      done: () => { draw(".bar-note"); hooks.changed(); },
    });
    box.replaceChildren(row, ...awards);
    if (focus) box.querySelector<HTMLElement>(focus)?.focus();
  };
  draw();
  showPanel(anchor, `Points at ${hooks.says(now.time)}`, box);
}
