/** Export and import everything in this browser as one JSON file (images included). */
import { STORES, tx, changed, type Store } from "./closet/db";

type Enc = { __blob: true; type: string; data: string };

async function enc(v: unknown): Promise<unknown> {
  if (v instanceof Blob) {
    const buf = new Uint8Array(await v.arrayBuffer());
    let s = "";
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return { __blob: true, type: v.type, data: btoa(s) } satisfies Enc;
  }
  if (Array.isArray(v)) return Promise.all(v.map(enc));
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = await enc(x);
    return out;
  }
  return v;
}

function dec(v: unknown): unknown {
  if (v && typeof v === "object" && (v as Enc).__blob) {
    const e = v as Enc;
    const bin = atob(e.data);
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return new Blob([u], { type: e.type });
  }
  if (Array.isArray(v)) return v.map(dec);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, dec(x)]));
  return v;
}

export async function exportAll(): Promise<Blob> {
  const out: Record<string, unknown> = { app: "chic-compile", version: 2, exportedAt: new Date().toISOString() };
  for (const s of STORES) {
    if (s === "meta") {
      const keys = await tx<IDBValidKey[]>(s, "readonly", (st) => st.getAllKeys());
      const vals = await tx<unknown[]>(s, "readonly", (st) => st.getAll());
      // upload references expire within a day: not worth keeping
      out.meta = (await enc(keys.map((k, i) => [k, vals[i]]))) as unknown;
      (out.meta as [string, unknown][]) = (out.meta as [string, unknown][]).filter(([k]) => !String(k).startsWith("ref:"));
    } else out[s] = await enc(await tx<unknown[]>(s, "readonly", (st) => st.getAll()));
  }
  return new Blob([JSON.stringify(out)], { type: "application/json" });
}

export async function importAll(file: Blob): Promise<number> {
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(await file.text());
  } catch {
    throw new Error("That file is not a Chic Compile export.");
  }
  if (j.app !== "chic-compile") throw new Error("That file is not a Chic Compile export.");
  let n = 0;
  for (const s of STORES) {
    const rows = j[s];
    if (!Array.isArray(rows)) continue;
    if (s === "meta") {
      await tx(s as Store, "readwrite", (st) => {
        for (const [k, v] of rows as [IDBValidKey, unknown][]) st.put(dec(v), k);
      });
    } else {
      await tx(s as Store, "readwrite", (st) => {
        for (const r of rows) st.put(dec(r));
      });
      n += rows.length;
    }
    changed(s as Store);
  }
  return n;
}
