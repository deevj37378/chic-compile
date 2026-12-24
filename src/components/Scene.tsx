"use client";

import { roomsManifest, roomUrl, type RoomsManifest } from "@/lib/rooms";
import { Canvas, useFrame, useLoader, useThree } from "@react-three/fiber";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { cameraAt, FIGURE_FACING, FIGURE_POS, sceneAt } from "@/lib/tour";
import { currentP, tour } from "@/lib/progress";
import { Figure, LIGHT } from "./Figure";
import { LookbookWall } from "./LookbookWall";
import { AccessoryTable } from "./AccessoryTable";
import { AtelierStill, still } from "./AtelierStill";
import { Props } from "./Props";
import { registerCapture } from "./sceneBridge";
import { getApp, subscribeApp } from "@/lib/app/state";
import { closeWardrobe, Wardrobes } from "./Wardrobe";
import { camFocus, camFocusWanted } from "@/lib/camfocus";

/* -------------------------------------------------------------------------- */
/* shared uniforms                                                             */
/* -------------------------------------------------------------------------- */
const shared = {
  uColour: { value: 0 },
  uExposure: { value: 1.0 },
  uClay: { value: new THREE.Color("#d9d4cc") },
  uGroundOpen: { value: 2.0 },
  uTint: { value: new THREE.Color(1, 1, 1) },
};
if (typeof window !== "undefined")
  subscribeApp(() => {
    const L = LIGHT[getApp().lighting];
    shared.uExposure.value = L.exposure;
    shared.uTint.value.copy(L.tint);
  });

const STUDIO = new THREE.Color("#ece7df");

const roomVert = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorld;
  void main() {
    vUv = uv;
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

const roomFrag = /* glsl */ `
  uniform sampler2D lightMap;
  uniform sampler2D albedoMap;
  uniform float uColour;
  uniform float uExposure;
  uniform vec3 uClay;
  uniform float uFade;      // ground only: radial fade into the backdrop
  uniform float uGroundOpen;
  uniform vec3 uFadeColour;
  uniform vec3 uTint;
  uniform vec3 uGrade;      // per room white balance (Closet and Lookbook bake warm)
  uniform float uSat;       // per room saturation
  varying vec2 vUv;
  varying vec3 vWorld;
  void main() {
    vec3 e = texture2D(lightMap, vUv).rgb;
    vec3 e2 = e * e;
    vec3 L = e2 / max(1.0 - e2, 1e-3);          // decode sqrt(L/(1+L))
    vec3 albedo = texture2D(albedoMap, vUv).rgb;
    vec3 base = mix(uClay, albedo, uColour);
    // the white model reads as neutral card; warmth arrives with the colour
    float lum = dot(L, vec3(0.2126, 0.7152, 0.0722));
    L = mix(vec3(lum), L, uColour);
    vec3 col = base * L * uExposure * mix(vec3(1.0), uTint, uColour);
    // neutral oak and walls: cooler white balance, less saturation, soft highlights (no blown windows)
    vec3 graded = col * uGrade;
    float gl = dot(graded, vec3(0.2126, 0.7152, 0.0722));
    graded = mix(vec3(gl), graded, uSat);
    graded = graded / (1.0 + max(gl - 0.85, 0.0) * 0.8);
    col = mix(col, graded, uColour);
    float a = 1.0;
    if (uFade > 0.5) {
      // ground: the backdrop colour, darkened only where the house casts shade
      float shade = clamp(lum / uGroundOpen, 0.0, 1.0);
      vec3 g = uFadeColour * mix(0.58, 1.0, shade);
      float r = length(vWorld.xz - vec2(7.5, -7.0));
      col = mix(g, uFadeColour, smoothstep(10.0, 26.0, r));
    }
    gl_FragColor = vec4(col, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

type RoomName = "closet" | "atelier" | "lookbook" | "ground";

function loadTex(url: string, srgb: boolean) {
  return new Promise<THREE.Texture>((resolve, reject) => {
    new THREE.TextureLoader().load(
      url,
      (t) => {
        t.flipY = false; // glTF UV convention
        t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        t.anisotropy = 4;
        t.generateMipmaps = true;
        t.minFilter = THREE.LinearMipmapLinearFilter;
        resolve(t);
      },
      undefined,
      reject,
    );
  });
}

/** One baked room: low-res maps first, full-res when the camera gets near. */
function BakedRoom({ name, hiFrom, m }: { name: RoomName; hiFrom: number; m: RoomsManifest }) {
  const gltf = useLoader(GLTFLoader, roomUrl(m, `${name}.glb`));
  const [lo, setLo] = useState<{ light: THREE.Texture; albedo: THREE.Texture } | null>(null);
  const hiRequested = useRef(false);
  const ceilings = useRef<THREE.Mesh[]>([]);

  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: roomVert,
        fragmentShader: roomFrag,
        uniforms: {
          lightMap: { value: null },
          albedoMap: { value: null },
          uColour: shared.uColour,
          uExposure: shared.uExposure,
          uClay: shared.uClay,
          uFade: { value: name === "ground" ? 1 : 0 },
          uFadeColour: { value: STUDIO },
          uGroundOpen: shared.uGroundOpen,
          uTint: shared.uTint,
          uGrade: { value: name === "closet" ? new THREE.Vector3(0.9, 0.97, 1.12) : name === "lookbook" ? new THREE.Vector3(0.93, 0.98, 1.08) : new THREE.Vector3(1, 1, 1) },
          uSat: { value: name === "closet" ? 0.68 : name === "lookbook" ? 0.78 : 1 },
        },
        transparent: false,
        depthWrite: true,
      }),
    [name],
  );

  useEffect(() => {
    let live = true;
    Promise.all([loadTex(roomUrl(m, `${name}_light_lo.webp`), false), loadTex(roomUrl(m, `${name}_albedo_lo.webp`), true)]).then(
      ([light, albedo]) => {
        if (!live) return;
        material.uniforms.lightMap.value = light;
        material.uniforms.albedoMap.value = albedo;
        setLo({ light, albedo });
      },
    );
    return () => {
      live = false;
    };
  }, [name, material, m]);

  useFrame(({ camera }) => {
    // roof off from above, ceilings on once the camera is inside
    const inside = camera.position.y < 2.95;
    for (const c of ceilings.current) c.visible = inside;
    if (!lo || hiRequested.current || tour.p < hiFrom) return;
    hiRequested.current = true;
    Promise.all([loadTex(roomUrl(m, `${name}_light.webp`), false), loadTex(roomUrl(m, `${name}_albedo.webp`), true)]).then(
      ([light, albedo]) => {
        material.uniforms.lightMap.value = light;
        material.uniforms.albedoMap.value = albedo;
        lo.light.dispose();
        lo.albedo.dispose();
      },
    );
  });

  const scene = useMemo(() => {
    ceilings.current = [];
    const root = gltf.scene.clone(true);
    const cap = new THREE.MeshBasicMaterial({ color: "#f4f1ec" });
    const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.96, 0.9).multiplyScalar(3) });
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      if (o.name.startsWith("BAKE_")) m.material = material;
      else if (o.name.startsWith("CEIL_")) {
        m.material = material;
        ceilings.current.push(m);
      }
      else if (o.name.startsWith("CAP_")) m.material = cap;
      else if (o.name.startsWith("EMIT_")) m.material = glow;
      m.frustumCulled = true;
    });
    if (name === "ground") root.renderOrder = -1;
    return root;
  }, [gltf, material, name]);

  return <primitive object={scene} visible={!!lo} />;
}

/* -------------------------------------------------------------------------- */
/* backdrop: studio white for the floor plan, sunset sky inside the rooms      */
/* -------------------------------------------------------------------------- */
function Backdrop() {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: { uInterior: { value: 0 }, uStudio: { value: STUDIO } },
        vertexShader: /* glsl */ `
          varying vec3 vDir;
          void main() {
            vDir = normalize(position);
            vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            gl_Position = p.xyww;
          }`,
        fragmentShader: /* glsl */ `
          uniform float uInterior;
          uniform vec3 uStudio;
          varying vec3 vDir;
          void main() {
            float h = vDir.y;
            // sun sits low in the south-west (three.js: -x, +z)
            vec3 sunDir = normalize(vec3(-0.85, 0.22, 0.55));
            float s = max(dot(normalize(vDir), sunDir), 0.0);
            // a soft daytime sky through the windows (not a sunset): never orange or blown out
            vec3 horizon = vec3(0.86, 0.85, 0.82);
            vec3 mid = vec3(0.80, 0.84, 0.88);
            vec3 high = vec3(0.58, 0.68, 0.82);
            vec3 sky = mix(horizon, mid, smoothstep(0.0, 0.18, h));
            sky = mix(sky, high, smoothstep(0.12, 0.65, h));
            sky = mix(sky, vec3(0.62, 0.50, 0.42), smoothstep(0.0, -0.25, h));
            sky += vec3(1.0, 0.92, 0.8) * (pow(s, 12.0) * 0.25 + pow(s, 400.0) * 0.8);
            vec3 col = mix(uStudio, sky, uInterior);
            gl_FragColor = vec4(col, 1.0);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }`,
      }),
    [],
  );
  useFrame(() => {
    mat.uniforms.uInterior.value = sceneAt(currentP()).interior;
  });
  return (
    <mesh material={mat} renderOrder={-10} frustumCulled={false}>
      <sphereGeometry args={[400, 32, 16]} />
    </mesh>
  );
}

/* -------------------------------------------------------------------------- */
/* camera                                                                      */
/* -------------------------------------------------------------------------- */
function CameraRig() {
  const { camera, size } = useThree();
  const pos = useMemo(() => new THREE.Vector3(), []);
  const look = useMemo(() => new THREE.Vector3(), []);
  const drift = useRef({ x: 0, y: 0, tx: 0, ty: 0 });
  const tmpV = useMemo(() => new THREE.Vector3(), []);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      drift.current.tx = (e.clientX / window.innerWidth - 0.5) * 2;
      drift.current.ty = (e.clientY / window.innerHeight - 0.5) * 2;
    };
    window.addEventListener("pointermove", onMove);
    return () => window.removeEventListener("pointermove", onMove);
  }, []);

  useFrame((_, dt) => {
    const p = currentP();
    let fov = cameraAt(p, pos, look);
    // development only: pin the camera for close-up screenshots
    const o = process.env.NODE_ENV !== "production" ? (window as unknown as { __cam?: { pos: number[]; look: number[]; fov: number } }).__cam : undefined;
    if (o) {
      pos.fromArray(o.pos);
      look.fromArray(o.look);
      fov = o.fov;
    }
    // stepping up to an open wardrobe, blended over the tour; scrolling away closes it
    if (camFocusWanted() && Math.abs(p - 2) > 0.35) closeWardrobe();
    camFocus.w = tour.reducedMotion ? (camFocusWanted() ? 1 : 0) : THREE.MathUtils.damp(camFocus.w, camFocusWanted() ? 1 : 0, 3.2, dt);
    if (camFocus.shot && camFocus.w > 1e-3) {
      const e = camFocus.w * camFocus.w * (3 - 2 * camFocus.w);
      pos.lerp(tmpV.fromArray(camFocus.shot.pos), e);
      look.lerp(tmpV.fromArray(camFocus.shot.look), e);
      fov = THREE.MathUtils.lerp(fov, camFocus.shot.fov, e);
    }
    const cam = camera as THREE.PerspectiveCamera;
    // keep the horizontal framing on tall (phone) screens
    const aspect = size.width / size.height;
    const ref = 16 / 10;
    let vfov = fov;
    if (aspect < ref) {
      const h = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(fov) / 2) * (ref / aspect));
      vfov = Math.min(THREE.MathUtils.radToDeg(h), fov * 2.8, 88);
    }
    // a little parallax from the mouse, never in reduced motion
    const d = drift.current;
    const k = tour.reducedMotion ? 0 : 1 - Math.exp(-dt * 2.5);
    d.x += (d.tx - d.x) * k;
    d.y += (d.ty - d.y) * k;
    const amt = tour.reducedMotion || o || still.w > 0.001 ? 0 : 0.06;
    cam.position.copy(pos);
    cam.position.x += d.x * amt * (p > 1.6 ? 1 : 6);
    cam.position.y -= d.y * amt * (p > 1.6 ? 0.6 : 3);
    cam.lookAt(look);
    if (Math.abs(cam.fov - vfov) > 1e-3) {
      cam.fov = vfov;
      cam.updateProjectionMatrix();
    }
    const s = sceneAt(p);
    shared.uColour.value = s.colour;
  });
  return null;
}

/** Lets the stylist see the view: a small JPEG of the last rendered frame. */
function Capture() {
  const { gl } = useThree();
  useEffect(() => {
    const small = document.createElement("canvas");
    registerCapture(() => {
      const src = gl.domElement;
      const s = Math.min(1, 768 / Math.max(src.width, src.height));
      small.width = Math.round(src.width * s);
      small.height = Math.round(src.height * s);
      small.getContext("2d")!.drawImage(src, 0, 0, small.width, small.height);
      return small.toDataURL("image/jpeg", 0.8);
    });
    return () => registerCapture(null);
  }, [gl]);
  return null;
}

function Ready({ onReady }: { onReady: () => void }) {
  useEffect(() => {
    onReady();
  }, [onReady]);
  return null;
}

export default function Scene({ onReady }: { onReady: () => void }) {
  const [showFigure, setShowFigure] = useState(false);
  const [m, setM] = useState<RoomsManifest | null>(null);
  useEffect(() => {
    roomsManifest()
      .then((mf) => {
        if (typeof mf.meta.groundOpen === "number") shared.uGroundOpen.value = mf.meta.groundOpen;
        setM(mf);
      })
      .catch((e) => console.error("The rooms could not be loaded", e));
  }, []);
  useEffect(() => {
    // fetch the figure only once the visitor heads into the house
    let raf = 0;
    const check = () => {
      if (tour.p > 1.2) setShowFigure(true);
      else raf = requestAnimationFrame(check);
    };
    raf = requestAnimationFrame(check);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <Canvas
      dpr={[1, 2]}
      gl={{ antialias: true, powerPreference: "high-performance", preserveDrawingBuffer: true }}
      camera={{ fov: 30, near: 0.05, far: 1000, position: [-11, 8.5, 15.5] }}
      onCreated={({ gl }) => {
        gl.toneMapping = THREE.NeutralToneMapping;
        gl.toneMappingExposure = 1.0;
      }}
    >
      <Backdrop />
      <CameraRig />
      <Suspense fallback={null}>
        {m && (
          <>
            <BakedRoom name="ground" hiFrom={0} m={m} />
            <BakedRoom name="closet" hiFrom={1.1} m={m} />
            <BakedRoom name="atelier" hiFrom={1.9} m={m} />
            <BakedRoom name="lookbook" hiFrom={2.8} m={m} />
            <Ready onReady={onReady} />
          </>
        )}
      </Suspense>
      {showFigure && <Wardrobes />}
      {showFigure && <Props />}
      {showFigure && <AtelierStill />}
      {showFigure && <Figure position={FIGURE_POS} facing={FIGURE_FACING} />}
      {showFigure && <AccessoryTable />}
      {showFigure && <LookbookWall />}
      <Capture />
    </Canvas>
  );
}
