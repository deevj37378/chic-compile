"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { STOPS } from "@/lib/tour";
import { getStop, setProgress, subscribe, tour } from "@/lib/progress";
import { ClosetPanel } from "./closet/ClosetPanel";
import { listGarments, onClosetChange } from "@/lib/closet/db";

const Scene = dynamic(() => import("./Scene"), { ssr: false });

const LAST = STOPS.length - 1;
const TICKS_BETWEEN = 4;

/** Stop chosen by a dot or key press, so repeated key presses step from it, not from where the glide is. */
let aim: number | null = null;
let aimTimer: ReturnType<typeof setTimeout> | undefined;
const clearAim = () => {
  aim = null;
};

export default function Experience() {
  const spacer = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const stop = useSyncExternalStore(subscribe, getStop, () => 0);
  const onReady = useCallback(() => setReady(true), []);

  useEffect(() => {
    gsap.registerPlugin(ScrollTrigger);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    tour.reducedMotion = reduced;
    if (process.env.NODE_ENV !== "production") (window as unknown as { __tour: typeof tour }).__tour = tour;
    const proxy = { p: 0 };
    const el = root.current!;
    const write = () => {
      setProgress(proxy.p);
      el.style.setProperty("--p", (proxy.p / LAST).toFixed(4));
      el.style.setProperty("--hero", String(Math.max(0, 1 - proxy.p * 2.4)));
    };
    const tween = gsap.to(proxy, {
      p: LAST,
      ease: "none",
      onUpdate: write,
      scrollTrigger: {
        trigger: spacer.current,
        start: "top top",
        end: "bottom bottom",
        // short catch-up only: the camera follows the scrollbar and stops where it stops
        scrub: reduced ? true : 0.3,
      },
    });
    write();
    const userScroll = () => clearAim();
    window.addEventListener("wheel", userScroll, { passive: true });
    window.addEventListener("touchstart", userScroll, { passive: true });
    window.addEventListener("scrollend", userScroll);
    return () => {
      window.removeEventListener("wheel", userScroll);
      window.removeEventListener("touchstart", userScroll);
      window.removeEventListener("scrollend", userScroll);
      tween.scrollTrigger?.kill();
      tween.kill();
    };
  }, []);

  // keyboard: arrows / page keys jump a whole room
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || t.closest?.("[role=dialog]"))) return;
      if (document.documentElement.classList.contains("modal-open")) return;
      let next = -1;
      if (["ArrowDown", "ArrowRight", "PageDown", " "].includes(e.key)) next = Math.min(LAST, aim !== null ? aim + 1 : Math.floor(tour.p + 0.02) + 1);
      if (["ArrowUp", "ArrowLeft", "PageUp"].includes(e.key)) next = Math.max(0, aim !== null ? aim - 1 : Math.ceil(tour.p - 0.02) - 1);
      if (e.key === "Home") next = 0;
      if (e.key === "End") next = LAST;
      if (next < 0) return;
      e.preventDefault();
      goTo(next);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const goTo = (i: number) => {
    const el = spacer.current;
    if (!el) return;
    const max = el.offsetHeight - window.innerHeight;
    aim = i;
    clearTimeout(aimTimer);
    aimTimer = setTimeout(clearAim, 2500);
    window.scrollTo({ top: (max * i) / LAST, behavior: tour.reducedMotion ? "auto" : "smooth" });
  };

  const [panel, setPanel] = useState(false);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [owned, setOwned] = useState(0);
  const [dropHint, setDropHint] = useState(false);
  const closePanel = useCallback(() => setPanel(false), []);

  useEffect(() => {
    const count = () => listGarments().then((g) => setOwned(g.length)).catch(() => {});
    count();
    const off = onClosetChange(count);
    // a hanging garment was clicked in 3D
    const onOpen = (e: Event) => {
      setFocusId((e as CustomEvent<string | null>).detail ?? null);
      setPanel(true);
    };
    window.addEventListener("closet:open", onOpen);
    return () => {
      off();
      window.removeEventListener("closet:open", onOpen);
    };
  }, []);

  // drop photos anywhere while the Closet is on screen
  useEffect(() => {
    if (stop !== 2 || panel) return;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDropHint(true);
    };
    const leave = (e: DragEvent) => {
      if (!e.relatedTarget) setDropHint(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setDropHint(false);
      const files = Array.from(e.dataTransfer?.files ?? []);
      setPanel(true);
      // let the panel mount, then hand it the files
      setTimeout(() => window.dispatchEvent(new CustomEvent("closet:files", { detail: files })), 0);
    };
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
      setDropHint(false);
    };
  }, [stop, panel]);

  const s = STOPS[stop];

  return (
    <div ref={root} className="experience">
      <div className="stage" aria-hidden="true">
        <Scene onReady={onReady} />
      </div>
      <div className={`loader ${ready ? "is-done" : ""}`} role="status" aria-live="polite">
        <span>Opening the house…</span>
      </div>

      <header className="brand">
        <span className="brand-mark" aria-hidden="true" />
        Chic Compile
      </header>

      <section className="hero" aria-hidden={stop !== 0}>
        <p className="hero-kicker">An AI designer in your own home</p>
        <h1>
          Nothing to wear?
          <br />
          <em>Look again.</em>
        </h1>
        <p className="hero-sub">
          Walk through your home. A designer restyles the clothes you already own and shows them on a 3D you.
        </p>
        <p className="hero-cue">
          <span aria-hidden="true" className="cue-line" /> Scroll to enter
        </p>
      </section>

      {s.title && (
        <aside className="card" key={s.id} aria-live="polite">
          <p className="card-index">{s.index}</p>
          <h2>{s.title}</h2>
          <p>{s.body}</p>
          {s.note && <p className="card-note">{s.note}</p>}
          {s.id === "closet" && (
            <div className="card-actions">
              <button
                className="btn btn-primary"
                onClick={() => {
                  setFocusId(null);
                  setPanel(true);
                }}
              >
                Add clothes
              </button>
              {owned > 0 && (
                <button
                  className="btn"
                  onClick={() => {
                    setFocusId(null);
                    setPanel(true);
                  }}
                >
                  My clothes ({owned})
                </button>
              )}
            </div>
          )}
        </aside>
      )}

      <nav className="dots" aria-label="Rooms">
        {STOPS.map((st, i) => (
          <span key={st.id} className="dot-group">
            <button
              className={`dot ${i === stop ? "is-active" : ""}`}
              onClick={() => goTo(i)}
              aria-label={`Go to ${st.label}`}
              aria-current={i === stop ? "step" : undefined}
            >
              <span className="dot-label">{st.label}</span>
            </button>
            {i < LAST &&
              Array.from({ length: TICKS_BETWEEN }, (_, k) => (
                <span
                  key={k}
                  className="tick"
                  style={{ ["--at" as string]: ((i + (k + 1) / (TICKS_BETWEEN + 1)) / LAST).toFixed(4) }}
                />
              ))}
          </span>
        ))}
      </nav>

      {dropHint && (
        <div className="drop-hint" aria-hidden="true">
          <p>Drop to add to your closet</p>
        </div>
      )}
      <ClosetPanel open={panel} onClose={closePanel} focusId={focusId} />

      <div ref={spacer} className="spacer" style={{ height: `${(LAST + 1) * 100}svh` }} />
    </div>
  );
}
