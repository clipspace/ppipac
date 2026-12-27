/**
 * Pure decisions for how the update gate reacts to a failed OTA check/fetch.
 *
 * Kept free of Expo and React so they can be tested in Node:
 * - a non-required transient network/DNS failure never takes over the screen;
 *   automatic paths retry on reconnect/foreground and manual paths report it
 *   inline;
 * - a required release always surfaces (blocking with Try again even offline);
 * - a real failure (bad checksum, refused apply, installer) stays visible.
 */
import type { UpdateFailureStage } from "./update-install";
import { looksLikeNetworkError } from "./update-resume";

/** Whether an error/message is a transient network/DNS failure. */
export function isTransientUpdateNetworkError(error: unknown): boolean {
  return looksLikeNetworkError(error);
}

export interface BlockingUpdateErrorInput {
  stage: UpdateFailureStage;
  reason: string;
  /** True when the fallback release is mandatory and cannot be dismissed. */
  required?: boolean;
  /** True when the person explicitly asked for this check/install. */
  manual?: boolean;
}

/**
 * Whether an OTA failure may show the blocking full-screen fallback.
 *
 * A required release always surfaces (even offline, with Try again). A
 * non-required transient network error stays quiet and retries. Manual checks
 * already show their own inline/dialog error in Settings, so they do not take
 * over the screen unless the release is required. Real automatic failures
 * (checksum, apply, installer) stay visible.
 */
export function shouldShowBlockingUpdateError(
  input: BlockingUpdateErrorInput,
): boolean {
  if (input.required) return true;
  if (isTransientUpdateNetworkError(input.reason)) return false;
  if (input.manual) return false;
  return true;
}
