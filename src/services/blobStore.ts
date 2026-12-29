import type { LatLng, Project } from "../model/types";

// Pictures and GPX tracks kept once: in memory for the undo steps, and in this browser's IndexedDB for the
// autosave (localStorage holds about 5 MB). A packed project has "blob:<id>" where a picture or track was.
//
// The rule that keeps work safe: a reference goes to localStorage only once the value is on disk (`isDurable`,
// after its transaction's `complete`). Until then, and wherever IndexedDB fails, the value itself is saved.

const DB = "waypoint-slop-blobs";
const STORE = "blobs";
const LOCK = "waypoint-slop-blobs";
const PREFIX = "blob:";
/** A database that hasn't answered after this long counts as unreadable. */
const TIMEOUT_MS = 6000;

interface Entry { id: string; value: string }

// A picture is its data URL, a track its JSON.
const values = new Map<string, string>();
const ids = new Map<string, string>();
const durable = new Set<string>();
/** Tracks already turned into text. They are never edited in place: a changed track is a new list. */
const trackIds = new WeakMap<LatLng[], string>();

// (Not `crypto.randomUUID`: it is missing on plain http, as when a phone opens the dev server.)
const newBlobId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");

function idOf(value: string): string {
  let id = ids.get(value);
  if (!id) {
    id = newBlobId();
    ids.set(value, id);
    values.set(id, value);
  }
  return id;
}

/** A copy of the project (or of a file's data, unchecked) with every picture and track passed through `picture` and `track`; null takes it out. */
function mapBlobs(data: any, picture: (value: string) => string | null, track: (value: unknown) => unknown): any {
  const each = (items: unknown, change: (item: any) => any) => (Array.isArray(items) ? items.map((item) => (item && typeof item === "object" ? change(item) : item)) : items);
  const one = (value: unknown) => (typeof value === "string" ? picture(value) : value);
  const own = (item: any) => ("image" in item ? { ...item, image: one(item.image) } : item);
  return {
    ...data,
    stops: each(data.stops, (stop) => ({ ...own(stop), ...(Array.isArray(stop.photos) ? { photos: stop.photos.map(one).filter((photo: unknown) => photo !== null) } : {}) })),
    teams: each(data.teams, (team) => ({ ...own(team), legs: each(team.legs, (leg) => (leg.track ? { ...leg, track: track(leg.track) } : leg)) })),
    pictures: each(data.pictures, own),
  };
}

/** The project with references for its pictures and tracks. Shares everything else with it: copy or write it out before the next edit. */
export function pack(project: Project): Project {
  return mapBlobs(project, (picture) => PREFIX + idOf(picture), (value) => {
    const track = value as LatLng[];
    let id = trackIds.get(track);
    if (!id) trackIds.set(track, id = idOf(JSON.stringify(track)));
    return PREFIX + id;
  });
}

const refOf = (value: unknown) => (typeof value === "string" && value.startsWith(PREFIX) ? value.slice(PREFIX.length) : null);

/** The ids of all pictures and tracks a packed project refers to. */
export function references(data: any): Set<string> {
  const found = new Set<string>();
  const note = (value: unknown) => { const id = refOf(value); if (id) found.add(id); return value as string; };
  mapBlobs(data, note, note);
  return found;
}

/** Puts the values back, of all references or only of those `which` picks. A lost picture or track is taken out and counted. */
export function unpack(data: any, which: (id: string) => boolean = () => true): { data: any; photos: number; tracks: number } {
  const lost = { photos: 0, tracks: 0 };
  const full = mapBlobs(data, (picture) => {
    const id = refOf(picture);
    if (!id || !which(id)) return picture;
    const value = values.get(id);
    if (value === undefined) lost.photos += 1;
    return value ?? null;
  }, (track) => {
    const id = refOf(track);
    if (!id || !which(id)) return track;
    try {
      const value = JSON.parse(values.get(id)!);
      if (Array.isArray(value)) return value;
    } catch { /* gone or broken */ }
    lost.tracks += 1;
    return null;
  });
  return { data: full, ...lost };
}

/** The ids in the text of a save, also one too damaged to be read. */
export const idsIn = (text: string) => new Set(Array.from(text.matchAll(/"blob:([0-9a-f]{32})"/g), (match) => match[1]));

/** The text with the loaded values in place of their references, and how many weren't there. */
export function fillIn(text: string): { text: string; lost: number } {
  const lost = new Set<string>();
  const full = text.replace(/"blob:([0-9a-f]{32})"/g, (_, id: string) => {
    const value = values.get(id);
    if (value === undefined) lost.add(id);
    // (A track is JSON already.)
    return value === undefined ? "null" : value.startsWith("[") ? value : JSON.stringify(value);
  });
  return { text: full, lost: lost.size };
}

/** The value is on disk: a reference to it can be saved. */
export const isDurable = (id: string) => durable.has(id);

// ---- IndexedDB ---------------------------------------------------------------

/** Goes up when the database is lost: what was written or read before that doesn't count as kept. */
let era = 0;
let whenLost = () => {};
/** `handler` runs when the stored values are lost while the app is open: a save with references is no good any more. */
export const onBlobsLost = (handler: () => void) => { whenLost = handler; };

let opening: Promise<IDBDatabase> | null = null;

function within<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("The browser's storage doesn't answer.")), TIMEOUT_MS); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

function openDb(): Promise<IDBDatabase> {
  if (opening) return opening;
  const mine: Promise<IDBDatabase> = within(new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
    request.onerror = () => reject(request.error ?? new Error("No storage."));
    request.onsuccess = () => {
      const db = request.result;
      // Deleted or closed from outside (site data cleared): nothing counts as kept any more, and is written again.
      const gone = () => {
        if (opening !== mine) return;
        opening = null;
        era += 1;
        durable.clear();
        writing.clear();
        whenLost();
      };
      db.onclose = gone;
      db.onversionchange = () => { db.close(); gone(); };
      resolve(db);
    };
  }));
  opening = mine;
  mine.catch(() => { if (opening === mine) opening = null; });
  return mine;
}

/** Runs `work` in one transaction; resolves once it is complete. */
async function transact(mode: IDBTransactionMode, work: (store: IDBObjectStore) => void): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      // Strict: "complete" means written to disk, not just handed to the system.
      const transaction = db.transaction(STORE, mode, { durability: "strict" });
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error ?? new Error("Not stored."));
      work(transaction.objectStore(STORE));
    });
  } catch (error) {
    // The connection itself may be broken (iPhones drop it in the background): the next try opens a new one.
    opening = null;
    db.close();
    throw error;
  }
}

const writing = new Map<string, Promise<boolean>>();

/** Writes these values to IndexedDB; true once all of them are safely there (and only then `isDurable`). */
export async function persist(wanted: string[]): Promise<boolean> {
  const fresh = wanted.filter((id) => !durable.has(id) && !writing.has(id));
  if (fresh.length) {
    const began = era;
    const write = (async (): Promise<boolean> => {
      try {
        await within(held); // another tab may be cleaning up
        await transact("readwrite", (store) => { for (const id of fresh) store.put({ id, value: values.get(id)! } satisfies Entry); });
        if (began !== era) return await persist(fresh); // into a database that is gone since
        for (const id of fresh) durable.add(id);
        return true;
      } catch {
        if (began !== era) return persist(fresh);
        return false; // private mode, no space, …: the values stay in the save itself
      } finally {
        if (began === era) for (const id of fresh) writing.delete(id);
      }
    })();
    for (const id of fresh) writing.set(id, write);
  }
  return (await Promise.all(wanted.map((id) => writing.get(id) ?? durable.has(id)))).every(Boolean);
}

/** Reads values into memory. Rejects when the storage can't be read or doesn't answer; values that aren't there are left out (`unpack` counts them). */
export function load(wanted: Iterable<string>): Promise<void> {
  return within((async () => {
    await held;
    const found: Entry[] = [];
    const began = era;
    await transact("readonly", (store) => {
      for (const id of wanted) {
        const request = store.get(id);
        request.onsuccess = () => { if (typeof request.result?.value === "string") found.push(request.result as Entry); };
      }
    });
    for (const { id, value } of found) {
      values.set(id, value);
      ids.set(value, id);
      if (began === era) durable.add(id);
    }
  })());
}

// ---- Several tabs ------------------------------------------------------------

/** Resolves once this tab has its share of the lock: from then on no other tab removes values. */
let held: Promise<void> = Promise.resolve();

/**
 * Takes this tab's shared lock, which it keeps until it closes. Before that, if no other tab is open, removes the
 * values nothing refers to: `kept` says which ones are needed, or null when that isn't known (then nothing goes).
 */
export function claimBlobs(kept: () => Set<string> | null) {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (!locks) return;
  held = (async () => {
    let over = false;
    try {
      await locks.request(LOCK, { ifAvailable: true }, async (lock) => { if (lock) await within(cleanUp(kept, () => over)); });
    } catch { /* another time */ }
    over = true;
    await new Promise<void>((resolve) => {
      locks.request(LOCK, { mode: "shared" }, () => { resolve(); return new Promise<never>(() => {}); }).catch(() => resolve());
    });
  })();
}

/** (`over`: the lock is given back already, because the storage took too long to answer.) */
async function cleanUp(kept: () => Set<string> | null, over: () => boolean) {
  if (!kept()) return;
  await openDb();
  const needed = kept();
  if (!needed || over()) return;
  await transact("readwrite", (store) => {
    const all = store.getAllKeys();
    all.onsuccess = () => { for (const id of all.result as string[]) if (!needed.has(id)) store.delete(id); };
  });
}
