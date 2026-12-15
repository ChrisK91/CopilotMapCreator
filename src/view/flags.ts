import { imagesReady, preloadImages } from "./images";

// Flag emoji look different on every system, and Windows shows them as two letters ("DE"),
// also in videos exported there. A marker that is a single flag is therefore drawn from a
// bundled flag picture (country-flag-icons, MIT), so it looks the same everywhere.
// Each flag is a small file of its own, loaded from this site only when it is used.

const files = import.meta.glob<string>("/node_modules/country-flag-icons/1x1/*.svg", { query: "?url", import: "default" });
const ready = new Map<string, string>();
const pending = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();

/** "🇩🇪" → "DE"; null unless the text is exactly one flag. */
export function flagCode(text: string): string | null {
  const points = [...text.trim()].map((char) => char.codePointAt(0)!);
  if (points.length !== 2 || !points.every((point) => point >= 0x1f1e6 && point <= 0x1f1ff)) return null;
  return String.fromCharCode(...points.map((point) => point - 0x1f1e6 + 65));
}

const fileFor = (code: string) => `/node_modules/country-flag-icons/1x1/${code}.svg`;

/**
 * The picture for a flag marker, or null while it loads (or for anything that isn't a known flag).
 * Loading starts on the first call; `onFlagReady` listeners are told when it is there.
 */
export function flagPicture(text: string): string | null {
  const code = flagCode(text);
  if (!code || !files[fileFor(code)]) return null;
  const url = ready.get(code);
  if (url) return url;
  if (!pending.has(code)) {
    pending.set(code, files[fileFor(code)]().then((loaded) => {
      ready.set(code, loaded);
      preloadImages([loaded]);
      return imagesReady();
    }, () => undefined).then(() => listeners.forEach((listener) => listener())).finally(() => pending.delete(code)));
  }
  return null;
}

/** Resolves once every flag that is loading is there (export waits for this). */
export const flagsReady = () => Promise.all(pending.values()).then(() => undefined);

export function onFlagReady(listener: () => void) {
  listeners.add(listener);
}
