import { useEffect } from "react";
import { AppState } from "react-native";

import { useAuth } from "@/lib/auth";
import {
  initOutboxRuntime,
  onOutboxForeground,
  setOutboxAuthState,
} from "@/lib/outbox-runtime";

/**
 * Keeps the offline outbox in step with auth and the app lifecycle:
 * unlocks resume paused entries after the cache hydrated; locking pauses them;
 * signing out purges queued plaintext/media; foreground retries immediately.
 */
export function OutboxBridge() {
  const { status, user } = useAuth();
  const userId = user?.id ?? null;

  useEffect(() => {
    initOutboxRuntime();
  }, []);

  useEffect(() => {
    void setOutboxAuthState(status, userId);
  }, [status, userId]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") onOutboxForeground();
    });
    return () => subscription.remove();
  }, []);

  return null;
}
