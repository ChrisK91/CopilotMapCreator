import type { LatLng } from "../model/types";

// Routed legs kept in this browser (IndexedDB), so reopening a trip, reloading the page or
// loading the demo again doesn't ask the community routing servers for the same legs again.
// Only paths are stored, keyed by mode and the two stop positions; nothing leaves the browser.
// Every failure here (private mode, no IndexedDB, a full disk) just means "not cached".

const DB = "waypoint-slop-routes";
const STORE = "legs";
/** Most legs kept; the ones used longest ago go first. */
const MAX_LEGS = 400;
/** Roads and rails change: a leg is routed again after this long. */
const MAX_AGE_MS = 60 * 24 * 3600 * 1000;

interface Entry { key: string; path: LatLng[]; at: number }

let opening: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  opening ??= new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "key" }).createIndex("at", "at");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return opening;
}

/** The stored paths for these keys (undefined where none is kept, or it is too old). */
export async function cachedPaths(keys: string[]): Promise<(LatLng[] | undefined)[]> {
  const db = await openDb();
  if (!db) return keys.map(() => undefined);
  try {
    const store = db.transaction(STORE, "readonly").objectStore(STORE);
    const found = await Promise.all(keys.map((key) => new Promise<Entry | undefined>((resolve) => {
      const request = store.get(key);
      request.onsuccess = () => resolve(request.result as Entry | undefined);
      request.onerror = () => resolve(undefined);
    })));
    const now = Date.now();
    const fresh = found.map((entry) => (entry && now - entry.at < MAX_AGE_MS && Array.isArray(entry.path) && entry.path.length >= 2 ? entry : undefined));
    // Mark what was used, so the least recently used legs are the ones dropped.
    const used = fresh.filter((entry): entry is Entry => !!entry);
    if (used.length) void write(used.map((entry) => ({ ...entry, at: now })));
    return fresh.map((entry) => entry?.path);
  } catch {
    return keys.map(() => undefined);
  }
}

/** Keeps routed paths, then drops the oldest beyond MAX_LEGS. */
export async function storePaths(paths: { key: string; path: LatLng[] }[]) {
  if (!paths.length) return;
  const now = Date.now();
  await write(paths.map(({ key, path }) => ({ key, path, at: now })));
  await prune();
}

async function write(entries: Entry[]) {
  const db = await openDb();
  if (!db) return;
  try {
    const store = db.transaction(STORE, "readwrite").objectStore(STORE);
    entries.forEach((entry) => store.put(entry));
  } catch {
    // Not kept: the leg is simply routed again next time.
  }
}

async function prune() {
  const db = await openDb();
  if (!db) return;
  try {
    const store = db.transaction(STORE, "readwrite").objectStore(STORE);
    const count = store.count();
    count.onsuccess = () => {
      let extra = count.result - MAX_LEGS;
      if (extra <= 0) return;
      // Oldest first.
      const cursor = store.index("at").openCursor();
      cursor.onsuccess = () => {
        const current = cursor.result;
        if (!current || extra-- <= 0) return;
        current.delete();
        current.continue();
      };
    };
  } catch {
    // Pruning can wait for the next time.
  }
}
