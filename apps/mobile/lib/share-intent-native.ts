/**
 * The native edge of the share sheet: module lookup, the provider, and the
 * one-time copy of shared files into ppipac's cache.
 *
 * `expo-share-intent` is a native module, and the JS ships over OTA
 * independently of the APK. On APK 38 (and the web) the module is absent, so
 * it is only required after a `requireOptionalNativeModule` check and the
 * provider falls back to a plain fragment. The share UI then simply never
 * activates; nothing throws at import time.
 */

import { createElement, Fragment, useEffect, useRef, type ReactNode } from "react";
import { Platform } from "react-native";
import { requireOptionalNativeModule } from "expo";
import * as FileSystem from "expo-file-system/legacy";
import { usePathname, useRouter } from "expo-router";

import { useAuth } from "./auth";
import { shareIntentEnabled } from "./share-intent";
import type { UploadAsset } from "./types";

type ShareIntentModule = typeof import("expo-share-intent");
type ShareIntentValue = ReturnType<ShareIntentModule["useShareIntentContext"]>;

const nativeModule =
  Platform.OS === "web" ? null : requireOptionalNativeModule("ExpoShareIntentModule");

/** False on APK 38 and the web; the share route is then unreachable. */
export const shareIntentAvailable = shareIntentEnabled({
  platform: Platform.OS,
  nativeModule,
});

/** The JS package, loaded only when its native half exists. */
function loadShareIntent(): ShareIntentModule | null {
  if (!shareIntentAvailable) return null;
  return require("expo-share-intent") as ShareIntentModule;
}

const shareIntentModule = loadShareIntent();

/** What the context would say with no provider: nothing was shared. */
const NO_SHARE_INTENT: ShareIntentValue = {
  isReady: false,
  hasShareIntent: false,
  shareIntent: { files: null, text: null, webUrl: null, type: null },
  resetShareIntent: () => {},
  error: null,
};

const useShareIntentContext =
  shareIntentModule?.useShareIntentContext ?? (() => NO_SHARE_INTENT);

/** The shared files and the reset action, with a no-op fallback on old APKs. */
export function useShareIntentValue(): ShareIntentValue {
  return useShareIntentContext();
}

/**
 * Route a freshly shared file to the share screen once the workspace is
 * unlocked. A share that arrives while locked waits in the native module
 * while the person unlocks; the effect runs again when `status` changes.
 *
 * The pushed intent is remembered by content, not just by a boolean: backing
 * out of the share screen must not bounce the person straight back in, while
 * a genuinely new share (different files or text) opens it again.
 */
function ShareIntentGate() {
  const { status } = useAuth();
  const { hasShareIntent, shareIntent } = useShareIntentValue();
  const router = useRouter();
  const pathname = usePathname();
  const routed = useRef<string | null>(null);
  const shareKey = JSON.stringify({
    text: shareIntent.text,
    files: shareIntent.files?.map((file) => file.path ?? file.fileName) ?? null,
  });

  useEffect(() => {
    if (!hasShareIntent) {
      routed.current = null;
      return;
    }
    // While locked, forget what was routed: unlocking must open the share
    // screen again instead of dropping the files on the inbox.
    if (status !== "unlocked") {
      routed.current = null;
      return;
    }
    if (pathname === "/share") {
      routed.current = shareKey;
      return;
    }
    if (routed.current === shareKey) return;
    routed.current = shareKey;
    router.push("/share");
  }, [hasShareIntent, pathname, router, shareKey, status]);

  return null;
}

/**
 * The provider (when the APK has the module) plus the gate that opens the
 * share screen. On an old APK this is a fragment, so the tree is unchanged.
 */
export function ShareIntentRoot({ children }: { children: ReactNode }) {
  const gate = createElement(ShareIntentGate);
  if (!shareIntentModule) {
    return createElement(Fragment, null, gate, children);
  }
  const Provider = shareIntentModule.ShareIntentProvider;
  return createElement(Provider, null, gate, children);
}

/**
 * Copy `content://` files into the app cache before they are stashed.
 *
 * The read grant on another app's URI is tied to the intent; a cached copy is
 * still readable after a process restart or a long upload. Non-content URIs
 * are already ours and pass through untouched. A failed copy keeps the
 * original URI rather than dropping the file: the multipart uploader can read
 * a content URI directly.
 */
export async function materializeSharedAssets(
  assets: UploadAsset[],
): Promise<UploadAsset[]> {
  const directory = FileSystem.cacheDirectory;
  if (!directory) return assets;
  const stamp = Date.now();
  const prepared: UploadAsset[] = [];
  for (const [index, asset] of assets.entries()) {
    if (!asset.uri.startsWith("content://")) {
      prepared.push(asset);
      continue;
    }
    const safeName = (asset.name || "shared")
      .replace(/[^a-zA-Z0-9._-]/g, "_")
      .slice(-60);
    const target = `${directory}share-${stamp}-${index}-${safeName}`;
    try {
      await FileSystem.copyAsync({ from: asset.uri, to: target });
      prepared.push({ ...asset, uri: target });
    } catch {
      prepared.push(asset);
    }
  }
  return prepared;
}
