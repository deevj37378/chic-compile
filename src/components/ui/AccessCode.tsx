"use client";

import { useState } from "react";
import { refreshQuota } from "@/lib/app/state";

/** Enter the judges' access code. A wrong code is refused by the server and said plainly. */
export function AccessCode({ onDone }: { onDone?: () => void }) {
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="access-code"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          const r = await fetch("/api/access", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code }) });
          const j = await r.json().catch(() => ({}));
          setMsg(r.ok ? "Access code accepted. Live try-ons are on." : (j.error ?? "That code did not work."));
          setCode("");
          await refreshQuota();
          if (r.ok) onDone?.();
        } catch {
          setMsg("Could not reach the server. Try again.");
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="row">
        <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Access code" aria-label="Access code" autoComplete="off" spellCheck={false} />
        <button className="btn btn-small" type="submit" disabled={!code.trim() || busy}>
          Use code
        </button>
      </div>
      {msg && (
        <p className="small" role="status">
          {msg}
        </p>
      )}
    </form>
  );
}
