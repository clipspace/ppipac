import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { argon2idAsync } from "@noble/hashes/argon2.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import {
  DEK_BYTES,
  NONCE_BYTES,
  TAG_BYTES,
  VaultUnlockError,
  base64ToBytes,
  bytesToBase64,
  computeVerifier,
  rewrapVault,
  unlockVault,
  vaultAad,
  zeroize,
} from "@ppipac/client-core";
import type { EncryptedVault } from "@ppipac/contracts";

import type { BackupVault } from "./drive-restore";

/**
 * `unlockVault` of client-core without its last step: a Drive backup carries no
 * verifier to compare the key with, so the AEAD tag alone tells a wrong secret.
 * Same library, parameters and AAD; it belongs into client-core next to
 * `unlockVault` and should move there with its next change.
 */
export async function openBackupKey(
  vault: BackupVault,
  secret: string,
  username: string,
): Promise<Uint8Array> {
  const invalid = () =>
    new VaultUnlockError("invalid_vault", "The backup key is not readable");
  const { kdf } = vault;
  if (
    vault.version !== 1 ||
    vault.mode !== "encrypted" ||
    kdf?.algo !== "argon2id" ||
    !Number.isInteger(kdf.m_cost) ||
    !Number.isInteger(kdf.t_cost) ||
    !Number.isInteger(kdf.p_cost) ||
    kdf.m_cost < 8 ||
    kdf.t_cost < 1 ||
    kdf.p_cost < 1
  ) {
    throw invalid();
  }
  let salt: Uint8Array;
  let wrapped: Uint8Array;
  try {
    salt = base64ToBytes(kdf.salt_b64);
    wrapped = base64ToBytes(vault.wrapped_dek_b64);
  } catch {
    throw invalid();
  }
  if (salt.length < 8 || wrapped.length !== NONCE_BYTES + DEK_BYTES + TAG_BYTES) {
    throw invalid();
  }
  const kek = await argon2idAsync(utf8ToBytes(secret), salt, {
    m: kdf.m_cost,
    t: kdf.t_cost,
    p: kdf.p_cost,
    dkLen: DEK_BYTES,
    asyncTick: 10,
  });
  try {
    return xchacha20poly1305(
      kek,
      wrapped.slice(0, NONCE_BYTES),
      vaultAad(username),
    ).decrypt(wrapped.slice(NONCE_BYTES));
  } catch {
    throw new VaultUnlockError("wrong_pin", "Could not unwrap the backup key");
  } finally {
    zeroize(kek);
  }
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
