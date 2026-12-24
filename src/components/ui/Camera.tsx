"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * One camera for every photo button: the rear camera on phones, the webcam on computers.
 * Live preview → capture → retake or "Use photo". With `multiple`, pieces can be taken one
 * after another and sent together. The stream stops when this unmounts (panel closed),
 * when the page is hidden, and after the photos are used.
 *
 * If the camera is blocked, missing or busy it says so and offers `onChoose` (the file picker)
 * instead; it never opens the picker by itself.
 */

type Problem = "blocked" | "missing" | "busy" | "unsupported" | "other";

const PROBLEM: Record<Problem, string> = {
  blocked: "Camera access is blocked for this site. Allow the camera in your browser’s site settings, or choose photos instead.",
  missing: "No camera was found on this device. Choose photos instead.",
  busy: "The camera is in use by another app or tab. Close it there and try again, or choose photos instead.",
  unsupported: "This browser can’t use the camera here. Choose photos instead.",
  other: "The camera could not start. Try again, or choose photos instead.",
};

export function problemOf(e: unknown): Problem {
  const n = (e as { name?: string })?.name ?? "";
  if (n === "NotAllowedError" || n === "SecurityError" || n === "PermissionDeniedError") return "blocked";
  if (n === "NotFoundError" || n === "OverconstrainedError" || n === "DevicesNotFoundError") return "missing";
  if (n === "NotReadableError" || n === "TrackStartError" || n === "AbortError") return "busy";
  return "other";
}

const isPhone = () => typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 820;

interface Shot {
  file: File;
  url: string;
}

export function Camera({
  purpose,
  multiple = false,
  onPhotos,
  onCancel,
  onChoose,
  chooseLabel = "Choose photos",
}: {
  /** "person": full-length photo of you, with a timer and an outline. "garment": a piece of clothing. */
  purpose: "person" | "garment";
  multiple?: boolean;
  onPhotos: (files: File[]) => void;
  onCancel: () => void;
  onChoose: () => void;
  chooseLabel?: string;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  // phones: rear camera for clothes; computers: the webcam (it faces the user)
  const [facing, setFacing] = useState<"user" | "environment">(() => (purpose === "garment" && isPhone() ? "environment" : "user"));
  const [problem, setProblem] = useState<Problem | null>(null);
  const [ready, setReady] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [review, setReview] = useState<Shot | null>(null);
  const [shots, setShots] = useState<Shot[]>([]);
  const [count, setCount] = useState<number | null>(null);
  const [delay, setDelay] = useState(5);
  const [cameras, setCameras] = useState(1);
  const urls = useRef<string[]>([]);
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    box.current?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, []);

  const stop = useCallback(() => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
    setReady(false);
  }, []);

  useEffect(() => {
    let live = true;
    setProblem(null);
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) return setProblem("unsupported");
      try {
        stop();
        const s = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1920 } },
          audio: false,
        });
        if (!live) return s.getTracks().forEach((t) => t.stop());
        stream.current = s;
        s.getVideoTracks()[0]?.addEventListener("ended", () => live && setProblem("busy"));
        if (video.current) {
          video.current.srcObject = s;
          await video.current.play().catch(() => {});
        }
        setReady(true);
        navigator.mediaDevices
          .enumerateDevices()
          .then((d) => live && setCameras(d.filter((x) => x.kind === "videoinput").length))
          .catch(() => {});
      } catch (e) {
        if (live) setProblem(problemOf(e));
      }
    })();
    return () => {
      live = false;
      stop();
    };
  }, [facing, attempt, stop]);

  // stop the camera while the page is hidden; start again when it comes back
  useEffect(() => {
    const vis = () => (document.hidden ? stop() : setAttempt((a) => a + 1));
    document.addEventListener("visibilitychange", vis);
    return () => document.removeEventListener("visibilitychange", vis);
  }, [stop]);

  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const shoot = useCallback(() => {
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
    c.toBlob(
      (b) => {
        if (!b) return;
        const file = new File([b], `camera-${Date.now()}.jpg`, { type: "image/jpeg" });
        const url = URL.createObjectURL(b);
        urls.current.push(url);
        setReview({ file, url });
      },
      "image/jpeg",
      0.92,
    );
  }, [facing]);

  useEffect(() => {
    if (count === null) return;
    if (count === 0) {
      shoot();
      setCount(null);
      return;
    }
    const t = setTimeout(() => setCount(count - 1), 1000);
    return () => clearTimeout(t);
  }, [count, shoot]);

  const finish = (list: Shot[]) => {
    stop();
    onPhotos(list.map((s) => s.file));
  };

  const take = () => (purpose === "person" ? setCount(delay) : shoot());

  if (problem)
    return (
      <section className="camera" aria-live="polite">
        <p className="message is-error" role="alert">
          {PROBLEM[problem]}
        </p>
        <div className="row">
          <button className="btn btn-primary" onClick={onChoose}>
            {chooseLabel}
          </button>
          {(problem === "busy" || problem === "other") && (
            <button className="btn" onClick={() => setAttempt((a) => a + 1)}>
              Try the camera again
            </button>
          )}
          {shots.length > 0 && (
            <button className="btn" onClick={() => finish(shots)}>
              Use {shots.length} {shots.length === 1 ? "photo" : "photos"}
            </button>
          )}
          <button className="btn" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </section>
    );

  return (
    <section ref={box} className={`camera camera-${purpose}`} aria-label="Camera">
      <div className="camera-view">
        <video ref={video} playsInline muted className={facing === "user" ? "mirror" : ""} aria-label="Camera preview" />
        {review && (
          // eslint-disable-next-line @next/next/no-img-element
          <img className="camera-shot" src={review.url} alt="The photo you just took" />
        )}
        {!review && purpose === "person" && (
          <svg className="outline" viewBox="0 0 100 200" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
            <path
              d="M50 14c7 0 12 6 12 13s-5 14-12 14-12-7-12-14 5-13 12-13zM36 44c-8 2-13 7-15 16l-6 42 7 2 8-36 2 40-2 74h10l3-62 7 0 3 62h10l-2-74 2-40 8 36 7-2-6-42c-2-9-7-14-15-16z"
              fill="none"
              stroke="white"
              strokeWidth="0.9"
              strokeDasharray="3 2"
            />
          </svg>
        )}
        {!review && (
          <p className="camera-hint">
            {!ready
              ? "Starting the camera…"
              : purpose === "person"
                ? "Fit your whole body inside the outline, feet included. Prop the camera up and step back."
                : "One piece at a time, laid flat or hung up, in good light. Fill most of the frame."}
          </p>
        )}
        {count !== null && (
          <div className="countdown" aria-live="assertive">
            {count}
          </div>
        )}
      </div>

      {shots.length > 0 && (
        <ul className="camera-strip" aria-label="Photos taken">
          {shots.map((s, i) => (
            <li key={s.url}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={s.url} alt={`Photo ${i + 1}`} />
              <button className="icon-btn" aria-label={`Remove photo ${i + 1}`} onClick={() => setShots((all) => all.filter((x) => x !== s))}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      {review ? (
        <div className="row">
          {multiple ? (
            <>
              <button className="btn btn-primary" onClick={() => finish([...shots, review])}>
                Use {shots.length + 1} {shots.length ? "photos" : "photo"}
              </button>
              <button
                className="btn"
                onClick={() => {
                  setShots((s) => [...s, review]);
                  setReview(null);
                }}
              >
                Keep and take another
              </button>
            </>
          ) : (
            <button className="btn btn-primary" onClick={() => finish([review])}>
              Use photo
            </button>
          )}
          <button className="btn" onClick={() => setReview(null)}>
            Retake
          </button>
        </div>
      ) : (
        <div className="row">
          <button className="btn btn-primary" onClick={take} disabled={!ready || count !== null}>
            {count !== null ? "Get ready…" : purpose === "person" ? `Take photo in ${delay} s` : "Take photo"}
          </button>
          {purpose === "person" && (
            <select aria-label="Timer" value={delay} onChange={(e) => setDelay(Number(e.target.value))}>
              {[3, 5, 10].map((d) => (
                <option key={d} value={d}>
                  {d} s timer
                </option>
              ))}
            </select>
          )}
          {cameras > 1 && (
            <button className="btn" onClick={() => setFacing(facing === "user" ? "environment" : "user")}>
              Switch camera
            </button>
          )}
          {shots.length > 0 && (
            <button className="btn" onClick={() => finish(shots)}>
              Use {shots.length} {shots.length === 1 ? "photo" : "photos"}
            </button>
          )}
          <button
            className="btn"
            onClick={() => {
              stop();
              onCancel();
            }}
          >
            Cancel
          </button>
        </div>
      )}
    </section>
  );
}
