"use client";

import { useEffect, useMemo, useState } from "react";
import * as THREE from "three";
import { listGarments, onClosetChange } from "@/lib/closet/db";
import type { Garment, GarmentType } from "@/lib/closet/types";
import { SLOT_OF, wearStats } from "@/lib/outfits/rules";

/**
 * The visitor's own clothes on the brass rail along the Living Closet's north wall.
 * (The sample garments baked for an empty closet are hidden once there is anything here.)
 * Cut-outs hang face-out on hangers, fanned slightly so each front shows, with a
 * gentle bow for depth. Shoes stand on the floor below. Nothing here is baked, so it is
 * lit by two soft lights that follow the room's warm key.
 */

// three.js world coordinates (metres) of the baked north rail (blender/build_rooms.py)
const RAIL = { x0: 0.6, x1: 4.4, z: -5.45, bar: 1.75 };
/** the bronze rail in the dim north-east corner: pieces with no wear recorded in 90 days */
const DIM = { x0: 5.2, x1: 6.6, z: -5.5, bar: 1.75 };
const ORDER = ["outer", "top", "onePiece", "bottom", "extra"];
const FAN = -0.32; // radians: fronts turn towards the camera

/** typical hanging length (m) per type */
const LENGTH: Partial<Record<GarmentType, number>> = {
  top: 0.62,
  tshirt: 0.66,
  shirt: 0.74,
  sweater: 0.66,
  jacket: 0.74,
  coat: 1.02,
  dress: 1.05,
  kurta: 1.05,
  skirt: 0.62,
  trousers: 1.0,
  jeans: 1.0,
  shorts: 0.46,
  saree: 1.1,
  lehenga: 1.0,
  dupatta: 1.0,
  bag: 0.34,
  accessory: 0.26,
  other: 0.7,
};
const MAX_WIDTH: Partial<Record<GarmentType, number>> = { bag: 0.4, accessory: 0.3, shoes: 0.32 };

const brass = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.78, 0.6, 0.32), metalness: 0.85, roughness: 0.32 });
const wood = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.62, 0.45, 0.28), roughness: 0.6 });

function bowedPlane(w: number, h: number, bow: number) {
  const g = new THREE.PlaneGeometry(w, h, 16, 4);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) / (w / 2);
    p.setZ(i, bow * (1 - x * x)); // fronts bulge forward like cloth over shoulders
  }
  g.computeVertexNormals();
  return g;
}

function Hanger({ width, clip }: { width: number; clip: boolean }) {
  const w = Math.min(0.44, width * 0.9);
  return (
    <group>
      {/* hook */}
      <mesh material={brass} position={[0, 0.05, 0]} rotation={[0, 0, 0]}>
        <torusGeometry args={[0.028, 0.004, 6, 16, Math.PI * 1.3]} />
      </mesh>
      <mesh material={brass} position={[0, 0.0, 0]}>
        <cylinderGeometry args={[0.004, 0.004, 0.05, 6]} />
      </mesh>
      {clip ? (
        <mesh material={wood} position={[0, -0.035, 0]}>
          <boxGeometry args={[w * 0.85, 0.025, 0.02]} />
        </mesh>
      ) : (
        <>
          <mesh material={wood} position={[-w / 4, -0.05, 0]} rotation={[0, 0, 0.36]}>
            <boxGeometry args={[w / 2 + 0.02, 0.018, 0.016]} />
          </mesh>
          <mesh material={wood} position={[w / 4, -0.05, 0]} rotation={[0, 0, -0.36]}>
            <boxGeometry args={[w / 2 + 0.02, 0.018, 0.016]} />
          </mesh>
        </>
      )}
    </group>
  );
}

interface Hung {
  g: Garment;
  tex: THREE.Texture;
  w: number;
  h: number;
}

function useGarmentTextures() {
  const [items, setItems] = useState<Hung[]>([]);
  useEffect(() => {
    let live = true;
    let current: Hung[] = [];
    const load = async () => {
      let list: Garment[] = [];
      try {
        list = await listGarments();
      } catch {
        return;
      }
      const old = new Map(current.map((c) => [c.g.id, c]));
      const next: Hung[] = [];
      list = list.filter((g) => !g.wishlist).sort((a, b) => ORDER.indexOf(SLOT_OF[a.type]) - ORDER.indexOf(SLOT_OF[b.type]) || a.createdAt - b.createdAt);
      for (const g of list) {
        const prev = old.get(g.id);
        if (prev && prev.g.image === g.image) {
          next.push({ ...prev, g });
          old.delete(g.id);
          continue;
        }
        const bmp = await createImageBitmap(g.image).catch(() => null);
        if (!bmp) continue;
        const tex = new THREE.Texture(bmp as unknown as HTMLImageElement);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.flipY = false; // ImageBitmap uploads ignore flipY; the plane UVs are flipped instead
        tex.anisotropy = 4;
        tex.needsUpdate = true;
        const type = g.type;
        const len = LENGTH[type] ?? 0.7;
        const aspect = g.width / g.height;
        let h = type === "shoes" ? 0.13 : len;
        let w = h * aspect;
        const mw = MAX_WIDTH[type] ?? 0.62;
        if (w > mw) {
          w = mw;
          h = w / aspect;
        }
        next.push({ g, tex, w, h });
        old.delete(g.id);
      }
      for (const gone of old.values()) gone.tex.dispose();
      if (!live) {
        next.forEach((n) => n.tex.dispose());
        return;
      }
      current = next;
      setItems(next);
    };
    load();
    const off = onClosetChange(load);
    return () => {
      live = false;
      off();
      current.forEach((c) => c.tex.dispose());
    };
  }, []);
  return items;
}

function GarmentMesh({ item, dim }: { item: Hung; dim?: boolean }) {
  const geo = useMemo(() => {
    const g = bowedPlane(item.w, item.h, item.g.type === "shoes" ? 0.03 : Math.min(0.05, item.w * 0.09));
    // ImageBitmap textures are not flipped on upload, so flip V here
    const uv = g.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i));
    return g;
  }, [item]);
  const mat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        map: item.tex,
        // most of the colour comes straight from the photo (warmed to the room), the
        // lights only add a little shape from the bow
        emissiveMap: item.tex,
        emissive: dim ? new THREE.Color(0.32, 0.28, 0.24) : new THREE.Color(0.62, 0.55, 0.47),
        transparent: true,
        alphaTest: 0.35,
        side: THREE.DoubleSide,
        roughness: 0.92,
        metalness: 0,
      }),
    [item.tex, dim],
  );
  useEffect(
    () => () => {
      geo.dispose();
      mat.dispose();
    },
    [geo, mat],
  );
  return (
    <mesh
      geometry={geo}
      material={mat}
      onClick={(e) => {
        e.stopPropagation();
        window.dispatchEvent(new CustomEvent("closet:open", { detail: item.g.id }));
      }}
      onPointerOver={() => (document.body.style.cursor = "pointer")}
      onPointerOut={() => (document.body.style.cursor = "")}
    />
  );
}

function Rail({ items, rail, dim }: { items: Hung[]; rail: typeof RAIL; dim?: boolean }) {
  const len = rail.x1 - rail.x0;
  const usable = len - 0.3;
  const step = items.length > 1 ? Math.min(0.46, usable / (items.length - 1)) : 0;
  const start = rail.x0 + 0.15 + (usable - step * Math.max(0, items.length - 1)) / 2;
  return (
    <>
      {items.map((it, i) => {
        const clip = ["trousers", "jeans", "shorts", "skirt"].includes(it.g.type);
        const top = rail.bar - (clip ? 0.06 : 0.07);
        return (
          <group key={it.g.id} position={[start + i * step, 0, rail.z]} rotation={[0, FAN, 0]}>
            <group position={[0, rail.bar - 0.02, 0]}>
              <Hanger width={it.w} clip={clip} />
            </group>
            <group position={[0, top - it.h / 2 - (clip ? 0 : 0.01), 0.004 * (i % 2)]}>
              <GarmentMesh item={it} dim={dim} />
            </group>
          </group>
        );
      })}
    </>
  );
}

export function ClosetRail() {
  const all = useGarmentTextures();
  const dimItems = all.filter((i) => i.g.type !== "shoes" && SLOT_OF[i.g.type] !== "extra" && wearStats(i.g).neglected);
  const items = all.filter((i) => !dimItems.includes(i));
  const hanging = items.filter((i) => i.g.type !== "shoes");
  const shoes = items.filter((i) => i.g.type === "shoes");
  const len = RAIL.x1 - RAIL.x0;
  const usable = len - 0.5;
  const shoeStep = shoes.length > 1 ? Math.min(0.42, usable / (shoes.length - 1)) : 0;
  const shoeStart = RAIL.x0 + 0.25 + (usable - shoeStep * Math.max(0, shoes.length - 1)) / 2;

  return (
    <group>
      {/* soft lights for the unbaked rail only (baked rooms use their own shader) */}
      <hemisphereLight args={[new THREE.Color(1.0, 0.9, 0.78), new THREE.Color(0.45, 0.33, 0.24), 0.9]} />
      <directionalLight position={[-3, 4, 3]} intensity={1.1} color={new THREE.Color(1.0, 0.78, 0.55)} />

      <Rail items={hanging} rail={RAIL} />
      <Rail items={dimItems} rail={DIM} dim />

      {shoes.map((it, i) => (
        <group key={it.g.id} position={[shoeStart + i * shoeStep, it.h / 2 + 0.01, RAIL.z + 0.2]} rotation={[0, FAN * 0.6, 0]}>
          <GarmentMesh item={it} />
        </group>
      ))}
    </group>
  );
}
