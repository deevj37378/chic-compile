/**
 * Everything the visitor owns lives in this browser (IndexedDB), never on a server:
 * garments, their own photos, try-on results, saved looks, the week plan, style memory.
 * Subscribers are told whenever something changes, so the 3D rooms and panels stay in step.
 */
import type { Garment } from "./types";

const DB = "chic-compile";
const VERSION = 2;
export const STORES = ["garments", "people", "tryons", "looks", "plans", "memory", "jobs", "meta"] as const;
export type Store = (typeof STORES)[number];

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (opening) return opening;
  opening = new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("This browser cannot store data (IndexedDB is unavailable)."));
    const req = indexedDB.open(DB, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of STORES) {
        if (db.objectStoreNames.contains(s)) continue;
        if (s === "meta") db.createObjectStore(s);
        else if (s === "plans") db.createObjectStore(s, { keyPath: "date" });
        else if (s === "tryons") db.createObjectStore(s, { keyPath: "key" });
        else db.createObjectStore(s, { keyPath: "id" });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    req.onerror = () => reject(req.error ?? new Error("Could not open browser storage"));
    req.onblocked = () => reject(new Error("Close other tabs of this site, then reload: browser storage is being upgraded."));
  });
  opening.catch(() => (opening = null));
  return opening;
}

export function tx<T>(store: Store, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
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

/* ---------------------------------- events --------------------------------- */
type Listener = (store: Store) => void;
const listeners = new Set<Listener>();
let channel: BroadcastChannel | null = null;
if (typeof window !== "undefined" && "BroadcastChannel" in window) {
  channel = new BroadcastChannel("chic-store");
  channel.onmessage = (e) => listeners.forEach((l) => l(e.data as Store));
}
export function onStoreChange(l: Listener) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}
export function changed(store: Store) {
  listeners.forEach((l) => l(store));
  try {
    channel?.postMessage(store);
  } catch {}
}
/** Closet-only listener (kept for the rail and panels). */
export function onClosetChange(l: () => void) {
  return onStoreChange((s) => s === "garments" && l());
}

/* ---------------------------------- generic -------------------------------- */
export const all = <T,>(store: Store) => tx<T[]>(store, "readonly", (s) => s.getAll());
export const one = <T,>(store: Store, key: IDBValidKey) => tx<T | undefined>(store, "readonly", (s) => s.get(key));
export async function put<T>(store: Store, value: T, key?: IDBValidKey) {
  await tx(store, "readwrite", (s) => (key === undefined ? s.put(value) : s.put(value, key)));
  changed(store);
}
export async function putMany<T>(store: Store, values: T[]) {
  await tx(store, "readwrite", (s) => {
    for (const v of values) s.put(v);
  });
  changed(store);
}
export async function del(store: Store, key: IDBValidKey) {
  await tx(store, "readwrite", (s) => s.delete(key));
  changed(store);
}
export async function patch<T extends object>(store: Store, key: IDBValidKey, p: Partial<T>) {
  const cur = await one<T>(store, key);
  if (!cur) return;
  await put(store, { ...cur, ...p });
}

/* ---------------------------------- garments -------------------------------- */
export async function listGarments(): Promise<Garment[]> {
  const list = await all<Garment>("garments");
  return list.sort((a, b) => a.createdAt - b.createdAt);
}
export const saveGarments = (items: Garment[]) => putMany("garments", items);
export const updateGarment = (id: string, p: Partial<Omit<Garment, "id">>) => patch<Garment>("garments", id, p);
export const deleteGarment = (id: string) => del("garments", id);

/* ---------------------------------- meta ----------------------------------- */
export const getMeta = <T,>(key: string) => one<T>("meta", key).catch(() => undefined);
export const setMeta = <T,>(key: string, value: T) => put("meta", value, key);

/** Consent to send clothes photos to Google for tagging. Versioned, so a changed notice asks again. */
export const CONSENT_VERSION = 1;
export async function getConsent(): Promise<{ version: number; at: number } | null> {
  const c = await getMeta<{ version: number; at: number }>("tagging-consent");
  return c && c.version === CONSENT_VERSION ? c : null;
}
export async function setConsent() {
  await setMeta("tagging-consent", { version: CONSENT_VERSION, at: Date.now() });
}

/* ------------------------------ everything -------------------------------- */
/** Delete every store's contents (the "delete everything" button). */
export async function wipeAll() {
  for (const s of STORES) await tx(s, "readwrite", (st) => st.clear());
  STORES.forEach(changed);
}
