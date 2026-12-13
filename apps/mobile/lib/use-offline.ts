/**
 * The connectivity snapshot, exposed to React.
 *
 * The value itself lives in `lib/api.ts` because that is where every request
 * outcome is known. This file only subscribes to it and seeds the "last
 * synced" hint from the cache the first time a screen asks.
 */

import { useEffect, useSyncExternalStore } from "react";

import {
  getConnectivity,
  noteCachedLastContact,
  probeConnectivity,
  subscribeConnectivity,
} from "./api";
import type { ConnectivitySnapshot } from "./offline";
import { readLastSyncedAt } from "./settings";

let seeded = false;

/**
 * The banner may say "last synced 14:32" before the first request completes:
 * `writeSyncCursor` already stores when the last sync succeeded. A failed read
 * only changes the wording to "no sync yet", never the state.
 */
async function seedLastSynced(): Promise<void> {
  if (seeded) return;
  seeded = true;
  try {
    const raw = await readLastSyncedAt();
    const at = raw ? Date.parse(raw) : Number.NaN;
    if (Number.isFinite(at)) noteCachedLastContact(at);
  } catch {
    // A missing hint is not worth a user-visible failure.
  }
}

export interface OfflineState extends ConnectivitySnapshot {
  offline: boolean;
  /** Ask the server directly; resolves true when it answered. */
  retry: () => Promise<boolean>;
}

export function useOffline(): OfflineState {
  const snapshot = useSyncExternalStore(
    subscribeConnectivity,
    getConnectivity,
    getConnectivity,
  );
  useEffect(() => {
    void seedLastSynced();
  }, []);
  return {
    state: snapshot.state,
    lastContactAt: snapshot.lastContactAt,
    offline: snapshot.state === "offline",
    retry: probeConnectivity,
  };
}
