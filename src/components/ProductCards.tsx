"use client";

import { useState } from "react";
import type { Product } from "@/lib/shops/types";
import { productImageUrl, seeItOnMe } from "@/lib/shops/client";

/** Real products from the shops, as cards: photo, name, price, shop, stock, link, "See it on me". */
export function ProductCards({ products, confirm, onResult }: { products: Product[]; confirm: (q: string) => Promise<boolean>; onResult: (text: string, error?: boolean) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  return (
    <div className="product-cards" role="list" aria-label="Products from shops">
      {products.map((p) => (
        <article key={p.id} className="shop-card" role="listitem">
          <a href={p.url} target="_blank" rel="noopener noreferrer" className="shop-card-img" aria-label={`${p.title} at ${p.shop} (opens the shop)`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={productImageUrl(p.images[0])} alt="" loading="lazy" decoding="async" />
          </a>
          <p className="shop-card-name">{p.title}</p>
          <p className="shop-card-meta">
            <strong>₹{p.price.toLocaleString("en-IN")}</strong> · {p.shop} · <span className="ok">In stock</span>
            {p.pieces > 1 ? ` · ${p.pieces}-piece set` : ""}
          </p>
          {p.note && <p className="shop-card-note">{p.note}</p>}
          <div className="row tight">
            <button
              className="btn btn-small btn-primary"
              disabled={!!busy}
              onClick={async () => {
                setBusy(p.id);
                try {
                  const r = await seeItOnMe(p, confirm);
                  onResult(r.message, !r.ok);
                } catch (e) {
                  onResult(e instanceof Error ? e.message : "That product could not be tried on.", true);
                } finally {
                  setBusy(null);
                }
              }}
            >
              {busy === p.id ? "Preparing…" : "See it on me"}
            </button>
            <a className="btn btn-small" href={p.url} target="_blank" rel="noopener noreferrer">
              Open shop
            </a>
          </div>
        </article>
      ))}
    </div>
  );
}
