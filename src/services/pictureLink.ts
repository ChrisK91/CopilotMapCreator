// A picture from a link the person gives, for a stop. It is asked for only when they press "Add", straight from the
// site (no proxy), without cookies or where it is asked from; the site still sees the IP address and the app's address.

/** Pictures from links and files are read up to this size. */
export const MAX_PICTURE_BYTES = 15 * 1024 * 1024;
const TIMEOUT_MS = 20_000;

const PASTE_IT = "Copy the picture and paste it.";
const SVG = `This is an SVG drawing, which can't be added. ${PASTE_IT}`;

/** Whether a copied or dragged text can be put into the link field. */
export const isLink = (text: string) => /^https?:\/\/\S+$/i.test(text.trim());

/** The address to load, https only; throws with the reason why a link can't be used. */
export function pictureUrl(text: string): string {
  const typed = text.trim();
  if (!typed) throw new Error("Put the link to a picture in first.");
  if (/^data:/i.test(typed)) {
    if (/^data:image\/svg/i.test(typed)) throw new Error(SVG);
    if (/^data:image\//i.test(typed)) return typed;
    throw new Error("This link isn't to a picture.");
  }
  let url: URL;
  try {
    // "example.com/lake.jpg", as some browsers show an address.
    url = new URL(/^[\w-]+(\.[\w-]+)+(\/|$)/.test(typed) ? `https://${typed}` : typed);
  } catch {
    throw new Error("This isn't a link. It should start with https://.");
  }
  if (url.protocol === "http:") url.protocol = "https:";
  if (url.protocol !== "https:") throw new Error("Only links that start with https:// work here.");
  if (url.username || url.password) throw new Error("Links with a user name or a password in them aren't loaded.");
  return url.href;
}

/** What to call the picture of a link in a message: its file's name, or the site. */
export function linkName(url: string): string {
  if (/^data:/i.test(url)) return "The picture in the link";
  const { hostname, pathname } = new URL(url);
  return pathname.split("/").pop()?.slice(0, 60) || hostname;
}

/** Loads the picture at `url` (from `pictureUrl`). Throws with what to say; `signal` stops it. */
export async function loadPicture(url: string, signal?: AbortSignal): Promise<Blob> {
  const stop = new AbortController();
  const cancel = () => stop.abort();
  signal?.addEventListener("abort", cancel);
  if (signal?.aborted) cancel();
  let late = false;
  const timer = setTimeout(() => { late = true; cancel(); }, TIMEOUT_MS);
  try {
    const response = await fetch(url, { mode: "cors", credentials: "omit", referrerPolicy: "no-referrer", signal: stop.signal });
    if (!response.ok) throw new Error(`The site doesn't have this picture for the app (error ${response.status}). ${PASTE_IT}`);
    const type = response.headers.get("content-type") ?? "";
    if (/^\s*(text\/html|application\/xhtml)/i.test(type)) throw new Error(`This link is to a page, not a picture. ${PASTE_IT}`);
    if (/^\s*image\/svg/i.test(type)) throw new Error(SVG);
    const tooBig = () => new Error(`This picture is over ${MAX_PICTURE_BYTES / 1024 / 1024} MB.`);
    if (Number(response.headers.get("content-length")) > MAX_PICTURE_BYTES) throw tooBig();
    // Counted as it comes: a site may not say how much it sends.
    const parts: BlobPart[] = [];
    let size = 0;
    const reader = response.body!.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return new Blob(parts, { type });
      size += value.length;
      if (size > MAX_PICTURE_BYTES) throw tooBig();
      parts.push(value);
    }
  } catch (error) {
    if (late) throw new Error("This picture took too long to load. Try again, or copy the picture and paste it.");
    if (error instanceof TypeError) {
      throw new Error(navigator.onLine === false
        ? "You are offline, so the picture couldn't be loaded."
        : `This picture couldn't be loaded. The site may not allow it, or the link is to a page. ${PASTE_IT}`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
    // Whatever is still on its way isn't needed.
    cancel();
  }
}
