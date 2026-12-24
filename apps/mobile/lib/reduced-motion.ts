/**
 * One reduced-motion hook for the whole app.
 *
 * Combines Reanimated's platform check (iOS Reduce Motion, Android animator
 * duration scale / accessibility setting) with a live AccessibilityInfo
 * listener so toggling the OS setting updates running components immediately.
 * Every animation must short-circuit to its end state when this returns true.
 */

import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";
import { useReducedMotion as useReanimatedReducedMotion } from "react-native-reanimated";

let systemReduced = false;
let initialized = false;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function initialize(): void {
  if (initialized) return;
  initialized = true;
  try {
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (value !== systemReduced) {
          systemReduced = Boolean(value);
          notify();
        }
      })
      .catch(() => {});
    AccessibilityInfo.addEventListener("reduceMotionChanged", (value) => {
      if (value !== systemReduced) {
        systemReduced = Boolean(value);
        notify();
      }
    });
  } catch {
    // Web smoke build / tests without AccessibilityInfo.
  }
}

export function isReducedMotionEnabled(): boolean {
  initialize();
  return systemReduced;
}

/** Live reduced-motion flag (true => snap/opacity-only, no transforms). */
export function useReducedMotion(): boolean {
  const reanimatedReduced = useReanimatedReducedMotion();
  const [reduced, setReduced] = useState(systemReduced);

  useEffect(() => {
    initialize();
    const listener = () => setReduced(systemReduced);
    listeners.add(listener);
    listener();
    return () => {
      listeners.delete(listener);
    };
  }, []);

  return Boolean(reanimatedReduced || reduced);
}
