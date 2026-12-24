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
