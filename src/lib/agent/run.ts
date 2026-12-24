/**
 * The text stylist's agent loop, run in the browser: send the conversation, run the
 * tools the model asks for against the visitor's own data, return the results, repeat
 * until the model answers in words. Can be cancelled at any time.
 */
import { localiseReset } from "@/lib/reset";
import { checkText, SAFE_REPLY } from "../safety/text";
import { DECLARATIONS } from "./decls";
import type { Product } from "../shops/types";
import { memoryText, runTool, type OptionCard, type ToolContext } from "./tools";

interface Part {
  text?: string;
  inline_data?: { mime_type: string; data: string };
  functionCall?: { name: string; args?: Record<string, unknown>; id?: string };
  functionResponse?: { name: string; response: Record<string, unknown>; id?: string };
  thought?: boolean;
  [k: string]: unknown;
}
interface Content {
  role: "user" | "model";
  parts: Part[];
}

export type AgentEvent =
  | { type: "progress"; text: string }
  | { type: "say"; text: string }
  | { type: "options"; cards: OptionCard[] }
  | { type: "products"; products: Product[]; message?: string }
  | { type: "tool"; name: string; ok: boolean }
  | { type: "error"; text: string; retry: boolean };

const KNOWN = new Set(DECLARATIONS.map((d) => d.name));

/** Plain words for what a tool is doing, shown while it runs. */
function progressFor(name: string, args: Record<string, unknown>): string {
  switch (name) {
    case "get_weather":
      return `Checking the weather${args.city ? ` in ${args.city}` : ""}${args.date ? ` for ${new Date(String(args.date)).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" })}` : ""}`;
    case "find_garments":
      return "Looking through your closet";
    case "plan_outfits":
      return "Putting outfits together";
    case "try_on":
      return "Trying it on you";
    case "swap_garment":
      return "Swapping a piece";
    case "design_versions":
      return "The designer is reworking the look";
    case "search_shops":
      return `Looking in the shops for ${String(args.query ?? "that")}`;
    case "go_to_room":
      return `Going to the ${args.room}`;
    default:
      return "";
  }
}

/** Sounds and fillers that are not requests. */
export const isFiller = (t: string) => /^\s*(m+h*m+|hm+|h+m+|uh+|um+|ah+|oh+|ok(ay)?|k+|yeah|yep|yes|no|nah|haan|ha+|han|hmm+|achha|acha|theek hai|right|cool|nice|great)\s*[.!?…]*\s*$/i.test(t);

export class StylistConversation {
  contents: Content[] = [];
  private ctrl: AbortController | null = null;
  busy = false;

  private ui: Omit<ToolContext, "progress" | "showOptions" | "signal"> & { onEvent: (e: AgentEvent) => void; scene: () => Promise<string>; snapshot: () => string | null };
  constructor(ui: Omit<ToolContext, "progress" | "showOptions" | "signal"> & { onEvent: (e: AgentEvent) => void; scene: () => Promise<string>; snapshot: () => string | null }) {
    this.ui = ui;
  }

  cancel() {
    this.ctrl?.abort();
  }

  /** Add something said by voice (live session) so the text stylist knows about it. */
  note(role: "user" | "model", text: string) {
    if (text.trim()) this.contents.push({ role, parts: [{ text }] });
  }

  async send(text: string, withSnapshot = true) {
    if (this.busy) this.cancel();
    // nobody is ever shown undressed: refused here, no model and no tool
    if (checkText(text).blocked) {
      this.ui.onEvent({ type: "say", text: SAFE_REPLY });
      return;
    }
    // a bare sound ("mhm", "ok") is not a request: no model call, no tool, no long answer
    if (isFiller(text)) {
      this.ui.onEvent({ type: "say", text: "I'm here when you're ready." });
      return;
    }
    this.ctrl = new AbortController();
    const signal = this.ctrl.signal;
    this.busy = true;
    const emit = this.ui.onEvent;
    const userParts: Part[] = [{ text }];
    const snap = withSnapshot ? this.ui.snapshot() : null;
    if (snap) {
      const m = /^data:(image\/(?:jpeg|png));base64,(.+)$/.exec(snap);
      if (m) userParts.push({ inline_data: { mime_type: m[1], data: m[2] } }, { text: "(Attached: what the visitor sees right now.)" });
    }
    this.contents.push({ role: "user", parts: userParts });
    this.trim();
    const ctx: ToolContext = {
      confirm: this.ui.confirm,
      progress: (t) => emit({ type: "progress", text: t }),
      showOptions: (cards) => emit({ type: "options", cards }),
      showProducts: (products, message) => emit({ type: "products", products, message }),
      signal,
    };
    try {
      let nudged = false;
      for (let turn = 0; turn < 10; turn++) {
        emit({ type: "progress", text: turn === 0 ? "Thinking" : "Thinking it over" });
        const r = await fetch("/api/agent", {
          method: "POST",
          signal,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ contents: this.contents, memory: await memoryText(), scene: await this.ui.scene() }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) {
          emit({ type: "error", text: localiseReset(j.error ?? `The stylist could not answer (${r.status}).`, j.resetAt), retry: r.status >= 500 || r.status === 429 || r.status === 0 });
          this.contents.pop();
          return;
        }
        const parts = (j.parts as Part[]).filter((p) => !p.thought || p.thoughtSignature);
        this.contents.push({ role: "model", parts });
        const said = parts.filter((p) => p.text && !p.thought).map((p) => p.text).join("").trim();
        if (said) emit({ type: "say", text: said });
        const calls = parts.filter((p) => p.functionCall);
        if (!calls.length) {
          // it promised a search or a look but called nothing: hold it to that once, in this reply
          if (!nudged && promisesAction(said)) {
            nudged = true;
            this.contents.push({ role: "user", parts: [{ text: "(App note, not from the visitor: you said you would do something but called no tool. Do it now with sensible defaults, then ask any question alongside the result.)" }] });
            continue;
          }
          return;
        }
        const responses: Part[] = [];
        for (const p of calls) {
          const { name, args = {}, id } = p.functionCall!;
          if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
          const label = progressFor(name, args);
          if (label) emit({ type: "progress", text: label });
          let result: Record<string, unknown>;
          try {
            result = KNOWN.has(name) ? await runTool(name, args, ctx) : { ok: false, error: `No tool called ${name}.` };
          } catch (e) {
            result = { ok: false, error: e instanceof Error ? e.message : "The tool failed." };
          }
          emit({ type: "tool", name, ok: result.ok !== false });
          responses.push({ functionResponse: { name, response: result, ...(id ? { id } : {}) } });
        }
        this.contents.push({ role: "user", parts: responses });
      }
      emit({ type: "say", text: "I stopped there to keep things quick. Tell me what to do next." });
    } catch (e) {
      if ((e as Error).name === "AbortError") emit({ type: "progress", text: "" });
      else emit({ type: "error", text: navigator.onLine === false ? "You are offline. Your closet and looks are still here; the stylist needs a connection." : "The stylist could not be reached. Try again.", retry: true });
    } finally {
      this.busy = false;
      emit({ type: "progress", text: "" });
    }
  }

  /** Keep the conversation small: drop old images and very old turns. */
  private trim() {
    let images = 0;
    for (let i = this.contents.length - 1; i >= 0; i--)
      for (const p of this.contents[i].parts)
        if (p.inline_data && ++images > 1) {
          delete p.inline_data;
          p.text = "(earlier snapshot removed)";
        }
    while (this.contents.length > 40) {
      // cut at a user text turn so call/response pairs stay together
      const i = this.contents.findIndex((c, k) => k > 0 && c.role === "user" && c.parts.some((p) => typeof p.text === "string"));
      if (i <= 0) break;
      this.contents.splice(0, i);
    }
  }
}

/** "I'll search for some sharp options", "let me find…": a promise of an action not yet taken. */
export function promisesAction(text: string) {
  return /\b(i['’]ll|i will|let me|i['’]m going to|i am going to|i can now|give me a (moment|second|sec))\b[^.?!]{0,40}\b(search|look|find|check|pull|show|browse|hunt|get|put together|try)/i.test(text);
}
