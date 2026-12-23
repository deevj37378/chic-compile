"use client";

import { useEffect, useMemo } from "react";
import { useThree } from "@react-three/fiber";
import * as THREE from "three";
import { Reflector } from "three/examples/jsm/objects/Reflector.js";

/**
 * The Atelier's three-panel mirror behind the plinth, reflecting the room for real.
 * Positions match blender/build_rooms.py (panels at x 13.55, y 3.0 ± 0.72, angled ±0.35 rad).
 * The figure appears in them as a soft silhouette: a mirror behind you shows your back,
 * and there is no back view, so it is never faked (see Figure.tsx, uMirror).
 */
const PANELS = [
  { k: -1, a: 0.35 },
  { k: 0, a: 0.0 },
  { k: 1, a: -0.35 },
];

export function Mirrors() {
  const { gl } = useThree();
  const mirrors = useMemo(() => {
    const dpr = Math.min(gl.getPixelRatio(), 1.5);
    return PANELS.map(({ k, a }) => {
      const cx = 13.55 + (k ? 0.06 : 0) - 0.041;
      const cy = 3.0 + k * 0.72;
      const r = new Reflector(new THREE.PlaneGeometry(0.6, 1.88), {
        textureWidth: Math.round(320 * dpr),
        textureHeight: Math.round(1000 * dpr),
        color: new THREE.Color(0.78, 0.8, 0.78),
        clipBias: 0.003,
        multisample: 2,
      });
      // face the room: Blender normal (−cos a, −sin a, 0) → three (−cos a, 0, sin a)
      r.position.set(cx - 0.004 * Math.cos(a), 1.1, -(cy - 0.004 * Math.sin(a)));
      r.rotation.y = Math.atan2(-Math.cos(a), Math.sin(a));
      r.name = "mirror";
      return r;
    });
  }, [gl]);
  useEffect(
    () => () =>
      mirrors.forEach((m) => {
        m.dispose();
        m.geometry.dispose();
      }),
    [mirrors],
  );
  return (
    <group>
      {mirrors.map((m, i) => (
        <primitive key={i} object={m} />
      ))}
    </group>
  );
}
