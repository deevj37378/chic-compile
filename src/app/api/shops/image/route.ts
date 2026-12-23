/** A product picture fetched on the server from the listed shops only (see lib/server/shops/image). */
import { errorResponse, sameOrigin, visitor } from "@/lib/server/http";
import { spend } from "@/lib/server/limits";
import { fetchProductImage } from "@/lib/server/shops/image";

export async function GET(request: Request) {
  try {
    sameOrigin(request);
    // only this site may use it (no hot-linking through our server)
    if (request.headers.get("sec-fetch-site") === "cross-site") return new Response("Not allowed", { status: 403 });
    const v = visitor(request);
    await spend("model", v);
    const url = new URL(request.url).searchParams.get("url") ?? "";
    const jpeg = await fetchProductImage(url);
    return new Response(new Uint8Array(jpeg), { headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=86400" } });
  } catch (e) {
    return errorResponse(e);
  }
}
