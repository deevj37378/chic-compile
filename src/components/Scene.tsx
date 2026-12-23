"use client";

import { Canvas, useFrame, useLoader, useThree } from "@react-three/fiber";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { cameraAt, FIGURE_FACING, FIGURE_POS, SAMPLE_FIGURE, sceneAt } from "@/lib/tour";
import { currentP, tour } from "@/lib/progress";
import { Figure } from "./Figure";
import { ClosetRail } from "./ClosetRail";
import { listGarments, onClosetChange } from "@/lib/closet/db";

/** Sample garments on the closet rail, shown only while the visitor's closet is empty. */
const samples = new Set<THREE.Object3D>();
let ownsClothes = false;
function syncSamples() {
  samples.forEach((o) => (o.visible = !ownsClothes));
}
if (typeof window !== "undefined") {
  const check = () =>
    listGarments()
      .then((g) => {
        ownsClothes = g.length > 0;
        syncSamples();
      })
      .catch(() => {});
  check();
  onClosetChange(check);
}

/* -------------------------------------------------------------------------- */
/* shared uniforms                                                             */
/* -------------------------------------------------------------------------- */
const shared = {
  uColour: { value: 0 },
  uExposure: { value: 1.0 },
  uClay: { value: new THREE.Color("#d9d4cc") },
  uGroundOpen: { value: 2.0 },
};

const STUDIO = new THREE.Color("#ece7df");

/** Flowers are too small and too many to bake; light them with a warm hemisphere. */
const beadMaterial = new THREE.ShaderMaterial({
  vertexColors: true,
  uniforms: { uColour: shared.uColour, uExposure: shared.uExposure, uClay: shared.uClay },
  vertexShader: /* glsl */ `
    varying vec3 vN;
    varying vec3 vCol;
    void main() {
      vN = normalize(mat3(modelMatrix) * normal);
      vCol = vec3(color.rgb);
      gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    uniform float uColour;
    uniform float uExposure;
    uniform vec3 uClay;
    varying vec3 vN;
    varying vec3 vCol;
    void main() {
      float up = vN.y * 0.5 + 0.5;
      vec3 light = mix(vec3(0.30, 0.16, 0.08), vec3(1.15, 0.95, 0.72), up);
      vec3 base = mix(uClay, vCol, uColour);
      gl_FragColor = vec4(base * light * uExposure, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});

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
    vec3 col = base * L * uExposure;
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

type RoomName = "closet" | "atelier" | "hall" | "ground";
/** bump after re-baking rooms, so browsers do not keep the cached files */
const ROOMS_V = "?v=2026-12-23";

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
function BakedRoom({ name, hiFrom }: { name: RoomName; hiFrom: number }) {
  const gltf = useLoader(GLTFLoader, `/rooms/${name}.glb${ROOMS_V}`);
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
        },
        transparent: false,
        depthWrite: true,
      }),
    [name],
  );

  useEffect(() => {
    let live = true;
    Promise.all([loadTex(`/rooms/${name}_light_lo.webp${ROOMS_V}`, false), loadTex(`/rooms/${name}_albedo_lo.webp${ROOMS_V}`, true)]).then(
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
  }, [name, material]);

  useFrame(({ camera }) => {
    // roof off from above, ceilings on once the camera is inside
    const inside = camera.position.y < 2.95;
    for (const c of ceilings.current) c.visible = inside;
    if (!lo || hiRequested.current || tour.p < hiFrom) return;
    hiRequested.current = true;
    Promise.all([loadTex(`/rooms/${name}_light.webp${ROOMS_V}`, false), loadTex(`/rooms/${name}_albedo.webp${ROOMS_V}`, true)]).then(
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
    const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.0, 0.78, 0.5).multiplyScalar(4) });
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
      else if (o.name.startsWith("PLACE_")) {
        // flat-shaded vertex-coloured garments
        m.geometry = m.geometry.toNonIndexed();
        m.geometry.computeVertexNormals();
        m.material = beadMaterial;
        samples.add(m);
        m.visible = !ownsClothes;
      }
      else if (o.name.startsWith("BEADS_")) {
        m.geometry = mergeVertices(m.geometry);
        m.geometry.computeVertexNormals();
        m.material = beadMaterial;
      }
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
            vec3 horizon = vec3(1.0, 0.70, 0.44);
            vec3 mid = vec3(0.98, 0.84, 0.70);
            vec3 high = vec3(0.50, 0.62, 0.82);
            vec3 sky = mix(horizon, mid, smoothstep(0.0, 0.18, h));
            sky = mix(sky, high, smoothstep(0.12, 0.65, h));
            sky = mix(sky, vec3(0.62, 0.50, 0.42), smoothstep(0.0, -0.25, h));
            sky += vec3(1.0, 0.7, 0.4) * (pow(s, 12.0) * 0.9 + pow(s, 400.0) * 3.0);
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
    const amt = tour.reducedMotion || o ? 0 : 0.06;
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

function Ready({ onReady }: { onReady: () => void }) {
  useEffect(() => {
    onReady();
  }, [onReady]);
  return null;
}

export default function Scene({ onReady }: { onReady: () => void }) {
  const [showFigure, setShowFigure] = useState(false);
  useEffect(() => {
    fetch("/rooms/meta.json")
      .then((r) => r.json())
      .then((m: { groundOpen: number }) => (shared.uGroundOpen.value = m.groundOpen))
      .catch(() => {});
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
      gl={{ antialias: true, powerPreference: "high-performance" }}
      camera={{ fov: 30, near: 0.05, far: 1000, position: [-11, 8.5, 15.5] }}
      onCreated={({ gl }) => {
        gl.toneMapping = THREE.NeutralToneMapping;
        gl.toneMappingExposure = 1.0;
      }}
    >
      <Backdrop />
      <CameraRig />
      <Suspense fallback={null}>
        <BakedRoom name="ground" hiFrom={0} />
        <BakedRoom name="closet" hiFrom={1.1} />
        <BakedRoom name="atelier" hiFrom={1.9} />
        <BakedRoom name="hall" hiFrom={2.8} />
        <Ready onReady={onReady} />
      </Suspense>
      {showFigure && <ClosetRail />}
      {showFigure && <Figure id={SAMPLE_FIGURE} position={FIGURE_POS} facing={FIGURE_FACING} />}
    </Canvas>
  );
}
