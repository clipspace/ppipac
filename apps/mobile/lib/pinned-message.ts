/**
 * Pure helpers for "Pin to chat": eligibility, active-pin filtering, banner
 * cycling, author/snippet resolution, optimistic summaries and error copy.
 *
 * WhatsApp is the only source that can pin today, and the server owns the real
 * enforcement (three active pins per chat, timed expiry, admin rights). The
 * client mirrors the visible rules so it never offers an action the server
 * would refuse, and keeps the local banner honest when a pin expires while the
 * screen is open.
 */

import { isApiError } from "@ppipac/client-core";
import type { PinnedMessageSummary } from "@ppipac/contracts";

import { supports } from "./beta";
import {
  lookupIdentityMap,
  validDisplayName,
  validPhoneNumber,
} from "./contact-names";
import { messageSnippet } from "./format";
import { translateCurrent, type TranslationKey } from "./i18n/locales";
import { isOptimisticId } from "./message-cache";
import type { BetaMessage, Capabilities } from "./types";

export const PIN_DURATION_24H = 86_400;
export const PIN_DURATION_7D = 604_800;
export const PIN_DURATION_30D = 2_592_000;

export type PinDurationSeconds =
  | typeof PIN_DURATION_24H
  | typeof PIN_DURATION_7D
  | typeof PIN_DURATION_30D;

export const DEFAULT_PIN_DURATION_SECONDS: PinDurationSeconds = PIN_DURATION_7D;

export const PIN_DURATION_OPTIONS: readonly {
  id: "24h" | "7d" | "30d";
  seconds: PinDurationSeconds;
  labelKey: TranslationKey;
}[] = [
  {
    id: "24h",
    seconds: PIN_DURATION_24H,
    labelKey: "chat.pinDuration24h",
  },
  {
    id: "7d",
    seconds: PIN_DURATION_7D,
    labelKey: "chat.pinDuration7d",
  },
  {
    id: "30d",
    seconds: PIN_DURATION_30D,
    labelKey: "chat.pinDuration30d",
  },
];

export const MAX_PINNED_MESSAGES = 3;
const MAX_PIN_SNIPPET = 120;

function pinTime(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Whether a pin timestamp is still live (`null`/absent means no expiry). */
export function isPinActive(
  pinnedUntil: string | null | undefined,
  now: number = Date.now(),
): boolean {
  if (pinnedUntil === null || pinnedUntil === undefined || pinnedUntil === "") {
    return true;
  }
  const until = Date.parse(pinnedUntil);
  // A malformed expiry is not evidence the pin is dead; let the server settle it.
  if (!Number.isFinite(until)) return true;
  return until > now;
}

/** Active pinned state on a message row, with the same expiry filter. */
export function isMessagePinned(
  message:
    | (Pick<BetaMessage, "pinned_at" | "pinned_until"> & {
        deleted?: boolean;
      })
    | null
    | undefined,
  now: number = Date.now(),
): boolean {
  if (!message?.pinned_at || message.deleted) return false;
  return isPinActive(message.pinned_until, now);
}

type PinEligibilityTarget = Pick<
  BetaMessage,
  "id" | "kind" | "deleted" | "status"
>;

/**
 * Whether the action sheet may offer Pin/Unpin for this message.
 *
 * Mirrors the server's checks that the client can see: only sources with the
 * `pin` capability, never deleted/system messages, never a local optimistic or
 * failed row that has no delivered network id yet. Incoming and outgoing
 * messages are both eligible; the bridge rejects a non-admin group member with
 * a 403 that surfaces as friendly copy.
 */
export function canPinMessage(
  capabilities: Capabilities | null | undefined,
  message: PinEligibilityTarget | null | undefined,
): boolean {
  if (!supports(capabilities, "pin") || !message) return false;
  if (message.deleted) return false;
  if (message.kind === "system") return false;
  if (message.status === "failed") return false;
  if (isOptimisticId(message.id)) return false;
  return true;
}

/** Active pins in display order: newest pin first, at most three. */
export function activePins(
  pins: readonly PinnedMessageSummary[] | null | undefined,
  now: number = Date.now(),
): PinnedMessageSummary[] {
  if (!Array.isArray(pins)) return [];
  return pins
    .filter(
      (pin) =>
        Boolean(pin) &&
        typeof pin.id === "string" &&
        pin.id !== "" &&
        isPinActive(pin.pinned_until, now),
    )
    .slice()
    .sort((left, right) => {
      const delta = pinTime(right.pinned_at) - pinTime(left.pinned_at);
      if (delta !== 0) return delta;
      return right.id.localeCompare(left.id);
    })
    .slice(0, MAX_PINNED_MESSAGES);
}

/** Cycle the banner index across the active pins, wrapping at both ends. */
export function stepPinIndex(
  current: number,
  count: number,
  delta: number,
): number {
  if (!Number.isFinite(count) || count <= 0) return 0;
  if (!Number.isFinite(delta) || delta === 0) {
    const safe = Number.isFinite(current) ? Math.trunc(current) : 0;
    return Math.max(0, Math.min(safe, count - 1));
  }
  const base = Number.isFinite(current) ? Math.trunc(current) : 0;
  const step = Math.trunc(delta);
  return (((base + step) % count) + count) % count;
}

/** Clamp a remembered banner index after pins disappear or expire. */
export function clampPinIndex(current: number, count: number): number {
  if (!Number.isFinite(count) || count <= 0) return 0;
  const safe = Number.isFinite(current) ? Math.trunc(current) : 0;
  return Math.max(0, Math.min(safe, count - 1));
}

export interface PinAuthorContext {
  /** The chat's own title; in a group it is never a person's name. */
  chatTitle: string;
  direct: boolean;
  /** The signed-in user's local id, so their own pins read "You". */
  selfId?: string | null;
  names?: ReadonlyMap<string, string>;
  phones?: ReadonlyMap<string, string>;
}

/** Resolve who wrote the pinned message, with an honest unknown fallback. */
export function pinAuthorName(
  pin: Pick<PinnedMessageSummary, "sender_id" | "sender_name">,
  context: PinAuthorContext,
): string {
  const senderId = pin.sender_id?.trim() ?? "";
  const selfId = context.selfId?.trim() ?? "";
  if (senderId !== "" && selfId !== "" && senderId === selfId) {
    return translateCurrent("chat.you");
  }
  const known = senderId !== ""
    ? validDisplayName(lookupIdentityMap(context.names, senderId))
    : null;
  if (known !== null) return known;
  const stored = validDisplayName(pin.sender_name) ?? "";
  if (stored !== "" && (context.direct || stored !== context.chatTitle.trim())) {
    return stored;
  }
  const phone = senderId !== ""
    ? validPhoneNumber(lookupIdentityMap(context.phones, senderId))
    : null;
  if (phone !== null) return phone;
  if (context.direct) {
    const title = validDisplayName(context.chatTitle);
    if (title !== null) return title;
  }
  return translateCurrent("beta.unknownMember");
}

/** One-line banner copy: the server snippet, or a neutral fallback. */
export function pinSnippet(
  pin: Pick<PinnedMessageSummary, "snippet"> | null | undefined,
): string {
  const snippet = pin?.snippet?.trim() ?? "";
  return snippet !== "" ? snippet : translateCurrent("format.messageFallback");
}

function truncateSnippet(value: string): string | null {
  const trimmed = value.replace(/\s+/g, " ").trim();
  if (trimmed === "") return null;
  if (trimmed.length <= MAX_PIN_SNIPPET) return trimmed;
  return `${trimmed.slice(0, MAX_PIN_SNIPPET)}…`;
}

/** Build the chat-summary row the server would send for a pinned message. */
export function pinnedSummaryForMessage(
  message: BetaMessage,
  now: number = Date.now(),
): PinnedMessageSummary {
  const senderId = message.sender_id?.trim() ?? "";
  const senderName = message.sender_name?.trim() ?? "";
  return {
    id: message.id,
    sender_id: senderId !== "" ? senderId : null,
    sender_name: senderName !== "" ? senderName : null,
    snippet: truncateSnippet(messageSnippet(message)),
    kind: message.kind,
    pinned_at: message.pinned_at ?? new Date(now).toISOString(),
    pinned_until: message.pinned_until ?? null,
    pinned_by: message.pinned_by ?? null,
  };
}

function comparePinned(a: PinnedMessageSummary, b: PinnedMessageSummary): number {
  const delta = pinTime(b.pinned_at) - pinTime(a.pinned_at);
  if (delta !== 0) return delta;
  return b.id.localeCompare(a.id);
}

/** Insert/replace one active summary, keeping newest-first and the 3-pin cap. */
export function upsertPinnedSummary(
  pins: readonly PinnedMessageSummary[] | null | undefined,
  summary: PinnedMessageSummary,
  now: number = Date.now(),
): PinnedMessageSummary[] {
  const rest = (Array.isArray(pins) ? pins : []).filter(
    (pin) =>
      pin.id !== summary.id &&
      isPinActive(pin.pinned_until, now),
  );
  if (!isPinActive(summary.pinned_until, now)) return rest;
  return [summary, ...rest]
    .sort(comparePinned)
    .slice(0, MAX_PINNED_MESSAGES);
}

/** Remove one pin from the summary list. */
export function removePinnedSummary(
  pins: readonly PinnedMessageSummary[] | null | undefined,
  messageId: string,
): PinnedMessageSummary[] {
  return (Array.isArray(pins) ? pins : []).filter(
    (pin) => pin.id !== messageId,
  );
}

function sameSummary(
  left: PinnedMessageSummary,
  right: PinnedMessageSummary,
): boolean {
  return (
    left.id === right.id &&
    left.sender_id === right.sender_id &&
    left.sender_name === right.sender_name &&
    left.snippet === right.snippet &&
    left.kind === right.kind &&
    left.pinned_at === right.pinned_at &&
    left.pinned_until === right.pinned_until &&
    left.pinned_by === right.pinned_by
  );
}

/**
 * Apply a `message.updated` pin change to the chat's summary list.
 * Returns the original `pins` reference when nothing changed.
 */
export function pinsAfterMessageUpdate(
  pins: readonly PinnedMessageSummary[] | null | undefined,
  message: BetaMessage,
  now: number = Date.now(),
): readonly PinnedMessageSummary[] | null | undefined {
  const current = Array.isArray(pins) ? pins : [];
  if (message.deleted) {
    if (!current.some((pin) => pin.id === message.id)) return pins;
    return removePinnedSummary(current, message.id);
  }
  if (isMessagePinned(message, now)) {
    const summary = pinnedSummaryForMessage(message, now);
    const existing = current.find((pin) => pin.id === message.id);
    if (existing && sameSummary(existing, summary)) return pins;
    return upsertPinnedSummary(current, summary, now);
  }
  if (!current.some((pin) => pin.id === message.id)) return pins;
  return removePinnedSummary(current, message.id);
}

export type PinErrorFallback = "chat.pinFailed" | "chat.pinUnpinFailed";

/**
 * Copy for a refused pin/unpin. Server error codes map to short honest lines;
 * app-raised Errors (offline notice) keep their own copy.
 */
export function pinErrorMessage(
  cause: unknown,
  fallback: PinErrorFallback = "chat.pinFailed",
): string {
  if (isApiError(cause)) {
    if (cause.status === 0) {
      return cause.code === "timeout"
        ? translateCurrent("err.timeout")
        : translateCurrent("err.unreachable");
    }
    switch (cause.code) {
      case "pin_limit":
        return translateCurrent("chat.pinLimit");
      case "forbidden":
      case "pin_failed":
        return translateCurrent("chat.pinForbidden");
      case "unsupported_capability":
        return translateCurrent("chat.pinUnsupported");
      case "bad_request":
        return translateCurrent("chat.pinBadRequest");
      default:
        break;
    }
    switch (cause.status) {
      case 401:
        return translateCurrent("err.sessionEnded");
      case 403:
        return translateCurrent("chat.pinForbidden");
      case 404:
        return translateCurrent("chat.pinGone");
      case 409:
        return translateCurrent("err.conflict");
      case 410:
        return translateCurrent("chat.pinGone");
      case 422:
        return translateCurrent("chat.pinUnsupported");
      case 423:
        return translateCurrent("err.vaultLocked");
      case 502:
        return translateCurrent("err.bridgeUnavailable");
      default:
        return translateCurrent(fallback);
    }
  }
  if (cause instanceof Error) {
    const message = cause.message.trim();
    if (message !== "") return message;
  }
  return translateCurrent(fallback);
}
