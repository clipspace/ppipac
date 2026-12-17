/**
 * Runtime wrapper around `expo-network` for the update Wi-Fi gate.
 *
 * The native module is loaded optionally: an APK built before `expo-network`
 * was added receives this JavaScript over OTA and must not crash at import.
 * Without the module the connection type is honestly `unknown`, which blocks
 * automatic downloads and lets a manual check ask first.
 */

import { Platform } from "react-native";
import { requireOptionalNativeModule } from "expo";

import {
  normalizeUpdateNetwork,
  type UpdateNetwork,
  type UpdateNetworkState,
} from "./update-network";

interface ExpoNetworkNative {
  getNetworkStateAsync?: () => Promise<UpdateNetworkState>;
  addListener?: (
    event: string,
    listener: (event: UpdateNetworkState) => void,
  ) => { remove: () => void };
}

let resolved = false;
let nativeModule: ExpoNetworkNative | null = null;

function networkModule(): ExpoNetworkNative | null {
  if (resolved) return nativeModule;
  resolved = true;
  // Only Android can replace itself/OTA in this app; elsewhere stay unknown.
  if (Platform.OS !== "android") return null;
  try {
    nativeModule =
      requireOptionalNativeModule<ExpoNetworkNative>("ExpoNetwork") ?? null;
  } catch {
    nativeModule = null;
  }
  return nativeModule;
}

let current: UpdateNetwork = "unknown";
let inflight: Promise<UpdateNetwork> | null = null;
let watched = false;
let nativeSubscription: { remove: () => void } | null = null;
const listeners = new Set<(network: UpdateNetwork) => void>();

/** Last known connection kind; `unknown` until `refreshUpdateNetwork()` runs. */
export function getUpdateNetwork(): UpdateNetwork {
  return current;
}

function publish(next: UpdateNetwork): void {
  if (next === current) return;
  current = next;
  for (const listener of [...listeners]) listener(next);
}

/** Ask the native module (or fall back to `unknown` when it is absent). */
export function refreshUpdateNetwork(): Promise<UpdateNetwork> {
  if (inflight) return inflight;
  const module = networkModule();
  if (!module?.getNetworkStateAsync) {
    publish("unknown");
    return Promise.resolve(current);
  }
  inflight = module
    .getNetworkStateAsync()
    .then((state) => {
      publish(normalizeUpdateNetwork(state));
      return current;
    })
    .catch(() => {
      publish("unknown");
      return current;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

function watch(): void {
  if (watched) return;
  watched = true;
  const module = networkModule();
  if (module?.addListener) {
    try {
      nativeSubscription = module.addListener(
        "onNetworkStateChanged",
        (event) => {
          publish(normalizeUpdateNetwork(event));
        },
      );
    } catch {
      nativeSubscription = null;
    }
  }
  void refreshUpdateNetwork();
}

/**
 * Subscribe to connection-type changes while the app is in the foreground.
 * The listener is removed with the last subscriber so the background/foreground
 * lifecycle stays predictable.
 */
export function subscribeUpdateNetwork(
  listener: (network: UpdateNetwork) => void,
): () => void {
  listeners.add(listener);
  watch();
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    nativeSubscription?.remove();
    nativeSubscription = null;
    watched = false;
  };
}
