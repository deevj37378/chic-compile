"use client";

import { useEffect, useId, useState } from "react";
import { listGarments, onClosetChange } from "@/lib/closet/db";
import { TYPE_LABEL, type Garment } from "@/lib/closet/types";
import { combinations, gaps } from "@/lib/outfits/rules";
import { setApp } from "@/lib/app/state";
import { CloseButton, Sheet } from "./ui/Sheet";

/** Real gaps: each candidate is tested against the closet in code; nothing is invented. */
export function BuyPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [closet, setCloset] = useState<Garment[]>([]);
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
      <header className="sheet-head">
        <div>
          <p className="card-index">Shopping, honestly</p>
          <h2 id={titleId}>What to buy next</h2>
        </div>
        <CloseButton onClick={onClose} />
      </header>
      {closet.length < 2 ? (
        <p className="muted">Add a few clothes first. Gaps are measured against what you actually own.</p>
      ) : (
        <>
          <p className="muted small">
            Your available clothes make <strong>{now}</strong> outfits today. Each idea below was tested against your closet with the same rules the stylist uses; the number is how many new outfits it would add. These are descriptions, not products: the search opens in a new tab.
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
                    <span className="buy-count">+{c.unlocks} outfits</span>
                  </span>
                  <a className="btn btn-small" target="_blank" rel="noopener noreferrer" href={`https://www.google.com/search?tbm=shop&q=${encodeURIComponent(`${c.colour} ${c.formality === "formal" ? "formal " : ""}${TYPE_LABEL[c.type].toLowerCase()}`)}`}>
                    Search
                  </a>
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
