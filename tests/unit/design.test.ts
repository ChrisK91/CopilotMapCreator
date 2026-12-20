import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The stylesheet keeps to its tokens (DESIGN.md). Formerly a browser suite; it only reads files.
const root = new URL("../../", import.meta.url).pathname;
const read = (name: string) => readFileSync(join(root, name), "utf8");
const css = read("styles.css");
const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? walk(join(dir, name)) : name.endsWith(".ts") ? [join(dir, name)] : []));

describe("design tokens", () => {
  it("colours and font sizes outside the token block are tokens", () => {
    const rest = css.slice(css.indexOf("* { box-sizing: border-box; }"));
    const raw = [...rest.matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|font-size: [0-9.]+px|font: [0-9]{3} [0-9.]+px/g)].map((m) => m[0]);
    expect(raw.slice(0, 5)).toEqual([]);
  });

  it("the two dark blocks are the same", () => {
    const blocks = [...css.matchAll(/(?:prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme="light"\]\)|:root\[data-theme="dark"\]) \{([^}]*)\}/g)].map((m) => m[1].trim().split("\n").map((l) => l.trim()).sort());
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toEqual(blocks[1]);
  });

  it("every token used is defined", () => {
    const sources = [css, ...walk(join(root, "src")).map((f) => readFileSync(f, "utf8")), read("index.html"), read("design.html")];
    const defined = new Set<string>();
    const used = new Set<string>();
    for (const text of sources) {
      for (const m of text.matchAll(/(--[a-z0-9-]+)\s*:/g)) defined.add(m[1]);
      for (const m of text.matchAll(/setProperty\(\s*["'`](--[a-z0-9-]+)/g)) defined.add(m[1]);
      for (const m of text.matchAll(/var\((--[a-z0-9-]+)\)/g)) used.add(m[1]);
    }
    expect([...used].filter((token) => !defined.has(token)).sort()).toEqual([]);
  });
});
