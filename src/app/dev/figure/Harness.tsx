"use client";
import { useEffect } from "react";

export default function Harness() {
  useEffect(() => {
    (window as unknown as { __cut: unknown }).__cut = async (url: string) => {
      const { personFigure } = await import("@/lib/figure/person");
      const blob = await (await fetch(url)).blob();
      const t0 = performance.now();
      const f = await personFigure(blob);
      const ms = Math.round(performance.now() - t0);
      const buf = new Uint8Array(await f.blob.arrayBuffer());
      let bin = "";
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      return { png: btoa(bin), width: f.width, height: f.height, feet: f.feet, gain: f.gain, quality: f.quality, method: f.method, ms };
    };
    (window as unknown as { __cutOld: unknown }).__cutOld = async (url: string) => {
      const { cutOut } = await import("@/lib/closet/cutout");
      const bmp = await createImageBitmap(await (await fetch(url)).blob());
      const c = document.createElement("canvas");
      c.width = bmp.width;
      c.height = bmp.height;
      c.getContext("2d")!.drawImage(bmp, 0, 0);
      const r = await cutOut(c, undefined, 2048);
      return r ? r.canvas.toDataURL("image/png").split(",")[1] : null;
    };
    document.body.dataset.ready = "1";
  }, []);
  return <p>figure harness</p>;
}
