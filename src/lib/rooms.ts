/**
 * The baked rooms' files by content hash (public/rooms/manifest.json, never cached). Hashed
 * files are cached for a year: a new bake gets new names, so old and new never mix.
 */
export interface RoomsManifest {
  files: Record<string, string>;
  meta: { groundOpen?: number };
  props: unknown[];
}

let p: Promise<RoomsManifest> | null = null;
export function roomsManifest() {
  p ??= fetch("/rooms/manifest.json", { cache: "no-store" }).then((r) => {
    if (!r.ok) throw new Error("rooms manifest " + r.status);
    return r.json() as Promise<RoomsManifest>;
  });
  p.catch(() => (p = null));
  return p;
}

/** URL of a room file, e.g. roomUrl(m, "atelier.glb"). */
export function roomUrl(m: RoomsManifest, file: string) {
  const h = m.files[file];
  if (!h) throw new Error(`room file missing from the manifest: ${file}`);
  return `/rooms/${h}`;
}
