/**
 * One turn of the stylist's planning loop. The browser runs the loop: it sends the
 * conversation, executes the tools the model asks for against its own data, and sends
 * the results back here for the next turn.
 */
import { errorResponse, HttpError, json, readJSON, sameOrigin, visitor } from "@/lib/server/http";
import { AGENT_MODELS, GeminiError, generate, type Content } from "@/lib/server/gemini";
import { spend } from "@/lib/server/limits";
import { DECLARATIONS } from "@/lib/agent/decls";
import { stylistSystem } from "@/lib/agent/prompt";

export const maxDuration = 60;

interface Body {
  contents?: Content[];
  memory?: string;
  scene?: string;
}

function validContents(c: unknown): Content[] {
  if (!Array.isArray(c) || !c.length || c.length > 60) throw new HttpError(400, "The conversation is missing or too long.");
  for (const m of c as Content[]) {
    if (m?.role !== "user" && m?.role !== "model") throw new HttpError(400, "Bad conversation.");
    if (!Array.isArray(m.parts) || m.parts.length > 20) throw new HttpError(400, "Bad conversation.");
    for (const p of m.parts) {
      if (p.inline_data && !/^image\/(jpeg|png|webp)$/.test(p.inline_data.mime_type)) throw new HttpError(415, "Only images can be attached.");
    }
  }
  return c as Content[];
}

export async function POST(request: Request) {
  try {
    sameOrigin(request);
    const v = visitor(request);
    const b = await readJSON<Body>(request);
    const contents = validContents(b.contents);
    await spend("model", v);
    const t0 = Date.now();
    const r = await generate(contents, {
      models: AGENT_MODELS,
      system: stylistSystem(String(b.memory ?? ""), String(b.scene ?? "")),
      tools: [{ functionDeclarations: DECLARATIONS }],
      temperature: 0.4,
      thinking: "low",
      deadlineMs: 50000,
    });
    return json({ parts: r.parts, model: r.model, ms: Date.now() - t0 }, 200, v.setCookie ? { "set-cookie": v.setCookie } : {});
  } catch (e) {
    if (e instanceof GeminiError) return json({ error: e.message, code: e.code }, e.status);
    return errorResponse(e);
  }
}
