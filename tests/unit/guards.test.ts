import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

type Guard = { pitfall: string; layer: "unit" | "browser"; file: string; title: string };
const guards: Guard[] = JSON.parse(readFileSync("tests/guards.json", "utf8")).guards;

// Every pitfall's check must still exist where guards.json says it is: a renamed or deleted check fails here, before CI.
describe("guards of the pitfalls", () => {
  for (const g of guards) {
    it(`${g.pitfall} (${g.layer})`, () => {
      expect(existsSync(g.file), `file ${g.file}`).toBe(true);
      expect(readFileSync(g.file, "utf8"), `title ${g.title}`).toContain(g.title);
    });
  }
});
