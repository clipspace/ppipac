/**
 * Encrypted storage is the only account mode this client supports.
 *
 * Older servers may still return `plain` or unknown values in old session
 * payloads. Those are treated as unsupported, never as an unencrypted
 * fallback. The shared contracts still describe legacy plain types; the
 * mobile client deliberately narrows them here.
 */

export const REQUIRED_STORAGE_MODE = "encrypted" as const;
export type RequiredStorageMode = typeof REQUIRED_STORAGE_MODE;

const LEGACY_STORAGE_ERROR_CODES = new Set([
  "encrypted_required",
  "plain_mode",
  "plain_mode_unsupported",
  "storage_mode_unsupported",
]);

export function isEncryptedStorageMode(value: unknown): value is "encrypted" {
  return value === REQUIRED_STORAGE_MODE;
}

export function isLegacyStorageError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  return (
    typeof code === "string" &&
    LEGACY_STORAGE_ERROR_CODES.has(code.trim().toLowerCase())
  );
}
