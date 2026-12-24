"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { getMeta, listGarments, onStoreChange, patch, setMeta } from "@/lib/closet/db";
import type { DayPlan, Look, Settings } from "@/lib/model";
import { removeWithUndo } from "@/lib/undo";
import { listLooks, listPlans, markWorn, planDay, unplanDay, wearLook } from "@/lib/app/outfit";
import { setApp, useApp } from "@/lib/app/state";
import { download, labelledImage, lookImage } from "@/lib/looks";
import { describe, findPlace, forecast, type DayWeather } from "@/lib/weather";
import { CloseButton, Sheet } from "./ui/Sheet";
import { useBlobUrl } from "./ui/useBlobUrl";

function useLookUrl(look: Look | undefined) {
  const [blob, setBlob] = useState<Blob | null>(null);
  useEffect(() => {
    if (look) lookImage(look).then(setBlob);
  }, [look]);
  return useBlobUrl(blob);
}

/** The visitor's own calendar date (not UTC: in India the day starts 5½ hours earlier). */
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function LookbookPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [looks, setLooks] = useState<Look[]>([]);
  const [plans, setPlans] = useState<DayPlan[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [sel, setSel] = useState<string[]>([]);
  const [tab, setTab] = useState<"looks" | "week">("looks");
  const [city, setCity] = useState("");
  const [settings, setSettings] = useState<Settings>({});
  const [days, setDays] = useState<DayWeather[]>([]);
  const [wx, setWx] = useState("");
  const [msg, setMsg] = useState("");
  const outfit = useApp((s) => s.outfit);
  const startTab = useApp((s) => s.lookbookTab);
  // open on the tab that was asked for (the "Week planner" button opens the planner)
  useEffect(() => {
    if (open) setTab(startTab);
  }, [open, startTab]);
  const titleId = useId();

  const load = useCallback(async () => {
    setLooks(await listLooks());
    setPlans(await listPlans());
    setNames(Object.fromEntries((await listGarments()).map((g) => [g.id, g.name])));
    const s = (await getMeta<Settings>("settings")) ?? {};
    setSettings(s);
  }, []);
  useEffect(() => {
    load();
    return onStoreChange((s) => ["looks", "plans", "garments", "meta"].includes(s) && load());
  }, [load]);

  useEffect(() => {
    if (!settings.city) return setDays([]);
    setWx("Loading the forecast…");
    forecast(settings.city)
      .then((d) => (setDays(d), setWx("")))
      .catch((e) => setWx(e instanceof Error ? e.message : "No forecast."));
  }, [settings.city]);

  if (!open) return null;
  const week = Array.from({ length: 7 }, (_, i) => iso(new Date(Date.now() + i * 86400000)));

  const saveCity = async () => {
    setWx("Finding that place…");
    try {
      const found = await findPlace(city);
      if (!found.length) return setWx(`No place called “${city}” was found. Check the spelling or add the country.`);
      await setMeta("settings", { ...settings, city: found[0] });
      setCity("");
      setWx("");
    } catch (e) {
      setWx(e instanceof Error ? e.message : "The place search failed.");
    }
  };
  const useLocation = () => {
    if (!navigator.geolocation) return setWx("This browser cannot share a location. Type a city instead.");
    setWx("Asking for your location…");
    navigator.geolocation.getCurrentPosition(
      async (p) => {
        await setMeta("settings", { ...settings, city: { name: "Your location", lat: Math.round(p.coords.latitude * 100) / 100, lon: Math.round(p.coords.longitude * 100) / 100 } });
        setWx("");
      },
      () => setWx("Location was not shared. Type a city instead."),
      { maximumAge: 3600_000, timeout: 10000 },
    );
  };

  return (
    <Sheet onClose={onClose} labelledBy={titleId} wide>
      <div className="sheet-head">
        <div>
          <p className="card-index">03 · The Lookbook</p>
          <h2 id={titleId}>{tab === "looks" ? "Saved looks" : "Your week"}</h2>
        </div>
        <CloseButton onClick={onClose} />
      </div>
      <div className="seg" role="tablist">
        <button role="tab" aria-selected={tab === "looks"} className={tab === "looks" ? "is-on" : ""} onClick={() => setTab("looks")}>
          Looks ({looks.length})
        </button>
        <button role="tab" aria-selected={tab === "week"} className={tab === "week" ? "is-on" : ""} onClick={() => setTab("week")}>
          Week planner
        </button>
      </div>
      {msg && (
        <p className="message" role="status">
          {msg}
        </p>
      )}

      {tab === "looks" &&
        (looks.length === 0 ? (
          <div className="empty">
            <p className="empty-title">No saved looks yet</p>
            <p className="muted">Try an outfit on in the Atelier, then press “Save look”. It hangs here in a frame.</p>
          </div>
        ) : (
          <>
            <div className="row">
              <button className="btn btn-small" disabled={sel.length < 2} onClick={() => setApp({ compareIds: sel, panel: "compare" })}>
                Compare {sel.length > 1 ? sel.length : ""} side by side
              </button>
              <span className="muted small">Tick up to three looks to compare.</span>
            </div>
            <ul className="look-grid">
              {looks.map((l) => (
                <LookCard
                  key={l.id}
                  look={l}
                  names={names}
                  selected={sel.includes(l.id)}
                  onSelect={(on) => setSel((s) => (on ? [...s, l.id].slice(-3) : s.filter((x) => x !== l.id)))}
                  onWear={async () => {
                    onClose();
                    window.dispatchEvent(new CustomEvent("app:goto", { detail: 3 }));
                    await wearLook(l);
                  }}
                  onMsg={setMsg}
                />
              ))}
            </ul>
          </>
        ))}

      {tab === "week" && (
        <section>
          <div className="row">
            <span className="muted small">{settings.city ? `Weather for ${settings.city.name}${settings.city.country ? ", " + settings.city.country : ""}` : "Add a city for the forecast."}</span>
            <input value={city} onChange={(e) => setCity(e.target.value)} placeholder="City" aria-label="City" onKeyDown={(e) => e.key === "Enter" && saveCity()} />
            <button className="btn btn-small" onClick={saveCity} disabled={!city.trim()}>
              Set city
            </button>
            <button className="btn btn-small" onClick={useLocation}>
              Use my location
            </button>
          </div>
          {wx && <p className="muted small">{wx}</p>}
          <p className="muted small">
            Weather data by{" "}
            <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">
              Open-Meteo.com
            </a>{" "}
            (CC BY 4.0)
          </p>
          <ol className="week">
            {week.map((d) => {
              const p = plans.find((x) => x.date === d);
              const w = days.find((x) => x.date === d);
              const look = p?.lookId ? looks.find((l) => l.id === p.lookId) : undefined;
              return (
                <li key={d} className={`day ${p?.worn ? "is-worn" : ""}`}>
                  <p className="day-name">{new Date(d).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}</p>
                  <p className="day-wx">{w ? describe(w) : settings.city ? "no forecast" : ""}</p>
                  {look ? <DayThumb look={look} /> : null}
                  <p className="day-outfit">{look ? look.name : p?.garmentIds?.length ? p.garmentIds.map((id) => names[id] ?? "deleted").join(" · ") : "Nothing planned"}</p>
                  {p?.note && <p className="muted small">{p.note}</p>}
                  <div className="row tight">
                    {outfit.lookId || outfit.garmentIds.length ? (
                      <button className="btn btn-small" onClick={() => planDay(d, outfit.lookId ? { lookId: outfit.lookId, garmentIds: undefined } : { garmentIds: [...outfit.garmentIds, ...outfit.extraIds], lookId: undefined })}>
                        Plan current outfit
                      </button>
                    ) : null}
                    {p && (
                      <>
                        <button className="btn btn-small" onClick={() => markWorn(look ? [...look.garmentIds, ...look.extraIds] : (p.garmentIds ?? []), d)} disabled={d > iso(new Date())}>
                          {p.worn ? "Worn ✓" : "Mark worn"}
                        </button>
                        <button className="btn btn-small" onClick={() => unplanDay(d)}>
                          Clear
                        </button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
          <p className="muted small">Ask the stylist to “plan my week” to fill this from your closet and the forecast, without repeating pieces.</p>
        </section>
      )}
    </Sheet>
  );
}

function DayThumb({ look }: { look: Look }) {
  const url = useLookUrl(look);
  // eslint-disable-next-line @next/next/no-img-element
  return url ? <img className="day-img" src={url} alt="" /> : null;
}

function LookCard({ look, names, selected, onSelect, onWear, onMsg }: { look: Look; names: Record<string, string>; selected: boolean; onSelect: (b: boolean) => void; onWear: () => void; onMsg: (s: string) => void }) {
  const url = useLookUrl(look);
  const [confirm, setConfirm] = useState(false);
  return (
    <li className="look-card">
      <div className="look-img">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {url ? <img src={url} alt={`${look.name}, AI-generated`} /> : <span className="muted small">Image not available</span>}
        <span className="badge">AI-generated</span>
        <button className={`fav ${look.favourite ? "is-on" : ""}`} aria-pressed={look.favourite} aria-label="Favourite" onClick={() => patch<Look>("looks", look.id, { favourite: !look.favourite })}>
          ♥
        </button>
      </div>
      <input className="look-title" defaultValue={look.name} aria-label="Look name" maxLength={60} onBlur={(e) => e.target.value.trim() && patch<Look>("looks", look.id, { name: e.target.value.trim() })} />
      <p className="muted small">{[...look.garmentIds, ...look.extraIds].map((id) => names[id] ?? "deleted piece").join(" · ")}</p>
      <label className="check small">
        <input type="checkbox" checked={selected} onChange={(e) => onSelect(e.target.checked)} />
        <span>Compare</span>
      </label>
      <div className="row tight">
        <button className="btn btn-primary btn-small" onClick={onWear}>
          Wear again
        </button>
        <button
          className="btn btn-small"
          onClick={async () => {
            const b = await labelledImage(look);
            if (b) download(b, `${look.name.replace(/[^\w -]+/g, "").slice(0, 40) || "look"} (AI-generated).jpg`);
            else onMsg("This look's image is no longer on this device.");
          }}
        >
          Download
        </button>
        {confirm ? (
          <>
            <button className="btn btn-small btn-danger" onClick={() => removeWithUndo("looks", look.id, `“${look.name}”`)}>
              Delete
            </button>
            <button className="btn btn-small" onClick={() => setConfirm(false)}>
              Keep
            </button>
          </>
        ) : (
          <button className="btn btn-small" onClick={() => setConfirm(true)}>
            Delete…
          </button>
        )}
      </div>
    </li>
  );
}

export function ComparePanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const ids = useApp((s) => s.compareIds);
  const [looks, setLooks] = useState<Look[]>([]);
  const titleId = useId();
  useEffect(() => {
    listLooks().then((all) => setLooks(ids.map((id) => all.find((l) => l.id === id)).filter(Boolean) as Look[]));
  }, [ids]);
  if (!open) return null;
  return (
    <Sheet onClose={onClose} labelledBy={titleId} wide>
      <div className="sheet-head">
        <div>
          <p className="card-index">Compare</p>
          <h2 id={titleId}>Side by side</h2>
        </div>
        <CloseButton onClick={onClose} />
      </div>
      <div className="compare">
        {looks.map((l) => (
          <CompareItem key={l.id} look={l} />
        ))}
      </div>
      <p className="muted small">AI-generated visualisations, not proof of fit.</p>
    </Sheet>
  );
}

function CompareItem({ look }: { look: Look }) {
  const url = useLookUrl(look);
  return (
    <figure>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {url && <img src={url} alt={`${look.name}, AI-generated`} />}
      <figcaption>{look.name}</figcaption>
    </figure>
  );
}
