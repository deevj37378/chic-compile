"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { STOPS } from "@/lib/tour";
import { getStop, setProgress, subscribe, tour } from "@/lib/progress";
import { ClosetPanel } from "./closet/ClosetPanel";
import { openWardrobe, WardrobeCaptions } from "./Wardrobe";
import { PeoplePanel } from "./PeoplePanel";
import { Showcase } from "./Showcase";
import { UndoToast } from "./UndoToast";
import { AtelierCard } from "./AtelierCard";
import { LookbookPanel, ComparePanel } from "./LookbookPanel";
import { DataPanel } from "./DataPanel";
import { BuyPanel } from "./BuyPanel";
import { Stylist } from "./Stylist";
import { listGarments, onStoreChange } from "@/lib/closet/db";
import { currentPersonId, listPeople } from "@/lib/people";
import { preupload } from "@/lib/tryon/client";
import { resumeTurnJobs } from "@/lib/figure/turnaround";
import { keepOutfitAcrossReloads, listLooks, restoreOutfit } from "@/lib/app/outfit";
import { refreshQuota, setApp, useApp } from "@/lib/app/state";
import type { Person } from "@/lib/model";
import { useBlobUrl } from "./ui/useBlobUrl";

const Scene = dynamic(() => import("./Scene"), { ssr: false });

const LAST = STOPS.length - 1;
const TICKS_BETWEEN = 4;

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
  const panel = useApp((s) => s.panel);
  const focus = useApp((s) => s.focusGarment);
  const personId = useApp((s) => s.personId);
  const quota = useApp((s) => s.quota);
  const [owned, setOwned] = useState(0);
  const [looks, setLooks] = useState(0);
  const hasOutfit = useApp((s) => s.outfit.steps.length > 0);
  const [person, setPerson] = useState<Person | null>(null);
  const [dropFiles, setDropFiles] = useState<File[] | null>(null);
  const [dropHint, setDropHint] = useState(false);
  const [online, setOnline] = useState(true);
  // on phones the Atelier panel starts folded so the figure is visible; it opens on a tap
  const [folded, setFolded] = useState(false);
  useEffect(() => {
    if (window.matchMedia("(max-width: 720px)").matches) setFolded(true);
  }, []);
  const personUrl = useBlobUrl(person?.prepared);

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
      scrollTrigger: { trigger: spacer.current, start: "top top", end: "bottom bottom", scrub: reduced ? true : 0.3 },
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

  const goTo = useCallback((i: number) => {
    const el = spacer.current;
    if (!el) return;
    const max = el.offsetHeight - window.innerHeight;
    aim = i;
    clearTimeout(aimTimer);
    aimTimer = setTimeout(clearAim, 2500);
    window.scrollTo({ top: (max * i) / LAST, behavior: tour.reducedMotion ? "auto" : "smooth" });
  }, []);

  // keyboard: arrows / page keys jump a whole room (left/right turn the figure in the Atelier)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(t.tagName) || t.closest?.("[role=dialog]") || t.closest?.(".stylist"))) return;
      if (document.documentElement.classList.contains("modal-open")) return;
      if (getStop() === 3 && (e.key === "ArrowLeft" || e.key === "ArrowRight")) return; // the figure takes these
      let next = -1;
      if (["ArrowDown", "PageDown", " ", "ArrowRight"].includes(e.key)) next = Math.min(LAST, aim !== null ? aim + 1 : Math.floor(tour.p + 0.02) + 1);
      if (["ArrowUp", "PageUp", "ArrowLeft"].includes(e.key)) next = Math.max(0, aim !== null ? aim - 1 : Math.ceil(tour.p - 0.02) - 1);
      if (e.key === "Home") next = 0;
      if (e.key === "End") next = LAST;
      if (next < 0) return;
      e.preventDefault();
      goTo(next);
    };
    const onGoto = (e: Event) => goTo((e as CustomEvent<number>).detail);
    window.addEventListener("keydown", onKey);
    window.addEventListener("app:goto", onGoto);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("app:goto", onGoto);
    };
  }, [goTo]);

  useEffect(() => setApp({ stop }), [stop]);

  // load the chosen person, counts, quota; keep them fresh
  useEffect(() => {
    let restored = false;
    const stopKeeping = keepOutfitAcrossReloads();
    const load = async () => {
      try {
        const g = await listGarments();
        setOwned(g.filter((x) => !x.wishlist).length);
        setLooks((await listLooks()).length);
        const people = await listPeople();
        let id = (await currentPersonId()) ?? null;
        if (id && !people.some((p) => p.id === id)) id = null;
        setApp({ personId: id });
        const p = people.find((x) => x.id === id) ?? null;
        setPerson(p);
        if (!restored) {
          restored = true;
          await restoreOutfit();
        }
      } catch {
        /* storage unavailable: panels say so */
      }
    };
    load();
    refreshQuota();
    resumeTurnJobs();
    // an older closet: accessories to their own cupboard, face/skin pictures flagged (idle, once)
    const idle = window.setTimeout(() => import("@/lib/closet/migrate").then((m) => m.migrateCloset()).catch(() => {}), 4000);
    const off = onStoreChange((s) => ["garments", "looks", "people", "meta"].includes(s) && load());
    const onOpen = (e: Event) => setApp({ panel: "closet", focusGarment: (e as CustomEvent<string | null>).detail ?? null });
    window.addEventListener("closet:open", onOpen);
    const net = () => setOnline(navigator.onLine);
    net();
    window.addEventListener("online", net);
    window.addEventListener("offline", net);
    return () => {
      window.clearTimeout(idle);
      off();
      stopKeeping();
      window.removeEventListener("closet:open", onOpen);
      window.removeEventListener("online", net);
      window.removeEventListener("offline", net);
    };
  }, []);
  // as soon as try-ons are possible (also right after the access code is entered), get the photo ready
  const canTry = !!quota && !quota.tryonOff && quota.remaining.tryon > 0;
  useEffect(() => {
    if (person && canTry) void preupload(person);
  }, [person, canTry]);
  useEffect(() => {
    if (personId !== person?.id) listPeople().then((ps) => setPerson(ps.find((p) => p.id === personId) ?? null));
  }, [personId, person?.id]);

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
      setDropFiles(Array.from(e.dataTransfer?.files ?? []));
      setApp({ panel: "closet", focusGarment: null });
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

  const close = useCallback(() => {
    setApp({ panel: null, focusGarment: null });
    setDropFiles(null);
  }, []);
  const s = STOPS[stop];
  const ownPhoto = !!person && !person.sample;
  const steps = [
    { done: ownPhoto, label: "Add your photo", act: () => setApp({ panel: "people" }) },
    { done: owned >= 2, label: "Add a few clothes", act: () => (goTo(2), setApp({ panel: "closet" })) },
    { done: looks > 0 || hasOutfit, label: "See your first outfit", act: () => setApp({ stylistOpen: true }) },
  ];
  const doneSteps = steps.filter((x) => x.done).length;
  const nextStep = steps.find((x) => !x.done);

  return (
    <div ref={root} className="experience">
      <div className="stage" aria-hidden="true">
        <Scene onReady={onReady} />
      </div>
      {/* captions on things in the room (the wardrobes), as real buttons */}
      <WardrobeCaptions />
      <UndoToast />
      <div className={`loader ${ready ? "is-done" : ""}`} role="status" aria-live="polite">
        <span>Opening the house…</span>
      </div>

      <header className="topbar">
        <span className="brand">
          <span className="brand-mark" aria-hidden="true" />
          Chic Compile
        </span>
        <nav className="top-actions" aria-label="You and your data">
          {quota && personId && quota.tryonOff === "code" ? (
            <button className="pill pill-btn" onClick={() => setApp({ panel: "data" })} title="Enter the access code to make live try-ons">
              <span className="pill-long">Live try-ons need an access code</span>
              <span className="pill-short">Access code</span>
            </button>
          ) : quota && personId && quota.tryonOff === "site" ? (
            <span className="pill" title="New try-ons are switched off on this site. Layers made before still show.">
              Try-ons off
            </span>
          ) : (
            quota &&
            personId && (
              <span className="pill" title="Try-ons you can still make today. Layers made before are free.">
                {quota.remaining.tryon} try-on{quota.remaining.tryon === 1 ? "" : "s"} left
              </span>
            )
          )}
          <button className="you" onClick={() => setApp({ panel: "people" })} aria-label={person ? `Your photo: ${person.label}. Change it` : "Add your photo"}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {personUrl ? <img src={personUrl} alt="" /> : <span aria-hidden="true">+</span>}
            <span className="you-label">{person ? (person.sample ? "Sample model" : "You") : "Your photo"}</span>
          </button>
          <button className="icon-btn" onClick={() => setApp({ panel: "data" })} aria-label="Settings, memory and your data">
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
          </button>
        </nav>
      </header>
      {ready && nextStep && stop > 0 && !panel && (
        <aside className="first-steps" aria-label={`Getting started: ${doneSteps} of 3 done`}>
          <span className="first-bar" aria-hidden="true">
            {steps.map((x, i) => (
              <span key={i} className={x.done ? "is-done" : ""} />
            ))}
          </span>
          <span className="first-text">
            Step {steps.indexOf(nextStep) + 1} of 3{person?.sample && !ownPhoto ? " · looking around with the AI sample model" : ""}
          </span>
          <button className="btn btn-small btn-primary" onClick={nextStep.act}>
            {nextStep.label}
          </button>
        </aside>
      )}
      {!online && (
        <p className="offline" role="status">
          You are offline. Your closet and looks are still here; try-ons and the stylist need a connection.
        </p>
      )}

      <Showcase hidden={stop !== 0 || !!panel} />
      <section className="hero" aria-label="Welcome" aria-hidden={stop !== 0}>
        <p className="hero-kicker">Your wardrobe, at home in 3D</p>
        <h1>
          Nothing to wear?
          <br />
          <em>Look again.</em>
        </h1>
        <p className="hero-sub">Add a photo of yourself and your clothes. A stylist and a fashion designer plan outfits from what you own, and you see yourself wearing them in the room.</p>
        <p className="hero-cue">
          <span aria-hidden="true" className="cue-line" /> Scroll to enter
        </p>
      </section>

      {s.title && (
        <aside className={`card card-${s.id}${folded && s.id === "atelier" && personId ? " is-folded" : ""}`} key={s.id} aria-live="polite">
          {s.id === "atelier" && personId && (
            <button className="icon-btn fold" aria-expanded={!folded} aria-label={folded ? "Show the Atelier panel" : "Fold the panel to see the figure"} onClick={() => setFolded((f) => !f)}>
              <span aria-hidden="true">{folded ? "▴" : "▾"}</span>
            </button>
          )}
          <p className="card-index">{s.index}</p>
          <h2>{s.title}</h2>
          {s.id !== "atelier" && <p>{s.body}</p>}
          {s.id === "plan" && (
            <ol className="onboard">
              {steps.map((st, i) => (
                <li key={i} className={st.done ? "is-done" : ""}>
                  <button className="link" onClick={st.act} disabled={st.done}>
                    <span className="onboard-n">{st.done ? "✓" : i + 1}</span> {st.label}
                  </button>
                </li>
              ))}
            </ol>
          )}
          {s.id === "closet" && (
            <div className="card-actions">
              <button className="btn btn-primary" onClick={() => openWardrobe("clothes", !owned)}>
                {owned ? "Open your wardrobe" : "Add clothes"}
              </button>
              <button className="btn" onClick={() => openWardrobe("accessories")}>
                Open your accessories
              </button>
              <button className="btn" onClick={() => setApp({ panel: "buy" })}>
                What to buy next
              </button>
            </div>
          )}
          {s.id === "atelier" && <AtelierCard />}
          {s.id === "atelier" && folded && personId && (
            // folded on a phone: the figure shows, and the main actions stay one tap away
            <div className="card-actions fold-actions">
              <button className="btn btn-primary btn-small" onClick={() => setFolded(false)}>
                Change outfit
              </button>
            </div>
          )}
          {s.id === "lookbook" && (
            <div className="card-actions">
              {looks ? (
                <button className="btn btn-primary" onClick={() => setApp({ panel: "looks", lookbookTab: "looks" })}>
                  Saved looks ({looks})
                </button>
              ) : (
                // an empty wall offers one thing to do
                <button className="btn btn-primary" onClick={() => goTo(3)}>
                  Make your first look
                </button>
              )}
              {(looks > 0 || owned >= 2) && (
                <button className="btn" onClick={() => setApp({ panel: "looks", lookbookTab: "week" })}>
                  Week planner
                </button>
              )}
            </div>
          )}
        </aside>
      )}

      <nav className="dots" aria-label="Rooms">
        {STOPS.map((st, i) => (
          <span key={st.id} className="dot-group">
            <button className={`dot ${i === stop ? "is-active" : ""}`} onClick={() => goTo(i)} aria-label={`Go to ${st.label}`} aria-current={i === stop ? "step" : undefined}>
              <span className="dot-label">{st.label}</span>
            </button>
            {i < LAST &&
              Array.from({ length: TICKS_BETWEEN }, (_, k) => <span key={k} className="tick" style={{ ["--at" as string]: ((i + (k + 1) / (TICKS_BETWEEN + 1)) / LAST).toFixed(4) }} />)}
          </span>
        ))}
      </nav>

      {dropHint && (
        <div className="drop-hint" aria-hidden="true">
          <p>Drop to add to your closet</p>
        </div>
      )}

      <div id="figure-pointer" aria-hidden="true">
        <span />
      </div>
      <Stylist />

      <ClosetPanel open={panel === "closet"} onClose={close} focusId={focus?.startsWith("__") ? null : focus} files={dropFiles} wishlist={focus === "__wishlist__"} accessories={focus === "__accessories__" || focus === "__add_accessories__"} add={focus === "__add__" || focus === "__add_accessories__"} />
      <PeoplePanel open={panel === "people"} onClose={close} />
      <LookbookPanel open={panel === "looks"} onClose={close} />
      <ComparePanel open={panel === "compare"} onClose={close} />
      <DataPanel open={panel === "data"} onClose={close} />
      <BuyPanel open={panel === "buy"} onClose={close} />

      <div ref={spacer} className="spacer" style={{ height: `${(LAST + 1) * 100}svh` }} />
    </div>
  );
}
