/**
 * Quota protection. Counters live in Upstash Redis (free tier, REST API) when it is
 * configured, so they hold across Vercel instances and restarts. Without it (local
 * development) they live in this process's memory, which `durable: false` reports.
 *
 * Env: UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN (or the KV_REST_API_* names the
 * Vercel Marketplace integration sets).
 */
import "server-only";
import { HttpError, type Visitor } from "./http";

const url = () => process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || "";
const token = () => process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || "";
export const durable = () => !!(url() && token());

const mem = new Map<string, { n: number; until: number }>();

async function redis(commands: (string | number)[][]): Promise<unknown[]> {
  const r = await fetch(url().replace(/\/$/, "") + "/pipeline", {
    method: "POST",
    headers: { authorization: `Bearer ${token()}`, "content-type": "application/json" },
    body: JSON.stringify(commands),
    cache: "no-store",
  });
  if (!r.ok) throw new Error(`limit store HTTP ${r.status}`);
  const j = (await r.json()) as { result?: unknown; error?: string }[];
  return j.map((x) => x.result);
}

/** Add `by` to a counter that expires `ttl` seconds after it was created. Returns the new value. */
export async function incr(key: string, ttl: number, by = 1): Promise<number> {
  if (durable()) {
    const [v] = await redis([["INCRBY", key, by], ["EXPIRE", key, ttl, "NX"]]);
    return Number(v);
  }
  const now = Date.now();
  const cur = mem.get(key);
  const e = cur && cur.until > now ? cur : { n: 0, until: now + ttl * 1000 };
  e.n += by;
  mem.set(key, e);
  if (mem.size > 20000) for (const [k, v] of mem) if (v.until < now) mem.delete(k);
  return e.n;
}

export async function get(key: string): Promise<number> {
  if (durable()) {
    const [v] = await redis([["GET", key]]);
    return Number(v ?? 0);
  }
  const e = mem.get(key);
  return e && e.until > Date.now() ? e.n : 0;
}

/** When the daily counters reset (shown to visitors in their own local time). */
export const nextUtcMidnight = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)).toISOString();
};

/** UTC day, so every counter resets at the same moment. */
const day = () => new Date().toISOString().slice(0, 10);
const DAY = 26 * 3600;

export interface Policy {
  /** per visitor (cookie) per day */
  visitor: number;
  /** per IP per day (stops clearing cookies to get more) */
  ip: number;
  /** whole site per day */
  site: number;
  /** per visitor per day with the judges' access code */
  judge: number;
  /** per minute per visitor, to stop bursts */
  minute?: number;
}

const n = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d);

export const POLICIES = {
  // Clothsy credits are scarce: a few per visitor, most kept for judges with the code
  tryon: (): Policy => ({ visitor: n(process.env.LIMIT_TRYON_VISITOR, 3), ip: n(process.env.LIMIT_TRYON_IP, 6), site: n(process.env.LIMIT_TRYON_SITE, 12), judge: n(process.env.LIMIT_TRYON_JUDGE, 40), minute: 6 }),
  // Gemini free tier: tagging, checks and the agent
  model: (): Policy => ({ visitor: 150, ip: 300, site: 2500, judge: 400, minute: 20 }),
  detect: (): Policy => ({ visitor: 40, ip: 80, site: 600, judge: 120, minute: 15 }),
  live: (): Policy => ({ visitor: 12, ip: 24, site: 300, judge: 60, minute: 4 }),
  // Hugging Face GPU runs (turning views)
  gpu: (): Policy => ({ visitor: n(process.env.LIMIT_GPU_VISITOR, 8), ip: 16, site: n(process.env.LIMIT_GPU_SITE, 80), judge: 40, minute: 6 }),
};
export type LimitName = keyof typeof POLICIES;

const MESSAGES: Record<LimitName, string> = {
  tryon: "try-ons",
  model: "stylist requests",
  detect: "photo tagging requests",
  live: "voice sessions",
  gpu: "turning views",
};

export interface Remaining {
  name: LimitName;
  remaining: number;
  limit: number;
  durable: boolean;
  /** why there are none: switched off for everyone, or only with an access code */
  off: "site" | "code" | null;
}

/** How many uses are left today for this visitor (without spending one). */
export async function remaining(name: LimitName, v: Visitor): Promise<Remaining> {
  const p = POLICIES[name]();
  const d = day();
  const [mine, ip, site] = await Promise.all([get(`${name}:v:${v.id}:${d}`), get(`${name}:ip:${v.ip}:${d}`), get(`${name}:site:${d}`)]);
  const limit = v.judge ? p.judge : p.visitor;
  const left = v.judge ? limit - mine : Math.min(limit - mine, p.ip - ip, p.site - site);
  const off = p.site <= 0 ? "site" : !v.judge && p.visitor <= 0 ? "code" : null;
  return { name, remaining: off ? 0 : Math.max(0, left), limit, durable: durable() , off };
}

/** Refuse at once (nothing counted) when this is switched off, or needs the access code. */
export function gate(name: LimitName, v: Visitor) {
  const p = POLICIES[name]();
  const what = MESSAGES[name];
  if (p.site <= 0) throw new HttpError(429, `${what[0].toUpperCase() + what.slice(1)} are switched off on this server right now.`, "SWITCHED_OFF", { limit: name });
  if (!v.judge && p.visitor <= 0) throw new HttpError(403, `Live ${what} need an access code.`, "NEEDS_CODE", { limit: name });
}

/**
 * Spend one use or throw a 429 that says plainly which limit was reached.
 * Judges (access code) draw from their own allowance and skip the site-wide cap.
 */
export async function spend(name: LimitName, v: Visitor, by = 1) {
  const p = POLICIES[name]();
  const d = day();
  const what = MESSAGES[name];
  // a site limit of 0 is an off switch for everyone, judges included (nothing is counted)
  if (p.site <= 0) throw new HttpError(429, `${what[0].toUpperCase() + what.slice(1)} are switched off on this server right now.`, "SWITCHED_OFF", { limit: name });
  if (p.minute) {
    const m = await incr(`${name}:m:${v.id}:${Math.floor(Date.now() / 60000)}`, 120, by);
    if (m > p.minute) throw new HttpError(429, `Too many ${what} in a minute. Wait a moment and try again.`, "RATE_LIMITED", { limit: name });
  }
  // a visitor limit of 0: only people with the access code may use it (nothing is counted)
  if (!v.judge && p.visitor <= 0) throw new HttpError(403, `Live ${what} need an access code.`, "NEEDS_CODE", { limit: name });
  const mine = await incr(`${name}:v:${v.id}:${d}`, DAY, by);
  if (v.judge) {
    if (mine > p.judge) throw new HttpError(429, `Today's ${what} for this access code are used up. They reset at {reset}.`, "DAILY_LIMIT", { limit: name, resetAt: nextUtcMidnight() });
    return;
  }
  const [ip, site] = await Promise.all([incr(`${name}:ip:${v.ip}:${d}`, DAY, by), incr(`${name}:site:${d}`, DAY, by)]);
  if (mine > p.visitor || ip > p.ip)
    throw new HttpError(429, `You have used today's free ${what} (${p.visitor} a day). They reset at {reset}.`, "DAILY_LIMIT", { limit: name, resetAt: nextUtcMidnight() });
  if (site > p.site)
    throw new HttpError(429, `Chic Compile has used all of today's ${what}. They reset at {reset}.`, "SITE_LIMIT", { limit: name, resetAt: nextUtcMidnight() });
}

/** Give a use back (the service failed, so nothing was really spent). */
export async function refund(name: LimitName, v: Visitor) {
  const d = day();
  await Promise.all([incr(`${name}:v:${v.id}:${d}`, DAY, -1), v.judge ? null : incr(`${name}:ip:${v.ip}:${d}`, DAY, -1), v.judge ? null : incr(`${name}:site:${d}`, DAY, -1)]).catch(() => {});
}
