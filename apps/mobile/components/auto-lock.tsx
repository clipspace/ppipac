//Co-created by ai DeepSeek V4.1 Flash 1017
import { useCallback, useEffect, useRef } from "react";
import { AppState } from "react-native";

import { useAuth } from "@/lib/auth";
import {
  autoLockDelayMs,
  isAutoLockDue,
  lastActivity,
  markActivity,
} from "@/lib/auto-lock";
import { shouldRetryRestoreOnActive } from "@/lib/startup";
import { usePreferences } from "@/lib/use-preferences";

/** Checking more often than this buys nothing on a phone. */
const MAX_CHECK_MS = 15_000;

/**
 * Coming back to the app retries a restore that was stuck or failed. On a
 * phone the process can be frozen for hours; without this a hung restore left
 * the app on the boot screen until it was killed.
 */
export function RestoreOnResume() {
  const { status, retryRestore } = useAuth();
  const statusRef = useRef(status);
  statusRef.current = status;

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next !== "active") return;
      if (!shouldRetryRestoreOnActive(statusRef.current)) return;
      void retryRestore();
    });
    return () => subscription.remove();
  }, [retryRestore]);

  return null;
}

/**
 * Lock the vault after `system.auto_lock_minutes` without input.
 *
 * The root layout records a touch as activity, so scrolling or tapping keeps
 * the session alive. Coming back to the app always checks the time that passed
 * in the background; that is the common case on a phone, where the OS may
 * freeze the process for hours. `0` disables the idle lock.
 */
export function AutoLock() {
  const { status, lock, restorePending } = useAuth();
  const preferences = usePreferences();
  const minutes = preferences["system.auto_lock_minutes"];
  const locking = useRef(false);

  const held = useRef(restorePending);
  held.current = restorePending;

  const lockNow = useCallback(() => {
    // Locking before the messages are here would end a restore. The next check
    // after it locks a phone that nobody has touched meanwhile.
    if (locking.current || held.current) return;
    locking.current = true;
    // `lock()` always drops the local key, even if the server call fails.
    void lock().finally(() => {
      locking.current = false;
    });
  }, [lock]);

  useEffect(() => {
    if (status !== "unlocked") return;
    markActivity();
    const delay = autoLockDelayMs(minutes);
    if (delay === null) return;

    const timer = setInterval(() => {
      if (isAutoLockDue(lastActivity(), Date.now(), minutes)) lockNow();
    }, Math.min(MAX_CHECK_MS, delay));

    const subscription = AppState.addEventListener("change", (next) => {
      if (next !== "active") return;
      if (isAutoLockDue(lastActivity(), Date.now(), minutes)) {
        lockNow();
      } else {
        // Returning to the app is activity; start the window from here.
        markActivity();
      }
    });

    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [status, minutes, lockNow]);

  return null;
}
