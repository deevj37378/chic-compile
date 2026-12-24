"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { getApp, setApp, useApp } from "@/lib/app/state";
import { setCamFocus, type CamShot } from "@/lib/camfocus";
import { tour } from "@/lib/progress";

/**
 * The closet's built-in oak wardrobe and accessories cupboard. The carcasses are baked
 * (blender/build_rooms.py, WARDROBES); the doors are live so they can swing open. Opening one
 * swings its doors, turns its light on, steps the camera closer, then shows the clothes as a
 * product grid (ClosetPanel). Works by click, tap, keyboard (the captions are buttons) and the
 * stylist (open_wardrobe).
 */
type Which = "clothes" | "accessories";
interface Spec {
  which: Which;
  label: string;
  // Blender numbers: x0, x1, front y, depth, height
  x0: number;
  x1: number;
  y: number;
  d: number;
  h: number;
  doors: number;
  shot: CamShot;
}
export const WARDROBES: Spec[] = [
  { which: "clothes", label: "Open your wardrobe", x0: 0.3, x1: 4.5, y: 5.3, d: 0.62, h: 2.55, doors: 4, shot: { pos: [2.4, 1.5, -2.35], look: [2.4, 1.25, -5.6], fov: 52 } },
  { which: "accessories", label: "Open your accessories", x0: 5.15, x1: 6.35, y: 5.46, d: 0.46, h: 2.25, doors: 2, shot: { pos: [4.75, 1.45, -3.35], look: [5.75, 1.15, -5.7], fov: 46 } },
];
const OPEN = THREE.MathUtils.degToRad(105);

let oakTex: THREE.Texture | null = null;
function oak() {
  if (oakTex) return oakTex;
  oakTex = new THREE.TextureLoader().load("/textures/oak.webp");
  oakTex.colorSpace = THREE.SRGBColorSpace;
  oakTex.wrapS = oakTex.wrapT = THREE.RepeatWrapping;
  oakTex.anisotropy = 4;
  return oakTex;
}

/** Open a wardrobe: doors, light and camera first, then the grid. */
/** `add` opens the add screen straight away (used when the closet is empty). */
export function openWardrobe(which: Which, add = false) {
  const reduced = tour.reducedMotion;
  setApp({ wardrobe: which });
  setCamFocus(WARDROBES.find((w) => w.which === which)!.shot);
  window.setTimeout(() => setApp({ panel: "closet", focusGarment: add ? (which === "accessories" ? "__add_accessories__" : "__add__") : which === "accessories" ? "__accessories__" : null }), reduced ? 0 : 750);
}
export function closeWardrobe() {
  if (!getApp().wardrobe) return;
  setApp({ wardrobe: null });
  setCamFocus(null);
}

function Doors({ spec, open }: { spec: Spec; open: boolean }) {
  const w = (spec.x1 - spec.x0 - 0.01) / spec.doors;
  const hDoor = spec.h - 0.15;
  const z = -spec.y + 0.012;
  const leaves = useRef<THREE.Group[]>([]);
  const glow = useRef<THREE.MeshBasicMaterial>(null);
  const [hover, setHover] = useState(false);
  const mat = useMemo(() => {
    const t = oak().clone();
    t.needsUpdate = true;
    t.repeat.set(w / 2.4, hDoor / 2.4);
    return new THREE.MeshStandardMaterial({ map: t, color: new THREE.Color(1.18, 1.1, 1.02), roughness: 0.5, metalness: 0 });
  }, [w, hDoor]);
  const brass = useMemo(() => new THREE.MeshStandardMaterial({ color: new THREE.Color(0.75, 0.58, 0.3), metalness: 0.9, roughness: 0.3 }), []);
  const t = useRef(0);
  useFrame((_, dt) => {
    const target = open ? 1 : hover ? 0.04 : 0;
    t.current = tour.reducedMotion ? target : THREE.MathUtils.damp(t.current, target, 5, dt);
    const ease = t.current * t.current * (3 - 2 * t.current);
    leaves.current.forEach((g, i) => {
      if (!g) return;
      const left = i % 2 === 0;
      g.rotation.y = (left ? -1 : 1) * OPEN * ease;
    });
    if (glow.current) glow.current.opacity = 0.55 * Math.min(1, t.current * 1.4);
  });
  return (
    <group
      onClick={(e) => (e.stopPropagation(), openWardrobe(spec.which))}
      onPointerOver={() => ((document.body.style.cursor = "pointer"), setHover(true))}
      onPointerOut={() => ((document.body.style.cursor = ""), setHover(false))}
    >
      {/* warm light inside, on when the doors open */}
      <mesh position={[(spec.x0 + spec.x1) / 2, spec.h / 2 + 0.05, -spec.y - spec.d + 0.03]}>
        <planeGeometry args={[spec.x1 - spec.x0 - 0.08, spec.h - 0.2]} />
        <meshBasicMaterial ref={glow} color={new THREE.Color(1, 0.93, 0.82)} transparent opacity={0} blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </mesh>
      {Array.from({ length: spec.doors }, (_, i) => {
        const left = i % 2 === 0;
        const hingeX = spec.x0 + 0.005 + (left ? i * w : (i + 1) * w);
        return (
          <group key={i} position={[hingeX, 0.12, z]} ref={(g) => void (g && (leaves.current[i] = g))}>
            <mesh position={[(left ? 1 : -1) * (w / 2 - 0.002), hDoor / 2, 0]} material={mat} castShadow={false}>
              <boxGeometry args={[w - 0.006, hDoor, 0.024]} />
            </mesh>
            {/* slim brass pull near the meeting edge */}
            <mesh position={[(left ? 1 : -1) * (w - 0.06), hDoor * 0.48, 0.03]} material={brass}>
              <cylinderGeometry args={[0.008, 0.008, 0.42, 10]} />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

/** Moves the caption buttons (rendered in the page: WardrobeCaptions) onto the wardrobes. */
function Captions() {
  const { camera, size } = useThree();
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    const near = tour.p > 1.75 && tour.p < 2.3 && !getApp().wardrobe && !getApp().panel;
    WARDROBES.forEach((s) => {
      const el = document.getElementById(`caption-${s.which}`);
      if (!el) return;
      v.set((s.x0 + s.x1) / 2, s.h * 0.55, -s.y + 0.05).project(camera);
      const vis = near && v.z < 1 && Math.abs(v.x) < 0.95 && Math.abs(v.y) < 0.95;
      el.style.transform = `translate(-50%, -50%) translate(${((v.x + 1) / 2) * size.width}px, ${((1 - v.y) / 2) * size.height}px)`;
      el.style.opacity = vis ? "1" : "0";
      el.style.pointerEvents = vis ? "auto" : "none";
      el.tabIndex = vis ? 0 : -1;
      el.setAttribute("aria-hidden", vis ? "false" : "true");
    });
  });
  return null;
}

/** The caption buttons, outside the 3D canvas so they are real, focusable buttons. */
export function WardrobeCaptions() {
  return (
    <div className="scene-captions">
      {WARDROBES.map((s) => (
        <button key={s.which} id={`caption-${s.which}`} className="scene-caption" tabIndex={-1} aria-hidden="true" onClick={() => openWardrobe(s.which)}>
          {s.label}
        </button>
      ))}
    </div>
  );
}

export function Wardrobes() {
  const open = useApp((s) => s.wardrobe);
  const panel = useApp((s) => s.panel);
  // the grid closed: shut the doors and step back
  useEffect(() => {
    if (open && panel !== "closet") {
      const t = window.setTimeout(() => getApp().panel !== "closet" && closeWardrobe(), 900);
      return () => window.clearTimeout(t);
    }
  }, [open, panel]);
  return (
    <group>
      <hemisphereLight args={[0xf4efe8, 0x8a7a66, 0.9]} />
      <directionalLight position={[3, 4, 1]} intensity={0.9} color={0xfff4e6} />
      {WARDROBES.map((s) => (
        <Doors key={s.which} spec={s} open={open === s.which} />
      ))}
      <Captions />
    </group>
  );
}
