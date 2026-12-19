"use client";

import { useEffect, useState } from "react";
import { GovernorClient } from "@nebgov/sdk";
import { readGovernorConfig } from "../lib/nebgov-env";
import { useWallet } from "../lib/wallet-context";

/** Null means status is unavailable, not that governance is unpaused. */
export function usePausedState(): boolean | null {
  const [paused, setPaused] = useState<boolean | null>(null);
  const { publicKey } = useWallet();
  useEffect(() => {
    let active = true;
    const config = readGovernorConfig();
    if (!config) return;
    const refresh = async () => {
      try {
        const client = new GovernorClient({ ...config, ...(publicKey ? { simulationAccount: publicKey } : {}) });
        const result = await client.isPaused();
        if (active) setPaused(result);
      } catch {
        // Keep the last known state during a transient RPC failure.
      }
    };
    void refresh();
    const timer = setInterval(refresh, 30_000);
    return () => { active = false; clearInterval(timer); };
  }, [publicKey]);
  return paused;
}
