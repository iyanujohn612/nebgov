"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePausedState } from "../hooks/usePausedState";

export function PausedBanner() {
  const paused = usePausedState();
  const [dismissed, setDismissed] = useState(false);
  useEffect(() => { if (paused === false) setDismissed(false); }, [paused]);
  if (!paused || dismissed) return null;
  return (
    <div role="status" className="flex items-center justify-between gap-3 bg-amber-100 px-4 py-3 text-amber-950">
      <span>Governance is paused. <Link href="/guardian" className="underline">View guardian details</Link>.</span>
      <button type="button" aria-label="Dismiss pause notice" onClick={() => setDismissed(true)}>×</button>
    </div>
  );
}
