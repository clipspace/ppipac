import type { ChatKind, MuteResult, NotificationLevel } from "@ppipac/contracts";

import type { Chat, Message } from "@ppipac/contracts";
import type { TranslationKey } from "@/lib/i18n/locales";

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

type NotificationChatLike = {
  kind?: ChatKind | null;
  notification_level?: Chat["notification_level"];
  muted?: boolean;
  muted_until?: string | null;
  snoozed_until?: string | null;
};

export function isNotificationLevel(value: unknown): value is NotificationLevel {
  return value === "all" || value === "mentions" || value === "none";
}

/** Stored level, falling back to the effective mute boolean for old servers. */
export function notificationLevelOf(
  chat: Pick<NotificationChatLike, "notification_level" | "muted">,
): NotificationLevel {
  if (isNotificationLevel(chat.notification_level)) {
    return chat.notification_level;
  }
  return chat.muted ? "none" : "all";
}

/**
 * Effective level, mirroring the server: `none` is always muted, `mentions`
 * is authoritative, and `all` becomes `none` while muted or `muted_until` is
 * in the future.
 */
export function effectiveNotificationLevel(
  chat: Pick<NotificationChatLike, "notification_level" | "muted" | "muted_until">,
  now = Date.now(),
): NotificationLevel {
  const level = notificationLevelOf(chat);
  if (level === "mentions") return "mentions";
  const until = chat.muted_until ? Date.parse(chat.muted_until) : Number.NaN;
  if (level === "none") {
    // Mirror the server: a local `none` (`muted=true`) is indefinite, while a
    // platform-derived `none` (`muted=false` plus `muted_until`) expires back
    // to `all` even before a sync rewrites the row. A stored `none` without a
    // deadline remains an explicit local choice for older rows.
    if (!chat.muted && Number.isFinite(until) && until <= now) return "all";
    return "none";
  }
  if (chat.muted) return "none";
  if (Number.isFinite(until) && until > now) return "none";
  return "all";
}

/** Optimistic local copy after choosing a level. */
export function withNotificationLevel<C extends NotificationChatLike>(
  chat: C,
  level: NotificationLevel,
): C {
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

export interface MuteResultNotice {
  key: TranslationKey;
  mode?: NotificationLevel;
}

export interface ResolvedNotificationLevelResponse {
  updated: Chat;
  notice: MuteResultNotice | null;
}

/**
 * Reconcile the PATCH response with the optimistic chat. Older servers omit
 * `notification_level` and apply only the legacy `muted` boolean; when the
 * user asked for `mentions` that silent downgrade must revert the cache to
 * `all` and show an honest hint instead of pretending mentions stuck.
 */
export function resolveNotificationLevelResponse(
  requested: NotificationLevel,
  response: Chat & { mute_result?: MuteResult | null },
): ResolvedNotificationLevelResponse {
  const { mute_result, ...chatFields } = response;
  const base = chatFields as Chat;
  const hasStoredLevel = isNotificationLevel(response.notification_level);
  let updated: Chat = hasStoredLevel
    ? base
    : { ...base, notification_level: response.muted ? "none" : "all" };
  let notice = planMuteResultNotice(requested, mute_result ?? null);
  if (requested === "mentions" && !hasStoredLevel && !mute_result) {
    updated = { ...updated, notification_level: "all", muted: false };
    notice = { key: "notifications.hint.mentionsOnlyLocal" };
  }
  return { updated, notice };
}

/** Honest, localized notice for the PATCH response's `mute_result`. */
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

/**
 * Legacy-compatible PATCH body. New servers prefer `notification_level`;
 * old servers ignore it and apply the matching `muted` boolean.
 */
export function chatNotificationPatch(level: NotificationLevel): {
  notification_level: NotificationLevel;
  muted: boolean;
} {
  return { notification_level: level, muted: level === "none" };
}

export interface SelfMentionIdentity {
  username?: string | null;
  names?: ReadonlyArray<string | null | undefined> | null;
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

function isBlockedAfter(text: string, afterIndex: number): boolean {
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

export type InAppNotifyMessage = {
  direction: Message["direction"];
  text?: string | null;
  mentions?: Message["mentions"];
  raw_metadata?: Message["raw_metadata"];
  poll?: { question?: string | null; options?: Array<{ text?: string | null }> } | null;
};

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

function messageMentionsSelfWithIndex(
  index: IdentityIndex,
  message: InAppNotifyMessage,
): boolean {
  const raw = message.raw_metadata as { mention_all?: unknown } | null | undefined;
  if (raw && typeof raw === "object" && raw.mention_all === true) return true;
  for (const mention of message.mentions ?? []) {
    if (mentionRefIsSelf(index, mention)) return true;
  }
  const tokens = [...index.tokens, ...index.names];
  for (const text of mentionTextParts(message)) {
    const lower = text.toLowerCase();
    if (containsMentionAllLower(lower)) return true;
    for (const token of tokens) {
      if (containsAtToken(lower, token)) return true;
    }
  }
  return false;
}

/**
 * Shared self-mention check for messages: direct chats are handled by the
 * caller, while this covers structured mention refs, bridge `mention_all`,
 * provider group-wide tokens and boundary-safe `@self` text/poll matches.
 */
export function messageMentionsSelf(
  identity: SelfMentionIdentity | null | undefined,
  message: InAppNotifyMessage | null | undefined,
): boolean {
  if (!message) return false;
  return messageMentionsSelfWithIndex(buildIdentity(identity), message);
}

/**
 * Whether an incoming message should raise the in-app notice/sound. Mirrors
 * the server push gate: snoozed chats stay quiet, `none` suppresses
 * everything, `all` allows everything, and `mentions` allows direct chats or
 * a self mention / provider group mention (`@all`, `@everyone`, `@here`,
 * `@channel`) / a bridge mention of the signed-in user.
 */
export function shouldNotifyInApp(
  chat: NotificationChatLike | null | undefined,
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
  return messageMentionsSelfWithIndex(buildIdentity(identity), message);
}
