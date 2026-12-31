import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { argon2idAsync } from "@noble/hashes/argon2.js";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { base64 } from "@scure/base";
import type { EncryptedVault, KekSource, Vault, VaultKdf } from "@ppipac/contracts";

export const PIN_MIN_LENGTH = 6;
export const DEK_BYTES = 32;
export const SALT_BYTES = 16;
export const NONCE_BYTES = 24;
export const TAG_BYTES = 16;

// Untrusted vaults/backups must not be able to make the browser allocate or
// burn unbounded CPU. These caps are far above current defaults while still
// rejecting hostile KDF costs and oversized base64 fields before decoding.
export const MAX_KDF_M_COST = 262_144;
export const MAX_KDF_T_COST = 10;
export const MAX_KDF_P_COST = 16;
export const MAX_SALT_B64_CHARS = 128;
export const MAX_WRAPPED_DEK_B64_CHARS = 256;
export const MAX_VERIFIER_B64_CHARS = 128;

// Keep in lockstep with packages/client-core: OWASP's interactive Argon2id
// baseline. The old 64 MiB / three passes blocked sign-in for seconds.
export const DEFAULT_KDF = {
  m_cost: 19_456,
  t_cost: 2,
  p_cost: 1,
} as const;

export type KdfCost = Pick<VaultKdf, "m_cost" | "t_cost" | "p_cost">;

/** The vault stored inside a Drive backup: everything but the verifier. */
export type BackupVault = Omit<EncryptedVault, "verifier_b64">;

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
  if (
    typeof vault.verifier_b64 !== "string" ||
    vault.verifier_b64.length > MAX_VERIFIER_B64_CHARS
  ) {
    return false;
  }
  let expected: Uint8Array;
  try {
    expected = base64ToBytes(vault.verifier_b64);
  } catch {
    return false;
  }
  return constantTimeEqual(computeVerifier(dek, username), expected);
}

function validKdfCost(kdf: KdfCost): boolean {
  return (
    Number.isInteger(kdf.m_cost) &&
    Number.isInteger(kdf.t_cost) &&
    Number.isInteger(kdf.p_cost) &&
    kdf.m_cost >= 8 &&
    kdf.m_cost <= MAX_KDF_M_COST &&
    kdf.t_cost >= 1 &&
    kdf.t_cost <= MAX_KDF_T_COST &&
    kdf.p_cost >= 1 &&
    kdf.p_cost <= MAX_KDF_P_COST
  );
}

function assertVaultShape(
  vault: Vault | BackupVault,
): asserts vault is EncryptedVault {
  if (vault.version !== 1 || vault.mode !== "encrypted") {
    throw new VaultUnlockError("invalid_vault", "Not an encrypted vault");
  }
  if (!vault.kdf || vault.kdf.algo !== "argon2id") {
    throw new VaultUnlockError("invalid_vault", "Unsupported KDF");
  }
  if (!validKdfCost(vault.kdf)) {
    throw new VaultUnlockError("invalid_vault", "Invalid KDF cost");
  }
  if (
    typeof vault.kdf.salt_b64 !== "string" ||
    vault.kdf.salt_b64.length > MAX_SALT_B64_CHARS ||
    typeof vault.wrapped_dek_b64 !== "string" ||
    vault.wrapped_dek_b64.length > MAX_WRAPPED_DEK_B64_CHARS
  ) {
    throw new VaultUnlockError("invalid_vault", "Vault fields are too large");
  }
  if (
    "verifier_b64" in vault &&
    (typeof vault.verifier_b64 !== "string" ||
      vault.verifier_b64.length > MAX_VERIFIER_B64_CHARS)
  ) {
    throw new VaultUnlockError("invalid_vault", "Vault fields are too large");
  }
}

async function deriveKek(
  pin: string,
  salt: Uint8Array,
  kdf: KdfCost,
): Promise<Uint8Array> {
  if (!validKdfCost(kdf)) {
    throw new VaultUnlockError("invalid_vault", "Invalid KDF cost");
  }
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
 * Derive the KEK from the secret and unwrap the DEK, without a verifier to
 * compare with. The AEAD tag alone tells a wrong secret (`wrong_pin`); a Drive
 * backup carries no verifier, so this is how its key is opened.
 */
export async function openBackupKey(
  vault: BackupVault | Vault,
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

  if (salt.length < 8 || salt.length > 64) {
    throw new VaultUnlockError("invalid_vault", "Vault is incomplete");
  }
  if (wrapped.length !== NONCE_BYTES + DEK_BYTES + TAG_BYTES) {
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

  return dek;
}

/**
 * Derive the KEK from the PIN, unwrap the DEK, and check the local verifier.
 * A wrong PIN and a tampered vault both fail here; the caller should show one
 * honest message for either.
 */
export async function unlockVault(
  vault: Vault,
  pin: string,
  username: string,
): Promise<Uint8Array> {
  assertVaultShape(vault);
  const dek = await openBackupKey(vault, pin, username);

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

/**
 * What to do with a locally opened vault key after asking the server to
 * unlock the session. Mirrors mobile `lib/offline.ts`.
 *
 * - `unlock`: the server accepted the key (or there was nothing to send).
 * - `keep`: the request never reached the server (transport failure or a
 *   5xx/server-down answer). The key was verified against the local vault, so
 *   it may be used now and confirmed once connectivity returns.
 * - `zeroize`: the server answered and rejected the key (401/423/403) or gave
 *   any other non-transport error. Key material must never be kept.
 */
export type UnlockKeyDecision = "unlock" | "keep" | "zeroize";

export function isNetworkFailure(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { status, code } = error as { status?: unknown; code?: unknown };
  if (typeof code === "string" && /^http_5\d\d$/i.test(code.trim())) {
    return true;
  }
  if (typeof status !== "number") return false;
  if (status >= 500) return true;
  if (status >= 1) return false;
  if (status !== 0) return false;
  return (
    code === "network_error" ||
    code === "server_unreachable" ||
    code === "timeout"
  );
}

export function decideUnlockKey(error?: unknown): UnlockKeyDecision {
  if (error === undefined || error === null) return "unlock";
  return isNetworkFailure(error) ? "keep" : "zeroize";
}

const CACHE_KEY_CONTEXT = "ppipac:v1:cache-key:";
const CACHE_AAD_PREFIX = "ppipac:v1:cache:";

function deriveCacheKey(dek: Uint8Array, userId: string): Uint8Array {
  return hmac(
    sha256,
    dek,
    utf8ToBytes(`${CACHE_KEY_CONTEXT}${userId}`),
  );
}

function cacheAad(userId: string): Uint8Array {
  return utf8ToBytes(`${CACHE_AAD_PREFIX}${userId}`);
}

/**
 * Encrypt a persisted chat cache with the unlocked vault key. The cache is
 * bound to both the vault key and the user id, so another account or a locked
 * vault without the DEK cannot read it.
 */
export function sealCachePayload(
  dek: Uint8Array,
  userId: string,
  plaintext: string,
): string {
  if (dek.length !== DEK_BYTES) {
    throw new Error("Invalid vault key length");
  }
  const key = deriveCacheKey(dek, userId);
  try {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = xchacha20poly1305(key, nonce, cacheAad(userId));
    const ciphertext = cipher.encrypt(utf8ToBytes(plaintext));
    return bytesToBase64(concatBytes(nonce, ciphertext));
  } finally {
    zeroize(key);
  }
}

const OUTBOX_KEY_CONTEXT = "ppipac:v1:outbox-key:";
const OUTBOX_AAD_PREFIX = "ppipac:v1:outbox:";
const OUTBOX_MEDIA_KEY_CONTEXT = "ppipac:v1:outbox-media-key:";
const OUTBOX_MEDIA_AAD_PREFIX = "ppipac:v1:outbox-media:";

/**
 * Seal an outbox payload with the unlocked vault key. Bound to both the key
 * and the user id (and an optional context suffix such as `:removed`) so a
 * locked vault or another account cannot read or swap it.
 */
export function sealOutboxPayload(
  dek: Uint8Array,
  userId: string,
  plaintext: string,
): string {
  if (dek.length !== DEK_BYTES) {
    throw new Error("Invalid vault key length");
  }
  const context = `${OUTBOX_AAD_PREFIX}${userId}`;
  const key = hmac(sha256, dek, utf8ToBytes(`${OUTBOX_KEY_CONTEXT}${userId}`));
  try {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = xchacha20poly1305(key, nonce, utf8ToBytes(context));
    const ciphertext = cipher.encrypt(utf8ToBytes(plaintext));
    return bytesToBase64(concatBytes(nonce, ciphertext));
  } finally {
    zeroize(key);
  }
}

/** Decrypt a sealed outbox payload; `null` when the key is wrong or corrupt. */
export function openOutboxPayload(
  dek: Uint8Array,
  userId: string,
  sealed: string,
): string | null {
  if (dek.length !== DEK_BYTES) return null;
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(sealed);
  } catch {
    return null;
  }
  if (bytes.length < NONCE_BYTES + TAG_BYTES) return null;
  const context = `${OUTBOX_AAD_PREFIX}${userId}`;
  const key = hmac(sha256, dek, utf8ToBytes(`${OUTBOX_KEY_CONTEXT}${userId}`));
  try {
    const nonce = bytes.slice(0, NONCE_BYTES);
    const ciphertext = bytes.slice(NONCE_BYTES);
    const cipher = xchacha20poly1305(key, nonce, utf8ToBytes(context));
    return new TextDecoder().decode(cipher.decrypt(ciphertext));
  } catch {
    return null;
  } finally {
    zeroize(key);
  }
}

/** Seal a pending outbox media blob with the unlocked vault key. */
export function sealOutboxMedia(
  dek: Uint8Array,
  userId: string,
  clientId: string,
  bytes: Uint8Array,
): Uint8Array {
  if (dek.length !== DEK_BYTES) {
    throw new Error("Invalid vault key length");
  }
  const scope = `${userId}:${clientId}`;
  const key = hmac(
    sha256,
    dek,
    utf8ToBytes(`${OUTBOX_MEDIA_KEY_CONTEXT}${scope}`),
  );
  try {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = xchacha20poly1305(
      key,
      nonce,
      utf8ToBytes(`${OUTBOX_MEDIA_AAD_PREFIX}${scope}`),
    );
    return concatBytes(nonce, cipher.encrypt(bytes));
  } finally {
    zeroize(key);
  }
}

/** Decrypt a sealed outbox media blob; `null` when locked/corrupt. */
export function openOutboxMedia(
  dek: Uint8Array,
  userId: string,
  clientId: string,
  sealed: Uint8Array,
): Uint8Array | null {
  if (dek.length !== DEK_BYTES) return null;
  if (sealed.length < NONCE_BYTES + TAG_BYTES) return null;
  const scope = `${userId}:${clientId}`;
  const key = hmac(
    sha256,
    dek,
    utf8ToBytes(`${OUTBOX_MEDIA_KEY_CONTEXT}${scope}`),
  );
  try {
    const nonce = sealed.slice(0, NONCE_BYTES);
    const ciphertext = sealed.slice(NONCE_BYTES);
    const cipher = xchacha20poly1305(
      key,
      nonce,
      utf8ToBytes(`${OUTBOX_MEDIA_AAD_PREFIX}${scope}`),
    );
    return cipher.decrypt(ciphertext);
  } catch {
    return null;
  } finally {
    zeroize(key);
  }
}

/** Decrypt a sealed cache payload; `null` when the key is wrong or corrupt. */
export function openCachePayload(
  dek: Uint8Array,
  userId: string,
  sealed: string,
): string | null {
  if (dek.length !== DEK_BYTES) return null;
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(sealed);
  } catch {
    return null;
  }
  if (bytes.length < NONCE_BYTES + TAG_BYTES) return null;
  const key = deriveCacheKey(dek, userId);
  try {
    const nonce = bytes.slice(0, NONCE_BYTES);
    const ciphertext = bytes.slice(NONCE_BYTES);
    const cipher = xchacha20poly1305(key, nonce, cacheAad(userId));
    return new TextDecoder().decode(cipher.decrypt(ciphertext));
  } catch {
    return null;
  } finally {
    zeroize(key);
  }
}

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}
