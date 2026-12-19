// The design toolkit page (design.html): shows the tokens of styles.css live, with their
// contrast, in light and dark. It reads the tokens from the stylesheet, so it never goes stale.
import { fillIcons, h } from "./view/dom";

/** Text pairs the app uses, with the WCAG contrast each needs (4.5 body text, 3 bold labels on filled buttons). */
const PAIRS: [text: string, background: string, need: number, example: string][] = [
  ["--ink", "--paper", 4.5, "Text on the page"],
  ["--ink", "--card", 4.5, "Text in rows and cards"],
  ["--muted", "--paper", 4.5, "Hints on the page"],
  ["--muted", "--card", 4.5, "Hints in rows and cards"],
  ["--accent-dark", "--paper", 4.5, "Warnings and links"],
  ["--accent-dark", "--card", 4.5, "Warnings in rows"],
  ["--on-accent", "--accent", 3, "Primary button (bold)"],
  ["--warn-ink", "--warn-bg", 4.5, "Trip check chip"],
  ["--stage-muted", "--stage-bar", 4.5, "Player time and status"],
  ["--on-map", "--scrim-strong", 4.5, "Labels on the map"],
];

// Icons of the sample buttons (data-icon), as in the app.
fillIcons();

const root = document.documentElement;
const token = (name: string) => getComputedStyle(root).getPropertyValue(name).trim();

/** The custom properties declared on :root, in stylesheet order. */
function tokenNames(): string[] {
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch { continue; }
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSStyleRule && rule.selectorText === ":root") {
        return Array.from(rule.style).filter((name) => name.startsWith("--"));
      }
    }
  }
  return [];
}

/** A colour as sRGB 0..1 (and alpha), via a 1×1 canvas, so any CSS colour syntax works. */
const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
function rgba(color: string): [number, number, number, number] {
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = "#000"; probe.fillStyle = color;
  probe.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
  return [r / 255, g / 255, b / 255, a / 255];
}
const luminance = ([r, g, b]: number[]) => {
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};
/** WCAG contrast of a text colour on a background (a see-through background is laid on the page colour). */
export function contrast(text: string, background: string): number {
  const page = rgba(token("--paper"));
  const [br, bg, bb, ba] = rgba(background);
  const under = page.slice(0, 3);
  const back = [br, bg, bb].map((c, i) => c * ba + under[i] * (1 - ba));
  const [l1, l2] = [luminance(rgba(text)), luminance(back)].sort((a, b) => b - a);
  return (l1 + 0.05) / (l2 + 0.05);
}

function render() {
  const names = tokenNames();
  const isColour = (name: string) => !/^--(text|radius|border|shadow|quick|settle|font|mono|emoji)/.test(name);

  document.querySelector("#ds-colours")!.replaceChildren(...names.filter(isColour).map((name) =>
    h("div", { class: "ds-swatch" },
      h("span", { class: "ds-chip", style: `background: var(${name})` }),
      h("span", {}, h("span", { class: "ds-name" }, name), h("br"), h("span", { class: "ds-value" }, token(name))))));

  document.querySelector("#ds-contrast")!.replaceChildren(...PAIRS.map(([text, background, need, example]) => {
    const ratio = contrast(token(text), token(background));
    return h("div", { class: "ds-pair", style: `color: var(${text}); background: var(${background})`, "data-pair": `${text} on ${background}`, "data-ratio": ratio.toFixed(2), "data-need": String(need) },
      h("span", {}, example, h("br"), h("small", { style: "font-weight: 500" }, `${text} on ${background}`)),
      h("span", { class: `ds-ratio${ratio < need ? " is-low" : ""}` }, `${ratio.toFixed(1)}:1`));
  }));

  document.querySelector("#ds-type")!.replaceChildren(...names.filter((n) => n.startsWith("--text-")).map((name) =>
    h("div", { class: "ds-type" },
      h("span", { class: "ds-name" }, `${name} · ${token(name)}`),
      h("span", { style: `font-size: var(${name}); font-weight: 700` }, "Berlin → Prague 7.5 s"))));

  document.querySelector("#ds-radii")!.replaceChildren(...names.filter((n) => n.startsWith("--radius")).map((name) =>
    h("div", { class: "ds-box", style: `border-radius: var(${name})` }, `${name} · ${token(name)}`)));

  document.querySelector("#ds-shadows")!.replaceChildren(...names.filter((n) => n.startsWith("--shadow")).map((name) =>
    h("div", { class: "ds-box", style: `box-shadow: var(${name}); border-color: var(--line)` }, name)));
}

// Appearance: like the app's ⋯ menu, but not remembered.
for (const input of Array.from(document.querySelectorAll<HTMLInputElement>('input[name="ds-theme"]'))) {
  input.addEventListener("change", () => {
    if (input.value === "system") delete root.dataset.theme;
    else root.dataset.theme = input.value;
    render();
  });
}
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", render);
render();
