/**
 * The closet lives in the browser (IndexedDB), never on a server.
 * Subscribers are told whenever it changes, so the 3D rail and the panel stay in step.
 */
import type { Garment } from "./types";

const DB = "chic-compile";
const VERSION = 1;
const ITEMS = "garments";
const META = "meta";

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (opening) return opening;
  opening = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("This browser cannot store data (IndexedDB is unavailable)."));
    const req = indexedDB.open(DB, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(ITEMS)) db.createObjectStore(ITEMS, { keyPath: "id" });
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Could not open browser storage"));
    req.onblocked = () => reject(new Error("Browser storage is blocked by another tab of this site"));
  });
  opening.catch(() => (opening = null));
  return opening;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const r = fn(t.objectStore(store));
        t.oncomplete = () => resolve(r ? (r.result as T) : (undefined as T));
        t.onerror = () => reject(t.error ?? new Error("Storage error"));
        t.onabort = () => reject(t.error ?? new Error("Storage was aborted (the browser may be out of space)"));
      }),
  );
}

const listeners = new Set<() => void>();
export function onClosetChange(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
const changed = () => {
  listeners.forEach((l) => l());
  try {
    // other tabs
    new BroadcastChannel("chic-closet").postMessage("changed");
  } catch {}
};
if (typeof window !== "undefined" && "BroadcastChannel" in window) {
  new BroadcastChannel("chic-closet").onmessage = () => listeners.forEach((l) => l());
}

export async function listGarments(): Promise<Garment[]> {
  const all = await tx<Garment[]>(ITEMS, "readonly", (s) => s.getAll());
  return all.sort((a, b) => a.createdAt - b.createdAt);
}

export async function saveGarments(items: Garment[]) {
  await tx(ITEMS, "readwrite", (s) => {
    for (const it of items) s.put(it);
  });
  changed();
}

export async function updateGarment(id: string, patch: Partial<Omit<Garment, "id">>) {
  const cur = await tx<Garment | undefined>(ITEMS, "readonly", (s) => s.get(id));
  if (!cur) return;
  await tx(ITEMS, "readwrite", (s) => s.put({ ...cur, ...patch }));
  changed();
}

export async function deleteGarment(id: string) {
  await tx(ITEMS, "readwrite", (s) => s.delete(id));
  changed();
}

/** Consent to send photos to Google for tagging. Versioned, so a changed notice asks again. */
export const CONSENT_VERSION = 1;
export async function getConsent(): Promise<{ version: number; at: number } | null> {
  try {
    const c = await tx<{ version: number; at: number } | undefined>(META, "readonly", (s) => s.get("tagging-consent"));
    return c && c.version === CONSENT_VERSION ? c : null;
  } catch {
    return null;
  }
}
export async function setConsent() {
  await tx(META, "readwrite", (s) => s.put({ version: CONSENT_VERSION, at: Date.now() }, "tagging-consent"));
}
