"use client";

import { useEffect, useMemo, useState } from "react";
import * as THREE from "three";
import { listGarments, onStoreChange } from "@/lib/closet/db";
import type { DayPlan, Look } from "@/lib/model";
import { listLooks, listPlans, wearLook } from "@/lib/app/outfit";
import { lookImage } from "@/lib/looks";
import { figureCut } from "@/lib/figure/client";
import { setApp } from "@/lib/app/state";

/**
 * The Lookbook's north wall (Blender y = 14.5 → three.js z = −14.42 inside face):
 * saved looks hang in frames under the picture rail, and the week planner board to their left.
 */
const WALL_Z = -14.37;
const FRAMES_X = [9.55, 10.85, 12.15, 13.45];
const FRAME = { w: 1.0, h: 1.42, y: 1.48 };

const frameMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.2, 0.13, 0.08), roughness: 0.45, metalness: 0.05 });
const mountMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.93, 0.91, 0.87), roughness: 0.9 });

function useData() {
  const [looks, setLooks] = useState<Look[]>([]);
  const [plans, setPlans] = useState<DayPlan[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  useEffect(() => {
    const load = async () => {
      const l = await listLooks();
      setLooks([...l.filter((x) => x.favourite), ...l.filter((x) => !x.favourite)].slice(0, 4));
      setPlans(await listPlans());
      setNames(Object.fromEntries((await listGarments()).map((g) => [g.id, g.name])));
    };
    load().catch(() => {});
    return onStoreChange((s) => ["looks", "plans", "garments"].includes(s) && load().catch(() => {}));
  }, []);
  return { looks, plans, names };
}

function FramedLook({ look, x }: { look: Look; x: number }) {
  const [tex, setTex] = useState<{ t: THREE.Texture; aspect: number } | null>(null);
  useEffect(() => {
    let live = true;
    (async () => {
      const img = await lookImage(look);
      if (!img || !live) return;
      const key = look.stepKeys.at(-1)!;
      const cut = await figureCut(key, img);
      const bmp = await createImageBitmap(cut.framed ? img : cut.blob, { imageOrientation: "flipY" });
      const t = new THREE.Texture(bmp as unknown as HTMLImageElement);
      t.colorSpace = THREE.SRGBColorSpace;
      t.flipY = false;
      t.needsUpdate = true;
      if (live) setTex({ t, aspect: bmp.width / bmp.height });
    })().catch(() => {});
    return () => {
      live = false;
    };
  }, [look]);
  useEffect(() => () => tex?.t.dispose(), [tex]);
  const ih = FRAME.h * 0.82;
  const iw = tex ? Math.min(FRAME.w * 0.8, ih * tex.aspect) : 0;
  return (
    <group
      position={[x, FRAME.y, WALL_Z]}
      onClick={(e) => {
        e.stopPropagation();
        window.dispatchEvent(new CustomEvent("app:goto", { detail: 3 }));
        wearLook(look);
      }}
      onPointerOver={() => (document.body.style.cursor = "pointer")}
      onPointerOut={() => (document.body.style.cursor = "")}
    >
      <mesh material={frameMat} position={[0, 0, 0.015]}>
        <boxGeometry args={[FRAME.w + 0.06, FRAME.h + 0.06, 0.03]} />
      </mesh>
      <mesh material={mountMat} position={[0, 0, 0.031]}>
        <planeGeometry args={[FRAME.w, FRAME.h]} />
      </mesh>
      {tex && (
        <mesh position={[0, 0.02, 0.033]}>
          <planeGeometry args={[iw, ih]} />
          <meshBasicMaterial map={tex.t} transparent alphaTest={0.05} toneMapped={false} color={new THREE.Color(0.92, 0.88, 0.82)} />
        </mesh>
      )}
    </group>
  );
}

function plannerCanvas(plans: DayPlan[], looks: Look[], names: Record<string, string>) {
  const c = document.createElement("canvas");
  c.width = 1400;
  c.height = 780;
  const g = c.getContext("2d")!;
  g.fillStyle = "#efe9df";
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = "#1f1b17";
  g.font = "italic 76px Georgia, serif";
  g.fillText("This week", 48, 92);
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(Date.now() + i * 86400000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  });
  const cw = (c.width - 96 - 6 * 16) / 7;
  days.forEach((d, i) => {
    const x = 48 + i * (cw + 16);
    const p = plans.find((q) => q.date === d);
    g.fillStyle = p ? "#ffffff" : "rgba(255,255,255,0.45)";
    g.fillRect(x, 140, cw, 590);
    g.fillStyle = "#b9561a";
    g.font = "700 40px system-ui, sans-serif";
    g.fillText(new Date(d).toLocaleDateString("en-GB", { weekday: "short" }).toUpperCase(), x + 14, 196);
    g.fillStyle = "#4a433b";
    g.font = "32px system-ui, sans-serif";
    g.fillText(new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short" }), x + 14, 240);
    const look = p?.lookId ? looks.find((l) => l.id === p.lookId) : undefined;
    const text = look ? look.name : p?.garmentIds?.map((id) => names[id] ?? "").filter(Boolean).join(", ") ?? "";
    g.fillStyle = "#1f1b17";
    g.font = "500 31px system-ui, sans-serif";
    wrap(g, text || "—", x + 14, 300, cw - 24, 40, 9);
    if (p?.worn) {
      g.fillStyle = "#4d7a4f";
      g.fillText("✓ worn", x + 16, 700);
    }
  });
  return c;
}

function wrap(g: CanvasRenderingContext2D, text: string, x: number, y: number, w: number, lh: number, maxLines: number) {
  const words = text.split(/\s+/);
  let line = "";
  let n = 0;
  for (const word of words) {
    const t = line ? line + " " + word : word;
    if (g.measureText(t).width > w && line) {
      g.fillText(line, x, y + n * lh);
      line = word;
      if (++n >= maxLines) return;
    } else line = t;
  }
  if (line) g.fillText(line, x, y + n * lh);
}

export function LookbookWall() {
  const { looks, plans, names } = useData();
  const board = useMemo(() => {
    if (typeof document === "undefined") return null;
    const t = new THREE.CanvasTexture(plannerCanvas(plans, looks, names));
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }, [plans, looks, names]);
  useEffect(() => () => board?.dispose(), [board]);
  return (
    <group>
      {board && (
        <mesh position={[7.05, 1.45, WALL_Z + 0.01]} onClick={() => setApp({ panel: "looks", lookbookTab: "week" })}>
          <planeGeometry args={[2.6, 1.42]} />
          <meshBasicMaterial map={board} toneMapped={false} color={new THREE.Color(0.9, 0.86, 0.8)} />
        </mesh>
      )}
      {looks.map((l, i) => (
        <FramedLook key={l.id} look={l} x={FRAMES_X[i]} />
      ))}
    </group>
  );
}
