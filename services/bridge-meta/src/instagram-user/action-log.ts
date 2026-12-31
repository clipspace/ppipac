type Json = Record<string, unknown>;

export interface InstagramActionLogInfo {
  /** Trimmed, whitespace-collapsed description, or null when absent/blank. */
  text: string | null;
  /** Stable action identifier from the payload, when Instagram provides one. */
  actionId: string | null;
  /** Normalized activity kind for structured metadata. */
  activityType: string;
  actorIds: string[];
  targetIds: string[];
}

const GENERIC_ACTION_LOG_TEXTS = new Set([
  "chat updated",
  "chat update",
  "updated chat",
  "thread updated",
  "conversation updated",
  "chat settings updated",
  "updated",
]);

function asRecord(value: unknown): Json | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : null;
}

function asId(value: unknown): string | null {
  if (typeof value === "string" && value.trim() !== "") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function collectIds(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((entry) => collectIds(entry));
  }
  const scalar = asId(value);
  if (scalar !== null) return [scalar];
  const record = asRecord(value);
  if (record === null) return [];
  for (const key of ["pk", "id", "user_id", "actor_id", "target_id"]) {
    const id = asId(record[key]);
    if (id !== null) return [id];
  }
  return [];
}

function uniqueIds(values: string[]): string[] {
  return [...new Set(values)];
}

/** Trim and collapse whitespace in a candidate action_log description. */
export function normalizeInstagramActionLogText(
  value: unknown,
): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().replace(/\s+/gu, " ");
  return normalized === "" ? null : normalized;
}

/** True for Instagram's generic/no-op "Chat updated." placeholders. */
export function isGenericInstagramActionLogText(text: string): boolean {
  const key = text
    .trim()
    .toLowerCase()
    .replace(/\s+/gu, " ")
    .replace(/[\s.!…:;]+$/u, "");
  return GENERIC_ACTION_LOG_TEXTS.has(key);
}

/** Extract the displayable action_log description, if any. */
export function instagramActionLogText(item: Json): string | null {
  const raw = item["action_log"];
  if (typeof raw === "string") {
    return normalizeInstagramActionLogText(raw);
  }
  const record = asRecord(raw);
  if (record === null) return null;
  for (const key of ["description", "text"]) {
    const normalized = normalizeInstagramActionLogText(record[key]);
    if (normalized !== null) return normalized;
  }
  return null;
}

/** Classify a meaningful Instagram action_log description into an activity kind. */
export function classifyInstagramActionLogActivity(text: string): string {
  const value = text.toLowerCase();
  if (/\bcall\b/u.test(value)) return "call";
  if (
    /\b(created|started|formed)\b.*\b(group|chat)\b/u.test(value) ||
    /\b(group|chat)\b.*\b(created|started|formed)\b/u.test(value)
  ) {
    return "group_created";
  }
  if (/\bjoined\b/u.test(value)) return "member_joined";
  if (/\b(added|invited)\b/u.test(value)) return "member_added";
  if (/\b(left|removed|kicked)\b/u.test(value)) return "member_left";
  if (
    /\b(renamed|title|thread name|group name)\b/u.test(value) ||
    /\b(changed|updated|set)\b.*\b(name|title)\b/u.test(value)
  ) {
    return "title_changed";
  }
  if (
    /\b(photo|picture|avatar|image|profile pic)\b/u.test(value)
  ) {
    return "photo_changed";
  }
  if (/(disappear|vanish|timer|ephemeral)/u.test(value)) {
    return "disappearing_timer_changed";
  }
  if (/\bpin(ned|ning)?\b/u.test(value)) return "pinned";
  if (/\btheme\b/u.test(value)) return "theme_changed";
  if (/\bnickname\b/u.test(value)) return "nickname_changed";
  return "other";
}

export function parseInstagramActionLog(item: Json): InstagramActionLogInfo {
  const record = asRecord(item["action_log"]);
  const text = instagramActionLogText(item);
  const actionId =
    asId(record?.["action_id"]) ??
    asId(record?.["id"]) ??
    asId(record?.["action_log_id"]) ??
    asId(item["action_id"]) ??
    asId(item["client_context"]);
  const actorIds = uniqueIds([
    ...collectIds(record?.["actor_ids"]),
    ...collectIds(record?.["actor_id"]),
    ...collectIds(record?.["actors"]),
  ]);
  const targetIds = uniqueIds([
    ...collectIds(record?.["target_ids"]),
    ...collectIds(record?.["target_id"]),
    ...collectIds(record?.["target_user_ids"]),
    ...collectIds(record?.["user_ids"]),
    ...collectIds(record?.["added_user_ids"]),
    ...collectIds(record?.["removed_user_ids"]),
    ...collectIds(record?.["user_ids_to_add"]),
    ...collectIds(record?.["user_ids_to_remove"]),
  ]);
  return {
    text,
    actionId,
    activityType:
      text === null ? "unknown" : classifyInstagramActionLogActivity(text),
    actorIds,
    targetIds,
  };
}

function timestampKey(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return String(Math.trunc(value));
  }
  if (typeof value === "string" && value.trim() !== "") return value.trim();
  return null;
}

/**
 * Identity for repeated Instagram action_log entries. Dedupes by thread plus
 * action id when present, otherwise by timestamp (falling back to item id),
 * plus the normalized description so identical reconnects/polls stay silent.
 */
export function instagramActionLogDedupeKey(input: {
  threadId: string;
  itemId: string;
  actionId: string | null;
  timestamp: unknown;
  text: string;
}): string {
  const textKey = (normalizeInstagramActionLogText(input.text) ?? "")
    .toLowerCase();
  const ts = timestampKey(input.timestamp);
  const identity =
    input.actionId !== null
      ? `id=${input.actionId}`
      : ts !== null
        ? `ts=${ts}`
        : `item=${input.itemId}`;
  return `instagram:action_log:${input.threadId}:${identity}:${textKey}`;
}
