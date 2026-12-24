/** Deleting with a way back: the record is kept in memory for a short while and can be put back. */
import { del, one, put, type Store } from "./closet/db";

export interface UndoNotice {
  id: number;
  text: string;
  undo: () => Promise<void>;
}
let seq = 0;
const listeners = new Set<(n: UndoNotice | null) => void>();
let current: UndoNotice | null = null;

export function onUndo(fn: (n: UndoNotice | null) => void) {
  listeners.add(fn);
  fn(current);
  return () => void listeners.delete(fn);
}
export function clearUndo() {
  current = null;
  listeners.forEach((f) => f(null));
}

/** Delete one record and offer "Undo" (it is restored exactly as it was). */
export async function removeWithUndo(store: Store, id: string, label: string) {
  const before = await one<unknown>(store, id);
  await del(store, id);
  if (before === undefined) return;
  current = {
    id: ++seq,
    text: `Deleted ${label}.`,
    undo: async () => {
      await put(store, before);
      clearUndo();
    },
  };
  listeners.forEach((f) => f(current));
}
