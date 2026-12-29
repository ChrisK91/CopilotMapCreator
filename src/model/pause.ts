import type { LegTimes } from "./clock";
import { circles, orbitPause, orbitsAt, waitFor } from "./cameraStops";
import { MAX_PAUSE } from "./project";
import { legRuns } from "./runs";
import { MOVE_ON, photosLength } from "./timeline";
import type { CameraStop, Leg, Project, Team } from "./types";
import { editWaits, MOST_WAITING, runSeconds } from "./waits";

// The pauses the app adds by itself: a circle, a zoom on arrival, a camera step, an event and arrival photos need time
// while the marker waits. One record on the leg (`leg.autoPause`: the user's own pause and the one given instead) serves them all: the
// pause is worked out from what still needs it, goes back when nothing does, and one set by hand is never touched.

/** Seconds of pause a camera step or an event brings. */
export const STEP_PAUSE = 3;
/** Seconds for a camera step after a zoom on arrival: from so close, out to an area or the whole trip and on, it would rush in less. */
export const ZOOMED_STEP_PAUSE = 5;

/** What can bring a pause with it; a number: the seconds that something else needs. */
export type PauseFor = "circle" | "zoom" | "step" | "event" | "photos" | number;

/** Longest opening, in seconds: what the field and a file allow. */
const MAX_INTRO = 10;

/** The pause (or wait) as the user has it: without what was added, while that is still as it was given. */
const ownOf = (now: number, auto?: { own: number; given: number }) => (auto && auto.given === now ? auto.own : now);
export const ownPause = (leg: Leg) => ownOf(leg.hold, leg.autoPause);

/** Seconds the photos of a stop take to be seen; 0 for a stop without (or a bend point, which shows none). */
function photoSeconds(project: Project, stopId: string | undefined): number {
  const stop = project.stops.find((item) => item.id === stopId);
  return stop?.showMarker && stop.photos.length ? photosLength(project.video.photoSeconds, stop.photos.length, 0) : 0;
}

/** Seconds of pause that each thing at the end of a run asks for, next to a pause of `own` seconds that the user set (0: none). */
function needs(project: Project, team: Team, leg: number, own: number) {
  const run = legRuns(project, team)[leg];
  const [lead, last] = [team.legs[run.first], team.legs[run.last]];
  const movesOn = run.last < team.legs.length - 1;
  const zooms = lead.keys.some((key) => key.at >= 1 && key.zoom !== null);
  const there = lead.cameraStops.filter((stop) => stop.at >= 1);
  const most = (list: number[]) => Math.max(0, ...list);
  return {
    circle: most(there.filter(circles).map((stop) => Math.min(MAX_PAUSE, orbitPause(project.video.view3d.mode, stop, movesOn)))),
    detour: most(there.filter((stop) => !circles(stop)).map((stop) => stop.flyIn + stop.hold + (!movesOn ? stop.flyOut : stop.view.look === "marker" ? MOVE_ON : 0))),
    step: last.shot && own < 1 ? (zooms ? ZOOMED_STEP_PAUSE : STEP_PAUSE) : 0,
    event: last.event && own < MOVE_ON ? STEP_PAUSE : 0,
    photos: Math.min(MAX_PAUSE, photoSeconds(project, team.stopIds[run.last + 1])),
    // It has to be seen before the camera moves on; a camera step then has further to go.
    zoom: !zooms || !movesOn ? 0 : last.shot && own <= STEP_PAUSE ? ZOOMED_STEP_PAUSE : own < MOVE_ON ? MOVE_ON : 0,
  };
}

const WHY: Record<string, string> = { circle: ", so that the circle fits in", zoom: ", so that the zoom is seen before the camera moves on", step: ": time to show it", photos: ", so that the photos are seen" };

/**
 * The pause at the end of `leg`'s run after something that needs one was added or changed (`wants`; none: only gives
 * back what nothing needs any more). It only ever gets longer for `wants`: a pause the user made shorter stays so for
 * all else. Not longer on the trip clock, whose times say how long the marker waits. Returns what to say, "" for nothing.
 */
export function fitPause(project: Project, team: Team, leg: number, wants?: PauseFor): string {
  const run = legRuns(project, team)[leg];
  if (!run) return "";
  const last = team.legs[run.last];
  const clock = project.timing.mode === "clock";
  const was = last.hold;
  const own = ownPause(last);
  const all = needs(project, team, leg, own);
  const kept = own === was ? was : Math.max(own, Math.min(was, Math.max(...Object.values(all))));
  const asked = clock || wants === undefined ? 0 : typeof wants === "number" ? Math.min(MAX_PAUSE, wants) : all[wants];
  last.hold = Math.max(kept, asked);
  if (last.hold > own) last.autoPause = { own, given: last.hold };
  else delete last.autoPause;
  if (last.hold === was || clock) return "";
  if (last.hold > was) return `${own || was ? `The pause is now ${last.hold} s` : `Added a pause of ${last.hold} s`}${WHY[String(wants)] ?? ""}.`;
  return last.hold > own ? `The pause is now ${last.hold} s.` : own ? `The pause is ${own} s again.` : `The pause of ${was} s is gone too.`;
}

/**
 * The photos of the first stop play during the opening, while everyone waits there: it is made long enough for them
 * (`grow`; up to the longest an opening can be) and goes back with them. An opening set by hand is never cut short.
 */
function fitOpening(project: Project, grow: boolean): string {
  const video = project.video;
  const need = Math.min(MAX_INTRO, Math.max(0, ...project.teams.map((team) => photoSeconds(project, team.stopIds[0]))));
  const was = video.intro;
  const own = ownOf(was, video.autoIntro);
  const kept = own === was ? was : Math.max(own, Math.min(was, need));
  video.intro = grow ? Math.max(kept, need) : kept;
  if (video.intro > own) video.autoIntro = { own, given: video.intro };
  else delete video.autoIntro;
  if (video.intro === was) return "";
  return video.intro > was ? `The opening is now ${video.intro} s, so that the first photos are seen.` : `The opening is ${video.intro} s again.`;
}

/**
 * After the photos of a stop changed (or how long each stays): the pauses of the legs that arrive there, and the
 * opening for a first stop, follow. Returns what to say.
 */
export function fitPhotos(project: Project, stopId: string): string {
  const said: string[] = [];
  const wants = photoSeconds(project, stopId) ? "photos" : undefined;
  for (const team of project.teams) {
    for (const run of new Set(legRuns(project, team))) {
      if (team.stopIds[run.last + 1] === stopId) said.push(fitPause(project, team, run.first, wants));
    }
  }
  said.push(fitOpening(project, Boolean(wants) && project.teams.some((team) => team.stopIds[0] === stopId)));
  // Several teams arriving at the same stop say the same.
  return [...new Set(said.filter(Boolean))].join(" ");
}

/** The waits along the way that circles made longer; `grown`: the circle that was added or changed. */
function fitWaits(project: Project, team: Team, leg: number, grown: CameraStop | null, times: LegTimes[] | null): string {
  const run = legRuns(project, team)[leg];
  const lead = team.legs[run.first];
  let said = "";
  for (const wait of [...lead.waits]) {
    const circle = lead.cameraStops.find((stop) => circles(stop) && stop.at < 1 && orbitsAt([wait], stop.at));
    const own = ownOf(wait.seconds, wait.auto);
    if (own === wait.seconds && !(grown && circle === grown)) continue;
    const seconds = runSeconds(project, team, times, run.first);
    const others = lead.waits.reduce((sum, other) => sum + (other === wait ? 0 : other.seconds), 0);
    const room = Math.floor(Math.min(30, MOST_WAITING * seconds - others) * 10 + 1e-6) / 10;
    const need = circle ? Math.min(waitFor(circle), room) : 0;
    const next = Math.max(own, circle && circle === grown ? need : Math.min(wait.seconds, need));
    const was = wait.seconds;
    if (next !== was) editWaits(lead, () => { wait.seconds = next; }, seconds);
    if (wait.seconds > own) wait.auto = { own, given: wait.seconds };
    else delete wait.auto;
    if (wait.seconds !== was) said = wait.seconds > own ? `The wait is now ${wait.seconds} s, so that the circle fits in.` : `The wait is ${own} s again.`;
  }
  return said;
}

/**
 * After a change of camera detours: the pause and the waits follow. `grown`: the circle that was added, or whose turn,
 * speed, times or place changed: the marker waits for it (at a wait along the way as far as the leg has room). Without
 * one, only what no circle needs any more is given back. `times`: the team's schedule on the trip clock.
 */
export function fitCircle(project: Project, team: Team, leg: number, grown: CameraStop | null, times: LegTimes[] | null = null): string {
  const run = legRuns(project, team)[leg];
  if (!run) return "";
  const circle = grown && circles(grown) && team.legs[run.first].cameraStops.includes(grown) ? grown : null;
  return [fitWaits(project, team, leg, circle, times), fitPause(project, team, leg, circle && circle.at >= 1 ? "circle" : undefined)].filter(Boolean).join(" ");
}

/** Gives back every pause and wait (and length of the opening) that nothing needs any more, whatever took the reason away (a move removed, a stop gone, legs joined). Returns what to say. */
export function settlePauses(project: Project): string {
  let said = "";
  for (const team of project.teams) for (const run of new Set(legRuns(project, team))) said = fitCircle(project, team, run.first, null) || said;
  return fitOpening(project, false) || said;
}
