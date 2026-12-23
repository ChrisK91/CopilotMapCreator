import { ease as easeCurve } from "./easing";
import type { FollowSwitch, VideoSettings as Video } from "./types";

// Who the camera follows can change during the video: "from 0:12 follow Team Bear". Switches are
// set in video seconds (the whole video's timeline, opening included), so the preview, parts,
// ranges and exports all agree. The camera flies from one target to the next on the same smooth
// path as every other camera move.

/** Seconds the camera takes to move over to the newly followed team. */
export const FOLLOW_BLEND = 1.5;
/** Most switches a video keeps. */
export const MAX_SWITCHES = 40;


/**
 * Who the camera follows at `time` (a team id or "all"): `to` is the current target; while the
 * camera moves over, `from` is the one before and `blend` goes from 0 to 1.
 */
export function followAt(video: Pick<Video, "follow" | "switches">, time: number, curve = "ease"): { to: string; from: string; blend: number } {
  let before = video.follow;
  let current: FollowSwitch | null = null;
  // Sorted here too: a time being edited may be out of order until the list is tidied.
  const sorted = video.switches.length > 1 ? [...video.switches].sort((a, b) => a.at - b.at) : video.switches;
  for (const item of sorted) {
    if (item.at > time + 1e-9) break;
    if (current) before = current.follow;
    current = item;
  }
  if (!current) return { to: video.follow, from: video.follow, blend: 1 };
  const blend = easeCurve(curve, (time - current.at) / FOLLOW_BLEND);
  return { to: current.follow, from: before, blend: current.follow === before ? 1 : blend };
}

/**
 * The camera's blends at `time`, for mixing: start from `base`, then mix towards each step's
 * target by its blend in turn. A switch made while the camera is still flying over starts from
 * where the camera is then, not from the team before, so the picture never jumps.
 */
export function followBlends(video: Pick<Video, "follow" | "switches">, time: number, curve = "ease"): { base: string; steps: { to: string; blend: number; at: number }[] } {
  let base = video.follow;
  let steps: { to: string; blend: number; at: number }[] = [];
  const sorted = video.switches.length > 1 ? [...video.switches].sort((a, b) => a.at - b.at) : video.switches;
  for (const item of sorted) {
    if (item.at > time + 1e-9) break;
    const blend = easeCurve(curve, (time - item.at) / FOLLOW_BLEND);
    if (blend >= 1) { base = item.follow; steps = []; } else steps.push({ to: item.follow, blend, at: item.at });
  }
  return { base, steps };
}

/** The least seconds between two switches (nearer ones become one: `tidySwitches`). */
export const SWITCHES_APART = 0.3;

/** Keeps switches sorted, at least the blend apart, and drops ones that change nothing. */
export function tidySwitches(video: Pick<Video, "follow" | "switches">) {
  const sorted = [...video.switches].sort((a, b) => a.at - b.at);
  const kept: FollowSwitch[] = [];
  for (const item of sorted) {
    const last = kept[kept.length - 1];
    // Two switches at (almost) the same moment: the later one wins.
    if (last && item.at - last.at < 0.25) kept.pop();
    const following = kept.length ? kept[kept.length - 1].follow : video.follow;
    if (item.follow !== following) kept.push(item);
  }
  video.switches = kept.slice(0, MAX_SWITCHES);
}

/** Every target the video's camera follows at some point (for Perspectives). */
export function followTargets(video: Pick<Video, "follow" | "switches">) {
  return [...new Set([video.follow, ...video.switches.map((item) => item.follow)])];
}

/** Seconds the camera stays with a team it visits for its news (at least; longer for a longer event). */
export const VISIT_SECONDS = 3;
/** Longest stay on a visit (as long as the longest event banner). */
const VISIT_LONGEST = 6;

/** Something that happens to a team: an event, noted points. */
export interface NewsItem {
  at: number;
  team: string;
  /** Seconds it stays on screen. */
  length: number;
}

/**
 * The follow switches with visits added: for news of a team the camera isn't following, the
 * camera flies over so it arrives as the news shows, stays while it shows and flies back. Visits
 * that run into each other go straight on to the next team. A visit that would meet one of the
 * `busy` stretches (camera stops) is left out, and its news shows as a note. Without visits ("note", "all") or
 * when the camera keeps every team in view, the video's own switches.
 */
export function withVisits(video: Pick<Video, "follow" | "switches" | "news">, news: NewsItem[], busy: { start: number; end: number }[] = []): Pick<Video, "follow" | "switches"> {
  if (video.news !== "visit" || !news.length) return video;
  const visits: { start: number; end: number; team: string }[] = [];
  for (const item of [...news].sort((a, b) => a.at - b.at)) {
    const target = followAt(video, item.at).to;
    if (target === "all" || target === item.team) continue;
    const start = Math.max(0, item.at - FOLLOW_BLEND);
    const end = item.at + Math.min(VISIT_LONGEST, Math.max(VISIT_SECONDS, item.length));
    // The camera is away at a camera stop then: the news shows as a note.
    if (busy.some((other) => start < other.end && other.start < end)) continue;
    const last = visits[visits.length - 1];
    // Already there for news just before: stay a little longer.
    if (last && last.team === item.team && start <= last.end) { last.end = Math.max(last.end, end); continue; }
    // Still busy with another visit: this news shows as a note instead.
    if (last && start < last.end) continue;
    visits.push({ start, end, team: item.team });
  }
  if (!visits.length) return video;
  const added: FollowSwitch[] = [];
  visits.forEach((visit, i) => {
    added.push({ at: visit.start, follow: visit.team });
    // Straight on to the next visit when it starts soon after this one ends (flying back for a
    // moment and away again only looks restless); otherwise back.
    const next = visits[i + 1];
    if (!next || next.start > visit.end + 2 * FOLLOW_BLEND) added.push({ at: visit.end, follow: followAt(video, visit.end).to });
  });
  // The video's own switches that fall inside a visit wait until it ends.
  const own = video.switches.map((item) => {
    const visit = visits.find((other) => item.at > other.start && item.at < other.end);
    return visit ? { ...item, at: visit.end } : item;
  });
  // At the same moment, the video's own switch wins.
  const switches = [...added.filter((item) => !own.some((other) => Math.abs(other.at - item.at) < 1e-6)), ...own].sort((a, b) => a.at - b.at);
  return { follow: video.follow, switches };
}
