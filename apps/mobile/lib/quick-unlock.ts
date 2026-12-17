/**
 * Device-local quick unlock.
 *
 * The vault password/PIN stays the only recovery path. Quick unlock keeps a
 * copy of the already-unlocked vault key (DEK) on this device:
 *
 * - **PIN** — sealed with Argon2id(PIN) by `wrapDekForPin` and stored in the
 *   OS keystore (Android Keystore / iOS Keychain) through expo-secure-store.
 * - **Fingerprint / face / device PIN** — stored behind SecureStore's
 *   `requireAuthentication`, so the OS asks before releasing it.
 *
 * This is convenience, not a second factor. Anyone who can pass the device
 * lock, or read the app's keystore and guess the quick PIN, can unlock. The
 * server still verifies the DEK. See docs/SECURITY.md.
 */

import { Platform } from "react-native";
import * as LocalAuthentication from "expo-local-authentication";
import * as SecureStore from "expo-secure-store";
import {
  DEK_BYTES,
  base64ToBytes,
  bytesToBase64,
  kdfNeedsRefresh,
  unwrapDekWithPin,
  verifyDek,
  wrapDekForPin,
  zeroize,
  type LocalKeyWrap,
} from "@ppipac/client-core";
import type { EncryptedVault } from "@ppipac/contracts";

import {
  MAX_PIN_ATTEMPTS,
  QUICK_PIN_PATTERN,
  quickPinAttemptsLeft,
  recordWrongQuickPin,
} from "./quick-pin";

export { MAX_PIN_ATTEMPTS, QUICK_PIN_PATTERN } from "./quick-pin";

const PIN_KEY = "ppipac.quick.pin";
const BIO_KEY = "ppipac.quick.bio";
/** DEK sealed by the OS keystore only, so a cold start needs no prompt. */
const DEVICE_KEY = "ppipac.quick.device";
const META_KEY = "ppipac.quick.meta";

interface Meta {
  pin?: boolean;
  bio?: boolean;
  failed?: number;
  /** `false` means the user turned automatic unlock off on purpose. */
  auto?: boolean;
}

export interface QuickUnlockState {
  /** A 4–12 digit quick PIN is configured. */
  pin: boolean;
  /** Fingerprint/face/device PIN is configured. */
  bio: boolean;
  /** Automatic unlock on launch is allowed (default on). */
  auto: boolean;
  /** A sealed DEK is actually stored on this device. */
  device: boolean;
  attemptsLeft: number;
}

export type QuickUnlockErrorCode =
  | "wrong_pin"
  | "wiped"
  | "missing"
  | "stale"
  | "canceled"
  | "timeout"
  | "unsupported";

export class QuickUnlockError extends Error {
  readonly code: QuickUnlockErrorCode;
  readonly attemptsLeft: number | null;

  constructor(
    code: QuickUnlockErrorCode,
    message: string,
    attemptsLeft: number | null = null,
  ) {
    super(message);
    this.name = "QuickUnlockError";
    this.code = code;
    this.attemptsLeft = attemptsLeft;
  }
}

export function isQuickUnlockSupported(): boolean {
  return Platform.OS === "android" || Platform.OS === "ios";
}

/**
 * Whether a native auth error means the user backed out or the system
 * dismissed the prompt. Android's `BiometricPrompt.ERROR_CANCELED` (5) is not
 * in expo-secure-store's message table and arrives as "Unknown error (code:
 * 5)"; treat that and any code carrying ERROR_CANCELED as a quiet cancel.
 */
export function isCancel(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  if (/cancel|dismiss/i.test(message)) return true;
  if (/\(\s*code\s*:\s*5\s*\)/i.test(message)) return true;
  if (/ERROR_CANCELED/i.test(message)) return true;

  if (typeof error === "object" && error !== null) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "number" && code === 5) return true;
    if (typeof code === "string") {
      const trimmed = code.trim();
      if (trimmed === "5") return true;
      if (/ERROR_CANCELED/i.test(trimmed)) return true;
      // Native bridge shapes sometimes prefix/suffix the numeric code.
      if (/(?:^|[:_-])5$/.test(trimmed)) return true;
    }
  }
  return false;
}

async function readMeta(): Promise<Meta> {
  try {
    const raw = await SecureStore.getItemAsync(META_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const value = parsed as Meta;
    return {
      pin: value.pin === true,
      bio: value.bio === true,
      failed: Number.isInteger(value.failed) ? Math.max(0, value.failed as number) : 0,
      auto: value.auto === false ? false : value.auto === true ? true : undefined,
    };
  } catch {
    return {};
  }
}

async function writeMeta(meta: Meta): Promise<void> {
  await SecureStore.setItemAsync(META_KEY, JSON.stringify(meta));
}

export async function readQuickUnlockState(): Promise<QuickUnlockState> {
  if (!isQuickUnlockSupported()) {
    return {
      pin: false,
      bio: false,
      auto: false,
      device: false,
      attemptsLeft: MAX_PIN_ATTEMPTS,
    };
  }
  const meta = await readMeta();
  // The meta flag can outlive a cleared keystore entry (OS upgrade, biometric
  // reset), so require the sealed blob too.
  const hasPin = meta.pin === true && Boolean(await SecureStore.getItemAsync(PIN_KEY));
  const device = Boolean(await SecureStore.getItemAsync(DEVICE_KEY));
  return {
    pin: hasPin,
    bio: meta.bio === true,
    auto: meta.auto !== false,
    device,
    attemptsLeft: quickPinAttemptsLeft(meta.failed ?? 0),
  };
}

/* --------------------------------------------------------------- enabling */

export async function enableQuickPin(
  username: string,
  pin: string,
  dek: Uint8Array,
): Promise<void> {
  if (!isQuickUnlockSupported()) {
    throw new QuickUnlockError("unsupported", "Quick unlock needs the native app.");
  }
  if (!QUICK_PIN_PATTERN.test(pin)) {
    throw new Error("The quick PIN must be 4 to 12 digits.");
  }
  const wrap = await wrapDekForPin(username, pin, dek);
  await SecureStore.setItemAsync(PIN_KEY, JSON.stringify(wrap));
  const meta = await readMeta();
  await writeMeta({ ...meta, pin: true, failed: 0 });
}

/**
 * Store the DEK behind the OS authentication prompt. Reads once to make sure
 * the platform can actually release it; if the device has no lock screen the
 * set or read fails and the caller shows the password path instead.
 */
export async function enableQuickBio(dek: Uint8Array): Promise<void> {
  if (!isQuickUnlockSupported()) {
    throw new QuickUnlockError("unsupported", "Quick unlock needs the native app.");
  }
  const value = bytesToBase64(dek);
  try {
    await SecureStore.setItemAsync(BIO_KEY, value, {
      requireAuthentication: true,
      authenticationPrompt: "Confirm device unlock for ppipac",
    });
    const check = await SecureStore.getItemAsync(BIO_KEY, {
      requireAuthentication: true,
      authenticationPrompt: "Confirm device unlock for ppipac",
    });
    if (check !== value) throw new Error("The OS returned a different key.");
  } catch (error) {
    await SecureStore.deleteItemAsync(BIO_KEY).catch(() => undefined);
    if (isCancel(error)) {
      throw new QuickUnlockError("canceled", "Device unlock was canceled.");
    }
    throw new QuickUnlockError(
      "unsupported",
      "This device could not protect the key. Set a screen lock (PIN, pattern or fingerprint) and try again.",
    );
  }
  const meta = await readMeta();
  await writeMeta({ ...meta, bio: true });
}

/**
 * Keep the DEK on this device so a cold start opens straight to the inbox.
 * The OS keystore protects it at rest; this is the same trade-off as any
 * messenger that stays signed in. Remembering respects an explicit opt-out.
 */
export async function rememberQuickDevice(dek: Uint8Array): Promise<void> {
  if (!isQuickUnlockSupported()) return;
  const meta = await readMeta();
  if (meta.auto === false) return;
  await SecureStore.setItemAsync(DEVICE_KEY, bytesToBase64(dek));
}

export async function enableQuickDevice(dek: Uint8Array): Promise<void> {
  if (!isQuickUnlockSupported()) {
    throw new QuickUnlockError(
      "unsupported",
      "Automatic unlock needs the native app.",
    );
  }
  await SecureStore.setItemAsync(DEVICE_KEY, bytesToBase64(dek));
  const meta = await readMeta();
  await writeMeta({ ...meta, auto: true });
}

async function forgetQuickDeviceBlob(): Promise<void> {
  await SecureStore.deleteItemAsync(DEVICE_KEY).catch(() => undefined);
}

/**
 * Drop the saved key but keep the automatic-unlock preference. Used by an
 * explicit "Lock": locking should ask for the password on the next launch,
 * while the setting stays on for the unlock after that.
 */
export async function forgetQuickDevice(): Promise<void> {
  await forgetQuickDeviceBlob();
}

export async function disableQuickDevice(): Promise<void> {
  await forgetQuickDeviceBlob();
  const meta = await readMeta();
  await writeMeta({ ...meta, auto: false });
}

/**
 * Release the sealed DEK on launch. Returns null when automatic unlock is off,
 * nothing is stored, or the saved key no longer matches this vault. A stale
 * blob is dropped; a fresh one arrives the next time the vault is opened.
 */
export async function openQuickDevice(
  username: string,
  vault: EncryptedVault,
): Promise<Uint8Array | null> {
  if (!isQuickUnlockSupported()) return null;
  const meta = await readMeta();
  if (meta.auto === false) return null;

  let stored: string | null;
  try {
    stored = await SecureStore.getItemAsync(DEVICE_KEY);
  } catch {
    return null;
  }
  if (!stored) return null;

  let dek: Uint8Array;
  try {
    dek = base64ToBytes(stored);
  } catch {
    await forgetQuickDeviceBlob();
    return null;
  }
  try {
    checkDek(vault, dek, username);
  } catch {
    await forgetQuickDeviceBlob();
    return null;
  }
  return dek;
}

export async function disableQuickPin(): Promise<void> {
  await SecureStore.deleteItemAsync(PIN_KEY).catch(() => undefined);
  const meta = await readMeta();
  await writeMeta({ ...meta, pin: false, failed: 0 });
}

export async function disableQuickBio(): Promise<void> {
  await SecureStore.deleteItemAsync(BIO_KEY).catch(() => undefined);
  const meta = await readMeta();
  await writeMeta({ ...meta, bio: false });
}

/** Signing out forgets the convenience keys; the vault stays on the server. */
export async function wipeQuickUnlock(): Promise<void> {
  await Promise.all([
    SecureStore.deleteItemAsync(PIN_KEY).catch(() => undefined),
    SecureStore.deleteItemAsync(BIO_KEY).catch(() => undefined),
    SecureStore.deleteItemAsync(DEVICE_KEY).catch(() => undefined),
    SecureStore.deleteItemAsync(META_KEY).catch(() => undefined),
  ]);
}

/* -------------------------------------------------------------- unlocking */

function checkDek(vault: EncryptedVault, dek: Uint8Array, username: string): void {
  if (dek.length !== DEK_BYTES || !verifyDek(vault, dek, username)) {
    zeroize(dek);
    throw new QuickUnlockError(
      "stale",
      "The saved key no longer matches this vault. Unlock with your password and set quick unlock up again.",
    );
  }
}

export async function openQuickPin(
  username: string,
  vault: EncryptedVault,
  pin: string,
): Promise<Uint8Array> {
  const meta = await readMeta();
  const raw = await SecureStore.getItemAsync(PIN_KEY);
  let wrap: LocalKeyWrap;
  try {
    if (!raw) throw new Error("missing");
    wrap = JSON.parse(raw) as LocalKeyWrap;
  } catch {
    throw new QuickUnlockError("missing", "No quick PIN is saved on this device.");
  }

  let dek: Uint8Array;
  try {
    dek = await unwrapDekWithPin(wrap, pin, username);
  } catch {
    const attempt = recordWrongQuickPin(meta.failed ?? 0);
    if (attempt.wiped) {
      await disableQuickPin();
      throw new QuickUnlockError(
        "wiped",
        "Too many wrong quick PINs. The quick PIN was removed; unlock with your account password.",
        0,
      );
    }
    await writeMeta({ ...meta, failed: attempt.failed });
    throw new QuickUnlockError(
      "wrong_pin",
      "That quick PIN is not right.",
      attempt.remaining,
    );
  }

  try {
    checkDek(vault, dek, username);
  } catch (error) {
    await disableQuickPin();
    throw error;
  }
  await writeMeta({ ...meta, failed: 0 });

  // A quick PIN sealed by an older, heavier KDF is re-wrapped once so the next
  // unlock is fast. Failure here must not fail the unlock.
  if (kdfNeedsRefresh(wrap.kdf)) {
    try {
      const lighter = await wrapDekForPin(username, pin, dek);
      await SecureStore.setItemAsync(PIN_KEY, JSON.stringify(lighter));
    } catch {
      // Keep the old blob; it still opens this vault.
    }
  }
  return dek;
}

export async function openQuickBio(
  username: string,
  vault: EncryptedVault,
): Promise<Uint8Array> {
  let stored: string | null;
  try {
    stored = await SecureStore.getItemAsync(BIO_KEY, {
      requireAuthentication: true,
      authenticationPrompt: "Unlock ppipac",
    });
  } catch (error) {
    if (isCancel(error)) {
      throw new QuickUnlockError("canceled", "Device unlock was canceled.");
    }
    throw new QuickUnlockError(
      "missing",
      "This device could not unlock the saved key. Use your account password.",
    );
  }
  if (!stored) {
    await disableQuickBio();
    throw new QuickUnlockError("missing", "No device unlock is saved on this device.");
  }

  let dek: Uint8Array;
  try {
    dek = base64ToBytes(stored);
  } catch {
    await disableQuickBio();
    throw new QuickUnlockError("stale", "The saved key is unreadable.");
  }
  try {
    checkDek(vault, dek, username);
  } catch (error) {
    await disableQuickBio();
    throw error;
  }
  return dek;
}

/* ------------------------------------------------------------ capabilities */

export interface DeviceUnlock {
  available: boolean;
  label: string;
}

/** Names the strongest enrolled device lock so the UI does not overpromise. */
export async function deviceUnlock(): Promise<DeviceUnlock> {
  if (!isQuickUnlockSupported()) return { available: false, label: "device unlock" };
  try {
    const level = await LocalAuthentication.getEnrolledLevelAsync();
    if (level === LocalAuthentication.SecurityLevel.NONE) {
      return { available: false, label: "device unlock" };
    }
    const types = await LocalAuthentication.supportedAuthenticationTypesAsync();
    // expo-secure-store seals the key behind Android's BIOMETRIC_STRONG, which
    // is the fingerprint sensor on any phone that also offers face unlock
    // (Android classes face as weak, so the prompt never falls back to it).
    // Name the fingerprint first instead of scaring people with "face unlock".
    if (types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)) {
      return { available: true, label: "Fingerprint unlock" };
    }
    if (types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)) {
      return { available: true, label: "Face unlock" };
    }
    return { available: true, label: "Device PIN" };
  } catch {
    return { available: false, label: "device unlock" };
  }
}
