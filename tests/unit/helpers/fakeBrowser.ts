// A small IndexedDB and Web Locks for the autosave's tests: the test decides when a write is on disk, and what fails.

type Value = { id: string; value: string };

export class FakeIndexedDB {
  /** What is on disk: it outlives a "reload" of the modules. */
  disk = new Map<string, Value>();
  /** Values written, in order (also those of writes that failed). */
  writes: string[] = [];
  /** "hold": writes wait for `finish`. "abort": they fail, as when the disk is full. */
  writing: "now" | "hold" | "abort" = "now";
  opening: "now" | "never" | "error" = "now";
  reading: "now" | "error" = "now";
  private connections: any[] = [];

  /** Someone deletes the database while the app is open: writes under way still end, then all is gone. */
  delete() {
    this.connections.splice(0).forEach((db) => db.onversionchange?.());
    this.finish();
    this.disk.clear();
  }

  private held: ((ok: boolean) => void)[] = [];

  /** The writes held so far are on disk now (or fail). */
  finish(ok = true) { this.held.splice(0).forEach((end) => end(ok)); }

  open() {
    const request: any = { result: undefined, error: null };
    if (this.opening === "never") return request;
    void Promise.resolve().then(() => {
      if (this.opening === "error") { request.error = new Error("no storage"); return request.onerror?.(); }
      request.result = { createObjectStore() {}, close() {}, transaction: (_: string, mode: string) => this.transaction(mode) };
      this.connections.push(request.result);
      request.onupgradeneeded?.();
      request.onsuccess?.();
    });
    return request;
  }

  private transaction(mode: string) {
    const changes: (() => void)[] = [];
    const steps: (() => void)[] = [];
    const ask = (answer: () => unknown) => { const request: any = {}; steps.push(() => { request.result = answer(); request.onsuccess?.(); }); return request; };
    const transaction: any = {
      error: null,
      objectStore: () => ({
        put: (value: Value) => ask(() => { this.writes.push(value.value); changes.push(() => this.disk.set(value.id, structuredClone(value))); }),
        get: (id: string) => ask(() => this.disk.get(id)),
        getAllKeys: () => ask(() => [...this.disk.keys()]),
        delete: (id: string) => ask(() => { changes.push(() => this.disk.delete(id)); }),
      }),
    };
    void Promise.resolve().then(() => {
      while (steps.length) steps.shift()!();
      const end = (ok: boolean) => {
        if (!ok) { transaction.error = new Error("aborted"); return transaction.onabort?.(); }
        changes.forEach((change) => change());
        transaction.oncomplete?.();
      };
      if (mode === "readonly") end(this.reading === "now");
      else if (this.writing === "hold" && changes.length) this.held.push(end);
      else end(this.writing === "now");
    });
    return transaction;
  }
}

/** `navigator.locks` with one lock; `others` tabs hold a share of it. */
export const fakeLocks = (others = 0) => ({
  request: async (_: string, options: { ifAvailable?: boolean }, work: (lock: object | null) => unknown) => {
    await Promise.resolve();
    return work(options.ifAvailable && others ? null : {});
  },
});
