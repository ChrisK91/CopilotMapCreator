import { describe, expect, it } from "vitest";
import { readProject } from "../../../src/model/project";
import { CONTRACT_DIR, CONTRACT_POSITIONS, contractProject, readGolden, writeContract, type Golden } from "../../fixtures/contract";
import { scrubTime, trip } from "../helpers/frames";
import { readFileSync } from "node:fs";

// The preview contract (see tests/fixtures/contract.ts): the `camera-steady` browser spec checks the browser's preview against the same golden.
describe("preview contract", () => {
  it("describeFrame matches the golden camera at the scrubber positions", () => {
    const project = contractProject();
    const t = trip(project);
    const frames: Golden = CONTRACT_POSITIONS.map((position) => {
      const { camera } = t.frame(scrubTime(position, t.duration));
      // Rounded like the stage's data attributes.
      return { position, zoom: +camera.zoom.toFixed(4), center: [+camera.center[0].toFixed(6), +camera.center[1].toFixed(6)], bearing: +camera.bearing.toFixed(2), pitch: +camera.pitch.toFixed(2) };
    });
    if (process.env.UPDATE_GOLDEN) writeContract(project, frames);
    const golden = readGolden();
    expect(frames).toEqual(golden);
  });

  it("the project file the browser test loads is the contract project", () => {
    const file = readProject(JSON.parse(readFileSync(new URL("project.json", CONTRACT_DIR), "utf8")));
    const strip = (p: ReturnType<typeof contractProject>) => JSON.stringify({ video: p.video, teams: p.teams.map((team) => team.legs), stops: p.stops.map(({ name, lat, lng }) => ({ name, lat, lng })) });
    expect(strip(file)).toBe(strip(contractProject()));
  });
});
