/**
 * Live voice with the stylist (Gemini Live over a WebSocket). The browser connects with a
 * short-lived token from /api/live/token. Microphone audio goes up as 16 kHz PCM, the
 * stylist's voice comes back as 24 kHz PCM, with captions both ways. Tool calls run the
 * same tools as the text stylist. If the connection drops it resumes where it left off.
 */
import { checkText, SAFE_REPLY } from "../safety/text";
import { runTool, type ToolContext } from "./tools";

export type LiveEvent =
  | { type: "state"; state: "connecting" | "listening" | "speaking" | "thinking" | "closed" | "reconnecting" }
  | { type: "caption"; who: "you" | "stylist"; text: string; final: boolean }
  | { type: "progress"; text: string }
  | { type: "error"; text: string }
  | { type: "turn"; who: "you" | "stylist"; text: string };

const WS = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained";

const WORKLET = `
class Down extends AudioWorkletProcessor {
  constructor() { super(); this.buf = []; this.ratio = sampleRate / 16000; this.pos = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      this.pos += 1;
      if (this.pos >= this.ratio) { this.pos -= this.ratio; this.buf.push(ch[i]); }
    }
    if (this.buf.length >= 1600) {
      const out = new Int16Array(this.buf.length);
      let peak = 0;
      for (let i = 0; i < this.buf.length; i++) { const s = Math.max(-1, Math.min(1, this.buf[i])); peak = Math.max(peak, Math.abs(s)); out[i] = s < 0 ? s * 0x8000 : s * 0x7fff; }
      this.port.postMessage({ pcm: out.buffer, peak }, [out.buffer]);
      this.buf = [];
    }
    return true;
  }
}
registerProcessor("down16k", Down);`;

function b64(buf: ArrayBuffer) {
  const u = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

export class LiveSession {
  private ws: WebSocket | null = null;
  private ctxIn: AudioContext | null = null;
  private ctxOut: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private node: AudioWorkletNode | null = null;
  private playAt = 0;
  private sources = new Set<AudioBufferSourceNode>();
  private handle: string | null = null;
  private closing = false;
  private youText = "";
  private herText = "";
  /** the current spoken request was refused by the safety rule */
  private refusing = false;
  private refuseDone = false;
  private lastFrame = 0;
  private retries = 0;
  level = 0;

  constructor(
    private ui: Omit<ToolContext, "progress" | "signal"> & {
      onEvent: (e: LiveEvent) => void;
      memory: () => Promise<string>;
      scene: () => Promise<string>;
    },
  ) {}

  get open() {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  /** Ask for the microphone and connect. Throws a plain message if the mic is refused. */
  async start() {
    this.closing = false;
    this.ui.onEvent({ type: "state", state: "connecting" });
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    } catch (e) {
      const name = (e as Error).name;
      throw new Error(
        name === "NotAllowedError" || name === "SecurityError"
          ? "Microphone access was refused, so voice is off. You can still type to the stylist, or allow the microphone in the browser's site settings."
          : name === "NotFoundError"
            ? "No microphone was found. Type to the stylist instead."
            : "The microphone could not start. Type to the stylist instead.",
      );
    }
    this.ctxIn = new AudioContext();
    this.ctxOut = new AudioContext({ sampleRate: 24000 });
    const url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
    await this.ctxIn.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    const src = this.ctxIn.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.ctxIn, "down16k");
    this.node.port.onmessage = (e) => {
      this.level = e.data.peak;
      if (this.open) this.send({ realtimeInput: { audio: { data: b64(e.data.pcm), mimeType: "audio/pcm;rate=16000" } } });
    };
    src.connect(this.node);
    await this.connect(false);
  }

  private async connect(resume: boolean) {
    const r = await fetch("/api/live/token", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ memory: await this.ui.memory(), scene: await this.ui.scene(), resume }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error ?? "Voice could not start. Text chat still works.");
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(`${WS}?access_token=${encodeURIComponent(j.token)}`);
      this.ws = ws;
      let ready = false;
      ws.onopen = () => {
        this.send({
          setup: {
            model: `models/${j.model}`,
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            contextWindowCompression: { slidingWindow: {} },
            sessionResumption: this.handle ? { handle: this.handle } : {},
          },
        });
      };
      ws.onmessage = async (ev) => {
        const text = typeof ev.data === "string" ? ev.data : await (ev.data as Blob).text();
        let m: Record<string, unknown>;
        try {
          m = JSON.parse(text);
        } catch {
          return;
        }
        if (m.setupComplete) {
          ready = true;
          this.retries = 0;
          this.ui.onEvent({ type: "state", state: "listening" });
          resolve();
          return;
        }
        this.onMessage(m);
      };
      ws.onerror = () => {
        if (!ready) reject(new Error("Voice could not connect. Text chat still works."));
      };
      ws.onclose = (ev) => {
        if (!ready) return reject(new Error(ev.code === 1008 ? "The voice session was refused. Text chat still works." : "Voice could not connect. Text chat still works."));
        if (this.closing) return;
        this.reconnect(ev.code);
      };
    });
  }

  private async reconnect(code: number) {
    if (this.closing) return;
    if (++this.retries > 3) {
      this.ui.onEvent({ type: "error", text: "The voice connection dropped and could not be restored. Text chat still works; tap the mic to try again." });
      this.stop();
      return;
    }
    this.ui.onEvent({ type: "state", state: "reconnecting" });
    await new Promise((r) => setTimeout(r, 600 * this.retries));
    try {
      await this.connect(true);
    } catch (e) {
      if (code !== 1000) this.reconnect(code);
      else this.ui.onEvent({ type: "error", text: e instanceof Error ? e.message : "Voice stopped." });
    }
  }

  private send(m: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  private onMessage(m: Record<string, unknown>) {
    const sc = m.serverContent as
      | {
          modelTurn?: { parts?: { inlineData?: { data: string; mimeType: string }; text?: string }[] };
          inputTranscription?: { text?: string };
          outputTranscription?: { text?: string };
          interrupted?: boolean;
          turnComplete?: boolean;
          generationComplete?: boolean;
        }
      | undefined;
    if (sc) {
      if (sc.inputTranscription?.text) {
        if (!this.youText && this.refuseDone) {
          // a new request: the previous refusal is over
          this.refusing = false;
          this.refuseDone = false;
        }
        this.youText += sc.inputTranscription.text;
        this.ui.onEvent({ type: "caption", who: "you", text: this.youText, final: false });
        if (!this.refusing && checkText(this.youText).blocked) {
          // refused in code: the model's answer to this turn is not played and no tool runs
          this.refusing = true;
          this.stopPlayback();
          this.herText = "";
          this.ui.onEvent({ type: "turn", who: "stylist", text: SAFE_REPLY });
          this.ui.onEvent({ type: "caption", who: "stylist", text: SAFE_REPLY, final: true });
        }
      }
      if (this.refusing) {
        if (sc.turnComplete) {
          this.flushYou();
          this.refuseDone = true;
          this.ui.onEvent({ type: "state", state: "listening" });
        }
        return;
      }
      if (sc.outputTranscription?.text) {
        if (this.youText) this.flushYou();
        this.herText += sc.outputTranscription.text;
        this.ui.onEvent({ type: "caption", who: "stylist", text: this.herText, final: false });
      }
      for (const p of sc.modelTurn?.parts ?? []) if (p.inlineData?.mimeType?.startsWith("audio/")) this.play(p.inlineData.data);
      if (sc.interrupted) {
        this.stopPlayback();
        this.flushHer();
      }
      if (sc.turnComplete) {
        this.flushYou();
        this.flushHer();
        this.ui.onEvent({ type: "state", state: "listening" });
      }
    }
    const tc = m.toolCall as { functionCalls?: { id: string; name: string; args?: Record<string, unknown> }[] } | undefined;
    if (tc?.functionCalls?.length) this.runCalls(tc.functionCalls);
    const ru = m.sessionResumptionUpdate as { newHandle?: string; resumable?: boolean } | undefined;
    if (ru?.resumable && ru.newHandle) this.handle = ru.newHandle;
    if (m.goAway) {
      // the server will close soon: reconnect now with the saved handle
      const old = this.ws;
      this.connect(true)
        .then(() => old?.close())
        .catch(() => {});
    }
  }

  private flushYou() {
    if (!this.youText.trim()) return;
    this.ui.onEvent({ type: "caption", who: "you", text: this.youText, final: true });
    this.ui.onEvent({ type: "turn", who: "you", text: this.youText.trim() });
    this.youText = "";
  }
  private flushHer() {
    if (!this.herText.trim()) return;
    this.ui.onEvent({ type: "caption", who: "stylist", text: this.herText, final: true });
    this.ui.onEvent({ type: "turn", who: "stylist", text: this.herText.trim() });
    this.herText = "";
  }

  private async runCalls(calls: { id: string; name: string; args?: Record<string, unknown> }[]) {
    if (this.refusing) {
      for (const c of calls) this.send({ toolResponse: { functionResponses: [{ id: c.id, name: c.name, response: { ok: false, error: "refused", say: SAFE_REPLY } }] } });
      return;
    }
    this.ui.onEvent({ type: "state", state: "thinking" });
    const ctx: ToolContext = { ...this.ui, progress: (t) => this.ui.onEvent({ type: "progress", text: t }) };
    for (const c of calls) {
      let response: Record<string, unknown>;
      try {
        response = await runTool(c.name, c.args ?? {}, ctx);
      } catch (e) {
        response = { ok: false, error: e instanceof Error ? e.message : "The tool failed." };
      }
      this.send({ toolResponse: { functionResponses: [{ id: c.id, name: c.name, response }] } });
    }
    this.ui.onEvent({ type: "progress", text: "" });
  }

  private play(data: string) {
    const ctx = this.ctxOut;
    if (!ctx) return;
    const bin = atob(data);
    const n = bin.length >> 1;
    const f = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const v = (bin.charCodeAt(i * 2) | (bin.charCodeAt(i * 2 + 1) << 8)) << 16 >> 16;
      f[i] = v / 32768;
    }
    const buf = ctx.createBuffer(1, n, 24000);
    buf.copyToChannel(f, 0);
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.connect(ctx.destination);
    const at = Math.max(ctx.currentTime + 0.02, this.playAt);
    s.start(at);
    this.playAt = at + buf.duration;
    this.sources.add(s);
    s.onended = () => {
      this.sources.delete(s);
      if (!this.sources.size) this.ui.onEvent({ type: "state", state: "listening" });
    };
    this.ui.onEvent({ type: "state", state: "speaking" });
  }

  private stopPlayback() {
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {}
    }
    this.sources.clear();
    this.playAt = 0;
  }

  /** Typed text during a live session. */
  sendText(text: string) {
    if (checkText(text).blocked) {
      this.ui.onEvent({ type: "turn", who: "you", text });
      this.ui.onEvent({ type: "turn", who: "stylist", text: SAFE_REPLY });
      return;
    }
    this.stopPlayback();
    this.send({ realtimeInput: { text } });
    this.ui.onEvent({ type: "turn", who: "you", text });
  }

  /** What the visitor sees: a JPEG frame plus the exact scene state (at most once a second). */
  async sendView(jpegDataUrl: string | null, scene: string) {
    if (!this.open || Date.now() - this.lastFrame < 1000) return;
    this.lastFrame = Date.now();
    const m = jpegDataUrl && /^data:image\/jpeg;base64,(.+)$/.exec(jpegDataUrl);
    if (m) this.send({ realtimeInput: { video: { data: m[1], mimeType: "image/jpeg" } } });
    this.send({ clientContent: { turns: [{ role: "user", parts: [{ text: `(Scene changed. Exact state now: ${scene})` }] }], turnComplete: false } });
  }

  stop() {
    this.closing = true;
    this.stopPlayback();
    try {
      this.send({ realtimeInput: { audioStreamEnd: true } });
    } catch {}
    this.ws?.close(1000);
    this.ws = null;
    this.node?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctxIn?.close().catch(() => {});
    this.ctxOut?.close().catch(() => {});
    this.ctxIn = this.ctxOut = null;
    this.stream = null;
    this.ui.onEvent({ type: "state", state: "closed" });
  }
}
