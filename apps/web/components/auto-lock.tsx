//Co-created by ai DeepSeek V4.1 Flash 1017
"use client";

import { useCallback, useEffect, useRef } from "react";

import { useAuth } from "@/components/providers";
import { autoLockDelayMs, isAutoLockDue } from "@/lib/auto-lock";
import { usePreferences } from "@/lib/use-preferences";

export { AutoLockPicker } from "@/components/auto-lock-picker";

/** Any of these counts as the person still being at the keyboard. */
const ACTIVITY_EVENTS = [
  "pointerdown",
  "keydown",
  "wheel",
  "touchstart",
] as const;

/** Checking more often than this buys nothing and wakes a sleeping tab. */
const MAX_CHECK_MS = 15_000;

/**
 * Lock the vault after `system.auto_lock_minutes` without input.
 *
 * The preference is enforced by every client. Browser timers are throttled in
 * a hidden tab, so becoming visible also checks the elapsed time instead of
 * waiting for the next interval; a laptop that slept through the timeout locks
 * the moment it wakes. `0` disables the idle lock and only the explicit lock
 * button (or the server's own lock event) locks the vault.
 */
export function AutoLock() {
  const { status, lock, restorePending } = useAuth();
  const preferences = usePreferences();
  const minutes = preferences["system.auto_lock_minutes"];
  const lastActivity = useRef(Date.now());
  const locking = useRef(false);

  const held = useRef(restorePending);
  held.current = restorePending;

  const lockNow = useCallback(() => {
    // Locking before the messages are here would end a restore. The next check
    // after it locks a tab that nobody has touched meanwhile.
    if (locking.current || held.current) return;
    locking.current = true;
    // `lock()` always zeroizes the local key, even if the server call fails.
    void lock().finally(() => {
      locking.current = false;
    });
  }, [lock]);

  useEffect(() => {
    if (status !== "unlocked") return;
    lastActivity.current = Date.now();

    const mark = () => {
      lastActivity.current = Date.now();
    };
    for (const event of ACTIVITY_EVENTS) {
      window.addEventListener(event, mark, { passive: true, capture: true });
    }

    const onVisibility = () => {
      if (document.hidden) return;
      if (isAutoLockDue(lastActivity.current, Date.now(), minutes)) {
        lockNow();
      } else {
        // Coming back to a tab is activity; start the window from here.
        lastActivity.current = Date.now();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    const delay = autoLockDelayMs(minutes);
    const timer =
      delay === null
        ? null
        : window.setInterval(() => {
            if (isAutoLockDue(lastActivity.current, Date.now(), minutes)) {
              lockNow();
            }
          }, Math.min(MAX_CHECK_MS, delay));

    return () => {
      for (const event of ACTIVITY_EVENTS) {
        window.removeEventListener(event, mark, { capture: true });
      }
      document.removeEventListener("visibilitychange", onVisibility);
      if (timer !== null) window.clearInterval(timer);
    };
  }, [status, minutes, lockNow]);

  return null;
}
