// A small IndexedDB and Web Locks for the tests of the autosave and the versions: the test decides when a write is on disk, and what fails.

type Value = { id: string; value: string };

export class FakeIndexedDB {
  /** What is on disk: it outlives a "reload" of the modules. */
  disk = new Map<string, Value>();
  /** The versions of trips, in a database of their own. */
  versions = new Map<number, any>();
  private lastVersion = 0;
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

  open(name?: string) {
    const request: any = { result: undefined, error: null };
    if (this.opening === "never") return request;
    void Promise.resolve().then(() => {
      if (this.opening === "error") { request.error = new Error("no storage"); return request.onerror?.(); }
      request.result = { createObjectStore() {}, close() {}, transaction: (_: string, mode: string) => name === "waypoint-slop" ? this.onVersions(mode) : this.transaction(mode) };
      this.connections.push(request.result);
      request.onupgradeneeded?.();
      request.onsuccess?.();
    });
    return request;
  }

  private transaction(mode: string) {
    return this.begin(mode, (ask, changes) => ({
      put: (value: Value) => ask(() => { this.writes.push(value.value); changes.push(() => this.disk.set(value.id, structuredClone(value))); }),
      get: (id: string) => ask(() => this.disk.get(id)),
      getAllKeys: () => ask(() => [...this.disk.keys()]),
      delete: (id: string) => ask(() => { changes.push(() => this.disk.delete(id)); }),
    }));
  }

  private onVersions(mode: string) {
    return this.begin(mode, (ask, changes, again) => ({
      put: (value: any) => ask(() => {
        const id = value.id ?? (this.lastVersion += 1);
        changes.push(() => this.versions.set(id, { ...structuredClone(value), id }));
        return id;
      }),
      get: (id: number) => ask(() => this.versions.get(id)),
      delete: (id: number) => ask(() => { changes.push(() => this.versions.delete(id)); }),
      openCursor: () => {
        const all = [...this.versions.values()];
        let at = 0;
        const step = (): unknown => (at < all.length ? { value: structuredClone(all[at]), continue: () => { at += 1; again(request, step); } } : null);
        const request = ask(step);
        return request;
      },
    }));
  }

  private begin(mode: string, methods: (ask: (answer: () => unknown) => any, changes: (() => void)[], again: (request: any, answer: () => unknown) => void) => object) {
    const changes: (() => void)[] = [];
    const steps: (() => void)[] = [];
    const again = (request: any, answer: () => unknown) => { steps.push(() => { request.result = answer(); request.onsuccess?.(); }); };
    const ask = (answer: () => unknown) => { const request: any = {}; again(request, answer); return request; };
    const store = methods(ask, changes, again);
    const transaction: any = { error: null, objectStore: () => store, abort: () => { changes.length = 0; } };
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
