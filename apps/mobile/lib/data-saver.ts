/**
 * Pure media data-saver decisions.
 *
 * `media.auto_download` is stored per account by the server, but the network
 * type lives only on this device. Keeping the policy + network combination
 * pure makes every gate (message thumbnails, media tab, link preview images)
 * use the same rule and lets tests pin it without React Native. Profile photos
 * are essential UI (tiny 64/128px variants) and deliberately stay outside the
 * gate: `shouldAutoLoadAvatar` is always true.
 */

import type { UpdateNetwork } from "./update-network";

export type AutoDownloadPolicy = "never" | "wifi" | "always";

export const AUTO_DOWNLOAD_POLICIES: readonly AutoDownloadPolicy[] = [
  "never",
  "wifi",
  "always",
];

export function normalizeAutoDownload(value: unknown): AutoDownloadPolicy {
  return AUTO_DOWNLOAD_POLICIES.includes(value as AutoDownloadPolicy)
    ? (value as AutoDownloadPolicy)
    : "wifi";
}

/**
 * Whether an automatic media request (thumbnail, preview image) may run on
 * this connection. `never` never spends data; `wifi` only spends unmetered
 * Wi-Fi/ethernet; `always` also spends mobile data except offline.
 * Unknown connection types count as not-Wi-Fi so a missing native module fails
 * safe instead of silently using cellular.
 */
export function autoDownloadAllowed(
  policy: AutoDownloadPolicy,
  network: UpdateNetwork,
): boolean {
  if (policy === "never") return false;
  if (network === "offline") return false;
  if (policy === "always") return true;
  return network === "wifi" || network === "ethernet";
}

/**
 * Avatars are small, essential UI. They always render regardless of the
 * data-saver policy or connection type: expo-image serves cached copies from
 * memory/disk immediately and fetches at most a 64/128px server variant.
 */
export function shouldAutoLoadAvatar(
  _policy: AutoDownloadPolicy,
  _network: UpdateNetwork,
): boolean {
  return true;
}

/** Inline media waits until its row is on screen unless the policy blocks it. */
export function shouldAutoLoadMedia(
  policy: AutoDownloadPolicy,
  network: UpdateNetwork,
  options: { visible?: boolean; manual?: boolean } = {},
): boolean {
  if (options.manual === true) return true;
  if (options.visible === false) return false;
  return autoDownloadAllowed(policy, network);
}

/**
 * Incoming chat photos are the content of the message, not an optional extra:
 * once a row is on screen they load on Wi-Fi, cellular and unknown networks
 * (older native binaries without `expo-network` report `unknown`). The stored
 * default policy is `wifi`, so keeping the old Wi-Fi-only gate here turned every
 * photo on mobile data into an "Open" placeholder. The explicit `never` policy
 * remains the user's opt-out, and offline still waits for a connection.
 */
export function shouldAutoLoadChatMedia(
  policy: AutoDownloadPolicy,
  network: UpdateNetwork,
  options: { visible?: boolean; manual?: boolean } = {},
): boolean {
  if (options.manual === true) return true;
  if (options.visible === false) return false;
  if (policy === "never") return false;
  return network !== "offline";
}

export interface ChatPhotoDownloadInput {
  policy: AutoDownloadPolicy;
  network: UpdateNetwork;
  kind?: string | null;
  viewOnce?: boolean;
  deleted?: boolean;
  visible?: boolean;
  alreadyDownloaded?: boolean;
  manual?: boolean;
}

/**
 * Whether a visible ordinary chat photo should be fetched at full resolution
 * in the background once its thumbnail preview is on screen. Only plain photos
 * upgrade: view-once, deleted and non-image media keep their own flows.
 */
export function shouldAutoDownloadChatPhotoMedia(
  input: ChatPhotoDownloadInput,
): boolean {
  if (input.alreadyDownloaded === true) return false;
  if (input.viewOnce === true || input.deleted === true) return false;
  if (input.kind !== "image") return false;
  return shouldAutoLoadChatMedia(input.policy, input.network, {
    visible: input.visible,
    manual: input.manual,
  });
}

/**
 * Sharp chat-bubble preview size. The server is expected to serve this as a
 * cached `?w=1280` JPEG generated from the original photo; the app falls back
 * to the default 512 px thumbnail when an older server rejects it.
 */
export const CHAT_PHOTO_THUMB_WIDTH = 1280;
/** Existing server thumbnail width, kept for data-saver / metered networks. */
export const CHAT_PHOTO_DATA_SAVER_WIDTH = 512;

/**
 * Width requested for a chat photo preview. Unmetered Wi-Fi (and the explicit
 * "always" policy) gets the sharp preview; Wi-Fi-only on a metered/unknown
 * connection and "never" keep the smaller 512 px thumbnail to preserve the
 * data-saver behaviour.
 */
export function chatPhotoThumbnailWidth(input: {
  policy: AutoDownloadPolicy;
  network: UpdateNetwork;
}): number {
  if (input.policy === "always") return CHAT_PHOTO_THUMB_WIDTH;
  if (
    input.policy === "wifi" &&
    (input.network === "wifi" || input.network === "ethernet")
  ) {
    return CHAT_PHOTO_THUMB_WIDTH;
  }
  return CHAT_PHOTO_DATA_SAVER_WIDTH;
}

/** Server-supported `?w=` thumbnail buckets (see apps/server/src/api/mod.rs). */
export const THUMBNAIL_WIDTH_BUCKETS = [128, 256, 512, 1280] as const;

export type ThumbnailSurface = "chat" | "album" | "sticker";

/**
 * Request width for one thumbnail cell, bucketed to the server's cached sizes.
 *
 * - Album tiles are small, non-zoomable grid cells: 256 or 512 px based on
 *   `tileWidth * DPR`, never 1280 px.
 * - Chat bubbles (and video posters) ask for min(1280, boxWidth * DPR * 1.5)
 *   rounded up to the next bucket, so a phone-sized bubble does not fetch the
 *   same 1280 px original preview as a wide desktop window.
 * - Data-saver / metered connections cap every surface at 512 px (album tiles
 *   may still use 256 px when they are genuinely tiny).
 */
export function thumbnailWidthFor(
  kind: ThumbnailSurface | string,
  boxWidth: number,
  dpr: number,
  dataSaver: boolean,
): number {
  const safeWidth = Number.isFinite(boxWidth) && boxWidth > 0 ? boxWidth : 320;
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  if (kind === "album") {
    const target = safeWidth * safeDpr;
    return target <= 256 ? 256 : CHAT_PHOTO_DATA_SAVER_WIDTH;
  }
  const cap = dataSaver
    ? CHAT_PHOTO_DATA_SAVER_WIDTH
    : CHAT_PHOTO_THUMB_WIDTH;
  if (cap <= CHAT_PHOTO_DATA_SAVER_WIDTH) {
    return CHAT_PHOTO_DATA_SAVER_WIDTH;
  }
  const target = Math.min(cap, safeWidth * safeDpr * 1.5);
  if (target <= 512) return 512;
  // The server has 512 and 1280 variants, not 800: mid-sized requests use the
  // base 512 px preview and only genuinely large bubbles fetch 1280 px.
  if (target <= 800) return 512;
  return Math.min(1280, cap);
}

/**
 * Whether a newly computed target width should replace the one currently in
 * use. Cold start can briefly see `unknown` network (512 px) and then resolve
 * to Wi-Fi (1280 px); swapping the source key after the smaller image already
 * loaded would download the same photo twice and flash it. Once a visible
 * thumbnail has loaded, keep its width. Before it loads, follow the current
 * budget (so a flip to metered data still drops a pending 1280 px request to
 * the 512 px data-saver variant).
 */
export function shouldUpgradeThumbnail(input: {
  currentWidth: number;
  nextWidth: number;
  loaded: boolean;
}): boolean {
  const { currentWidth, nextWidth, loaded } = input;
  if (!Number.isFinite(nextWidth) || nextWidth <= 0) return false;
  if (!Number.isFinite(currentWidth) || currentWidth <= 0) return true;
  if (loaded) return false;
  return nextWidth !== currentWidth;
}

/**
 * Whether link-preview metadata (and its favicon/image) may be fetched
 * automatically on this connection. An explicit tap (`manual`) overrides the
 * policy, while automatic fetches need both the data-saver gate and a visible
 * row so scrolling past links does not spend mobile data.
 */
export function shouldAutoLoadLinkPreview(
  policy: AutoDownloadPolicy,
  network: UpdateNetwork,
  options: { visible?: boolean; manual?: boolean } = {},
): boolean {
  return shouldAutoLoadMedia(policy, network, options);
}

export interface SaveToDeviceMessageLike {
  direction?: string | null;
  kind?: string | null;
  deleted?: boolean | null;
  view_once?: boolean | null;
  media?: { kind?: string | null; view_once?: boolean | null } | null;
}

/**
 * `media.save_to_device` saves received photos and videos to the phone when
 * their bytes are downloaded for the user. Outgoing media, view-once items and
 * deleted tombstones are never copied automatically, and non-gallery kinds
 * (documents/audio) stay behind their explicit share sheet.
 */
export function shouldSaveIncomingToDevice(
  enabled: boolean,
  message: SaveToDeviceMessageLike | null | undefined,
): boolean {
  if (!enabled || !message) return false;
  if (message.direction !== "incoming") return false;
  if (message.deleted === true) return false;
  if (message.view_once === true || message.media?.view_once === true) {
    return false;
  }
  const kind = message.media?.kind ?? message.kind ?? null;
  return kind === "image" || kind === "video";
}
