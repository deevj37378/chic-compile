"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { getMeta, onStoreChange, setMeta } from "@/lib/closet/db";
import type { Person } from "@/lib/model";
import { checkPhoto, deletePerson, listPeople, loadSample, makePerson, SAMPLE_LABEL, savePerson, setCurrentPerson } from "@/lib/people";
import { preupload } from "@/lib/tryon/client";
import { setApp, useApp } from "@/lib/app/state";
import { clearOutfit } from "@/lib/app/outfit";
import { CloseButton, Sheet } from "./ui/Sheet";
import { FigurePreview } from "./FigurePreview";

const PHOTO_CONSENT = 1;

export function PeoplePanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [people, setPeople] = useState<Person[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [consented, setConsented] = useState<boolean | null>(null);
  const [tick1, setTick1] = useState(false);
  const [tick2, setTick2] = useState(false);
  const [busy, setBusy] = useState("");
  const [result, setResult] = useState<{ person: Person; issues: string[]; passed: string[]; blocking: boolean } | null>(null);
  const [error, setError] = useState("");
  const [camera, setCamera] = useState(false);
  const [dragging, setDragging] = useState(false);
  const pick = useRef<HTMLInputElement>(null);
  const current = useApp((s) => s.personId);
  const titleId = useId();

  const refresh = useCallback(() => {
    listPeople().then((list) => {
      setPeople(list);
      setThumbs((old) => {
        const next: Record<string, string> = {};
        for (const p of list) next[p.id] = old[p.id] ?? URL.createObjectURL(p.prepared);
        for (const [id, u] of Object.entries(old)) if (!next[id]) URL.revokeObjectURL(u);
        return next;
      });
    });
  }, []);
  useEffect(() => {
    refresh();
    getMeta<number>("photo-consent").then((v) => setConsented(v === PHOTO_CONSENT));
    return onStoreChange((s) => s === "people" && refresh());
  }, [refresh]);

  const choose = async (p: Person) => {
    await setCurrentPerson(p.id);
    setApp({ personId: p.id });
    clearOutfit();
    preupload(p);
  };

  const add = async (file: Blob, opts: { sample?: boolean; name?: string } = {}) => {
    setError("");
    setResult(null);
    setBusy("Preparing the photo on this device…");
    try {
      const person = await makePerson(file, { sample: opts.sample, label: opts.sample ? SAMPLE_LABEL : `My photo ${people.filter((p) => !p.sample).length + 1}`, name: opts.name });
      setBusy("Checking the photo…");
      const check = await checkPhoto(person.prepared);
      person.check = check;
      if (check.adult === "minor") {
        setResult({ person, issues: check.issues, passed: check.passed, blocking: true });
        return;
      }
      // not saved yet: the visitor first sees "This is how you'll look"
      setResult({ person, issues: check.issues, passed: check.passed, blocking: check.blocking });
    } catch (e) {
      setError(e instanceof Error ? e.message : "That photo could not be used.");
    } finally {
      setBusy("");
    }
  };

  const useAnyway = async () => {
    if (!result || result.blocking) return;
    await savePerson(result.person);
    await choose(result.person);
    setResult(null);
  };

  if (!open) return null;
  const canAdd = consented === true;

  return (
    <Sheet onClose={onClose} labelledBy={titleId}>
      <header className="sheet-head">
        <div>
          <p className="card-index">You</p>
          <h2 id={titleId}>Your photo</h2>
        </div>
        <CloseButton onClick={onClose} />
      </header>

      {!canAdd ? (
        <section className="consent">
          <h3>Before you add a photo of yourself</h3>
          <p>Here is exactly where it goes:</p>
          <ul>
            <li>
              <strong>On this device:</strong> the original stays in this browser only. Before anything is sent, it is turned upright, resized and stripped of location and all other hidden data.
            </li>
            <li>
              <strong>Google Gemini</strong> checks it is a clear, full-length photo of one adult, and the stylist looks at what you are wearing. On the free tier, <strong>Google may use what you send to improve its products.</strong>
            </li>
            <li>
              <strong>Clothsy AI</strong> makes the try-on images. They keep uploaded photos for up to 24 hours to make the try-on (and delete files within 35 days at the latest).
            </li>
            <li>
              <strong>Hugging Face</strong> (the FASHN backup engine and turning views) only if you choose to use them; they run on public Spaces.
            </li>
            <li>This app keeps no copy on its server and never writes your photo to a log. Try-on images are AI-generated visualisations, not proof of fit.</li>
          </ul>
          <label className="check">
            <input type="checkbox" checked={tick1} onChange={(e) => setTick1(e.target.checked)} />
            <span>I am 18 or older, and the photos I add are of me.</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={tick2} onChange={(e) => setTick2(e.target.checked)} />
            <span>I agree to send them to the services above for the purposes described.</span>
          </label>
          <div className="row">
            <button
              className="btn btn-primary"
              disabled={!tick1 || !tick2}
              onClick={async () => {
                await setMeta("photo-consent", PHOTO_CONSENT);
                setConsented(true);
              }}
            >
              Agree
            </button>
          </div>
          <p className="muted small">
            Rather not upload? You can use the sample model below: an AI-generated adult, not a real person, who goes through exactly the same steps.
          </p>
          <div className="row">
            <button
              className="btn"
              onClick={async () => {
                await setMeta("photo-consent", PHOTO_CONSENT);
                setConsented(true);
                add(await loadSample(), { sample: true, name: "sample" });
              }}
            >
              Use the sample model
            </button>
          </div>
        </section>
      ) : camera ? (
        <CameraCapture
          onCancel={() => setCamera(false)}
          onPhoto={(b) => {
            setCamera(false);
            add(b, { name: "camera photo" });
          }}
        />
      ) : (
        <section
          className={`dropzone ${dragging ? "is-over" : ""}`}
          onDragOver={(e) => (e.preventDefault(), setDragging(true))}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            const f = e.dataTransfer.files[0];
            if (f) add(f, { name: f.name });
          }}
        >
          <p className="dz-title">Add a full-length photo of you</p>
          <p className="dz-sub">Stand facing the camera in good light, head to feet in the frame, arms slightly away from your body. Plain clothes and a plain background work best.</p>
          <PhotoGuide />
          <div className="row">
            <button className="btn btn-primary" onClick={() => pick.current?.click()} disabled={!!busy}>
              Choose a photo
            </button>
            <button className="btn" onClick={() => setCamera(true)} disabled={!!busy}>
              Use the camera
            </button>
            <button className="btn" onClick={async () => add(await loadSample(), { sample: true, name: "sample" })} disabled={!!busy}>
              Use the sample model
            </button>
          </div>
          <input ref={pick} type="file" accept="image/*" hidden onChange={(e) => (e.target.files?.[0] && add(e.target.files[0], { name: e.target.files[0].name }), (e.target.value = ""))} />
        </section>
      )}

      {busy && (
        <p className="message" role="status">
          {busy}
        </p>
      )}
      {error && (
        <p className="message is-error" role="alert">
          {error}
        </p>
      )}

      {result && (
        <section className={`check-result ${result.blocking ? "is-bad" : result.issues.length ? "is-warn" : "is-good"}`} aria-live="polite">
          <h3>{result.blocking ? "This photo can’t be used" : result.issues.length ? "Usable, with suggestions" : "Looks good"}</h3>
          {result.issues.length > 0 && (
            <ul>
              {result.issues.map((i) => (
                <li key={i}>{i}</li>
              ))}
            </ul>
          )}
          {result.passed.length > 0 && <p className="muted small">Passed: {result.passed.join(" · ")}</p>}
          {result.blocking && (
            <div className="row">
              <button className="btn btn-primary" onClick={() => (setResult(null), pick.current?.click())}>
                Choose another photo
              </button>
            </div>
          )}
        </section>
      )}
      {result && !result.blocking && !people.some((p) => p.id === result.person.id) && (
        <FigurePreview
          hash={result.person.hash}
          prepared={result.person.prepared}
          canUse
          onUse={useAnyway}
          onRetake={() => {
            setResult(null);
            setCamera(false);
          }}
        />
      )}

      <section className="saved">
        <h3>
          Your photos <span className="count">{people.length}</span>
        </h3>
        {people.length === 0 ? (
          <p className="muted">None yet. Add one to see clothes on you.</p>
        ) : (
          <ul className="people-grid">
            {people.map((p) => (
              <li key={p.id} className={p.id === current ? "is-current" : ""}>
                <button className="person-card" onClick={() => choose(p)} aria-pressed={p.id === current}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {thumbs[p.id] && <img src={thumbs[p.id]} alt="" />}
                  <span>{p.label}</span>
                  {p.sample && <span className="badge">AI-generated</span>}
                  {p.id === current && <span className="badge badge-ink">In use</span>}
                </button>
                <button
                  className="icon-btn danger"
                  aria-label={`Delete ${p.label}`}
                  onClick={async () => {
                    if (!window.confirm(`Delete ${p.label} from this device?`)) return;
                    await deletePerson(p.id);
                    if (p.id === current) {
                      setApp({ personId: null });
                      clearOutfit();
                    }
                  }}
                >
                  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                    <path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </Sheet>
  );
}

/* --------------------------- camera with a timer --------------------------- */

function CameraCapture({ onPhoto, onCancel }: { onPhoto: (b: Blob) => void; onCancel: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [count, setCount] = useState<number | null>(null);
  const [delay, setDelay] = useState(5);
  const [err, setErr] = useState("");
  const stream = useRef<MediaStream | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        stream.current?.getTracks().forEach((t) => t.stop());
        const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1080 }, height: { ideal: 1920 } }, audio: false });
        if (!live) return s.getTracks().forEach((t) => t.stop());
        stream.current = s;
        if (video.current) {
          video.current.srcObject = s;
          await video.current.play().catch(() => {});
        }
      } catch (e) {
        setErr((e as Error).name === "NotAllowedError" ? "Camera access was refused. Allow it in your browser’s site settings, or choose a photo instead." : "The camera could not start. Choose a photo instead.");
      }
    })();
    return () => {
      live = false;
      stream.current?.getTracks().forEach((t) => t.stop());
    };
  }, [facing]);

  const shoot = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    const g = c.getContext("2d")!;
    if (facing === "user") {
      g.translate(c.width, 0);
      g.scale(-1, 1);
    }
    g.drawImage(v, 0, 0);
    c.toBlob((b) => b && onPhoto(b), "image/jpeg", 0.92);
  };

  useEffect(() => {
    if (count === null) return;
    if (count === 0) {
      shoot();
      setCount(null);
      return;
    }
    const t = setTimeout(() => setCount(count - 1), 1000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [count]);

  return (
    <section className="camera">
      {err ? (
        <p className="message is-error">{err}</p>
      ) : (
        <div className="camera-view">
          <video ref={video} playsInline muted className={facing === "user" ? "mirror" : ""} />
          {/* body outline guide */}
          <svg className="outline" viewBox="0 0 100 200" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
            <path
              d="M50 14c7 0 12 6 12 13s-5 14-12 14-12-7-12-14 5-13 12-13zM36 44c-8 2-13 7-15 16l-6 42 7 2 8-36 2 40-2 74h10l3-62 7 0 3 62h10l-2-74 2-40 8 36 7-2-6-42c-2-9-7-14-15-16z"
              fill="none"
              stroke="white"
              strokeWidth="0.9"
              strokeDasharray="3 2"
            />
          </svg>
          <p className="camera-hint">Fit your whole body inside the outline, feet included. Prop the phone up and step back.</p>
          {count !== null && <div className="countdown" aria-live="assertive">{count}</div>}
        </div>
      )}
      <div className="row">
        <button className="btn btn-primary" onClick={() => setCount(delay)} disabled={!!err || count !== null}>
          {count !== null ? "Get ready…" : `Take photo in ${delay} s`}
        </button>
        <select aria-label="Timer" value={delay} onChange={(e) => setDelay(Number(e.target.value))}>
          {[3, 5, 10].map((d) => (
            <option key={d} value={d}>
              {d} s timer
            </option>
          ))}
        </select>
        <button className="btn" onClick={() => setFacing(facing === "user" ? "environment" : "user")}>
          Switch camera
        </button>
        <button className="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </section>
  );
}

const GUIDE = [
  { src: "/guide/good.webp", ok: true, label: "Head to feet, plain light wall, hands free" },
  { src: "/guide/busy.webp", ok: false, label: "Busy room behind you" },
  { src: "/guide/holding.webp", ok: false, label: "Holding something" },
  { src: "/guide/dark.webp", ok: false, label: "Dark doorway behind you" },
  { src: "/guide/cropped.webp", ok: false, label: "Feet cut off" },
];

/** Good and bad examples (AI-generated people, not real photos). */
function PhotoGuide() {
  return (
    <details className="photo-guide">
      <summary>How to take a good photo</summary>
      <ul>
        {GUIDE.map((g) => (
          <li key={g.src} className={g.ok ? "is-ok" : "is-bad"}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={g.src} alt="" width={120} height={200} loading="lazy" />
            <span>
              <strong>{g.ok ? "Do" : "Avoid"}</strong> {g.label}
            </span>
          </li>
        ))}
      </ul>
      <p className="muted small">Example people are AI-generated. Daylight from a window in front of you gives the truest colours. On a phone, use the camera with the timer and prop the phone at waist height about 2.5 m away.</p>
    </details>
  );
}
