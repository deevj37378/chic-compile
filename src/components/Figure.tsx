"use client";

import { useThree } from "@react-three/fiber";
import { useEffect } from "react";
import * as THREE from "three";
import { SparkRenderer, SplatMesh } from "@sparkjsdev/spark";

/**
 * The sample person as a Gaussian splat, standing on the Atelier plinth.
 * TripoSplat output is ~1 unit tall, centred on the origin and upside down.
 */
const HEIGHT = 1.66; // metres
const RAW_HEIGHT = 0.99;
const RAW_FOOT = 0.498; // after the flip, feet sit this far below the origin

export function Figure({ position, facing = 0 }: { position: THREE.Vector3; facing?: number }) {
  const { gl, scene } = useThree();

  useEffect(() => {
    const spark = new SparkRenderer({ renderer: gl });
    scene.add(spark);

    const holder = new THREE.Group();
    holder.position.copy(position);
    holder.rotation.y = facing;
    const s = HEIGHT / RAW_HEIGHT;
    const splat = new SplatMesh({ url: "/splats/sample-person.ply" });
    splat.scale.setScalar(s);
    splat.rotation.set(0, 0, Math.PI); // upright
    splat.position.y = RAW_FOOT * s;
    holder.add(splat);
    scene.add(holder);

    return () => {
      scene.remove(holder);
      scene.remove(spark);
      splat.dispose();
    };
  }, [gl, scene, position, facing]);

  return null;
}
