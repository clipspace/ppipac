/**
 * System/activity rows are timeline dividers, not chat bubbles. Bridges used to
 * emit a generic "Chat updated." fallback for an Instagram action_log item with
 * no description; older rows with that text can still be cached or stored, so
 * the client hides the placeholder at render time instead of deleting data.
 *
 * Meaningful rows with structured activity metadata get localized copy and an
 * icon; unknown but real system text stays as a sanitized single-line notice.
 */

import type { TranslationKey, TranslationParams } from "./i18n/locales";

export type SystemTranslate = (
  key: TranslationKey,
  params?: TranslationParams,
) => string;

export type SystemNoticeIcon =
  | "users"
  | "edit"
  | "image"
  | "clock"
  | "pin"
  | "sliders"
  | "chat"
  | "phone";

export type SystemActivityKind =
  | "memberJoined"
  | "memberAdded"
  | "memberLeft"
  | "titleChanged"
  | "photoChanged"
  | "disappearingChanged"
  | "pinnedMessage"
  | "themeChanged"
  | "nicknameChanged"
  | "created"
  | "call";

export interface SystemMessageLike {
  kind?: string | null;
  text?: string | null;
  sender_id?: string | null;
  sender_name?: string | null;
  view_once?: boolean | null;
  raw_metadata?: Record<string, unknown> | null;
}

export interface SystemResolveOptions {
  /** Participant id -> display name, for bridge activity_{actor,target}_ids. */
  names?: ReadonlyMap<string, string>;
}

export interface ResolvedSystemMessage {
  /** True: draw nothing (no divider, no spacing, no day separator anchor). */
  hidden: boolean;
  text: string;
  icon: SystemNoticeIcon | null;
  activity: SystemActivityKind | null;
}

const MAX_SYSTEM_TEXT = 200;
const MAX_ACTOR_NAME = 80;

const GENERIC_SYSTEM_PLACEHOLDERS = new Set([
  "chat updated",
  "chat update",
  "chat has been updated",
  "chat was updated",
  "conversation updated",
  "conversation has been updated",
  "updated",
  "notice",
  "system notice",
  "chat notice",
  "system message",
  "unsupported snapchat message",
  "snapchat status update",
  "object object",
]);

const WHATSAPP_WAITING_TEXTS = new Set([
  "waiting for this message. this may take a while. learn more.",
  "waiting for this message. this may take a while.",
]);

const TECHNICAL_NOISE =
  /^(typeerror|referenceerror|syntaxerror|rangeerror|error|exception|unhandled(rejection)?|stack trace)\s*:/i;

/** Single-line, bounded system text; never render raw control characters. */
export function sanitizeSystemText(text: string): string {
  const collapsed = text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(collapsed);
  if (chars.length <= MAX_SYSTEM_TEXT) return collapsed;
  return `${chars.slice(0, MAX_SYSTEM_TEXT - 1).join("").trimEnd()}…`;
}

function normalisePlaceholder(text: string): string {
  return sanitizeSystemText(text)
    .toLowerCase()
    .replace(/^[\s[\](){}<>"'_*~-]+/u, "")
    .replace(/[\s[\](){}<>"'_*~.,!?;:…-]+$/u, "");
}

export function isGenericSystemPlaceholder(
  text: string | null | undefined,
): boolean {
  if (typeof text !== "string") return false;
  const clean = sanitizeSystemText(text);
  if (clean === "") return false;
  return GENERIC_SYSTEM_PLACEHOLDERS.has(normalisePlaceholder(clean));
}

/** Emoji-only rows old bridges stored as system notices (reaction copies). */
export function isReactionOnlySystemText(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed === "") return false;
  const points = Array.from(trimmed);
  if (points.length > 8) return false;
  let hasEmoji = false;
  for (const character of points) {
    const point = character.codePointAt(0) ?? 0;
    const emoji =
      (point >= 0x1f000 && point <= 0x1faff) ||
      (point >= 0x2600 && point <= 0x27bf) ||
      (point >= 0x2b00 && point <= 0x2bff) ||
      point === 0x2764 ||
      point === 0x00a9 ||
      point === 0x00ae;
    const joiner =
      point === 0xfe0f ||
      point === 0xfe0e ||
      point === 0x200d ||
      point === 0x20e3 ||
      (point >= 0x1f3fb && point <= 0x1f3ff) ||
      (point >= 0xe0020 && point <= 0xe007f);
    if (emoji) {
      hasEmoji = true;
    } else if (!joiner) {
      return false;
    }
  }
  return hasEmoji;
}

const TECHNICAL_PATH =
  /(?:^|\s)(?:[A-Za-z]:\\[^\s]+|\/(?:home|users|var|tmp|usr|opt|etc|srv|root|app|data)\/[^\s]+)/i;

function isTechnicalSystemNoise(text: string): boolean {
  const clean = sanitizeSystemText(text);
  return (
    TECHNICAL_NOISE.test(clean) ||
    /\bat\s+\S+\s*\(.*:\d+:\d+\)/.test(clean) ||
    TECHNICAL_PATH.test(clean) ||
    clean === "[object Object]"
  );
}

function isWhatsAppWaitingText(text: string): boolean {
  return WHATSAPP_WAITING_TEXTS.has(sanitizeSystemText(text).toLowerCase());
}

const ACTIVITY_ALIASES: Record<string, SystemActivityKind> = {
  member_joined: "memberJoined",
  memberjoined: "memberJoined",
  group_member_joined: "memberJoined",
  participant_joined: "memberJoined",
  user_joined: "memberJoined",
  joined: "memberJoined",
  join: "memberJoined",
  joined_group: "memberJoined",
  member_added: "memberAdded",
  participant_added: "memberAdded",
  user_added: "memberAdded",
  added: "memberAdded",
  add: "memberAdded",
  invite_accepted: "memberJoined",

  member_left: "memberLeft",
  memberleft: "memberLeft",
  group_member_left: "memberLeft",
  participant_left: "memberLeft",
  user_left: "memberLeft",
  left: "memberLeft",
  leave: "memberLeft",
  left_group: "memberLeft",
  member_removed: "memberLeft",
  participant_removed: "memberLeft",
  user_removed: "memberLeft",
  removed: "memberLeft",
  remove: "memberLeft",
  kicked: "memberLeft",
  member_kicked: "memberLeft",

  title_changed: "titleChanged",
  titlechange: "titleChanged",
  subject_changed: "titleChanged",
  subjectchange: "titleChanged",
  chat_title_changed: "titleChanged",
  group_title_changed: "titleChanged",
  group_subject_changed: "titleChanged",
  renamed: "titleChanged",
  rename: "titleChanged",
  chat_renamed: "titleChanged",
  group_renamed: "titleChanged",

  photo_changed: "photoChanged",
  photochanged: "photoChanged",
  avatar_changed: "photoChanged",
  avatar_updated: "photoChanged",
  icon_changed: "photoChanged",
  picture_changed: "photoChanged",
  group_photo_changed: "photoChanged",
  chat_photo_changed: "photoChanged",
  photo_updated: "photoChanged",

  disappearing_changed: "disappearingChanged",
  disappearing_timer_changed: "disappearingChanged",
  disappearing_messages_changed: "disappearingChanged",
  disappearing_messages_timer_changed: "disappearingChanged",
  ephemeral_changed: "disappearingChanged",
  ephemeral_timer_changed: "disappearingChanged",
  timer_changed: "disappearingChanged",
  self_destruct_changed: "disappearingChanged",
  auto_delete_changed: "disappearingChanged",

  pinned_message: "pinnedMessage",
  message_pinned: "pinnedMessage",
  pinned: "pinnedMessage",
  pin: "pinnedMessage",
  pin_message: "pinnedMessage",
  chat_pinned: "pinnedMessage",
  message_pin: "pinnedMessage",

  theme_changed: "themeChanged",
  chat_theme_changed: "themeChanged",
  group_theme_changed: "themeChanged",
  theme_change: "themeChanged",
  theme_updated: "themeChanged",

  nickname_changed: "nicknameChanged",
  nicknamechange: "nicknameChanged",
  chat_nickname_changed: "nicknameChanged",
  group_nickname_changed: "nicknameChanged",
  nickname_change: "nicknameChanged",
  nickname_updated: "nicknameChanged",

  call: "call",
  voice_call: "call",
  video_call: "call",
  call_started: "call",
  call_ended: "call",

  created: "created",
  chat_created: "created",
  group_created: "created",
  thread_created: "created",
  conversation_created: "created",
};

const ACTIVITY_META: Record<
  SystemActivityKind,
  { key: TranslationKey; icon: SystemNoticeIcon }
> = {
  memberJoined: { key: "message.activity.memberJoined", icon: "users" },
  memberLeft: { key: "message.activity.memberLeft", icon: "users" },
  titleChanged: { key: "message.activity.titleChanged", icon: "edit" },
  photoChanged: { key: "message.activity.photoChanged", icon: "image" },
  disappearingChanged: {
    key: "message.activity.disappearingChanged",
    icon: "clock",
  },
  pinnedMessage: { key: "message.activity.pinnedMessage", icon: "pin" },
  themeChanged: { key: "message.activity.themeChanged", icon: "sliders" },
  nicknameChanged: { key: "message.activity.nicknameChanged", icon: "edit" },
  created: { key: "message.activity.created", icon: "chat" },
  memberAdded: { key: "message.activity.memberJoined", icon: "users" },
  call: { key: "message.activity.call", icon: "phone" },
};

const ACTIVITY_TYPE_KEYS = [
  "system_type",
  "systemType",
  "activity_type",
  "activityType",
  "action_type",
  "actionType",
  "system_action",
  "systemAction",
  "event_type",
  "eventType",
  "action",
  "event",
  "activity",
  "subtype",
  "type",
];

const ACTIVITY_RECORD_KEYS = [
  "activity",
  "system",
  "action_log",
  "actionLog",
  "system_event",
  "systemEvent",
];

const ACTOR_KEYS = [
  "actor_name",
  "actorName",
  "actor_display_name",
  "actorUsername",
  "actor_username",
  "member_name",
  "memberName",
  "participant_name",
  "participantName",
  "actor",
  "user_name",
  "userName",
  "sender_name",
  "senderName",
];

const TARGET_KEYS = [
  "target",
  "target_name",
  "targetName",
  "target_display_name",
  "target_displayName",
  "target_username",
  "targetUsername",
  "title",
  "subject",
  "new_title",
  "newTitle",
];

const ACTOR_ID_KEYS = [
  "activity_actor_ids",
  "activity_actor_id",
  "actor_ids",
  "actor_id",
  "actorIds",
  "actorId",
];

const TARGET_ID_KEYS = [
  "activity_target_ids",
  "activity_target_id",
  "target_ids",
  "target_id",
  "targetIds",
  "targetId",
  "user_ids_to_add",
  "added_user_ids",
];

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function textField(
  record: Record<string, unknown> | null,
  keys: readonly string[],
): string | null {
  if (!record) return null;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim() !== "") return value;
  }
  return null;
}

function activityRecords(
  message: SystemMessageLike,
): Record<string, unknown>[] {
  const meta = asRecord(message.raw_metadata);
  if (!meta) return [];
  const records = [meta];
  for (const key of ACTIVITY_RECORD_KEYS) {
    const nested = asRecord(meta[key]);
    if (nested) records.push(nested);
  }
  return records;
}

function normaliseActivityType(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function detectSystemActivity(
  message: SystemMessageLike,
): SystemActivityKind | null {
  for (const record of activityRecords(message)) {
    for (const key of ACTIVITY_TYPE_KEYS) {
      const raw = record[key];
      if (typeof raw !== "string") continue;
      const normalized = normaliseActivityType(raw);
      if (!normalized) continue;
      const mapped = ACTIVITY_ALIASES[normalized];
      if (mapped) return mapped;
    }
  }
  return null;
}

function cleanActorName(value: string | null): string | null {
  if (!value) return null;
  const clean = sanitizeSystemText(value);
  if (clean === "") return null;
  const chars = Array.from(clean);
  if (chars.length <= MAX_ACTOR_NAME) return clean;
  return `${chars.slice(0, MAX_ACTOR_NAME - 1).join("").trimEnd()}…`;
}

function idList(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(idList);
  if (typeof value === "string" && value.trim() !== "") return [value.trim()];
  if (typeof value === "number" && Number.isFinite(value)) {
    return [String(value)];
  }
  return [];
}

function recordIds(
  records: readonly Record<string, unknown>[],
  keys: readonly string[],
): string[] {
  const ids: string[] = [];
  for (const record of records) {
    for (const key of keys) {
      for (const id of idList(record[key])) {
        if (!ids.includes(id)) ids.push(id);
      }
    }
  }
  return ids;
}

function resolvedName(
  ids: readonly string[],
  names: ReadonlyMap<string, string> | undefined,
): string | null {
  if (!names) return null;
  for (const id of ids) {
    const name = cleanActorName(names.get(id) ?? null);
    if (name) return name;
  }
  return null;
}

function nestedNameField(
  record: Record<string, unknown>,
  key: string,
): string | null {
  const value = record[key];
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const nested = asRecord(value);
  return textField(nested, [
    "name",
    "display_name",
    "displayName",
    "username",
    "title",
  ]);
}

function actorFromMessage(
  message: SystemMessageLike,
  records: readonly Record<string, unknown>[],
  names?: ReadonlyMap<string, string>,
): string | null {
  for (const record of records) {
    const direct = cleanActorName(textField(record, ACTOR_KEYS));
    if (direct) return direct;
    const nested = cleanActorName(nestedNameField(record, "actor"));
    if (nested) return nested;
  }
  const actorIds = recordIds(records, ACTOR_ID_KEYS);
  const fromNames = resolvedName(actorIds, names);
  if (fromNames) return fromNames;
  if (actorIds.length > 0) {
    const senderId = message.sender_id?.trim() ?? "";
    if (senderId !== "" && actorIds.includes(senderId)) {
      const sender = cleanActorName(message.sender_name ?? null);
      if (sender) return sender;
    }
    return null;
  }
  return cleanActorName(message.sender_name ?? null);
}

function targetFromMessage(
  records: readonly Record<string, unknown>[],
  names?: ReadonlyMap<string, string>,
): string | null {
  for (const record of records) {
    const direct = cleanActorName(textField(record, TARGET_KEYS));
    if (direct) return direct;
    const nested = cleanActorName(nestedNameField(record, "target"));
    if (nested) return nested;
  }
  return resolvedName(recordIds(records, TARGET_ID_KEYS), names);
}

export function isHiddenSystemMessage(message: SystemMessageLike): boolean {
  if (message.kind !== "system") return false;
  // The unavailable view-once stub is a media card, not a text divider.
  if (message.view_once) return false;
  if (detectSystemActivity(message)) return false;
  const raw = message.text;
  if (typeof raw !== "string") return true;
  const clean = sanitizeSystemText(raw);
  if (clean === "") return true;
  if (isReactionOnlySystemText(clean)) return true;
  if (isGenericSystemPlaceholder(clean)) return true;
  if (isTechnicalSystemNoise(clean)) return true;
  return false;
}

export function resolveSystemMessage(
  message: SystemMessageLike,
  t: SystemTranslate,
  options: SystemResolveOptions = {},
): ResolvedSystemMessage {
  const activity = detectSystemActivity(message);
  if (activity) {
    const records = activityRecords(message);
    const actor =
      actorFromMessage(message, records, options.names) ??
      t("message.activity.unknownActor");
    const target = targetFromMessage(records, options.names);
    if (activity === "memberAdded" && target) {
      return {
        hidden: false,
        text: t("message.activity.memberAdded", { name: actor, target }),
        icon: "users",
        activity,
      };
    }
    if (activity === "memberAdded") {
      return {
        hidden: false,
        text: t("message.activity.memberJoined", { name: actor }),
        icon: "users",
        activity: "memberAdded",
      };
    }
    const meta = ACTIVITY_META[activity];
    return {
      hidden: false,
      text: t(meta.key, { name: actor }),
      icon: meta.icon,
      activity,
    };
  }
  if (isHiddenSystemMessage(message)) {
    return { hidden: true, text: "", icon: null, activity: null };
  }
  const clean = sanitizeSystemText(message.text ?? "");
  if (isWhatsAppWaitingText(clean)) {
    return {
      hidden: false,
      text: t("message.whatsappWaitingNotice"),
      icon: null,
      activity: null,
    };
  }
  return { hidden: false, text: clean, icon: null, activity: null };
}
