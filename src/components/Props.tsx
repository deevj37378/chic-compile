"use client";

import { roomsManifest } from "@/lib/rooms";
import { useEffect, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

/**
 * Live models placed where the room build put them (public/rooms/props.json): the CC0
 * potted plants, whose see-through leaves cannot be baked into the room textures.
 * Their shadows are already in the bake. Loaded after the rooms, so they never slow the first view.
 */
interface Prop {
  asset: string;
  room: string;
  x: number;
  y: number;
  rot: number;
  scale: number;
  zmin: number;
}

const loader = new GLTFLoader();
const cache = new Map<string, Promise<THREE.Group>>();

function model(asset: string) {
  let p = cache.get(asset);
  if (!p) {
    p = loader.loadAsync(`/models/${asset}/${asset}_1k.gltf`).then((g) => {
      g.scene.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
        if (!m) return;
        // leaves: crisp cut-outs, lit from both sides
        if (m.alphaTest > 0 || m.transparent) {
          m.alphaTest = 0.5;
          m.transparent = false;
          m.side = THREE.DoubleSide;
        }
        m.envMapIntensity = 0.6;
      });
      return g.scene;
    });
    cache.set(asset, p);
  }
  return p;
}

function One({ p }: { p: Prop }) {
  const [obj, setObj] = useState<THREE.Object3D | null>(null);
  useEffect(() => {
    let live = true;
    model(p.asset)
      .then((s) => live && setObj(s.clone(true)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [p.asset]);
  if (!obj) return null;
  // Blender (z up, y north) → three.js (y up, z south)
  return (
    <group position={[p.x, 0, -p.y]} rotation={[0, p.rot, 0]} scale={p.scale}>
      <primitive object={obj} position={[0, -p.zmin, 0]} />
    </group>
  );
}

export function Props({ after = true }: { after?: boolean }) {
  const [props, setProps] = useState<Prop[]>([]);
  useEffect(() => {
    if (!after) return;
    roomsManifest()
      .then((m) => setProps(m.props as Prop[]))
      .catch(() => {});
  }, [after]);
  return (
    <group>
      {props.map((p, i) => (
        <One key={i} p={p} />
      ))}
    </group>
  );
}
