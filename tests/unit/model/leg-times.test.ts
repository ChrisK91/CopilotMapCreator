import { describe, expect, it } from "vitest";
import { buildTimeline, departuresFrom, estimateMinutes } from "../../../src/model/clock";
import { endTime, overADay, shiftedNews, shiftLater, standingNews, timeNews, tripClock, typedTime, writeTime, type TimeEnd } from "../../../src/model/legTimes";
import { createTeam, readProject, removeTeam, serializeProject } from "../../../src/model/project";
import { Route } from "../../../src/model/Route";
import { straightTrip } from "../../fixtures/trip";

// Times of day typed on the trip clock: which day they mean, what they do to the legs after them (the four rules of
// docs/areas/teams.md → Typing times), moving the later ones along, meetings, and trips of several days.

const at = (hours: number, minutes = 0, day = 0) => day * 1440 + hours * 60 + minutes;
type Times = [number | null, number | null][];

/** Four stops an hour (66 minutes by car, estimated) apart, 10 s of video per trip hour, with the times of its three legs. */
function trip(times: Times, others: Times[] = []) {
  const made = straightTrip([4, 4, 4]);
  const { project, team, paths } = made;
  Object.assign(project.timing, { mode: "clock", scale: 10, skipQuiet: false });
  const put = (legs: typeof team.legs, list: Times) => legs.forEach((leg, i) => Object.assign(leg, { depart: list[i][0], arrive: list[i][1] }));
  put(team.legs, times);
  others.forEach((list, k) => {
    const other = { ...createTeam(k + 1), name: `Team ${k + 2}`, stopIds: [...team.stopIds], legs: structuredClone(team.legs) };
    put(other.legs, list);
    project.teams.push(other);
    paths.push(paths[0]);
  });
  const routes = paths.map((path) => new Route(path));
  const now = () => tripClock(project, buildTimeline(project, routes, paths));
  /** Types a time as the fields do, and says what it did. */
  const type = (leg: number, end: TimeEnd, hours: number, minutes = 0, day?: number) => {
    const before = now();
    writeTime(project, 0, leg, end, typedTime(project, before.schedules, 0, leg, end, at(hours, minutes), day));
    return { before, news: timeNews(project, before, now(), 0, leg, end, day !== undefined) };
  };
  return { ...made, now, type, legs: team.legs, drive: estimateMinutes(team.legs[0], paths[0][0]) };
}
const says = (news: { lines: { text: string }[] }) => news.lines.map(({ text }) => text);
const none: [null, null] = [null, null];

describe("what a typed time does to the legs after it", () => {
  it("rule 1: estimated times follow", () => {
    const { type, now, drive } = trip([[at(9), at(10)], none, none]);
    const { news } = type(0, "arrive", 10, 44);
    expect(now().schedules[0].map(({ depart }) => depart)).toEqual([at(9), at(10, 44), at(10, 44) + drive]);
    expect(says(news)).toEqual(["The 2 legs after it move along (+44 min)", expect.stringMatching(/^The video is .* long \(was /)]);
    expect([news.warn, news.later]).toEqual(["", null]);
  });

  it("rule 2: a typed time stays, and the wait before it gets shorter", () => {
    const { type, now, legs } = trip([[at(9), at(11, 26)], [at(15), null], none]);
    const { news } = type(0, "arrive", 12, 10);
    expect(now().schedules[0][1]).toMatchObject({ depart: at(15), conflict: false });
    expect(says(news).slice(0, 2)).toEqual(["Waits in Stop 2 2 h 50 (was 3 h 34)", "Stop 2 → Stop 3 still leaves 15:00, the time you typed"]);
    expect(news.later).toMatchObject({ label: "Move later legs too (+44 min)", by: 44 });
    expect(legs[1].depart).toBe(at(15));
  });

  it("rule 3: up to 6 hours too early it moves to the arrival, by name, and one tap makes that its time", () => {
    const { type, now, project } = trip([[at(9), at(10)], [at(12), null], none]);
    const { news } = type(0, "arrive", 12, 40);
    expect(now().schedules[0][1]).toMatchObject({ depart: at(12, 40), departAsked: at(12), conflict: true });
    expect(news.warn).toBe("Stop 2 → Stop 3 can't leave 12:00 any more, the time you typed: it leaves 12:40 now.");
    expect(news.stick).toEqual({ label: "Leave at 12:40", leg: 1, end: "depart", minutes: at(12, 40) });
    // The leg it happened to says it too, whenever it is opened.
    expect(standingNews(project, now().schedules, 0, 1)).toMatchObject({ warn: "12:00 is before the team is there: it leaves 12:40.", stick: news.stick });
    expect(standingNews(project, now().schedules, 0, 0)).toBeNull();
    writeTime(project, 0, news.stick!.leg, news.stick!.end, news.stick!.minutes);
    expect(now().schedules[0][1]).toMatchObject({ depart: at(12, 40), conflict: false });
    // Its own arrival, when it leaves later than that.
    const own = trip([[at(9), at(12)], none, none]).type(0, "depart", 13).news;
    expect(own.warn).toBe("This leg can't arrive 12:00 any more, the time you typed: it arrives 13:01 now.");
    expect(own.stick).toMatchObject({ label: "Estimate the arrival", minutes: null });
    expect(own.later!.label).toBe("Move the arrival too (+4 h)");
  });

  it("rule 4: more than 6 hours too early it is the next day, with a warning and both ways out", () => {
    const { type, now } = trip([[at(9), at(11)], [at(15), at(16)], none]);
    const { news } = type(0, "arrive", 22, 30);
    expect(now().schedules[0][1].depart).toBe(at(15, 0, 1));
    expect(news.warn).toBe("Stop 2 → Stop 3 now leaves 15:00 the next day, 16 h 30 later.");
    expect(news.stick).toMatchObject({ label: "Leave at 22:30", minutes: at(22, 30) });
    expect(news.later).toMatchObject({ by: 690, times: [{ leg: 1, end: "depart", minutes: at(15) }, { leg: 1, end: "arrive", minutes: at(16) }] });
    expect(news.lines.length).toBeLessThanOrEqual(3);
    // The time itself: typed for hours before the team is there. A night's wait needs no warning.
    expect(trip([[at(9), at(19)], none, none]).type(1, "depart", 10).news).toMatchObject({ warn: "This leg now leaves 10:00 the next day, 15 h later.", stick: { label: "Leave at 19:00" } });
    expect(trip([[at(9), at(22)], none, none]).type(1, "depart", 8).news.warn).toBe("");
  });

  it("a time that is itself too early says when it really is", () => {
    const { type } = trip([[at(9), at(12, 40)], none, none]);
    expect(type(1, "depart", 10).news).toMatchObject({ warn: "10:00 is before the team is there: it leaves 12:40.", stick: { label: "Leave at 12:40", leg: 1 }, later: null });
  });
});

describe("moving the later times along", () => {
  it("shifts every typed time after the change once, from where it was, over midnight too; estimates stay estimates", () => {
    const { type, now, project, legs } = trip([[at(9), at(11)], [at(15), at(16)], [at(23), null]]);
    const { before, news } = type(0, "arrive", 22, 30);
    shiftLater(project, 0, news.later!);
    expect(legs.map(({ depart, arrive }) => [depart, arrive])).toEqual([[at(9), at(22, 30)], [at(2, 30, 1), at(3, 30, 1)], [at(10, 30, 1), null]]);
    const after = shiftedNews(project, before, now(), 0, 0, "arrive", news.later!.by);
    expect(after).toMatchObject({ warn: "", later: null });
    expect(says(after)[0]).toBe("The later times moved along (+11 h 30)");
    // Back again: nothing was rounded or lost on the way.
    const back = type(0, "arrive", 11);
    expect(back.news.later!.by).toBe(-690);
    shiftLater(project, 0, back.news.later!);
    expect(now().schedules[0].map(({ depart, conflict }) => [depart, conflict])).toEqual([[at(9), false], [at(15), false], [at(23), false]]);
  });

  it("isn't offered past the last day", () => {
    expect(trip([[at(9), at(11)], [at(23, 0, 30), null], none]).type(0, "arrive", 14).news.later).toBeNull();
  });
});

describe("trips of several days", () => {
  it("a new time stays on the day it had, the legs after it on theirs, and a file gives them back", () => {
    const { type, now, project, legs } = trip([[at(9), at(15)], [at(8, 0, 2), at(13, 0, 2)], [at(9, 0, 3), null]]);
    type(1, "depart", 10, 15);
    expect(legs[1].depart).toBe(at(10, 15, 2));
    type(1, "arrive", 14);
    expect(legs[1].arrive).toBe(at(14, 0, 2));
    expect(now().schedules[0].map(({ depart, conflict }) => [depart, conflict])).toEqual([[at(9), false], [at(10, 15, 2), false], [at(9, 0, 3), false]]);
    expect(readProject(JSON.parse(JSON.stringify(serializeProject(project)))).teams[0].legs.map(({ depart, arrive }) => [depart, arrive])).toEqual(legs.map(({ depart, arrive }) => [depart, arrive]));
  });

  it("an estimate on a later day gets that day, and past midnight the one after", () => {
    const { type, legs } = trip([[at(9), at(15)], [at(22, 30, 2), null], none]);
    type(1, "arrive", 23, 20);
    expect(legs[1].arrive).toBe(at(23, 20, 2));
    type(1, "arrive", 0, 20);
    expect(legs[1].arrive).toBe(at(0, 20, 3));
    // Then the next leg, estimated until now, leaves on day 4 too.
    type(2, "depart", 9);
    expect(legs[2].depart).toBe(at(9, 0, 3));
  });

  it("a day can be chosen, from the first possible one on", () => {
    const { type, now, project, legs } = trip([[at(9), at(15)], none, none]);
    expect(overADay(now().schedules)).toBe(false);
    expect(type(1, "depart", 16, 0, 1).news.warn).toBe("");
    expect(legs[1].depart).toBe(at(16, 0, 1));
    expect(overADay(now().schedules)).toBe(true);
    expect(endTime(project, now().schedules, 0, 1, "depart")).toMatchObject({ minutes: at(16, 0, 1), firstDay: 0, moved: null });
    type(1, "depart", 10);
    expect(endTime(project, now().schedules, 0, 1, "depart")).toMatchObject({ minutes: at(10, 0, 1), firstDay: 1 });
  });

  it("leaving with another team keeps its day; one that left before this one is there isn't offered", () => {
    const { now, project, legs } = trip([[at(9), at(15)], none, none], [[[at(9), at(11)], [at(8, 0, 2), null], none], [[at(9), at(10)], [at(12), null], none]]);
    const offers = departuresFrom(project, now().schedules, project.teams[0], 1);
    expect(offers.map(({ team, minutes }) => [team.name, minutes])).toEqual([["Team 2", at(8, 0, 2)]]);
    writeTime(project, 0, 1, "depart", offers[0].minutes);
    expect(now().schedules[0][1].depart).toBe(at(8, 0, 2));
    expect(legs[1].depart).toBe(at(8, 0, 2));
  });
});

describe("a day that wasn't chosen", () => {
  it("doesn't stay: another time goes to the first day that fits it", () => {
    // Typed 02:00, meant 14:00.
    const typo = trip([[at(9), null], none, none]);
    typo.type(0, "arrive", 2);
    expect(typo.legs[0].arrive).toBe(at(2, 0, 1));
    expect(typo.type(0, "arrive", 14).news.warn).toBe("");
    expect(typo.legs[0].arrive).toBe(at(14));
    // An estimate after midnight, and one that was typed there.
    const late = trip([[at(23, 10), null], none, none]);
    expect(late.now().schedules[0][0].arrive).toBe(at(23, 10) + late.drive);
    late.type(0, "arrive", 23, 50);
    expect(late.legs[0].arrive).toBe(at(23, 50));
    late.type(0, "arrive", 0, 30);
    late.type(0, "arrive", 23, 30);
    expect(late.legs[0].arrive).toBe(at(23, 30));
    // Leaving too.
    const leaves = trip([[at(9), at(20)], [at(8, 0, 1), null], none]);
    leaves.type(1, "depart", 21);
    expect(leaves.legs[1].depart).toBe(at(21));
  });

  it("one that was chosen does, and says that an earlier one would fit too", () => {
    const { type, legs } = trip([[at(9), at(15)], [at(8, 0, 2), null], none]);
    const { news } = type(1, "depart", 16);
    expect(legs[1].depart).toBe(at(16, 0, 2));
    expect(news).toMatchObject({ warn: "16:00 stays on day 3; it would fit on day 1 too.", stick: { label: "Move it to day 1", leg: 1, end: "depart", minutes: at(16) } });
    expect(type(1, "depart", 17, 0, 3).news.warn).toBe("");
  });
});

describe("legs joined at bend points", () => {
  /** The first two legs are one. */
  const run = (times: Times) => { const made = trip(times); made.project.stops[1].showMarker = false; return made; };
  const ends = (made: ReturnType<typeof trip>) => made.now().schedules[0].slice(0, 2).map(({ depart, arrive }) => [depart, arrive]);

  it("arrive when they say, faster than the estimates of their parts too, which share the way", () => {
    const { drive, ...made } = run([[at(9), null], [null, at(10)], none]);
    expect(2 * drive).toBeGreaterThan(60);
    expect(ends({ drive, ...made })).toEqual([[at(9), at(9, 30)], [at(9, 30), at(10)]]);
    expect(made.now().schedules[0][1]).toMatchObject({ arriveAsked: at(10), conflict: false });
    // Less than a minute for each part.
    made.type(0, "arrive", 9, 1);
    expect(ends({ drive, ...made })).toEqual([[at(9), at(9) + 0.5], [at(9) + 0.5, at(9, 1)]]);
    // Hours after the estimates it still doesn't go to the next day.
    const long = run([[at(9), null], [null, null], none]);
    long.team.legs.slice(0, 2).forEach((leg) => { leg.mode = "walk"; });
    long.type(0, "arrive", 12);
    expect(ends(long)[1][1]).toBe(at(12));
  });

  it("keep the times of their parts, which count while they fit between the ends", () => {
    const made = run([[at(9), at(10)], [at(12), at(13)], none]);
    made.type(0, "arrive", 14);
    expect(ends(made)).toEqual([[at(9), at(10)], [at(12), at(14)]]);
    // Too late for the new arrival: it stays on its day, and says so.
    const { news } = made.type(0, "arrive", 11);
    expect(ends(made)).toEqual([[at(9), at(10)], [at(10), at(11)]]);
    expect(news.warn).toBe("");
    expect(says(news)).toContain("Times at bend points of this leg don't fit any more and don't count");
    expect(made.legs.map(({ depart, arrive }) => [depart, arrive])[0]).toEqual([at(9), at(10)]);
    made.type(0, "arrive", 13);
    expect(ends(made)).toEqual([[at(9), at(10)], [at(12), at(13)]]);
    // Leaving later: moved along with the arrival they fit again.
    const { news: later } = made.type(0, "depart", 12, 30);
    expect(ends(made)[1][1]).toBe(at(13));
    shiftLater(made.project, 0, later.later!);
    expect(ends(made)).toEqual([[at(12, 30), at(13, 30)], [at(15, 30), at(16, 30)]]);
  });

  it("go on over a night at a bend point; one that pushes an estimated arrival to the next day says so", () => {
    expect(ends(run([[at(9), at(18)], [at(8), at(10)], none]))).toEqual([[at(9), at(18)], [at(8, 0, 1), at(10, 0, 1)]]);
    const made = run([[at(9), null], [at(12), null], none]);
    const { news } = made.type(0, "depart", 19);
    expect(news.warn).toMatch(/^This leg now arrives 13:06 the next day, 18 h 06 later, because of a time at a bend point\.$/);
    writeTime(made.project, 0, news.stick!.leg, news.stick!.end, news.stick!.minutes);
    expect(ends(made)[1][1]).toBe(at(19) + 2 * made.drive);
  });
});

it("names a meeting that is lost or gained, and why the video keeps its length", () => {
  const blue: Times = [[at(9), at(12)], [at(13), at(14)], [at(15), at(18)]];
  const { type } = trip([[at(9), at(11)], [at(12, 30), at(13)], [at(13), at(13, 30)]], [blue]);
  // Red leaves the second stop before Blue is there.
  const lost = type(1, "depart", 11, 30).news;
  expect(says(lost)).toEqual(["Waits in Stop 2 30 min (was 1 h 30)", "This leg still arrives 13:00, the time you typed", "No longer meets Team 2 in Stop 2"]);
  const gained = type(1, "depart", 12, 15).news;
  expect(says(gained)[2]).toBe("Now meets Team 2 in Stop 2");
  expect(says(trip([[at(9), at(11)], none, none], [blue]).type(0, "arrive", 11, 20).news).at(-1)).toBe("The video keeps its length: Team 2 travels meanwhile");
});

it("a team that is deleted takes the camera's switches to it along, as opening the file again does", () => {
  const { project } = trip([none, none, none], [[none, none, none], [none, none, none]]);
  const [red, blue, green] = project.teams.map((team) => team.id);
  Object.assign(project.video, { follow: red, sectionTeam: blue, switches: [{ at: 1, follow: blue }, { at: 3, follow: green }, { at: 5, follow: blue }, { at: 7, follow: red }] });
  removeTeam(project, 1);
  expect(project.video).toMatchObject({ follow: red, sectionTeam: null, switches: [{ at: 1, follow: "all" }, { at: 3, follow: green }, { at: 5, follow: "all" }, { at: 7, follow: red }] });
  const reread = readProject(JSON.parse(JSON.stringify(serializeProject(project))));
  expect(reread.video.switches).toEqual(project.video.switches);
});
