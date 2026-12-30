// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { isLink, linkName, loadPicture, MAX_PICTURE_BYTES, pictureUrl } from "../../../src/services/pictureLink";

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

const URL_ = "https://example.com/lake.jpg";
const answer = (body: BodyInit | ReadableStream | null, type?: string, init: ResponseInit = {}) => {
  const fetch = vi.fn(async (_url: string, _options: RequestInit) => new Response(body as BodyInit, { headers: type ? { "content-type": type } : {}, ...init }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
};

it("links are loaded over https only, without a name or password; data: only with a picture", () => {
  expect(pictureUrl(" http://example.com/a.jpg ")).toBe("https://example.com/a.jpg");
  expect(pictureUrl("example.com/a.jpg")).toBe("https://example.com/a.jpg");
  expect(pictureUrl("data:image/png;base64,AAAA")).toBe("data:image/png;base64,AAAA");
  for (const bad of ["", "lake", "ftp://example.com/a.jpg", "file:///a.jpg", "javascript:alert(1)", "blob:https://example.com/1", "https://me:secret@example.com/a.jpg", "https://me@example.com/a.jpg", "data:text/html,x", "data:image/svg+xml,<svg/>"]) {
    expect(() => pictureUrl(bad), bad).toThrow();
  }
  expect([URL_, "http://a.b/c", "a lake", "https://a.b c", "data:image/png,x"].map(isLink)).toEqual([true, true, false, false, false]);
  expect([URL_, "https://example.com/"].map(linkName)).toEqual(["lake.jpg", "example.com"]);
});

it("the site gets no cookies and no referrer; a picture without a type is tried", async () => {
  const fetch = answer(new Uint8Array([1, 2, 3]));
  expect((await loadPicture(URL_)).size).toBe(3);
  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[0][0]).toBe(URL_);
  expect(fetch.mock.calls[0][1]).toMatchObject({ mode: "cors", credentials: "omit", referrerPolicy: "no-referrer" });
});

it("pages, drawings and errors are named", async () => {
  answer("<html>", "text/html; charset=utf-8");
  await expect(loadPicture(URL_)).rejects.toThrow("This link is to a page, not a picture.");
  answer("<svg/>", "image/svg+xml");
  await expect(loadPicture(URL_)).rejects.toThrow("SVG");
  answer("", "image/png", { status: 404 });
  await expect(loadPicture(URL_)).rejects.toThrow("error 404");
  vi.stubGlobal("fetch", async () => { throw new TypeError("Failed to fetch"); });
  await expect(loadPicture(URL_)).rejects.toThrow("The site may not allow it, or the link is to a page. Copy the picture and paste it.");
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  await expect(loadPicture(URL_)).rejects.toThrow("You are offline");
});

it("a stream that doesn't say how long it is stops over 15 MB", async () => {
  let sent = 0;
  const cancel = vi.fn();
  const piece = new Uint8Array(1024 * 1024);
  const fetch = answer(new ReadableStream({ pull(controller) { sent += piece.length; controller.enqueue(piece); }, cancel }), "image/png");
  await expect(loadPicture(URL_)).rejects.toThrow("over 15 MB");
  expect(sent).toBeLessThan(MAX_PICTURE_BYTES + 4 * piece.length);
  expect(fetch.mock.calls[0][1].signal!.aborted, "the rest isn't loaded").toBe(true);
});

it("a picture that says it is over 15 MB isn't loaded at all", async () => {
  answer(new Uint8Array(3), "image/png", { headers: { "content-type": "image/png", "content-length": String(MAX_PICTURE_BYTES + 1) } });
  await expect(loadPicture(URL_)).rejects.toThrow("over 15 MB");
});

it("gives up after 20 s, and at once when it is cancelled", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", (_: string, { signal }: RequestInit) => new Promise((_resolve, reject) => {
    const stop = () => reject(new DOMException("stopped", "AbortError"));
    if (signal!.aborted) stop();
    signal!.addEventListener("abort", stop);
  }));
  const slow = expect(loadPicture(URL_)).rejects.toThrow("took too long");
  await vi.advanceTimersByTimeAsync(20_000);
  await slow;
  const cancel = new AbortController();
  const cancelled = expect(loadPicture(URL_, cancel.signal)).rejects.toThrow("stopped");
  cancel.abort();
  await cancelled;
});
