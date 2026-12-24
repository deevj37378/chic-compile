import "server-only";
/**
 * Fetching shops' public product feeds politely: an honest client name, one request at a time
 * per shop with the crawl delay between pages, and a cache of one day (in memory and in the
 * system temp folder, never in the repo).
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { normalise, type FeedProduct, type Shop } from "@/lib/shops/catalog";
import type { Product } from "@/lib/shops/types";

export const USER_AGENT = "ChicCompile/1.0 (wardrobe stylist; product search)";
const DAY = 24 * 3600 * 1000;
const PAGES = 3;
const DIR = path.join(os.tmpdir(), "chic-compile-shops");
const mem = new Map<string, { at: number; products: Product[] }>();
const inflight = new Map<string, Promise<Product[]>>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fromDisk(host: string) {
  try {
    const j = JSON.parse(await fs.readFile(path.join(DIR, `${host}.json`), "utf8")) as { at: number; products: Product[] };
    return Date.now() - j.at < DAY && j.products?.length ? j : null;
  } catch {
    return null;
  }
}

async function fetchFeed(shop: Shop): Promise<Product[]> {
  const out: Product[] = [];
  const seen = new Set<string>();
  const add = (list: FeedProduct[]) => {
    for (const p of list) {
      const n = normalise(p, shop);
      if (n && !seen.has(n.id)) {
        seen.add(n.id);
        out.push(n);
      }
    }
  };
  // one request at a time, with the shop's crawl delay between them
  let first = true;
  const get = async (url: string) => {
    if (!first) await sleep(shop.delay * 1000);
    first = false;
    return fetch(url, { headers: { "user-agent": USER_AGENT, accept: "application/json" }, redirect: "follow", signal: AbortSignal.timeout(20000) });
  };
  for (let page = 1; page <= (shop.pages ?? PAGES); page++) {
    const r = await get(`https://${shop.host}/products.json?limit=250&page=${page}`);
    if (!r.ok) {
      if (page === 1) throw new Error(`${shop.name}: HTTP ${r.status}`);
      break;
    }
    const text = await r.text();
    if (text.length > 12_000_000) break;
    const j = JSON.parse(text) as { products?: FeedProduct[] };
    const list = j.products ?? [];
    add(list);
    if (list.length < 250) break;
  }
  for (const c of shop.collections ?? []) {
    const r = await get(`https://${shop.host}/collections/${encodeURIComponent(c)}/products.json?limit=250`).catch(() => null);
    if (!r?.ok) continue;
    const j = (await r.json().catch(() => ({}))) as { products?: FeedProduct[] };
    add(j.products ?? []);
  }
  // an empty feed is a fault (blocked, changed or nothing in stock): never cache it
  if (!out.length) throw new Error(`${shop.name}: no products in stock in the feed`);
  return out;
}

/** A shop's products, from the cache when it is less than a day old. */
export function shopProducts(shop: Shop): Promise<Product[]> {
  const hit = mem.get(shop.host);
  if (hit && Date.now() - hit.at < DAY) return Promise.resolve(hit.products);
  let p = inflight.get(shop.host);
  if (p) return p;
  p = (async () => {
    const disk = await fromDisk(shop.host);
    if (disk) {
      mem.set(shop.host, disk);
      return disk.products;
    }
    const products = await fetchFeed(shop);
    const rec = { at: Date.now(), products };
    mem.set(shop.host, rec);
    await fs.mkdir(DIR, { recursive: true }).catch(() => {});
    await fs.writeFile(path.join(DIR, `${shop.host}.json`), JSON.stringify(rec)).catch(() => {});
    return products;
  })().finally(() => inflight.delete(shop.host));
  inflight.set(shop.host, p);
  return p;
}
