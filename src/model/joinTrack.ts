import { moveSpan } from "./cameraKeys";
import { stopShare } from "./cameraStops";
import { pathKm, sampleCoordinates, samePlace } from "./geo";
import { MAX_AWARDS } from "./points";
import { LEG_SECONDS, MAX_CAMERA_KEYS, MAX_CAMERA_STOPS, MAX_TRACK_POINTS, spreadMoves, STOP_APART, stopsClash } from "./project";
import type { Run } from "./runs";
import type { CameraKey, CameraStop, Leg, LegWait, Team } from "./types";
import { MAX_WAITS, MOST_WAITING, onGrid, WAIT_APART, waitedProgress, waitsClash } from "./waits";

// The reverse of a stop on a track (splitTrack.ts): the stop between two GPX tracks that meet goes, and they are one leg
// again. All they have stays where the marker is then; the pause at the stop becomes a wait on the way.

/** Whether legs `index - 1` and `index` are GPX tracks and one begins where the other ends. */
export function tracksMeet(team: Team, index: number): boolean {
  const [up, down] = [team.legs[index - 1]?.track, team.legs[index]?.track];
  return Boolean(up?.length && down?.length && samePlace(up[up.length - 1], down[0]));
}

const sum = (legs: Leg[]) => legs.reduce((total, leg) => total + leg.duration, 0);
const sameLook = (a: CameraKey["look"], b: CameraKey["look"]) => a?.lat === b?.lat && a?.lng === b?.lng;

/**
 * Makes legs `index - 1` and `index` one and takes stop `index` out. `runs` are the team's, `clock`: on the trip clock
 * (its times say how long the marker waits, not the pause). Returns what had no room, in words.
 */
export function joinTracksAt(team: Team, index: number, runs: Run[], clock: boolean): string[] {
  const [first, second] = [team.legs[index - 1], team.legs[index]];
  const [a, b] = [runs[index - 1], runs[index]];
  const lost: string[] = [];
  const over = (count: number, one: string) => { if (count > 0) lost.push(`${count} ${one}${count === 1 ? "" : "s"}`); };
  const [up, down] = [first.track!, second.track!];
  const km = [pathKm(up), pathKm(down)];
  /** The share of the joined leg's way that the first track is. */
  const part = km[0] + km[1] > 0 ? km[0] / (km[0] + km[1]) : 0.5;
  const track = [...up, ...(up[up.length - 1][0] === down[0][0] && up[up.length - 1][1] === down[0][1] ? down.slice(1) : down)];
  const [one, two] = [team.legs.slice(a.first, a.last + 1), team.legs.slice(b.first, b.last + 1)];
  const [leadUp, leadDown] = [structuredClone(one[0]), structuredClone(two[0])];
  const lengths = [sum(one), sum(two)];
  const own = [first.duration, second.duration];
  const hold = first.hold;
  const { event, autoPause, shot } = first;

  // One leg: how it looks and travels is the first one's, what happens at its end the second one's.
  const points = [...first.points.map((award) => ({ ...award, at: award.at * part })), ...second.points.map((award) => ({ ...award, at: part + award.at * (1 - part) }))];
  over(points.length - MAX_AWARDS, "award");
  if (first.top && second.top && !samePlace(first.top, second.top)) delete first.top;
  else if (second.top) first.top = second.top;
  delete first.autoPause;
  Object.assign(first, {
    track: track.length > MAX_TRACK_POINTS ? sampleCoordinates(track, MAX_TRACK_POINTS) : track, points: points.slice(0, MAX_AWARDS),
    duration: Math.min(LEG_SECONDS.max, first.duration + second.duration), autoDuration: first.autoDuration && second.autoDuration, arrive: second.arrive,
    hold: second.hold, event: second.event, shot: second.shot, blend: second.blend, moveOn: second.moveOn, moveOnCurve: second.moveOnCurve, ...(second.autoPause ? { autoPause: second.autoPause } : {}),
  });
  team.stopIds.splice(index, 1);
  team.legs.splice(index, 1);
  // Two parts of one leg with bend points: the moves, waits and detours are at the same places of it.
  if (a.first === b.first) return lost;

  if (shot) lost.push("a camera step");
  if (leadDown.camera !== leadUp.camera || (leadUp.camera === "fixed" && (leadDown.fixed?.lat !== leadUp.fixed?.lat || leadDown.fixed?.lng !== leadUp.fixed?.lng))) lost.push("the camera view of the leg after it");
  const legs = team.legs.slice(a.first, b.last);
  /** Where a share of the way of one of the old runs is on the joined one. */
  const total = Math.max(1e-9, lengths[0] + lengths[1]);
  const joint = own[0] + own[1];
  const before = lengths[0] - own[0];
  const way = (side: 0 | 1, at: number) => {
    const seconds = at * lengths[side];
    if (!side) return (seconds <= before ? seconds : before + ((seconds - before) / own[0]) * part * joint) / total;
    return (seconds <= own[1] ? before + (part + (seconds / own[1]) * (1 - part)) * joint : lengths[0] + seconds) / total;
  };
  const meet = way(0, 1);

  // The pause there is a wait now, with its event as the caption; a leg with one keeps the seconds of all three.
  const waits: (LegWait & { made?: boolean })[] = [...leadUp.waits.map((wait) => ({ ...wait, at: way(0, wait.at) })), ...leadDown.waits.map((wait) => ({ ...wait, at: way(1, wait.at) }))];
  const waiting = !clock && hold >= 0.5 && waits.length < MAX_WAITS;
  if (waiting) {
    waits.splice(leadUp.waits.length, 0, { at: meet, seconds: Math.min(30, hold), note: event, ...(autoPause ? { auto: autoPause } : {}), made: true });
    first.duration = Math.min(LEG_SECONDS.max, first.duration + hold);
    first.autoDuration = false;
  } else {
    if (hold > 0 && !clock) lost.push("a pause");
    if (event) lost.push("an event");
  }
  over(waits.length - MAX_WAITS, "wait");
  const kept = waits.slice(0, MAX_WAITS);
  const seconds = sum(legs);
  const most = (MOST_WAITING * seconds) / Math.max(1e-9, kept.reduce((all, wait) => all + wait.seconds, 0));
  if (most < 1) for (const wait of kept) wait.seconds = Math.max(0.5, Math.floor(wait.seconds * most * 10) / 10);
  for (const wait of kept) wait.at = onGrid(Math.max(WAIT_APART, Math.min(1 - WAIT_APART, wait.at)));
  for (let k = 1; k < kept.length; k += 1) if (waitsClash(kept[k].at, kept[k - 1].at)) kept[k].at = onGrid(kept[k - 1].at + WAIT_APART);
  for (let k = kept.length - 1, last = 1 - WAIT_APART; k >= 0; k -= 1, last = onGrid(kept[k + 1].at - WAIT_APART)) kept[k].at = Math.min(kept[k].at, last);
  const there = kept.find((wait) => wait.made);
  for (const wait of kept) delete wait.made;

  // Moves are at a share of the way, or of the time on a leg with waits.
  const lead = { ...leadUp, waits: kept };
  const spot = (share: number) => (kept.length ? stopShare(lead, share, seconds) : share);
  const keys = ([[0, leadUp], [1, leadDown]] as const).flatMap(([side, old]) => old.keys.map((key): CameraKey => {
    const time = moveSpan(old, key, lengths[side]).at;
    const there = key.at >= 1 ? 1 : key.at <= 0 ? 0 : waitedProgress(time, old.easing, old.waits, lengths[side]);
    return { ...structuredClone(key), at: key.at >= 1 && side ? 1 : spot(way(side, there)) };
  }));
  const [ahead, after] = [keys.slice(0, leadUp.keys.length), keys.slice(leadUp.keys.length)];
  // What the second leg began with, where the first one's camera has something else by then: a move there.
  const start = leadDown.keys[0]?.at === 0 ? after.shift()! : null;
  const reached = {
    zoom: [...ahead].reverse().find((key) => key.zoom !== null)?.zoom ?? leadUp.zoom,
    angle: [...ahead].reverse().find((key) => key.angle)?.angle ?? leadUp.angle,
    look: ahead.at(-1)?.look ?? null,
  };
  const { zoom, angle } = leadDown;
  const begins = {
    zoom: zoom !== null && (reached.zoom === null || Math.abs(zoom - reached.zoom) > 0.02) ? zoom : null,
    angle: angle && typeof angle.bearing === "number" && (angle.pitch !== reached.angle?.pitch || angle.bearing !== reached.angle.bearing) ? { pitch: angle.pitch, bearing: angle.bearing } : null,
    look: start?.look ?? null,
  };
  const moves = [...ahead, ...after];
  if (begins.zoom !== null || begins.angle || !sameLook(begins.look, reached.look)) {
    // (A move that ends at the stop already goes on from there.)
    const last = leadUp.keys.at(-1);
    if (last && last.at >= 1) Object.assign(ahead.at(-1)!, { zoom: begins.zoom ?? ahead.at(-1)!.zoom, angle: begins.angle ?? ahead.at(-1)!.angle, look: begins.look });
    else moves.splice(ahead.length, 0, { at: spot(meet), ...begins });
  }
  over(moves.length - MAX_CAMERA_KEYS, "camera move");

  const stops = ([[0, leadUp], [1, leadDown]] as const).flatMap(([side, old]) => old.cameraStops.flatMap((stop): CameraStop[] => {
    const ends = stop.at >= 1;
    // A circle needs the marker to wait for it.
    if (ends && !side && stop.view.look === "stop" && !there) { lost.push("a circle"); return []; }
    return [{ ...structuredClone(stop), at: ends && side ? 1 : onGrid(ends ? there?.at ?? meet : way(side, stop.at)) }];
  }));
  over(stops.length - MAX_CAMERA_STOPS, "camera detour");
  const detours = stops.slice(0, MAX_CAMERA_STOPS);
  for (let i = detours.length - 2; i >= 0; i -= 1) if (detours[i].at >= detours[i + 1].at || stopsClash(detours[i].at, detours[i + 1].at)) detours[i].at = onGrid(detours[i + 1].at - 2 * STOP_APART);
  for (const leg of legs) Object.assign(leg, { keys: spreadMoves(structuredClone(moves.slice(0, MAX_CAMERA_KEYS))), waits: structuredClone(kept), cameraStops: structuredClone(detours) });
  return lost;
}
