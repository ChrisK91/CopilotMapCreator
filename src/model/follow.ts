import type { FollowSwitch, VideoSettings as Video } from "./types";

// Who the camera follows can change during the video: "from 0:12 follow Team Bear". Switches are
// set in video seconds (the whole video's timeline, opening included), so the preview, parts,
// ranges and exports all agree. The camera flies from one target to the next on the same smooth
// path as every other camera move.

/** Seconds the camera takes to move over to the newly followed team. */
export const FOLLOW_BLEND = 1.5;
/** Most switches a video keeps. */
export const MAX_SWITCHES = 40;

const ease = (t: number) => {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
};

/**
 * Who the camera follows at `time` (a team id or "all"): `to` is the current target; while the
 * camera moves over, `from` is the one before and `blend` goes from 0 to 1.
 */
export function followAt(video: Pick<Video, "follow" | "switches">, time: number): { to: string; from: string; blend: number } {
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
  const blend = ease((time - current.at) / FOLLOW_BLEND);
  return { to: current.follow, from: before, blend: current.follow === before ? 1 : blend };
}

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
