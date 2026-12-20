import { describe, expect, it } from "vitest";
import { exampleProject } from "../../../src/model/example";
import { stableIds } from "../../fixtures/ids";
import { readProject, serializeProject } from "../../../src/model/project";

describe("project files", () => {
  for (const kind of ["solo", "race"] as const) {
    it(`the ${kind} example survives a save and a load unchanged`, () => {
      const saved = serializeProject(exampleProject(kind));
      const again = serializeProject(readProject(JSON.parse(JSON.stringify(saved))));
      expect(stableIds(again)).toEqual(stableIds(saved));
    });
  }

  it("a file of another format is rejected", () => {
    expect(() => readProject({ format: "other" })).toThrow();
  });
});
