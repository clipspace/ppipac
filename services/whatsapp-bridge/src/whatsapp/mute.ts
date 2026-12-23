//Co-created by ai DeepSeek V4.1 Flash 1017
import { BadRequestError } from "../errors.js";
import type { MuteRequest } from "../types.js";

/**
 * What a mute without an explicit duration means.
 *
 * WhatsApp's mute action has no "forever" flag: `muteAction.muted` is a boolean
 * and `muteAction.muteEndTimestamp` is the instant the mute lapses. Ten years
 * reads as indefinite in every client and stays far below
 * `Number.MAX_SAFE_INTEGER`, which is the largest value the int64 field carries
 * exactly.
 */
export const INDEFINITE_MUTE_SECONDS = 10 * 365 * 24 * 60 * 60;

/**
 * The number to hand Baileys as `ChatModification.mute`.
 *
 * Units, read off Baileys' encode path
 * (`lib/Utils/chat-utils.js::chatModificationToAppPatch`): the value is written
 * verbatim into `muteAction.muteEndTimestamp`, and `muted` is `!!value`. So it
 * is an absolute epoch-**millisecond** instant, not a duration — the upstream
 * docstring ("mute for duration") and the wiki table are misleading, and
 * passing a duration would land in 1970. `null` unmutes.
 *
 * Whether WhatsApp accepts our chosen instant, and how it rounds or clamps it,
 * can only be checked against a live session.
 */
export function muteEndTimestamp(
  muted: boolean,
  seconds: number | undefined,
  nowMs: number,
): number | null {
  if (!muted) return null;
  const duration = seconds ?? INDEFINITE_MUTE_SECONDS;
  if (!Number.isSafeInteger(duration) || duration < 1) {
    throw new BadRequestError("seconds must be a positive integer");
  }
  const end = nowMs + Math.round(duration * 1000);
  if (end > Number.MAX_SAFE_INTEGER) {
    throw new BadRequestError("mute expiry is out of range");
  }
  return end;
}

export type MutePlan =
  | { applied: true; muted: boolean; platform_mode: "all" | "none" }
  | { applied: false; reason: string };

/**
 * Map the product mute mode onto WhatsApp's protocol. WhatsApp's mute action
 * has only a boolean/timestamp, so it can mute everything or unmute, never
 * "mentions only". Legacy callers without `mode` keep the `muted` mapping.
 */
export function planMute(request: MuteRequest): MutePlan {
  const mode = request.mode ?? (request.muted ? "none" : "all");
  if (mode === "mentions") {
    return { applied: false, reason: "mentions_only_unsupported" };
  }
  const muted = mode === "none";
  return {
    applied: true,
    muted,
    platform_mode: muted ? "none" : "all",
  };
}
