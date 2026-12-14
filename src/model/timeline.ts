import { easedProgress } from "./geo";
import type { SectionSettings } from "./types";

export interface Leg {
  startTime: number;
  duration: number;
  freezeDuration: number;
  easing: string;
  startProgress: number;
  endProgress: number;
}

export interface Timeline {
  legs: Leg[];
  duration: number;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function buildTimeline(fractions: number[], sections: (SectionSettings | undefined)[], fallback: number): Timeline {
  let time = 0;
  const legs = sections.map((section, i) => {
    const duration = clamp(Number(section?.duration) || fallback, 1, 60);
    const freezeDuration = section?.freezeMode === "hold" ? clamp(Number(section.freezeDuration) || 0, 0, 30) : 0;
    const leg: Leg = {
      startTime: time,
      duration,
      freezeDuration,
      easing: section?.easing || "ease",
      startProgress: fractions[i],
      endProgress: fractions[i + 1],
    };
    time += duration + freezeDuration;
    return leg;
  });
  return { legs, duration: time };
}

export function progressAtTime(seconds: number, timeline: Timeline | null, fallback: number): number {
  if (!timeline?.legs.length) return easedProgress(seconds / Math.max(1, fallback));
  const leg = timeline.legs.find((l) => seconds < l.startTime + l.duration + l.freezeDuration) ?? timeline.legs[timeline.legs.length - 1];
  const local = easedProgress((seconds - leg.startTime) / leg.duration, leg.easing);
  return leg.startProgress + (leg.endProgress - leg.startProgress) * local;
}

export function legIndexAt(progress: number, fractions: number[]): number {
  const index = fractions.slice(1).findIndex((end) => progress <= end);
  return index === -1 ? Math.max(0, fractions.length - 2) : index;
}
