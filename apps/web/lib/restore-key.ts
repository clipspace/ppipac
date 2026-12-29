import type { EncryptedVault } from "@ppipac/contracts";

import {
  VaultUnlockError,
  bytesToBase64,
  computeVerifier,
  openBackupKey,
  rewrapVault,
  unlockVault,
  zeroize,
  type BackupVault,
} from "./crypto";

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
