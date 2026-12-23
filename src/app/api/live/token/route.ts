/**
 * A short-lived token for one live voice session (Gemini Live). The real key never
 * reaches the browser; the model, instructions and tools are locked into the token.
 */
import { errorResponse, HttpError, json, readJSON, sameOrigin, visitor } from "@/lib/server/http";
import { spend } from "@/lib/server/limits";
import { DECLARATIONS } from "@/lib/agent/decls";
import { stylistSystem } from "@/lib/agent/prompt";

const LIVE_MODEL = process.env.LIVE_MODEL || "gemini-4-live";
const VOICE = "Kore";

export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const v = visitor(request);
    const key = process.env.GEMINI_API_KEY;
    if (!key) throw new HttpError(503, "Voice is not set up on this server. Text chat still works.", "no-key");
    const b = await readJSON<{ memory?: string; scene?: string; resume?: boolean }>(request, 20000);
    if (!b.resume) await spend("live", v);
    const now = Date.now();
    const setup = {
      model: `models/${LIVE_MODEL}`,
      generationConfig: {
        responseModalities: ["AUDIO"],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } } },
      },
      systemInstruction: {
        parts: [
          {
            text:
              stylistSystem(String(b.memory ?? ""), String(b.scene ?? "")) +
              "\n\nThis is a live voice conversation. Keep every spoken reply to one to three short sentences. When a tool is running, say in a few words what you are doing. The visitor may interrupt you; stop and listen.",
          },
        ],
      },
      tools: [{ functionDeclarations: DECLARATIONS.map((d) => ({ ...d, behavior: "NON_BLOCKING" })) }],
    };
    const r = await fetch("https://generativelanguage.googleapis.com/v1beta/auth_tokens", {
      method: "POST",
      headers: { "x-goog-api-key": key, "content-type": "application/json" },
      body: JSON.stringify({
        uses: 1,
        expireTime: new Date(now + 30 * 60_000).toISOString(),
        newSessionExpireTime: new Date(now + 2 * 60_000).toISOString(),
        bidiGenerateContentSetup: setup,
        fieldMask: "model,generationConfig,systemInstruction,tools",
      }),
    });
    if (!r.ok) {
      const t = await r.text().catch(() => "");
      console.warn(`live token: HTTP ${r.status} ${t.slice(0, 200).replace(/\s+/g, " ")}`);
      if (r.status === 429) throw new HttpError(429, "Today's free voice allowance is used up. Text chat still works.", "daily-limit");
      throw new HttpError(502, "Voice could not start. Text chat still works.", "live-token");
    }
    const j = (await r.json()) as { name?: string };
    if (!j.name) throw new HttpError(502, "Voice could not start. Text chat still works.");
    return json({ token: j.name, model: LIVE_MODEL, expiresAt: now + 30 * 60_000 }, 200, v.setCookie ? { "set-cookie": v.setCookie } : {});
  } catch (e) {
    return errorResponse(e);
  }
}
