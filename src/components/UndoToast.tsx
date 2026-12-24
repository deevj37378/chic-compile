"use client";

import { useEffect, useState } from "react";
import { clearUndo, onUndo, type UndoNotice } from "@/lib/undo";

/** "Deleted … Undo" for ten seconds after a delete. */
export function UndoToast() {
  const [n, setN] = useState<UndoNotice | null>(null);
  useEffect(() => onUndo(setN), []);
  useEffect(() => {
    if (!n) return;
    const t = window.setTimeout(() => clearUndo(), 10000);
    return () => window.clearTimeout(t);
  }, [n]);
  if (!n) return null;
  return (
    <div className="undo-toast" role="status">
      <span>{n.text}</span>
      <button className="btn btn-small" onClick={() => n.undo()}>
        Undo
      </button>
      <button className="icon-btn" aria-label="Dismiss" onClick={clearUndo}>
        ×
      </button>
    </div>
  );
}
