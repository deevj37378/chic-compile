"use client";

import { useEffect, useMemo, useState } from "react";
import * as THREE from "three";
import { one } from "@/lib/closet/db";
import type { Garment } from "@/lib/closet/types";
import { useApp } from "@/lib/app/state";
import { FIGURE_FACING, FIGURE_POS } from "@/lib/tour";

/**
 * Accessories with the outfit (bags, belts, watches, jewellery, sunglasses, hats, scarves, shoes
 * not drawn on the figure) stand on a small oak side table beside the plinth, as product photos.
 */
const MAX = 4;

export function AccessoryTable() {
  const ids = useApp((s) => s.outfit.extraIds);
  const [items, setItems] = useState<{ id: string; tex: THREE.Texture; aspect: number }[]>([]);
  useEffect(() => {
    let live = true;
    (async () => {
      const out: { id: string; tex: THREE.Texture; aspect: number }[] = [];
      for (const id of ids.slice(0, MAX)) {
        const g = await one<Garment>("garments", id);
        if (!g || g.needsPhoto) continue;
        const bmp = await createImageBitmap(g.image);
        const tex = new THREE.Texture(bmp as unknown as HTMLImageElement);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.needsUpdate = true;
        out.push({ id, tex, aspect: bmp.width / bmp.height });
      }
      if (!live) return out.forEach((o) => o.tex.dispose());
      setItems((old) => (old.forEach((o) => o.tex.dispose()), out));
    })();
    return () => {
      live = false;
    };
  }, [ids]);

  // beside the plinth, on the viewer's right, turned a little towards the viewer
  const place = useMemo(() => {
    const toViewer = new THREE.Vector3(Math.sin(FIGURE_FACING), 0, Math.cos(FIGURE_FACING));
    const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), toViewer).negate();
    const p = FIGURE_POS.clone().addScaledVector(right, 1.05).addScaledVector(toViewer, 0.25);
    p.y = 0;
    return { p, rot: FIGURE_FACING - 0.35 };
  }, []);
  // transparent (fully opaque) so they draw after the Atelier still, like the figure
  const oak = useMemo(() => new THREE.MeshStandardMaterial({ color: new THREE.Color(0.55, 0.4, 0.27), roughness: 0.55, transparent: true }), []);
  const brass = useMemo(() => new THREE.MeshStandardMaterial({ color: new THREE.Color(0.75, 0.58, 0.3), metalness: 0.9, roughness: 0.3, transparent: true }), []);
  if (!items.length) return null;
  const H = 0.72;
  const span = 0.6;
  return (
    <group position={place.p} rotation={[0, place.rot, 0]}>
      <mesh position={[0, H, 0]} material={oak} renderOrder={3}>
        <cylinderGeometry args={[0.36, 0.36, 0.03, 48]} />
      </mesh>
      <mesh position={[0, H / 2, 0]} material={brass} renderOrder={3}>
        <cylinderGeometry args={[0.018, 0.018, H, 12]} />
      </mesh>
      <mesh position={[0, 0.01, 0]} material={brass} renderOrder={3}>
        <cylinderGeometry args={[0.2, 0.22, 0.02, 32]} />
      </mesh>
      {items.map((it, i) => {
        const h = 0.24;
        const w = Math.min(0.3, h * it.aspect);
        const x = items.length === 1 ? 0 : -span / 2 + (span * i) / (items.length - 1);
        return (
          <group key={it.id} position={[x * 0.8, H + 0.015, (i % 2) * -0.08]}>
            <mesh position={[0, h / 2, 0]} renderOrder={4}>
              <planeGeometry args={[w, h]} />
              <meshBasicMaterial map={it.tex} transparent alphaTest={0.02} toneMapped />
            </mesh>
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.002, 0.01]} renderOrder={3}>
              <circleGeometry args={[w * 0.45, 24]} />
              <meshBasicMaterial color={0x1c1a18} transparent opacity={0.28} depthWrite={false} />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}
