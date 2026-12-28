import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { argon2idAsync } from "@noble/hashes/argon2.js";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { base64 } from "@scure/base";
import type { EncryptedVault, KekSource, Vault, VaultKdf } from "@ppipac/contracts";

/**
 * Vault format shared by the web, desktop and mobile clients.
 *
 * This module must stay in lockstep with `apps/web/lib/crypto.ts` and the Rust
 * server: Argon2id(PIN) -> KEK, XChaCha20-Poly1305(AAD
 * `ppipac:v1:vault:<username>`) wraps the DEK, and the server verifies
 * HMAC-SHA256(DEK, `ppipac:v1:verifier:<username>`).
 */

export const PIN_MIN_LENGTH = 6;
/** Device-local quick PIN length; matches `QUICK_PIN_PATTERN` in the mobile app. */
export const QUICK_PIN_MIN_LENGTH = 4;
export const DEK_BYTES = 32;
export const SALT_BYTES = 16;
export const NONCE_BYTES = 24;
export const TAG_BYTES = 16;

/**
 * OWASP's interactive Argon2id baseline: 19 MiB, two passes, one lane.
 *
 * The previous 64 MiB / three passes cost ~2.8 s per derivation in the pure-JS
 * implementation (more on a phone), and every unlock paid it once - on top of
 * the server's own password hash. That is the "why does signing in take so
 * long" people felt. Vaults carry their own parameters, so older vaults keep
 * working; clients re-wrap with this cost after a successful unlock.
 */
export const DEFAULT_KDF = {
  m_cost: 19_456,
  t_cost: 2,
  p_cost: 1,
} as const;

export type KdfCost = Pick<VaultKdf, "m_cost" | "t_cost" | "p_cost">;

/** True when a stored vault was wrapped harder than today's default. */
export function kdfNeedsRefresh(kdf: KdfCost): boolean {
  return (
    kdf.m_cost * Math.max(1, kdf.t_cost) >
    DEFAULT_KDF.m_cost * DEFAULT_KDF.t_cost
  );
}

/** Which secret unwraps the DEK. Older vaults default to a separate PIN. */
export function vaultKekSource(vault: EncryptedVault): KekSource {
  return vault.kdf.kek_source === "password" ? "password" : "pin";
}

export type VaultUnlockErrorCode =
  | "wrong_pin"
  | "invalid_vault"
  | "verifier_mismatch";

export class VaultUnlockError extends Error {
  readonly code: VaultUnlockErrorCode;

  constructor(code: VaultUnlockErrorCode, message?: string) {
    super(message ?? code);
    this.name = "VaultUnlockError";
    this.code = code;
  }
}

export function bytesToBase64(bytes: Uint8Array): string {
  return base64.encode(bytes);
}

export function base64ToBytes(value: string): Uint8Array {
  return base64.decode(value);
}

/** Best-effort overwrite of key material. JavaScript cannot guarantee copies. */
export function zeroize(...buffers: Array<Uint8Array | null | undefined>): void {
  for (const buffer of buffers) {
    if (buffer) buffer.fill(0);
  }
}

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index += 1) {
    difference |= (a[index] ?? 0) ^ (b[index] ?? 0);
  }
  return difference === 0;
}

export function vaultAad(username: string): Uint8Array {
  return utf8ToBytes(`ppipac:v1:vault:${username}`);
}

export function verifierMessage(username: string): Uint8Array {
  return utf8ToBytes(`ppipac:v1:verifier:${username}`);
}

export function computeVerifier(
  dek: Uint8Array,
  username: string,
): Uint8Array {
  return hmac(sha256, dek, verifierMessage(username));
}

export function verifyDek(
  vault: EncryptedVault,
  dek: Uint8Array,
  username: string,
): boolean {
  if (dek.length !== DEK_BYTES) return false;
  let expected: Uint8Array;
  try {
    expected = base64ToBytes(vault.verifier_b64);
  } catch {
    return false;
  }
  return constantTimeEqual(computeVerifier(dek, username), expected);
}

function assertVaultShape(vault: Vault): asserts vault is EncryptedVault {
  if (vault.version !== 1 || vault.mode !== "encrypted") {
    throw new VaultUnlockError("invalid_vault", "Not an encrypted vault");
  }
  if (!vault.kdf || vault.kdf.algo !== "argon2id") {
    throw new VaultUnlockError("invalid_vault", "Unsupported KDF");
  }
  if (
    !Number.isInteger(vault.kdf.m_cost) ||
    !Number.isInteger(vault.kdf.t_cost) ||
    !Number.isInteger(vault.kdf.p_cost) ||
    vault.kdf.m_cost < 8 ||
    vault.kdf.t_cost < 1 ||
    vault.kdf.p_cost < 1
  ) {
    throw new VaultUnlockError("invalid_vault", "Invalid KDF cost");
  }
}

async function deriveKek(
  pin: string,
  salt: Uint8Array,
  kdf: KdfCost,
): Promise<Uint8Array> {
  return argon2idAsync(utf8ToBytes(pin), salt, {
    m: kdf.m_cost,
    t: kdf.t_cost,
    p: kdf.p_cost,
    dkLen: DEK_BYTES,
    asyncTick: 10,
  });
}

export interface CreatedVault {
  vault: EncryptedVault;
  dek: Uint8Array;
}

/**
 * Create a client-side vault. The secret (a vault PIN or the account password)
 * is used only here and in unlockVault; it is never returned or sent anywhere.
 */
export async function createVault(
  username: string,
  pin: string,
  cost: KdfCost = DEFAULT_KDF,
  source: KekSource = "pin",
): Promise<CreatedVault> {
  const minimum = source === "password" ? 8 : PIN_MIN_LENGTH;
  if (pin.length < minimum) {
    throw new Error(
      source === "password"
        ? "The account password must be at least 8 characters"
        : `PIN must be at least ${PIN_MIN_LENGTH} characters`,
    );
  }

  const salt = randomBytes(SALT_BYTES);
  const dek = randomBytes(DEK_BYTES);
  const kek = await deriveKek(pin, salt, cost);

  try {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = xchacha20poly1305(kek, nonce, vaultAad(username));
    const wrapped = cipher.encrypt(dek);
    const verifier = computeVerifier(dek, username);

    const vault: EncryptedVault = {
      version: 1,
      mode: "encrypted",
      kdf: {
        algo: "argon2id",
        kek_source: source,
        salt_b64: bytesToBase64(salt),
        m_cost: cost.m_cost,
        t_cost: cost.t_cost,
        p_cost: cost.p_cost,
      },
      wrapped_dek_b64: bytesToBase64(concatBytes(nonce, wrapped)),
      verifier_b64: bytesToBase64(verifier),
    };

    return { vault, dek };
  } catch (error) {
    zeroize(dek);
    throw error;
  } finally {
    zeroize(kek);
  }
}

/**
 * Wrap an already-open DEK again with today's KDF cost.
 *
 * The verifier is HMAC(DEK) and therefore does not change, so the server can
 * reject a re-wrap that points at a different key. Used after an older vault is
 * unlocked: the client re-wraps it once and PUTs the result to `/auth/vault`, so
 * the next unlock is cheaper for every device.
 */
export async function rewrapVault(
  vault: EncryptedVault,
  dek: Uint8Array,
  username: string,
  secret: string,
  cost: KdfCost = DEFAULT_KDF,
): Promise<EncryptedVault> {
  assertVaultShape(vault);
  if (dek.length !== DEK_BYTES || !verifyDek(vault, dek, username)) {
    throw new VaultUnlockError(
      "verifier_mismatch",
      "That key does not belong to this vault",
    );
  }
  const salt = randomBytes(SALT_BYTES);
  const kek = await deriveKek(secret, salt, cost);
  try {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = xchacha20poly1305(kek, nonce, vaultAad(username));
    return {
      version: 1,
      mode: "encrypted",
      kdf: {
        algo: "argon2id",
        ...(vault.kdf.kek_source ? { kek_source: vault.kdf.kek_source } : {}),
        salt_b64: bytesToBase64(salt),
        m_cost: cost.m_cost,
        t_cost: cost.t_cost,
        p_cost: cost.p_cost,
      },
      wrapped_dek_b64: bytesToBase64(concatBytes(nonce, cipher.encrypt(dek))),
      verifier_b64: vault.verifier_b64,
    };
  } finally {
    zeroize(kek);
  }
}

/**
 * Derive the KEK from the PIN, unwrap the DEK, and check the local verifier.
 * A wrong PIN and a tampered vault both fail here; callers should show one
 * honest message for either.
 */
export async function unlockVault(
  vault: Vault,
  pin: string,
  username: string,
): Promise<Uint8Array> {
  assertVaultShape(vault);

  let salt: Uint8Array;
  let wrapped: Uint8Array;
  try {
    salt = base64ToBytes(vault.kdf.salt_b64);
    wrapped = base64ToBytes(vault.wrapped_dek_b64);
  } catch {
    throw new VaultUnlockError("invalid_vault", "Vault is not valid base64");
  }

  if (salt.length < 8 || wrapped.length < NONCE_BYTES + DEK_BYTES + TAG_BYTES) {
    throw new VaultUnlockError("invalid_vault", "Vault is incomplete");
  }

  const kek = await deriveKek(pin, salt, vault.kdf);
  let dek: Uint8Array;
  try {
    const nonce = wrapped.slice(0, NONCE_BYTES);
    const ciphertext = wrapped.slice(NONCE_BYTES);
    const cipher = xchacha20poly1305(kek, nonce, vaultAad(username));
    dek = cipher.decrypt(ciphertext);
  } catch {
    throw new VaultUnlockError("wrong_pin", "Could not unwrap the vault");
  } finally {
    zeroize(kek);
  }

  if (dek.length !== DEK_BYTES) {
    zeroize(dek);
    throw new VaultUnlockError("invalid_vault", "Unexpected DEK length");
  }

  if (!verifyDek(vault, dek, username)) {
    zeroize(dek);
    throw new VaultUnlockError(
      "verifier_mismatch",
      "The unwrapped key does not match the vault verifier",
    );
  }

  return dek;
}

/**
 * Move a vault from one secret to another without touching the data it protects.
 *
 * Opens the vault with `current`, wraps the same DEK with `next`, and opens the
 * result again before returning it: storing a vault that cannot be opened would
 * lose every message. Throws `wrong_pin` when `current` is wrong.
 */
export async function changeVaultSecret(
  vault: Vault,
  current: string,
  next: string,
  username: string,
  cost: KdfCost = DEFAULT_KDF,
): Promise<EncryptedVault> {
  const dek = await unlockVault(vault, current, username);
  try {
    assertVaultShape(vault);
    const moved = await rewrapVault(vault, dek, username, next, cost);
    zeroize(await unlockVault(moved, next, username));
    return moved;
  } finally {
    zeroize(dek);
  }
}

export interface PinStrength {
  score: 0 | 1 | 2 | 3 | 4;
  label: "Too short" | "Weak" | "Fair" | "Strong" | "Very strong";
  hint: string;
}

/**
 * Deliberately simple guidance. It does not pretend to measure real entropy;
 * it nudges toward length and away from a six-digit PIN.
 */
export function pinStrength(pin: string): PinStrength {
  if (pin.length < PIN_MIN_LENGTH) {
    return {
      score: 0,
      label: "Too short",
      hint: `Use at least ${PIN_MIN_LENGTH} characters.`,
    };
  }

  const digitsOnly = /^\d+$/.test(pin);
  const words = pin.trim().split(/\s+/).filter(Boolean).length;
  const distinct = new Set(pin).size;
  let score: PinStrength["score"] = 1;

  if (digitsOnly) {
    if (pin.length >= 12) score = 3;
    else if (pin.length >= 8) score = 2;
  } else if (words >= 4 && pin.length >= 16) {
    score = 4;
  } else if ((words >= 3 && pin.length >= 12) || pin.length >= 16) {
    score = 3;
  } else if (pin.length >= 10 || distinct >= 6) {
    score = 2;
  }

  const label: PinStrength["label"] =
    score === 1
      ? "Weak"
      : score === 2
        ? "Fair"
        : score === 3
          ? "Strong"
          : "Very strong";

  const hint =
    score === 1
      ? "A short PIN can be guessed offline if someone copies the vault. Use more digits or a passphrase."
      : score === 2
        ? "Better. A longer PIN or a few unrelated words is harder to guess."
        : "Good length. You will need this exact PIN to unlock; there is no recovery.";

  return { score, label, hint };
}

export function pinMeetsMinimum(pin: string): boolean {
  return pin.length >= PIN_MIN_LENGTH;
}

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}

/* --------------------------------------------------------------------------
 * Device-local quick unlock
 *
 * The vault DEK is already in memory after an unlock. If the user wants a
 * short PIN instead of the account password next time, the app seals a copy
 * of that DEK with Argon2id(PIN) and keeps the blob in the OS keystore
 * (`expo-secure-store`, Android Keystore / iOS Keychain). Biometric unlock
 * skips this and stores the DEK behind the OS authentication flag instead.
 *
 * This is a convenience, not a second factor: anyone who can read the sealed
 * blob and guess the PIN, or who can pass the device lock, can unlock. The
 * account password remains the only recovery path, and the server still
 * verifies the DEK on /unlock.
 * ----------------------------------------------------------------------- */

export const QUICK_WRAP_VERSION = 1;

export interface LocalKeyWrap {
  version: typeof QUICK_WRAP_VERSION;
  kdf: {
    algo: "argon2id";
    salt_b64: string;
    m_cost: number;
    t_cost: number;
    p_cost: number;
  };
  nonce_b64: string;
  wrapped_dek_b64: string;
}

function quickAad(username: string): Uint8Array {
  return utf8ToBytes(`ppipac:v1:quick:${username}`);
}

export async function wrapDekForPin(
  username: string,
  pin: string,
  dek: Uint8Array,
  cost: KdfCost = DEFAULT_KDF,
): Promise<LocalKeyWrap> {
  if (pin.length < QUICK_PIN_MIN_LENGTH) {
    throw new Error(`PIN must be at least ${QUICK_PIN_MIN_LENGTH} characters`);
  }
  if (dek.length !== DEK_BYTES) {
    throw new VaultUnlockError("invalid_vault", "Unexpected DEK length");
  }

  const salt = randomBytes(SALT_BYTES);
  const kek = await deriveKek(pin, salt, cost);
  try {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = xchacha20poly1305(kek, nonce, quickAad(username));
    return {
      version: QUICK_WRAP_VERSION,
      kdf: {
        algo: "argon2id",
        salt_b64: bytesToBase64(salt),
        m_cost: cost.m_cost,
        t_cost: cost.t_cost,
        p_cost: cost.p_cost,
      },
      nonce_b64: bytesToBase64(nonce),
      wrapped_dek_b64: bytesToBase64(cipher.encrypt(dek)),
    };
  } finally {
    zeroize(kek);
  }
}

/**
 * Open a quick-unlock blob. A wrong PIN and a tampered blob both surface as
 * `VaultUnlockError`; callers should count the attempt, not distinguish.
 */
export async function unwrapDekWithPin(
  wrap: LocalKeyWrap,
  pin: string,
  username: string,
): Promise<Uint8Array> {
  if (
    wrap?.version !== QUICK_WRAP_VERSION ||
    wrap.kdf?.algo !== "argon2id" ||
    !Number.isInteger(wrap.kdf.m_cost) ||
    !Number.isInteger(wrap.kdf.t_cost) ||
    !Number.isInteger(wrap.kdf.p_cost) ||
    wrap.kdf.m_cost < 8 ||
    wrap.kdf.t_cost < 1 ||
    wrap.kdf.p_cost < 1
  ) {
    throw new VaultUnlockError("invalid_vault", "Quick unlock blob is not valid");
  }

  let salt: Uint8Array;
  let nonce: Uint8Array;
  let ciphertext: Uint8Array;
  try {
    salt = base64ToBytes(wrap.kdf.salt_b64);
    nonce = base64ToBytes(wrap.nonce_b64);
    ciphertext = base64ToBytes(wrap.wrapped_dek_b64);
  } catch {
    throw new VaultUnlockError("invalid_vault", "Quick unlock blob is not valid base64");
  }
  if (salt.length < 8 || nonce.length !== NONCE_BYTES || ciphertext.length !== DEK_BYTES + TAG_BYTES) {
    throw new VaultUnlockError("invalid_vault", "Quick unlock blob is incomplete");
  }

  const kek = await deriveKek(pin, salt, wrap.kdf);
  let dek: Uint8Array;
  try {
    const cipher = xchacha20poly1305(kek, nonce, quickAad(username));
    dek = cipher.decrypt(ciphertext);
  } catch {
    throw new VaultUnlockError("wrong_pin", "Could not open the quick unlock blob");
  } finally {
    zeroize(kek);
  }

  if (dek.length !== DEK_BYTES) {
    zeroize(dek);
    throw new VaultUnlockError("invalid_vault", "Unexpected DEK length");
  }
  return dek;
}
