/**
 * Runtime network snapshot + hooks for the media data-saver gates.
 *
 * `expo-network` is loaded optionally (same pattern as the update Wi-Fi gate):
 * an older native binary that receives this JS over OTA reports `unknown`,
 * which blocks Wi-Fi-only downloads instead of sending them over cellular.
 * The network listener is shared by every mounted media/avatar component, so
 * there is one subscription and no polling.
 */

import { useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { requireOptionalNativeModule } from "expo";

import {
  autoDownloadAllowed,
  normalizeAutoDownload,
  type AutoDownloadPolicy,
} from "./data-saver";
import {
  normalizeUpdateNetwork,
  type UpdateNetwork,
  type UpdateNetworkState,
} from "./update-network";
import { usePreferences } from "./use-preferences";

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
  if (Platform.OS === "web") return null;
  try {
    nativeModule =
      requireOptionalNativeModule<ExpoNetworkNative>("ExpoNetwork") ?? null;
  } catch {
    nativeModule = null;
  }
  return nativeModule;
}

interface WebNavigator extends Navigator {
  connection?: {
    type?: string;
    effectiveType?: string;
    saveData?: boolean;
  };
}

function webNetwork(): UpdateNetwork {
  if (typeof navigator === "undefined") return "unknown";
  if (navigator.onLine === false) return "offline";
  const connection = (navigator as WebNavigator).connection;
  if (connection) {
    if (connection.saveData === true) return "other";
    const type = (connection.type ?? "").toLowerCase();
    if (type === "cellular") return "cellular";
    if (type === "wifi" || type === "ethernet") return type;
    const effective = (connection.effectiveType ?? "").toLowerCase();
    if (effective === "slow-2g" || effective === "2g" || effective === "3g") {
      return "cellular";
    }
  }
  // Desktop browsers do not expose a connection type; an online browser is
  // treated as unmetered rather than disabling previews everywhere.
  return "wifi";
}

let current: UpdateNetwork = Platform.OS === "web" ? webNetwork() : "unknown";
let watched = false;
let inflight: Promise<UpdateNetwork> | null = null;
let nativeSubscription: { remove: () => void } | null = null;
let webCleanup: (() => void) | null = null;
const listeners = new Set<() => void>();

function publish(next: UpdateNetwork): void {
  if (next === current) return;
  current = next;
  for (const listener of [...listeners]) listener();
}

function refresh(): void {
  if (Platform.OS === "web") {
    publish(webNetwork());
    return;
  }
  if (inflight) return;
  const module = networkModule();
  if (!module?.getNetworkStateAsync) {
    publish("unknown");
    return;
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
}

function watch(): void {
  if (watched) return;
  watched = true;
  if (Platform.OS === "web") {
    if (typeof window !== "undefined") {
      const update = () => publish(webNetwork());
      window.addEventListener("online", update);
      window.addEventListener("offline", update);
      webCleanup = () => {
        window.removeEventListener("online", update);
        window.removeEventListener("offline", update);
      };
    }
    refresh();
    return;
  }
  const module = networkModule();
  if (module?.addListener) {
    try {
      nativeSubscription = module.addListener(
        "onNetworkStateChanged",
        (event) => publish(normalizeUpdateNetwork(event)),
      );
    } catch {
      nativeSubscription = null;
    }
  }
  refresh();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  watch();
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    nativeSubscription?.remove();
    nativeSubscription = null;
    webCleanup?.();
    webCleanup = null;
    watched = false;
  };
}

export function getNetworkSnapshot(): UpdateNetwork {
  return current;
}

export function useNetworkSnapshot(): UpdateNetwork {
  return useSyncExternalStore(
    subscribe,
    getNetworkSnapshot,
    getNetworkSnapshot,
  );
}

export function useAutoDownloadPolicy(): AutoDownloadPolicy {
  const preferences = usePreferences();
  return normalizeAutoDownload(preferences["media.auto_download"]);
}

/** Whether automatic thumbnails, previews and avatars may load right now. */
export function useAutoDownloadAllowed(): boolean {
  const policy = useAutoDownloadPolicy();
  const network = useNetworkSnapshot();
  return autoDownloadAllowed(policy, network);
}

/** `media.save_to_device`: copy received photos/videos to the gallery. */
export function useSaveToDeviceEnabled(): boolean {
  const preferences = usePreferences();
  return preferences["media.save_to_device"] === true;
}
