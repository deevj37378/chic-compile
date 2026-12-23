"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { listGarments, onClosetChange } from "@/lib/closet/db";
import { TYPE_LABEL, type Garment } from "@/lib/closet/types";
import { LIGHTING_LABEL, type Lighting } from "@/lib/model";
import { SLOT_OF, tryOnSlot } from "@/lib/outfits/rules";
import { setApp, useApp } from "@/lib/app/state";
import { cancelOutfit, clearOutfit, decideBadLayer, markWorn, saveLook, wearOutfit } from "@/lib/app/outfit";
import { askStylist } from "./ui/events";
import { onTurnStatus, startTurnaround, turnStatus, TURN_ANGLES } from "@/lib/figure/turnaround";
import { useBlobUrl } from "./ui/useBlobUrl";

const sec = (ms?: number) => (ms === undefined ? "–" : `${(ms / 1000).toFixed(1)} s`);

export function AtelierCard() {
  const personId = useApp((s) => s.personId);
  const o = useApp((s) => s.outfit);
  const turn = useApp((s) => s.turn);
  const turnMax = useApp((s) => s.turnMax);
  const lighting = useApp((s) => s.lighting);
  const quota = useApp((s) => s.quota);
  const [closet, setCloset] = useState<Garment[]>([]);
  const [picking, setPicking] = useState(false);
  const [sel, setSel] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [name, setName] = useState("");
  const ts = useSyncExternalStore(onTurnStatus, turnStatus, () => null);

  useEffect(() => {
    const load = () => listGarments().then(setCloset).catch(() => {});
    load();
    return onClosetChange(load);
  }, []);
  const byId = useMemo(() => new Map(closet.map((g) => [g.id, g])), [closet]);

  if (!personId)
    return (
      <div className="atelier-card">
        <p>Add a full-length photo of yourself, or use the AI-generated sample model, to see clothes on you here.</p>
        <div className="card-actions">
          <button className="btn btn-primary" onClick={() => setApp({ panel: "people" })}>
            Add your photo
          </button>
        </div>
      </div>
    );

  const running = o.status === "running";
  const checking = o.status === "done" && o.checks.length < o.steps.length && !o.checkErrors.length;
  const checks = o.checks.filter(Boolean) as NonNullable<(typeof o.checks)[number]>[];
  const score = checks.length ? Math.round(checks.reduce((s, c) => s + c.score, 0) / checks.length) : null;
  const wearable = closet.filter((g) => tryOnSlot(g.type) && (g.status ?? "available") === "available");
  const left = quota?.remaining.tryon;

  const toggle = (id: string) => {
    const g = byId.get(id)!;
    setSel((cur) => {
      if (cur.includes(id)) return cur.filter((x) => x !== id);
      const slot = SLOT_OF[g.type];
      // one piece per role; a one-piece replaces top and bottom
      let next = cur.filter((x) => SLOT_OF[byId.get(x)!.type] !== slot);
      if (slot === "onePiece") next = next.filter((x) => !["top", "bottom"].includes(SLOT_OF[byId.get(x)!.type]));
      if (slot === "top" || slot === "bottom") next = next.filter((x) => SLOT_OF[byId.get(x)!.type] !== "onePiece");
      return [...next, id];
    });
  };

  return (
    <div className="atelier-card">
      {o.garmentIds.length > 0 && (
        <ol className="layers" aria-label="Outfit layers">
          {o.garmentIds.map((id, i) => {
            const g = byId.get(id);
            const st = o.steps[i] ? (o.checks[i] ? "checked" : "done") : o.working === i && running ? "working" : "waiting";
            const c = o.checks[i];
            return (
              <li key={id} className={`layer layer-${st}`}>
                <span className="layer-dot" aria-hidden="true" />
                <span className="layer-name">{g?.name ?? "Deleted piece"}</span>
                <span className="layer-state">
                  {st === "working" && "putting on…"}
                  {st === "waiting" && "next"}
                  {st === "done" && "checking…"}
                  {st === "checked" && c && (c.pass || o.accepted?.includes(i) ? "looks right" : "not right")}
                  {!o.steps[i] && o.failedCheck?.index === i && "left off"}
                </span>
              </li>
            );
          })}
          {o.extraIds.map((id) => (
            <li key={id} className="layer layer-extra">
              <span className="layer-dot" aria-hidden="true" />
              <span className="layer-name">{byId.get(id)?.name}</span>
              <span className="layer-state">shown beside you</span>
            </li>
          ))}
        </ol>
      )}

      {o.message && o.status !== "idle" && (
        <p className={`status status-${o.status}`} role="status">
          {running && <span className="dotdot" aria-hidden="true" />} {o.message}
        </p>
      )}
      {o.status === "error" && o.error && (
        <div className="row">
          {o.error.retry && (
            <button className="btn btn-small" onClick={() => wearOutfit([...o.garmentIds, ...o.extraIds], { engine: o.engine })}>
              Try again
            </button>
          )}
          {o.engine === "clothsy" && quota?.backup?.available && ["INSUFFICIENT_CREDITS", "UNAVAILABLE", "DAILY_LIMIT", "SITE_LIMIT", "CONNECTION_ERROR"].includes(o.error.code) && (
            <button className="btn btn-small" onClick={() => wearOutfit([...o.garmentIds, ...o.extraIds], { engine: "fashn" })}>
              Try the free backup (lower resolution)
            </button>
          )}
        </div>
      )}
      {o.badLayer && (
        <div className="bad-layer" role="alertdialog" aria-labelledby="bad-layer-title">
          <p id="bad-layer-title">
            <strong>The {o.badLayer.name} is not right:</strong> {o.badLayer.issues.join(" ") || "it does not match the garment."}
          </p>
          <p className="small muted">Nothing is built on it until you choose.</p>
          <div className="row">
            {o.badLayer.canRetry && (
              <button className="btn btn-primary btn-small" onClick={() => decideBadLayer("retry")}>
                Try this layer again (1 try-on)
              </button>
            )}
            <button className="btn btn-small" onClick={() => decideBadLayer("continue")}>
              Keep it and continue
            </button>
            <button className="btn btn-small" onClick={() => decideBadLayer("stop")}>
              Stop here
            </button>
          </div>
        </div>
      )}
      {o.failedCheck && !o.badLayer && (
        <p className="note">
          The {byId.get(o.garmentIds[o.failedCheck.index])?.name ?? `layer ${o.failedCheck.index + 1}`} was not right ({o.failedCheck.issues.join(" ") || "it did not match the garment"}), so it was left off. A clearer photo of the piece on its own usually helps.
        </p>
      )}

      {(o.steps.length > 0 || running) && (
        <details className="details-link">
          <summary>Details</summary>
        <dl className="metrics" aria-label="Try-on measurements">
          {o.timings.cached && o.status === "done" ? (
            <div style={{ gridColumn: "span 2" }}>
              <dt>Reused</dt>
              <dd title="Made earlier and kept on this device; no try-on spent">
                made earlier in {sec(o.steps.reduce((t, s) => t + (s.timings.engineMs ?? 0) + (s.timings.uploadMs ?? 0), 0))}
              </dd>
            </div>
          ) : (
            <>
              <div>
                <dt title="From pressing Try on to the first newly made layer on screen (layers made earlier are reused instantly)">First new image</dt>
                <dd>{sec(o.timings.firstImageMs)}</dd>
              </div>
              <div>
                <dt>Final look</dt>
                <dd>{o.status === "done" ? sec(o.timings.totalMs) : "…"}</dd>
              </div>
            </>
          )}
          <div>
            <dt>Match</dt>
            <dd>{score !== null ? `${score}/100` : checking || running ? "checking" : "–"}</dd>
          </div>
          <div>
            <dt>Engine</dt>
            <dd>{o.engine === "clothsy" ? "Clothsy" : "FASHN"}</dd>
          </div>
        </dl>
        </details>
      )}

      {running && (
        <div className="row">
          <button className="btn btn-small" onClick={cancelOutfit}>
            Stop
          </button>
        </div>
      )}

      {o.steps.length > 0 && !running && (
        <>
          <div className="turn-control">
            <label htmlFor="turn">Turn</label>
            {turnMax > 0 ? (
              <input id="turn" type="range" min={-turnMax} max={turnMax} step={1} value={turn} onChange={(e) => setApp({ turn: Number(e.target.value) })} aria-valuetext={`${Math.round(turn)} degrees`} />
            ) : ts?.running && ts.key === o.steps.at(-1)?.key ? (
              <span className="small" role="status">
                <span className="dotdot" aria-hidden="true" /> Making the side views: {ts.done} of {ts.total} (about 30–60 s each). You can keep browsing.
              </span>
            ) : (
              <span className="row tight">
                <button className="btn btn-small" onClick={() => startTurnaround(o.steps.at(-1)!)}>
                  Make it turn (±90°)
                </button>
                <span className="muted small">{ts?.error && ts.key === o.steps.at(-1)?.key ? ts.error : `Uses ${TURN_ANGLES.length} free GPU runs. Only the front is the try-on itself; the side views are generated and the far side is mirrored.`}</span>
              </span>
            )}
          </div>
          <div className="seg" role="radiogroup" aria-label="Lighting">
            {(Object.keys(LIGHTING_LABEL) as Lighting[]).map((l) => (
              <button key={l} role="radio" aria-checked={lighting === l} className={lighting === l ? "is-on" : ""} onClick={() => setApp({ lighting: l })}>
                {LIGHTING_LABEL[l]}
              </button>
            ))}
          </div>
          <div className="row">
            <input className="look-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Name this look" maxLength={60} aria-label="Look name" />
            <button
              className="btn btn-primary btn-small"
              onClick={async () => {
                const l = await saveLook(name);
                setNote(l ? `Saved to the Lookbook as “${l.name}”.` : "Nothing to save yet.");
                // saving a look also makes its turning views (cached, never made twice)
                if (l && o.steps.length && (quota?.remaining.gpu ?? 0) >= TURN_ANGLES.length) startTurnaround(o.steps.at(-1)!);
              }}
            >
              {o.lookId ? "Update look" : "Save look"}
            </button>
            <button
              className="btn btn-small"
              onClick={async () => {
                await markWorn([...o.garmentIds, ...o.extraIds]);
                setNote("Recorded as worn today.");
              }}
            >
              I wore this today
            </button>
          </div>
          <div className="row">
            <button className="btn btn-small" onClick={() => askStylist("What do you think of this look on me? Be specific about the clothes.")}>
              Ask the stylist
            </button>
            <button className="btn btn-small" onClick={() => askStylist("As my designer, give me safe, elevated and bold versions of this outfit from my own clothes.")}>
              Designer versions
            </button>
            <button className="btn btn-small" onClick={clearOutfit}>
              Back to my photo
            </button>
          </div>
        </>
      )}
      {note && (
        <p className="message" role="status">
          {note}
        </p>
      )}

      {!running && (
        <div className="picker">
          <button className="btn btn-small" aria-expanded={picking} onClick={() => setPicking(!picking)}>
            {picking ? "Close the picker" : o.steps.length ? "Change the outfit" : "Pick clothes to try on"}
          </button>
          {picking &&
            (wearable.length === 0 ? (
              <p className="muted small">No available clothes yet. Add some in the Closet first.</p>
            ) : (
              <>
                <ul className="pick-grid">
                  {wearable.map((g) => (
                    <PickItem key={g.id} g={g} on={sel.includes(g.id)} onClick={() => toggle(g.id)} />
                  ))}
                </ul>
                <div className="row">
                  <button
                    className="btn btn-primary btn-small"
                    disabled={!sel.length}
                    onClick={() => {
                      setPicking(false);
                      wearOutfit(sel, { confirmLast: async (n) => window.confirm(`This uses your last ${n === 1 ? "try-on" : `${n} try-ons`} for today. Go ahead?`) });
                    }}
                  >
                    Try on {sel.length ? `${sel.length} ${sel.length === 1 ? "piece" : "pieces"}` : ""}
                  </button>
                  {left !== undefined && <span className="muted small">{left} try-on{left === 1 ? "" : "s"} left today · layers made before are free</span>}
                </div>
              </>
            ))}
        </div>
      )}
      <p className="card-note">AI-generated visualisation. Not proof of fit.</p>
    </div>
  );
}

function PickItem({ g, on, onClick }: { g: Garment; on: boolean; onClick: () => void }) {
  const url = useBlobUrl(g.image);
  return (
    <li>
      <button className={`pick ${on ? "is-on" : ""}`} aria-pressed={on} onClick={onClick} title={`${g.name} (${TYPE_LABEL[g.type]})`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {url && <img src={url} alt="" />}
        <span>{g.name}</span>
      </button>
    </li>
  );
}
