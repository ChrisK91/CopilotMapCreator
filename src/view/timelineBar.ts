import { formatClock, type LegTimes } from "../model/clock";
import { legKey, stopById } from "../model/project";
import { markerLook, markerPreview, markerSettings } from "./marker";
import { totalDuration, projectDuration } from "../model/timeline";
import { legRuns } from "../model/runs";
import { moveTimes } from "../model/cameraKeys";
import { runSeconds, waitSpans } from "../model/waits";
import { ORBIT_TURN, stopFlyOut, stopShare, turnWords } from "../model/cameraStops";
import { zoomName } from "../model/cameraPresets";
import type { Project } from "../model/types";
import { h } from "./dom";

export interface TimelineActions {
  /** Tap on a segment: show that leg in the itinerary. */
  select(teamIndex: number, legIndex: number): void;
  /** A drag or arrow key finished changing a leg's duration. */
  changed(): void;
}

const STEP = 0.5;

/** A camera move's tick on the timeline, with what it does in its tooltip. */
const moveTick = (key: Project["teams"][number]["legs"][number]["keys"][number], index: number, left: string) => h("span", {
  class: "move-tick", style: `left: ${left}`, "aria-hidden": "true",
  title: `Camera move ${index + 1} at ${Math.round(key.at * 100)} %${key.zoom !== null ? `: zoom ${key.zoom} (${zoomName(key.zoom)})` : ""}${key.angle ? `, ${key.angle.pitch}° tilt` : ""}${key.look ? `, looks at ${key.look.name}` : ""}`,
});

/** A wait along a leg: a hatched stretch where the marker stands still. */
const waitMark = (seconds: number, left: number, width: number) => h("span", {
  class: "wait-mark", style: `left: ${left}%; width: ${width}%`, "aria-hidden": "true",
  title: `The marker waits ${seconds} s here`,
});

/**
 * A camera stop: a band from where the camera leaves the route to where it is back, rising over
 * the flight there and falling over the flight back, with 📌 (a view), 🔍 (a zoom on the marker) or 🔄 (circling the stop).
 */
const stopMark = (stop: Project["teams"][number]["legs"][number]["cameraStops"][number], index: number, left: number, width: number, back: number) => {
  const window = stop.flyIn + stop.hold + back;
  const share = (seconds: number) => `${((seconds / window) * 100).toFixed(1)}%`;
  return h("span", {
    class: "stop-mark", style: `left: ${left}%; width: ${width}%; --in: ${share(stop.flyIn)}; --out: ${share(back)}`, "aria-hidden": "true",
    title: `Camera stop ${index + 1}: ${stop.view.look === "marker" ? `zooms in by ${stop.view.zoomBy ?? 0}` : stop.view.look === "stop" ? `circles the stop ${turnWords(stop.view.turnBy ?? ORBIT_TURN)}` : stop.view.name ? `looks at ${stop.view.name}` : "holds a view"}, stays ${stop.hold} s, back in ${back} s`,
  }, h("span", {}, stop.view.look === "marker" ? "🔍" : stop.view.look === "stop" ? "🔄" : "📌"));
};

/** Where a leg goes, short ("Salzburg Hbf"), so a bar can be told apart without tapping it. */
const destination = (project: Project, stopId: string | undefined) => (stopId ? stopById(project, stopId)?.name.split(",")[0].trim() ?? "" : "");

/** The team column: the team's marker and name (the marker alone where space is short). */
const teamLabel = (team: Project["teams"][number], multi: boolean, video: Project["video"]) =>
  h("span", { class: "timeline-team", title: team.name }, markerPreview(markerLook(team, team.legs[0], multi, markerSettings(video, team.legs[0], team)), 18, "marker-preview timeline-marker"), h("span", { class: "timeline-team-name" }, team.name));

/** Emoji, destination (its stop number, as on the map pins, when the bar is narrow) and the value. */
const segmentLabel = (icon: string, name: string, value: string, stop: number) => {
  const label = h("span", { class: "segment-label" }, h("span", { class: "segment-icon" }, icon),
    h("span", { class: "segment-num", title: name }, String(stop)), h("span", { class: "segment-name" }, name), h("span", { class: "segment-value" }, value));
  return { label, setValue: (text: string) => { (label.lastElementChild as HTMLElement).textContent = text; } };
};
const clamp = (value: number) => Math.max(1, Math.min(60, Math.round(value / STEP) * STEP));

/**
 * One bar per team with a segment per leg, sized by its time. The right edge of each
 * segment can be dragged (or moved with the arrow keys) to change how long the leg takes.
 */
export function renderTimeline(root: HTMLElement, project: Project, active: number, schedules: LegTimes[][] | null, actions: TimelineActions) {
  if (schedules) {
    renderClockTimeline(root, project, active, schedules, actions);
    return;
  }
  const longest = projectDuration(project);
  if (!longest) {
    root.hidden = true;
    return;
  }
  root.hidden = false;
  const several = project.teams.length > 1;
  // Stretches and stops more than one team uses: shown as "together" and "meet" marks.
  const keyCount = new Map<string, number>();
  const stopCount = new Map<string, number>();
  for (const team of project.teams) {
    team.legs.forEach((_, i) => keyCount.set(legKey(team, i), (keyCount.get(legKey(team, i)) ?? 0) + 1));
    new Set(team.stopIds).forEach((id) => stopCount.set(id, (stopCount.get(id) ?? 0) + 1));
  }
  const rows = project.teams.map((team, t) => {
    const track = h("div", { class: "timeline-track" });
    // A leg into a bend point is labelled with where the whole leg goes, numbered like the map pins.
    const runs = legRuns(project, team);
    let visible = 0;
    const pinNumber = team.stopIds.map((id) => (stopById(project, id)?.showMarker === false ? visible : (visible += 1)));
    const travels: HTMLElement[] = [];
    team.legs.forEach((leg, i) => {
      const width = () => `${((leg.duration + leg.hold) / longest) * 100}%`;
      const together = several && (keyCount.get(legKey(team, i)) ?? 0) > 1;
      const meets = several && (stopCount.get(team.stopIds[i + 1]) ?? 0) > 1;
      // ✎: seconds set by hand. They stay when the pace changes; only "auto" legs follow it
      // (bars are drawn relative to the total, so a kept leg's bar still gets shorter or longer).
      const text = (value: number) => `${value}s${leg.autoDuration ? "" : " ✎"}`;
      const end = runs[i]?.last ?? i;
      const to = destination(project, team.stopIds[end + 1]);
      const { label, setValue } = segmentLabel(`${together ? "👥" : ""}${leg.icon}`, to, text(leg.duration), pinNumber[end + 1]);
      const segment = h("div", {
        class: `segment${together ? " is-together" : ""}${meets ? " meets" : ""}`, style: `--leg-color: ${leg.color}; width: ${width()}`,
        title: `Leg ${i + 1}${to ? ` to ${to}` : ""}: ${leg.duration}s${leg.autoDuration ? " (auto)" : " (set by hand: keeps its seconds when the pace changes)"}${leg.hold ? ` + ${leg.hold}s pause` : ""}${together ? " · travelling together" : ""}${meets ? " · meets another team at the end" : ""}`,
        on: { click: () => actions.select(t, i) },
      },
      h("span", { class: "segment-travel", style: `flex: ${leg.duration}` }, label),
      leg.hold ? h("span", { class: "segment-hold", style: `flex: ${leg.hold}` }) : null);
      travels[i] = segment.firstElementChild as HTMLElement;
      const update = (value: number) => {
        leg.duration = value;
        leg.autoDuration = false;
        segment.style.width = width();
        (segment.firstElementChild as HTMLElement).style.flex = String(value);
        setValue(text(value));
        handle.setAttribute("aria-valuenow", String(value));
      };
      const handle = h("button", {
        type: "button", class: "segment-handle", role: "slider",
        "aria-label": `${several ? `${team.name}, ` : ""}leg ${i + 1} duration in seconds`,
        "aria-valuemin": 1, "aria-valuemax": 60, "aria-valuenow": leg.duration,
        on: {
          click: (event: Event) => event.stopPropagation(),
          keydown: (event: KeyboardEvent) => {
            const delta = { ArrowRight: STEP, ArrowUp: STEP, ArrowLeft: -STEP, ArrowDown: -STEP }[event.key];
            if (!delta) return;
            event.preventDefault();
            update(clamp(leg.duration + delta));
            actions.changed();
          },
          pointerdown: (event: PointerEvent) => {
            event.preventDefault();
            handle.setPointerCapture(event.pointerId);
            // The scale stays fixed during the drag, so the bar doesn't jump around under the finger.
            const perSecond = track.clientWidth / longest;
            const startX = event.clientX;
            const start = leg.duration;
            root.classList.add("is-dragging");
            const move = (moveEvent: PointerEvent) => update(clamp(start + (moveEvent.clientX - startX) / perSecond));
            const end = () => {
              handle.removeEventListener("pointermove", move);
              root.classList.remove("is-dragging");
              actions.changed();
            };
            handle.addEventListener("pointermove", move);
            handle.addEventListener("pointerup", end, { once: true });
            handle.addEventListener("pointercancel", end, { once: true });
          },
        },
      });
      segment.append(handle);
      track.append(segment);
    });
    // Camera moves: a tick where each happens, in the leg of its run it falls in.
    for (const run of moveTimes(project, team)) {
      let travel = 0;
      for (let k = run.first; k <= run.last; k += 1) travel += team.legs[k].duration;
      for (const { key, index, time } of run.moves) {
        let within = time * travel;
        let k = run.first;
        while (k < run.last && within >= team.legs[k].duration) {
          within -= team.legs[k].duration;
          k += 1;
        }
        travels[k]?.append(moveTick(key, index, `${Math.min(100, (within / team.legs[k].duration) * 100)}%`));
      }
    }
    // Waits along a run: where in its legs the marker stands still.
    runs.forEach((run, i) => {
      const lead = team.legs[run.first];
      if (i !== run.first || !lead.waits.length) return;
      let travel = 0;
      for (let k = run.first; k <= run.last; k += 1) travel += team.legs[k].duration;
      waitSpans(lead.waits, lead.easing, travel).forEach((span, w) => {
        // Drawn in the leg it starts in (a wait across a bend point is cut at the bend).
        let within = span.start * travel;
        let k = run.first;
        while (k < run.last && within >= team.legs[k].duration) {
          within -= team.legs[k].duration;
          k += 1;
        }
        const left = (within / team.legs[k].duration) * 100;
        const width = Math.min(100 - left, ((span.end - span.start) * travel / team.legs[k].duration) * 100);
        travels[k]?.append(waitMark(lead.waits[w].seconds, left, width));
      });
    });
    // Camera stops: in the track's own seconds, from where the run starts (its legs and pauses before it).
    let begin = 0;
    runs.forEach((run, i) => {
      const lead = team.legs[run.first];
      if (i === run.first && lead.cameraStops.length) {
        let travel = 0;
        for (let k = run.first; k <= run.last; k += 1) travel += team.legs[k].duration;
        lead.cameraStops.forEach((stop, index) => {
          const left = ((begin + stopShare(lead, stop.at, travel) * travel) / longest) * 100;
          if (left > 100) return;
          // The way back as it plays (a circle's may be longer than its setting).
          const back = stopFlyOut(project.video.view3d.mode, stop);
          track.append(stopMark(stop, index, left, Math.min(100 - left, ((stop.flyIn + stop.hold + back) / longest) * 100), back));
        });
      }
      begin += team.legs[i].duration + team.legs[i].hold;
    });
    // Follow switches: a camera mark where the video's camera starts following this team (or everyone).
    for (const item of project.video.switches) {
      if (item.follow !== team.id && item.follow !== "all") continue;
      const share = (item.at - project.video.intro) / longest;
      if (share < 0 || share > 1) continue;
      track.append(h("span", {
        class: "switch-mark", style: `left: ${share * 100}%`, "aria-hidden": "true",
        title: `From ${item.at.toFixed(1)} s the camera follows ${item.follow === "all" ? "everyone" : team.name}`,
      }, "📹"));
    }
    const total = totalDuration(team.legs);
    return h("div", { class: t === active ? "timeline-row is-active" : "timeline-row", style: `--team-color: ${team.color}` },
      several ? teamLabel(team, several, project.video) : null,
      track,
      h("span", { class: "timeline-total" }, `${Math.floor(total / 60)}:${String(Math.round(total % 60)).padStart(2, "0")}`));
  });
  root.replaceChildren(...rows);
}

/**
 * Trip clock: every team on one time axis, so waits (gaps), late starts and meet-ups line up.
 * Times are edited in the itinerary; here a tap jumps to the leg.
 */
function renderClockTimeline(root: HTMLElement, project: Project, active: number, schedules: LegTimes[][], actions: TimelineActions) {
  const all = schedules.flat();
  if (!all.length) {
    root.hidden = true;
    return;
  }
  root.hidden = false;
  const start = Math.min(...all.map((times) => times.depart));
  const end = Math.max(...all.map((times) => times.arrive));
  const span = Math.max(1, end - start);
  const at = (minutes: number) => `${((minutes - start) / span) * 100}%`;
  const several = project.teams.length > 1;
  const rows = project.teams.map((team, t) => {
    const track = h("div", { class: "timeline-track timeline-clock" });
    schedules[t].forEach((times, i) => {
      const leg = team.legs[i];
      const next = schedules[t][i + 1];
      const to = destination(project, team.stopIds[i + 1]);
      track.append(h("div", {
        class: "segment segment-at", style: `--leg-color: ${leg.color}; left: ${at(times.depart)}; width: calc(${at(times.arrive)} - ${at(times.depart)})`,
        title: `Leg ${i + 1}${to ? ` to ${to}` : ""}: ${formatClock(times.depart)} → ${formatClock(times.arrive)}`,
        on: { click: () => actions.select(t, i) },
      }, h("span", { class: "segment-travel" }, segmentLabel(leg.icon, to, "", i + 2).label)));
      if (next && next.depart > times.arrive) {
        track.append(h("div", {
          class: "segment-wait", style: `left: ${at(times.arrive)}; width: calc(${at(next.depart)} - ${at(times.arrive)})`,
          title: `Waits ${Math.round(next.depart - times.arrive)} min`,
        }));
      }
    });
    for (const run of moveTimes(project, team)) {
      const from = schedules[t][run.first];
      const to = schedules[t][run.last];
      if (!from || !to) continue;
      for (const { key, index, time } of run.moves) track.append(moveTick(key, index, at(from.depart + time * (to.arrive - from.depart))));
    }
    // Waits along a run: hatched where the marker stands still, in trip minutes.
    const runs = legRuns(project, team);
    runs.forEach((run, i) => {
      const lead = team.legs[run.first];
      const from = schedules[t][run.first];
      const to = schedules[t][run.last];
      if (i !== run.first || !lead.waits.length || !from || !to) return;
      const minutes = to.arrive - from.depart;
      waitSpans(lead.waits, lead.easing, runSeconds(project, team, schedules[t], i)).forEach((wait, w) => {
        const left = ((from.depart + wait.start * minutes - start) / span) * 100;
        track.append(waitMark(lead.waits[w].seconds, left, ((wait.end - wait.start) * minutes / span) * 100));
      });
    });
    // Camera stops, in trip minutes (their seconds are video seconds at the clock's scale).
    runs.forEach((run, i) => {
      const lead = team.legs[run.first];
      const from = schedules[t][run.first];
      const to = schedules[t][run.last];
      if (i !== run.first || !lead.cameraStops.length || !from || !to) return;
      const seconds = runSeconds(project, team, schedules[t], i);
      lead.cameraStops.forEach((stop, index) => {
        const left = ((from.depart + stopShare(lead, stop.at, seconds) * (to.arrive - from.depart) - start) / span) * 100;
        const back = stopFlyOut(project.video.view3d.mode, stop);
        const minutes = ((stop.flyIn + stop.hold + back) / Math.max(1e-6, project.timing.scale)) * 60;
        track.append(stopMark(stop, index, left, Math.min(100 - left, (minutes / span) * 100), back));
      });
    });
    const first = schedules[t][0];
    const last = schedules[t].at(-1);
    return h("div", { class: t === active ? "timeline-row is-active" : "timeline-row", style: `--team-color: ${team.color}` },
      several ? teamLabel(team, several, project.video) : null,
      track,
      h("span", { class: "timeline-total" }, first && last ? `${formatClock(first.depart)}–${formatClock(last.arrive)}` : ""));
  });
  root.replaceChildren(...rows);
}
