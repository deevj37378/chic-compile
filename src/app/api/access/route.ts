/** Judges enter LIVE_ACCESS_CODE once; a signed cookie then unlocks their reserved allowance. */
import { timingSafeEqual } from "node:crypto";
import { accessCookie, errorResponse, HttpError, json, readJSON, sameOrigin, visitor } from "@/lib/server/http";
import { incr } from "@/lib/server/limits";

export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const v = visitor(request);
    if ((await incr(`access:${v.ip}:${Math.floor(Date.now() / 600000)}`, 900)) > 8) throw new HttpError(429, "Too many attempts. Wait ten minutes.");
    const { code } = await readJSON<{ code?: string }>(request, 2000);
    const want = Buffer.from(process.env.LIVE_ACCESS_CODE ?? "");
    const got = Buffer.from(String(code ?? "").trim());
    if (!want.length || want.length !== got.length || !timingSafeEqual(want, got)) throw new HttpError(403, "That access code is not right.");
    return json({ ok: true }, 200, { "set-cookie": accessCookie() });
  } catch (e) {
    return errorResponse(e);
  }
}
