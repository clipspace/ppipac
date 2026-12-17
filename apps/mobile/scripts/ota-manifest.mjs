import crypto from "node:crypto";

/**
 * Deterministic manifest id for an OTA publish.
 *
 * expo-updates decides whether to download by comparing the manifest id with
 * the update it is running. A random UUID on every publish forced a re-download
 * even when the exported JS and assets were byte-identical, so the id is
 * derived from the launch asset hash (and the asset hashes) instead.
 */
export function manifestId({ launchAsset, assets = [] }) {
  const digest = crypto.createHash("sha256");
  digest.update("ppipac-ota-v1\0");
  digest.update(String(launchAsset?.hash ?? ""));
  const hashes = assets.map((asset) => String(asset?.hash ?? "")).sort();
  for (const value of hashes) {
    digest.update("\0");
    digest.update(value);
  }
  const hex = digest.digest("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `5${hex.slice(13, 16)}`,
    `a${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join("-");
}
