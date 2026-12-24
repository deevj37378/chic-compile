"use client";

import { useEffect, useId, useState } from "react";
import { listGarments, onClosetChange } from "@/lib/closet/db";
import { TYPE_LABEL, type Garment } from "@/lib/closet/types";
import { combinations, gaps } from "@/lib/outfits/rules";
import { setApp } from "@/lib/app/state";
import { searchShops } from "@/lib/shops/client";
import type { Product } from "@/lib/shops/types";
import { ProductCards } from "./ProductCards";
import { CloseButton, Sheet } from "./ui/Sheet";

/** Real gaps: each candidate is tested against the closet in code; nothing is invented. */
export function BuyPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [closet, setCloset] = useState<Garment[]>([]);
  const [shown, setShown] = useState<number | null>(null);
  const [found, setFound] = useState<Product[] | null>(null);
  const [note, setNote] = useState("");
  const show = async (i: number, q: string, formality: string) => {
    if (shown === i) return setShown(null);
    setShown(i);
    setFound(null);
    setNote("");
    const r = await searchShops({ q, formality });
    setNote(r.error ?? r.message ?? "");
    setFound(r.products);
  };
  const titleId = useId();
  useEffect(() => {
    const load = () => listGarments().then((g) => setCloset(g.filter((x) => !x.wishlist)));
    load();
    return onClosetChange(load);
  }, []);
  if (!open) return null;
  const now = combinations(closet).length;
  const list = closet.length >= 2 ? gaps(closet).slice(0, 6) : [];

  return (
    <Sheet onClose={onClose} labelledBy={titleId}>
      <div className="sheet-head">
        <div>
          <p className="card-index">Shopping, honestly</p>
          <h2 id={titleId}>What to buy next</h2>
        </div>
        <CloseButton onClick={onClose} />
      </div>
      {closet.length < 2 ? (
        <p className="muted">Add a few clothes first. Gaps are measured against what you actually own.</p>
      ) : (
        <>
          <p className="muted small">
            Your available clothes make <strong>{now}</strong> outfits today. Each idea below was tested against your closet with the same rules the stylist uses; the number is how many new outfits it would add. “Real products” shows in-stock pieces from listed shops.
          </p>
          {list.length === 0 ? (
            <p>No single piece adds an outfit right now. Your closet is well balanced.</p>
          ) : (
            <ol className="buy-list">
              {list.map((c, i) => (
                <li key={i}>
                  <span className="swatch" style={{ background: c.colourHex }} aria-hidden="true" />
                  <span className="buy-text">
                    <strong>
                      {c.colour} {TYPE_LABEL[c.type].toLowerCase()}
                    </strong>{" "}
                    <span className="muted">({c.formality})</span>
                    <span className="buy-count">{c.kind === "completes" ? `finishes ${c.unlocks} outfits` : `+${c.unlocks} outfits`}</span>
                  </span>
                  <button className="btn btn-small" aria-expanded={shown === i} onClick={() => show(i, `${c.colour} ${TYPE_LABEL[c.type].toLowerCase()}`, c.formality)}>
                    {shown === i ? "Hide" : "Real products"}
                  </button>
                  {shown === i && (
                    <div className="buy-products">
                      {found === null ? (
                        <p className="small muted" role="status">
                          Looking in the shops… The first search can take up to a minute while the shops’ lists load.
                        </p>
                      ) : found.length ? (
                        <ProductCards products={found} confirm={async (q) => window.confirm(q)} onResult={(t) => setNote(t)} />
                      ) : (
                        <p className="small muted">{note || "Nothing like this is in stock in the listed shops right now. You can paste a product link or screenshot below."}</p>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ol>
          )}
        </>
      )}
      <section>
        <h3>Try before you buy</h3>
        <p className="muted small">Add a product photo or screenshot. You can try it on with your own clothes, and you’ll be told if you already own something similar.</p>
        <button className="btn" onClick={() => setApp({ panel: "closet", focusGarment: "__wishlist__" })}>
          Add something to try
        </button>
      </section>
    </Sheet>
  );
}
