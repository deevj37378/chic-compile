"use client";

import { useEffect, useState } from "react";
import { one } from "@/lib/closet/db";
import type { Garment } from "@/lib/closet/types";
import { useBlobUrl } from "./ui/useBlobUrl";

/** Small photos of the pieces in a suggested outfit, so a card shows the clothes, not only names. */
export function GarmentThumbs({ ids, names }: { ids: string[]; names: Record<string, string> }) {
  return (
    <ul className="option-thumbs" aria-label="Pieces">
      {ids.map((id) => (
        <Thumb key={id} id={id} name={names[id] ?? ""} />
      ))}
    </ul>
  );
}

function Thumb({ id, name }: { id: string; name: string }) {
  const [g, setG] = useState<Garment | null>(null);
  useEffect(() => {
    let live = true;
    one<Garment>("garments", id)
      .then((x) => live && setG(x ?? null))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [id]);
  const url = useBlobUrl(g?.image);
  return (
    <li title={name}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {url ? <img src={url} alt={name} loading="lazy" /> : <span className="thumb-empty" aria-hidden="true" />}
    </li>
  );
}
