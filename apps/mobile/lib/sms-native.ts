/**
 * JS bridge to the Android `Sms` native module (this phone as the SMS
 * gateway).
 *
 * The module lives in `modules/sms` and is Android-only. The JS ships over OTA,
 * so an older APK may not contain it: every entry point degrades to a no-op /
 * null instead of throwing at bundle evaluation, exactly like the update
 * installer and the share-intent reader.
 *
 * The native side owns the device token and the server config; nothing
 * sensitive is kept in JS.
 */

import { Platform } from "react-native";
import { requireOptionalNativeModule } from "expo";

export interface SmsPermissions {
  send: boolean;
  receive: boolean;
  read: boolean;
  phoneState?: boolean;
}

export interface SmsSim {
  subscriptionId: number;
  slotIndex: number;
  displayName: string | null;
  isDefault: boolean;
}

export interface SmsConfigureInput {
  /** Server origin, no trailing slash. */
  baseUrl: string;
  deviceToken: string;
  deviceId: string;
}

export interface SmsDrainCommandsResult {
  attempted: number;
  sent: number;
  failed: number;
}

export interface SmsDrainInboundResult {
  uploaded: number;
  remaining: number;
}

export interface SmsImportHistoryResult {
  imported: number;
  uploaded: number;
  remaining: number;
}

interface SmsEventSubscription {
  remove?: () => void;
}

interface SmsNativeModule {
  getPermissionsAsync(): Promise<SmsPermissions>;
  requestPermissionsAsync(): Promise<SmsPermissions>;
  getSimsAsync(): Promise<SmsSim[]>;
  configureAsync(config: SmsConfigureInput): Promise<void>;
  clearConfigAsync(): Promise<void>;
  isConfiguredAsync(): Promise<boolean>;
  drainCommandsAsync(): Promise<SmsDrainCommandsResult>;
  drainPendingInboundAsync(): Promise<SmsDrainInboundResult>;
  importHistoryAsync(options: {
    sinceMs?: number | null;
  }): Promise<SmsImportHistoryResult>;
  /** Expo modules are event emitters; the event is optional. */
  addListener?(
    event: string,
    listener: (...args: unknown[]) => void,
  ): SmsEventSubscription | void;
}

const native: SmsNativeModule | null =
  Platform.OS === "android"
    ? (requireOptionalNativeModule("Sms") as SmsNativeModule | null)
    : null;

/** False on iOS/web and on APKs built before this module existed. */
export const smsNativeAvailable = native !== null;

export function smsNative(): SmsNativeModule | null {
  return native;
}

/** Android's SMS permissions; all false when the module is unavailable. */
export async function smsPermissions(): Promise<SmsPermissions> {
  if (!native) return { send: false, receive: false, read: false };
  return native.getPermissionsAsync();
}

/** Shows the OS permission prompts; resolves with the resulting state. */
export async function requestSmsPermissions(): Promise<SmsPermissions> {
  if (!native) return { send: false, receive: false, read: false };
  return native.requestPermissionsAsync();
}

/** SIM cards Android reports; empty when the module is unavailable. */
export async function smsSims(): Promise<SmsSim[]> {
  if (!native) return [];
  try {
    return await native.getSimsAsync();
  } catch {
    return [];
  }
}

/**
 * The native `onSmsReceived` event, when this build supports it. Returns an
 * unsubscribe function either way, so a caller never has to branch.
 */
export function subscribeSmsReceived(listener: () => void): () => void {
  if (!native || typeof native.addListener !== "function") return () => {};
  try {
    const subscription = native.addListener("onSmsReceived", listener);
    return () => {
      try {
        subscription?.remove?.();
      } catch {
        // Already removed by a reload.
      }
    };
  } catch {
    return () => {};
  }
}
