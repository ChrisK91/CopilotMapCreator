import { endingSeconds } from "./ending";
import type { Timeline } from "./clock";
import { followAt } from "./follow";
import { legSpans, tenths, timingCopy, type LegSpan } from "./timelineEdit";
import type { FollowSwitch, LookMoment, MapPicture, Project } from "./types";

// Camera switches, map looks at a moment and timed map pictures are stored in seconds of the whole video, but belong to a place in the trip
// ("when Team Red gets to Linz"). When any timing changes, they move along: from their share of a leg (its time), a
// pause, the opening or the ending in the old timing to the same share in the new one.

/** When things happen in the video: the opening, every team's legs, the end of the trip and of the video. */
export interface TripTimes {
  intro: number;
  tripEnd: number;
  duration: number;
  teams: { id: string; stopIds: string[]; spans: LegSpan[] }[];
}

export function tripTimes(project: Project, timeline: Timeline): TripTimes {
  const trip = project.teams.some((team) => team.legs.length);
  return {
    intro: trip ? project.video.intro : 0,
    tripEnd: timeline.duration - (trip ? endingSeconds(project) : 0),
    duration: timeline.duration,
    teams: project.teams.map((team, t) => ({ id: team.id, stopIds: [...team.stopIds], spans: legSpans(project, timeline, t) })),
  };
}

/** A trip as it was opened: later edits don't reach its times (its pictures' data is shared). */
export const openedTrip = (project: Project): Project => ({
  ...timingCopy(project),
  stops: project.stops.map((stop) => ({ ...stop })),
  teams: project.teams.map((team) => ({ ...team, stopIds: [...team.stopIds], legs: team.legs.map((leg) => ({ ...leg })) })),
});

/** Which stops of the old order are in the new one, in order: pairs of positions (longest common subsequence). */
function sameStops(before: string[], after: string[]): [number, number][] {
  if (before.length === after.length && before.every((id, i) => id === after[i])) return before.map((_, i) => [i, i]);
  const length = Array.from({ length: before.length + 1 }, () => new Array<number>(after.length + 1).fill(0));
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let k = after.length - 1; k >= 0; k -= 1) length[i][k] = before[i] === after[k] ? length[i + 1][k + 1] + 1 : Math.max(length[i + 1][k], length[i][k + 1]);
  }
  const pairs: [number, number][] = [];
  for (let i = 0, k = 0; i < before.length && k < after.length;) {
    if (before[i] === after[k]) { pairs.push([i, k]); i += 1; k += 1; } else if (length[i + 1][k] >= length[i][k + 1]) i += 1;
    else k += 1;
  }
  return pairs;
}

/** The moment `time` of the old timing in the new one: the same share between the two moments around it, on `team`'s way. */
export function carryTime(from: TripTimes, to: TripTimes, team: string, time: number): number {
  const marks: [number, number][] = [[0, 0], [from.intro, to.intro]];
  const before = from.teams.find((item) => item.id === team);
  const after = to.teams.find((item) => item.id === team);
  if (before?.spans.length && after?.spans.length) {
    for (const [i, k] of sameStops(before.stopIds, after.stopIds)) {
      // At each stop both teams have: when it is reached, and when it is left.
      if (i && k) marks.push([before.spans[i - 1].arrive, after.spans[k - 1].arrive]);
      if (i < before.spans.length && k < after.spans.length) marks.push([before.spans[i].start, after.spans[k].start]);
      else if (i && k) marks.push([before.spans[i - 1].until, after.spans[k - 1].until]);
    }
  }
  marks.push([from.tripEnd, to.tripEnd], [from.duration, to.duration]);
  const next = marks.findIndex(([old]) => time <= old + 1e-9);
  if (next < 0) return to.duration + time - from.duration;
  const [until, target] = marks[next];
  const [since, source] = marks[Math.max(0, next - 1)];
  if (Math.abs(time - until) < 1e-9 || until - since < 1e-9) return target;
  return source + ((time - since) / (until - since)) * (target - source);
}

/** Where a moment belongs: the first of these teams still under way then, else the last one to arrive. */
function ownerOf(times: TripTimes, wanted: string[], time: number): string {
  const end = (team: TripTimes["teams"][number]) => team.spans.at(-1)?.until ?? 0;
  const racing = times.teams.filter((team) => team.spans.length);
  const last = [...racing].sort((a, b) => end(b) - end(a))[0];
  return wanted.map((id) => racing.find((team) => team.id === id)).find((team) => team && end(team) >= time - 1e-9)?.id ?? last?.id ?? "";
}

/** Switches that come this close together (seconds) lose one when the list is tidied (`tidySwitches`): moved ones stay apart. */
const APART = 0.3;

type Item = FollowSwitch | LookMoment | MapPicture;
/** Where an item was when it was placed (or the trip's stops changed): `time` in `times`, shown as `shown`; `written`: what it says now. */
interface Anchor { times: TripTimes; team: string; time: number; shown: number; written: number }

/**
 * Keeps the timed items of a trip at their places. Each remembers where it was put, so going to and fro (straight lines
 * until the routes arrive, a drag, seconds up and down) brings it back exactly instead of adding up rounding.
 */
export class Places {
  private times: TripTimes | (() => TripTimes) | null = null;
  /** Who the camera followed when the items were placed. */
  private story: string | null = null;
  private anchors = new WeakMap<Item, Anchor>();

  /**
   * Another trip, or an undo: its seconds are right as they are. `times`: its own timing, before any edit; a function
   * when it isn't known yet (the trip clock waits for the routes): `follow` asks for it then.
   */
  reset(times: TripTimes | (() => TripTimes)) {
    this.times = times;
    this.story = null;
    this.anchors = new WeakMap();
  }

  /** The timing of the trip as opened isn't known yet: `follow` only once the routes are there. */
  get waiting() { return typeof this.times === "function"; }

  /**
   * Moves the items of `project` to their places in `times`; true if any moved. With `target` (a copy of the project)
   * only the copy is changed and nothing is remembered.
   */
  follow(project: Project, times: TripTimes, target: Project = project): boolean {
    const live = target === project;
    if (typeof this.times === "function") this.times = this.times();
    const base = this.times ?? times;
    const { video, pictures } = project;
    // Owners are looked up in the old timing, but only among the teams that are still there.
    const there: TripTimes = { ...base, teams: base.teams.filter((team) => times.teams.some(({ id }) => id === team.id)) };
    // The person changed who the camera follows, or when: items may belong to another team now, as after opening the file.
    const story = JSON.stringify([video.follow, video.switches.map((item) => item.follow)]);
    const edited = story !== this.story || video.switches.some((item) => this.anchors.get(item)?.written !== item.at);
    let moved = false;
    const carry = (item: Item, now: number, wanted: () => string[]) => {
      let anchor = this.anchors.get(item);
      // New, or its time was set by hand meanwhile: this is its place now.
      const fresh = !anchor || anchor.written !== now;
      const gone = Boolean(anchor) && !times.teams.some((team) => team.id === anchor!.team);
      const team = fresh || gone || edited ? ownerOf(there, wanted(), now) : anchor!.team;
      if (!anchor || fresh || team !== anchor.team) anchor = { times: base, team, time: now, shown: now, written: now };
      const time = carryTime(anchor.times, times, anchor.team, anchor.time);
      const at = Math.abs(time - anchor.time) < 1e-6 ? anchor.shown : tenths(Math.max(0, time));
      return { anchor, time, at };
    };
    const keep = (item: Item, { anchor, time }: { anchor: Anchor; time: number }, at: number) => {
      if (!live) return;
      const ids = (trip: TripTimes) => trip.teams.map((team) => `${team.id}:${team.stopIds.join()}`).join(";");
      // The stops changed: from here on the place is between the new ones.
      this.anchors.set(item, anchor.times !== times && ids(anchor.times) !== ids(times)
        ? { ...anchor, times, time, shown: at, written: at } : { ...anchor, written: at });
    };

    // A switch belongs to the team the camera is on until then (else the one it goes to).
    const inOrder = <T extends FollowSwitch | LookMoment>(list: T[], targets: T[], wanted: (item: T, before: T | undefined) => string[]) => {
      const order = list.map((item, i) => ({ item, i })).sort((a, b) => a.item.at - b.item.at);
      let last: { was: number; at: number } | null = null;
      order.forEach(({ item, i }, n) => {
        const was = item.at;
        const place = carry(item, was, () => wanted(item, order[n - 1]?.item));
        // Items of two teams keep their order, or the video would tell another story.
        const at: number = last && place.at < last.at + Math.min(APART, was - last.was) ? tenths(last.at + Math.min(APART, was - last.was)) : place.at;
        last = { was, at };
        if (at !== was) moved = true;
        targets[i].at = at;
        keep(item, place, at);
      });
    };
    // Asked before the switches move: with the pictures' and the looks' times as they still are.
    const seen = pictures.map((picture) => followAt(video, picture.appearAt).to);
    const seenAt = new Map(video.lookMoments.map((item) => [item, followAt(video, item.at).to]));
    inOrder(video.switches, target.video.switches, (item, before) => [before ? before.follow : video.follow, item.follow]);
    inOrder(video.lookMoments, target.video.lookMoments, (item) => [seenAt.get(item)!]);
    pictures.forEach((picture, i) => {
      // 0: always there.
      if (picture.appearAt <= 0) return;
      const place = carry(picture, picture.appearAt, () => [seen[i]]);
      const at = Math.max(0.1, place.at);
      if (at !== picture.appearAt) moved = true;
      target.pictures[i].appearAt = at;
      keep(picture, place, at);
    });
    if (live) {
      this.times = times;
      this.story = story;
    }
    return moved;
  }
}
