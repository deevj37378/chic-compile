"use client";

import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { SparkRenderer, SplatMesh } from "@sparkjsdev/spark";
import type { FigureManifest } from "@/lib/figure/pipeline";

/**
 * A person on a plinth, built by src/lib/figure/pipeline.ts.
 *
 * Front views show the photo cutout itself (sharp face, real skin), given a little
 * depth so it is not a flat card. Within `maxTurnDeg` of the front the figure turns
 * part of the way towards the viewer, so the photo is never seen far off-axis; beyond
 * it she turns with the viewer. Figures whose 3D splat passed a visual check
 * (`maxTurnDeg` > `photoTurnDeg`) cross-fade to the splat for wider turns.
 */

const DEG = Math.PI / 180;
/** share of the viewer's angle the figure turns towards them */
const FOLLOW = 0.45;

export interface FigureLook {
  /** multiplies the figure's colour so it sits in the room's light */
  tint: THREE.ColorRepresentation;
  /** 0..1: how much brighter the side facing the key light is */
  keySide: number;
  /** key light direction in world space (horizontal is enough) */
  keyDir: [number, number, number];
}

export const ATELIER_LOOK: FigureLook = {
  tint: new THREE.Color(1.0, 0.9, 0.78),
  keySide: 0.16,
  keyDir: [-0.85, 0, 0.55],
};

const photoVert = /* glsl */ `
  uniform sampler2D depthMap;
  uniform float uDepth;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying float vY;
  void main() {
    vUv = uv;
    float d = texture2D(depthMap, uv).r;
    vec3 p = position + vec3(0.0, 0.0, d * uDepth);
    // normal from the depth gradient, for gentle side shading
    vec2 px = vec2(1.0 / 64.0, 1.0 / 192.0);
    float dx = texture2D(depthMap, uv + vec2(px.x, 0.0)).r - texture2D(depthMap, uv - vec2(px.x, 0.0)).r;
    vec3 n = normalize(vec3(-dx * 3.0, 0.0, 1.0));
    vNormalW = normalize(mat3(modelMatrix) * n);
    vec4 w = modelMatrix * vec4(p, 1.0);
    vY = position.y;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

const photoFrag = /* glsl */ `
  uniform sampler2D map;
  uniform vec3 uTint;
  uniform vec3 uKeyDir;
  uniform float uKeySide;
  uniform float uOpacity;
  uniform float uFootY;
  varying vec2 vUv;
  varying vec3 vNormalW;
  varying float vY;
  void main() {
    vec4 c = texture2D(map, vUv);
    if (c.a < 0.01) discard;
    float key = dot(normalize(vNormalW.xz), normalize(uKeyDir.xz));
    float shade = 1.0 + uKeySide * key;
    // a touch of occlusion where the shoes meet the plinth
    shade *= mix(0.82, 1.0, smoothstep(uFootY, uFootY + 0.07, vY));
    vec3 col = c.rgb * uTint * shade;
    gl_FragColor = vec4(col, c.a * uOpacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

/**
 * Depth from the silhouette: distance to the edge, rounded like a cylinder.
 * Cheap, deterministic and works on any cutout, with no extra model.
 */
function depthFromAlpha(img: HTMLImageElement, w = 64, h = 192) {
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, w, h);
  const a = ctx.getImageData(0, 0, w, h).data;
  const INF = 1e6;
  const d = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = a[i * 4 + 3] > 100 ? INF : 0;
  // two-pass chamfer distance (horizontal distance matters most for a body)
  for (let y = 0; y < h; y++) {
    for (let x = 1; x < w; x++) d[y * w + x] = Math.min(d[y * w + x], d[y * w + x - 1] + 1);
    for (let x = w - 2; x >= 0; x--) d[y * w + x] = Math.min(d[y * w + x], d[y * w + x + 1] + 1);
  }
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    // radius of this row's widest part, so thin limbs and the torso both round off
    let rmax = 0;
    for (let x = 0; x < w; x++) rmax = Math.max(rmax, Math.min(d[y * w + x], 40));
    for (let x = 0; x < w; x++) {
      const t = rmax > 0 ? Math.min(d[y * w + x], 40) / Math.max(rmax, 3) : 0;
      const z = Math.sqrt(Math.max(0, 1 - (1 - t) * (1 - t))) * Math.min(1, rmax / 12);
      const v = Math.round(z * 255);
      const i = (y * w + x) * 4;
      out[i] = out[i + 1] = out[i + 2] = v;
      out[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(out, w, h, THREE.RGBAFormat);
  tex.flipY = true;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function contactShadowTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, "rgba(0,0,0,1)");
  grad.addColorStop(0.35, "rgba(0,0,0,0.55)");
  grad.addColorStop(0.7, "rgba(0,0,0,0.15)");
  grad.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

export function Figure({
  id,
  position,
  facing,
  look = ATELIER_LOOK,
}: {
  id: string;
  position: THREE.Vector3;
  /** world yaw the figure's front points along (radians, 0 = +z) */
  facing: number;
  look?: FigureLook;
}) {
  const base = `/figures/${id}`;
  const { gl, scene, camera } = useThree();
  const [manifest, setManifest] = useState<FigureManifest | null>(null);
  const holder = useRef<THREE.Group>(null);
  const splatRef = useRef<SplatMesh | null>(null);
  const fade = useRef(0);

  useEffect(() => {
    let live = true;
    fetch(`${base}/figure.json`)
      .then((r) => r.json())
      .then((m: FigureManifest) => live && setManifest(m))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [base]);

  const photo = useMemo(() => {
    if (!manifest) return null;
    const p = manifest.photo;
    const span = p.bottom - p.top;
    const H = manifest.heightM / span;
    const W = (H * p.width) / p.height;
    const geo = new THREE.PlaneGeometry(W, H, 64, 192);
    // feet on y = 0, feet centred on x = 0
    geo.translate((0.5 - (p.centerX ?? p.footX)) * W, p.bottom * H - H / 2, 0);
    const mat = new THREE.ShaderMaterial({
      vertexShader: photoVert,
      fragmentShader: photoFrag,
      transparent: true,
      depthWrite: true,
      uniforms: {
        map: { value: null },
        depthMap: { value: null },
        uDepth: { value: 0.085 },
        uTint: { value: new THREE.Color(look.tint) },
        uKeyDir: { value: new THREE.Vector3(...look.keyDir) },
        uKeySide: { value: look.keySide },
        uOpacity: { value: 0 },
        uFootY: { value: 0 },
      },
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 2;
    return mesh;
  }, [manifest, look]);

  // photo texture + depth
  useEffect(() => {
    if (!photo || !manifest) return;
    const mat = photo.material as THREE.ShaderMaterial;
    const img = new Image();
    img.decoding = "async";
    img.src = `${base}/${manifest.photo.file}`;
    let live = true;
    img.onload = () => {
      if (!live) return;
      const tex = new THREE.Texture(img);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = gl.capabilities.getMaxAnisotropy();
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.needsUpdate = true;
      mat.uniforms.map.value = tex;
      mat.uniforms.depthMap.value = depthFromAlpha(img);
      mat.uniforms.uOpacity.value = 1;
    };
    return () => {
      live = false;
      (mat.uniforms.map.value as THREE.Texture | null)?.dispose();
      (mat.uniforms.depthMap.value as THREE.Texture | null)?.dispose();
      photo.geometry.dispose();
      mat.dispose();
    };
  }, [photo, manifest, base, gl]);

  const useSplat = !!manifest?.splat && manifest.maxTurnDeg > manifest.photoTurnDeg + 2;

  // 3D splat for wide turns, only when it passed a visual check
  useEffect(() => {
    if (!useSplat || !manifest?.splat || !holder.current) return;
    const spark = new SparkRenderer({ renderer: gl });
    scene.add(spark);
    const splat = new SplatMesh({ url: `${base}/${manifest.splat.file}` });
    // TripoSplat's front looks along +x once upright; turn it to face +z like the photo
    splat.rotation.y = Math.PI / 2;
    // match the photo's overall colour, then the room's light
    const pm = manifest.photo.meanRGB, sm = manifest.splat.meanRGB;
    const tint = new THREE.Color(look.tint);
    splat.recolor = new THREE.Color(
      Math.min(2, (pm[0] / sm[0]) * tint.r),
      Math.min(2, (pm[1] / sm[1]) * tint.g),
      Math.min(2, (pm[2] / sm[2]) * tint.b),
    );
    splat.opacity = 0;
    holder.current.add(splat);
    splatRef.current = splat;
    return () => {
      splat.removeFromParent();
      scene.remove(spark);
      splat.dispose();
      splatRef.current = null;
    };
  }, [useSplat, manifest, base, gl, scene, look]);

  const shadow = useMemo(() => {
    const tex = contactShadowTexture();
    const mat = new THREE.MeshBasicMaterial({ map: tex, color: 0x2a1a10, transparent: true, opacity: 0.5, depthWrite: false, toneMapped: false });
    const group = new THREE.Group();
    // soft wide pool plus a tighter, darker core under the shoes
    const pool = new THREE.Mesh(new THREE.PlaneGeometry(0.95, 0.62), mat);
    const core = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.26), mat.clone());
    (core.material as THREE.MeshBasicMaterial).opacity = 0.55;
    for (const m of [pool, core]) {
      m.rotation.x = -Math.PI / 2;
      m.renderOrder = 1;
      group.add(m);
    }
    // the pool leans away from the key light
    const k = new THREE.Vector3(...look.keyDir).setY(0).normalize();
    pool.position.set(-k.x * 0.12, 0.003, -k.z * 0.12);
    core.position.y = 0.004;
    return group;
  }, [look]);

  const tmp = useMemo(() => new THREE.Vector3(), []);
  useFrame((_, dt) => {
    const h = holder.current;
    if (!h || !manifest) return;
    // signed angle between the figure's front and the direction to the camera
    tmp.copy(camera.position).sub(position);
    const toCam = Math.atan2(tmp.x, tmp.z);
    const rel = Math.atan2(Math.sin(toCam - facing), Math.cos(toCam - facing));
    const limit = manifest.maxTurnDeg * DEG;
    // the angle the viewer actually sees the figure from: she turns part of the way
    // towards them, and past the limit turns with them
    const seen = Math.sign(rel) * Math.min(Math.abs(rel), limit) * (1 - FOLLOW);
    h.rotation.y = facing + rel - seen;
    // cross-fade to the splat only for figures that allow wide turns
    const photoEdge = manifest.photoTurnDeg * (1 - FOLLOW) * DEG;
    const want = splatRef.current ? THREE.MathUtils.smoothstep(Math.abs(seen), photoEdge * 0.7, photoEdge) : 0;
    fade.current += (want - fade.current) * Math.min(1, dt * 10);
    const f = fade.current;
    if (photo) {
      const m = photo.material as THREE.ShaderMaterial;
      if (m.uniforms.map.value) m.uniforms.uOpacity.value = 1 - f;
      photo.visible = f < 0.995;
    }
    if (splatRef.current) {
      splatRef.current.opacity = f;
      splatRef.current.visible = f > 0.005;
    }
  });

  return (
    <group position={position}>
      <primitive object={shadow} />
      <group ref={holder}>{photo && <primitive object={photo} />}</group>
    </group>
  );
}
