/**
 * SMS gateway state and actions.
 *
 * This phone is the SMS gateway for the account: the server queues outgoing
 * texts and stores inbound ones, while the native `Sms` module talks to
 * Android's SMS APIs. This file owns the JS half - a stable device id, the
 * enable/disable flow, incremental history import and the small sync calls the
 * realtime provider makes when the app opens or the socket hints at a command.
 *
 * The device token returned by the server is handed straight to the native
 * module and never stored in JS.
 */

import { api, describeError, getApiBaseUrl } from "./api";
import { createClientId } from "./message-cache";
import { kv } from "./kv";
import { toInternationalDigits } from "./phone";
import {
  requestSmsPermissions,
  smsNative,
  smsNativeAvailable,
  smsPermissions,
  smsSims,
  type SmsImportHistoryResult,
  type SmsPermissions,
  type SmsSim,
} from "./sms-native";

export type { SmsImportHistoryResult, SmsPermissions, SmsSim };

const DEVICE_ID_KEY = "ppipac.sms.deviceId";
const ENABLED_KEY = "ppipac.sms.enabled";
const HISTORY_SINCE_KEY = "ppipac.sms.historySince";
const LAST_SYNC_KEY = "ppipac.sms.lastSyncAt";

/** JS-side keys that must not survive an unlink, logout or server change. */
export const SMS_LOCAL_KEYS = [
  DEVICE_ID_KEY,
  ENABLED_KEY,
  HISTORY_SINCE_KEY,
  LAST_SYNC_KEY,
] as const;

/** One app-open sync per window; a WS `ready` and a foreground can both fire. */
export const SMS_SYNC_INTERVAL_MS = 30_000;
/** Re-import the last few minutes so a message delivered during import is not lost. */
const HISTORY_OVERLAP_MS = 15 * 60_000;

/* ------------------------------------------------------------------ pure */

export type SmsPermissionKey = "send" | "receive" | "read";

/** The permissions SMS cannot work without, in the order the UI lists them. */
export const SMS_PERMISSION_KEYS: SmsPermissionKey[] = [
  "send",
  "receive",
  "read",
];

export function missingSmsPermissions(
  permissions: SmsPermissions | null | undefined,
): SmsPermissionKey[] {
  if (!permissions) return [...SMS_PERMISSION_KEYS];
  return SMS_PERMISSION_KEYS.filter((key) => !permissions[key]);
}

/**
 * E.164 from what the person typed plus the picked country. Returns null when
 * the result is too short/long to be a real number, so the screen can say so
 * before calling the server.
 */
export function smsPhoneToE164(
  raw: string,
  region: string,
): string | null {
  const digits = toInternationalDigits(raw, region);
  if (!/^[1-9]\d{6,14}$/.test(digits)) return null;
  return `+${digits}`;
}

/** Throttle shared by the WS `ready` hook and the foreground handler. */
export function shouldSyncSms(
  lastSyncAt: number,
  now = Date.now(),
  intervalMs = SMS_SYNC_INTERVAL_MS,
): boolean {
  if (lastSyncAt <= 0) return true;
  return now - lastSyncAt >= intervalMs;
}

/**
 * `sinceMs` for the next history import. The stored value is the start of the
 * previous import minus an overlap; null means "import everything".
 */
export function smsHistorySince(
  stored: string | null,
  now = Date.now(),
  overlapMs = HISTORY_OVERLAP_MS,
): number | null {
  if (!stored) return null;
  const value = Number(stored);
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.max(0, Math.min(value, now) - overlapMs);
}

/* ------------------------------------------------------------ local state */

/** Stable id for this phone; generated once and kept in the SQLite KV store. */
export async function smsDeviceId(): Promise<string> {
  try {
    const stored = await kv.getItem(DEVICE_ID_KEY);
    if (stored) return stored;
  } catch {
    // Fall through: a fresh id still works for this launch.
  }
  const id = createClientId();
  try {
    await kv.setItem(DEVICE_ID_KEY, id);
  } catch {
    // Not persisted: the next launch registers a new gateway device instead.
  }
  return id;
}

/**
 * Whether SMS is on: the native module exists, the local flag is set and the
 * native side still has its server config (a reinstall clears one, not the
 * other).
 */
export async function isSmsEnabled(): Promise<boolean> {
  const native = smsNative();
  if (!native) return false;
  try {
    if ((await kv.getItem(ENABLED_KEY)) !== "1") return false;
    return await native.isConfiguredAsync();
  } catch {
    return false;
  }
}

/* --------------------------------------------------------------- actions */

export type SmsEnableResult =
  | { ok: true; imported: SmsImportHistoryResult | null }
  | {
      ok: false;
      reason: "unavailable" | "permissions" | "server";
      missing?: SmsPermissionKey[];
      error?: unknown;
    };

/**
 * Turn SMS on: permissions, server registration, native config. The server
 * rotates the device token, so it is passed straight to the native module.
 */
export async function enableSms(
  options: { importHistory?: boolean } = {},
): Promise<SmsEnableResult> {
  const native = smsNative();
  if (!native) return { ok: false, reason: "unavailable" };

  let permissions = await smsPermissions();
  if (missingSmsPermissions(permissions).length > 0) {
    permissions = await requestSmsPermissions();
  }
  const missing = missingSmsPermissions(permissions);
  if (missing.length > 0) return { ok: false, reason: "permissions", missing };

  const baseUrl = getApiBaseUrl().replace(/\/+$/, "");
  if (!baseUrl) {
    return { ok: false, reason: "server", error: new Error("No server address is configured.") };
  }

  const deviceId = await smsDeviceId();
  let registered = false;
  try {
    const registration = await api.registerSmsDevice({ device_id: deviceId });
    registered = true;
    await native.configureAsync({
      baseUrl,
      deviceToken: registration.device_token,
      deviceId: registration.device_id,
    });
    // The native module now owns the config; the flag is only a fast hint.
    await kv.setItem(ENABLED_KEY, "1").catch(() => {});
  } catch (error) {
    // Do not leave the server pointing at a gateway this phone cannot use.
    if (registered) {
      await api.revokeSmsDevice(deviceId).catch(() => {});
    }
    return { ok: false, reason: "server", error };
  }

  let imported: SmsImportHistoryResult | null = null;
  if (options.importHistory) {
    imported = await importSmsHistory().catch(() => null);
  }
  return { ok: true, imported };
}

/**
 * Revoke first (the caller still has a session), then always wipe local state.
 *
 * Exported with injected steps so the ordering guarantee - server revoke
 * before anything is cleared, local wipe even when the network fails - is
 * unit-testable. A deadlock is impossible: none of the steps touch auth.
 */
export async function teardownSms(deps: {
  revoke: () => Promise<boolean>;
  clearNative: () => Promise<unknown>;
  clearLocal: () => Promise<unknown>;
}): Promise<{ revoked: boolean; error?: unknown }> {
  let revoked = false;
  let error: unknown;
  try {
    revoked = await deps.revoke();
  } catch (cause) {
    error = cause;
  } finally {
    await deps.clearNative().catch(() => undefined);
    await deps.clearLocal().catch(() => undefined);
  }
  return error === undefined ? { revoked } : { revoked, error };
}

/** The id this install already registered, without generating a new one. */
async function storedSmsDeviceId(): Promise<string | null> {
  try {
    const stored = await kv.getItem(DEVICE_ID_KEY);
    return stored || null;
  } catch {
    return null;
  }
}

/**
 * Turn SMS off on this phone and drop its gateway registration.
 *
 * Call this while the session that enabled the gateway is still valid
 * (logout/server change), not after it was cleared.
 */
export async function disableSms(): Promise<{
  revoked: boolean;
  error?: unknown;
}> {
  lastSyncAt = 0;
  const native = smsNative();
  return teardownSms({
    revoke: async () => {
      const deviceId = await storedSmsDeviceId();
      if (!deviceId) return false;
      await api.revokeSmsDevice(deviceId);
      return true;
    },
    clearNative: async () => {
      if (native) await native.clearConfigAsync();
    },
    clearLocal: async () => {
      for (const key of SMS_LOCAL_KEYS) {
        await kv.removeItem(key).catch(() => undefined);
      }
    },
  });
}

/* ------------------------------------------------------------------ sync */

let lastSyncAt = 0;

/** Upload texts that arrived while the native queue was offline. */
export async function drainSmsInbound(): Promise<number> {
  const native = smsNative();
  if (!native || !(await isSmsEnabled())) return 0;
  try {
    const result = await native.drainPendingInboundAsync();
    return result.uploaded;
  } catch {
    return 0;
  }
}

/** Send queued ppipac texts through the SIM; the server queued them. */
export async function drainSmsCommands(): Promise<void> {
  const native = smsNative();
  if (!native || !(await isSmsEnabled())) return;
  try {
    await native.drainCommandsAsync();
  } catch {
    // A failed drain stays queued server-side and is retried on the next hint.
  }
}

/**
 * Import the phone's existing SMS history since the last import (a few
 * minutes of overlap). The native side dedupes by provider id, so the overlap
 * cannot duplicate messages.
 */
export async function importSmsHistory(): Promise<SmsImportHistoryResult | null> {
  const native = smsNative();
  if (!native || !(await isSmsEnabled())) return null;
  const stored = await kv.getItem(HISTORY_SINCE_KEY).catch(() => null);
  const sinceMs = smsHistorySince(stored);
  const startedAt = Date.now();
  const result = await native.importHistoryAsync({ sinceMs });
  await kv.setItem(HISTORY_SINCE_KEY, String(startedAt)).catch(() => {});
  return result;
}

/**
 * The app-open sync: drain inbound and queued commands, throttled so a
 * reconnect storm does not hammer the native module. History import is
 * deliberately separate (the setup screen and an explicit "Sync now").
 */
export async function syncSmsOnOpen(options: {
  force?: boolean;
} = {}): Promise<boolean> {
  if (!(await isSmsEnabled())) return false;
  const now = Date.now();
  if (!options.force && !shouldSyncSms(lastSyncAt, now)) return false;
  lastSyncAt = now;
  await drainSmsInbound();
  await drainSmsCommands();
  await kv.setItem(LAST_SYNC_KEY, String(now)).catch(() => {});
  return true;
}

/* ----------------------------------------------------------------- status */

export interface SmsSetupStatus {
  nativeAvailable: boolean;
  permissions: SmsPermissions;
  sims: SmsSim[];
  /** The local flag and native config agree. */
  enabled: boolean;
  configured: boolean;
  /** Server registration, or null when the endpoint is unavailable/offline. */
  server: Awaited<ReturnType<typeof api.getSmsStatus>> | null;
  serverError: string | null;
}

/** Everything the setup screen shows, in one read. */
export async function smsSetupStatus(): Promise<SmsSetupStatus> {
  const available = smsNativeAvailable;
  const [permissions, sims, configured] = available
    ? await Promise.all([smsPermissions(), smsSims(), isSmsEnabled()])
    : [
        { send: false, receive: false, read: false } as SmsPermissions,
        [] as SmsSim[],
        false,
      ];
  let server: SmsSetupStatus["server"] = null;
  let serverError: string | null = null;
  try {
    server = await api.getSmsStatus();
  } catch (error) {
    serverError = describeError(error);
  }
  return {
    nativeAvailable: available,
    permissions,
    sims,
    enabled: configured,
    configured,
    server,
    serverError,
  };
}
