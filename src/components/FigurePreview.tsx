"use client";

import { useEffect, useRef, useState } from "react";
import { personCut, saveEditedCut, shadowCanvas, type FigureCut } from "@/lib/figure/client";
import { useFigureProgress, type FigureStage } from "@/lib/figure/progress";

const STAGES: { id: FigureStage; label: string }[] = [
  { id: "models", label: "Getting the body models ready" },
  { id: "finding", label: "Finding you in the photo" },
  { id: "remover", label: "Removing the background" },
  { id: "finishing", label: "Checking head to feet and adding the shadow" },
];

/** Real stages, with download sizes on first use; a retry after 90 s. */
function Making({ onRetry }: { onRetry: () => void }) {
  const p = useFigureProgress();
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    const t0 = Date.now();
    const t = setInterval(() => setSecs(Math.round((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  const at = Math.max(0, STAGES.findIndex((s) => s.id === p.stage));
  const downloading = p.total > 0 && p.loaded < p.total;
  const mb = (n: number) => Math.round(n / 1e6);
  return (
    <section className="figure-making" role="status" aria-live="polite">
      <h3>Making your figure on this device</h3>
      <ol className="making-steps">
        {STAGES.map((s, i) => (
          <li key={s.id} className={i < at ? "is-done" : i === at ? "is-now" : ""}>
            <span aria-hidden="true">{i < at ? "✓" : i === at ? "•" : "○"}</span> {s.label}
          </li>
        ))}
      </ol>
      {downloading && (
        <p className="small">
          First time only: downloading {mb(p.loaded)} of {mb(p.total)} MB
          <progress value={p.loaded} max={p.total} />
        </p>
      )}
      <p className="muted small">{secs < 90 ? `${secs} s · you can keep using the page` : "This is taking longer than it should."}</p>
      {secs >= 90 && (
        <button className="btn btn-small" onClick={onRetry}>
          Try again
        </button>
      )}
    </section>
  );
}

/**
 * "This is how you'll look": the cut-out on the Atelier's floor colour with its shadow, before
 * the photo is used. The quality gate offers a retake, or a brush to add back or erase.
 */
export function FigurePreview({ hash, prepared, onUse, onRetake, canUse }: { hash: string; prepared: Blob; onUse: () => void; onRetake: () => void; canUse: boolean }) {
  const [cut, setCut] = useState<FigureCut | null>(null);
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [mode, setMode] = useState<"add" | "erase">("erase");

  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setCut(null);
    setError("");
    personCut(hash, prepared, attempt > 0)
      .then((c) => live && setCut(c))
      .catch(() => live && setError("The cut-out could not be made on this device."));
    return () => {
      live = false;
    };
  }, [hash, prepared, attempt]);
  useEffect(() => {
    if (!cut) return;
    const u = URL.createObjectURL(cut.blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [cut]);

  if (error)
    return (
      <div className="message is-error" role="alert">
        <p>{error}</p>
        <button className="btn btn-small" onClick={() => setAttempt((a) => a + 1)}>
          Try again
        </button>
      </div>
    );
  if (!cut || !url) return <Making key={attempt} onRetry={() => setAttempt((a) => a + 1)} />;
  const q = cut.quality ?? { ok: true, problems: [], notes: [] };

  return (
    <section className="figure-preview" aria-label="This is how you'll look">
      <h3>This is how you’ll look</h3>
      {editing ? (
        <Brush
          cut={cut}
          prepared={prepared}
          mode={mode}
          onDone={async (next) => {
            if (next) {
              await saveEditedCut(hash, next);
              setCut({ ...next, edited: true });
              const { setApp, getApp } = await import("@/lib/app/state");
              setApp({ figureRev: getApp().figureRev + 1 });
            }
            setEditing(false);
          }}
          setMode={setMode}
        />
      ) : (
        <div className="fp-stage">
          <Shadow feet={cut.feet} />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt="Your cut-out, as it will stand in the Atelier" />
        </div>
      )}
      {!editing && (
        <>
          {q.problems.length > 0 ? (
            <ul className="fp-problems">
              {q.problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          ) : (
            <p className="muted small">{cut.edited ? "Touched up by hand." : "Head to feet, background removed."}</p>
          )}
          {q.notes.length > 0 && (
            <ul className="fp-notes muted small">
              {q.notes.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          <div className="row">
            {q.problems.length === 0 || cut.edited ? (
              <button className="btn btn-primary" onClick={onUse} disabled={!canUse}>
                Use this
              </button>
            ) : (
              <button className="btn btn-primary" onClick={onRetake}>
                Take another photo
              </button>
            )}
            <button className="btn" onClick={() => setEditing(true)}>
              Touch up the outline
            </button>
            {q.problems.length === 0 || cut.edited ? (
              <button className="btn" onClick={onRetake}>
                Take another photo
              </button>
            ) : (
              <button className="btn" onClick={onUse} disabled={!canUse}>
                Use it anyway
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function Shadow({ feet }: { feet: [number, number][] }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = shadowCanvas(feet, 256, 96);
    const g = ref.current?.getContext("2d");
    if (!g) return;
    g.clearRect(0, 0, 256, 96);
    g.globalAlpha = 0.5;
    g.drawImage(c, 0, 0);
  }, [feet]);
  return <canvas ref={ref} width={256} height={96} className="fp-shadow" aria-hidden="true" />;
}

/**
 * Paint to add back (copies the original photo's pixels) or erase. Works inside the
 * cut-out's box; the original photo shows faintly underneath so you can see what to add.
 */
function Brush({ cut, prepared, mode, setMode, onDone }: { cut: FigureCut; prepared: Blob; mode: "add" | "erase"; setMode: (m: "add" | "erase") => void; onDone: (c: FigureCut | null) => void }) {
  const view = useRef<HTMLCanvasElement>(null);
  const work = useRef<{ cut: HTMLCanvasElement; orig: HTMLCanvasElement } | null>(null);
  const [size, setSize] = useState(24);
  const [ready, setReady] = useState(false);
  const undo = useRef<ImageData[]>([]);

  useEffect(() => {
    let live = true;
    (async () => {
      const [cb, ob] = await Promise.all([createImageBitmap(cut.blob), createImageBitmap(prepared)]);
      const w = cb.width,
        h = cb.height;
      const cc = document.createElement("canvas");
      cc.width = w;
      cc.height = h;
      cc.getContext("2d")!.drawImage(cb, 0, 0);
      const oc = document.createElement("canvas");
      oc.width = w;
      oc.height = h;
      const [x, y, cw, ch] = cut.crop ?? [0, 0, 1, 1];
      oc.getContext("2d")!.drawImage(ob, x * ob.width, y * ob.height, cw * ob.width, ch * ob.height, 0, 0, w, h);
      cb.close();
      ob.close();
      if (!live) return;
      work.current = { cut: cc, orig: oc };
      setReady(true);
    })();
    return () => {
      live = false;
    };
  }, [cut, prepared]);

  const draw = () => {
    const v = view.current,
      wk = work.current;
    if (!v || !wk) return;
    v.width = wk.cut.width;
    v.height = wk.cut.height;
    const g = v.getContext("2d")!;
    g.globalAlpha = 0.28;
    g.drawImage(wk.orig, 0, 0);
    g.globalAlpha = 1;
    g.drawImage(wk.cut, 0, 0);
  };
  useEffect(draw, [ready]);

  const paint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const v = view.current,
      wk = work.current;
    if (!v || !wk) return;
    const r = v.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * v.width,
      y = ((e.clientY - r.top) / r.height) * v.height;
    const rad = (size * v.width) / r.width / 2;
    const g = wk.cut.getContext("2d")!;
    g.save();
    g.beginPath();
    g.arc(x, y, rad, 0, Math.PI * 2);
    g.clip();
    if (mode === "erase") g.clearRect(x - rad, y - rad, rad * 2, rad * 2);
    else g.drawImage(wk.orig, 0, 0);
    g.restore();
    draw();
  };

  return (
    <div className="fp-brush">
      <div className="row" role="toolbar" aria-label="Brush">
        <button className={`chip ${mode === "erase" ? "is-on" : ""}`} aria-pressed={mode === "erase"} onClick={() => setMode("erase")}>
          Erase
        </button>
        <button className={`chip ${mode === "add" ? "is-on" : ""}`} aria-pressed={mode === "add"} onClick={() => setMode("add")}>
          Add back
        </button>
        <label className="small">
          Size <input type="range" min={8} max={64} value={size} onChange={(e) => setSize(Number(e.target.value))} />
        </label>
        <button
          className="chip"
          disabled={!undo.current.length}
          onClick={() => {
            const last = undo.current.pop();
            if (last && work.current) {
              work.current.cut.getContext("2d")!.putImageData(last, 0, 0);
              draw();
            }
          }}
        >
          Undo
        </button>
      </div>
      <canvas
        ref={view}
        className="fp-canvas"
        style={{ touchAction: "none" }}
        aria-label="Your cut-out. Paint to add back or erase."
        onPointerDown={(e) => {
          const wk = work.current;
          if (!wk) return;
          undo.current.push(wk.cut.getContext("2d")!.getImageData(0, 0, wk.cut.width, wk.cut.height));
          if (undo.current.length > 20) undo.current.shift();
          e.currentTarget.setPointerCapture(e.pointerId);
          paint(e);
        }}
        onPointerMove={(e) => e.buttons && paint(e)}
      />
      <div className="row">
        <button
          className="btn btn-primary"
          onClick={async () => {
            const wk = work.current;
            if (!wk) return onDone(null);
            const blob = await new Promise<Blob>((res, rej) => wk.cut.toBlob((b) => (b ? res(b) : rej(new Error("encode"))), "image/png"));
            onDone({ ...cut, blob, quality: { ok: true, problems: [], notes: cut.quality?.notes ?? [] } });
          }}
        >
          Done
        </button>
        <button className="btn" onClick={() => onDone(null)}>
          Cancel
        </button>
      </div>
    </div>
  );
}
