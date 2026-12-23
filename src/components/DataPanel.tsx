"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { all, del, getMeta, onStoreChange, put, setMeta, wipeAll } from "@/lib/closet/db";
import type { Memory, Settings } from "@/lib/model";
import { exportAll, importAll } from "@/lib/backup";
import { download } from "@/lib/looks";
import { findPlace } from "@/lib/weather";
import { refreshQuota, setApp, useApp } from "@/lib/app/state";
import { CloseButton, Sheet } from "./ui/Sheet";

export function DataPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [mem, setMem] = useState<Memory[]>([]);
  const [settings, setSettings] = useState<Settings>({});
  const [newMem, setNewMem] = useState("");
  const [city, setCity] = useState("");
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState("");
  const [wipe, setWipe] = useState(false);
  const quota = useApp((s) => s.quota);
  const file = useRef<HTMLInputElement>(null);
  const titleId = useId();

  const load = useCallback(async () => {
    setMem((await all<Memory>("memory")).sort((a, b) => a.createdAt - b.createdAt));
    setSettings((await getMeta<Settings>("settings")) ?? {});
  }, []);
  useEffect(() => {
    load();
    refreshQuota();
    return onStoreChange((s) => (s === "memory" || s === "meta") && load());
  }, [load]);

  if (!open) return null;
  const saveSettings = (p: Partial<Settings>) => setMeta("settings", { ...settings, ...p });

  return (
    <Sheet onClose={onClose} labelledBy={titleId}>
      <header className="sheet-head">
        <div>
          <p className="card-index">Settings</p>
          <h2 id={titleId}>Your data and style memory</h2>
        </div>
        <CloseButton onClick={onClose} />
      </header>
      {msg && (
        <p className="message" role="status">
          {msg}
        </p>
      )}

      <section>
        <h3>What the stylist remembers</h3>
        <p className="muted small">The stylist reads this before every answer. Correct or erase anything.</p>
        {mem.length === 0 && <p className="muted">Nothing yet.</p>}
        <ul className="memory">
          {mem.map((m) => (
            <li key={m.id}>
              <span className="badge">{m.kind}</span>
              <input defaultValue={m.text} aria-label="Memory" maxLength={160} onBlur={(e) => e.target.value.trim() && e.target.value !== m.text && put("memory", { ...m, text: e.target.value.trim(), source: "you" })} />
              <button className="icon-btn danger" aria-label={`Forget: ${m.text}`} onClick={() => del("memory", m.id)}>
                ×
              </button>
            </li>
          ))}
        </ul>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (!newMem.trim()) return;
            put("memory", { id: crypto.randomUUID(), text: newMem.trim().slice(0, 160), kind: "rule", source: "you", createdAt: Date.now() } satisfies Memory);
            setNewMem("");
          }}
        >
          <input value={newMem} onChange={(e) => setNewMem(e.target.value)} placeholder="e.g. I prefer flat shoes" aria-label="Add a preference" />
          <button className="btn btn-small" type="submit">
            Add
          </button>
          {mem.length > 0 && (
            <button type="button" className="btn btn-small" onClick={async () => (await Promise.all(mem.map((m) => del("memory", m.id))), setMeta("rejected", []))}>
              Erase all memory
            </button>
          )}
        </form>
        <div className="field-grid">
          <label className="field">
            <span>How you like to dress (your words)</span>
            <input defaultValue={settings.dressStyle ?? ""} placeholder="e.g. menswear, womenswear, both, mostly Indian wear" maxLength={80} onBlur={(e) => saveSettings({ dressStyle: e.target.value.trim() || undefined })} />
          </label>
          <label className="field">
            <span>City for weather {settings.city ? `(now: ${settings.city.name})` : ""}</span>
            <span className="row tight">
              <input value={city} onChange={(e) => setCity(e.target.value)} placeholder="City" />
              <button
                className="btn btn-small"
                disabled={!city.trim()}
                onClick={async () => {
                  const f = await findPlace(city).catch(() => []);
                  if (!f.length) return setMsg(`No place called “${city}” was found.`);
                  await saveSettings({ city: f[0] });
                  setCity("");
                  setMsg(`City set to ${f[0].name}${f[0].country ? ", " + f[0].country : ""}.`);
                }}
              >
                Set
              </button>
            </span>
          </label>
        </div>
      </section>

      <section>
        <h3>Allowance today</h3>
        {quota ? (
          <ul className="plain">
            <li>
              Try-ons left for you: <strong>{quota.remaining.tryon}</strong> of {quota.remaining.tryonLimit}
              {quota.clothsy.credits !== null ? ` (the service has ${quota.clothsy.credits} credits in total)` : ""}
            </li>
            <li>Stylist requests left: {quota.remaining.model}</li>
            <li>Voice sessions left: {quota.remaining.live}</li>
            <li>Turning views left: {quota.remaining.gpu}</li>
            {!quota.durable && <li className="muted small">This server counts in memory only (development), so counts reset when it restarts.</li>}
            {quota.judge && <li>Access code active: you are using the reserved allowance.</li>}
          </ul>
        ) : (
          <p className="muted">Could not load the numbers.</p>
        )}
        {!quota?.judge && (
          <form
            className="row"
            onSubmit={async (e) => {
              e.preventDefault();
              const r = await fetch("/api/access", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
              const j = await r.json().catch(() => ({}));
              setMsg(r.ok ? "Access code accepted." : (j.error ?? "That code did not work."));
              setCode("");
              refreshQuota();
            }}
          >
            <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Judges’ access code" aria-label="Access code" autoComplete="off" />
            <button className="btn btn-small" type="submit" disabled={!code.trim()}>
              Use code
            </button>
          </form>
        )}
      </section>

      <section>
        <h3>Your data</h3>
        <p className="muted small">
          Your closet, photos, try-ons, looks and plans are kept only in this browser. There is no account. Clearing this site’s data in the browser removes them, so export a copy if you want to keep it.
        </p>
        <div className="row">
          <button
            className="btn btn-small"
            onClick={async () => {
              setMsg("Preparing the export…");
              download(await exportAll(), `chic-compile-${new Date().toISOString().slice(0, 10)}.json`);
              setMsg("Exported. The file contains your photos: keep it private.");
            }}
          >
            Export everything
          </button>
          <button className="btn btn-small" onClick={() => file.current?.click()}>
            Import
          </button>
          <input
            ref={file}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              try {
                const n = await importAll(f);
                setMsg(`Imported ${n} items.`);
              } catch (err) {
                setMsg(err instanceof Error ? err.message : "Import failed.");
              }
            }}
          />
          <a className="btn btn-small" href="/privacy">
            Privacy
          </a>
        </div>
        <div className="row danger-row">
          {wipe ? (
            <>
              <span>Delete every photo, garment, look, plan and memory from this browser?</span>
              <button
                className="btn btn-danger btn-small"
                onClick={async () => {
                  await wipeAll();
                  setApp({ personId: null });
                  setWipe(false);
                  setMsg("Everything was deleted from this browser.");
                }}
              >
                Delete everything
              </button>
              <button className="btn btn-small" onClick={() => setWipe(false)}>
                Keep
              </button>
            </>
          ) : (
            <button className="btn btn-small" onClick={() => setWipe(true)}>
              Delete everything…
            </button>
          )}
        </div>
      </section>
    </Sheet>
  );
}
