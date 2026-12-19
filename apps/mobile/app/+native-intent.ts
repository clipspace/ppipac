import { redirectShareSystemPath } from "@/lib/share-intent";

/**
 * Expo Sharing emits `ppipac://expo-sharing` for every incoming share. Route
 * a cold start to `/` (so the normal auth gate decides what to show) and
 * ignore the synthetic link while the app is already alive; ShareIntentGate
 * pushes `/share` as soon as the workspace is unlocked.
 */
export function redirectSystemPath(event: {
  path: string;
  initial: boolean;
}): string | null {
  return redirectShareSystemPath(event);
}
