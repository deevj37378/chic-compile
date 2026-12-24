"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { removeWithUndo } from "@/lib/undo";
import { listGarments, onClosetChange, updateGarment } from "@/lib/closet/db";
import { ACCESSORY_SECTIONS, AVAILABILITY, AVAILABILITY_LABEL, FORMALITY, GARMENT_TYPES, isAccessory, SEASONS, TYPE_LABEL, WARDROBE_SECTIONS, type Availability, type Garment, type GarmentType } from "@/lib/closet/types";
import { combinations, duplicates, SLOT_OF, today, wearStats } from "@/lib/outfits/rules";
import { markWorn, wearOutfit } from "@/lib/app/outfit";
import { setApp } from "@/lib/app/state";
import { AddClothes } from "./AddClothes";
import { Sheet } from "../ui/Sheet";
import { askStylist } from "../ui/events";
import { Camera } from "../ui/Camera";

type View = { kind: "list" } | { kind: "add"; files?: File[] | null } | { kind: "detail"; id: string };
/** A garment photo shown like a product shot: the cut-out on a soft studio background. */
function GarmentCard({ g, thumb, onOpen }: { g: Garment; thumb?: string; onOpen: () => void }) {
  const w = wearStats(g);
  const st = g.status ?? "available";
  return (
    <li className="product">
      <button className={`product-card ${st !== "available" ? "is-away" : ""}`} onClick={onOpen}>
        <span className="product-img">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {thumb && <img src={thumb} alt="" loading="lazy" decoding="async" />}
          {st !== "available" && <span className="product-flag">{AVAILABILITY_LABEL[st]}</span>}
          {st === "available" && w.neglected && <span className="product-flag is-soft">Not worn lately</span>}
          {g.needsPhoto && <span className="product-flag">Needs a new photo</span>}
        </span>
        <span className="product-name">{g.name}</span>
        <span className="product-meta">
          <span className="swatch" style={{ background: g.colourHex }} aria-hidden="true" />
          {g.colour || TYPE_LABEL[g.type]}
          {w.wears ? ` · worn ${w.wears}×` : ""}
        </span>
      </button>
    </li>
  );
}

function useThumbs(items: Garment[]) {
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  useEffect(() => {
    setThumbs((old) => {
      const next: Record<string, string> = {};
      for (const it of items) next[it.id] = old[it.id] ?? URL.createObjectURL(it.image);
      for (const [id, url] of Object.entries(old)) if (!next[id]) URL.revokeObjectURL(url);
      return next;
    });
  }, [items]);
  return thumbs;
}

export function ClosetPanel({ open, onClose, focusId, files, wishlist, accessories, add }: { open: boolean; onClose: () => void; focusId?: string | null; files?: File[] | null; wishlist?: boolean; accessories?: boolean; add?: boolean }) {
  const [items, setItems] = useState<Garment[]>([]);
  const [view, setView] = useState<View>({ kind: "list" });
  const [q, setQ] = useState("");
  const [group, setGroup] = useState("all");
  const [status, setStatus] = useState<"any" | Availability>("any");
  const titleId = useId();
  const refresh = useCallback(() => listGarments().then(setItems).catch(() => {}), []);
  useEffect(() => {
    refresh();
    return onClosetChange(refresh);
  }, [refresh]);
  const thumbs = useThumbs(items);

  useEffect(() => {
    if (!open) return;
    if (files?.length) setView({ kind: "add", files });
    else if (focusId) setView({ kind: "detail", id: focusId });
    else if (wishlist || add) setView({ kind: "add" });
    else setView({ kind: "list" });
  }, [open, focusId, files, wishlist, add]);

  const sections = accessories ? ACCESSORY_SECTIONS : WARDROBE_SECTIONS;
  const owned = items.filter((g) => !!g.wishlist === !!wishlist && (wishlist || isAccessory(g.type) === !!accessories));
  useEffect(() => setGroup("all"), [accessories]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    const sec = sections.find((x) => x.id === group);
    return owned.filter((g) => {
      if (sec && !sec.types.includes(g.type)) return false;
      if (status !== "any" && (g.status ?? "available") !== status) return false;
      if (s && !`${g.name} ${g.colour} ${g.pattern} ${g.fabric} ${TYPE_LABEL[g.type]} ${g.brand ?? ""}`.toLowerCase().includes(s)) return false;
      return true;
    });
  }, [owned, q, group, status, sections]);
  const dups = useMemo(() => duplicates(owned), [owned]);

  if (!open) return null;
  const detail = view.kind === "detail" ? items.find((g) => g.id === view.id) : undefined;

  return (
    <Sheet onClose={onClose} labelledBy={titleId} wide>
      <div className="sheet-head">
        <div>
          <p className="card-index">{wishlist ? "Not owned: trying" : "01 · The Closet"}</p>
          <h2 id={titleId}>{view.kind === "add" ? (wishlist ? "Add something to try" : accessories ? "Add accessories" : "Add clothes") : detail ? detail.name : wishlist ? "Thinking of buying" : accessories ? "Your accessories" : "Your wardrobe"}</h2>
        </div>
        <div className="row tight">
          {view.kind !== "list" && (
            <button className="btn btn-small" onClick={() => setView({ kind: "list" })}>
              ← All {wishlist ? "items" : "clothes"}
            </button>
          )}
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      </div>

      {view.kind === "add" && <AddClothes wishlist={wishlist} files={view.files} onSaved={(ids) => setView(ids.length === 1 ? { kind: "detail", id: ids[0] } : { kind: "list" })} />}

      {view.kind === "detail" && detail && <GarmentDetail g={detail} thumb={thumbs[detail.id]} all={owned} onDeleted={() => setView({ kind: "list" })} onClose={onClose} />}
      {view.kind === "detail" && !detail && <p className="muted">This piece was deleted.</p>}

      {view.kind === "list" && (
        <>
          <div className="closet-tools">
            <button className="btn btn-primary" onClick={() => setView({ kind: "add" })}>
              {wishlist ? "Add a product photo" : accessories ? "Add accessories" : "Add clothes"}
            </button>
            <label className="search">
              <span className="visually-hidden">Search</span>
              <input type="search" value={q} placeholder="Search name, colour, fabric…" onChange={(e) => setQ(e.target.value)} />
            </label>
            <select aria-label="Availability" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
              <option value="any">Any availability</option>
              {AVAILABILITY.map((a) => (
                <option key={a} value={a}>
                  {AVAILABILITY_LABEL[a]}
                </option>
              ))}
            </select>
          </div>
          <div className="chips" role="group" aria-label="Show">
            {[{ id: "all", label: "All" }, ...sections.filter((sec) => owned.some((g) => sec.types.includes(g.type)))].map((g) => (
              <button key={g.id} aria-pressed={group === g.id} className={`chip ${group === g.id ? "is-on" : ""}`} onClick={() => setGroup(g.id)}>
                {g.label}
              </button>
            ))}
          </div>
          {dups.length > 0 && !wishlist && (
            <p className="note">
              Possible duplicates: {dups.slice(0, 3).map(([a, b]) => `${a.name} and ${b.name}`).join("; ")}. Check whether you own both, or delete one.
            </p>
          )}
          {owned.length === 0 ? (
            <div className="empty">
              <p className="empty-title">{wishlist ? "Nothing here yet" : "Your closet is empty"}</p>
              <p className="muted">
                {wishlist
                  ? "Add a photo or screenshot of something you might buy, then try it on with your own clothes."
                  : accessories
                    ? "Add photos of your bags, belts, watches, jewellery, sunglasses, hats and scarves: one piece per photo, laid flat or held up on its own. Everyday glasses stay part of your own photo."
                    : "Add photos of your clothes: one piece per photo gives the best try-ons. Everything stays in this browser."}
              </p>
            </div>
          ) : shown.length === 0 ? (
            <p className="muted">Nothing matches. Clear the search or filters.</p>
          ) : (
            <div className="product-sections">
              {(wishlist ? [{ id: "all", label: "", types: owned.map((g) => g.type) }] : sections).map((sec) => {
                const list = shown.filter((g) => sec.types.includes(g.type));
                if (!list.length) return null;
                return (
                  <section key={sec.id} className="product-section" aria-label={sec.label || "Items"}>
                    {sec.label && (
                      <h3>
                        {sec.label} <span className="count">{list.length}</span>
                      </h3>
                    )}
                    <ul className="product-grid">
                      {list.map((g) => (
                        <GarmentCard key={g.id} g={g} thumb={thumbs[g.id]} onOpen={() => setView({ kind: "detail", id: g.id })} />
                      ))}
                    </ul>
                  </section>
                );
              })}
            </div>
          )}
        </>
      )}
    </Sheet>
  );
}

function GarmentDetail({ g, thumb, all, onDeleted, onClose }: { g: Garment; thumb?: string; all: Garment[]; onDeleted: () => void; onClose: () => void }) {
  const w = wearStats(g);
  const [confirmDel, setConfirmDel] = useState(false);
  const [wornDate, setWornDate] = useState(today());
  const [msg, setMsg] = useState("");
  const up = (p: Partial<Garment>) => updateGarment(g.id, p);
  const similar = useMemo(() => (g.wishlist ? [] : duplicates([g, ...all.filter((x) => x.id !== g.id)]).filter(([a]) => a.id === g.id).map(([, b]) => b)), [g, all]);
  const wearable = SLOT_OF[g.type] !== "extra" && SLOT_OF[g.type] !== "shoes";

  return (
    <div className="detail">
      <div className="detail-img checker">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {thumb && <img src={thumb} alt={g.name} />}
        {g.wishlist && <span className="badge">Not owned yet</span>}
      </div>
      <div className="detail-body">
        <div className="row">
          {wearable && (
            <button
              className="btn btn-primary"
              onClick={() => {
                onClose();
                askStylist(g.wishlist ? `I'm thinking of buying "${g.name}" (id ${g.id}). Try it on me with my own clothes and tell me honestly if it adds anything to my closet.` : `Style my ${g.name} (id ${g.id}) for me.`);
              }}
            >
              {g.wishlist ? "Try it with my clothes" : "Style this"}
            </button>
          )}
          {wearable && !g.wishlist && (
            <button
              className="btn"
              onClick={() => {
                onClose();
                askStylist(`Rescue my ${g.name} (id ${g.id}): build three outfits around it.`);
              }}
            >
              Rescue: 3 outfits
            </button>
          )}
          {wearable && (
            <button
              className="btn"
              onClick={async () => {
                onClose();
                window.dispatchEvent(new CustomEvent("app:goto", { detail: 3 }));
                const r = await wearOutfit([g.id]);
                if (!r.ok) setApp({});
              }}
            >
              Try on alone
            </button>
          )}
        </div>

        {(g.needsPhoto || g.fromWorn || g.visibility === "partial") && (
          <p className="note">
            {g.needsPhoto ? "Needs a new photo: this picture is not just the piece itself." : g.fromWorn ? "This picture was cut from a photo of someone wearing it, so parts may be hidden." : "Only part of this piece shows."} Try-ons need a photo of the whole piece on its own: laid flat, hung up or held up.
          </p>
        )}
        <ReplacePhoto g={g} />
        {similar.length > 0 && <p className="note">{g.wishlist ? "You already own something like this: " : "Looks like a duplicate of "}{similar.map((s) => s.name).join(", ")}.</p>}

        <dl className="stats">
          <div>
            <dt>Worn</dt>
            <dd>{w.wears ? `${w.wears}×` : "not recorded"}</dd>
          </div>
          <div>
            <dt>Last worn</dt>
            <dd>{w.lastWorn ? `${new Date(w.lastWorn).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })} (${w.daysSince} days ago)` : "not recorded"}</dd>
          </div>
          <div>
            <dt>Cost per wear</dt>
            <dd>{w.costPerWear !== null ? `${g.currency ?? ""}${w.costPerWear}` : g.price ? "wear it to find out" : "add a price"}</dd>
          </div>
        </dl>
        {w.neglected && <p className="note">No wear recorded in the last 90 days. Try “Rescue” for three new ways to wear it.</p>}

        {!g.wishlist && (
          <div className="row">
            <label className="field inline">
              <span>I wore this on</span>
              <input type="date" value={wornDate} max={today()} onChange={(e) => setWornDate(e.target.value)} />
            </label>
            <button
              className="btn"
              onClick={async () => {
                await markWorn([g.id], wornDate);
                setMsg(`Recorded: worn on ${new Date(wornDate).toLocaleDateString()}.`);
              }}
            >
              I wore this
            </button>
            {(g.wears?.length ?? 0) > 0 && (
              <button className="btn btn-small" onClick={() => up({ wears: (g.wears ?? []).slice(0, -1) })}>
                Undo last
              </button>
            )}
          </div>
        )}
        {msg && (
          <p className="message" role="status">
            {msg}
          </p>
        )}

        <div className="field-grid">
          <label className="field">
            <span>Name</span>
            <input defaultValue={g.name} maxLength={60} onBlur={(e) => e.target.value.trim() && up({ name: e.target.value.trim() })} />
          </label>
          <label className="field">
            <span>Type</span>
            <select value={g.type} onChange={(e) => up({ type: e.target.value as GarmentType })}>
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
              <input type="color" value={g.colourHex} aria-label="Colour swatch" onChange={(e) => up({ colourHex: e.target.value })} />
              <input defaultValue={g.colour} maxLength={40} onBlur={(e) => up({ colour: e.target.value.trim() })} />
            </span>
          </label>
          <label className="field">
            <span>Pattern</span>
            <input defaultValue={g.pattern} maxLength={30} onBlur={(e) => up({ pattern: e.target.value.trim() })} />
          </label>
          <label className="field">
            <span>Fabric</span>
            <input defaultValue={g.fabric} placeholder="if known" maxLength={30} onBlur={(e) => up({ fabric: e.target.value.trim() })} />
          </label>
          <label className="field">
            <span>Formality</span>
            <select value={g.formality} onChange={(e) => up({ formality: e.target.value as Garment["formality"] })}>
              {FORMALITY.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Season</span>
            <select value={g.season} onChange={(e) => up({ season: e.target.value as Garment["season"] })}>
              {SEASONS.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Warmth</span>
            <select value={g.warmth ?? 3} onChange={(e) => up({ warmth: Number(e.target.value) })}>
              {[1, 2, 3, 4, 5].map((v) => (
                <option key={v} value={v}>
                  {["", "very light", "light", "medium", "warm", "heavy"][v]}
                </option>
              ))}
            </select>
          </label>
          {!g.wishlist && (
            <label className="field">
              <span>Availability</span>
              <select value={g.status ?? "available"} onChange={(e) => up({ status: e.target.value as Availability })}>
                {AVAILABILITY.map((a) => (
                  <option key={a} value={a}>
                    {AVAILABILITY_LABEL[a]}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="field">
            <span>Brand (optional)</span>
            <input defaultValue={g.brand ?? ""} maxLength={40} onBlur={(e) => up({ brand: e.target.value.trim() || undefined })} />
          </label>
          <label className="field">
            <span>Price (optional)</span>
            <input type="number" min={0} step="any" inputMode="decimal" defaultValue={g.price ?? ""} onBlur={(e) => up({ price: e.target.value ? Math.max(0, Number(e.target.value)) : undefined })} />
          </label>
          {!g.wishlist && (
            <label className="field">
              <span>Bought on (optional)</span>
              <input type="date" max={today()} defaultValue={g.purchaseDate ?? ""} onChange={(e) => up({ purchaseDate: e.target.value || undefined })} />
            </label>
          )}
        </div>
        {g.wishlist && (
          <>
            <WorthIt g={g} all={all} />
            <div className="row">
              <button className="btn" onClick={() => up({ wishlist: undefined, status: "available" })}>
                Bought it
              </button>
              <button
                className="btn"
                onClick={async () => {
                  await removeWithUndo("garments", g.id, g.name);
                  onDeleted();
                }}
              >
                Remove
              </button>
              {g.shop && (
                <a className="btn" href={g.shop.url} target="_blank" rel="noopener noreferrer">
                  Open shop
                </a>
              )}
            </div>
          </>
        )}
        <div className="row danger-row">
          {confirmDel ? (
            <>
              <span>Delete {g.name}?</span>
              <button
                className="btn btn-danger"
                onClick={async () => {
                  await removeWithUndo("garments", g.id, g.name);
                  onDeleted();
                }}
              >
                Delete
              </button>
              <button className="btn" onClick={() => setConfirmDel(false)}>
                Keep
              </button>
            </>
          ) : (
            <button className="btn btn-small" onClick={() => setConfirmDel(true)}>
              Delete this piece
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Replace a piece's picture with a photo of just that piece (never one with a person in it). */
function ReplacePhoto({ g }: { g: Garment }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [camera, setCamera] = useState(false);
  const replace = async (file: File) => {
    setCamera(false);
    setBusy(true);
    setMsg("");
    try {
      const { loadPhoto, trimAlpha, toBlob } = await import("@/lib/closet/image");
      const { cutOut } = await import("@/lib/closet/cutout");
      const { personRegions } = await import("@/lib/figure/person");
      const photo = await loadPhoto(file);
      const r = await personRegions(photo.canvas).catch(() => ({ hasPerson: false as const }));
      if (r.hasPerson) {
        setMsg("This photo has a person in it. Use a photo of just the piece: laid flat, hung up or held up on its own.");
        return;
      }
      const cut = await cutOut(photo.canvas).catch(() => null);
      const canvas = cut?.confident ? cut.canvas : trimAlpha(photo.canvas, 1024).canvas;
      const blob = (await toBlob(canvas, "image/webp", 0.9).catch(() => null)) ?? (await toBlob(canvas, "image/png"));
      await updateGarment(g.id, { image: blob, width: canvas.width, height: canvas.height, cutout: !!cut?.confident, needsPhoto: undefined, fromWorn: undefined, visibility: "clear", hash: undefined, source: { file: photo.name, box: null } });
      setMsg("Photo replaced.");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "That photo could not be used.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="row">
      <button className="btn btn-small" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? "Working…" : "Replace photo"}
      </button>
      <button className="btn btn-small" disabled={busy} onClick={() => setCamera(true)}>
        Take a new photo
      </button>
      {camera && (
        <div className="replace-camera">
          <Camera purpose="garment" chooseLabel="Choose a photo" onCancel={() => setCamera(false)} onChoose={() => (setCamera(false), input.current?.click())} onPhotos={(f) => f[0] && replace(f[0])} />
        </div>
      )}
      <input ref={input} type="file" accept="image/*" hidden onChange={(e) => (e.target.files?.[0] && replace(e.target.files[0]), (e.target.value = ""))} />
      {msg && (
        <span className="small" role="status">
          {msg}
        </span>
      )}
    </div>
  );
}

/** How many outfits a piece you might buy would make with what you own: an honest answer. */
function WorthIt({ g, all }: { g: Garment; all: Garment[] }) {
  const n = useMemo(() => {
    const owned = all.filter((x) => !x.wishlist && (x.status ?? "available") === "available");
    return combinations([...owned, g], { mustInclude: [g.id] }).length;
  }, [g, all]);
  return (
    <p className="note">
      {n === 0
        ? "With what you own now, this makes no complete outfit. Not worth buying unless you also need what goes with it."
        : n <= 2
          ? `It makes ${n} outfit${n === 1 ? "" : "s"} with what you own. Only worth it if you love it.`
          : `It makes ${n} outfits with what you own.`}
      {g.shop ? ` ${g.shop.name}, ₹${g.shop.price.toLocaleString("en-IN")}.` : ""}
    </p>
  );
}
