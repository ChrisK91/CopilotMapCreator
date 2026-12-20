import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

type Guard = { pitfall: string; layer: "e2e" | "unit" | "browser"; suite?: string; check?: string; file?: string; title?: string };
const guards: Guard[] = JSON.parse(readFileSync("tests/guards.json", "utf8")).guards;
const e2e = readFileSync("tests/e2e/e2e.py", "utf8");

// Every pitfall's check must still exist where guards.json says it is: a renamed or deleted check fails here, before CI.
describe("guards of the pitfalls", () => {
  for (const g of guards) {
    it(`${g.pitfall} (${g.layer})`, () => {
      if (g.layer === "e2e") {
        expect(e2e, `suite ${g.suite}`).toContain(`def suite_${g.suite}(`);
        expect(e2e, `check ${g.check}`).toContain(g.check!);
      } else {
        expect(existsSync(g.file!), `file ${g.file}`).toBe(true);
        expect(readFileSync(g.file!, "utf8"), `title ${g.title}`).toContain(g.title!);
      }
    });
  }
});
