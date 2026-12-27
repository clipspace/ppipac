/**
 * Response dedupe shared by the foreground listener (`push-bridge`) and the
 * headless expo-notifications task. When the app is backgrounded with process
 * alive, expo delivers one response through both paths in the same JS runtime;
 * the first claim wins.
 */

import { rememberHandledResponse } from "./notification-actions";

let handled = new Map<string, true>();
let appUnlocked = false;

/** True for the first sighting of a response key; repeated keys are ignored. */
export function claimNotificationResponse(key: string): boolean {
  const seen = handled.has(key);
  rememberHandledResponse(handled, key);
  return !seen;
}

/**
 * Whether the mounted app currently has an unlocked vault. The headless task
 * can read this when it runs inside the live JS runtime (backgrounded app);
 * a cold headless start always reports false and uses the sealed device key.
 */
export function setAppUnlockedForNotifications(unlocked: boolean): void {
  appUnlocked = unlocked;
}

export function isAppUnlockedForNotifications(): boolean {
  return appUnlocked;
}

/** Test-only reset of the module state. */
export function resetNotificationHandledForTests(): void {
  handled = new Map();
  appUnlocked = false;
}
