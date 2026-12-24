"use client";

import { FIGURE_FACING } from "@/lib/tour";
import { useFrame, useThree } from "@react-three/fiber";
import { useSyncExternalStore, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { one } from "@/lib/closet/db";
import type { Lighting, Person } from "@/lib/model";
import { onTurnStatus, turnStatus } from "@/lib/figure/turnaround";
import { figureCut, getTurnSet, shadowCanvas, type FigureCut, type TurnSet } from "@/lib/figure/client";
import { getApp, setApp, subscribeApp, useApp } from "@/lib/app/state";

/**
 * The visitor, life-size on the Atelier plinth: their own photo, or the latest try-on.
 * The front always shows the full-quality image itself (background removed on the device).
 * When a set of views around the person exists, turning cross-fades between real views;
 * without one the figure only shows its front, and says so.
 */

export const LIGHT: Record<Lighting, { tint: THREE.Color; exposure: number; key: number }> = {
  daylight: { tint: new THREE.Color(1.0, 0.97, 0.93), exposure: 1.0, key: 0.12 },
  evening: { tint: new THREE.Color(1.0, 0.84, 0.66), exposure: 0.9, key: 0.18 },
  office: { tint: new THREE.Color(0.95, 0.98, 1.03), exposure: 1.08, key: 0.06 },
};

const HEIGHT_M = 1.68;

const vert = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const frag = /* glsl */ `
  uniform sampler2D mapA;
  uniform sampler2D mapB;
  uniform float uMix;
  uniform vec3 uTint;
  uniform vec3 uGain;
  uniform float uKey;
  uniform float uOpacity;
  uniform float uFramed;
  uniform float uMirror;
  varying vec2 vUv;
  void main() {
    vec4 a = texture2D(mapA, vUv);
    vec4 b = texture2D(mapB, vUv);
    vec4 c = mix(a, b, uMix);
    if (uFramed > 0.5) {
      // no clean cut-out: show the photo itself with soft edges, like a print in the room
      float e = smoothstep(0.0, 0.04, vUv.x) * smoothstep(0.0, 0.04, 1.0 - vUv.x) * smoothstep(0.0, 0.03, vUv.y) * smoothstep(0.0, 0.03, 1.0 - vUv.y);
      c.a = e;
    }
    if (c.a < 0.02) discard;
    // light from the window side and a touch of occlusion at the feet
    float side = 1.0 + uKey * (0.5 - vUv.x);
    float foot = mix(0.86, 1.0, smoothstep(0.0, 0.05, vUv.y));
    vec3 col = c.rgb * uGain * uTint * side * foot;
    // a mirror would show the back, which we do not have: the figure is simply not drawn there
    if (uMirror > 0.5) discard;
    gl_FragColor = vec4(col, c.a * uOpacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

interface Loaded {
  key: string;
  cut: FigureCut;
  tex: THREE.Texture;
}

/** Every turning view drawn into one frame shape: same height (head to shoes), centred,
 * so a narrow side view is neither stretched nor shrunk against the front. */
async function padded(blob: Blob, aspect: number) {
  const src = await createImageBitmap(blob);
  const w = Math.round(src.height * aspect);
  const c = new OffscreenCanvas(Math.max(w, src.width), src.height);
  c.getContext("2d")!.drawImage(src, (c.width - src.width) / 2, 0);
  src.close();
  return c.convertToBlob({ type: "image/png" });
}

async function texOf(blob: Blob) {
  const bmp = await createImageBitmap(blob, { imageOrientation: "flipY", premultiplyAlpha: "none" });
  const t = new THREE.Texture(bmp as unknown as HTMLImageElement);
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 8;
  t.flipY = false;
  t.needsUpdate = true;
  return t;
}

/** Height of each part above the feet, as a share of the figure's height. */
export const PARTS: Record<string, [number, number]> = {
  face: [0.93, 0],
  collar: [0.82, 0],
  shoulder: [0.8, 0.12],
  sleeve: [0.6, 0.17],
  waist: [0.58, 0],
  hem: [0.45, 0],
  "trouser hem": [0.06, 0.05],
  shoes: [0.02, 0.06],
};

export function Figure({ position }: { position: THREE.Vector3; facing?: number }) {
  const personId = useApp((s) => s.personId);
  const outfitStep = useApp((s) => s.outfit.steps.at(-1));
  const compareOriginal = useApp((s) => s.compareOriginal);
  const lastStep = compareOriginal ? undefined : outfitStep;
  const lighting = useApp((s) => s.lighting);
  const { camera, gl } = useThree();
  const [front, setFront] = useState<Loaded | null>(null);
  const [turn, setTurn] = useState<{ set: TurnSet; texs: THREE.Texture[]; aspect: number } | null>(null);
  // reload when a turning job for this look finishes
  const figureRev = useApp((s) => s.figureRev);
  const turnReady = useSyncExternalStore(onTurnStatus, () => { const t = turnStatus(); return t && !t.running && !t.error && t.done === t.total ? t.key : ""; }, () => "");
  const group = useRef<THREE.Group>(null);
  const opacity = useRef(0);
  const shown = useRef({ from: -1, to: -1, t: 1 });

  // the image to show: the newest try-on layer, else the person's own photo
  useEffect(() => {
    let live = true;
    (async () => {
      let key: string | null = null;
      let blob: Blob | null = null;
      if (lastStep) {
        key = lastStep.key;
        blob = lastStep.image;
      } else if (personId) {
        const p = await one<Person>("people", personId);
        if (p) {
          key = p.hash;
          blob = p.prepared;
        }
      }
      if (!key || !blob) {
        if (live) setFront(null);
        return;
      }
      const cut = await figureCut(key, blob);
      const tex = await texOf(cut.blob);
      if (!live) return tex.dispose();
      setFront((old) => {
        old?.tex.dispose();
        return { key: key!, cut, tex };
      });
      const ts = await getTurnSet(key);
      if (ts && live) {
        // one at a time: the on-device cut-out model runs one image at once
        const cuts: FigureCut[] = [];
        for (const f of ts.frames) cuts.push(f.deg === 0 ? cut : await figureCut(`${key}:${f.deg}`, f.image));
        const aspect = Math.max(...cuts.map((c) => c.width / c.height));
        const texs = await Promise.all(cuts.map(async (c) => texOf(await padded(c.blob, aspect))));
        if (!live) return texs.forEach((t) => t.dispose());
        shown.current = { from: -1, to: -1, t: 1 };
        setTurn({ set: ts, texs, aspect });
        setApp({ turnMax: ts.maxDeg });
      } else if (live) {
        setTurn(null);
        setApp({ turnMax: 0, turn: 0 });
      }
    })().catch(() => live && setFront(null));
    return () => {
      live = false;
    };
  }, [personId, lastStep, turnReady, figureRev]);

  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: vert,
        fragmentShader: frag,
        side: THREE.DoubleSide,
        transparent: true,
        depthWrite: true,
        uniforms: { mapA: { value: null }, mapB: { value: null }, uMix: { value: 0 }, uTint: { value: new THREE.Color() }, uGain: { value: new THREE.Vector3(1, 1, 1) }, uKey: { value: 0.1 }, uOpacity: { value: 0 }, uFramed: { value: 0 }, uMirror: { value: 0 } },
      }),
    [],
  );
  const size = turn ? { h: HEIGHT_M, w: HEIGHT_M * turn.aspect } : front ? { h: HEIGHT_M, w: (HEIGHT_M * front.cut.width) / front.cut.height } : { h: HEIGHT_M, w: 0.6 };
  const geo = useMemo(() => {
    const g = new THREE.PlaneGeometry(size.w, size.h);
    g.translate(0, size.h / 2, 0);
    return g;
  }, [size.w, size.h]);

  const shadow = useMemo(() => {
    const c = shadowCanvas(front?.cut.feet ?? [[0.35, 0.65]]);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.NoColorSpace;
    return new THREE.MeshBasicMaterial({ map: t, color: 0x1c1a18, transparent: true, opacity: 0.62, depthWrite: false, toneMapped: false });
  }, [front]);
  // a soft cast shadow that starts at the soles and fades away behind them (lights are in front)
  const cast = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = 128;
    c.height = 128;
    const g = c.getContext("2d")!;
    // darkest at the bottom edge of the texture, which sits under the feet
    // fades to nothing before every edge of the plane, so no outline can show
    const r = g.createRadialGradient(64, 118, 0, 64, 118, 60);
    r.addColorStop(0, "rgba(0,0,0,0.5)");
    r.addColorStop(0.5, "rgba(0,0,0,0.18)");
    r.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = r;
    g.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c);
    return new THREE.MeshBasicMaterial({ map: t, color: 0x1c1a18, transparent: true, opacity: 0.35, depthWrite: false, toneMapped: false });
  }, []);

  useEffect(() => {
    mat.uniforms.uFramed.value = front?.cut.framed ? 1 : 0;
    // one gentle exposure and white-balance gain for the whole picture, measured from the
    // photo's background light (never from skin), so the person sits in the room's light
    const gn = front?.cut.gain ?? [1, 1, 1];
    (mat.uniforms.uGain.value as THREE.Vector3).set(gn[0], gn[1], gn[2]);
    if (front) {
      mat.uniforms.mapA.value = front.tex;
      mat.uniforms.mapB.value = front.tex;
    }
  }, [front, mat]);

  // drag or swipe on the canvas, and the left/right keys, turn the figure in the Atelier
  useEffect(() => {
    const el = gl.domElement.parentElement?.parentElement ?? gl.domElement;
    let x0: number | null = null;
    let t0 = 0;
    const down = (e: PointerEvent) => {
      if (getApp().stop !== 3 || !getApp().turnMax) return;
      x0 = e.clientX;
      t0 = getApp().turn;
    };
    const move = (e: PointerEvent) => {
      if (x0 === null) return;
      const max = getApp().turnMax;
      setApp({ turn: Math.max(-max, Math.min(max, t0 + (e.clientX - x0) * 0.5)) });
    };
    const up = () => (x0 = null);
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (getApp().stop !== 3 || ["INPUT", "TEXTAREA", "SELECT"].includes(t?.tagName) || document.documentElement.classList.contains("modal-open")) return;
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      const max = getApp().turnMax;
      setApp({ turn: Math.max(-max, Math.min(max, getApp().turn + (e.key === "ArrowLeft" ? -15 : 15))) });
    };
    window.addEventListener("pointerdown", down);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("keydown", key);
    void el;
    return () => {
      window.removeEventListener("pointerdown", down);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("keydown", key);
    };
  }, [gl]);

  const tmp = useMemo(() => new THREE.Vector3(), []);
  const pointerEl = useRef<HTMLElement | null>(null);
  useFrame((_, dt) => {
    const g = group.current;
    if (!g) return;
    // always face the viewer (the image is a photograph; turning changes the view, not the card)
    tmp.copy(camera.position).sub(position);
    g.rotation.y = Math.atan2(tmp.x, tmp.z);
    const L = LIGHT[lighting];
    (mat.uniforms.uTint.value as THREE.Color).lerp(L.tint, Math.min(1, dt * 4));
    mat.uniforms.uKey.value = L.key;
    // turning: show the real view nearest the angle, with a short fade on each change
    // (never a long blend of two different poses, which would ghost)
    const s = getApp();
    if (turn && front) {
      const frames = turn.set.frames;
      let best = 0;
      for (let i = 1; i < frames.length; i++) if (Math.abs(frames[i].deg - s.turn) < Math.abs(frames[best].deg - s.turn)) best = i;
      if (best !== shown.current.to) {
        shown.current = { from: shown.current.to, to: best, t: 0 };
        mat.uniforms.mapA.value = turn.texs[shown.current.from] ?? turn.texs[best];
        mat.uniforms.mapB.value = turn.texs[best];
      }
      shown.current.t = Math.min(1, shown.current.t + dt / 0.18);
      mat.uniforms.uMix.value = shown.current.t;
    } else mat.uniforms.uMix.value = 0;
    opacity.current += ((front ? 1 : 0) - opacity.current) * Math.min(1, dt * 5);
    mat.uniforms.uOpacity.value = opacity.current;
    // a pointer on the part being discussed
    const p = s.pointer;
    pointerEl.current ??= document.getElementById("figure-pointer");
    const el = pointerEl.current;
    if (el) {
      if (p && Date.now() - p.at < 12000 && front && s.stop === 3) {
        const [hy, hx] = PARTS[p.part] ?? [0.5, 0];
        tmp.set(hx * size.w, hy * size.h, 0.05).applyMatrix4(g.matrixWorld).project(camera);
        el.style.transform = `translate(${((tmp.x + 1) / 2) * window.innerWidth}px, ${((1 - tmp.y) / 2) * window.innerHeight}px)`;
        el.dataset.on = "1";
        el.querySelector("span")!.textContent = p.label;
      } else el.dataset.on = "";
    }
  });

  useEffect(() => () => geo.dispose(), [geo]);

  return (
    <group position={position}>
      {front && (
        // under and behind the feet only: the room's lights are in front of the plinth
        <mesh rotation={[-Math.PI / 2, 0, FIGURE_FACING]} position={[Math.sin(FIGURE_FACING) * -0.2, 0.003, Math.cos(FIGURE_FACING) * -0.2]} material={cast} renderOrder={2}>
          <planeGeometry args={[size.w * 1.1, 0.44]} />
        </mesh>
      )}
      <group ref={group}>
        {front && (
          // contact shadow tight under the soles, a touch behind them so none shows in front of the shoes
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.004, -0.04]} material={shadow} renderOrder={2}>
            <planeGeometry args={[size.w * 1.6, size.w * 0.3]} />
          </mesh>
        )}
        {front && (
          <mesh
            geometry={geo}
            material={mat}
            renderOrder={3}
            onBeforeRender={(_r, _s, cam) => {
              const m = cam !== camera ? 1 : 0;
              if (mat.uniforms.uMirror.value !== m) {
                mat.uniforms.uMirror.value = m;
                mat.uniformsNeedUpdate = true;
              }
            }}
          />
        )}
      </group>
    </group>
  );
}

/** Keep the room light in step with the chosen lighting mode. */
export function useLightingUniforms(u: { uExposure: { value: number }; uTint?: { value: THREE.Color } }) {
  useEffect(
    () =>
      subscribeApp(() => {
        const L = LIGHT[getApp().lighting];
        u.uExposure.value = L.exposure;
        u.uTint?.value.copy(L.tint);
      }),
    [u],
  );
}
