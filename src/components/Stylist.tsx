"use client";

import { RichText } from "./ui/RichText";
import { useCallback, useEffect, useRef, useState } from "react";
import { listGarments } from "@/lib/closet/db";
import { StylistConversation, type AgentEvent } from "@/lib/agent/run";
import { LiveSession, type LiveEvent } from "@/lib/agent/live";
import { memoryText, runTool, type OptionCard } from "@/lib/agent/tools";
import type { Product } from "@/lib/shops/types";
import { ProductCards } from "./ProductCards";
import { GarmentThumbs } from "./GarmentThumbs";
import { getApp, setApp, subscribeApp, useApp } from "@/lib/app/state";
import { wearOutfit } from "@/lib/app/outfit";
import { captureView } from "./sceneBridge";

interface Msg {
  id: number;
  who: "you" | "stylist" | "system";
  text: string;
  cards?: OptionCard[];
  products?: Product[];
  error?: boolean;
  retry?: string;
}

let nextId = 1;

async function sceneText() {
  const r = await runTool("get_scene", {}, { confirm: async () => false, showOptions: () => {}, progress: () => {} });
  return JSON.stringify(r);
}

const SUGGESTIONS = [
  "I have a job interview on Friday and it might rain.",
  "What should I wear this weekend?",
  "Make this outfit less formal.",
  "Plan my week for the office.",
  "Kal shaadi ki mehendi hai, kya pehnu?",
];

export function Stylist() {
  const open = useApp((s) => s.stylistOpen);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [progress, setProgress] = useState("");
  const [busy, setBusy] = useState(false);
  const [voice, setVoice] = useState<"off" | "connecting" | "listening" | "speaking" | "thinking" | "reconnecting">("off");
  const [caption, setCaption] = useState<{ who: "you" | "stylist"; text: string } | null>(null);
  const [ask, setAsk] = useState<{ q: string; resolve: (b: boolean) => void } | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const list = useRef<HTMLDivElement>(null);
  const live = useRef<LiveSession | null>(null);
  const convo = useRef<StylistConversation | null>(null);

  const push = useCallback((m: Omit<Msg, "id">) => setMsgs((ms) => [...ms.slice(-60), { ...m, id: nextId++ }]), []);
  const confirm = useCallback((q: string) => new Promise<boolean>((resolve) => setAsk({ q, resolve })), []);

  useEffect(() => {
    listGarments().then((g) => setNames(Object.fromEntries(g.map((x) => [x.id, x.name]))));
  }, [msgs.length]);

  if (!convo.current && typeof window !== "undefined")
    convo.current = new StylistConversation({
      confirm,
      scene: sceneText,
      snapshot: () => captureView(),
      onEvent: (e: AgentEvent) => {
        if (e.type === "progress") setProgress(e.text);
        if (e.type === "say") push({ who: "stylist", text: e.text });
        if (e.type === "options") push({ who: "stylist", text: "", cards: e.cards });
        if (e.type === "products") push({ who: "stylist", text: e.message ?? "", products: e.products });
        if (e.type === "error") push({ who: "system", text: e.text, error: true });
      },
    });

  const send = useCallback(
    async (text: string) => {
      const t = text.trim();
      if (!t) return;
      setInput("");
      if (live.current?.open) {
        live.current.sendText(t);
        convo.current?.note("user", t);
        return;
      }
      push({ who: "you", text: t });
      setBusy(true);
      await convo.current!.send(t);
      setBusy(false);
    },
    [push],
  );

  // "Style this" and other buttons ask the stylist from elsewhere in the app
  useEffect(() => {
    const on = (e: Event) => {
      setApp({ stylistOpen: true });
      send((e as CustomEvent<string>).detail);
    };
    window.addEventListener("stylist:ask", on);
    return () => window.removeEventListener("stylist:ask", on);
  }, [send]);

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: "smooth" });
  }, [msgs, progress]);

  // the live stylist sees the scene: send a frame whenever the outfit, angle, light or room changes
  useEffect(() => {
    let last = "";
    let timer: ReturnType<typeof setTimeout> | undefined;
    return subscribeApp(() => {
      const s = getApp();
      const key = `${s.stop}|${s.outfit.steps.map((x) => x.key).join(",")}|${Math.round(s.turn / 15)}|${s.lighting}|${s.outfit.status}`;
      if (key === last || !live.current?.open) return;
      last = key;
      clearTimeout(timer);
      timer = setTimeout(async () => live.current?.sendView(captureView(), await sceneText()), 700);
    });
  }, []);

  const startVoice = async () => {
    if (live.current) {
      live.current.stop();
      live.current = null;
      setVoice("off");
      setCaption(null);
      return;
    }
    const s = new LiveSession({
      confirm,
      showOptions: (cards) => push({ who: "stylist", text: "", cards }),
      showProducts: (products, message) => push({ who: "stylist", text: message ?? "", products }),
      memory: memoryText,
      scene: sceneText,
      onEvent: (e: LiveEvent) => {
        if (e.type === "state") setVoice(e.state === "closed" ? "off" : e.state);
        if (e.type === "caption") setCaption(e.final ? null : { who: e.who, text: e.text });
        if (e.type === "turn") {
          push({ who: e.who, text: e.text });
          convo.current?.note(e.who === "you" ? "user" : "model", e.text);
        }
        if (e.type === "progress") setProgress(e.text);
        if (e.type === "error") push({ who: "system", text: e.text, error: true });
      },
    });
    live.current = s;
    try {
      await s.start();
      setApp({ stylistOpen: true });
      live.current?.sendView(captureView(), await sceneText());
    } catch (e) {
      s.stop();
      live.current = null;
      setVoice("off");
      push({ who: "system", text: e instanceof Error ? e.message : "Voice could not start. Text chat still works.", error: true });
    }
  };

  useEffect(() => () => live.current?.stop(), []);

  const voiceLabel = { off: "Talk", connecting: "Connecting…", listening: "Listening", speaking: "Speaking", thinking: "Working", reconnecting: "Reconnecting…" }[voice];

  return (
    <>
      {caption && (
        <p className={`caption caption-${caption.who}`} aria-live="polite">
          <span>{caption.who === "you" ? "You" : "Stylist"}</span> <RichText text={caption.text} />
        </p>
      )}
      <aside className={`stylist ${open ? "is-open" : ""}`} aria-label="Stylist">
        {open && (
          <div className="stylist-panel">
            <header className="stylist-head">
              <div>
                <p className="card-index">Stylist & designer</p>
                <p className="stylist-sub">
                  They can see the room and act in it. Replies are AI-generated. Weather by{" "}
                  <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">
                    Open-Meteo
                  </a>
                  .
                </p>
              </div>
              <button className="icon-btn" aria-label="Minimise the stylist" onClick={() => setApp({ stylistOpen: false })}>
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                  <path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                </svg>
              </button>
            </header>
            <div className="stylist-log" ref={list} role="log" aria-live="polite">
              {msgs.length === 0 && (
                <div className="stylist-empty">
                  <p>Tell me what you need: an occasion, a day, the weather, or a piece you never wear. I’ll use your own clothes.</p>
                  <div className="chips">
                    {SUGGESTIONS.map((s) => (
                      <button key={s} className="chip" onClick={() => send(s)}>
                        {s}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {msgs.map((m) =>
                m.products ? (
                  <div key={m.id}>
                    {m.text && <p className="msg msg-system">{m.text}</p>}
                    <ProductCards products={m.products} confirm={confirm} onResult={(text, error) => push({ who: "system", text, error })} />
                  </div>
                ) : m.cards ? (
                  <div key={m.id} className="option-cards">
                    {m.cards.map((c, i) => (
                      <article key={i} className={`option-card ${i === 0 ? "is-best" : ""}`}>
                        {i === 0 && m.cards!.length > 1 && <span className="option-best">Best match</span>}
                        <GarmentThumbs ids={c.garmentIds} names={names} />
                        <p className="option-title">{c.title}</p>
                        <p className="option-pieces">{c.garmentIds.map((id) => names[id] ?? "…").join(" · ")}</p>
                        <p className="option-reason">{c.reason}</p>
                        <button
                          className="btn btn-small"
                          onClick={async () => {
                            window.dispatchEvent(new CustomEvent("app:goto", { detail: 3 }));
                            const r = await wearOutfit(c.garmentIds, { reason: c.reason, confirmLast: (n) => confirm(`This uses your last ${n === 1 ? "try-on" : `${n} try-ons`} today. Go ahead?`) });
                            if (!r.ok) push({ who: "system", text: r.message, error: true });
                            else convo.current?.note("user", `(I tried on "${c.title}". Check: ${r.score === undefined || r.score === null ? "not available" : r.score >= 70 ? "looks right" : "not right"}.)`);
                          }}
                        >
                          Try this on
                        </button>
                      </article>
                    ))}
                  </div>
                ) : (
                  <p key={m.id} className={`msg msg-${m.who} ${m.error ? "is-error" : ""}`}>
                    <RichText text={m.text} />
                  </p>
                ),
              )}
              {progress && (
                <p className="msg msg-progress" role="status">
                  <span className="dotdot" aria-hidden="true" /> {progress}…
                  <button className="link" onClick={() => convo.current?.cancel()}>
                    Stop
                  </button>
                </p>
              )}
              {ask && (
                <div className="ask">
                  <p>{ask.q}</p>
                  <div className="row">
                    <button className="btn btn-primary btn-small" onClick={() => (ask.resolve(true), setAsk(null))}>
                      Yes
                    </button>
                    <button className="btn btn-small" onClick={() => (ask.resolve(false), setAsk(null))}>
                      No
                    </button>
                  </div>
                </div>
              )}
            </div>
            <form
              className="stylist-input"
              onSubmit={(e) => {
                e.preventDefault();
                send(input);
              }}
            >
              <label className="visually-hidden" htmlFor="stylist-text">
                Message the stylist
              </label>
              <input id="stylist-text" value={input} onChange={(e) => setInput(e.target.value)} placeholder={voice !== "off" ? "Speak, or type here…" : "Ask the stylist…"} autoComplete="off" maxLength={600} />
              <button className="btn btn-primary btn-small" type="submit" disabled={!input.trim()}>
                Send
              </button>
            </form>
          </div>
        )}
        <div className="stylist-bar">
          {!open && (
            <button className="btn btn-pill" onClick={() => setApp({ stylistOpen: true })}>
              Ask the stylist
            </button>
          )}
          <button className={`mic mic-${voice}`} onClick={startVoice} aria-pressed={voice !== "off"} aria-label={voice === "off" ? "Talk to the stylist" : "End the voice conversation"}>
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <rect x="9" y="3" width="6" height="11" rx="3" fill="none" stroke="currentColor" strokeWidth="1.7" />
              <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
            <span>{voiceLabel}</span>
          </button>
          {busy && !open && <span className="busy-dot" aria-label="The stylist is working" />}
        </div>
      </aside>
    </>
  );
}
