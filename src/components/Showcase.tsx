"use client";

import { useState } from "react";
import { setApp } from "@/lib/app/state";
import { SHOWCASE } from "@/lib/showcase";

/**
 * A real try-on, recorded through this app, on the opening screen: it is in the page itself, so it
 * shows before the 3D house has loaded, needs no access code and works when the try-on service is
 * down. Always labelled as recorded and AI-generated.
 */
export function Showcase({ hidden }: { hidden: boolean }) {
  const [at, setAt] = useState(50);
  return (
    <figure className="showcase" inert={hidden} aria-label="A try-on made earlier with Chic Compile">
      <div className="showcase-frame" style={{ ["--at" as string]: `${at}%` }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/showcase/before.webp" width={540} height={960} alt="The AI-generated sample model in her own clothes" fetchPriority="high" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="showcase-after" src="/showcase/after.webp" width={540} height={960} alt={`The same model wearing ${SHOWCASE.pieces}`} fetchPriority="high" />
        <span className="showcase-line" aria-hidden="true" />
        <span className="showcase-tag showcase-tag-after" aria-hidden="true">
          After
        </span>
        <span className="showcase-tag showcase-tag-before" aria-hidden="true">
          Before
        </span>
        <input type="range" min={0} max={100} value={at} onChange={(e) => setAt(Number(e.target.value))} aria-label="Compare before and after" aria-valuetext={`${at}% after`} />
      </div>
      <figcaption>
        <strong>{SHOWCASE.title}</strong>
        <span>
          Real try-on, recorded {SHOWCASE.date}: {SHOWCASE.seconds}. AI-generated model and images, made with Clothsy AI.
        </span>
        <button className="btn btn-primary btn-small" onClick={() => setApp({ panel: "people" })}>
          Try it on yourself
        </button>
      </figcaption>
    </figure>
  );
}
