"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { useApp } from "@/lib/app/state";
import { camFocus } from "@/lib/camfocus";
import { currentP, tour } from "@/lib/progress";
import { roomsManifest, roomUrl } from "@/lib/rooms";

/**
 * When the camera rests in the Atelier, the room is a Cycles render from exactly this camera
 * (blender/build_rooms.py --render, one per lighting mode), with the live figure, its shadows
 * and the accessory table drawn on top. While moving, the live 3D room is used.
 *
 * Exact only where the projection matches: the desktop still covers screen aspects 1.6–2.33
 * (vertical field of view 46°, cropped at the sides) and the phone still aspects up to 0.703
 * (88°, cropped at the sides). In between, the live room stays.
 */
const STILLS = {
  desktop: { aspect: 2560 / 1100, min: 1.6, max: 2560 / 1100 },
  phone: { aspect: 1200 / 1707, min: 0, max: 1200 / 1707 },
} as const;

/** Shared with the camera rig: how much of the still is showing (no mouse drift while it is). */
export const still = { w: 0 };

export function AtelierStill() {
  const { size } = useThree();
  const lighting = useApp((s) => s.lighting);
  const aspect = size.width / size.height;
  const kind = aspect >= STILLS.desktop.min && aspect <= STILLS.desktop.max + 0.01 ? "desktop" : aspect <= STILLS.phone.max ? "phone" : null;
  const [tex, setTex] = useState<THREE.Texture | null>(null);
  const near = useRef(false);

  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { map: { value: null }, uOpacity: { value: 0 }, uScale: { value: 1 } },
        vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
        fragmentShader: /* glsl */ `
          uniform sampler2D map; uniform float uOpacity; uniform float uScale; varying vec2 vUv;
          void main() {
            vec2 uv = vec2(0.5 + (vUv.x - 0.5) * uScale, vUv.y);
            gl_FragColor = vec4(texture2D(map, uv).rgb, uOpacity);
            #include <colorspace_fragment>
          }`,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
      }),
    [],
  );

  // load the still for this framing and light once the visitor is near the Atelier
  useEffect(() => {
    if (!kind) return setTex(null);
    let live = true;
    const load = async () => {
      const m = await roomsManifest();
      const url = roomUrl(m, `atelier_still_${kind}_${lighting}.webp`);
      new THREE.TextureLoader().load(url, (t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        t.generateMipmaps = false;
        t.minFilter = THREE.LinearFilter;
        if (!live) return t.dispose();
        setTex((old) => (old?.dispose(), t));
      });
    };
    const id = window.setInterval(() => {
      if (tour.p > 2.3 && !near.current) {
        near.current = true;
        load().catch(() => {});
      }
    }, 300);
    if (near.current) load().catch(() => {});
    return () => {
      live = false;
      window.clearInterval(id);
    };
  }, [kind, lighting]);

  useFrame((_, dt) => {
    const dev = process.env.NODE_ENV !== "production" && (window as unknown as { __cam?: unknown }).__cam;
    const resting = !!tex && !!kind && Math.abs(currentP() - 3) < 0.004 && camFocus.w < 0.01 && !dev;
    still.w = tour.reducedMotion ? (resting ? 1 : 0) : THREE.MathUtils.damp(still.w, resting ? 1 : 0, resting ? 3 : 12, dt);
    mat.uniforms.uOpacity.value = still.w;
    mat.uniforms.map.value = tex;
    if (kind) mat.uniforms.uScale.value = aspect / STILLS[kind].aspect;
  });

  if (!tex) return null;
  return (
    <mesh material={mat} renderOrder={1} frustumCulled={false}>
      <planeGeometry args={[2, 2]} />
    </mesh>
  );
}
