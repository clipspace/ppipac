/**
 * The native edge of the share sheet: incoming shares, the provider, and the
 * one-time copy of shared files into ppipac's cache.
 *
 * Expo SDK 58's `expo-sharing` already ships an Android receiver for
 * `ACTION_SEND` / `ACTION_SEND_MULTIPLE` (it stores the intent in
 * `SharingSingleton` from the activity lifecycle listener). We read that
 * receiver through `requireOptionalNativeModule`, with a fallback no-op when
 * the native module is absent (the web, or an APK from before incoming shares
 * were supported). The older `expo-share-intent` JS hook is not used for the
 * event stream because it drops/mis-shapes Android shares; the manifest
 * intent filters still come from its config plugin.
 */

import {
  createContext,
  createElement,
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AppState, Platform } from "react-native";
import { requireOptionalNativeModule } from "expo";
import * as FileSystem from "expo-file-system/legacy";
import { usePathname, useRouter } from "expo-router";
import type { ShareIntent } from "expo-share-intent";

import { useAuth } from "./auth";
import {
  shareIntentEnabled,
  shareIntentFromPayloads,
  shareIntentFromSharedPayload,
  shareIntentHasContent,
  type SharedNativePayload,
  type SharedPayloadLike,
} from "./share-intent";
import type { UploadAsset } from "./types";

interface SharingShareModule {
  getSharedPayloads?: () => SharedPayloadLike[];
  clearSharedPayloads?: () => void;
}

interface StructuredShareModule {
  getSharedPayload?: () => SharedNativePayload | null;
  clearSharedPayload?: () => void;
}

interface LegacyShareIntentModule {
  addListener?: (
    event: string,
    listener: () => void,
  ) => { remove?: () => void } | undefined;
}

const sharingNative =
  Platform.OS === "web"
    ? null
    : (requireOptionalNativeModule("ExpoSharing") as SharingShareModule | null);

const structuredNative =
  Platform.OS === "web"
    ? null
    : (requireOptionalNativeModule("ShareIntent") as StructuredShareModule | null);

const canReadShares =
  typeof sharingNative?.getSharedPayloads === "function" &&
  typeof sharingNative?.clearSharedPayloads === "function";

const canReadStructuredShares =
  typeof structuredNative?.getSharedPayload === "function" &&
  typeof structuredNative?.clearSharedPayload === "function";

const hasShareReader = canReadStructuredShares || canReadShares;

/** False on the web and on APKs without the native share receiver. */
export const shareIntentAvailable = shareIntentEnabled({
  platform: Platform.OS,
  nativeModule: hasShareReader
    ? canReadStructuredShares
      ? structuredNative
      : sharingNative
    : null,
});

export interface ShareIntentContextValue {
  isReady: boolean;
  hasShareIntent: boolean;
  shareIntent: ShareIntent;
  resetShareIntent: () => void;
  error: string | null;
}

const EMPTY_SHARE_INTENT: ShareIntent = {
  files: null,
  text: null,
  webUrl: null,
  type: null,
};

/** What the context would say with no provider: nothing was shared. */
const NO_SHARE_INTENT: ShareIntentContextValue = {
  isReady: false,
  hasShareIntent: false,
  shareIntent: EMPTY_SHARE_INTENT,
  resetShareIntent: () => {},
  error: null,
};

const ShareIntentContext =
  createContext<ShareIntentContextValue>(NO_SHARE_INTENT);

/** The shared files and the reset action, with a no-op fallback on old APKs. */
export function useShareIntentValue(): ShareIntentContextValue {
  return useContext(ShareIntentContext);
}

function payloadKey(payloads: readonly SharedPayloadLike[]): string {
  return JSON.stringify(
    payloads.map((payload) => [
      payload.shareType,
      payload.mimeType ?? "",
      payload.value,
    ]),
  );
}

function ShareIntentProvider({ children }: { children: ReactNode }) {
  const [shareIntent, setShareIntent] =
    useState<ShareIntent>(EMPTY_SHARE_INTENT);
  const [error, setError] = useState<string | null>(null);
  const [isReady, setIsReady] = useState(false);
  const seen = useRef<string | null>(null);
  const mounted = useRef(true);

  const refresh = useCallback(() => {
    if (!hasShareReader) return;
    let intent: ShareIntent;
    let nextKey: string;
    try {
      if (canReadStructuredShares) {
        const payload = structuredNative?.getSharedPayload?.() ?? null;
        intent = shareIntentFromSharedPayload(payload);
        nextKey = JSON.stringify([
          "structured",
          payload?.text ?? null,
          payloadKey(payload?.files ?? []),
        ]);
      } else {
        const payloads = sharingNative?.getSharedPayloads?.() ?? [];
        intent = shareIntentFromPayloads(payloads);
        nextKey = payloadKey(payloads);
      }
    } catch (cause) {
      if (!mounted.current) return;
      setIsReady(true);
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not read the shared content.",
      );
      return;
    }
    if (!mounted.current) return;
    setIsReady(true);
    if (nextKey === seen.current) return;
    seen.current = nextKey;
    if (!shareIntentHasContent(intent)) {
      setShareIntent(EMPTY_SHARE_INTENT);
      setError(null);
      return;
    }
    setShareIntent(intent);
    setError(null);
  }, []);

  const resetShareIntent = useCallback(() => {
    seen.current = null;
    try {
      if (canReadStructuredShares) structuredNative?.clearSharedPayload?.();
    } catch {
      // The JS state is cleared below regardless; the next share replaces the
      // native intent on its own.
    }
    try {
      sharingNative?.clearSharedPayloads?.();
    } catch {
      // Same as above: expo-sharing may not be available on old builds.
    }
    setShareIntent(EMPTY_SHARE_INTENT);
    setError(null);
  }, []);

  useEffect(() => {
    mounted.current = true;
    refresh();
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") refresh();
    });
    return () => {
      mounted.current = false;
      subscription.remove();
    };
  }, [refresh]);

  // The legacy expo-share-intent native module still sees `onNewIntent` when
  // the app is already alive. Use its event only as a prompt to re-read the
  // expo-sharing receiver (which stores the intent before any module runs),
  // so a share delivered while the activity never left the foreground still
  // lands. Its own returned payload is ignored.
  useEffect(() => {
    if (Platform.OS === "web") return;
    const legacy = requireOptionalNativeModule(
      "ExpoShareIntentModule",
    ) as LegacyShareIntentModule | null;
    if (typeof legacy?.addListener !== "function") return;
    const subscription = legacy.addListener("onChange", () => refresh());
    return () => subscription?.remove?.();
  }, [refresh]);

  const value: ShareIntentContextValue = {
    isReady,
    hasShareIntent: shareIntentHasContent(shareIntent),
    shareIntent,
    resetShareIntent,
    error,
  };

  return createElement(
    ShareIntentContext.Provider,
    { value },
    children,
  );
}

/**
 * Route a freshly shared file to the share screen once the workspace is
 * unlocked. A share that arrives while locked waits in the native receiver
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
  const shareKey = JSON.stringify({
    text: shareIntent.text,
    files: shareIntent.files?.map((file) => file.path ?? file.fileName) ?? null,
  });

  useEffect(() => {
    if (!hasShareIntent) return;
    // While locked, wait: unlocking must open the share screen instead of
    // dropping the files on the inbox.
    if (status !== "unlocked") return;
    if (pathname === "/share") return;
    // expo-sharing rewrites the share intent to the synthetic
    // `ppipac://expo-sharing` deep link so the app opens its default route.
    // That initial-link navigation can land after this effect's push and
    // replace the share screen; re-push while the payload is still pending.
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
  if (!shareIntentAvailable) {
    return createElement(Fragment, null, gate, children);
  }
  return createElement(ShareIntentProvider, null, gate, children);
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
