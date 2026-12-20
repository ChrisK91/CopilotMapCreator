import { readFileSync, writeFileSync } from "node:fs";
import { readProject, serializeProject } from "../../src/model/project";
import type { Project } from "../../src/model/types";
import { straightTrip } from "./trip";

/**
 * The preview contract: a fixed trip (flights only, so no router and no network) and the camera describeFrame
 * gives for it at fixed positions of the preview's scrubber. The unit test compares describeFrame to the golden
 * file; the browser test loads the same project, scrubs to the same positions and compares the stage's data
 * attributes to it. Together they pin "the preview shows what describeFrame says".
 * After a change that moves the camera on purpose: UPDATE_GOLDEN=1 npm test -- contract
 */
export const CONTRACT_DIR = new URL("./contract/", import.meta.url);
export const CONTRACT_POSITIONS = [0, 100, 250, 400, 550, 700, 850, 1000];

export function contractProject(): Project {
  const { project } = straightTrip([4, 4, 4], "flight");
  Object.assign(project.video, { intro: 2, introHold: 0.5, outro: 2, headline: "", subtitle: "" });
  Object.assign(project.video.camera, { mode: "follow", zoom: 8, maxSpeed: 0, damping: 0 });
  return readProject(JSON.parse(JSON.stringify(serializeProject(project))));
}

export type Golden = { position: number; zoom: number; center: [number, number]; bearing: number; pitch: number }[];
export const readGolden = (): Golden => JSON.parse(readFileSync(new URL("golden.json", CONTRACT_DIR), "utf8"));
export function writeContract(project: Project, golden: Golden) {
  writeFileSync(new URL("project.json", CONTRACT_DIR), `${JSON.stringify(serializeProject(project), null, 1)}\n`);
  writeFileSync(new URL("golden.json", CONTRACT_DIR), `${JSON.stringify(golden)}\n`);
}
