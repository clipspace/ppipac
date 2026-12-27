/**
 * Per-chat notification levels: effective level, optimistic updates, honest
 * bridge-propagation feedback and the in-app notice gate.
 *
 * The server owns the stored `notification_level` and gates pushes itself.
 * This module mirrors the rules on the client so the foreground banner does
 * not reveal a muted chat or ignore a mentions-only chat, and so both entry
 * points can share the same picker decisions.
 */

import type { MuteResult, NotificationLevel } from "@ppipac/contracts";

import type { TranslationKey } from "./i18n/locales";
import type { BetaChat, BetaMessage } from "./types";

/** Levels in the order the picker shows them (most to least noisy). */
export const NOTIFICATION_LEVELS: readonly NotificationLevel[] = [
  "all",
  "mentions",
  "none",
];

const MENTION_ALL_TOKENS: ReadonlySet<string> = new Set([
  "all",
  "everyone",
  "here",
  "channel",
]);

const DIGITS = /^[0-9]+$/;
const DIGITS_ANYWHERE = /[0-9]/;

export function isNotificationLevel(value: unknown): value is NotificationLevel {
  return value === "all" || value === "mentions" || value === "none";
}

/**
 * The level stored on the chat. Older servers omit `notification_level`, so
 * fall back to the effective mute boolean they do send.
 */
export function notificationLevelOf(
  chat: Pick<BetaChat, "notification_level" | "muted">,
): NotificationLevel {
  if (isNotificationLevel(chat.notification_level)) {
    return chat.notification_level;
  }
  return chat.muted ? "none" : "all";
}

/**
 * The level the user actually experiences, mirroring
 * `Chat::effective_notification_level_at` on the server:
 *
 * - `none` is always a full mute;
 * - `mentions` is authoritative and never narrowed by a network mute;
 * - `all` becomes `none` while `muted` is true or `muted_until` is in the
 *   future.
 */
export function effectiveNotificationLevel(
  chat: Pick<BetaChat, "notification_level" | "muted" | "muted_until">,
  now = Date.now(),
): NotificationLevel {
  const level = notificationLevelOf(chat);
  if (level === "mentions") return "mentions";
  if (level === "none") return "none";
  if (chat.muted) return "none";
  const until = chat.muted_until ? Date.parse(chat.muted_until) : Number.NaN;
  if (Number.isFinite(until) && until > now) return "none";
  return "all";
}

/**
 * Optimistic local copy after choosing a level. `all` clears a network mute
 * (the server does the same); `mentions` keeps unread/previews visible.
 */
export function withNotificationLevel(
  chat: BetaChat,
  level: NotificationLevel,
): BetaChat {
  return {
    ...chat,
    notification_level: level,
    muted: level === "none",
    muted_until: level === "all" ? null : (chat.muted_until ?? null),
  };
}

export function notificationLevelLabelKey(
  level: NotificationLevel,
): TranslationKey {
  switch (level) {
    case "all":
      return "notifications.levelAll";
    case "mentions":
      return "notifications.levelMentions";
    case "none":
      return "notifications.levelNone";
  }
}

export function notificationLevelHintKey(
  level: NotificationLevel,
): TranslationKey {
  switch (level) {
    case "all":
      return "notifications.levelAllHint";
    case "mentions":
      return "notifications.levelMentionsHint";
    case "none":
      return "notifications.levelNoneHint";
  }
}

/** A localized hint descriptor; the UI interpolates `mode` when present. */
export interface MuteResultNotice {
  key: TranslationKey;
  mode?: NotificationLevel;
}

/**
 * Turn the PATCH response's `mute_result` into an honest, non-spammy hint.
 *
 * - `null` (no bridge involved) and `unsupported_source` (local/SMS/etc.) are
 *   expected local-only changes: no toast.
 * - `applied === false` with a specific reason maps to a clear sentence; an
 *   unknown bridge reason falls back to a generic one.
 * - `applied === true` but a different `platform_mode` explains what the
 *   platform actually applied.
 */
export function planMuteResultNotice(
  requested: NotificationLevel,
  result: MuteResult | null | undefined,
): MuteResultNotice | null {
  if (!result) return null;
  const reason = result.reason?.trim() || null;
  if (!result.applied) {
    if (reason === "unsupported_source") return null;
    switch (reason) {
      case "mentions_only_unsupported":
        return { key: "notifications.hint.mentionsOnlyLocal" };
      case "duration_unsupported":
        return { key: "notifications.hint.durationUnsupported" };
      case "unsupported_bot_api":
        return { key: "notifications.hint.unsupportedBotApi" };
      case "unsupported_api":
        return { key: "notifications.hint.unsupportedApi" };
      case "bridge_error":
        return { key: "notifications.hint.bridgeError" };
      default:
        return { key: "notifications.hint.generic" };
    }
  }
  const applied = result.platform_mode;
  if (applied && applied !== requested) {
    return { key: "notifications.hint.platformDiffers", mode: applied };
  }
  return null;
}

export interface SelfMentionIdentity {
  username?: string | null;
  /** Extra display names, e.g. the bridge account's display_name. */
  names?: ReadonlyArray<string | null | undefined> | null;
  /** Own network ids / phone numbers / JIDs. */
  ids?: ReadonlyArray<string | null | undefined> | null;
}

interface IdentityIndex {
  tokens: Set<string>;
  names: Set<string>;
  digits: Set<string>;
}

function mentionTokenBase(value: string): string {
  const body = value.startsWith("@") ? value.slice(1) : value;
  return body.split(/[@:]/)[0] ?? "";
}

function digitsOf(value: string): string {
  return value.replace(/[^0-9]/g, "");
}

function phoneDigits(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const bare = trimmed.replace(/^\+/, "");
  if (DIGITS.test(bare) && bare.length >= 7) return bare;
  // Only phone-shaped strings yield a phone identity; do not mine digits out
  // of an arbitrary username or JID.
  if (/^[+0-9\s().-]+$/.test(trimmed)) {
    const digits = digitsOf(trimmed);
    return digits.length >= 7 ? digits : null;
  }
  return null;
}

function buildIdentity(identity?: SelfMentionIdentity | null): IdentityIndex {
  const tokens = new Set<string>();
  const names = new Set<string>();
  const digits = new Set<string>();
  const addIdentifier = (raw: string | null | undefined) => {
    const trimmed = raw?.trim() ?? "";
    if (!trimmed) return;
    const bare = trimmed.replace(/^@/, "").trim();
    for (const value of [trimmed, bare]) {
      const lower = value.toLowerCase();
      if (lower) tokens.add(lower);
      const base = mentionTokenBase(value).toLowerCase();
      if (base) tokens.add(base);
    }
    const phone = phoneDigits(trimmed);
    if (phone) {
      digits.add(phone);
      tokens.add(phone);
    }
  };
  const addName = (raw: string | null | undefined) => {
    const name = (raw ?? "").trim().replace(/^@/, "").trim().toLowerCase();
    if (name) names.add(name);
  };

  addIdentifier(identity?.username);
  addName(identity?.username);
  for (const id of identity?.ids ?? []) addIdentifier(id);
  for (const name of identity?.names ?? []) addName(name);
  return { tokens, names, digits };
}

function isBlockedBefore(ch: string | undefined): boolean {
  if (!ch) return false;
  return /\p{L}|\p{N}/u.test(ch) || /[@._+\-/\\]/.test(ch);
}

function isAlphaNumeric(ch: string): boolean {
  return /\p{L}|\p{N}/u.test(ch);
}

function codePointBefore(text: string, index: number): string | undefined {
  if (index <= 0) return undefined;
  const low = text.charCodeAt(index - 1);
  if (low >= 0xdc00 && low <= 0xdfff && index >= 2) {
    const high = text.charCodeAt(index - 2);
    if (high >= 0xd800 && high <= 0xdbff) return text.slice(index - 2, index);
  }
  return text[index - 1];
}

function codePointAt(
  text: string,
  index: number,
): { ch: string; length: number } | undefined {
  if (index >= text.length) return undefined;
  const first = text.charCodeAt(index);
  if (first >= 0xd800 && first <= 0xdbff && index + 1 < text.length) {
    const second = text.charCodeAt(index + 1);
    if (second >= 0xdc00 && second <= 0xdfff) {
      return { ch: text.slice(index, index + 2), length: 2 };
    }
  }
  return { ch: text.charAt(index), length: 1 };
}

/**
 * Whether the character after a mention token continues it. Mirrors
 * `mentions::contains_at_token` on the server: a trailing letter/digit, `_`,
 * `-` or `+` continues the token (`@alice-bot`, `@alice+1`); a dot only ends
 * it when it is sentence punctuation, not the start of a domain-like handle
 * (`@alice.com`).
 */
function isBlockedAfter(
  text: string,
  afterIndex: number,
): boolean {
  const after = codePointAt(text, afterIndex);
  if (!after) return false;
  if (
    isAlphaNumeric(after.ch) ||
    after.ch === "_" ||
    after.ch === "-" ||
    after.ch === "+"
  ) {
    return true;
  }
  if (after.ch === ".") {
    const next = codePointAt(text, afterIndex + after.length);
    return (
      next !== undefined &&
      (isAlphaNumeric(next.ch) || next.ch === "_" || next.ch === "-")
    );
  }
  return false;
}

/**
 * Standalone `@token` anywhere in already-lowercased text. Boundary rules
 * mirror `mentions::contains_at_token` and the server's self-mention gate.
 */
function containsAtToken(textLower: string, tokenLower: string): boolean {
  if (!tokenLower) return false;
  const needle = `@${tokenLower}`;
  let from = 0;
  while (from <= textLower.length) {
    const at = textLower.indexOf(needle, from);
    if (at < 0) return false;
    if (
      !isBlockedBefore(codePointBefore(textLower, at)) &&
      !isBlockedAfter(textLower, at + needle.length)
    ) {
      return true;
    }
    from = at + needle.length;
  }
  return false;
}

/**
 * Mirrors the server's `contains_mention_all_lower`: provider group-wide
 * mentions are matched case-insensitively in already-lowercased text with the
 * same token boundaries as self mentions.
 */
function containsMentionAllLower(textLower: string): boolean {
  for (const token of MENTION_ALL_TOKENS) {
    if (containsAtToken(textLower, token)) return true;
  }
  return false;
}

function mentionRefIsSelf(
  index: IdentityIndex,
  mention: { token?: string | null; name?: string | null },
): boolean {
  const token = (mention.token ?? "").trim().replace(/^@/, "");
  const tokenLower = token.toLowerCase();
  if (!tokenLower) return false;
  if (MENTION_ALL_TOKENS.has(tokenLower)) return true;
  if (index.tokens.has(tokenLower)) return true;
  const tokenBase = mentionTokenBase(token).toLowerCase();
  if (tokenBase && index.tokens.has(tokenBase)) return true;
  if (
    /^[+0-9\s().-]+$/.test(token) &&
    DIGITS_ANYWHERE.test(token) &&
    index.digits.has(digitsOf(token))
  ) {
    return true;
  }
  const name = (mention.name ?? "").trim().replace(/^@/, "").trim().toLowerCase();
  if (name && (index.names.has(name) || index.tokens.has(name))) return true;
  return false;
}

function mentionTextParts(message: InAppNotifyMessage): string[] {
  const parts: string[] = [];
  if (typeof message.text === "string" && message.text.trim() !== "") {
    parts.push(message.text);
  }
  const poll = message.poll;
  if (poll) {
    let pollText = poll.question ?? "";
    for (const option of poll.options ?? []) {
      pollText += ` ${option.text ?? ""}`;
    }
    parts.push(pollText);
  }
  return parts;
}

function messageMentionsSelf(
  index: IdentityIndex,
  message: InAppNotifyMessage,
): boolean {
  const raw = message.raw_metadata as { mention_all?: unknown } | null | undefined;
  if (raw && typeof raw === "object" && raw.mention_all === true) return true;

  const parts = mentionTextParts(message);
  for (const mention of message.mentions ?? []) {
    if (mentionRefIsSelf(index, mention)) return true;
  }

  const tokens = [...index.tokens, ...index.names];
  for (const text of parts) {
    const lower = text.toLowerCase();
    if (containsMentionAllLower(lower)) return true;
    for (const token of tokens) {
      if (containsAtToken(lower, token)) return true;
    }
  }
  return false;
}

type InAppNotifyMessage = Pick<
  BetaMessage,
  "direction" | "text" | "poll" | "mentions" | "raw_metadata"
>;

type InAppNotifyChat = Pick<
  BetaChat,
  "kind" | "notification_level" | "muted" | "muted_until" | "snoozed_until"
>;

/**
 * Legacy-compatible PATCH body for a notification level. New servers give the
 * explicit `notification_level` precedence and ignore the legacy `muted`
 * boolean; old servers ignore `notification_level` and at least apply
 * `muted: true` (none) / `muted: false` (all, and mentions downgrading to all
 * on a server that cannot store mentions).
 */
export function chatNotificationPatch(level: NotificationLevel): {
  notification_level: NotificationLevel;
  muted: boolean;
} {
  return { notification_level: level, muted: level === "none" };
}

/**
 * Whether an incoming message should raise the in-app foreground notice.
 * Mirrors the server's push gate: snoozed chats stay quiet, `none` suppresses
 * everything, `all` allows everything, and `mentions` allows direct chats or
 * a self mention / provider group mention (`@all`, `@everyone`, `@here`,
 * `@channel`) / a bridge mention of the signed-in user. Outgoing echoes never
 * notify.
 */
export function shouldNotifyInApp(
  chat: InAppNotifyChat | null | undefined,
  message: InAppNotifyMessage | null | undefined,
  identity?: SelfMentionIdentity | null,
  now = Date.now(),
): boolean {
  if (!chat || !message) return false;
  if (message.direction !== "incoming") return false;
  const snoozedUntil = chat.snoozed_until
    ? Date.parse(chat.snoozed_until)
    : Number.NaN;
  if (Number.isFinite(snoozedUntil) && snoozedUntil > now) return false;
  const level = effectiveNotificationLevel(chat, now);
  if (level === "none") return false;
  if (level === "all") return true;
  if (chat.kind === "direct") return true;
  return messageMentionsSelf(buildIdentity(identity), message);
}
