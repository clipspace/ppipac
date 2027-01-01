import type { EncryptedVault } from "@ppipac/contracts";

/**
 * Encrypted storage is the only supported mode. These helpers recognize the
 * removed plain mode in legacy payloads, stored sessions and cached data so
 * the web client can fail closed with migration guidance instead of ever
 * opening plaintext.
 */

export const ENCRYPTED_STORAGE_MODE = "encrypted" as const;
export type EncryptedStorageMode = typeof ENCRYPTED_STORAGE_MODE;

/** Request fields shared by register/setup: always encrypted and always a vault. */
export function encryptedAccountFields(vault: EncryptedVault): {
  storage_mode: EncryptedStorageMode;
  vault: EncryptedVault;
} {
  return { storage_mode: ENCRYPTED_STORAGE_MODE, vault };
}

/** Shared guidance for an account or server still pointing at legacy plain storage. */
export const ENCRYPTED_STORAGE_REQUIRED_MESSAGE =
  "Encrypted storage is required. This account still uses legacy plain storage; migrate it, then sign in again.";

const PLAIN_STORAGE_ERROR_CODES = new Set([
  "plain_mode",
  "plain_mode_unsupported",
  "encrypted_required",
  "encrypted_storage_required",
  "vault_migration_required",
  "migration_required",
]);

export function isPlainStorageMode(value: unknown): boolean {
  return (
    typeof value === "string" && value.trim().toLowerCase() === "plain"
  );
}

export function isEncryptedStorageMode(value: unknown): boolean {
  return (
    typeof value === "string" && value.trim().toLowerCase() === "encrypted"
  );
}

export function isEncryptedVault(value: unknown): value is EncryptedVault {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    record.version === 1 &&
    isEncryptedStorageMode(record.mode) &&
    typeof record.wrapped_dek_b64 === "string" &&
    typeof record.verifier_b64 === "string" &&
    typeof record.kdf === "object" &&
    record.kdf !== null
  );
}

export function isPlainVault(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return isPlainStorageMode(record.mode);
}

/**
 * Any legacy plain-storage marker in a server response: a user snapshot with
 * `storage_mode: "plain"` or a plain vault object, including nested fields in
 * login/session/setup responses.
 */
export function payloadHasPlainStorage(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(payloadHasPlainStorage);
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  if (isPlainStorageMode(record.storage_mode)) return true;
  if (
    isPlainStorageMode(record.mode) &&
    ("version" in record || "kdf" in record || "wrapped_dek_b64" in record)
  ) {
    return true;
  }
  return Object.values(record).some(payloadHasPlainStorage);
}

/** Legacy plain metadata in a stored tab session (user snapshot or vault). */
export function storedSessionHasLegacyPlain(record: unknown): boolean {
  if (!record || typeof record !== "object") return false;
  const session = record as Record<string, unknown>;
  const user = session.user;
  if (
    user &&
    typeof user === "object" &&
    isPlainStorageMode((user as Record<string, unknown>).storage_mode)
  ) {
    return true;
  }
  const vault = session.vault;
  return Boolean(vault && typeof vault === "object" && isPlainVault(vault));
}

export function isPlainStorageCode(code: unknown): boolean {
  if (typeof code !== "string") return false;
  return PLAIN_STORAGE_ERROR_CODES.has(code.trim().toLowerCase());
}

export function isPlainStorageError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as { code?: unknown; message?: unknown };
  if (isPlainStorageCode(record.code)) return true;
  return (
    typeof record.message === "string" &&
    record.message.trim() === ENCRYPTED_STORAGE_REQUIRED_MESSAGE
  );
}
