import "server-only";
/**
 * Fetching a product picture for "See it on me", safely: https only, from the shops' own hosts
 * and Shopify's CDN only, never a private or local address, at most 8 MB, images only, then
 * re-encoded (which also drops any hidden data).
 */
import dns from "node:dns/promises";
import net from "node:net";
import sharp from "sharp";
import { SHOP_HOSTS } from "@/lib/shops/catalog";
import { HttpError } from "../http";
import { USER_AGENT } from "./feeds";

const CDN = new Set(["cdn.shopify.com"]);
const MAX = 8 * 1024 * 1024;

export function allowedImageUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new HttpError(400, "That is not a picture address.");
  }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) throw new HttpError(400, "Only secure picture addresses from the listed shops can be used.");
  const host = u.hostname.toLowerCase();
  if (!CDN.has(host) && !SHOP_HOSTS.has(host)) throw new HttpError(403, "Pictures can only come from the listed shops.");
  return u;
}

/** True for loopback, private, link-local, carrier-grade NAT, multicast and other non-public addresses. */
export function privateAddress(ip: string) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v === "::" || v === "::1") return true;
  if (v.startsWith("::ffff:")) return privateAddress(v.slice(7));
  return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(v);
}

export async function fetchProductImage(raw: string) {
  let u = allowedImageUrl(raw);
  for (let hop = 0; hop < 3; hop++) {
    const addrs = await dns.lookup(u.hostname, { all: true, verbatim: true });
    if (!addrs.length || addrs.some((a) => privateAddress(a.address))) throw new HttpError(403, "That picture address is not allowed.");
    const r = await fetch(u, { headers: { "user-agent": USER_AGENT, accept: "image/*" }, redirect: "manual", signal: AbortSignal.timeout(15000) });
    if (r.status >= 300 && r.status < 400) {
      const loc = r.headers.get("location");
      if (!loc) break;
      u = allowedImageUrl(new URL(loc, u).toString());
      continue;
    }
    if (!r.ok) throw new HttpError(502, `The shop's picture could not be fetched (${r.status}).`);
    const type = r.headers.get("content-type") ?? "";
    if (!/^image\/(jpeg|png|webp|avif|gif)/.test(type)) throw new HttpError(415, "That address is not a picture.");
    const len = Number(r.headers.get("content-length") ?? 0);
    if (len > MAX) throw new HttpError(413, "That picture is too large.");
    const reader = r.body!.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX) {
        await reader.cancel();
        throw new HttpError(413, "That picture is too large.");
      }
      chunks.push(value);
    }
    return sharp(Buffer.concat(chunks)).rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer();
  }
  throw new HttpError(502, "The shop's picture could not be fetched.");
}
