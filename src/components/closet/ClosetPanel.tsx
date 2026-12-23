"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { deleteGarment, getConsent, listGarments, onClosetChange, saveGarments, setConsent, updateGarment } from "@/lib/closet/db";
import { cropBox, detectionImage, loadPhoto, PhotoError, toBlob, trimAlpha, type LoadedPhoto } from "@/lib/closet/image";
import { cutOut, type ModelProgress } from "@/lib/closet/cutout";
import { GARMENT_TYPES, TYPE_LABEL, toHex, type DetectedItem, type Garment, type GarmentType } from "@/lib/closet/types";

/* -------------------------------------------------------------------------- */

interface Draft {
  key: string;
  keep: boolean;
  name: string;
  type: GarmentType;
  colour: string;
  colourHex: string;
  pattern: string;
  formality: DetectedItem["formality"];
  season: DetectedItem["season"];
  blob: Blob;
  url: string;
  width: number;
  height: number;
  cutout: boolean;
  /** the other version (plain crop when cut out, or null), so a bad cut-out can be undone */
  alt: { blob: Blob; url: string; width: number; height: number } | null;
  aiTagged: boolean;
  file: string;
  box: DetectedItem["box"] | null;
  job: string;
}

type Step = "reading" | "tagging" | "cutting" | "done" | "error";
interface Job {
  key: string;
  name: string;
  step: Step;
  note?: string;
  found?: number;
  /** tagging failed for a temporary reason; the photo can be sent again */
  retry?: boolean;
}

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));

/** Average colour of the opaque pixels, for when tagging gave none. */
function averageHex(c: HTMLCanvasElement) {
  const s = Math.min(1, 64 / Math.max(c.width, c.height));
  const t = document.createElement("canvas");
  t.width = Math.max(1, Math.round(c.width * s));
  t.height = Math.max(1, Math.round(c.height * s));
  const g = t.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(c, 0, 0, t.width, t.height);
  const d = g.getImageData(0, 0, t.width, t.height).data;
  let r = 0, gg = 0, b = 0, n = 0;
  for (let i = 0; i < d.length; i += 4)
    if (d[i + 3] > 200) {
      r += d[i];
      gg += d[i + 1];
      b += d[i + 2];
      n++;
    }
  if (!n) return "#888888";
  const h = (v: number) => Math.round(v / n).toString(16).padStart(2, "0");
  return `#${h(r)}${h(gg)}${h(b)}`;
}

async function encode(c: HTMLCanvasElement) {
  // WebP keeps transparency at a fraction of PNG's size; Safari cannot encode it, so fall back
  const webp = await toBlob(c, "image/webp", 0.9).catch(() => null);
  return webp && webp.type === "image/webp" ? webp : toBlob(c, "image/png");
}

type DetectResult = { items: DetectedItem[] } | { error: string; code?: string; status: number };

async function detect(image: string): Promise<DetectResult> {
  try {
    const r = await fetch("/api/closet/detect", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ image, consent: true }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { error: j.error ?? `Tagging failed (HTTP ${r.status})`, code: j.code, status: r.status };
    return { items: j.items ?? [] };
  } catch {
    return { error: "Could not reach the server. Check your connection.", status: 0 };
  }
}

/* -------------------------------------------------------------------------- */

export function ClosetPanel({ open, onClose, focusId }: { open: boolean; onClose: () => void; focusId?: string | null }) {
  const [consent, setConsentState] = useState<boolean | null>(null);
  const [consentTick, setConsentTick] = useState(false);
  const [askConsent, setAskConsent] = useState(false);
  const [localOnly, setLocalOnly] = useState(false);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [busy, setBusy] = useState(false);
  const [model, setModel] = useState<ModelProgress>(null);
  const [saved, setSaved] = useState<Garment[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string>("");
  const [dragging, setDragging] = useState(false);
  const pickRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const pending = useRef<File[] | null>(null);
  const titleId = useId();

  // saved clothes
  const refresh = useCallback(() => {
    listGarments()
      .then((items) => {
        setSaved(items);
        setThumbs((old) => {
          const next: Record<string, string> = {};
          for (const it of items) next[it.id] = old[it.id] ?? URL.createObjectURL(it.image);
          for (const [id, url] of Object.entries(old)) if (!next[id]) URL.revokeObjectURL(url);
          return next;
        });
      })
      .catch((e) => setMessage(e.message));
  }, []);
  useEffect(() => {
    refresh();
    return onClosetChange(refresh);
  }, [refresh]);
  useEffect(() => {
    getConsent().then((c) => setConsentState(!!c));
  }, []);

  // dialog behaviour: focus, Escape, no page scroll underneath
  useEffect(() => {
    if (!open) return;
    document.documentElement.classList.add("modal-open");
    const prev = document.activeElement as HTMLElement | null;
    panelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.documentElement.classList.remove("modal-open");
      window.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, [open, onClose]);

  useEffect(() => {
    if (open && focusId) document.getElementById(`garment-${focusId}`)?.scrollIntoView({ block: "center" });
  }, [open, focusId, saved]);

  const setJob = (key: string, patch: Partial<Job>) => setJobs((js) => js.map((j) => (j.key === key ? { ...j, ...patch } : j)));

  /* ------------------------------ processing ------------------------------ */
  const photos = useRef(new Map<string, LoadedPhoto>());
  const modelFailed = useRef(false);

  /** Tag one photo (unless kept local), cut out each piece and add drafts for review. */
  const handlePhoto = useCallback(async (jobKey: string, photo: LoadedPhoto, sendToGoogle: boolean) => {
    let items: DetectedItem[] | null = null;
    let note = "";
    let retry = false;
    if (sendToGoogle) {
      setJob(jobKey, { step: "tagging", note: undefined, retry: false });
      const r = await detect(await detectionImage(photo.canvas));
      if ("items" in r) {
        items = r.items;
        if (!items.length) note = "No clothes found. Added the whole photo so you can tag it yourself, or untick it.";
      } else {
        note = `${r.error} The whole photo is added below so you can tag it yourself.`;
        retry = r.code !== "daily-limit" && (r.status === 503 || r.status === 504 || r.status === 429 || r.status === 0 || r.status >= 500);
      }
    } else note = "Not sent for tagging. Fill in the details yourself.";
    const boxes: (DetectedItem | null)[] = items && items.length ? items : [null];
    setJob(jobKey, { step: "cutting", found: items?.length ?? 0, note });
    for (const item of boxes) {
      const crop = item ? cropBox(photo.canvas, item.box) : photo.canvas;
      let cut: { canvas: HTMLCanvasElement; confident: boolean } | null = null;
      if (!modelFailed.current) {
        try {
          cut = await cutOut(crop, setModel);
        } catch {
          modelFailed.current = true;
          setMessage("The background remover could not run here, so pieces keep their background.");
        }
      }
      const plainCrop = trimAlpha(crop, 1024).canvas;
      // an unsure cut-out is offered as the alternative, with the plain crop shown first
      const useCut = !!cut?.confident;
      const final = useCut ? cut!.canvas : plainCrop;
      const other = cut ? (useCut ? plainCrop : cut.canvas) : null;
      const blob = await encode(final);
      const altBlob = other ? await encode(other) : null;
      const d: Draft = {
        key: uid(),
        keep: true,
        name: item?.name ?? "",
        type: item?.type ?? "other",
        colour: item?.colour ?? "",
        colourHex: toHex(item?.colourHex) ?? averageHex(final),
        pattern: item?.pattern ?? "",
        formality: item?.formality ?? "casual",
        season: item?.season ?? "all-season",
        blob,
        url: URL.createObjectURL(blob),
        width: final.width,
        height: final.height,
        cutout: useCut,
        alt: altBlob && other ? { blob: altBlob, url: URL.createObjectURL(altBlob), width: other.width, height: other.height } : null,
        aiTagged: !!item,
        file: photo.name,
        box: item?.box ?? null,
        job: jobKey,
      };
      setDrafts((ds) => [...ds, d]);
    }
    setJob(jobKey, { step: "done", retry });
  }, []);

  const process = useCallback(
    async (files: File[], sendToGoogle: boolean) => {
      setBusy(true);
      setMessage("");
      const list: Job[] = files.map((f) => ({ key: uid(), name: f.name || "photo", step: "reading" }));
      setJobs((js) => [...js, ...list]);
      for (let i = 0; i < files.length; i++) {
        const job = list[i];
        let photo: LoadedPhoto;
        try {
          photo = await loadPhoto(files[i]);
        } catch (e) {
          setJob(job.key, { step: "error", note: e instanceof PhotoError ? e.message : "This file could not be read." });
          continue;
        }
        photos.current.set(job.key, photo);
        await handlePhoto(job.key, photo, sendToGoogle);
      }
      setModel(null);
      setBusy(false);
    },
    [handlePhoto],
  );

  const retryJob = async (jobKey: string) => {
    const photo = photos.current.get(jobKey);
    if (!photo || busy) return;
    setBusy(true);
    setDrafts((ds) => {
      ds.filter((d) => d.job === jobKey).forEach((d) => (URL.revokeObjectURL(d.url), d.alt && URL.revokeObjectURL(d.alt.url)));
      return ds.filter((d) => d.job !== jobKey);
    });
    await handlePhoto(jobKey, photo, true);
    setModel(null);
    setBusy(false);
  };

  const start = useCallback(
    (files: File[]) => {
      if (!files.length) return;
      if (busy) {
        setMessage("Still working on the last photos. Add more when they are done.");
        return;
      }
      if (localOnly) return void process(files, false);
      if (!consent) {
        pending.current = files;
        setAskConsent(true);
        return;
      }
      process(files, true);
    },
    [busy, consent, localOnly, process],
  );

  const agree = async () => {
    await setConsent().catch(() => {});
    setConsentState(true);
    setAskConsent(false);
    const f = pending.current;
    pending.current = null;
    if (f) process(f, true);
  };
  const declineButLocal = () => {
    setAskConsent(false);
    setLocalOnly(true);
    const f = pending.current;
    pending.current = null;
    if (f) process(f, false);
  };

  // files dropped on the page while the Closet is showing open the panel and land here
  useEffect(() => {
    const onFiles = (e: Event) => start((e as CustomEvent<File[]>).detail);
    window.addEventListener("closet:files", onFiles);
    return () => window.removeEventListener("closet:files", onFiles);
  }, [start]);

  const choose = () => {
    if (consent === false && !localOnly) {
      pending.current = null;
      setAskConsent(true);
      return;
    }
    pickRef.current?.click();
  };

  const saveDrafts = async () => {
    const keep = drafts.filter((d) => d.keep);
    const now = Date.now();
    const items: Garment[] = keep.map((d, i) => ({
      id: uid(),
      name: d.name.trim() || TYPE_LABEL[d.type],
      type: d.type,
      colour: d.colour.trim(),
      colourHex: d.colourHex,
      pattern: d.pattern,
      formality: d.formality,
      season: d.season,
      image: d.blob,
      width: d.width,
      height: d.height,
      aiTagged: d.aiTagged,
      cutout: d.cutout,
      source: { file: d.file, box: d.box },
      createdAt: now + i,
    }));
    try {
      await saveGarments(items);
      drafts.forEach((d) => (URL.revokeObjectURL(d.url), d.alt && URL.revokeObjectURL(d.alt.url)));
      setDrafts([]);
      setJobs([]);
      photos.current.clear();
      setMessage(`${items.length} ${items.length === 1 ? "piece" : "pieces"} added to your rail.`);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not save. Your browser may be out of space.");
    }
  };

  /** swap between the cut-out and the plain crop */
  const toggleCutout = (key: string) =>
    setDrafts((ds) =>
      ds.map((d) => {
        if (d.key !== key || !d.alt) return d;
        return { ...d, blob: d.alt.blob, url: d.alt.url, width: d.alt.width, height: d.alt.height, cutout: !d.cutout, alt: { blob: d.blob, url: d.url, width: d.width, height: d.height } };
      }),
    );
  const editDraft = (key: string, patch: Partial<Draft>) => setDrafts((ds) => ds.map((d) => (d.key === key ? { ...d, ...patch } : d)));

  if (!open) return null;
  const kept = drafts.filter((d) => d.keep).length;

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        ref={panelRef}
        className={`sheet ${dragging ? "is-dragging" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          start(Array.from(e.dataTransfer.files));
        }}
      >
        <header className="sheet-head">
          <div>
            <p className="card-index">01 · The Living Closet</p>
            <h2 id={titleId}>Your clothes</h2>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </button>
        </header>

        {askConsent ? (
          <section className="consent" aria-live="polite">
            <h3>Before your first photo</h3>
            <ul>
              <li>
                Each photo is sent to <strong>Google’s Gemini API</strong> to find every garment and suggest its name, type and colour. On the free tier,{" "}
                <strong>Google may use what you send to improve its products.</strong>
              </li>
              <li>Backgrounds are removed on this device. Your cut-outs and tags are saved only in this browser.</li>
              <li>Only add photos of clothes you took or are allowed to use. Do not include photos of children.</li>
            </ul>
            <label className="check">
              <input type="checkbox" checked={consentTick} onChange={(e) => setConsentTick(e.target.checked)} />
              <span>I am 18 or older and agree to send my photos to Google for tagging.</span>
            </label>
            <div className="row">
              <button className="btn btn-primary" disabled={!consentTick} onClick={agree}>
                Agree and continue
              </button>
              <button className="btn" onClick={declineButLocal}>
                Don’t send. I’ll tag by hand
              </button>
            </div>
          </section>
        ) : (
          <section
            className={`dropzone ${dragging ? "is-over" : ""}`}
            aria-label="Add photos of your clothes"
          >
            <p className="dz-title">Add clothes</p>
            <p className="dz-sub">
              Drop photos here, or choose several at once. One photo can hold many pieces.
              {localOnly && " Photos stay on this device; you fill in the details."}
            </p>
            <div className="row">
              <button className="btn btn-primary" onClick={choose} disabled={busy}>
                Choose photos
              </button>
              <button className="btn" onClick={() => (consent === false && !localOnly ? setAskConsent(true) : cameraRef.current?.click())} disabled={busy}>
                Take a photo
              </button>
            </div>
            <input
              ref={pickRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => {
                start(Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
            <input
              ref={cameraRef}
              type="file"
              accept="image/*"
              capture="environment"
              hidden
              onChange={(e) => {
                start(Array.from(e.target.files ?? []));
                e.target.value = "";
              }}
            />
          </section>
        )}

        {model && model.total > 0 && (
          <p className="model-progress" role="status">
            Preparing the background remover (first time only): {Math.round(model.loaded / 1e6)} of {Math.round(model.total / 1e6)} MB
            <progress value={model.loaded} max={model.total} />
          </p>
        )}

        {jobs.length > 0 && (
          <ul className="jobs" aria-live="polite">
            {jobs.map((j) => (
              <li key={j.key} className={`job job-${j.step}`}>
                <span className="job-name">{j.name}</span>
                <span className="job-step">
                  {j.step === "reading" && "Reading…"}
                  {j.step === "tagging" && "Finding clothes…"}
                  {j.step === "cutting" && (j.found ? `Cutting out ${j.found} ${j.found === 1 ? "piece" : "pieces"}…` : "Cutting out…")}
                  {j.step === "done" && (j.found ? `${j.found} found` : "Ready to tag")}
                  {j.step === "error" && "Not added"}
                </span>
                {j.note && <span className="job-note">{j.note}</span>}
                {j.retry && (
                  <button className="btn btn-small" onClick={() => retryJob(j.key)} disabled={busy}>
                    Try tagging again
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}

        {drafts.length > 0 && (
          <section className="review">
            <h3>Check the details</h3>
            <p className="muted">Names, types and colours are suggestions. Correct anything that is wrong, untick what you don’t want, then save.</p>
            <div className="draft-grid">
              {drafts.map((d) => (
                <article key={d.key} className={`draft ${d.keep ? "" : "is-off"}`}>
                  <div className="draft-img checker">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={d.url} alt={d.name || "Garment"} />
                    <span className="badge">{d.aiTagged ? "AI-tagged" : "Your tags"}</span>
                  </div>
                  <label className="field">
                    <span>Name</span>
                    <input value={d.name} placeholder="e.g. Rust silk kurta" maxLength={60} onChange={(e) => editDraft(d.key, { name: e.target.value })} />
                  </label>
                  <div className="field-row">
                    <label className="field">
                      <span>Type</span>
                      <select value={d.type} onChange={(e) => editDraft(d.key, { type: e.target.value as GarmentType })}>
                        {GARMENT_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {TYPE_LABEL[t]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="field field-colour">
                      <span>Colour</span>
                      <span className="colour-input">
                        <input type="color" value={d.colourHex} aria-label="Colour swatch" onChange={(e) => editDraft(d.key, { colourHex: e.target.value })} />
                        <input value={d.colour} placeholder="e.g. rust" maxLength={40} onChange={(e) => editDraft(d.key, { colour: e.target.value })} />
                      </span>
                    </label>
                  </div>
                  <label className="check small">
                    <input type="checkbox" checked={d.keep} onChange={(e) => editDraft(d.key, { keep: e.target.checked })} />
                    <span>Add to my closet</span>
                  </label>
                  {d.alt ? (
                    <label className="check small">
                      <input type="checkbox" checked={d.cutout} onChange={() => toggleCutout(d.key)} />
                      <span>Remove background</span>
                    </label>
                  ) : (
                    !d.cutout && <p className="muted small">Background kept: no clear outline was found.</p>
                  )}
                </article>
              ))}
            </div>
            <div className="row sticky-actions">
              <button className="btn btn-primary" onClick={saveDrafts} disabled={busy || kept === 0}>
                {busy ? "Working…" : `Save ${kept} ${kept === 1 ? "piece" : "pieces"}`}
              </button>
              <button
                className="btn"
                disabled={busy}
                onClick={() => {
                  drafts.forEach((d) => (URL.revokeObjectURL(d.url), d.alt && URL.revokeObjectURL(d.alt.url)));
                  setDrafts([]);
                  setJobs([]);
                  photos.current.clear();
                }}
              >
                Discard
              </button>
            </div>
          </section>
        )}

        {message && (
          <p className="message" role="status">
            {message}
          </p>
        )}

        <section className="saved">
          <h3>
            On your rail <span className="count">{saved.length}</span>
          </h3>
          {saved.length === 0 ? (
            <p className="muted">Nothing yet. Pieces you add hang on the brass rail in the Closet.</p>
          ) : (
            <ul className="saved-list">
              {saved.map((g) => (
                <li key={g.id} id={`garment-${g.id}`} className={focusId === g.id ? "is-focus" : ""}>
                  <span className="saved-img checker">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {thumbs[g.id] && <img src={thumbs[g.id]} alt="" />}
                  </span>
                  <span className="saved-text">
                    <input
                      className="saved-name"
                      defaultValue={g.name}
                      aria-label={`Name of ${g.name}`}
                      maxLength={60}
                      onBlur={(e) => e.target.value.trim() && e.target.value !== g.name && updateGarment(g.id, { name: e.target.value.trim() })}
                    />
                    <span className="saved-meta">
                      <select value={g.type} aria-label={`Type of ${g.name}`} onChange={(e) => updateGarment(g.id, { type: e.target.value as GarmentType })}>
                        {GARMENT_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {TYPE_LABEL[t]}
                          </option>
                        ))}
                      </select>
                      <input
                        type="color"
                        value={g.colourHex}
                        aria-label={`Colour of ${g.name}`}
                        onChange={(e) => updateGarment(g.id, { colourHex: e.target.value })}
                      />
                      <span>{g.colour}</span>
                    </span>
                  </span>
                  <button className="icon-btn danger" onClick={() => deleteGarment(g.id)} aria-label={`Delete ${g.name}`}>
                    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                      <path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
