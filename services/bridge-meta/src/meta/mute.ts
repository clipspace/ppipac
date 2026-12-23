import type { MuteRequest, MuteResult } from "../types.js";

export type MutePlan =
  | {
      applied: true;
      muted: boolean;
      platform_mode: "all" | "none";
    }
  | { applied: false; reason: string };

/**
 * Map the product mute mode onto Instagram's private API. The API exposes only
 * mute and unmute endpoints (no mentions-only state and no duration), so a
 * mentions-only request or a bounded mute is reported as not applied instead
 * of silently muting more than the user asked for. Legacy callers without
 * `mode` keep the `muted` mapping.
 */
export function planInstagramMute(request: MuteRequest): MutePlan {
  const mode = request.mode ?? (request.muted ? "none" : "all");
  if (mode === "mentions") {
    return { applied: false, reason: "mentions_only_unsupported" };
  }
  const muted = mode === "none";
  if (muted && request.seconds !== undefined) {
    return { applied: false, reason: "duration_unsupported" };
  }
  return {
    applied: true,
    muted,
    platform_mode: muted ? "none" : "all",
  };
}

export function unsupportedSourceMute(): MuteResult {
  return { applied: false, reason: "unsupported_source" };
}
