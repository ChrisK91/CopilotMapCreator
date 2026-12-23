import { describe, expect, it } from "vitest";
import { MAIN_LOOK, MAX_LOOKS, addLook, removeLook } from "../../../src/model/looks";
import { defaultLeg } from "../../../src/model/modes";
import { createTeam, lostLooks, readProject, serializeProject } from "../../../src/model/project";
import { videoParts } from "../../../src/model/parts";
import { syncRun } from "../../../src/model/runs";
import { themeFromPreset } from "../../../src/model/themes";
import { straightTrip } from "../../fixtures/trip";
import { trip } from "../helpers/frames";

/** Legs of 4 s each with these looks ("rail", "satellite" or null: the video's), after an opening of 1 s. */
function looksTrip(looks: (string | null)[], ending = 0) {
  const { project, team } = straightTrip(looks.map(() => 4));
  project.video.intro = 1;
  project.video.outro = ending;
  project.looks = ["rail", "satellite"].map((id) => ({ id, name: id, theme: themeFromPreset(id) }));
  team.legs.forEach((leg, i) => { leg.look = looks[i]; });
  return { project, team };
}

describe("a look for a leg", () => {
  it("fades in as the leg starts, stays for the next leg with the same look and goes back; names change over in the middle", () => {
    const { project, team } = looksTrip([null, "rail", "rail", null]);
    const { frame, sweep, duration } = trip(project);
    const share = (at: number) => frame(at).look!.shares;
    expect([0, 1, 5, 6.5, 9, 13, 14.5].map((at) => share(at)[1])).toEqual([0, 0, 0, 1, 1, 1, 0]);
    expect(share(5.75)).toEqual([0.5, 0.5]);
    // Only looks that are used are in the style.
    expect(share(0)).toHaveLength(2);
    for (const { frame: { look } } of sweep(0, duration, 0.05)) for (const all of [look!.shares, look!.names]) expect(all.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
    expect(frame(5.3).look!.names).toEqual([1, 0]);
    expect(frame(6.2).look!.names).toEqual([0, 1]);
    // Its tiles may load a moment before, not all the time.
    expect([1, 3.5, 6, 12, 15].map((at) => frame(at).look!.soon[1])).toEqual([false, true, true, true, false]);
    // A leg's own seconds, curve and start; what it doesn't say is the video's.
    project.video.lookChange.curve = "linear";
    team.legs[1].lookChange = { seconds: 2, offset: -1 };
    expect([4, 4.5, 5, 6].map((at) => share(at)[1])).toEqual([0, 0.25, 0.5, 1]);
    team.legs[1].lookChange = { seconds: 0 };
    expect([4.99, 5].map((at) => share(at)[1])).toEqual([0, 1]);
  });

  it("the first leg's look is there from the start without an opening; an ending can have its own, or the video's", () => {
    const { project } = looksTrip(["rail", "rail"], 3);
    expect(trip(project).frame(0).look!.shares).toEqual([1, 0]);
    project.video.intro = 0;
    expect(trip(project).frame(0).look!.shares).toEqual([0, 1]);
    expect(trip(project).frame(11).look!.shares).toEqual([0, 1]);
    project.video.endLook = MAIN_LOOK;
    expect([8, 11].map((at) => trip(project).frame(at).look!.shares[0])).toEqual([0, 1]);
    project.video.endLook = "satellite";
    expect(trip(project).frame(11).look!.shares).toEqual([0, 0, 1]);
    expect(trip(project).frame(8.75).look!.shares[2]).toBe(0.5);
  });

  it("a change during another starts from what shows: no step is large", () => {
    const { project, team } = looksTrip([null, "rail", "satellite", null], 2);
    for (const leg of team.legs) leg.duration = 0.6;
    project.video.endLook = "rail";
    const { sweep, duration } = trip(project);
    const all = sweep(0, duration, 0.02).map(({ frame }) => frame.look!.shares);
    for (let i = 1; i < all.length; i += 1) all[i].forEach((share, k) => expect(Math.abs(share - all[i - 1][k])).toBeLessThan(0.06));
    expect(all.at(-1)).toEqual([0, 1, 0]);
  });

  it("a part shows what the whole video shows, and a change goes on in its ending", () => {
    const { project, team } = looksTrip([null, "rail", null], 2);
    project.video.cuts = [team.stopIds[2]];
    const { frame, routes, paths } = trip(project);
    const parts = videoParts(project, routes, paths);
    expect(parts).toHaveLength(2);
    const [first] = parts;
    for (const at of [5.2, 5.9, 8]) expect(frame(at - first.start + first.intro, first).look).toEqual(frame(at).look);
    // The next leg's look begins just before the part is over: it doesn't stand still halfway.
    team.legs[2].lookChange = { offset: -0.5 };
    const end = first.intro + first.end - first.start;
    expect(frame(end, first).look!.shares[0]).toBeGreaterThan(0);
    expect(frame(end + 1.5, first).look!.shares[0]).toBe(1);
  });

  it("follows the team the camera follows; everyone together: the video's look", () => {
    const { project, team } = looksTrip(["rail", "rail"]);
    const other = { ...createTeam(1), stopIds: [...team.stopIds], legs: team.stopIds.slice(1).map(() => ({ ...defaultLeg("rail", 4), hold: 0, autoDuration: false, look: "satellite" })) };
    project.teams.push(other);
    project.video.follow = "all";
    const at = (time: number) => trip(project).frame(time).look!.shares;
    expect(at(5)).toEqual([1, 0, 0]);
    project.video.follow = team.id;
    expect(at(5)).toEqual([0, 1, 0]);
    project.video.switches = [{ at: 5, follow: other.id }, { at: 7.5, follow: "all" }];
    expect([5, 5.75, 7, 9].map(at)).toEqual([[0, 1, 0], [0, 0.5, 0.5], [0, 0, 1], [1, 0, 0]]);
  });

  it("a video without them, or without a map, has one look; credits name what shows", () => {
    const { project } = looksTrip([null, "satellite"]);
    expect(trip(project).frame(1).overlay.attribution).toContain("EOX");
    project.video.layers = "key";
    expect(trip(project).frame(6).look).toBeNull();
    expect(trip(project).frame(6).overlay.attribution).not.toContain("EOX");
    const none = looksTrip([null, null]).project;
    expect(trip(none).frame(1)).toMatchObject({ look: null, space: none.theme.space });
  });
});

describe("looks in the project", () => {
  it("are saved and read, ids and all; unknown ones fall back and are counted; old files have none", () => {
    const { project, team } = looksTrip([null, "rail"]);
    team.legs[1].lookChange = { seconds: 4 };
    project.video.endLook = "satellite";
    const data = JSON.parse(JSON.stringify(serializeProject(project)));
    const again = readProject(data);
    expect(again.looks).toEqual(project.looks);
    expect(again.teams[0].legs[1]).toMatchObject({ look: "rail", lookChange: { seconds: 4 } });
    expect(again.video.endLook).toBe("satellite");
    expect(lostLooks(data, again)).toBe(0);
    data.looks = data.looks.slice(0, 1).concat(data.looks[0], { id: MAIN_LOOK, theme: {} }, { id: "x" });
    data.teams[0].legs[0].look = "gone";
    const mended = readProject(data);
    expect(mended.looks).toHaveLength(1);
    expect([mended.teams[0].legs[0].look, mended.video.endLook, lostLooks(data, mended)]).toEqual([null, null, 2]);
    delete data.looks; delete data.video.lookChange; delete data.video.endLook;
    for (const leg of data.teams[0].legs) { delete leg.look; delete leg.lookChange; }
    expect(readProject(data)).toMatchObject({ looks: [], video: { lookChange: { seconds: 1.5, curve: "ease", offset: 0 }, endLook: null } });
  });

  it("four at most, the same one only once; a removed one leaves nothing behind", () => {
    const { project, team } = looksTrip([null, "rail"]);
    project.video.endLook = "rail";
    expect(addLook(project, "Again", themeFromPreset("rail"))!.id).toBe("rail");
    for (const id of ["dark", "outdoor", "mono"]) addLook(project, id, themeFromPreset(id));
    expect(project.looks).toHaveLength(MAX_LOOKS);
    expect(new Set(project.looks.map((look) => look.id)).size).toBe(MAX_LOOKS);
    removeLook(project, "rail");
    expect([team.legs[1].look, project.video.endLook, project.looks.length]).toEqual([null, null, MAX_LOOKS - 1]);
  });

  it("belong to the whole way of legs joined at bend points", () => {
    const { project, team } = looksTrip(["rail", null, null]);
    project.stops[1].showMarker = false;
    team.legs[1].look = "satellite";
    team.legs[1].lookChange = { offset: 1 };
    syncRun(project, team, 1);
    expect(team.legs[0]).toMatchObject({ look: "satellite", lookChange: { offset: 1 } });
  });
});
