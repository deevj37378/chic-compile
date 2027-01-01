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
import { Camera } from "./ui/Camera";
import { personCut, preloadFigureModels } from "@/lib/figure/client";

const PHOTO_CONSENT = 2;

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
  // consent given before: get the figure models ready while the visitor picks a photo
  useEffect(() => {
    if (open && consented === true) preloadFigureModels();
  }, [open, consented]);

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
      // the figure is made on this device while the photo is checked
      personCut(person.hash, person.prepared).catch(() => {});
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
      <div className="sheet-head">
        <div>
          <p className="card-index">You</p>
          <h2 id={titleId}>Your photo</h2>
        </div>
        <CloseButton onClick={onClose} />
      </div>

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
              <strong>Clothsy AI</strong> makes the try-on images. They keep your photo, the clothes photo and the result for <strong>90 days</strong>, to check quality and to <strong>train and improve their AI</strong>, then delete them. You can email support@fabricvton.com to have them deleted sooner.
            </li>
            <li>
              <strong>Hugging Face</strong> (the free backup try-on and turning views) only if you choose to use them.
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
                preloadFigureModels();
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
        <>
          <Camera
            purpose="person"
            chooseLabel="Choose a photo"
            onCancel={() => setCamera(false)}
            onChoose={() => {
              setCamera(false);
              pick.current?.click();
            }}
            onPhotos={(f) => {
              setCamera(false);
              if (f[0]) add(f[0], { name: "camera photo" });
            }}
          />
          <input ref={pick} type="file" accept="image/*" hidden onChange={(e) => (e.target.files?.[0] && add(e.target.files[0], { name: e.target.files[0].name }), (e.target.value = ""))} />
        </>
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
