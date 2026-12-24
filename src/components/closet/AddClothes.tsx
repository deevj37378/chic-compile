"use client";

import { localiseReset } from "@/lib/reset";
import { useCallback, useEffect, useRef, useState } from "react";
import { getConsent, listGarments, saveGarments, setConsent } from "@/lib/closet/db";
import { duplicates } from "@/lib/outfits/rules";
import { personRegions } from "@/lib/figure/person";
import { birefnetMask } from "@/lib/closet/cutout";
import { typeIcon } from "@/lib/closet/icon";
import { cropBox, detectionImage, loadPhoto, PhotoError, toBlob, trimAlpha, type LoadedPhoto } from "@/lib/closet/image";
import { cutOut, type ModelProgress } from "@/lib/closet/cutout";
import { Camera } from "@/components/ui/Camera";
import { GARMENT_TYPES, TYPE_LABEL, FORMALITY, isAccessory, toHex, type DetectedItem, type Garment, type GarmentType } from "@/lib/closet/types";

/* -------------------------------------------------------------------------- */

export interface Draft {
  /** looks like a piece already in the closet: "Is this the same one?" */
  sameAs?: { id: string; name: string; url: string };
  sameAnswered?: boolean;
  /** no clean picture of just this item: tags kept with a type icon, ask for a separate photo */
  needsPhoto?: boolean;
  fromWorn?: boolean;
  key: string;
  keep: boolean;
  name: string;
  type: GarmentType;
  colour: string;
  colourHex: string;
  pattern: string;
  formality: DetectedItem["formality"];
  season: DetectedItem["season"];
  fabric: string;
  warmth: number;
  visibility: DetectedItem["visibility"];
  issue: string;
  blob: Blob;
  url: string;
  width: number;
  height: number;
  cutout: boolean;
  alt: { blob: Blob; url: string; width: number; height: number } | null;
  aiTagged: boolean;
  file: string;
  box: DetectedItem["box"] | null;
  job: string;
}

type Step = "reading" | "waiting" | "tagging" | "cutting" | "done" | "error";
interface Job {
  key: string;
  name: string;
  step: Step;
  note?: string;
  found?: number;
  cut?: number;
  retry?: boolean;
}

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));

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
  const webp = await toBlob(c, "image/webp", 0.9).catch(() => null);
  return webp && webp.type === "image/webp" ? webp : toBlob(c, "image/png");
}

type DetectResult = { items: DetectedItem[]; refused: number } | { error: string; code?: string; status: number };

async function detect(image: string): Promise<DetectResult> {
  try {
    const r = await fetch("/api/closet/detect", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ image, consent: true }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return { error: localiseReset(j.error ?? `Tagging failed (HTTP ${r.status})`, j.resetAt), code: j.code, status: r.status };
    return { items: j.items ?? [], refused: Number(j.refused) || 0 };
  } catch {
    return { error: "Could not reach the server. Check your connection.", status: 0 };
  }
}

/** Run async tasks with at most `n` in flight. */
function limiter(n: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  return async <T,>(fn: () => Promise<T>): Promise<T> => {
    if (active >= n) await new Promise<void>((r) => queue.push(r));
    active++;
    try {
      return await fn();
    } finally {
      active--;
      queue.shift()?.();
    }
  };
}

type Regions = { at: (x: number, y: number) => number };
const CLOTHES_CAT = 4,
  ACCESSORY_CAT = 5;

/* -------------------------------------------------------------------------- */

export function AddClothes({ onSaved, wishlist = false, files: initialFiles }: { onSaved: (ids: string[]) => void; wishlist?: boolean; files?: File[] | null }) {
  const [consent, setConsentState] = useState<boolean | null>(null);
  const [consentTick, setConsentTick] = useState(false);
  const [askConsent, setAskConsent] = useState(false);
  const [localOnly, setLocalOnly] = useState(false);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [busy, setBusy] = useState(false);
  const [model, setModel] = useState<ModelProgress>(null);
  const [message, setMessage] = useState("");
  const [dragging, setDragging] = useState(false);
  const [timing, setTiming] = useState<{ firstMs?: number; totalMs?: number; pieces: number } | null>(null);
  const pickRef = useRef<HTMLInputElement>(null);
  const [camera, setCamera] = useState<null | { replace?: string }>(null);
  const replaceRef = useRef<HTMLInputElement>(null);
  const replacing = useRef<string | null>(null);
  const pending = useRef<File[] | null>(null);
  const wantCamera = useRef(false);
  const photos = useRef(new Map<string, LoadedPhoto>());
  const modelFailed = useRef(false);
  const cutQueue = useRef(limiter(1)); // one cut-out at a time on the GPU, while tagging continues
  const t0 = useRef(0);

  useEffect(() => {
    getConsent().then((c) => setConsentState(!!c));
  }, []);
  // pieces already in the closet, to ask "Is this the same one?"
  const existing = useRef<Garment[]>([]);
  const existingUrls = useRef(new Map<string, string>());
  useEffect(() => {
    listGarments().then((gs) => (existing.current = gs.filter((g) => !!g.wishlist === wishlist))).catch(() => {});
    const urls = existingUrls.current;
    return () => urls.forEach((u) => URL.revokeObjectURL(u));
  }, [wishlist]);
  const sameAs = (d: Pick<Garment, "type" | "colourHex" | "pattern">) => {
    const probe = { ...d, id: "__new__" } as Garment;
    const hit = duplicates([probe, ...existing.current]).find(([a, b]) => a.id === "__new__" || b.id === "__new__");
    if (!hit) return undefined;
    const g = hit[0].id === "__new__" ? hit[1] : hit[0];
    let url = existingUrls.current.get(g.id);
    if (!url) existingUrls.current.set(g.id, (url = URL.createObjectURL(g.image)));
    return { id: g.id, name: g.name, url };
  };

  const setJob = (key: string, patch: Partial<Job>) => setJobs((js) => js.map((j) => (j.key === key ? { ...j, ...patch } : j)));

  /**
   * A piece worn by someone in the photo: keep only that piece's own pixels (clothes, or
   * accessories), never hair, face or skin. Null when too little of the piece is left.
   */
  const wornCut = useCallback(async (crop: HTMLCanvasElement, regions: Regions, type: GarmentType) => {
    const allowed = isAccessory(type) ? [ACCESSORY_CAT] : type === "shoes" ? [CLOTHES_CAT, ACCESSORY_CAT] : [CLOTHES_CAT];
    const ox = Number(crop.dataset.ox ?? 0),
      oy = Number(crop.dataset.oy ?? 0);
    const bir = await birefnetMask(crop).catch(() => null);
    const c = document.createElement("canvas");
    c.width = crop.width;
    c.height = crop.height;
    const g = c.getContext("2d", { willReadFrequently: true })!;
    g.drawImage(crop, 0, 0);
    const img = g.getImageData(0, 0, c.width, c.height);
    let kept = 0;
    for (let y = 0; y < c.height; y++)
      for (let x = 0; x < c.width; x++) {
        const i = y * c.width + x;
        const on = allowed.includes(regions.at(ox + x, oy + y));
        const a = on ? (bir ? bir.data[i] : 255) : 0;
        img.data[i * 4 + 3] = a;
        if (a > 128) kept++;
      }
    if (kept < c.width * c.height * 0.06) return null;
    g.putImageData(img, 0, 0);
    return trimAlpha(c, 1024).canvas;
  }, []);

  const cutOne = useCallback(async (crop: HTMLCanvasElement) => {
    let cut: { canvas: HTMLCanvasElement; confident: boolean } | null = null;
    if (!modelFailed.current) {
      try {
        cut = await cutOut(crop, setModel);
      } catch {
        modelFailed.current = true;
        setMessage("The background remover could not run here, so pieces keep their background.");
      }
    }
    const plain = trimAlpha(crop, 1024).canvas;
    const useCut = !!cut?.confident;
    const final = useCut ? cut!.canvas : plain;
    const other = cut ? (useCut ? plain : cut.canvas) : null;
    const [blob, altBlob] = await Promise.all([encode(final), other ? encode(other) : Promise.resolve(null)]);
    return { final, blob, useCut, alt: altBlob && other ? { blob: altBlob, url: URL.createObjectURL(altBlob), width: other.width, height: other.height } : null };
  }, []);

  /** Tag one photo, then cut out each piece; each draft appears as soon as it is ready. */
  const handlePhoto = useCallback(
    async (jobKey: string, photo: LoadedPhoto, sendToGoogle: boolean) => {
      let items: DetectedItem[] | null = null;
      let note = "";
      let retry = false;
      if (sendToGoogle) {
        setJob(jobKey, { step: "tagging", note: undefined, retry: false });
        const r = await detect(await detectionImage(photo.canvas));
        if ("items" in r) {
          items = r.items;
          if (r.refused && !items.length) {
            // nobody is ever shown undressed: nothing from this photo is added, not even the whole photo
            setJob(jobKey, { step: "done", found: 0, note: "This can't be added: Chic Compile only shows people fully dressed, so underwear, swimwear and see-through pieces are left out." });
            return;
          }
          if (r.refused) note = `${r.refused} ${r.refused === 1 ? "piece was" : "pieces were"} left out: underwear, swimwear and see-through pieces can't be added.`;
          else if (!items.length) note = "No clothes found. The whole photo is added so you can tag it yourself, or untick it.";
        } else {
          note = `${r.error} The whole photo is added below so you can tag it yourself.`;
          retry = r.code !== "daily-limit" && (r.status === 503 || r.status === 504 || r.status === 429 || r.status === 0 || r.status >= 500);
        }
      } else note = "Not sent for tagging. Fill in the details yourself.";
      const boxes: (DetectedItem | null)[] = items && items.length ? items : [null];
      // is someone in this photo? Then crops never keep anyone's face or skin
      let regions: Regions | null | "failed" = null;
      try {
        const r = await personRegions(photo.canvas);
        regions = r.hasPerson ? r : null;
      } catch {
        regions = "failed";
      }
      setJob(jobKey, { step: "cutting", found: items?.length ?? 0, cut: 0, note });
      let done = 0;
      await Promise.all(
        boxes.map((item) =>
          cutQueue.current(async () => {
            const crop = item ? cropBox(photo.canvas, item.box) : photo.canvas;
            const type = item?.type ?? "other";
            // a person in the photo (or we could not tell for a worn piece): only the piece's own
            // pixels, else a type icon and a request for a separate photo
            let c: Awaited<ReturnType<typeof cutOne>>;
            let needsPhoto = false;
            if (regions && regions !== "failed") {
              const piece = await wornCut(crop, regions, type);
              if (piece) {
                const blob = await encode(piece);
                c = { final: piece, blob, useCut: true, alt: null };
              } else {
                needsPhoto = true;
                const icon = typeIcon(type, toHex(item?.colourHex) ?? "#8a8178");
                c = { final: icon, blob: await encode(icon), useCut: false, alt: null };
              }
            } else if (regions === "failed" && item?.worn) {
              needsPhoto = true;
              const icon = typeIcon(type, toHex(item?.colourHex) ?? "#8a8178");
              c = { final: icon, blob: await encode(icon), useCut: false, alt: null };
            } else c = await cutOne(crop);
            const clear = !item || item.visibility === "clear";
            const d: Draft = {
              key: uid(),
              keep: clear,
              name: item?.name ?? "",
              type: item?.type ?? "other",
              colour: item?.colour ?? "",
              colourHex: toHex(item?.colourHex) ?? averageHex(c.final),
              pattern: item?.pattern ?? "",
              formality: item?.formality ?? "casual",
              season: item?.season ?? "all-season",
              fabric: item?.fabric ?? "",
              warmth: item?.warmth ?? 3,
              visibility: item?.visibility ?? "clear",
              issue: item?.issue ?? "",
              blob: c.blob,
              url: URL.createObjectURL(c.blob),
              width: c.final.width,
              height: c.final.height,
              cutout: c.useCut,
              alt: c.alt,
              aiTagged: !!item,
              needsPhoto,
              fromWorn: !!regions && regions !== "failed",
              file: photo.name,
              box: item?.box ?? null,
              job: jobKey,
            };
            if (item) d.sameAs = sameAs(d);
            setDrafts((ds) => [...ds, d]);
            setTiming((t) => ({ pieces: (t?.pieces ?? 0) + 1, firstMs: t?.firstMs ?? Math.round(performance.now() - t0.current), totalMs: t?.totalMs }));
            setJob(jobKey, { cut: ++done });
          }),
        ),
      );
      setJob(jobKey, { step: "done", retry });
    },
    [cutOne, wornCut],
  );

  const run = useCallback(
    async (files: File[], sendToGoogle: boolean) => {
      setBusy(true);
      setMessage("");
      t0.current = performance.now();
      setTiming({ pieces: 0 });
      const list: Job[] = files.map((f) => ({ key: uid(), name: f.name || "photo", step: "reading" }));
      setJobs((js) => [...js, ...list]);
      const tagSlots = limiter(3); // tag up to three photos at once
      await Promise.all(
        files.map(async (file, i) => {
          const job = list[i];
          let photo: LoadedPhoto;
          try {
            photo = await loadPhoto(file);
          } catch (e) {
            setJob(job.key, { step: "error", note: e instanceof PhotoError ? e.message : "This file could not be read." });
            return;
          }
          photos.current.set(job.key, photo);
          setJob(job.key, { step: "waiting" });
          await tagSlots(() => handlePhoto(job.key, photo, sendToGoogle));
        }),
      );
      setTiming((t) => (t ? { ...t, totalMs: Math.round(performance.now() - t0.current) } : t));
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
      if (localOnly) return void run(files, false);
      if (!consent) {
        pending.current = files;
        setAskConsent(true);
        return;
      }
      run(files, true);
    },
    [busy, consent, localOnly, run],
  );

  // files dropped on the page arrive here
  useEffect(() => {
    if (initialFiles?.length && consent !== null) start(initialFiles);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFiles, consent === null]);

  const agree = async () => {
    await setConsent().catch(() => {});
    setConsentState(true);
    setAskConsent(false);
    const f = pending.current;
    pending.current = null;
    if (f) run(f, true);
    else if (wantCamera.current) setCamera({});
    wantCamera.current = false;
  };
  const declineButLocal = () => {
    setAskConsent(false);
    setLocalOnly(true);
    const f = pending.current;
    pending.current = null;
    if (f) run(f, false);
    else if (wantCamera.current) setCamera({});
    wantCamera.current = false;
  };
  const choose = () => {
    if (consent === false && !localOnly) {
      pending.current = null;
      setAskConsent(true);
      return;
    }
    pickRef.current?.click();
  };

  /** A separate photo of one item replaces a crowded or partial crop, keeping its tags. */
  const replaceWith = async (key: string, file: File) => {
    try {
      const photo = await loadPhoto(file);
      const draft = drafts.find((d) => d.key === key);
      // the same rule as before: if someone is in this photo, keep only the piece itself
      const r = await personRegions(photo.canvas).catch(() => ({ hasPerson: true as const, at: () => 0 }));
      let c: Awaited<ReturnType<typeof cutOne>>;
      if (r.hasPerson) {
        const piece = await wornCut(photo.canvas, r, draft?.type ?? "other");
        if (!piece) {
          setMessage("That photo shows a person, and the piece could not be separated from them. Lay it flat or hold it up on its own, and try again.");
          return;
        }
        c = { final: piece, blob: await encode(piece), useCut: true, alt: null };
      } else c = await cutOne(photo.canvas);
      setDrafts((ds) =>
        ds.map((d) => {
          if (d.key !== key) return d;
          URL.revokeObjectURL(d.url);
          return { ...d, blob: c.blob, url: URL.createObjectURL(c.blob), width: c.final.width, height: c.final.height, cutout: c.useCut, alt: c.alt, visibility: "clear", issue: "", keep: true, file: photo.name, box: null, needsPhoto: false, fromWorn: r.hasPerson };
        }),
      );
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "That photo could not be used.");
    }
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
      fabric: d.fabric,
      warmth: d.warmth,
      image: d.blob,
      width: d.width,
      height: d.height,
      aiTagged: d.aiTagged,
      cutout: d.cutout,
      source: { file: d.file, box: d.box },
      createdAt: now + i,
      status: "available",
      wears: [],
      visibility: d.visibility,
      ...(d.needsPhoto ? { needsPhoto: true } : {}),
      ...(d.fromWorn ? { fromWorn: true } : {}),
      ...(wishlist ? { wishlist: true } : {}),
    }));
    try {
      await saveGarments(items);
      drafts.forEach((d) => (URL.revokeObjectURL(d.url), d.alt && URL.revokeObjectURL(d.alt.url)));
      setDrafts([]);
      setJobs([]);
      setTiming(null);
      photos.current.clear();
      setMessage(`${items.length} ${items.length === 1 ? "piece" : "pieces"} ${wishlist ? "added to try before you buy" : "added to your rail"}.`);
      onSaved(items.map((i) => i.id));
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Could not save. Your browser may be out of space.");
    }
  };

  const toggleCutout = (key: string) =>
    setDrafts((ds) =>
      ds.map((d) => {
        if (d.key !== key || !d.alt) return d;
        return { ...d, blob: d.alt.blob, url: d.alt.url, width: d.alt.width, height: d.alt.height, cutout: !d.cutout, alt: { blob: d.blob, url: d.url, width: d.width, height: d.height } };
      }),
    );
  const editDraft = (key: string, patch: Partial<Draft>) => setDrafts((ds) => ds.map((d) => (d.key === key ? { ...d, ...patch } : d)));
  const kept = drafts.filter((d) => d.keep).length;
  const s = (ms?: number) => (ms === undefined ? "" : `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} s`);

  return (
    <div
      className={`add-clothes ${dragging ? "is-dragging" : ""}`}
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
      <input ref={pickRef} type="file" accept="image/*" multiple hidden onChange={(e) => (start(Array.from(e.target.files ?? [])), (e.target.value = ""))} />
      <input
        ref={replaceRef}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f && replacing.current) replaceWith(replacing.current, f);
          e.target.value = "";
        }}
      />
      {askConsent ? (
        <section className="consent" aria-live="polite">
          <h3>Before your first photo</h3>
          <ul>
            <li>
              Each photo is sent to <strong>Google’s Gemini API</strong> to find every garment and suggest its name, type and colour. On the free tier, <strong>Google may use what you send to improve its products.</strong>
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
      ) : camera ? (
        <Camera
          purpose="garment"
          multiple={!camera.replace}
          chooseLabel={camera.replace ? "Choose a photo" : "Choose photos"}
          onCancel={() => setCamera(null)}
          onChoose={() => {
            const r = camera.replace;
            setCamera(null);
            if (r) {
              replacing.current = r;
              replaceRef.current?.click();
            } else choose();
          }}
          onPhotos={(files) => {
            const r = camera.replace;
            setCamera(null);
            if (r) replaceWith(r, files[0]);
            else start(files);
          }}
        />
      ) : (
        <section className={`dropzone ${dragging ? "is-over" : ""}`} aria-label={wishlist ? "Add a product photo" : "Add photos of your clothes"}>
          <p className="dz-title">{wishlist ? "Try before you buy" : "Add clothes"}</p>
          <p className="dz-sub">
            {wishlist
              ? "Add a product photo or a screenshot of something you are thinking of buying. It is kept apart from your closet and can be tried on with your own clothes."
              : "Drop photos here, or choose several at once. One photo can hold many pieces; a photo of each piece on its own works best."}
            {localOnly && " Photos stay on this device; you fill in the details."}
          </p>
          <div className="row">
            <button className="btn btn-primary" onClick={choose} disabled={busy}>
              Choose photos
            </button>
            <button className="btn" onClick={() => (consent === false && !localOnly ? ((wantCamera.current = true), setAskConsent(true)) : setCamera({}))} disabled={busy}>
              Take a photo
            </button>
          </div>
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
                {j.step === "waiting" && "Queued…"}
                {j.step === "tagging" && "Finding clothes…"}
                {j.step === "cutting" && (j.found ? `Cut out ${j.cut ?? 0} of ${j.found}…` : "Cutting out…")}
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

      {timing && timing.pieces > 0 && (
        <p className="muted small timing" role="status">
          First piece ready in {s(timing.firstMs)}
          {timing.totalMs !== undefined ? ` · ${timing.pieces} ${timing.pieces === 1 ? "piece" : "pieces"} in ${s(timing.totalMs)}` : ` · ${timing.pieces} so far`}
        </p>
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
                {d.sameAs && !d.sameAnswered && (
                  <div className="draft-same" role="group" aria-label="Possible duplicate">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={d.sameAs.url} alt="" width={48} height={60} />
                    <p>
                      Is this the same one as your <strong>{d.sameAs.name}</strong>?
                    </p>
                    <div className="row tight">
                      <button className="btn btn-small" onClick={() => editDraft(d.key, { keep: false, sameAnswered: true })}>
                        Yes, don’t add it
                      </button>
                      <button className="btn btn-small" onClick={() => editDraft(d.key, { sameAnswered: true })}>
                        No, it’s another one
                      </button>
                    </div>
                  </div>
                )}
                {(d.visibility !== "clear" || d.needsPhoto) && (
                  <div className="draft-warn">
                    <p>
                      {d.needsPhoto
                        ? "This piece is being worn, and it could not be separated from the person, so only its details are kept. Add a photo of it on its own (laid flat or held up)."
                        : `${d.visibility === "crowded" ? "Other clothes are in this crop" : "Only part of this piece shows"}${d.issue ? `: ${d.issue}` : ""}. Try-ons need a photo of the piece on its own.`}
                    </p>
                    <div className="row">
                      <button
                        className="btn btn-small"
                        onClick={() => {
                          replacing.current = d.key;
                          replaceRef.current?.click();
                        }}
                      >
                        Choose a separate photo
                      </button>
                      <button className="btn btn-small" onClick={() => (setCamera({ replace: d.key }))}>
                        Take a separate photo
                      </button>
                    </div>
                  </div>
                )}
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
                <div className="field-row">
                  <label className="field">
                    <span>Formality</span>
                    <select value={d.formality} onChange={(e) => editDraft(d.key, { formality: e.target.value as Draft["formality"] })}>
                      {FORMALITY.map((f) => (
                        <option key={f}>{f}</option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Warmth</span>
                    <select value={d.warmth} onChange={(e) => editDraft(d.key, { warmth: Number(e.target.value) })}>
                      {[1, 2, 3, 4, 5].map((w) => (
                        <option key={w} value={w}>
                          {["", "very light", "light", "medium", "warm", "heavy"][w]}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <label className="check small">
                  <input type="checkbox" checked={d.keep} onChange={(e) => editDraft(d.key, { keep: e.target.checked })} />
                  <span>{wishlist ? "Keep for try before you buy" : "Add to my closet"}</span>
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
                setTiming(null);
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
    </div>
  );
}
