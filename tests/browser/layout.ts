import type { Locator, Page } from "@playwright/test";

// Layout checks for the creator specs (camera detour rows, steppers, the preview's bar). Each is a function that runs in the page.

/** Each label sits beside its stepper (same line, label left of it). Use as `locator.evaluate(SAME_LINE, labels)`; gives the labels that don't. */
export const SAME_LINE = (root: Element, labels: string[]) => labels.map((name) => {
  const l = Array.from(root.querySelectorAll(".detour-label, .mini-label, .phone-label")).find((e) => e.firstChild && e.firstChild.textContent!.trim() === name);
  if (!l) return name + ": no label";
  const s = l.closest(".detour-field, .phone-row")?.querySelector(".stepper");
  if (!s) return name + ": no stepper beside it";
  const a = l.getBoundingClientRect(), b = s.getBoundingClientRect();
  return (Math.abs(a.top - b.top) <= 6 || Math.abs(a.top + a.height / 2 - b.top - b.height / 2) <= 4) && a.right <= b.left + 1 ? "" : `${name}: ${Math.round(a.top)} vs ${Math.round(b.top)}`;
}).filter(Boolean);

/** Elements that scroll sideways. Use with `locator.evaluateAll`. */
export const FITS = (els: Element[]) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.className + " " + e.scrollWidth + ">" + e.clientWidth);

/** The dock with the video: nothing sticks out of it or the window, Export and (on phones) Close inside ('' when it fits). Use with `page.evaluate`. */
export const PLAYER_BAR_FITS = () => {
  const bar = document.querySelector(".dock")!, r = bar.getBoundingClientRect(), bad: string[] = [];
  if (bar.scrollWidth > bar.clientWidth + 1) bad.push(`bar ${bar.scrollWidth}>${bar.clientWidth}`);
  if (document.documentElement.scrollWidth > innerWidth) bad.push(`page ${document.documentElement.scrollWidth}>${innerWidth}`);
  for (const id of ["export-button", "close-player", "more-exports"]) {
    const b = document.getElementById(id)!.getBoundingClientRect();
    if (!b.width && id === "close-player" && innerWidth > 760) continue;
    if (b.right > r.right + 1 || b.left < r.left - 1 || b.bottom > r.bottom + 1) bad.push(`${id} at ${Math.round(b.left)}..${Math.round(b.right)} of ${Math.round(r.right)}`);
  }
  return bad.join(", ");
};

/** Options whose text is wider than their select's text area (its box less padding and the arrow, 24 px). Use with `locator.evaluateAll`. */
export const SELECT_FITS = (els: Element[]) => (els as HTMLSelectElement[]).flatMap((s) => {
  const cs = getComputedStyle(s), c = document.createElement("canvas").getContext("2d")!;
  c.font = cs.font;
  const room = s.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 24;
  return Array.from(s.options).filter((o) => c.measureText(o.text).width > room).map((o) => `${o.text}: ${Math.round(c.measureText(o.text).width)} > ${Math.round(room)}`);
});

/** How far the unit sits from the right edge of the digits (the number's ink, from its font and alignment). Use with `locator.evaluate`. */
export const UNIT_GAP = (i: HTMLInputElement) => {
  const cs = getComputedStyle(i), c = document.createElement("canvas").getContext("2d")!;
  c.font = cs.font;
  const w = c.measureText(i.value).width, r = i.getBoundingClientRect();
  const left = r.left + parseFloat(cs.borderLeftWidth) + parseFloat(cs.paddingLeft);
  const box = r.width - parseFloat(cs.borderLeftWidth) - parseFloat(cs.borderRightWidth) - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const right = cs.textAlign === "right" || cs.textAlign === "end" ? left + box : cs.textAlign === "center" ? left + (box + w) / 2 : left + w;
  return i.parentElement!.querySelector(".stepper-unit")!.getBoundingClientRect().left - right;
};

/** How far (CSS px, + = lower) the ink inside an element sits from its vertical middle (screenshot rows that differ from the background). */
export async function inkOffset(page: Page, locator: Locator, inset = 3) {
  const png = await locator.screenshot();
  const height = (await locator.boundingBox())!.height;
  return page.evaluate(async ([data, inset, cssHeight]) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const c = new OffscreenCanvas(bmp.width, bmp.height); const g = c.getContext("2d")!; g.drawImage(bmp, 0, 0);
    const d = g.getImageData(0, 0, bmp.width, bmp.height).data, w = bmp.width, h = bmp.height;
    const grey = (x: number, y: number) => { const i = (y * w + x) * 4; return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; };
    const back = grey(inset, inset);
    const rows: number[] = [];
    for (let y = inset; y < h - inset; y++) for (let x = inset; x < w - inset; x++) if (Math.abs(grey(x, y) - back) > 60) { rows.push(y); break; }
    return rows.length ? ((rows[0] + rows[rows.length - 1]) / 2 - (h - 1) / 2) / (h / cssHeight) : 99;
  }, [png.toString("base64"), inset, height] as const);
}
