import type { EncryptedVault } from "@ppipac/contracts";

import {
  DEK_BYTES,
  MAX_WRAPPED_DEK_B64_CHARS,
  NONCE_BYTES,
  TAG_BYTES,
  VaultUnlockError,
  base64ToBytes,
  bytesToBase64,
  computeVerifier,
  openBackupKey as unwrapBackupKey,
  rewrapVault,
  unlockVault,
  zeroize,
  type BackupVault,
} from "./crypto";

/**
 * Open the key of a Drive backup, which carries no verifier.
 *
 * Same contract as `openBackupKey` in `apps/mobile/lib/restore-key.ts`: a
 * backup key is one exact wrapped length, so a longer or shorter blob is a
 * damaged vault (`invalid_vault`) and only a well-formed one with a tag that
 * does not open is a wrong secret (`wrong_pin`).
 */
export async function openBackupKey(
  vault: BackupVault,
  secret: string,
  username: string,
): Promise<Uint8Array> {
  const wrappedRaw = vault?.wrapped_dek_b64;
  // Bound the string before decoding so a hostile/huge base64 field cannot
  // allocate before the vault shape checks run inside crypto.
  if (
    typeof wrappedRaw !== "string" ||
    wrappedRaw.length === 0 ||
    wrappedRaw.length > MAX_WRAPPED_DEK_B64_CHARS
  ) {
    throw new VaultUnlockError("invalid_vault", "The backup key is not readable");
  }
  let wrapped: Uint8Array;
  try {
    wrapped = base64ToBytes(wrappedRaw);
  } catch {
    throw new VaultUnlockError("invalid_vault", "The backup key is not readable");
  }
  if (wrapped.length !== NONCE_BYTES + DEK_BYTES + TAG_BYTES) {
    throw new VaultUnlockError("invalid_vault", "The backup key is not readable");
  }
  return unwrapBackupKey(vault, secret, username);
}

/** Which of the two secrets did not fit. */
export class RestoreSecretError extends Error {
  readonly which: "backup" | "current";

  constructor(which: "backup" | "current") {
    super(`${which}_secret`);
    this.name = "RestoreSecretError";
    this.which = which;
  }
}

export interface RestoreKey {
  /** The backup's key. The caller overwrites it with `zeroize` after use. */
  dek: Uint8Array;
  /** The same key wrapped with the secret that opens this account today. */
  vault: EncryptedVault;
}

function isWrongSecret(error: unknown): boolean {
  return error instanceof VaultUnlockError && error.code === "wrong_pin";
}

/**
 * Open a backup on this device and wrap its key for the account it goes to.
 *
 * `oldSecret` is the password or PIN from the time of the backup. The account
 * keeps the secret it has now: when that is a different one, this throws
 * `RestoreSecretError("current")` until `currentSecret` is given. Nothing is
 * sent anywhere, and the finished vault is opened once more before it is
 * returned, because the server cannot check that the secret fits it.
 */
export async function prepareRestoreKey(input: {
  backup: BackupVault;
  current: EncryptedVault;
  username: string;
  oldSecret: string;
  currentSecret?: string;
}): Promise<RestoreKey> {
  const { backup, current, username, oldSecret } = input;
  let dek: Uint8Array;
  try {
    dek = await openBackupKey(backup, oldSecret, username);
  } catch (error) {
    throw isWrongSecret(error) ? new RestoreSecretError("backup") : error;
  }
  try {
    const secret = input.currentSecret ?? oldSecret;
    try {
      zeroize(await unlockVault(current, secret, username));
    } catch (error) {
      throw isWrongSecret(error) ? new RestoreSecretError("current") : error;
    }
    const vault = await rewrapVault(
      {
        ...current,
        verifier_b64: bytesToBase64(computeVerifier(dek, username)),
      },
      dek,
      username,
      secret,
    );
    zeroize(await unlockVault(vault, secret, username));
    return { dek, vault };
  } catch (error) {
    zeroize(dek);
    throw error;
  }
}

/** Overwrite a key that will not be used after all. */
export function dropRestoreKey(key: RestoreKey | null): void {
  zeroize(key?.dek);
}
