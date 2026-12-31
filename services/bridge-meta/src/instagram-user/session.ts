//Co-created by ai DeepSeek V4.1 Flash 1017
import { createHash } from "node:crypto";

import {
  IgActionSpamError,
  IgCheckpointError,
  IgLoginRequiredError,
  IgLoginTwoFactorRequiredError,
  IgNetworkError,
  IgResponseError,
  IgUserHasLoggedOutError,
} from "instagram-private-api";

import type { MetaConfig } from "../config.js";
import {
  BadRequestError,
  BridgeError,
  BridgeUnavailableError,
  InvalidRequestError,
  NotFoundError,
  RateLimitedError,
  UnauthorizedError,
  UnsupportedCapabilityError,
  UnsupportedError,
  safeErrorMessage,
} from "../errors.js";
import { SlidingWindowRateLimiter } from "../rate-limit.js";
import { makeEventId, type LoggerLike } from "../events.js";
import { INSTAGRAM_USER_CAPABILITIES } from "../meta/capabilities.js";
import { planInstagramMute } from "../meta/mute.js";
import { downloadIncomingAttachment } from "../meta/media.js";
import type {
  AdapterSessionContext,
  MetaAdapter,
  MetaSession,
  MetaSessionStopOptions,
} from "../meta/session.js";
import type {
  InstagramCredentialsSnapshot,
  InstagramSessionUpdateResult,
  ServerClient,
} from "../server-client.js";
import type {
  BridgeEventDataMap,
  BridgeEventPayload,
  BridgeEventType,
  BridgeMessage,
  CallMessageStatus,
  Capabilities,
  ChatKind,
  DeleteRequest,
  DirectChatRequest,
  DirectChatResult,
  DirectoryContact,
  EditRequest,
  InstagramCommentRepliesPage,
  InstagramCommentRequest,
  InstagramCommentResult,
  InstagramCommentsPage,
  InstagramFeedPage,
  InstagramMediaLikeResult,
  InstagramMediaSaveResult,
  InstagramReelItem,
  InstagramReelsPage,
  InstagramStoriesPage,
  InstagramStoryTrayItem,
  LeaveRequest,
  MediaKind,
  MetaCredentials,
  MetaSource,
  MetaStatus,
  MuteRequest,
  MuteResult,
  PollActionResult,
  PollCloseRequest,
  PollState,
  ReadRequest,
  ReactRequest,
  ReceiptEventData,
  SendRequest,
  SendResult,
  TypingRequest,
  VoteRequest,
} from "../types.js";
import {
  applyInstagramAndroidProfile,
  applyInstagramRequestTimeout,
  defaultInstagramClientFactory,
  instagramCookieSignature,
  instagramSelfUser,
  instagramValidateSession,
  syncInstagramAuthorizationFromCookies,
  trackInstagramRequests,
  type InstagramClient,
  type InstagramClientFactory,
} from "./client.js";
import {
  broadcastInstagramImageAttachment,
  broadcastInstagramVideoAttachment,
  broadcastInstagramVoiceAttachment,
  InstagramMediaUploadError,
  uploadInstagramAudio,
  uploadInstagramImage,
  uploadInstagramVideo,
  type InstagramSendMediaKind,
} from "./media.js";
import { instagramSendToken } from "./tokens.js";
import {
  instagramActionLogDedupeKey,
  isGenericInstagramActionLogText,
  parseInstagramActionLog,
} from "./action-log.js";
import {
  instagramPollNativeId,
  isPollLikeItem,
  normalizeInstagramPoll,
  pollShapeKeys,
  pollSnapshotSignature,
} from "./polls.js";
import {
  classifyInstagramMediaActionBody,
  fetchInstagramFeed,
  fetchInstagramReels,
  fetchInstagramStories,
  instagramFullAvatarUrl,
  instagramUserAvatarUrl,
  InstagramReelsUnavailableError,
  InstagramStoriesUnavailableError,
  isIdempotentInstagramMediaActionError,
  isInstagramMediaUnavailableError,
  normalizeInstagramMediaId,
  normalizeInstagramUserPk,
  resolveInstagramMedia,
  resolveInstagramUserStory,
  type InstagramMediaAction,
} from "./browse.js";
import {
  fetchInstagramCommentReplies,
  fetchInstagramComments,
  postInstagramComment,
  writeInstagramReelsSeen,
} from "./comments.js";
import {
  MemoryInstagramStateStore,
  type InstagramStateStore,
  type InstagramSyncState,
  type PendingInstagramSession,
} from "./state.js";

type Json = Record<string, unknown>;

interface InstagramReactionFields {
  /**
   * Instagram's private endpoint always uses `like` as the reaction type; the
   * emoji itself arrives in `emoji`. Live-verified on 2026-12-18: sending
   * `reaction_type: "emoji"`/`"unlike"` is rejected with HTTP 400.
   */
  reaction_type: "like";
  reaction_status: "created" | "deleted";
  emoji: string;
  reaction_action_source: "double_tap" | "emoji_picker";
}

/**
 * Instagram encodes the heart quick-reaction as `like` and everything else
 * as an `emoji` reaction. Stripping the variation selector matters: the app
 * expects `❤` (U+2764) rather than the keyboard's `❤️` (U+2764 U+FE0F).
 *
 * Live add/remove is controlled by `reaction_status` (`created`/`deleted`),
 * not by a different `reaction_type`; see instagrapi's
 * `_direct_message_reaction`.
 */
export function instagramReactionFields(
  emoji: string,
  remove: boolean,
): InstagramReactionFields | null {
  const normalized = emoji.trim().replace(/\uFE0F/gu, "");
  const resolved = normalized === "" && remove ? "❤" : normalized;
  if (resolved === "") return null;
  const heart = resolved === "❤" || resolved === "♥";
  return {
    reaction_type: "like",
    reaction_status: remove ? "deleted" : "created",
    emoji: heart ? "❤" : resolved,
    reaction_action_source: heart ? "double_tap" : "emoji_picker",
  };
}

/** Navigation chain the real Android app sends on reaction broadcasts. */
const REACTION_NAV_CHAIN =
  "1qT:feed_timeline:1,1qT:feed_timeline:2,1qT:feed_timeline:3," +
  "7Az:direct_inbox:4,7Az:direct_inbox:5,5rG:direct_thread:7";

/** Delay so the send response stores the remote id before its ack arrives. */
const SENT_RECEIPT_DELAY_MS = 1_500;

interface ThreadUser {
  id: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  admin?: string;
}

interface ThreadInfo {
  id: string;
  title: string;
  kind: ChatKind;
  users: Map<string, ThreadUser>;
  lastActivityAt: number;
}

interface SeenItem {
  threadId: string;
  timestamp: number;
}

type BroadcastTarget =
  | { kind: "thread"; threadId: string }
  | { kind: "recipients"; peerId: string };

interface DirectoryUserEntry {
  remote_id: string;
  title: string;
  username?: string;
  avatar_url?: string;
  lastActivityMs: number;
}

interface InstagramApiErrorInfo {
  status: number | null;
  spam: boolean;
  notFound: boolean;
  unauthorized: boolean;
}

const MAX_DIRECTORY_USERS = 5_000;
const USER_LOOKUP_LIMIT = 10;
const THREAD_LOOKUP_LIMIT = 20;
const LOOKUP_WINDOW_MS = 60_000;
const RATE_LIMIT_BLOCK_MS = 60_000;

/**
 * Outcome of an on-demand avatar refresh.
 *
 * `absent` means the source positively answered "this chat/user has no
 * avatar" and may be cached as such. `transient` means the answer is unknown
 * (inbox/info request failed, or a known URL expired and could not be
 * renewed) and must not be cached as "no avatar".
 */
type ProfileRefreshResult =
  | { kind: "url"; url: string }
  | { kind: "absent" }
  | { kind: "transient" };

const POLL_FLOOR_MS = 2_000;
const POLL_CEILING_MS = 60_000;
/** Inbox pages fetched on the one-time baseline import (~last 10/thread). */
const MAX_INBOX_PAGES = 3;
const MAX_SEEN_ITEMS = 5_000;
const MAX_THREAD_CURSORS = 1_000;
const MAX_CLIENT_CONTEXTS = 5_000;
const MAX_PROFILE_REFRESH_TRACKED = 500;
/** Minimum time between on-demand inbox refreshes for one remote id. */
const PROFILE_REFRESH_MIN_INTERVAL_MS = 30_000;
/** Minimum time between inbox refreshes for different remote ids. */
const PROFILE_REFRESH_GLOBAL_MIN_INTERVAL_MS = 5_000;
/** Minimum time between synchronous state-file rewrites during polling. */
const STATE_PERSIST_MIN_INTERVAL_MS = 5_000;

function nowIso(): string {
  return new Date().toISOString();
}

function asRecord(value: unknown): Json | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function directoryContactFromEntry(
  entry: DirectoryUserEntry,
  options: { existing_chat?: boolean; thread_id?: string } = {},
): DirectoryContact {
  return {
    remote_id: entry.remote_id,
    user_id: entry.remote_id,
    title: entry.title,
    ...(entry.username === undefined ? {} : { username: entry.username }),
    ...(entry.avatar_url === undefined ? {} : { avatar_url: entry.avatar_url }),
    ...(options.existing_chat === true ? { existing_chat: true } : {}),
    ...(options.thread_id === undefined ? {} : { thread_id: options.thread_id }),
  };
}

function directChatInfoFrom(info: {
  remote_id: string;
  title: string;
  username?: string | undefined;
  avatar_url?: string | undefined;
}): DirectChatResult["chat"] {
  return {
    remote_id: info.remote_id,
    title: info.title,
    ...(info.username === undefined || info.username === ""
      ? {}
      : { username: info.username }),
    ...(info.avatar_url === undefined || info.avatar_url === null
      ? {}
      : { avatar_url: info.avatar_url }),
  };
}

function isInstagramUsernameQuery(value: string): boolean {
  return /^[a-z0-9._]{1,30}$/i.test(value) && !/^\d+$/.test(value);
}

function foldSearch(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/** The best profile photo URL Instagram offered for a thread user. */
export function instagramAvatarUrl(user: Json): string | null {
  return instagramUserAvatarUrl(user);
}

/** The conversation photo for a thread: only a 1:1 has one person's face. */
function threadAvatarUrl(
  thread: ThreadInfo,
  selfId: string | null,
): string | null {
  if (thread.kind !== "direct") return null;
  const others = [...thread.users.values()].filter((user) => user.id !== selfId);
  const target = others[0] ?? thread.users.values().next().value;
  return target?.avatarUrl ?? null;
}

function asNumber(value: unknown): number | null {
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

function asId(value: unknown): string | null {
  if (typeof value === "string" && value !== "") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function asBoolean(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (value === 1 || value === "1" || value === "true") return true;
  if (value === 0 || value === "0" || value === "false") return false;
  return null;
}

const CALL_ITEM_TYPES = new Set([
  "video_call_event",
  "audio_call_event",
  "call_event",
  "video_call",
  "audio_call",
  "call",
]);

const CALL_CONTAINER_KEYS = [
  "video_call_event",
  "audio_call_event",
  "call_event",
  "video_call",
  "audio_call",
  "call",
];

const CALL_ID_KEYS = [
  "call_id",
  "call_key",
  "call_uuid",
  "callId",
  "call_pk",
  "session_id",
  "id",
];

const CALL_EVENT_KEYS = [
  "video_call_event_type",
  "audio_call_event_type",
  "call_event_type",
  "event_type",
  "event",
  "event_name",
  "status",
  "action",
  "state",
  "call_status",
  "video_call_state",
  "call_state",
  "type",
  "call_type",
];

const CALL_VIDEO_BOOL_KEYS = ["is_video", "is_video_call", "has_video", "video"];
const CALL_AUDIO_BOOL_KEYS = ["is_audio", "is_voice", "is_voice_call"];
const CALL_MEDIA_TYPE_KEYS = [
  "call_type",
  "call_media_type",
  "media_type",
  "type",
  "kind",
  "video_call_type",
];
const CALL_GROUP_BOOL_KEYS = [
  "is_group_call",
  "is_group_video_call",
  "is_group_audio_call",
  "is_group",
  "group_call",
  "group",
];
const CALL_FIELD_KEYS = [
  "call_id",
  "call_key",
  "call_event_type",
  "video_call_event_type",
  "audio_call_event_type",
  "call_type",
  "is_group_call",
  "is_video_call",
];
const UNKNOWN_SHAPE_LOG_INTERVAL_MS = 60_000;
const UNKNOWN_SHAPE_LOG_MAX_KEYS = 128;

function isInstagramCallItemType(type: string): boolean {
  const normalized = type.trim().toLowerCase();
  if (normalized === "") return false;
  if (CALL_ITEM_TYPES.has(normalized)) return true;
  if (
    normalized.includes("video_call") ||
    normalized.includes("audio_call") ||
    normalized.includes("voice_call")
  ) {
    return true;
  }
  return normalized.endsWith("_call_event");
}

/** Collect nested call containers first, then the item itself. */
function collectInstagramCallContainers(item: Json): Json[] {
  const result: Json[] = [];
  const visit = (record: Json, depth: number): void => {
    if (result.includes(record) || result.length >= 8) return;
    if (depth < 2) {
      for (const key of CALL_CONTAINER_KEYS) {
        const value = record[key];
        const direct = asRecord(value);
        if (direct !== null) visit(direct, depth + 1);
        for (const entry of asArray(value).slice(0, 2)) {
          const nested = asRecord(entry);
          if (nested !== null) visit(nested, depth + 1);
        }
      }
    }
    if (!result.includes(record)) result.push(record);
  };
  visit(item, 0);
  return result;
}

function instagramCallTimestamp(item: Json): unknown {
  for (const key of [
    "timestamp",
    "taken_at",
    "created_at",
    "started_at",
    "ended_at",
  ]) {
    for (const container of collectInstagramCallContainers(item)) {
      const value = container[key];
      if (typeof value === "number" && Number.isFinite(value) && value > 0) {
        return value;
      }
      if (typeof value === "string" && value.trim() !== "") return value;
    }
  }
  return null;
}

function hasInstagramCallFields(item: Json): boolean {
  if (
    CALL_CONTAINER_KEYS.some(
      (key) => item[key] !== undefined && item[key] !== null,
    )
  ) {
    return true;
  }
  return CALL_FIELD_KEYS.some(
    (key) => item[key] !== undefined && item[key] !== null,
  );
}

function normalizeInstagramCallEvent(value: string): CallMessageStatus | null {
  const token = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (token === "") return null;
  if (/(miss|timeout|no_?answer|unanswered)/.test(token)) return "missed";
  if (/(declin|reject)/.test(token)) return "declined";
  if (
    /(end|hang|finish|terminat|disconnect|cancel|complete)/.test(token)
  ) {
    return "ended";
  }
  if (/(start|begin|ring|initiat|request|creat)/.test(token)) return "started";
  if (/(answer|accept|connect|join)/.test(token)) return "answered";
  return null;
}

function callStatusFromActionLogDescription(
  description: string,
): CallMessageStatus | null {
  if (!/\bcall\b/i.test(description)) return null;
  return normalizeInstagramCallEvent(description);
}

interface ParsedInstagramCall {
  callId: string | null;
  status: CallMessageStatus;
  statusRecognized: boolean;
  isVideo: boolean;
  isGroup: boolean;
}

function parseInstagramCallItem(
  item: Json,
  type: string,
  threadIsGroup: boolean,
): ParsedInstagramCall {
  const containers = collectInstagramCallContainers(item);

  let callId: string | null = null;
  for (const key of CALL_ID_KEYS) {
    for (const container of containers) {
      const id = asId(container[key]);
      if (id !== null) {
        callId = id;
        break;
      }
    }
    if (callId !== null) break;
  }

  let status: CallMessageStatus | null = null;
  for (const key of CALL_EVENT_KEYS) {
    for (const container of containers) {
      const value = asString(container[key]);
      if (value === null) continue;
      const normalized = normalizeInstagramCallEvent(value);
      if (normalized !== null) {
        status = normalized;
        break;
      }
    }
    if (status !== null) break;
  }

  let isVideo: boolean | null = null;
  for (const container of containers) {
    for (const key of CALL_VIDEO_BOOL_KEYS) {
      const value = asBoolean(container[key]);
      if (value !== null) {
        isVideo = value;
        break;
      }
    }
    if (isVideo !== null) break;
    for (const key of CALL_AUDIO_BOOL_KEYS) {
      if (asBoolean(container[key]) === true) {
        isVideo = false;
        break;
      }
    }
    if (isVideo !== null) break;
    for (const key of CALL_MEDIA_TYPE_KEYS) {
      const value = asString(container[key])?.toLowerCase() ?? null;
      if (value === null) continue;
      if (value.includes("audio") || value.includes("voice")) {
        isVideo = false;
        break;
      }
      if (value.includes("video")) {
        isVideo = true;
        break;
      }
    }
    if (isVideo !== null) break;
  }
  if (isVideo === null) {
    const lowerType = type.toLowerCase();
    if (lowerType.includes("audio") || lowerType.includes("voice")) {
      isVideo = false;
    } else {
      isVideo = lowerType.includes("video");
    }
  }

  let isGroup: boolean | null = null;
  for (const container of containers) {
    for (const key of CALL_GROUP_BOOL_KEYS) {
      const value = asBoolean(container[key]);
      if (value !== null) {
        isGroup = value;
        break;
      }
    }
    if (isGroup !== null) break;
    for (const key of ["call_type", "type", "kind", "call_scope"]) {
      const value = asString(container[key])?.toLowerCase() ?? null;
      if (value !== null && value.includes("group")) {
        isGroup = true;
        break;
      }
    }
    if (isGroup !== null) break;
  }
  if (isGroup === null) isGroup = threadIsGroup;

  return {
    callId,
    status: status ?? "started",
    statusRecognized: status !== null,
    isVideo,
    isGroup,
  };
}

/** Sanitized key names only, never values, for diagnosing unknown shapes. */
function unknownInstagramItemKeys(item: Json): {
  itemKeys: string[];
  containerKeys: Record<string, string[]>;
} {
  const itemKeys = Object.keys(item).sort().slice(0, 48);
  const containerKeys: Record<string, string[]> = {};
  let containers = 0;
  for (const key of itemKeys) {
    if (containers >= 12) break;
    const value = item[key];
    let record = asRecord(value);
    if (record === null) {
      const first = asRecord(asArray(value)[0]);
      if (first !== null) record = first;
    }
    if (record === null) continue;
    containerKeys[key] = Object.keys(record).sort().slice(0, 32);
    containers += 1;
  }
  return { itemKeys, containerKeys };
}

/** Media type without parameters such as `; charset=...` or `; codecs=...`. */
function baseMimeType(value: string): string {
  return (value.split(";")[0] ?? "").trim().toLowerCase();
}

function hasJpegMagic(buffer: Buffer): boolean {
  return (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  );
}

/** ISO BMFF containers (mp4/m4a) start with a `ftyp` box at byte offset 4. */
function hasMp4Magic(buffer: Buffer): boolean {
  return (
    buffer.length >= 12 &&
    buffer.subarray(4, 8).toString("ascii").toLowerCase() === "ftyp"
  );
}

/**
 * Instagram voice `audio.duration` is in milliseconds (some payloads may also
 * carry `duration_ms`). Return integer milliseconds or null for invalid input;
 * clamp to a sane upper bound so corrupt payloads cannot poison the row.
 */
function validVoiceDurationMs(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function instagramVoiceDurationMs(audio: Json | null): number | null {
  if (audio === null) return null;
  const raw =
    validVoiceDurationMs(audio["duration_ms"]) ??
    validVoiceDurationMs(audio["duration"]);
  if (raw === null) return null;
  const MAX_VOICE_DURATION_MS = 60 * 60 * 1_000;
  return Math.min(Math.round(raw), MAX_VOICE_DURATION_MS);
}

/** Instagram sends microseconds in most item timestamps, seconds in a few. */
function igTimestamp(value: unknown): number {
  const raw = asNumber(value);
  if (raw === null || raw <= 0) return Date.now();
  if (raw > 1e14) return Math.trunc(raw / 1_000);
  if (raw > 1e11) return Math.trunc(raw);
  return Math.trunc(raw * 1_000);
}

/** Like igTimestamp but keeps microsecond precision for cursor comparisons. */
function igTimestampMicros(value: unknown): number {
  const raw = asNumber(value);
  if (raw === null || raw <= 0) return Date.now() * 1_000;
  if (raw > 1e14) return Math.trunc(raw);
  if (raw > 1e11) return Math.trunc(raw * 1_000);
  return Math.trunc(raw * 1_000_000);
}

function isoFromIgTimestamp(value: unknown): string {
  return new Date(igTimestamp(value)).toISOString();
}

/**
 * Instagram Direct marks disappearing/view-once media as `raven_media`.
 * Some payloads distinguish a one-time view from a replayable/ephemeral one
 * with `view_mode`; when present, trust it. Without the field a raven item is
 * the view-once shape (the private API does not expose another marker).
 */
function isInstagramViewOnceItem(item: Json, type: string): boolean {
  if (type !== "raven_media") return false;
  const visual = asRecord(item["visual_media"]);
  const viewMode =
    asString(visual?.["view_mode"]) ?? asString(item["view_mode"]);
  if (viewMode !== null) {
    const normalized = viewMode.trim().toLowerCase();
    return (
      normalized === "once" ||
      normalized === "view_once" ||
      normalized === "view-once"
    );
  }
  return true;
}

function mediaCandidate(
  item: Json,
): { url: string; type: string; kind: MediaKind; width: number | null; height: number | null } | null {
  const visual = asRecord(item["visual_media"]);
  const voiceMedia = asRecord(item["voice_media"]);
  const media: Json | null =
    asRecord(item["media"]) ??
    asRecord(visual?.["media"] ?? null) ??
    asRecord(voiceMedia?.["media"] ?? null);
  if (media === null) return null;

  const videoVersions = asArray(media["video_versions"]);
  const videos = videoVersions
    .map(asRecord)
    .filter((entry): entry is Json => entry !== null);
  if (videos.length > 0) {
    const best = videos[0];
    const url = asString(best?.["url"]);
    if (url !== null) {
      return {
        url,
        type: "video",
        kind: "video",
        width: asNumber(best?.["width"]),
        height: asNumber(best?.["height"]),
      };
    }
  }

  const candidates = asArray(asRecord(media["image_versions2"])?.["candidates"])
    .map(asRecord)
    .filter((entry): entry is Json => entry !== null);
  const image = candidates[0];
  if (image !== undefined) {
    const url = asString(image["url"]);
    if (url !== null) {
      return {
        url,
        type: "image",
        kind: "image",
        width: asNumber(image["width"]),
        height: asNumber(image["height"]),
      };
    }
  }
  return null;
}

interface XmaShare {
  text: string;
  previewUrl: string | null;
  previewWidth: number | null;
  previewHeight: number | null;
  url: string | null;
  shortcode: string | null;
}

const INSTAGRAM_SHORTCODE_HOSTS = new Set([
  "instagram.com",
  "www.instagram.com",
  "m.instagram.com",
  "instagr.am",
]);

function instagramShortcodeFromUrl(url: string | null): string | null {
  if (url === null) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (!INSTAGRAM_SHORTCODE_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (
      (parts[0] === "p" || parts[0] === "reel" || parts[0] === "reels" || parts[0] === "tv") &&
      parts[1] !== undefined &&
      /^[A-Za-z0-9_-]{5,32}$/.test(parts[1])
    ) {
      return parts[1];
    }
  } catch {
    return null;
  }
  return null;
}

const XMA_SHARE_LABELS: Record<string, string> = {
  xma_clip: "Shared a reel",
  xma_media_share: "Shared a post",
  xma_reel_share: "Shared a story",
  xma_story_share: "Shared a story",
  xma_reel_mention: "Mentioned in a story",
  xma_profile: "Shared a profile",
  xma_link: "Shared a link",
};

function joinText(parts: Array<string | null | undefined>, separator = " — "): string | null {
  const kept = parts
    .filter((part): part is string => typeof part === "string")
    .map((part) => part.trim())
    .filter((part) => part !== "");
  return kept.length === 0 ? null : kept.join(separator);
}

/** Clean tracking wrappers and long query strings from share targets. */
function normalizeShareUrl(raw: string | null): string | null {
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.hostname === "l.instagram.com") {
    const unwrapped = url.searchParams.get("u");
    if (unwrapped !== null && /^https?:\/\//i.test(unwrapped)) {
      return normalizeShareUrl(unwrapped);
    }
  }
  const host = url.hostname.toLowerCase();
  if (host === "instagram.com" || host === "www.instagram.com" || host === "m.instagram.com") {
    const parts = url.pathname.split("/").filter(Boolean);
    const kind = parts[0] === "reels" ? "reel" : parts[0];
    if (
      (kind === "reel" || kind === "p" || kind === "tv") &&
      parts[1] !== undefined
    ) {
      return `https://www.instagram.com/${kind}/${parts[1]}/`;
    }
    if (parts[0] === "stories" && parts[1] !== undefined && parts[2] !== undefined) {
      return `https://www.instagram.com/stories/${parts[1]}/${parts[2]}/`;
    }
  }
  return url.toString();
}

/**
 * Instagram puts XMA shares in an array named after the item type
 * (`xma_clip`, `xma_media_share`, …). The `mauigpapi` layout is shared by
 * all of them: target_url, preview_url, title/caption and header account.
 */
function xmaShare(item: Json, type: string): XmaShare {
  const container = item[type];
  const entry =
    (Array.isArray(container) ? asRecord(container[0]) : asRecord(container)) ?? {};
  const serialized = asString(entry["serialized_content_ref"]);
  let refTarget: string | null = null;
  if (serialized !== null) {
    try {
      const ref = asRecord(JSON.parse(serialized));
      refTarget = asString(ref?.["target_url"]);
    } catch {
      // A malformed ref only loses the fallback target.
    }
  }
  const url = normalizeShareUrl(asString(entry["target_url"]) ?? refTarget);
  const previewInfo = asRecord(entry["preview_url_info"]);
  const previewRaw = asString(entry["preview_url"]) ?? asString(previewInfo?.["url"]);
  const previewUrl =
    previewRaw !== null && previewRaw.startsWith("https://") ? previewRaw : null;
  const previewWidth = asNumber(entry["preview_width"]) ?? asNumber(previewInfo?.["width"]);
  const previewHeight = asNumber(entry["preview_height"]) ?? asNumber(previewInfo?.["height"]);
  const topText = asString(item["text"]);
  const title = asString(entry["title_text"]);
  const subtitle = asString(entry["subtitle_text"]);
  const headerTitle = asString(entry["header_title_text"]);
  const headerSubtitle = asString(entry["header_subtitle_text"]);
  const caption = asString(entry["caption_body_text"]);
  const music = asRecord(item["music_sticker"]);
  const loggingType = asString(entry["logging_generic_xma_content_type"]);

  let label = XMA_SHARE_LABELS[type] ?? "Shared an attachment";
  if (type === "generic_xma") {
    label =
      music !== null || (loggingType !== null && loggingType.toUpperCase().includes("MUSIC"))
        ? "Shared music"
        : url !== null || previewUrl !== null
          ? "Shared a link"
          : "Shared an attachment";
  }

  let details: string | null;
  if (type === "xma_clip" || type === "xma_media_share") {
    details =
      title ??
      subtitle ??
      (headerTitle !== null ? `by ${headerTitle}` : caption);
  } else if (type === "xma_profile") {
    details = joinText([headerTitle, headerSubtitle], " — ");
  } else if (type === "xma_link" || type === "generic_xma") {
    details = topText ?? joinText([title, subtitle], " — ") ?? caption;
  } else if (type === "xma_story_share") {
    details = topText ?? caption;
  } else {
    details = topText ?? title ?? caption ?? headerTitle;
  }

  const lines = [label];
  if (details !== null && details.trim() !== "") lines.push(details.trim());
  if (url !== null && (details === null || !details.includes(url))) {
    lines.push(url);
  }
  return {
    text: lines.join("\n"),
    previewUrl,
    previewWidth,
    previewHeight,
    url,
    shortcode:
      type === "xma_clip" || type === "xma_media_share"
        ? instagramShortcodeFromUrl(url)
        : null,
  };
}

/**
 * Instagram DM session for a person's own account, backed by the private
 * mobile API. Incoming messages are fetched from the direct inbox on a short
 * interval; the inbox page already carries the last items of each thread, so a
 * poll is one request. Everything is held in memory and dies with the session.
 */
export class InstagramUserSession implements MetaSession {
  private readonly context: AdapterSessionContext;
  private readonly credentialsValue: MetaCredentials;
  private readonly capabilities: Capabilities;
  private readonly source: MetaSource = "instagram";
  private readonly accountId: string;
  private readonly clientFactory: InstagramClientFactory;
  private readonly logger: LoggerLike;
  private readonly server: ServerClient;
  private readonly config: MetaConfig;
  private readonly pollIntervalMs: number;
  private readonly sessionPersistIntervalMs: number;

  private ig: InstagramClient | null = null;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private polling = false;
  private running = false;
  private connected = false;
  /** Bumped by start() and stop() so in-flight connects/syncs become no-ops. */
  private generation = 0;
  /** True while the initial inbox sync or a poll is reading the inbox. */
  private syncing = false;
  /**
   * Background initial inbox sync. `start()` resolves as soon as the session is
   * connected; tests and callers may await this to wait for the first history.
   */
  private initialSync: Promise<void> | null = null;
  private selfId: string | null = null;
  private displayName: string | null = null;
  private statusValue: MetaStatus;

  private readonly threads = new Map<string, ThreadInfo>();
  private readonly leftThreads = new Set<string>();
  private readonly seen = new Set<string>();
  /** Item types for the private API reaction target hint. */
  private readonly itemTypes = new Map<string, string>();
  /** Reaction keys already emitted per item, so poll updates emit only deltas. */
  private readonly emittedReactions = new Map<
    string,
    Map<string, { emoji: string; senderId: string; timestamp: string }>
  >();
  /** Last normalized poll snapshot per IG item id (for change detection). */
  private readonly instagramPolls = new Map<
    string,
    { threadId: string; poll: PollState; nativePollId: string; signature: string }
  >();
  private readonly instagramPollIndex = new Map<string, string>();
  private readonly appliedPollVotes = new Set<string>();
  /** Last emitted participant signature per group thread (bounded updates). */
  private readonly groupSignatures = new Map<string, string>();
  private readonly outgoingItems = new Map<string, SeenItem>();
  private readonly lastSeenByUser = new Map<string, string>();
  /** Remote item id -> client_context, needed for Instagram quote replies. */
  private readonly clientContexts = new Map<string, string>();
  /** Newest ingested item per thread, used to skip historical inbox pages. */
  private readonly threadCursors = new Map<
    string,
    { timestampUs: number; itemId: string }
  >();
  private readonly knownUserAvatars = new Map<string, string>();
  /** Cached directory people (pk / username / title / avatar) from inbox and lookups. */
  private readonly directoryUsers = new Map<string, DirectoryUserEntry>();
  /** Peer pk -> real thread id for chats opened by peer id (new chats). */
  private readonly peerThreads = new Map<string, string>();
  /** Real thread id -> peer pk; event remote ids stay on the pk chat row. */
  private readonly threadPeers = new Map<string, string>();
  /** Peers whose direct thread does not exist yet; first send creates it. */
  private readonly pendingPeers = new Set<string>();
  private readonly searchLookupLimiter = new SlidingWindowRateLimiter({
    limit: USER_LOOKUP_LIMIT,
    windowMs: LOOKUP_WINDOW_MS,
  });
  private readonly userLookupLimiter = new SlidingWindowRateLimiter({
    limit: USER_LOOKUP_LIMIT,
    windowMs: LOOKUP_WINDOW_MS,
  });
  private readonly threadLookupLimiter = new SlidingWindowRateLimiter({
    limit: THREAD_LOOKUP_LIMIT,
    windowMs: LOOKUP_WINDOW_MS,
  });
  private lookupBlockedUntil = 0;
  private readonly profileRefreshAt = new Map<string, number>();
  private readonly profileRefreshInFlight = new Map<
    string,
    Promise<ProfileRefreshResult>
  >();
  private profileRefreshPromise: Promise<void> | null = null;
  private lastProfileRefreshAt = 0;
  private readonly unknownItemLogAt = new Map<string, number>();
  private readonly callShapeLogAt = new Map<string, number>();
  private readonly stateStore: InstagramStateStore;
  private stateLoaded = false;
  private stateInitialized = false;
  /** Newest baseline item timestamp (microseconds), 0 for an empty baseline. */
  private stateInitializedAt = 0;
  private baselineMaxTimestampUs = 0;
  private stateDirty = false;
  private lastPersistedAt = 0;
  private failures = 0;

  /** Debounced/retried push of rotated private-API state to the server. */
  private sessionPersistTimer: ReturnType<typeof setTimeout> | null = null;
  private sessionPersistChain: Promise<void> = Promise.resolve();
  private lastPushedSessionHash: string | null = null;
  private sessionPushFailures = 0;
  private lastCookieSignature: string | null = null;
  private sessionTrackingGeneration: number | null = null;
  private sessionPushDisabled = false;
  /** Credentials generation last confirmed by the server (CAS base version). */
  private credentialsVersion = 0;
  /** True while stop() flushes; failed pushes persist locally instead of retrying. */
  private stopping = false;

  constructor(
    context: AdapterSessionContext,
    clientFactory?: InstagramClientFactory,
    stateStore?: InstagramStateStore,
  ) {
    this.context = context;
    this.credentialsValue = context.credentials;
    this.capabilities = INSTAGRAM_USER_CAPABILITIES;
    this.accountId = context.accountId;
    this.clientFactory = clientFactory ?? defaultInstagramClientFactory;
    this.stateStore = stateStore ?? new MemoryInstagramStateStore();
    this.logger = context.logger;
    this.server = context.server;
    this.config = context.config;
    this.pollIntervalMs = this.resolvePollInterval(context.config);
    this.sessionPersistIntervalMs = Number.isFinite(
      context.config.instagramSessionPersistIntervalMs,
    )
      ? Math.max(0, context.config.instagramSessionPersistIntervalMs)
      : 30_000;
    this.credentialsVersion = this.credentialsValue.credentials_version;
    this.lastPushedSessionHash = hashSessionState(this.credentialsValue.session);
    this.statusValue = {
      state: "disconnected",
      connected: false,
      source: this.source,
      remote_account_id: null,
      display_name: null,
      last_error: null,
      capabilities: { ...this.capabilities },
      updated_at: nowIso(),
    };
  }

  credentials(): MetaCredentials {
    return this.credentialsValue;
  }

  status(): MetaStatus {
    return { ...this.statusValue, capabilities: { ...this.capabilities } };
  }

  async start(): Promise<void> {
    if (this.running) return;
    const generation = ++this.generation;
    this.running = true;
    this.connected = false;
    this.syncing = false;
    this.polling = false;
    this.stopping = false;
    this.sessionPushDisabled = false;
    this.loadSyncState();
    await this.reconcilePendingSession();
    if (generation !== this.generation || !this.running) return;
    this.setStatus("connecting", null, this.credentialsValue.display_name, null);
    await this.establishSession(generation);
  }

  /**
   * Connect, then report connected. A transient failure keeps the session
   * alive and retries with bounded backoff; only a real logout stops polling
   * and requires the user to sign in again.
   */
  private async establishSession(generation: number): Promise<void> {
    try {
      const connected = await this.connect(generation);
      if (
        connected === null ||
        generation !== this.generation ||
        !this.running
      ) {
        return;
      }
      const { ig, me } = connected;
      this.ig = ig;
      this.selfId = String(me.pk);
      this.displayName =
        me.full_name.trim() === "" ? me.username : me.full_name.trim();
      this.connected = true;
      this.failures = 0;
      this.trackSession(ig, generation);
      await this.enqueueSessionPersist(false);
      if (generation !== this.generation || !this.running) return;
      this.setStatus("connected", this.selfId, this.displayName, null);
      this.logger.info(
        { accountId: this.accountId, source: this.source },
        "Instagram user session started",
      );
      // Inbox sync can take many seconds on a large account; run it in the
      // background so the account reports connected immediately.
      this.initialSync = this.beginInitialSync(generation);
    } catch (error) {
      if (generation !== this.generation || !this.running) return;
      this.connected = false;
      // A 2FA or checkpoint demand is not a hard failure: the account stays in
      // `connecting` so the client opens the code dialog, exactly like the
      // Telegram user flow. Everything else is classified: a real logout is
      // terminal, while transient/rate-limit/network failures retry.
      const needsCode = requiresInteractiveStep(error);
      const failure = classifyInstagramFailure(error);
      const message = describeStartFailure(error);
      const code =
        error instanceof IgLoginTwoFactorRequiredError
          ? "login_required"
          : needsCode
            ? "checkpoint_required"
            : error instanceof InstagramSignInRequiredError
              ? "login_required"
              : failure.code;
      this.logger.warn(
        {
          accountId: this.accountId,
          ...failureLogFields(failure),
        },
        "Instagram user session failed to start",
      );
      if (error instanceof IgLoginTwoFactorRequiredError) {
        this.running = false;
        this.setStatus(
          "connecting",
          null,
          this.credentialsValue.display_name,
          message,
          "checkpoint_required",
        );
        return;
      }
      if (failure.kind === "checkpoint") {
        // A checkpoint during connect/validation is not terminal: keep the
        // session alive, report the interactive hint and retry with bounded
        // backoff so approving the challenge in the app recovers by itself.
        this.failures += 1;
        this.setStatus(
          "connecting",
          null,
          this.credentialsValue.display_name,
          message,
          "checkpoint_required",
        );
        this.scheduleReconnect(generation, this.retryBackoffMs(this.failures));
        return;
      }
      if (
        error instanceof InstagramSignInRequiredError ||
        failure.kind === "logout"
      ) {
        this.running = false;
        this.setStatus(
          "error",
          null,
          this.credentialsValue.display_name,
          message,
          "login_required",
        );
        return;
      }
      // Transient failure (403/429/feedback/network/5xx): keep trying with
      // backoff instead of pretending the session was signed out.
      this.failures += 1;
      this.setStatus(
        "error",
        null,
        this.credentialsValue.display_name,
        message,
        code,
      );
      this.scheduleReconnect(generation, this.retryBackoffMs(this.failures));
    }
  }

  private scheduleReconnect(generation: number, delayMs: number): void {
    if (!this.running || generation !== this.generation) return;
    if (this.pollTimer !== null) clearTimeout(this.pollTimer);
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      if (generation !== this.generation || !this.running) return;
      void this.establishSession(generation);
    }, delayMs);
    this.pollTimer.unref?.();
  }

  private retryBackoffMs(failures: number): number {
    const exponent = Math.min(Math.max(failures, 1), 6);
    return Math.min(2 ** exponent, 60) * this.pollIntervalMs;
  }

  async stop(options: MetaSessionStopOptions = {}): Promise<void> {
    this.stopping = true;
    this.persistState(true);
    if (!this.sessionPushDisabled) {
      if (this.sessionPersistTimer !== null) {
        clearTimeout(this.sessionPersistTimer);
        this.sessionPersistTimer = null;
      }
      // Always attempt a final flush; a locked/failed push persists the
      // rotated state locally so the next start can replay it.
      await this.enqueueSessionPersist(true);
    }
    this.generation += 1;
    this.running = false;
    this.connected = false;
    this.syncing = false;
    this.polling = false;
    if (this.pollTimer !== null) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.sessionPersistTimer !== null) {
      clearTimeout(this.sessionPersistTimer);
      this.sessionPersistTimer = null;
    }
    const wasDisconnected = this.statusValue.state === "disconnected";
    this.setStatus(
      "disconnected",
      null,
      null,
      null,
      null,
      options.reportConnection !== false && !wasDisconnected,
    );
  }

  async logout(): Promise<void> {
    this.sessionPushDisabled = true;
    this.stopping = true;
    this.clearPendingSession();
    if (this.sessionPersistTimer !== null) {
      clearTimeout(this.sessionPersistTimer);
      this.sessionPersistTimer = null;
    }
    try {
      await this.ig?.account.logout();
    } catch {
      // The session may already be gone on Instagram's side.
    }
    await this.stop();
  }

  async send(request: SendRequest): Promise<SendResult> {
    const ig = this.requireReady();
    const media = request.media;
    const sendToken = instagramSendToken(request.client_id);
    let response: unknown;
    let broadcastPath = "/api/v1/direct_v2/threads/broadcast/text/";
    let sent: { itemId: string; clientContext: string | null };
    const replyFields = this.instagramReplyFields(request.reply_to);
    const target = this.resolveBroadcastTarget(request.remote_id);
    const broadcastTarget =
      target.kind === "recipients"
        ? { recipientPeers: [target.peerId] }
        : target.threadId;

    try {
      if (media !== null && media !== undefined) {
        const kind: InstagramSendMediaKind =
          media.kind === "video"
            ? "video"
            : media.kind === "voice" || media.kind === "audio"
              ? media.kind
              : "image";
        if (media.kind === "sticker") {
          throw new UnsupportedCapabilityError(
            "Instagram DMs do not support sticker attachments",
          );
        }
        if (media.kind !== "image" && media.kind !== "video" && media.kind !== "voice" && media.kind !== "audio") {
          throw new UnsupportedCapabilityError(
            `Instagram DMs cannot send ${media.kind} attachments`,
          );
        }
        const downloaded = await this.server.fetchMedia(
          this.context.internalBaseUrl,
          this.accountId,
          media.id,
        );
        const mime = baseMimeType(downloaded.contentType || media.mime_type || "");
        if (kind === "image") {
          if (mime !== "image/jpeg" && mime !== "image/jpg") {
            throw new UnsupportedCapabilityError(
              "Instagram photo upload requires a JPEG image (image/jpeg)",
            );
          }
          if (!hasJpegMagic(downloaded.buffer)) {
            throw new UnsupportedCapabilityError(
              "Instagram photo upload requires JPEG bytes (FF D8 FF)",
            );
          }
          const uploaded = await uploadInstagramImage(ig, downloaded.buffer);
          broadcastPath = "/api/v1/direct_v2/threads/broadcast/photo_attachment/";
          response = await broadcastInstagramImageAttachment(
            ig,
            broadcastTarget,
            uploaded.mediaId,
            replyFields,
            sendToken,
          );
        } else if (kind === "video") {
          if (mime !== "video/mp4") {
            throw new UnsupportedCapabilityError(
              "Instagram video upload requires an MP4 video (video/mp4)",
            );
          }
          if (!hasMp4Magic(downloaded.buffer)) {
            throw new UnsupportedCapabilityError(
              "Instagram video upload requires an MP4 file (ftyp box)",
            );
          }
          const uploaded = await uploadInstagramVideo(ig, downloaded.buffer);
          broadcastPath = "/api/v1/direct_v2/threads/broadcast/raven_attachment/";
          response = await broadcastInstagramVideoAttachment(
            ig,
            broadcastTarget,
            uploaded.mediaId,
            uploaded.uploadId,
            {
              width: 720,
              height: 1280,
              durationMs: media.duration_ms ?? 1_000,
            },
            replyFields,
            sendToken,
          );
        } else {
          if (mime !== "audio/mp4" && mime !== "audio/x-m4a" && mime !== "audio/m4a") {
            throw new UnsupportedCapabilityError(
              "Instagram voice notes require MP4/AAC (m4a) audio",
            );
          }
          if (!hasMp4Magic(downloaded.buffer)) {
            throw new UnsupportedCapabilityError(
              "Instagram voice notes require an MP4 (m4a) container",
            );
          }
          const uploaded = await uploadInstagramAudio(ig, downloaded.buffer);
          broadcastPath = "/api/v1/direct_v2/threads/broadcast/voice_attachment/";
          response = await broadcastInstagramVoiceAttachment(
            ig,
            broadcastTarget,
            uploaded.mediaId,
            uploaded.uploadId,
            replyFields,
            sendToken,
          );
        }
      } else if (request.text !== null && request.text !== undefined) {
        const text = request.text.trim();
        if (text === "") throw new BadRequestError("text is empty");
        if (target.kind === "recipients") {
          response = await this.broadcastTextToRecipients(
            ig,
            target.peerId,
            text,
            replyFields,
            sendToken,
          );
        } else {
          response = await this.broadcastWithReply(
            ig,
            target.threadId,
            replyFields,
            sendToken,
            async (thread) => await thread.broadcastText(text),
          );
        }
      } else if (request.poll !== null && request.poll !== undefined) {
        throw new UnsupportedCapabilityError(
          "Creating Instagram DM polls is not supported yet",
        );
      } else {
        throw new BadRequestError("message has no content");
      }
      sent = requireBroadcastItemId(response, broadcastPath);
    } catch (error) {
      const action =
        media !== null && media !== undefined
          ? media.kind === "video"
            ? "video"
            : media.kind === "voice" || media.kind === "audio"
              ? "voice note"
              : "photo"
          : request.poll !== null && request.poll !== undefined
            ? "poll"
            : "message";
      throw this.instagramSendFailure(error, action);
    }

    const itemId = sent.itemId;
    const clientContext = sent.clientContext;
    const timestamp = nowIso();
    let internalThreadId =
      target.kind === "thread" ? target.threadId : null;
    if (target.kind === "recipients") {
      const createdThreadId = broadcastThreadId(response);
      if (createdThreadId !== null) {
        internalThreadId = createdThreadId;
        this.establishPeerAlias(target.peerId, createdThreadId);
      }
    }
    this.markSeen(itemId);
    if (clientContext !== null) {
      this.recordClientContext(itemId, clientContext);
    }
    this.itemTypes.set(
      itemId,
      media !== null && media !== undefined
        ? "media"
        : request.poll !== null && request.poll !== undefined
          ? "poll"
          : "text",
    );
    this.outgoingItems.set(itemId, {
      threadId: internalThreadId ?? request.remote_id,
      timestamp: Date.parse(timestamp),
    });
    // A send is rare and the seen id guards against the echo being
    // re-ingested, so write it immediately instead of waiting for the poll
    // throttle.
    this.persistState(true);
    // The private API response is the acceptance ack. Without this receipt
    // the server keeps the row pending and the 60 s unacked timer turns a
    // sent Instagram message into "failed". Deliver it after the send HTTP
    // response has been stored: a receipt that arrives first names a remote
    // id the server does not know yet and is dropped.
    const receipt = {
      chat_remote_id: request.remote_id,
      message_remote_ids: [itemId],
      status: "sent" as const,
      timestamp,
    };
    const generation = this.generation;
    const timer = setTimeout(() => {
      if (generation !== this.generation || !this.running) return;
      this.emit(
        "receipt",
        receipt,
        makeEventId(
          this.accountId,
          "receipt",
          `${request.remote_id}:${itemId}:sent`,
        ),
        timestamp,
      );
    }, SENT_RECEIPT_DELAY_MS);
    timer.unref?.();
    return { remote_message_id: itemId, timestamp };
  }

  /**
   * Instagram accepts quote replies as two extra broadcast form fields:
   * `replied_to_item_id` and the target item's `replied_to_client_context`.
   * The library's typed helpers do not expose them, but each helper calls
   * `this.broadcast(options)` with an arbitrary `form`; proxying the entity
   * injects both fields and our numeric context token (the library otherwise
   * generates a UUID that Instagram parses as an integer) while preserving URL
   * rewriting and uploads.
   */
  private instagramReplyFields(
    replyTo: string | null,
  ): Record<string, string> | null {
    const target = replyTo?.trim() ?? "";
    if (target === "") return null;
    const context = this.clientContexts.get(target);
    return {
      replied_to_item_id: target,
      ...(context === undefined || context === ""
        ? {}
        : { replied_to_client_context: context }),
    };
  }

  private async broadcastWithReply<T>(
    ig: InstagramClient,
    remoteId: string,
    replyFields: Record<string, string> | null,
    token: string,
    action: (
      thread: ReturnType<InstagramClient["entity"]["directThread"]>,
    ) => Promise<T>,
  ): Promise<T> {
    const thread = ig.entity.directThread(remoteId);
    const tokenFields = {
      client_context: token,
      mutation_token: token,
      offline_threading_id: token,
    };

    // `broadcast` is private in the library's TypeScript surface but public at
    // runtime; every entity helper funnels through it. Our form fields win the
    // library's Object.assign, replacing its UUID `client_context` and
    // `mutation_token` and adding the missing `offline_threading_id`.
    type BroadcastOptions = { form?: Record<string, unknown>; [key: string]: unknown };
    const proxy = new Proxy(thread as unknown as Record<PropertyKey, unknown>, {
      get(target, property) {
        if (property === "broadcast") {
          return (options: BroadcastOptions) => {
            const original = (target as {
              broadcast?: (value: BroadcastOptions) => Promise<unknown>;
            }).broadcast;
            if (typeof original !== "function") {
              throw new UnsupportedCapabilityError(
                "Instagram broadcast is unavailable in this client build",
              );
            }
            return original.call(target, {
              ...options,
              form: {
                ...(asRecord(options.form) ?? {}),
                ...(replyFields ?? {}),
                ...tokenFields,
              },
            });
          };
        }
        const value = Reflect.get(thread, property);
        if (typeof value === "function") {
          return (...args: unknown[]) => {
            const fn = value as (...inner: unknown[]) => unknown;
            return fn.apply(proxy, args);
          };
        }
        return value;
      },
    }) as unknown as ReturnType<InstagramClient["entity"]["directThread"]>;
    return action(proxy);
  }

  private resolveBroadcastTarget(remoteId: string): BroadcastTarget {
    const aliased = this.peerThreads.get(remoteId);
    if (aliased !== undefined) return { kind: "thread", threadId: aliased };
    if (this.threads.has(remoteId)) {
      return { kind: "thread", threadId: remoteId };
    }
    const existing = this.findDirectThreadForPeer(remoteId);
    if (existing !== null) {
      return { kind: "thread", threadId: existing.id };
    }
    if (
      this.pendingPeers.has(remoteId) ||
      (this.directoryUsers.has(remoteId) && /^\d+$/.test(remoteId))
    ) {
      return { kind: "recipients", peerId: remoteId };
    }
    return { kind: "thread", threadId: remoteId };
  }

  /**
   * First message to a peer with no thread yet. Uses `recipient_users` so
   * Instagram creates the conversation and returns its `thread_id`; the
   * library's `directThread([pk])` path double-wraps that field, so the form
   * is sent through the same authenticated request stack directly.
   */
  private async broadcastTextToRecipients(
    ig: InstagramClient,
    peerId: string,
    text: string,
    replyFields: Record<string, string> | null,
    mutationToken: string = instagramSendToken(null),
  ): Promise<unknown> {
    const state = ig.state as unknown as {
      cookieCsrfToken?: string;
      uuid?: string;
      deviceId?: string;
    };
    const form: Record<string, string> = {
      action: "send_item",
      recipient_users: JSON.stringify([peerId]),
      client_context: mutationToken,
      mutation_token: mutationToken,
      offline_threading_id: mutationToken,
      _csrftoken: state.cookieCsrfToken ?? "",
      _uuid: state.uuid ?? "",
      device_id: state.deviceId ?? "",
      text,
      ...(replyFields ?? {}),
    };
    const response = await ig.request.send({
      url: "/api/v1/direct_v2/threads/broadcast/text/",
      method: "POST",
      form,
    });
    return asRecord(response)?.["body"] ?? response;
  }

  async edit(_request: EditRequest): Promise<void> {
    throw new UnsupportedCapabilityError("Instagram DMs cannot be edited");
  }

  async delete(request: DeleteRequest): Promise<void> {
    const ig = this.requireReady();
    await ig.entity
      .directThread(this.threadIdForRemote(request.remote_id))
      .deleteItem(request.message_remote_id);
  }

  async leave(request: LeaveRequest): Promise<void> {
    const ig = this.requireReady();
    const threadId = this.threadIdForRemote(request.remote_id);
    const existing = this.threads.get(threadId);
    // Instagram's private API has a leave endpoint only for group threads;
    // a 1:1 thread cannot be left, only deleted/hidden on the server.
    if (existing?.kind === "direct") {
      throw new BadRequestError("cannot leave a 1:1 chat");
    }
    if (existing !== undefined && existing.kind !== "group") {
      throw new BadRequestError(
        "This Instagram conversation is not a group chat.",
      );
    }
    try {
      // Uses the same authenticated private-API request stack as sending:
      // POST /api/v1/direct_v2/threads/<thread_id>/leave/.
      await ig.entity.directThread(threadId).leave();
    } catch (error) {
      if (error instanceof IgResponseError) {
        const status = error.response?.statusCode;
        if (status === 401) {
          throw new BadRequestError(
            "Instagram signed this session out. Sign in again to reconnect.",
          );
        }
        if (status === 429) {
          throw new BadRequestError(
            "Instagram is rate limiting requests; try again shortly.",
          );
        }
        if (status === 400 || status === 403 || status === 404) {
          throw new BadRequestError(
            existing === undefined
              ? "Instagram refused to leave this chat; 1:1 chats cannot be left."
              : "Instagram refused to leave this group chat.",
          );
        }
      }
      throw error;
    }
    // Keep the thread out of the poll cache so the next inbox refresh cannot
    // re-emit a stale snapshot or resurrect its messages.
    this.threads.delete(threadId);
    this.groupSignatures.delete(threadId);
    this.leftThreads.add(threadId);
  }

  async read(request: ReadRequest): Promise<void> {
    const ig = this.requireReady();
    const ids = request.message_remote_ids ?? [];
    const thread = ig.entity.directThread(
      this.threadIdForRemote(request.remote_id),
    );
    for (const id of ids.slice(0, 50)) {
      try {
        await thread.markItemSeen(id);
      } catch (error) {
        this.logger.debug(
          { accountId: this.accountId, error: safeErrorMessage(error) },
          "could not mark an Instagram item as seen",
        );
      }
    }
  }

  async typing(_request: TypingRequest): Promise<void> {
    throw new UnsupportedCapabilityError(
      "Instagram user sessions have no typing indicator",
    );
  }

  /**
   * Mute or unmute a thread through Instagram's private API. The endpoints
   * (`POST /api/v1/direct_v2/threads/{id}/mute|unmute/`) accept no duration or
   * mentions parameter, so those modes are reported as not applied instead of
   * muting more than asked.
   */
  async mute(request: MuteRequest): Promise<MuteResult> {
    const plan = planInstagramMute(request);
    if (!plan.applied) {
      return { applied: false, reason: plan.reason };
    }
    const ig = this.requireReady();
    const thread = ig.entity.directThread(
      this.threadIdForRemote(request.chat_id),
    );
    try {
      if (plan.muted) {
        await thread.mute();
      } else {
        await thread.unmute();
      }
    } catch (error) {
      if (error instanceof IgResponseError) {
        const status = error.response?.statusCode;
        if (status === 401) {
          throw new BadRequestError(
            "Instagram signed this session out. Sign in again to reconnect.",
          );
        }
        if (status === 429) {
          throw new BadRequestError(
            "Instagram is rate limiting requests; try again shortly.",
          );
        }
        if (status === 400 || status === 403 || status === 404) {
          throw new BadRequestError(
            "Instagram refused to change this chat's mute setting.",
          );
        }
      }
      throw error;
    }
    return { applied: true, platform_mode: plan.platform_mode };
  }

  async react(request: ReactRequest): Promise<void> {
    const ig = this.requireReady();
    const fields = instagramReactionFields(request.emoji, request.remove);
    if (fields === null) {
      throw new BadRequestError("reaction emoji is empty");
    }
    // Live-verified against Instagram's private API (the same form instagrapi
    // broadcasts): the endpoint requires reaction_status created/deleted,
    // item_type/node_type and the standard send fields alongside item_id,
    // thread_ids and emoji. The response is `{status:"ok", action:"item_ack"}`.
    const mutationToken = instagramSendToken(request.client_id);
    try {
      await ig.request.send({
        url: "/api/v1/direct_v2/threads/broadcast/reaction/",
        method: "POST",
        form: {
          action: "send_item",
          is_x_transport_forward: "false",
          send_silently: "false",
          is_shh_mode: "0",
          send_attribution: "message_reaction",
          client_context: mutationToken,
          device_id: ig.state.deviceId,
          mutation_token: mutationToken,
          _uuid: ig.state.uuid,
          _csrftoken: ig.state.cookieCsrfToken,
          btt_dual_send: "false",
          nav_chain: REACTION_NAV_CHAIN,
          is_ae_dual_send: "false",
          offline_threading_id: mutationToken,
          thread_ids: JSON.stringify([this.threadIdForRemote(request.remote_id)]),
          item_type: "reaction",
          node_type: "item",
          item_id: request.message_remote_id,
          target_item_type:
            this.itemTypes.get(request.message_remote_id) ?? "text",
          ...fields,
        },
      });
    } catch (error) {
      this.logger.warn(
        {
          accountId: this.accountId,
          error: safeErrorMessage(error),
          statusCode:
            asRecord(asRecord(error)?.["response"])?.["statusCode"] ?? null,
        },
        "Instagram reaction failed",
      );
      if (error instanceof IgActionSpamError) {
        throw new BridgeUnavailableError(
          "Instagram rate-limited the reaction; try again later.",
        );
      }
      if (error instanceof IgLoginRequiredError) {
        throw new BridgeUnavailableError(
          "Instagram session expired; sign in again.",
        );
      }
      throw new BridgeUnavailableError(
        "Instagram did not accept the reaction.",
      );
    }
  }

  async vote(request: VoteRequest): Promise<PollActionResult> {
    const ig = this.requireReady();
    const found = this.findInstagramPoll(
      request.message_remote_id ?? null,
      request.poll_id ?? null,
    );
    if (found === null) {
      throw new NotFoundError(
        "This Instagram poll is no longer known; reopen the chat and try again.",
      );
    }
    const optionTexts = request.option_texts ?? [];
    const selected: PollState["options"][number][] = [];
    const seenIds = new Set<string>();
    const addChoice = (option: PollState["options"][number] | null): void => {
      if (option === null || seenIds.has(option.id)) return;
      seenIds.add(option.id);
      selected.push(option);
    };
    for (const [index, rawId] of request.option_ids.entries()) {
      const option =
        this.resolvePollOption(rawId, found.poll) ??
        this.resolvePollOption(optionTexts[index], found.poll);
      if (option === null) {
        throw new BadRequestError(
          "the selected poll option is not on this poll",
        );
      }
      addChoice(option);
    }
    for (const text of optionTexts) {
      addChoice(this.resolvePollOption(text, found.poll));
    }
    if (selected.length === 0) {
      throw new BadRequestError("the selected poll option is not on this poll");
    }
    if (!found.poll.multiple && selected.length > 1) {
      throw new BadRequestError("this poll accepts a single option");
    }
    const primary = selected[0]!;
    const optionIndex = found.poll.options.findIndex(
      (option) => option.id === primary.id,
    );
    const optionIndexes = selected.map((option) =>
      found.poll.options.findIndex((entry) => entry.id === option.id),
    );
    const token = instagramSendToken(request.client_id);
    const form: Record<string, string> = {
      action: "send_item",
      thread_ids: JSON.stringify([this.threadIdForRemote(request.remote_id)]),
      poll_id: found.nativePollId,
      // Always target the poll item we matched; a fallback lookup may have
      // matched by the native poll id instead of the message item id.
      poll_item_id: found.messageId,
      option_id: primary.id,
      option_text: primary.text,
      client_context: token,
      mutation_token: token,
      offline_threading_id: token,
      device_id: (ig.state as unknown as { deviceId?: string }).deviceId ?? "",
      _uuid: (ig.state as unknown as { uuid?: string }).uuid ?? "",
      _csrftoken:
        (ig.state as unknown as { cookieCsrfToken?: string }).cookieCsrfToken ?? "",
      send_attribution: "inbox",
      allow_multiple_choice: found.poll.multiple ? "1" : "0",
      ...(optionIndex >= 0 ? { option_index: String(optionIndex) } : {}),
      ...(selected.length > 1
        ? {
            option_ids: JSON.stringify(selected.map((option) => option.id)),
            option_texts: JSON.stringify(selected.map((option) => option.text)),
            option_indexes: JSON.stringify(optionIndexes),
          }
        : {}),
    };
    try {
      const response = await ig.request.send({
        url: "/api/v1/direct_v2/threads/broadcast/poll_vote/",
        method: "POST",
        form,
      });
      const body = asRecord(response)?.["body"] ?? response;
      parseBroadcastOutcome(
        body,
        "/api/v1/direct_v2/threads/broadcast/poll_vote/",
      );
    } catch (error) {
      throw this.instagramSendFailure(error, "poll vote");
    }
    // Optimistically reflect our own ballot in the cached snapshot so a vote
    // update emitted before the next inbox sync does not look stale.
    const already = found.poll.voters ?? [];
    const voterId = this.selfId ?? "self";
    const existingOwn = already.find((voter) => voter.id === voterId);
    const previousOptions = existingOwn?.options ?? [];
    const nextOptionIds = selected.map((option) => option.id);
    this.updatePollTally(found.poll, previousOptions, nextOptionIds);
    found.poll.voters = [
      ...already.filter((voter) => voter.id !== voterId),
      { id: voterId, options: nextOptionIds },
    ];
    this.instagramPolls.set(found.messageId, {
      threadId: found.threadId,
      poll: found.poll,
      nativePollId: found.nativePollId,
      signature: pollSnapshotSignature(found.poll),
    });
    return { local: false, synced_to_meta: true };
  }

  async closePoll(_request: PollCloseRequest): Promise<PollActionResult> {
    throw new UnsupportedCapabilityError(
      "Instagram polls cannot be closed from ppipac",
    );
  }

  async handleWebhookEntry(): Promise<void> {
    // User sessions never receive Meta webhooks.
  }

  /* ----------------------------------------------------------------------- */
  /* Connection                                                              */
  /* ----------------------------------------------------------------------- */

  private resolvePollInterval(config: MetaConfig): number {
    const configured = config.instagramPollIntervalMs;
    if (
      Number.isFinite(configured) &&
      configured >= POLL_FLOOR_MS &&
      configured <= POLL_CEILING_MS
    ) {
      return configured;
    }
    return 5_000;
  }

  private trackSession(ig: InstagramClient, generation: number): void {
    this.sessionTrackingGeneration = generation;
    this.lastCookieSignature = instagramCookieSignature(ig);
    trackInstagramRequests(ig, () => {
      if (
        this.sessionTrackingGeneration !== generation ||
        generation !== this.generation ||
        !this.running ||
        this.sessionPushDisabled
      ) {
        return;
      }
      const signature = instagramCookieSignature(ig);
      if (
        signature !== null &&
        this.lastCookieSignature !== null &&
        signature !== this.lastCookieSignature
      ) {
        this.lastCookieSignature = signature;
        // Cookies rotated: push promptly so a crash/restart cannot lose them.
        this.scheduleSessionPersist(0);
        return;
      }
      if (this.lastCookieSignature === null && signature !== null) {
        this.lastCookieSignature = signature;
      }
      this.scheduleSessionPersist(this.sessionPersistIntervalMs);
    });
  }

  private scheduleSessionPersist(delayMs = this.sessionPersistIntervalMs): void {
    if (!this.running || this.sessionPushDisabled || this.stopping) return;
    if (this.sessionPersistTimer !== null) {
      if (delayMs > 0) return;
      clearTimeout(this.sessionPersistTimer);
    }
    this.sessionPersistTimer = setTimeout(() => {
      this.sessionPersistTimer = null;
      void this.enqueueSessionPersist(false);
    }, Math.max(0, delayMs));
    this.sessionPersistTimer.unref?.();
  }

  private scheduleSessionPersistRetry(delayMs: number): void {
    if (this.sessionPushDisabled || this.stopping || !this.running) return;
    if (this.sessionPersistTimer !== null) {
      clearTimeout(this.sessionPersistTimer);
    }
    this.sessionPersistTimer = setTimeout(() => {
      this.sessionPersistTimer = null;
      void this.enqueueSessionPersist(false);
    }, Math.max(0, delayMs));
    this.sessionPersistTimer.unref?.();
  }

  private enqueueSessionPersist(force: boolean): Promise<void> {
    const next = this.sessionPersistChain.then(
      () => this.persistSessionStateOnce(force),
      () => this.persistSessionStateOnce(force),
    );
    this.sessionPersistChain = next.catch(() => undefined);
    return next;
  }

  private loadPendingSession(): PendingInstagramSession | null {
    const load = this.stateStore.loadPendingSession;
    if (typeof load !== "function") return null;
    try {
      return load.call(this.stateStore, this.accountId);
    } catch (error) {
      this.logger.warn(
        { accountId: this.accountId, error: safeErrorMessage(error) },
        "could not load pending Instagram session state",
      );
      return null;
    }
  }

  private savePendingSession(session: string, baseVersion: number): void {
    const save = this.stateStore.savePendingSession;
    if (typeof save !== "function") return;
    try {
      save.call(this.stateStore, this.accountId, {
        session,
        baseVersion,
        savedAt: nowIso(),
      });
    } catch (error) {
      this.logger.warn(
        { accountId: this.accountId, error: safeErrorMessage(error) },
        "could not persist pending Instagram session state",
      );
    }
  }

  private clearPendingSession(): void {
    const clear = this.stateStore.clearPendingSession;
    if (typeof clear !== "function") return;
    try {
      clear.call(this.stateStore, this.accountId);
    } catch (error) {
      this.logger.warn(
        { accountId: this.accountId, error: safeErrorMessage(error) },
        "could not clear pending Instagram session state",
      );
    }
  }

  private async fetchServerCredentials(): Promise<InstagramCredentialsSnapshot | null> {
    const fetch = this.server.fetchInstagramCredentials;
    if (typeof fetch !== "function") return null;
    try {
      return await fetch.call(
        this.server,
        this.context.internalBaseUrl,
        this.accountId,
      );
    } catch (error) {
      this.logger.warn(
        { accountId: this.accountId, error: safeErrorMessage(error) },
        "could not fetch Instagram session state",
      );
      return null;
    }
  }

  /**
   * Replay a rotated session persisted locally while the server vault was
   * locked (or the push failed). A newer server generation supersedes it.
   */
  private async reconcilePendingSession(): Promise<void> {
    const pending = this.loadPendingSession();
    if (pending === null) return;
    if (pending.baseVersion < this.credentialsVersion) {
      // A genuine re-login was persisted after this pending rotation.
      this.clearPendingSession();
      return;
    }
    const serverSession = this.credentialsValue.session;
    this.credentialsValue.session = pending.session;
    const update = this.server.updateInstagramSession;
    if (typeof update !== "function") return;
    try {
      const result = await update.call(
        this.server,
        this.context.internalBaseUrl,
        this.accountId,
        pending.session,
        this.credentialsVersion,
      );
      const version =
        result.credentialsVersion ??
        this.credentialsVersion + (result.updated ? 1 : 0);
      if (result.updated || result.reason === "unchanged") {
        this.credentialsVersion = version;
        this.credentialsValue.credentials_version = version;
        this.lastPushedSessionHash = hashSessionState(pending.session);
        this.clearPendingSession();
        this.logger.debug(
          { accountId: this.accountId, credentialsVersion: version },
          "replayed pending Instagram session state",
        );
        return;
      }
      if (result.reason === "stale_version") {
        this.clearPendingSession();
        this.credentialsValue.session = serverSession;
        const snapshot = await this.fetchServerCredentials();
        if (
          snapshot !== null &&
          snapshot.credentialsVersion >= this.credentialsVersion &&
          snapshot.session !== null &&
          snapshot.session !== ""
        ) {
          this.credentialsValue.session = snapshot.session;
          this.credentialsVersion = snapshot.credentialsVersion;
          this.credentialsValue.credentials_version =
            snapshot.credentialsVersion;
          this.lastPushedSessionHash = hashSessionState(snapshot.session);
        }
        return;
      }
      // Unknown non-updated answer: keep the pending state for the next attempt.
      this.credentialsValue.session = pending.session;
    } catch (error) {
      // Still locked or unreachable: keep the pending state locally and
      // reconnect with it, then retry the push from the normal flow.
      this.logger.warn(
        { accountId: this.accountId, error: safeErrorMessage(error) },
        "could not replay pending Instagram session state",
      );
    }
  }

  private restartWithFetchedCredentials(): void {
    if (!this.running || this.stopping || this.sessionPushDisabled) return;
    if (this.pollTimer !== null) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.sessionPersistTimer !== null) {
      clearTimeout(this.sessionPersistTimer);
      this.sessionPersistTimer = null;
    }
    this.connected = false;
    this.syncing = false;
    this.polling = false;
    this.ig = null;
    this.failures = 0;
    const generation = ++this.generation;
    this.setStatus("connecting", this.selfId, this.displayName, null);
    void this.establishSession(generation);
  }

  private async handleStaleSessionUpdate(): Promise<void> {
    this.clearPendingSession();
    this.logger.warn(
      {
        accountId: this.accountId,
        credentialsVersion: this.credentialsVersion,
      },
      "Instagram session update rejected as stale",
    );
    if (!this.running || this.stopping || this.sessionPushDisabled) return;
    const snapshot = await this.fetchServerCredentials();
    if (
      snapshot === null ||
      !this.running ||
      this.stopping ||
      this.sessionPushDisabled ||
      snapshot.credentialsVersion < this.credentialsVersion ||
      snapshot.session === null ||
      snapshot.session === ""
    ) {
      return;
    }
    const changedSession = snapshot.session !== this.credentialsValue.session;
    this.credentialsValue.session = snapshot.session;
    this.credentialsVersion = snapshot.credentialsVersion;
    this.credentialsValue.credentials_version = snapshot.credentialsVersion;
    this.lastPushedSessionHash = hashSessionState(snapshot.session);
    if (changedSession) this.restartWithFetchedCredentials();
  }

  private async persistSessionStateOnce(_force: boolean): Promise<void> {
    if (this.sessionPushDisabled) return;
    const ig = this.ig;
    if (ig === null) return;
    let sessionString: string;
    try {
      syncInstagramAuthorizationFromCookies(ig);
      const serialized = await ig.state.serialize();
      sessionString = JSON.stringify(serialized);
    } catch (error) {
      this.logger.warn(
        { accountId: this.accountId, error: safeErrorMessage(error) },
        "could not serialize Instagram session state",
      );
      return;
    }
    this.credentialsValue.session = sessionString;
    const hash = hashSessionState(sessionString);
    if (hash === null) return;
    const update = this.server.updateInstagramSession;
    if (typeof update !== "function") {
      this.lastPushedSessionHash = hash;
      return;
    }
    if (hash === this.lastPushedSessionHash) {
      const pending = this.loadPendingSession();
      if (pending !== null && hashSessionState(pending.session) === hash) {
        this.clearPendingSession();
      }
      return;
    }
    try {
      const result: InstagramSessionUpdateResult = await update.call(
        this.server,
        this.context.internalBaseUrl,
        this.accountId,
        sessionString,
        this.credentialsVersion,
      );
      if (result.updated) {
        const version =
          result.credentialsVersion ?? this.credentialsVersion + 1;
        this.credentialsVersion = version;
        this.credentialsValue.credentials_version = version;
        this.lastPushedSessionHash = hash;
        this.sessionPushFailures = 0;
        this.clearPendingSession();
        this.logger.debug(
          { accountId: this.accountId, credentialsVersion: version },
          "Instagram session state persisted",
        );
        return;
      }
      if (result.reason === "stale_version") {
        await this.handleStaleSessionUpdate();
        return;
      }
      if (result.reason === "unchanged") {
        if (result.credentialsVersion !== undefined) {
          this.credentialsVersion = result.credentialsVersion;
          this.credentialsValue.credentials_version =
            result.credentialsVersion;
        }
        this.lastPushedSessionHash = hash;
        this.sessionPushFailures = 0;
        this.clearPendingSession();
        return;
      }
      throw new BridgeUnavailableError(
        "Instagram session update was not applied",
        502,
      );
    } catch (error) {
      this.sessionPushFailures += 1;
      // Keep the latest rotated state locally so stop()/crash/lock cannot
      // lose it; it is replayed with its base version on the next start.
      this.savePendingSession(sessionString, this.credentialsVersion);
      this.logger.warn(
        {
          accountId: this.accountId,
          attempt: this.sessionPushFailures,
          error: safeErrorMessage(error),
        },
        "could not persist Instagram session state",
      );
      if (!this.stopping && this.running) {
        const delay =
          Math.min(2 ** Math.min(this.sessionPushFailures, 6), 60) *
          Math.max(this.pollIntervalMs, 1_000);
        this.scheduleSessionPersistRetry(delay);
      }
    }
  }

  /**
   * User sessions start from a stored session. The server persists rotated
   * state back through the internal credentials route so locks/restarts use
   * the latest cookies instead of the ones minted at sign-in.
   */
  private async connect(
    generation: number,
  ): Promise<{
    ig: InstagramClient;
    me: { pk: number; username: string; full_name: string };
  } | null> {
    const ig = this.clientFactory();
    applyInstagramRequestTimeout(ig, this.config.instagramRequestTimeoutMs);
    const session = this.credentialsValue.session;
    if (session === null) {
      throw new InstagramSignInRequiredError(
        "Finish the Instagram sign-in: press Sign in in the connection dialog.",
      );
    }
    try {
      await ig.state.deserialize(session);
    } catch (error) {
      if (generation !== this.generation || !this.running) return null;
      this.logger.warn(
        {
          accountId: this.accountId,
          error: error instanceof Error ? error.name : "unknown",
        },
        "stored Instagram session is no longer valid",
      );
      throw new InstagramSignInRequiredError(
        "The saved Instagram session expired. Sign in again from the connection dialog.",
      );
    }
    if (generation !== this.generation || !this.running) return null;
    // Sessions serialized by an older build carry the old library app
    // version and device sample; Instagram rejects those as unsupported.
    applyInstagramAndroidProfile(ig);
    // Always rebuild IGT:2 from the current cookie jar: a stale static header
    // would otherwise keep authenticating the pre-rotation cookies.
    syncInstagramAuthorizationFromCookies(ig);
    try {
      await instagramValidateSession(ig);
      if (generation !== this.generation || !this.running) return null;
      syncInstagramAuthorizationFromCookies(ig);
      const me = await instagramSelfUser(ig);
      if (generation !== this.generation || !this.running) return null;
      syncInstagramAuthorizationFromCookies(ig);
      return { ig, me };
    } catch (error) {
      if (generation !== this.generation || !this.running) return null;
      const failure = classifyInstagramFailure(error);
      this.logger.warn(
        { accountId: this.accountId, ...failureLogFields(failure) },
        "Instagram session validation failed",
      );
      // Network failures and interactive challenges are not an expired stored
      // session; let start() describe and retry them honestly.
      if (isNetworkOrTimeout(error) || failure.kind === "checkpoint") {
        throw error;
      }
      if (failure.kind === "logout") {
        throw new InstagramSignInRequiredError(
          "Instagram signed this session out. Sign in again to reconnect.",
        );
      }
      throw error;
    }
  }

  /**
   * Start the first inbox sync in the background and resolve once it settles
   * (success or handled failure). Never rejects: failures are logged and
   * retried by poll() so the session stays connected.
   */
  private beginInitialSync(generation: number): Promise<void> {
    this.syncing = true;
    return this.runInitialSync(generation).catch((error) => {
      if (generation !== this.generation) return;
      this.syncing = false;
      this.logger.warn(
        { accountId: this.accountId, error: safeErrorMessage(error) },
        "Instagram initial inbox sync failed",
      );
      if (this.running) {
        this.schedulePoll(this.retryBackoffMs(this.failures));
      }
    });
  }

  private async runInitialSync(generation: number): Promise<void> {
    let failed = false;
    try {
      await this.syncInbox(generation);
      if (generation !== this.generation || !this.running) return;
      this.failures = 0;
      if (!this.connected) {
        this.connected = true;
        this.setStatus("connected", this.selfId, this.displayName, null);
      }
    } catch (error) {
      if (generation !== this.generation || !this.running) return;
      failed = true;
      this.failures += 1;
      const failure = classifyInstagramFailure(error);
      if (failure.kind === "logout") {
        this.logger.warn(
          { accountId: this.accountId, ...failureLogFields(failure) },
          "Instagram session signed out",
        );
        this.connected = false;
        this.running = false;
        this.setStatus(
          "error",
          this.selfId,
          this.displayName,
          "Instagram signed this session out. Sign in again to reconnect.",
          "login_required",
        );
        return;
      }
      if (failure.kind === "checkpoint") {
        this.logger.warn(
          { accountId: this.accountId, ...failureLogFields(failure) },
          "Instagram session needs a security check",
        );
        this.connected = false;
        this.setStatus(
          "error",
          this.selfId,
          this.displayName,
          "Instagram wants a security check. Approve the login in the Instagram app, then reconnect.",
          "checkpoint_required",
        );
      } else {
        this.logger.warn(
          { accountId: this.accountId, ...failureLogFields(failure) },
          "Instagram initial inbox sync failed",
        );
      }
    } finally {
      if (generation === this.generation) this.syncing = false;
    }
    if (generation !== this.generation || !this.running) return;
    const backoff = failed
      ? this.retryBackoffMs(this.failures)
      : this.pollIntervalMs;
    this.schedulePoll(backoff);
  }

  private schedulePoll(delayMs = this.pollIntervalMs): void {
    if (!this.running) return;
    if (this.pollTimer !== null) clearTimeout(this.pollTimer);
    const generation = this.generation;
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      if (generation !== this.generation) return;
      void this.poll();
    }, delayMs);
    this.pollTimer.unref?.();
  }

  private async poll(): Promise<void> {
    if (!this.running) return;
    if (this.syncing || this.polling) {
      // An initial sync or another poll is already reading the inbox. Reschedule
      // instead of racing it with a second request.
      this.schedulePoll(this.pollIntervalMs);
      return;
    }
    const generation = this.generation;
    this.polling = true;
    try {
      await this.syncInbox(generation);
      if (generation !== this.generation) return;
      this.failures = 0;
      if (!this.connected) {
        this.connected = true;
        this.setStatus("connected", this.selfId, this.displayName, null);
      }
    } catch (error) {
      if (generation !== this.generation) return;
      this.failures += 1;
      const failure = classifyInstagramFailure(error);
      if (failure.kind === "logout") {
        this.logger.warn(
          { accountId: this.accountId, ...failureLogFields(failure) },
          "Instagram session signed out",
        );
        this.connected = false;
        this.running = false;
        this.setStatus(
          "error",
          this.selfId,
          this.displayName,
          "Instagram signed this session out. Sign in again to reconnect.",
          "login_required",
        );
        return;
      }
      if (failure.kind === "checkpoint") {
        this.logger.warn(
          { accountId: this.accountId, ...failureLogFields(failure) },
          "Instagram session needs a security check",
        );
        this.connected = false;
        this.setStatus(
          "error",
          this.selfId,
          this.displayName,
          "Instagram wants a security check. Approve the login in the Instagram app, then reconnect.",
          "checkpoint_required",
        );
      } else {
        this.logger.warn(
          { accountId: this.accountId, ...failureLogFields(failure) },
          "Instagram inbox poll failed",
        );
      }
    } finally {
      if (generation === this.generation) this.polling = false;
    }
    if (generation !== this.generation || !this.running) return;
    this.schedulePoll(this.retryBackoffMs(this.failures));
  }

  /* ----------------------------------------------------------------------- */
  /* Inbox                                                                   */
  /* ----------------------------------------------------------------------- */

  private async syncInbox(
    generation: number = this.generation,
    options: { maxPages?: number } = {},
  ): Promise<void> {
    const ig = this.ig;
    if (ig === null) return;
    const baseline = !this.stateInitialized;
    // Older inbox pages are only for the one-time first import (no persisted
    // state) or an explicit backfill (`maxPages`). Regular polls and reconnects
    // with a stored cursor fetch just the recent page.
    const maxPages = options.maxPages ?? (baseline ? MAX_INBOX_PAGES : 1);
    const backfill = options.maxPages !== undefined;
    const feed = ig.feed.directInbox();
    let pages = 0;
    let completed = false;
    try {
      do {
        if (generation !== this.generation || !this.running) return;
        const items = await feed.items();
        if (generation !== this.generation || !this.running) return;
        for (const raw of items) {
          if (generation !== this.generation || !this.running) return;
          await this.ingestThread(asRecord(raw), generation, { backfill });
        }
        pages += 1;
        if (pages >= maxPages) break;
      } while ((feed as unknown as { moreAvailable: boolean }).moreAvailable);
      completed = true;
    } finally {
      if (
        completed &&
        generation === this.generation &&
        this.running
      ) {
        if (!this.stateInitialized) {
          this.stateInitialized = true;
          this.stateInitializedAt = this.baselineMaxTimestampUs;
          this.stateDirty = true;
        }
      }
      if (generation === this.generation && this.running) {
        this.persistState();
        this.scheduleSessionPersist(this.sessionPersistIntervalMs);
      }
    }
  }

  private isGenerationActive(generation: number): boolean {
    return generation === this.generation && this.running;
  }

  private buildThread(raw: Json): ThreadInfo | null {
    const id = asId(raw["thread_id"]);
    if (id === null) return null;

    const adminIds = new Set<string>();
    for (const value of [
      ...asArray(raw["admin_user_ids"]),
      ...asArray(raw["admin_ids"]),
    ]) {
      const adminId = asId(value);
      if (adminId !== null) adminIds.add(adminId);
    }
    for (const value of asArray(raw["admin_users"])) {
      const admin = asRecord(value);
      const adminId = admin === null ? null : asId(admin["pk"] ?? admin["id"]);
      if (adminId !== null) adminIds.add(adminId);
    }
    const users = new Map<string, ThreadUser>();
    const previousUsers = this.threads.get(id)?.users;
    for (const entry of asArray(raw["users"])) {
      const user = asRecord(entry);
      if (user === null) continue;
      const userId = asId(user["pk"]);
      if (userId === null) continue;
      const previous = previousUsers?.get(userId);
      const directory = this.directoryUsers.get(userId);
      const rawUsername = asString(user["username"])?.trim() ?? "";
      const username =
        rawUsername ||
        previous?.username.trim() ||
        directory?.username?.trim() ||
        "";
      const fullName = asString(user["full_name"])?.trim() ?? "";
      const directoryTitle = directory?.title.trim() ?? "";
      const previousName =
        previous !== undefined && previous.name.trim() !== userId
          ? previous.name.trim()
          : "";
      const resolvedName =
        fullName !== ""
          ? fullName
          : rawUsername !== ""
            ? rawUsername
            : previousName !== ""
              ? previousName
              : directoryTitle !== "" && directoryTitle !== userId
                ? directoryTitle
                : username || previous?.name.trim() || directoryTitle || userId;
      const userIsAdmin =
        adminIds.has(userId) ||
        user["is_admin"] === true ||
        user["is_admin"] === 1;
      users.set(userId, {
        id: userId,
        name: resolvedName,
        username,
        avatarUrl: instagramAvatarUrl(user),
        ...(userIsAdmin ? { admin: "admin" } : {}),
      });
    }

    const explicitTitle = asString(raw["thread_title"])?.trim() ?? "";
    const others = [...users.values()].filter((user) => user.id !== this.selfId);
    const title =
      explicitTitle !== ""
        ? explicitTitle
        : others.length > 0
          ? others
              .map((user) => user.name || user.username || user.id)
              .join(", ")
          : (this.displayName ?? "Instagram");
    const kind: ChatKind =
      raw["is_group"] === true || others.length > 1 ? "group" : "direct";
    const lastActivityAt = igTimestamp(raw["last_activity_at"]);
    for (const user of users.values()) {
      if (user.id === this.selfId) continue;
      this.rememberThreadUser(user, lastActivityAt);
    }
    if (kind === "direct") {
      const peer = others[0];
      if (
        others.length === 1 &&
        peer !== undefined &&
        this.pendingPeers.has(peer.id) &&
        !this.threadPeers.has(id)
      ) {
        this.establishPeerAlias(peer.id, id);
      }
    }

    return { id, title, kind, users, lastActivityAt };
  }

  /** Fill in a missing or incomplete sender from cached thread/directory data. */
  private resolveThreadUser(thread: ThreadInfo, userId: string): ThreadUser {
    const existing = thread.users.get(userId);
    const directory = this.directoryUsers.get(userId);
    const existingName = existing?.name.trim() ?? "";
    const existingUsername = existing?.username.trim() ?? "";
    const directoryTitle = directory?.title.trim() ?? "";
    const directoryUsername = directory?.username?.trim() ?? "";
    const name =
      (existingName !== "" && existingName !== userId ? existingName : "") ||
      existingUsername ||
      (directoryTitle !== "" && directoryTitle !== userId
        ? directoryTitle
        : "") ||
      directoryUsername ||
      existingName ||
      directoryTitle ||
      userId;
    const username = existingUsername || directoryUsername;
    const avatarUrl = existing?.avatarUrl ?? directory?.avatar_url ?? null;
    const resolved: ThreadUser = {
      id: userId,
      name,
      username,
      avatarUrl,
      ...(existing?.admin === undefined ? {} : { admin: existing.admin }),
    };
    if (
      existing === undefined ||
      existing.name !== name ||
      existing.username !== username ||
      existing.avatarUrl !== avatarUrl
    ) {
      thread.users.set(userId, resolved);
    }
    return thread.users.get(userId) ?? resolved;
  }

  private async ingestThread(
    raw: Json | null,
    generation: number = this.generation,
    options: { backfill?: boolean } = {},
  ): Promise<void> {
    if (raw === null) return;
    const id = asId(raw["thread_id"]);
    if (id === null) return;
    if (this.leftThreads.has(id)) return;

    const thread = this.buildThread(raw);
    if (thread === null) return;
    this.threads.set(id, thread);

    const items = asArray(raw["items"])
      .map(asRecord)
      .filter((entry): entry is Json => entry !== null)
      .sort((left, right) => igTimestamp(left["timestamp"]) - igTimestamp(right["timestamp"]));

    const baseline = !this.stateInitialized;
    const backfill = options.backfill === true;
    const snapshotCursor = this.threadCursors.get(id);
    const initializedAtUs = this.stateInitializedAt;

    for (const item of items) {
      if (!this.isGenerationActive(generation)) return;
      const itemId = asId(item["item_id"]);
      const timestampUs = igTimestampMicros(item["timestamp"]);
      let historical = baseline || backfill;
      let skip = false;
      if (!baseline && !backfill && itemId !== null) {
        if (snapshotCursor !== undefined) {
          if (
            timestampUs < snapshotCursor.timestampUs ||
            (timestampUs === snapshotCursor.timestampUs &&
              itemId === snapshotCursor.itemId)
          ) {
            skip = true;
          }
        } else {
          historical = timestampUs <= initializedAtUs;
        }
      }
      await this.ingestItem(thread, item, generation, { historical, skip });
      if (itemId !== null) {
        if (baseline && timestampUs > this.baselineMaxTimestampUs) {
          this.baselineMaxTimestampUs = timestampUs;
        }
        this.updateThreadCursor(id, timestampUs, itemId);
      }
    }

    if (!this.isGenerationActive(generation)) return;
    this.emitReceipts(thread, raw["last_seen_at"]);
    this.emitGroupIfChanged(thread);
  }

  private async ingestItem(
    thread: ThreadInfo,
    item: Json,
    generation: number = this.generation,
    delivery: { historical: boolean; skip: boolean } = {
      historical: !this.stateInitialized,
      skip: false,
    },
  ): Promise<void> {
    const itemId = asId(item["item_id"]);
    if (itemId === null) return;

    const itemContext = itemClientContext(item);
    if (itemContext !== null) {
      this.recordClientContext(itemId, itemContext);
    }
    const reply = parseInstagramReply(item);
    if (reply.itemId !== null && reply.clientContext !== null) {
      this.recordClientContext(reply.itemId, reply.clientContext);
    }

    if (this.seen.has(itemId)) {
      const seenType = asString(item["item_type"]) ?? "unknown";
      // Polls mutate in place as votes come in; emit poll_update only when the
      // normalized snapshot changed.
      this.handlePollUpdateForSeenItem(thread, item, itemId, seenType);
      // A standalone poll_vote item references the poll it changed.
      if (seenType === "poll_vote" || seenType.includes("poll_vote")) {
        this.applyStandalonePollVote(thread, item, itemId);
      }
      // Instagram attaches reactions to the target item and updates it in
      // place, so an already-ingested message can still gain or lose chips.
      if (
        asRecord(item["reactions"]) !== null ||
        this.emittedReactions.has(itemId)
      ) {
        this.emitItemReactions(
          thread,
          item,
          itemId,
          isoFromIgTimestamp(item["timestamp"]),
          true,
        );
      }
      return;
    }
    if (delivery.skip) {
      this.markSeen(itemId);
      return;
    }
    this.markSeen(itemId);
    this.trimOutgoing();

    const type = asString(item["item_type"]) ?? "unknown";
    const timestamp = isoFromIgTimestamp(
      item["timestamp"] ??
        (isInstagramCallItemType(type) || type === "action_log"
          ? instagramCallTimestamp(item)
          : null),
    );
    const senderId = asId(item["user_id"]) ?? thread.id;
    const fromMe = senderId === this.selfId;
    const senderUser = fromMe
      ? undefined
      : this.resolveThreadUser(thread, senderId);
    const senderName = fromMe
      ? this.displayName?.trim() || senderId
      : senderUser?.name.trim() ||
        senderUser?.username.trim() ||
        senderId;

    if (type === "like" || type === "reaction") {
      const target =
        asId(asRecord(item["like"])?.["item_id"]) ??
        asId(asRecord(item["reaction"])?.["item_id"]);
      if (target !== null) {
        const emoji = asString(asRecord(item["reaction"])?.["emoji"]) ?? "❤";
        this.emitReaction(thread.id, target, emoji, senderId, timestamp, fromMe);
      }
      return;
    }
    this.itemTypes.set(itemId, type);
    if (this.itemTypes.size > 5_000) {
      for (const id of [...this.itemTypes.keys()].slice(0, 1_000)) {
        this.itemTypes.delete(id);
      }
    }

    const senderAvatar =
      senderUser?.avatarUrl ?? thread.users.get(senderId)?.avatarUrl ?? null;
    const base = {
      sender_remote_id: senderId,
      sender_name: senderName,
      ...(senderAvatar === null ? {} : { sender_avatar: senderAvatar }),
      timestamp,
      direction: fromMe ? ("outgoing" as const) : ("incoming" as const),
      view_once: isInstagramViewOnceItem(item, type),
      status: fromMe ? ("sent" as const) : ("delivered" as const),
      historical: delivery.historical,
      ...(reply.itemId === null ? {} : { reply_to_remote_id: reply.itemId }),
    };
    const metadata: Json = {
      platform: "instagram",
      item_id: itemId,
      item_type: type,
      thread_id: thread.id,
    };

    if (type === "poll_vote" || type.includes("poll_vote")) {
      if (this.applyStandalonePollVote(thread, item, itemId)) return;
    }
    if (isPollLikeItem(item, type)) {
      const poll = normalizeInstagramPoll(item, itemId);
      if (poll !== null) {
        const nativePollId = instagramPollNativeId(item, itemId);
        const signature = pollSnapshotSignature(poll);
        this.rememberInstagramPoll(itemId, thread.id, poll, nativePollId, signature);
        this.itemTypes.set(itemId, "poll");
        this.emitMessage(
          thread,
          {
            ...base,
            remote_id: itemId,
            kind: "poll",
            text: poll.question,
            poll,
          },
          metadata,
          timestamp,
        );
        this.emitItemReactions(thread, item, itemId, timestamp);
        return;
      }
      this.logger.debug(
        {
          accountId: this.accountId,
          itemType: type,
          shape: pollShapeKeys(item),
        },
        "unrecognized Instagram poll payload",
      );
    }

    if (isInstagramCallItemType(type)) {
      this.emitInstagramCall(
        thread,
        item,
        itemId,
        type,
        base,
        metadata,
        timestamp,
      );
      return;
    }

    if (type === "text") {
      const text = asString(item["text"]);
      if (text !== null) {
        this.emitMessage(thread, { ...base, remote_id: itemId, kind: "text", text }, metadata, timestamp);
        this.emitItemReactions(thread, item, itemId, timestamp);
      }
      return;
    }
    if (type === "link") {
      const text = asString(asRecord(item["link"])?.["text"]);
      this.emitMessage(
        thread,
        { ...base, remote_id: itemId, kind: "text", text: text ?? "🔗" },
        metadata,
        timestamp,
      );
      this.emitItemReactions(thread, item, itemId, timestamp);
      return;
    }
    if (type === "media" || type === "raven_media") {
      await this.emitMedia(
        thread,
        item,
        itemId,
        type,
        base,
        metadata,
        timestamp,
        generation,
      );
      if (!this.isGenerationActive(generation)) return;
      this.emitItemReactions(thread, item, itemId, timestamp);
      return;
    }
    if (type === "voice_media") {
      const audio = asRecord(
        asRecord(asRecord(item["voice_media"])?.["media"])?.["audio"],
      );
      const url = asString(audio?.["audio_src"]);
      const durationMs = instagramVoiceDurationMs(audio);
      if (url !== null && base.historical !== true) {
        await this.emitDownloadedMedia(
          thread,
          { url, type: "audio", kind: "voice", width: null, height: null },
          itemId,
          base,
          metadata,
          timestamp,
          false,
          durationMs,
          null,
          null,
          generation,
        );
        if (!this.isGenerationActive(generation)) return;
      } else {
        this.emitMessage(
          thread,
          { ...base, remote_id: itemId, kind: "text", text: "🎙 Voice message" },
          url !== null
            ? { ...metadata, media_skipped: "historical" }
            : metadata,
          timestamp,
        );
      }
      this.emitItemReactions(thread, item, itemId, timestamp);
      return;
    }
    if (type === "animated_media") {
      const fixed = asRecord(asRecord(asRecord(item["animated_media"])?.["images"])?.["fixed_height"]);
      const url = asString(fixed?.["url"]);
      if (url !== null && base.historical === true) {
        this.emitMessage(
          thread,
          { ...base, remote_id: itemId, kind: "text", text: "Sticker" },
          { ...metadata, media_skipped: "historical" },
          timestamp,
        );
        this.emitItemReactions(thread, item, itemId, timestamp);
        return;
      }
      if (url !== null) {
        await this.emitDownloadedMedia(
          thread,
          { url, type: "image", kind: "sticker", width: asNumber(fixed?.["width"]), height: asNumber(fixed?.["height"]) },
          itemId,
          base,
          metadata,
          timestamp,
          false,
          null,
          null,
          null,
          generation,
        );
        if (!this.isGenerationActive(generation)) return;
        this.emitItemReactions(thread, item, itemId, timestamp);
      }
      return;
    }
    if (type === "placeholder") {
      this.emitMessage(
        thread,
        {
          ...base,
          remote_id: itemId,
          kind: "system",
          text: "A disappearing message is no longer available.",
        },
        metadata,
        timestamp,
      );
      this.emitItemReactions(thread, item, itemId, timestamp);
      return;
    }
    if (type === "expired_placeholder") {
      this.emitMessage(
        thread,
        {
          ...base,
          remote_id: itemId,
          kind: "text",
          text: "This message is no longer available.",
        },
        metadata,
        timestamp,
      );
      this.emitItemReactions(thread, item, itemId, timestamp);
      return;
    }
    if (type === "action_log") {
      const action = parseInstagramActionLog(item);
      const description = action.text;
      if (description !== null) {
        const callStatus = callStatusFromActionLogDescription(description);
        if (callStatus !== null && hasInstagramCallFields(item)) {
          const isVideoOverride = /\bvideo\b/i.test(description)
            ? true
            : /\b(audio|voice)\b/i.test(description)
              ? false
              : undefined;
          this.emitInstagramCall(
            thread,
            item,
            itemId,
            type,
            base,
            metadata,
            timestamp,
            {
              statusOverride: callStatus,
              ...(isVideoOverride === undefined
                ? {}
                : { isVideoOverride }),
            },
          );
          return;
        }
      }
      if (
        description === null ||
        isGenericInstagramActionLogText(description)
      ) {
        // No-op/placeholder action_log: the item is already marked seen and
        // the thread cursor advances without emitting a synthetic divider.
        return;
      }
      const dedupeKey = instagramActionLogDedupeKey({
        threadId: thread.id,
        itemId,
        actionId: action.actionId,
        timestamp: item["timestamp"] ?? timestamp,
        text: description,
      });
      if (this.seen.has(dedupeKey)) return;
      this.markSeen(dedupeKey);
      const actionMetadata: Json = {
        ...metadata,
        activity_type: action.activityType,
        activity_actor_ids:
          action.actorIds.length > 0 ? action.actorIds : [senderId],
        ...(action.targetIds.length > 0
          ? { activity_target_ids: action.targetIds }
          : {}),
        ...(action.actionId === null ? {} : { activity_id: action.actionId }),
      };
      this.emitMessage(
        thread,
        {
          ...base,
          remote_id: itemId,
          kind: "system",
          text: description,
        },
        actionMetadata,
        timestamp,
      );
      this.emitItemReactions(thread, item, itemId, timestamp);
      return;
    }
    if (type === "reel_share" || type === "story_share") {
      const text = asString(asRecord(item["reel_share"])?.["text"]);
      this.emitMessage(
        thread,
        { ...base, remote_id: itemId, kind: "text", text: text ?? "Shared a story" },
        metadata,
        timestamp,
      );
      this.emitItemReactions(thread, item, itemId, timestamp);
      return;
    }
    if (type === "profile") {
      this.emitMessage(
        thread,
        { ...base, remote_id: itemId, kind: "text", text: "Shared a profile" },
        metadata,
        timestamp,
      );
      this.emitItemReactions(thread, item, itemId, timestamp);
      return;
    }
    if (type === "location") {
      this.emitMessage(
        thread,
        { ...base, remote_id: itemId, kind: "text", text: "Shared a location" },
        metadata,
        timestamp,
      );
      this.emitItemReactions(thread, item, itemId, timestamp);
      return;
    }
    if (type.startsWith("xma_") || type === "generic_xma") {
      await this.emitXmaShare(
        thread,
        item,
        type,
        itemId,
        base,
        metadata,
        timestamp,
        generation,
      );
      if (!this.isGenerationActive(generation)) return;
      this.emitItemReactions(thread, item, itemId, timestamp);
      return;
    }
    if (this.shouldLogShape(this.unknownItemLogAt, type)) {
      this.logger.warn(
        {
          accountId: this.accountId,
          itemType: type,
          ...unknownInstagramItemKeys(item),
        },
        "unhandled Instagram item type",
      );
    }
    this.emitMessage(
      thread,
      {
        ...base,
        remote_id: itemId,
        kind: "text",
        text: "Sent an attachment",
      },
      metadata,
      timestamp,
    );
    this.emitItemReactions(thread, item, itemId, timestamp);
  }

  private async emitXmaShare(
    thread: ThreadInfo,
    item: Json,
    type: string,
    itemId: string,
    base: Omit<BridgeMessage, "remote_id" | "kind">,
    metadata: Json,
    timestamp: string,
    generation: number,
  ): Promise<void> {
    const share = xmaShare(item, type);
    const enrichedMetadata: Json = {
      ...metadata,
      ...(share.url === null ? {} : { instagram_post_url: share.url }),
      ...(share.shortcode === null
        ? {}
        : { instagram_shortcode: share.shortcode }),
    };
    if (share.previewUrl !== null && base.historical !== true) {
      await this.emitDownloadedMedia(
        thread,
        {
          url: share.previewUrl,
          type: "image",
          kind: "image",
          width: share.previewWidth,
          height: share.previewHeight,
        },
        itemId,
        base,
        enrichedMetadata,
        timestamp,
        false,
        null,
        share.text,
        share.text,
        generation,
      );
      return;
    }
    this.emitMessage(
      thread,
      { ...base, remote_id: itemId, kind: "text", text: share.text },
      share.previewUrl !== null && base.historical === true
        ? { ...enrichedMetadata, media_skipped: "historical" }
        : enrichedMetadata,
      timestamp,
    );
  }

  private async emitMedia(
    thread: ThreadInfo,
    item: Json,
    itemId: string,
    type: string,
    base: Omit<BridgeMessage, "remote_id" | "kind">,
    metadata: Json,
    timestamp: string,
    generation: number,
  ): Promise<void> {
    const candidate = mediaCandidate(item);
    const caption =
      asString(item["text"]) ?? asString(item["caption"]);
    const viewOnce = isInstagramViewOnceItem(item, type);
    if (candidate === null) {
      this.emitMessage(
        thread,
        {
          ...base,
          remote_id: itemId,
          kind: "text",
          text:
            caption ??
            (viewOnce
              ? "View-once photo or video (already opened)"
              : "Media is not available"),
        },
        metadata,
        timestamp,
      );
      return;
    }
    if (base.historical === true) {
      // Historical media would block the event queue on downloads/uploads;
      // keep an honest placeholder row instead and avoid burning bandwidth.
      this.emitMessage(
        thread,
        {
          ...base,
          remote_id: itemId,
          kind: "text",
          text: (() => {
            const label = viewOnce
              ? "View-once photo or video (already opened)"
              : candidate.kind === "video"
                ? "🎥 Video"
                : "📷 Photo";
            return caption === null ? label : `${label}\n${caption}`;
          })(),
        },
        { ...metadata, media_skipped: "historical" },
        timestamp,
      );
      return;
    }
    await this.emitDownloadedMedia(
      thread,
      candidate,
      itemId,
      base,
      metadata,
      timestamp,
      viewOnce,
      null,
      null,
      caption,
      generation,
    );
  }

  private async emitDownloadedMedia(
    thread: ThreadInfo,
    candidate: {
      url: string;
      type: string;
      kind: MediaKind;
      width: number | null;
      height: number | null;
    },
    itemId: string,
    base: Omit<BridgeMessage, "remote_id" | "kind">,
    metadata: Json,
    timestamp: string,
    viewOnce: boolean,
    durationMs: number | null,
    fallbackText: string | null = null,
    caption: string | null = null,
    generation: number = this.generation,
  ): Promise<void> {
    try {
      const downloaded = await downloadIncomingAttachment(
        {
          type: candidate.type,
          url: candidate.url,
          mime_type: null,
          file_name: null,
        },
        {
          timeoutMs: this.config.mediaDownloadTimeoutMs,
          maxBytes: this.config.maxMediaBytes,
          allowedHosts: this.config.allowedMediaHosts,
        },
      );
      if (!this.isGenerationActive(generation)) return;
      const media = await this.server.uploadMedia(
        this.context.internalBaseUrl,
        this.accountId,
        {
          buffer: downloaded.buffer,
          kind:
            candidate.kind === "sticker"
              ? "image"
              : candidate.kind === "voice"
                ? "audio"
                : candidate.kind,
          mimeType: downloaded.contentType,
          fileName: downloaded.fileName,
          width: candidate.width,
          height: candidate.height,
          durationMs,
          viewOnce,
          ...(candidate.kind === "voice" ? { voiceNote: true } : {}),
        },
      );
      if (!this.isGenerationActive(generation)) return;
      this.emitMessage(
        thread,
        {
          ...base,
          remote_id: itemId,
          kind: candidate.kind === "voice" ? "voice" : media.kind,
          media,
          view_once: viewOnce,
          ...(caption === null ? {} : { text: caption }),
        },
        metadata,
        timestamp,
      );
    } catch (error) {
      if (!this.isGenerationActive(generation)) return;
      this.logger.warn(
        {
          accountId: this.accountId,
          itemId,
          error: safeErrorMessage(error),
        },
        "failed to archive an Instagram attachment",
      );
      if (fallbackText !== null) {
        this.emitMessage(
          thread,
          { ...base, remote_id: itemId, kind: "text", text: fallbackText },
          metadata,
          timestamp,
        );
        return;
      }
      this.emitMessage(
        thread,
        {
          ...base,
          remote_id: `${itemId}:unavailable`,
          kind: "text",
          text:
            candidate.kind === "voice"
              ? "🎙 Voice message"
              : "[Attachment could not be archived]",
        },
        { ...metadata, attachment_error: true },
        timestamp,
      );
    }
  }

  private shouldLogShape(map: Map<string, number>, key: string): boolean {
    const at = Date.now();
    const last = map.get(key);
    if (last !== undefined && at - last < UNKNOWN_SHAPE_LOG_INTERVAL_MS) {
      return false;
    }
    if (map.size >= UNKNOWN_SHAPE_LOG_MAX_KEYS && !map.has(key)) {
      const oldest = map.keys().next().value;
      if (oldest !== undefined) map.delete(oldest);
    }
    map.set(key, at);
    return true;
  }

  private emitInstagramCall(
    thread: ThreadInfo,
    item: Json,
    itemId: string,
    type: string,
    base: Omit<BridgeMessage, "remote_id" | "kind">,
    metadata: Json,
    timestamp: string,
    options: {
      statusOverride?: CallMessageStatus;
      isVideoOverride?: boolean;
    } = {},
  ): void {
    const parsed = parseInstagramCallItem(item, type, thread.kind === "group");
    const status = options.statusOverride ?? parsed.status;
    if (
      options.statusOverride === undefined &&
      !parsed.statusRecognized &&
      this.shouldLogShape(this.callShapeLogAt, type)
    ) {
      this.logger.warn(
        {
          accountId: this.accountId,
          itemType: type,
          ...unknownInstagramItemKeys(item),
        },
        "unrecognized Instagram call event; defaulted to started",
      );
    }
    const isVideo = options.isVideoOverride ?? parsed.isVideo;
    const callId = parsed.callId ?? itemId;
    const callInfo = {
      call_id: callId,
      status,
      is_video: isVideo,
      is_group: parsed.isGroup,
    };
    this.emitMessage(
      thread,
      {
        ...base,
        remote_id: itemId,
        kind: "call",
        text: null,
        call: callInfo,
      },
      {
        ...metadata,
        call_id: callId,
        status,
        is_video: isVideo,
        is_group: parsed.isGroup,
      },
      timestamp,
    );
    this.emitItemReactions(thread, item, itemId, timestamp);
  }

  private emitMessage(
    thread: ThreadInfo,
    message: BridgeMessage,
    metadata: Json,
    timestamp: string,
  ): void {
    void timestamp;
    const avatar = threadAvatarUrl(thread, this.selfId);
    const externalId = this.externalIdForThread(thread.id);
    this.emit(
      "message",
      {
        chat: {
          remote_id: externalId,
          title: thread.title,
          kind: thread.kind,
          ...(avatar === null ? {} : { avatar_url: avatar }),
        },
        message,
        raw_metadata: metadata,
      },
      makeEventId(this.accountId, "message", `${thread.id}:${message.remote_id}`),
    );
  }

  async instagramFeed(cursor: string | null): Promise<InstagramFeedPage> {
    const ig = this.requireBrowseReady();
    try {
      return await fetchInstagramFeed(ig, cursor);
    } catch (error) {
      throw this.browseError(error, "feed");
    }
  }

  async instagramReels(cursor: string | null): Promise<InstagramReelsPage> {
    const ig = this.requireBrowseReady();
    try {
      return await fetchInstagramReels(ig, cursor, (error) =>
        this.isFatalBrowseError(error),
      );
    } catch (error) {
      throw this.browseError(error, "reels");
    }
  }

  async instagramMedia(shortcode: string): Promise<InstagramReelItem> {
    const ig = this.requireBrowseReady();
    try {
      return await resolveInstagramMedia(ig, shortcode);
    } catch (error) {
      throw this.browseError(error, "media");
    }
  }

  async instagramStories(): Promise<InstagramStoriesPage> {
    const ig = this.requireBrowseReady();
    try {
      return await fetchInstagramStories(ig, (error) =>
        this.isFatalBrowseError(error),
      );
    } catch (error) {
      throw this.browseError(error, "stories");
    }
  }

  async instagramUserStory(pk: string): Promise<InstagramStoryTrayItem | null> {
    const userPk = normalizeInstagramUserPk(pk);
    if (userPk === null) {
      throw new BadRequestError("user_pk must be a numeric Instagram user pk");
    }
    const ig = this.requireBrowseReady();
    try {
      return await resolveInstagramUserStory(ig, userPk);
    } catch (error) {
      throw this.browseError(error, "stories");
    }
  }

  /** Like or unlike an Instagram feed/reel post. Input may be pk, id, or shortcode. */
  async likeMedia(
    mediaIdOrPk: string,
    liked: boolean,
  ): Promise<InstagramMediaLikeResult> {
    const mediaId = this.resolveMediaActionId(mediaIdOrPk);
    const ig = this.requireBrowseReady();
    const action: InstagramMediaAction = liked ? "like" : "unlike";
    const moduleInfo = { module_name: "feed_timeline" } as const;
    try {
      const body = liked
        ? await ig.media.like({ mediaId, moduleInfo, d: 1 })
        : await ig.media.unlike({ mediaId, moduleInfo, d: 0 });
      const outcome = classifyInstagramMediaActionBody(body, action);
      if (outcome === "not_found") {
        throw new NotFoundError("Instagram media not found.");
      }
      if (outcome === "rejected") {
        throw new Error("Instagram rejected the media action");
      }
      return { status: "ok", media_id: mediaId, liked };
    } catch (error) {
      if (isIdempotentInstagramMediaActionError(error, action)) {
        return { status: "ok", media_id: mediaId, liked };
      }
      throw this.mediaActionError(error, action);
    }
  }

  /** Save or unsave an Instagram feed/reel post. Input may be pk, id, or shortcode. */
  async saveMedia(
    mediaIdOrPk: string,
    saved: boolean,
  ): Promise<InstagramMediaSaveResult> {
    const mediaId = this.resolveMediaActionId(mediaIdOrPk);
    const ig = this.requireBrowseReady();
    const action: InstagramMediaAction = saved ? "save" : "unsave";
    try {
      const body = saved
        ? await ig.media.save(mediaId)
        : await ig.media.unsave(mediaId);
      const outcome = classifyInstagramMediaActionBody(body, action);
      if (outcome === "not_found") {
        throw new NotFoundError("Instagram media not found.");
      }
      if (outcome === "rejected") {
        throw new Error("Instagram rejected the media action");
      }
      return { status: "ok", saved };
    } catch (error) {
      if (isIdempotentInstagramMediaActionError(error, action)) {
        return { status: "ok", saved };
      }
      throw this.mediaActionError(error, action);
    }
  }

  async mediaComments(
    mediaIdOrPk: string,
    cursor: string | null,
  ): Promise<InstagramCommentsPage> {
    const mediaId = this.resolveMediaActionId(mediaIdOrPk);
    const ig = this.requireBrowseReady();
    try {
      return await fetchInstagramComments(ig, mediaId, cursor);
    } catch (error) {
      throw this.mediaActionError(error, "comments");
    }
  }

  async mediaCommentReplies(
    mediaIdOrPk: string,
    commentId: string,
    cursor: string | null,
  ): Promise<InstagramCommentRepliesPage> {
    const mediaId = this.resolveMediaActionId(mediaIdOrPk);
    const ig = this.requireBrowseReady();
    try {
      return await fetchInstagramCommentReplies(ig, mediaId, commentId, cursor);
    } catch (error) {
      throw this.mediaActionError(error, "replies");
    }
  }

  /** Publish one comment. Never retried here or by any caller. */
  async postMediaComment(
    request: InstagramCommentRequest,
  ): Promise<InstagramCommentResult> {
    const mediaId = this.resolveMediaActionId(request.media_id);
    const ig = this.requireBrowseReady();
    try {
      const comment = await postInstagramComment(
        ig,
        mediaId,
        request.text,
        request.reply_to_comment_id,
        {
          pk: this.selfId ?? "",
          username: this.credentialsValue.username ?? "",
          full_name: this.displayName ?? "",
          avatar_url: null,
        },
      );
      return { comment };
    } catch (error) {
      throw this.mediaActionError(error, "comment");
    }
  }

  /**
   * Report watched reels to Instagram. This is optional telemetry, so a
   * refusal never touches the session state: if the session really ended, the
   * inbox poll will find out on its own.
   */
  async markReelsSeen(mediaIds: string[]): Promise<void> {
    // Keep full `pk_authorid` ids; only shortcodes need decoding.
    const ids = mediaIds.map((id) =>
      /^\d+(_\d+)?$/.test(id) ? id : this.resolveMediaActionId(id),
    );
    const ig = this.requireBrowseReady();
    try {
      await writeInstagramReelsSeen(ig, ids);
    } catch (error) {
      if (error instanceof BridgeError) throw error;
      const { kind, statusCode } = classifyInstagramFailure(error);
      this.logger.warn(
        {
          accountId: this.accountId,
          kind,
          statusCode,
          error: safeErrorMessage(error),
        },
        "Instagram did not accept the watched reels",
      );
      if (kind === "rate_limited") {
        throw new RateLimitedError(
          "Instagram is rate limiting requests; try again shortly.",
        );
      }
      throw new BridgeUnavailableError(
        "Instagram did not accept the watched reels.",
        502,
      );
    }
  }

  private resolveMediaActionId(mediaIdOrPk: string): string {
    const mediaId = normalizeInstagramMediaId(mediaIdOrPk);
    if (mediaId === null) {
      throw new BadRequestError(
        "media_id must be an Instagram media pk, id, or shortcode",
      );
    }
    return mediaId;
  }

  private failInstagramAuth(
    message: string,
    code: "login_required" | "checkpoint_required" = "login_required",
  ): UnauthorizedError {
    if (this.running || this.connected) {
      this.connected = false;
      this.running = false;
      this.setStatus("error", this.selfId, this.displayName, message, code);
    }
    return new UnauthorizedError(message);
  }

  private mediaActionError(
    error: unknown,
    action: InstagramMediaAction | "comments" | "replies" | "comment",
  ): Error {
    if (error instanceof BridgeError) return error;
    const failure = classifyInstagramFailure(error);
    if (failure.kind === "logout") {
      return this.failInstagramAuth(
        "Instagram signed this session out. Sign in again to reconnect.",
        "login_required",
      );
    }
    if (failure.kind === "checkpoint") {
      return this.failInstagramAuth(
        "Instagram wants a security check. Approve the login in the Instagram app, then reconnect.",
        "checkpoint_required",
      );
    }
    const response = asRecord(asRecord(error)?.["response"]);
    const statusCode = asNumber(response?.["statusCode"]);
    if (failure.kind === "rate_limited") {
      return new RateLimitedError(
        "Instagram is rate limiting requests; try again shortly.",
      );
    }
    if (isInstagramMediaUnavailableError(error)) {
      return new NotFoundError("Instagram media not found.");
    }
    const request = asRecord(response?.["request"]);
    const requestPath = asString(asRecord(request?.["uri"])?.["path"]);
    this.logger.warn(
      {
        accountId: this.accountId,
        action,
        statusCode,
        requestPath,
        error: safeErrorMessage(error),
      },
      "Instagram media action failed",
    );
    return new BridgeUnavailableError(
      "Instagram could not complete the media action right now.",
      502,
    );
  }

  private requireBrowseReady(): InstagramClient {
    if (!this.running || !this.connected || this.ig === null) {
      throw new UnauthorizedError(
        this.statusValue.last_error ??
          "Instagram account is not connected. Sign in again to browse.",
      );
    }
    return this.ig;
  }

  private isBrowseAuthFailure(error: unknown): boolean {
    return isAuthFailure(error);
  }

  private isFatalBrowseError(error: unknown): boolean {
    if (
      this.isBrowseAuthFailure(error) ||
      error instanceof IgCheckpointError ||
      error instanceof IgActionSpamError
    ) {
      return true;
    }
    const response = asRecord(asRecord(error)?.["response"]);
    return asNumber(response?.["statusCode"]) === 429;
  }

  private browseError(
    error: unknown,
    kind: "feed" | "reels" | "media" | "stories",
  ): Error {
    if (error instanceof BridgeError) return error;
    const failure = classifyInstagramFailure(error);
    if (failure.kind === "logout") {
      return this.failInstagramAuth(
        "Instagram signed this session out. Sign in again to reconnect.",
        "login_required",
      );
    }
    if (failure.kind === "checkpoint") {
      return this.failInstagramAuth(
        "Instagram wants a security check. Approve the login in the Instagram app, then reconnect.",
        "checkpoint_required",
      );
    }
    const response = asRecord(asRecord(error)?.["response"]);
    const statusCode = asNumber(response?.["statusCode"]);
    if (kind === "media" && statusCode === 404) {
      return new NotFoundError("Instagram media not found.");
    }
    if (
      error instanceof IgActionSpamError ||
      asNumber(response?.["statusCode"]) === 429
    ) {
      return new BridgeUnavailableError(
        "Instagram is rate limiting requests; try again shortly.",
        429,
      );
    }
    this.logger.warn(
      {
        accountId: this.accountId,
        kind,
        error:
          error instanceof InstagramReelsUnavailableError ||
          error instanceof InstagramStoriesUnavailableError
            ? safeErrorMessage(error.cause)
            : safeErrorMessage(error),
      },
      "Instagram browse request failed",
    );
    return new BridgeUnavailableError(
      kind === "feed"
        ? "Instagram feed is unavailable right now."
        : kind === "reels"
          ? "Instagram reels are unavailable right now."
          : kind === "stories"
            ? "Instagram stories are unavailable right now."
            : "Instagram media is unavailable right now.",
      502,
    );
  }

  /**
   * Current avatar URL for a chat or sender.
   *
   * Returns `null` only when the avatar is confidently absent (group thread,
   * or an inbox/user record with no picture). When the answer is unknown
   * because a refresh failed, this throws `BridgeUnavailableError` (HTTP 503)
   * so the server keeps its short-lived "unknown" cache instead of storing
   * "no avatar" for the long absent-avatar TTL.
   */
  async profilePicture(remoteId: string): Promise<string | null> {
    const cached = this.profileLookup(remoteId);
    if (cached.emptyByDesign) return null;
    if (cached.url !== null && !profileUrlExpired(cached.url)) {
      return cached.url;
    }
    const refreshed = await this.refreshProfile(remoteId);
    if (refreshed.kind === "url") return refreshed.url;
    if (refreshed.kind === "absent") return null;
    throw new BridgeUnavailableError(
      "Instagram profile picture is temporarily unavailable.",
      503,
    );
  }

  /**
   * The inbox only carries a 150 px photo; the original comes from the user's
   * profile. Falls back to the inbox photo, including for groups, which have
   * no single owner. The large URL is never remembered as the list photo.
   */
  async fullProfilePicture(remoteId: string): Promise<string | null> {
    const thread = this.threads.get(remoteId);
    const peer =
      thread === undefined
        ? remoteId
        : thread.kind === "direct"
          ? [...thread.users.keys()].find((id) => id !== this.selfId)
          : undefined;
    if (
      peer !== undefined &&
      // Thread ids are much longer numbers than user ids.
      /^\d{1,20}$/.test(peer) &&
      this.ig !== null &&
      this.running &&
      this.connected
    ) {
      try {
        const user = asRecord(await this.ig.user.info(peer));
        const url = user === null ? null : instagramFullAvatarUrl(user);
        if (url !== null) return url;
      } catch (error) {
        this.logger.debug(
          { accountId: this.accountId, error: safeErrorMessage(error) },
          "Instagram full profile photo lookup failed",
        );
      }
    }
    return this.profilePicture(remoteId);
  }

  /* ----------------------------------------------------------------------- */
  /* Directory search and direct chat resolution                             */
  /* ----------------------------------------------------------------------- */

  async searchDirectory(
    query: string,
    limit: number,
  ): Promise<DirectoryContact[]> {
    const bounded = Math.min(Math.max(Math.trunc(limit), 1), 50);
    const needle = foldSearch(query.trim());
    const entries = [...this.directoryUsers.values()].filter(
      (entry) => entry.remote_id !== this.selfId,
    );
    if (needle === "") {
      return [...entries]
        .sort((left, right) => right.lastActivityMs - left.lastActivityMs)
        .slice(0, bounded)
        .map((entry) => this.directoryContactForEntry(entry));
    }
    const handle = needle.replace(/^@/, "");
    const matches = entries.filter(
      (entry) =>
        foldSearch(entry.title).includes(needle) ||
        foldSearch(entry.username ?? "").includes(handle) ||
        entry.remote_id.includes(needle),
    );
    const exactCached = entries.some(
      (entry) => (entry.username ?? "").toLowerCase() === handle,
    );
    let apiContact: DirectoryContact | null = null;
    if (
      !exactCached &&
      isInstagramUsernameQuery(handle)
    ) {
      apiContact = await this.lookupUsernameForSearch(handle);
    }
    // Use the latest cached fields after the API lookup (it may refresh a pk
    // that was also in the cached match list).
    const result = matches.map((entry) =>
      this.directoryContactForEntry(
        this.directoryUsers.get(entry.remote_id) ?? entry,
      ),
    );
    if (
      apiContact !== null &&
      apiContact.remote_id !== this.selfId &&
      !result.some((contact) => contact.remote_id === apiContact.remote_id)
    ) {
      // An exact API username hit belongs at the top of the results.
      const exact = (apiContact.username ?? "").toLowerCase() === handle;
      if (exact) result.unshift(apiContact);
      else result.push(apiContact);
    }
    return result.slice(0, bounded);
  }

  private directoryContactForEntry(
    entry: DirectoryUserEntry,
  ): DirectoryContact {
    const existingThread = this.findDirectThreadForPeer(entry.remote_id);
    const threadId =
      this.peerThreads.get(entry.remote_id) ?? existingThread?.id;
    return directoryContactFromEntry(entry, {
      existing_chat:
        threadId !== undefined || this.peerThreads.has(entry.remote_id),
      ...(threadId === undefined ? {} : { thread_id: threadId }),
    });
  }

  async resolveDirectChat(
    request: DirectChatRequest,
  ): Promise<DirectChatResult> {
    const ig = this.requireReady();
    const rawRemoteId = request.remote_id?.trim() ?? "";
    const rawUserId = request.user_id?.trim() ?? "";
    const rawUsername = (request.username?.trim() ?? "").replace(/^@/, "");
    const rawPhone = request.phone?.trim() ?? "";
    const fallbackTitle = request.title?.trim() ?? "";
    if (
      rawRemoteId === "" &&
      rawUserId === "" &&
      rawUsername === "" &&
      rawPhone === ""
    ) {
      throw new InvalidRequestError(
        "one of remote_id, user_id, username, or phone is required",
      );
    }
    if (rawUsername !== "" && !isInstagramUsernameQuery(rawUsername)) {
      throw new InvalidRequestError(
        "username must be a valid Instagram handle",
      );
    }
    const selfUsername = (this.credentialsValue.username ?? "").toLowerCase();
    if (
      rawUsername !== "" &&
      selfUsername !== "" &&
      rawUsername.toLowerCase() === selfUsername
    ) {
      throw new InvalidRequestError(
        "cannot open a direct chat with the signed-in account",
      );
    }

    if (rawRemoteId !== "" && this.threads.has(rawRemoteId)) {
      const thread = this.threads.get(rawRemoteId);
      if (thread !== undefined) {
        if (thread.kind !== "direct") {
          throw new InvalidRequestError(
            "remote_id must refer to a direct chat thread",
          );
        }
        const external = this.externalIdForThread(rawRemoteId);
        const user = this.otherThreadUser(thread);
        const entry =
          user === undefined ? undefined : this.directoryUsers.get(user.id);
        const title =
          (fallbackTitle !== "" ? fallbackTitle : undefined) ??
          entry?.title ??
          (user?.name !== undefined && user.name !== ""
            ? user.name
            : undefined) ??
          (user?.username !== undefined && user.username !== ""
            ? user.username
            : undefined) ??
          external;
        return {
          chat: directChatInfoFrom({
            remote_id: external,
            title,
            username: entry?.username ?? user?.username ?? undefined,
            avatar_url:
              entry?.avatar_url ?? user?.avatarUrl ?? undefined,
          }),
          created: false,
        };
      }
    }

    const peerIdInput = rawUserId !== "" ? rawUserId : rawRemoteId;
    let peer: DirectoryUserEntry | null = null;
    let checkedNoThread = false;
    if (peerIdInput !== "") {
      if (!/^\d+$/.test(peerIdInput)) {
        throw new InvalidRequestError(
          "remote_id/user_id must be a numeric Instagram user id or thread id",
        );
      }
      if (this.selfId !== null && peerIdInput === this.selfId) {
        throw new InvalidRequestError(
          "cannot open a direct chat with the signed-in account",
        );
      }
      const aliasedThread = this.peerThreads.get(peerIdInput);
      if (aliasedThread !== undefined) {
        const cached = this.directoryUsers.get(peerIdInput);
        const thread = this.threads.get(aliasedThread);
        const user = thread === undefined ? undefined : this.otherThreadUser(thread);
        const title =
          (fallbackTitle !== "" ? fallbackTitle : undefined) ??
          cached?.title ??
          user?.name ??
          user?.username ??
          peerIdInput;
        return {
          chat: directChatInfoFrom({
            remote_id: peerIdInput,
            title,
            username: cached?.username ?? user?.username ?? undefined,
            avatar_url: cached?.avatar_url ?? user?.avatarUrl ?? undefined,
          }),
          created: false,
        };
      }
      if (this.pendingPeers.has(peerIdInput)) {
        const cachedThread = this.findDirectThreadForPeer(peerIdInput);
        if (cachedThread !== null) {
          if (!this.threadPeers.has(cachedThread.id)) {
            this.establishPeerAlias(peerIdInput, cachedThread.id);
            this.persistState(true);
          }
          const entry = this.directoryUsers.get(peerIdInput);
          const user = this.otherThreadUser(cachedThread);
          return {
            chat: directChatInfoFrom({
              remote_id: this.externalIdForThread(cachedThread.id),
              title:
                (fallbackTitle !== "" ? fallbackTitle : undefined) ??
                entry?.title ??
                user?.name ??
                user?.username ??
                peerIdInput,
              username: entry?.username ?? user?.username ?? undefined,
              avatar_url:
                entry?.avatar_url ?? user?.avatarUrl ?? undefined,
            }),
            created: false,
          };
        }
        const entry = this.directoryUsers.get(peerIdInput);
        return {
          chat: directChatInfoFrom({
            remote_id: peerIdInput,
            title:
              (fallbackTitle !== "" ? fallbackTitle : undefined) ??
              entry?.title ??
              (rawUsername !== "" ? rawUsername : peerIdInput),
            username: entry?.username ?? (rawUsername || undefined),
            avatar_url: entry?.avatar_url,
          }),
          created: true,
          needs_send: true,
        };
      }
      if (rawUsername !== "") {
        const cachedByName = [...this.directoryUsers.values()].find(
          (entry) =>
            (entry.username ?? "").toLowerCase() === rawUsername.toLowerCase(),
        );
        if (cachedByName !== undefined) {
          if (cachedByName.remote_id !== peerIdInput) {
            throw new InvalidRequestError(
              "username does not match remote_id",
            );
          }
          peer = cachedByName;
        } else {
          const resolved = await this.lookupInstagramUsername(rawUsername);
          if (resolved.remote_id !== peerIdInput) {
            throw new InvalidRequestError(
              "username does not match remote_id",
            );
          }
          peer = resolved;
        }
      } else {
        const cached = this.directoryUsers.get(peerIdInput);
        if (cached !== undefined) {
          peer = cached;
        } else {
          // The caller may hold a pk from a directory result the bridge has
          // not cached since a restart. An existing thread proves the peer
          // exists and gives us its profile from the participant list.
          const existingThreadId = await this.lookupDirectThreadByParticipants(
            ig,
            peerIdInput,
          );
          if (existingThreadId !== null) {
            const entry =
              this.directoryUsers.get(peerIdInput) ?? {
                remote_id: peerIdInput,
                title:
                  fallbackTitle !== "" ? fallbackTitle : peerIdInput,
                lastActivityMs: 0,
              };
            const external = this.externalIdForThread(existingThreadId);
            return {
              chat: directChatInfoFrom({
                remote_id: external,
                title: entry.title,
                username: entry.username,
                avatar_url: entry.avatar_url,
              }),
              created: false,
            };
          }
          checkedNoThread = true;
          peer = await this.lookupInstagramUserById(peerIdInput);
        }
      }
    } else if (rawUsername !== "") {
      const cached = [...this.directoryUsers.values()].find(
        (entry) =>
          (entry.username ?? "").toLowerCase() === rawUsername.toLowerCase(),
      );
      peer = cached ?? (await this.lookupInstagramUsername(rawUsername));
    } else {
      throw new UnsupportedError(
        "Instagram direct chat resolution does not support phone numbers",
      );
    }

    if (peer === null) {
      throw new NotFoundError("Instagram user not found");
    }
    if (this.selfId !== null && peer.remote_id === this.selfId) {
      throw new InvalidRequestError(
        "cannot open a direct chat with the signed-in account",
      );
    }
    const titleOverride = fallbackTitle === "" ? undefined : fallbackTitle;
    const peerInfo = {
      remote_id: peer.remote_id,
      title: titleOverride ?? peer.title,
      username: peer.username,
      avatar_url: peer.avatar_url,
    };

    if (this.peerThreads.has(peer.remote_id)) {
      return {
        chat: directChatInfoFrom({ ...peerInfo, remote_id: peer.remote_id }),
        created: false,
      };
    }
    if (this.pendingPeers.has(peer.remote_id)) {
      const cachedThread = this.findDirectThreadForPeer(peer.remote_id);
      if (cachedThread !== null) {
        if (!this.threadPeers.has(cachedThread.id)) {
          this.establishPeerAlias(peer.remote_id, cachedThread.id);
          this.persistState(true);
        }
        return {
          chat: directChatInfoFrom({
            ...peerInfo,
            remote_id: this.externalIdForThread(cachedThread.id),
          }),
          created: false,
        };
      }
      return {
        chat: directChatInfoFrom(peerInfo),
        created: true,
        needs_send: true,
      };
    }
    const existingCached = this.findDirectThreadForPeer(peer.remote_id);
    if (existingCached !== null) {
      const external = this.externalIdForThread(existingCached.id);
      return {
        chat: directChatInfoFrom({ ...peerInfo, remote_id: external }),
        created: false,
      };
    }
    const threadId = checkedNoThread
      ? null
      : await this.lookupDirectThreadByParticipants(ig, peer.remote_id);
    if (threadId !== null) {
      return {
        chat: directChatInfoFrom({
          ...peerInfo,
          remote_id: this.externalIdForThread(threadId),
        }),
        created: false,
      };
    }
    this.pendingPeers.add(peer.remote_id);
    this.stateDirty = true;
    this.persistState(true);
    return {
      chat: directChatInfoFrom(peerInfo),
      created: true,
      needs_send: true,
    };
  }

  private rememberThreadUser(user: ThreadUser, lastActivityMs: number): void {
    if (user.id === this.selfId) return;
    const username =
      user.username.trim() === "" ? undefined : user.username.trim();
    const title =
      user.name.trim() !== ""
        ? user.name.trim()
        : username ?? user.id;
    this.rememberDirectoryUser({
      remote_id: user.id,
      title,
      ...(username === undefined ? {} : { username }),
      ...(user.avatarUrl === null ? {} : { avatar_url: user.avatarUrl }),
      lastActivityMs,
    });
  }

  private rememberRawInstagramUser(raw: Json): DirectoryUserEntry | null {
    const pk = asId(raw["pk"]) ?? asId(raw["id"]);
    if (pk === null) return null;
    const usernameRaw = asString(raw["username"])?.trim() ?? "";
    const username = usernameRaw === "" ? undefined : usernameRaw;
    const fullName = asString(raw["full_name"])?.trim() ?? "";
    const title = fullName !== "" ? fullName : username ?? pk;
    const avatar = instagramAvatarUrl(raw);
    this.rememberDirectoryUser({
      remote_id: pk,
      title,
      ...(username === undefined ? {} : { username }),
      ...(avatar === null ? {} : { avatar_url: avatar }),
      lastActivityMs: 0,
    });
    if (avatar !== null) this.rememberUserAvatar(pk, avatar);
    return this.directoryUsers.get(pk) ?? null;
  }

  private rememberDirectoryUser(entry: DirectoryUserEntry): void {
    if (entry.remote_id === "" || entry.remote_id === this.selfId) return;
    const existing = this.directoryUsers.get(entry.remote_id);
    if (existing === undefined) {
      this.directoryUsers.set(entry.remote_id, entry);
    } else {
      const entryTitle = entry.title.trim() === "" ? entry.remote_id : entry.title.trim();
      const existingHasRealName =
        existing.title !== existing.remote_id &&
        (existing.username === undefined ||
          existing.title.toLowerCase() !== existing.username.toLowerCase());
      const incomingIsUsername =
        entry.username !== undefined &&
        entryTitle.toLowerCase() === entry.username.toLowerCase();
      const nextTitle =
        existingHasRealName && (incomingIsUsername || entryTitle === entry.remote_id)
          ? existing.title
          : entryTitle;
      const merged: DirectoryUserEntry = {
        remote_id: entry.remote_id,
        title: nextTitle,
        ...(entry.username ?? existing.username) === undefined
          ? {}
          : { username: entry.username ?? existing.username },
        ...(entry.avatar_url ?? existing.avatar_url) === undefined
          ? {}
          : { avatar_url: entry.avatar_url ?? existing.avatar_url },
        lastActivityMs: Math.max(existing.lastActivityMs, entry.lastActivityMs),
      };
      this.directoryUsers.delete(entry.remote_id);
      this.directoryUsers.set(entry.remote_id, merged);
    }
    if (this.directoryUsers.size > MAX_DIRECTORY_USERS) {
      for (const id of [...this.directoryUsers.keys()].slice(
        0,
        this.directoryUsers.size - MAX_DIRECTORY_USERS + 500,
      )) {
        this.directoryUsers.delete(id);
      }
    }
  }

  private async lookupUsernameForSearch(
    username: string,
  ): Promise<DirectoryContact | null> {
    const ig = this.ig;
    if (ig === null || !this.running || !this.connected) return null;
    if (Date.now() < this.lookupBlockedUntil) return null;
    if (!this.searchLookupLimiter.tryAcquire()) return null;
    if (typeof ig.user.usernameinfo !== "function") return null;
    try {
      const raw = await this.instagramLookupWithTimeout(
        ig.user.usernameinfo(username),
      );
      const record = asRecord(raw);
      if (record === null) return null;
      const entry = this.rememberRawInstagramUser(record);
      return entry === null ? null : this.directoryContactForEntry(entry);
    } catch (error) {
      const info = this.classifyInstagramLookupError(error);
      if (info.spam || info.status === 429) {
        this.lookupBlockedUntil = Date.now() + RATE_LIMIT_BLOCK_MS;
      }
      this.logger.debug(
        {
          accountId: this.accountId,
          statusCode: info.status,
          error: safeErrorMessage(error),
        },
        "Instagram directory username lookup failed",
      );
      return null;
    }
  }

  private async lookupInstagramUsername(
    username: string,
  ): Promise<DirectoryUserEntry> {
    this.acquireUserLookup();
    const ig = this.requireReady();
    if (typeof ig.user.usernameinfo !== "function") {
      throw new BridgeUnavailableError(
        "Instagram username lookup is unavailable",
        502,
      );
    }
    try {
      const raw = await this.instagramLookupWithTimeout(
        ig.user.usernameinfo(username),
      );
      const record = asRecord(raw);
      if (record === null) throw new NotFoundError("Instagram user not found");
      const pk = asId(record["pk"]) ?? asId(record["id"]);
      if (pk !== null && this.selfId !== null && pk === this.selfId) {
        throw new InvalidRequestError(
          "cannot open a direct chat with the signed-in account",
        );
      }
      const entry = this.rememberRawInstagramUser(record);
      if (entry === null) throw new NotFoundError("Instagram user not found");
      return entry;
    } catch (error) {
      throw this.instagramLookupFailure(error, "Instagram user not found");
    }
  }

  private async lookupInstagramUserById(
    pk: string,
    usernameHint?: string,
  ): Promise<DirectoryUserEntry> {
    this.acquireUserLookup();
    const ig = this.requireReady();
    try {
      const raw = await this.instagramLookupWithTimeout(ig.user.info(pk));
      const record = asRecord(raw);
      if (record === null) throw new NotFoundError("Instagram user not found");
      let entry = this.rememberRawInstagramUser(record);
      if (entry === null) {
        entry = {
          remote_id: pk,
          title:
            usernameHint !== undefined && usernameHint !== ""
              ? usernameHint
              : pk,
          ...(usernameHint !== undefined && usernameHint !== ""
            ? { username: usernameHint }
            : {}),
          lastActivityMs: 0,
        };
        this.rememberDirectoryUser(entry);
        entry = this.directoryUsers.get(pk) ?? entry;
      }
      return entry;
    } catch (error) {
      throw this.instagramLookupFailure(error, "Instagram user not found");
    }
  }

  private acquireUserLookup(): void {
    if (
      Date.now() < this.lookupBlockedUntil ||
      !this.userLookupLimiter.tryAcquire()
    ) {
      throw new RateLimitedError(
        "Instagram contact lookups are rate limited; try again shortly",
      );
    }
  }

  private classifyInstagramLookupError(error: unknown): InstagramApiErrorInfo {
    if (error instanceof BridgeError) {
      return {
        status:
          error.code === "rate_limited"
            ? 429
            : error.code === "not_found"
              ? 404
              : error.code === "unauthorized"
                ? 401
                : null,
        spam: error.code === "rate_limited",
        notFound: error.code === "not_found",
        unauthorized: error.code === "unauthorized",
      };
    }
    const response = asRecord(asRecord(error)?.["response"]);
    const status = asNumber(response?.["statusCode"]);
    const failure = classifyInstagramFailure(error);
    return {
      status,
      spam: error instanceof IgActionSpamError || status === 429,
      notFound: status === 404,
      unauthorized: failure.kind === "logout",
    };
  }

  private instagramLookupFailure(
    error: unknown,
    notFoundMessage: string,
  ): BridgeError {
    if (error instanceof BridgeError) return error;
    const info = this.classifyInstagramLookupError(error);
    if (info.spam || info.status === 429) {
      this.lookupBlockedUntil = Date.now() + RATE_LIMIT_BLOCK_MS;
      return new RateLimitedError(
        "Instagram is rate limiting requests; try again shortly",
      );
    }
    if (info.unauthorized) {
      return new UnauthorizedError(
        "Instagram signed this session out. Sign in again to reconnect.",
      );
    }
    if (info.notFound) return new NotFoundError(notFoundMessage);
    this.logger.debug(
      {
        accountId: this.accountId,
        statusCode: info.status,
        error: safeErrorMessage(error),
      },
      "Instagram contact lookup failed",
    );
    return new BridgeUnavailableError("Instagram contact lookup failed", 502);
  }

  private instagramLookupWithTimeout<T>(promise: Promise<T>): Promise<T> {
    const timeoutMs = this.config.instagramRequestTimeoutMs;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return promise;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new BridgeUnavailableError("Instagram request timed out", 502));
      }, timeoutMs);
      timer.unref?.();
      promise.then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (error: unknown) => {
          clearTimeout(timer);
          reject(error);
        },
      );
    });
  }

  private findDirectThreadForPeer(pk: string): ThreadInfo | null {
    for (const thread of this.threads.values()) {
      if (thread.kind !== "direct") continue;
      if (thread.users.has(pk)) return thread;
    }
    return null;
  }

  private otherThreadUser(thread: ThreadInfo): ThreadUser | undefined {
    for (const user of thread.users.values()) {
      if (user.id !== this.selfId) return user;
    }
    return undefined;
  }

  private async lookupDirectThreadByParticipants(
    ig: InstagramClient,
    pk: string,
  ): Promise<string | null> {
    const repository = ig.directThread as unknown as {
      getByParticipants?: (recipients: string[]) => Promise<unknown>;
    };
    if (typeof repository.getByParticipants !== "function") return null;
    if (Date.now() < this.lookupBlockedUntil) {
      throw new RateLimitedError(
        "Instagram is rate limiting requests; try again shortly",
      );
    }
    if (!this.threadLookupLimiter.tryAcquire()) {
      throw new RateLimitedError(
        "Instagram conversation lookups are rate limited; try again shortly",
      );
    }
    try {
      const response = await this.instagramLookupWithTimeout(
        repository.getByParticipants([pk]),
      );
      const record = asRecord(response);
      const rawThread = asRecord(record?.["thread"]);
      if (rawThread === null) return null;
      const threadId = asId(rawThread["thread_id"]);
      if (threadId === null) return null;
      const thread = this.buildThread(rawThread);
      if (thread !== null && !this.threads.has(threadId)) {
        this.threads.set(threadId, thread);
      }
      return threadId;
    } catch (error) {
      const info = this.classifyInstagramLookupError(error);
      if (info.notFound) return null;
      if (info.spam || info.status === 429) {
        this.lookupBlockedUntil = Date.now() + RATE_LIMIT_BLOCK_MS;
        throw new RateLimitedError(
          "Instagram is rate limiting requests; try again shortly",
        );
      }
      if (info.unauthorized) {
        throw new UnauthorizedError(
          "Instagram signed this session out. Sign in again to reconnect.",
        );
      }
      this.logger.debug(
        {
          accountId: this.accountId,
          statusCode: info.status,
          error: safeErrorMessage(error),
        },
        "Instagram conversation lookup failed",
      );
      throw new BridgeUnavailableError(
        "Instagram conversation lookup failed",
        502,
      );
    }
  }

  private externalIdForThread(threadId: string): string {
    return this.threadPeers.get(threadId) ?? threadId;
  }

  /** Translate a server chat remote id (peer pk alias) to the real thread id. */
  private threadIdForRemote(remoteId: string): string {
    return this.peerThreads.get(remoteId) ?? remoteId;
  }

  private establishPeerAlias(peerId: string, threadId: string): void {
    this.peerThreads.set(peerId, threadId);
    this.threadPeers.set(threadId, peerId);
    this.pendingPeers.delete(peerId);
    this.stateDirty = true;
  }

  private profileLookup(remoteId: string): {
    found: boolean;
    emptyByDesign: boolean;
    url: string | null;
  } {
    const thread = this.threads.get(remoteId);
    if (thread !== undefined) {
      if (thread.kind !== "direct") {
        return { found: true, emptyByDesign: true, url: null };
      }
      return {
        found: true,
        emptyByDesign: false,
        url: threadAvatarUrl(thread, this.selfId),
      };
    }
    for (const candidate of this.threads.values()) {
      const user = candidate.users.get(remoteId);
      if (user !== undefined) {
        return {
          found: true,
          emptyByDesign: false,
          url: user.avatarUrl,
        };
      }
    }
    const known = this.knownUserAvatars.get(remoteId);
    if (known !== undefined) {
      return { found: true, emptyByDesign: false, url: known };
    }
    const directoryEntry = this.directoryUsers.get(remoteId);
    if (directoryEntry?.avatar_url !== undefined) {
      return { found: true, emptyByDesign: false, url: directoryEntry.avatar_url };
    }
    return { found: false, emptyByDesign: false, url: null };
  }

  /**
   * Fetch one recent inbox page to refresh cached thread/user avatar URLs.
   * Bounded to one request per remote id per cooldown, coalesced while the
   * same id is in flight, and globally rate-limited so an avatar proxy burst
   * cannot become an inbox storm.
   */
  private async refreshProfile(remoteId: string): Promise<ProfileRefreshResult> {
    const inFlight = this.profileRefreshInFlight.get(remoteId);
    if (inFlight !== undefined) return inFlight;
    const ig = this.ig;
    if (ig === null || !this.running || !this.connected) {
      // Cannot ask Instagram anything: the avatar may exist, so this is not
      // evidence of absence.
      return { kind: "transient" };
    }
    const now = Date.now();
    const freshCached = (): ProfileRefreshResult | null => {
      const lookup = this.profileLookup(remoteId);
      return lookup.url !== null && !profileUrlExpired(lookup.url)
        ? { kind: "url", url: lookup.url }
        : null;
    };
    const previous = this.profileRefreshAt.get(remoteId);
    if (previous !== undefined && now - previous < PROFILE_REFRESH_MIN_INTERVAL_MS) {
      return freshCached() ?? { kind: "transient" };
    }
    if (now - this.lastProfileRefreshAt < PROFILE_REFRESH_GLOBAL_MIN_INTERVAL_MS) {
      return freshCached() ?? { kind: "transient" };
    }
    this.profileRefreshAt.delete(remoteId);
    this.profileRefreshAt.set(remoteId, now);
    this.lastProfileRefreshAt = now;
    if (this.profileRefreshAt.size > MAX_PROFILE_REFRESH_TRACKED) {
      for (const id of [...this.profileRefreshAt.keys()].slice(
        0,
        this.profileRefreshAt.size - MAX_PROFILE_REFRESH_TRACKED + 100,
      )) {
        this.profileRefreshAt.delete(id);
      }
    }
    const task = (async (): Promise<ProfileRefreshResult> => {
      const generation = this.generation;
      try {
        await this.refreshThreadsFromInbox(ig);
      } catch (error) {
        this.logger.debug(
          { accountId: this.accountId, error: safeErrorMessage(error) },
          "Instagram profile refresh failed",
        );
        return { kind: "transient" };
      }
      if (generation !== this.generation || !this.running || !this.connected) {
        // The refresh was abandoned (stop/reconnect); its silence is not
        // evidence that the avatar is absent.
        return { kind: "transient" };
      }
      const lookup = this.profileLookup(remoteId);
      if (lookup.url !== null && !profileUrlExpired(lookup.url)) {
        return { kind: "url", url: lookup.url };
      }
      if (lookup.emptyByDesign) return { kind: "absent" };
      let infoUnconfirmed = false;
      if (/^\d+$/.test(remoteId)) {
        try {
          const raw = await ig.user.info(remoteId);
          const user = asRecord(raw);
          const avatar = user === null ? null : instagramAvatarUrl(user);
          if (user !== null) this.rememberRawInstagramUser(user);
          if (avatar !== null) {
            this.rememberUserAvatar(remoteId, avatar);
            return { kind: "url", url: avatar };
          }
          if (user === null) infoUnconfirmed = true;
        } catch (error) {
          infoUnconfirmed = true;
          this.logger.debug(
            { accountId: this.accountId, error: safeErrorMessage(error) },
            "Instagram profile info lookup failed",
          );
        }
      }
      // An inbox record with no avatar is positive evidence of absence. An
      // expired URL (we know an avatar exists) or an unknown id whose info
      // lookup failed is not: report it as transient instead.
      if (lookup.url !== null) return { kind: "transient" };
      if (lookup.found) return { kind: "absent" };
      if (infoUnconfirmed) return { kind: "transient" };
      return { kind: "absent" };
    })();
    this.profileRefreshInFlight.set(remoteId, task);
    try {
      return await task;
    } finally {
      if (this.profileRefreshInFlight.get(remoteId) === task) {
        this.profileRefreshInFlight.delete(remoteId);
      }
    }
  }

  private async refreshThreadsFromInbox(ig: InstagramClient): Promise<void> {
    if (this.profileRefreshPromise !== null) {
      return this.profileRefreshPromise;
    }
    const generation = this.generation;
    let request: Promise<void>;
    request = (async () => {
      const page = await ig.feed.directInbox().items();
      if (
        generation !== this.generation ||
        !this.running ||
        !this.connected
      ) {
        return;
      }
      for (const raw of page) {
        const record = asRecord(raw);
        if (record === null) continue;
        const id = asId(record["thread_id"]);
        if (id === null || this.leftThreads.has(id)) continue;
        const thread = this.buildThread(record);
        if (thread !== null) this.threads.set(id, thread);
      }
    })().finally(() => {
      if (this.profileRefreshPromise === request) {
        this.profileRefreshPromise = null;
      }
    });
    this.profileRefreshPromise = request;
    return request;
  }

  private rememberUserAvatar(remoteId: string, avatarUrl: string): void {
    this.knownUserAvatars.delete(remoteId);
    this.knownUserAvatars.set(remoteId, avatarUrl);
    if (this.knownUserAvatars.size > MAX_PROFILE_REFRESH_TRACKED) {
      for (const id of [...this.knownUserAvatars.keys()].slice(
        0,
        this.knownUserAvatars.size - MAX_PROFILE_REFRESH_TRACKED + 100,
      )) {
        this.knownUserAvatars.delete(id);
      }
    }
    for (const thread of this.threads.values()) {
      const user = thread.users.get(remoteId);
      if (user !== undefined) user.avatarUrl = avatarUrl;
    }
  }

  private loadSyncState(): void {
    if (this.stateLoaded) return;
    this.stateLoaded = true;
    let state: InstagramSyncState | null;
    try {
      state = this.stateStore.load(this.accountId);
    } catch (error) {
      this.logger.warn(
        { accountId: this.accountId, error: safeErrorMessage(error) },
        "could not load Instagram sync state",
      );
      return;
    }
    if (state === null) return;
    this.stateInitialized = state.initialized;
    this.stateInitializedAt = state.initializedAt;
    this.seen.clear();
    for (const id of state.seen.slice(-MAX_SEEN_ITEMS)) this.seen.add(id);
    this.threadCursors.clear();
    for (const [threadId, cursor] of Object.entries(state.threads).slice(
      -MAX_THREAD_CURSORS,
    )) {
      this.threadCursors.set(threadId, {
        timestampUs: cursor.timestampUs,
        itemId: cursor.itemId,
      });
    }
    this.clientContexts.clear();
    for (const [itemId, context] of Object.entries(state.clientContexts).slice(
      -MAX_CLIENT_CONTEXTS,
    )) {
      this.clientContexts.set(itemId, context);
    }
    this.peerThreads.clear();
    this.threadPeers.clear();
    this.pendingPeers.clear();
    for (const [threadId, peerId] of Object.entries(
      state.peerAliases ?? {},
    )) {
      if (threadId === "" || !/^\d+$/.test(peerId)) continue;
      this.peerThreads.set(peerId, threadId);
      this.threadPeers.set(threadId, peerId);
    }
    for (const peerId of state.pendingPeers ?? []) {
      if (/^\d+$/.test(peerId)) this.pendingPeers.add(peerId);
    }
  }

  /**
   * Flush the sync state to the store.
   *
   * Polling marks state dirty on every new item, but rewriting the whole JSON
   * synchronously on every poll is wasteful. Unless forced, writes are
   * throttled; the state stays dirty and the next poll after the interval (or
   * `stop()`) writes it. On a crash at most one interval of cursors is lost,
   * which only means a few already-seen items are re-checked on restart.
   */
  private persistState(force = false): void {
    if (!this.stateDirty) return;
    const now = Date.now();
    if (!force && now - this.lastPersistedAt < STATE_PERSIST_MIN_INTERVAL_MS) {
      return;
    }
    const state: InstagramSyncState = {
      version: 1,
      initialized: this.stateInitialized,
      initializedAt: this.stateInitializedAt,
      seen: [...this.seen],
      threads: Object.fromEntries(this.threadCursors),
      clientContexts: Object.fromEntries(this.clientContexts),
      peerAliases: Object.fromEntries(this.threadPeers),
      pendingPeers: [...this.pendingPeers],
      updatedAt: nowIso(),
    };
    try {
      this.stateStore.save(this.accountId, state);
      this.stateDirty = false;
      this.lastPersistedAt = now;
    } catch (error) {
      this.logger.warn(
        { accountId: this.accountId, error: safeErrorMessage(error) },
        "could not persist Instagram sync state",
      );
    }
  }

  private markSeen(itemId: string): void {
    if (this.seen.has(itemId)) return;
    this.seen.add(itemId);
    this.stateDirty = true;
    if (this.seen.size > MAX_SEEN_ITEMS) {
      for (const id of [...this.seen].slice(0, this.seen.size - MAX_SEEN_ITEMS + 1_000)) {
        this.seen.delete(id);
      }
    }
  }

  private recordClientContext(itemId: string, context: string): void {
    if (context === "" || this.clientContexts.get(itemId) === context) return;
    this.clientContexts.delete(itemId);
    this.clientContexts.set(itemId, context);
    this.stateDirty = true;
    if (this.clientContexts.size > MAX_CLIENT_CONTEXTS) {
      for (const id of [...this.clientContexts.keys()].slice(
        0,
        this.clientContexts.size - MAX_CLIENT_CONTEXTS + 1_000,
      )) {
        this.clientContexts.delete(id);
      }
    }
  }

  private updateThreadCursor(
    threadId: string,
    timestampUs: number,
    itemId: string,
  ): void {
    const previous = this.threadCursors.get(threadId);
    if (
      previous !== undefined &&
      (previous.timestampUs > timestampUs ||
        (previous.timestampUs === timestampUs && previous.itemId === itemId))
    ) {
      return;
    }
    this.threadCursors.delete(threadId);
    this.threadCursors.set(threadId, { timestampUs, itemId });
    this.stateDirty = true;
    if (this.threadCursors.size > MAX_THREAD_CURSORS) {
      for (const id of [...this.threadCursors.keys()].slice(
        0,
        this.threadCursors.size - MAX_THREAD_CURSORS + 200,
      )) {
        this.threadCursors.delete(id);
      }
    }
  }

  /**
   * Emit reactions attached to an item (`item.reactions`). On first ingest
   * every reaction is emitted (seeding history); on later polls only added
   * and removed chips are emitted, so a live reaction on an old message lands
   * without re-sending unchanged ones.
   */
  private emitItemReactions(
    thread: ThreadInfo,
    item: Json,
    itemId: string,
    fallbackTimestamp: string,
    incremental = false,
  ): void {
    const reactions = asRecord(item["reactions"]);
    const current = new Map<
      string,
      { emoji: string; senderId: string; timestamp: string }
    >();
    const add = (senderId: string | null, emoji: string | null, timestamp: string) => {
      if (senderId === null || emoji === null) return;
      current.set(`${senderId}:${emoji}`, { emoji, senderId, timestamp });
    };
    if (reactions !== null) {
      for (const raw of asArray(reactions["emojis"])) {
        const entry = asRecord(raw);
        if (entry === null) continue;
        const timestamp =
          entry["timestamp"] === undefined || entry["timestamp"] === null
            ? fallbackTimestamp
            : isoFromIgTimestamp(entry["timestamp"]);
        add(
          asId(entry["sender_id"]) ?? asId(entry["user_id"]),
          asString(entry["emoji"]),
          timestamp,
        );
      }
      for (const raw of asArray(reactions["likes"])) {
        const entry = asRecord(raw);
        const senderId =
          (entry === null
            ? null
            : (asId(entry["sender_id"]) ?? asId(entry["user_id"]) ?? asId(entry["pk"]))) ??
          asId(raw);
        const rawTimestamp = entry?.["timestamp"];
        const timestamp =
          rawTimestamp === undefined || rawTimestamp === null
            ? fallbackTimestamp
            : isoFromIgTimestamp(rawTimestamp);
        add(senderId, "❤", timestamp);
      }
    }

    const previous = this.emittedReactions.get(itemId);
    if (incremental && previous !== undefined) {
      // Removals first so a switched emoji replaces cleanly on the server.
      for (const [key, old] of previous) {
        if (current.has(key)) continue;
        this.emitReaction(
          thread.id,
          itemId,
          old.emoji,
          old.senderId,
          old.timestamp,
          old.senderId === this.selfId,
          true,
        );
      }
      for (const [key, next] of current) {
        if (previous.has(key)) continue;
        this.emitReaction(
          thread.id,
          itemId,
          next.emoji,
          next.senderId,
          next.timestamp,
          next.senderId === this.selfId,
          false,
        );
      }
    } else {
      for (const entry of current.values()) {
        this.emitReaction(
          thread.id,
          itemId,
          entry.emoji,
          entry.senderId,
          entry.timestamp,
          entry.senderId === this.selfId,
          false,
        );
      }
    }

    if (current.size === 0) {
      this.emittedReactions.delete(itemId);
    } else {
      this.emittedReactions.set(itemId, current);
      if (this.emittedReactions.size > 5_000) {
        for (const id of [...this.emittedReactions.keys()].slice(0, 1_000)) {
          this.emittedReactions.delete(id);
        }
      }
    }
  }

  private emitReaction(
    threadId: string,
    messageId: string,
    emoji: string,
    senderId: string,
    timestamp: string,
    fromMe: boolean,
    remove = false,
  ): void {
    const externalId = this.externalIdForThread(threadId);
    this.emit(
      "reaction",
      {
        chat_remote_id: externalId,
        message_remote_id: messageId,
        emoji,
        sender_remote_id: senderId,
        timestamp,
        ...(remove ? { remove: true } : {}),
        ...(fromMe ? { from_me: true } : {}),
      },
      makeEventId(
        this.accountId,
        "reaction",
        `${threadId}:${messageId}:${senderId}:${emoji}:${remove ? "remove" : "add"}:${timestamp}`,
      ),
      timestamp,
    );
  }

  private emitReceipts(thread: ThreadInfo, lastSeen: unknown): void {
    const seen = asRecord(lastSeen);
    if (seen === null) return;
    for (const [userId, value] of Object.entries(seen)) {
      if (userId === this.selfId) continue;
      const itemId = asId(asRecord(value)?.["item_id"]);
      if (itemId === null) continue;
      const known = this.outgoingItems.get(itemId);
      if (
        known === undefined ||
        !(
          known.threadId === thread.id ||
          known.threadId === this.externalIdForThread(thread.id) ||
          this.threadIdForRemote(known.threadId) === thread.id
        )
      ) {
        continue;
      }
      const previous = this.lastSeenByUser.get(userId);
      if (previous === itemId) continue;
      this.lastSeenByUser.set(userId, itemId);
      const timestamp = isoFromIgTimestamp(asRecord(value)?.["timestamp"]);
      const data: ReceiptEventData = {
        chat_remote_id: this.externalIdForThread(thread.id),
        message_remote_ids: [itemId],
        status: "read",
        timestamp,
      };
      this.emit(
        "receipt",
        data,
        makeEventId(this.accountId, "receipt", `${thread.id}:${userId}:${itemId}`),
        timestamp,
      );
    }
  }

  private trimOutgoing(): void {
    if (this.outgoingItems.size <= 2_000) return;
    const drop = [...this.outgoingItems.keys()].slice(0, 1_000);
    for (const id of drop) this.outgoingItems.delete(id);
  }

  /* ----------------------------------------------------------------------- */
  /* Helpers                                                                 */
  /* ----------------------------------------------------------------------- */

  private instagramSendFailure(error: unknown, action: string): BridgeError {
    if (error instanceof BridgeError) return error;
    if (error instanceof UnsupportedCapabilityError) return error;
    const response = asRecord(asRecord(error)?.["response"]);
    const status =
      error instanceof InstagramBroadcastError
        ? error.statusCode
        : error instanceof InstagramMediaUploadError
          ? error.statusCode
          : asNumber(response?.["statusCode"]);
    const path =
      error instanceof InstagramBroadcastError
        ? error.operation
        : error instanceof InstagramMediaUploadError
          ? error.operation
          : asString(
              asRecord(asRecord(response?.["request"])?.["uri"])?.["path"],
            );
    this.logger.warn(
      {
        accountId: this.accountId,
        action,
        statusCode: status,
        requestPath: path,
        error: safeErrorMessage(error),
      },
      "Instagram send failed",
    );
    if (
      error instanceof IgActionSpamError ||
      status === 429
    ) {
      return new BridgeUnavailableError(
        "Instagram is rate limiting requests; try again shortly.",
        429,
      );
    }
    if (
      error instanceof IgLoginRequiredError ||
      error instanceof IgUserHasLoggedOutError ||
      status === 401
    ) {
      return new UnauthorizedError(
        "Instagram signed this session out. Sign in again to reconnect.",
      );
    }
    if (error instanceof InstagramBroadcastError) {
      // Keep the rejection message status/path-only: response bodies can echo
      // user content or tokens.
      return new BridgeUnavailableError(
        `Instagram did not accept the ${action} (${error.operation}, HTTP ${error.statusCode}, ${error.reason}).`,
        502,
      );
    }
    if (status === 404) {
      return new BridgeUnavailableError(
        `Instagram rejected the ${action} request (HTTP 404).`,
        502,
      );
    }
    if (status !== null) {
      return new BridgeUnavailableError(
        `Instagram did not accept the ${action} (HTTP ${status}).`,
        502,
      );
    }
    return new BridgeUnavailableError(
      `Instagram did not accept the ${action}.`,
      502,
    );
  }

  private rememberInstagramPoll(
    itemId: string,
    threadId: string,
    poll: PollState,
    nativePollId: string,
    signature: string,
  ): void {
    this.instagramPolls.delete(itemId);
    this.instagramPolls.set(itemId, {
      threadId,
      poll,
      nativePollId,
      signature,
    });
    this.instagramPollIndex.set(poll.id, itemId);
    if (this.instagramPolls.size > 2_000) {
      for (const id of [...this.instagramPolls.keys()].slice(0, 500)) {
        const removed = this.instagramPolls.get(id);
        if (removed !== undefined) this.instagramPollIndex.delete(removed.poll.id);
        this.instagramPolls.delete(id);
      }
    }
  }

  private findInstagramPoll(
    messageRemoteId: string | null,
    pollId: string | null,
  ): {
    messageId: string;
    threadId: string;
    poll: PollState;
    nativePollId: string;
  } | null {
    let itemId: string | null = null;
    if (messageRemoteId !== null && this.instagramPolls.has(messageRemoteId)) {
      itemId = messageRemoteId;
    } else if (pollId !== null) {
      itemId = this.instagramPollIndex.get(pollId) ?? null;
      if (itemId === null && this.instagramPolls.has(pollId)) itemId = pollId;
    }
    if (itemId === null) {
      for (const [id, entry] of this.instagramPolls) {
        if (
          (messageRemoteId !== null && entry.nativePollId === messageRemoteId) ||
          (pollId !== null && entry.nativePollId === pollId)
        ) {
          itemId = id;
          break;
        }
      }
    }
    if (itemId === null) return null;
    const entry = this.instagramPolls.get(itemId);
    if (entry === undefined) return null;
    return {
      messageId: itemId,
      threadId: entry.threadId,
      poll: entry.poll,
      nativePollId: entry.nativePollId,
    };
  }

  private resolvePollOption(
    rawValue: unknown,
    poll: PollState,
  ): PollState["options"][number] | null {
    if (rawValue === undefined || rawValue === null) return null;
    const record = asRecord(rawValue);
    if (record !== null) {
      return (
        this.resolvePollOption(record["option_id"], poll) ??
        this.resolvePollOption(record["id"], poll) ??
        this.resolvePollOption(record["option_index"], poll) ??
        this.resolvePollOption(record["option"], poll) ??
        this.resolvePollOption(record["option_text"], poll) ??
        this.resolvePollOption(record["text"], poll)
      );
    }
    if (Array.isArray(rawValue)) {
      for (const entry of rawValue) {
        const resolved = this.resolvePollOption(entry, poll);
        if (resolved !== null) return resolved;
      }
      return null;
    }
    const id = asId(rawValue);
    if (id !== null) {
      const direct = poll.options.find(
        (option) => option.id === id || option.text === id,
      );
      if (direct !== undefined) return direct;
      const prefixed = poll.options.find(
        (option) => `opt-${option.id}` === id || option.id === `opt-${id}`,
      );
      if (prefixed !== undefined) return prefixed;
    }
    const number = asNumber(rawValue);
    if (number !== null && Number.isInteger(number)) {
      // Payloads use both 0-based option indexes and 1-based numeric ids.
      const byIndex = poll.options[number] ?? poll.options[number - 1] ?? null;
      if (byIndex !== null) return byIndex;
    }
    const text = asString(rawValue);
    if (text !== null) {
      return poll.options.find((option) => option.text === text) ?? null;
    }
    return null;
  }

  /** Apply a voter's full ballot transition to the cached poll totals. */
  private updatePollTally(
    poll: PollState,
    previousOptionIds: string[],
    nextOptionIds: string[],
  ): void {
    const previous = new Set(previousOptionIds);
    const next = new Set(nextOptionIds);
    for (const total of poll.totals) {
      if (previous.has(total.option_id) && !next.has(total.option_id)) {
        total.count = Math.max(0, total.count - 1);
      } else if (!previous.has(total.option_id) && next.has(total.option_id)) {
        total.count += 1;
      }
    }
  }

  private handlePollUpdateForSeenItem(
    thread: ThreadInfo,
    item: Json,
    itemId: string,
    type: string,
  ): void {
    if (!isPollLikeItem(item, type)) return;
    if (type.includes("poll_vote")) return;
    const poll = normalizeInstagramPoll(item, itemId);
    if (poll === null) return;
    const signature = pollSnapshotSignature(poll);
    const existing = this.instagramPolls.get(itemId);
    if (existing !== undefined && existing.signature === signature) return;
    const nativePollId = instagramPollNativeId(item, itemId);
    this.rememberInstagramPoll(itemId, thread.id, poll, nativePollId, signature);
    this.emitPollUpdate(thread.id, itemId, poll, signature);
  }

  private applyStandalonePollVote(
    thread: ThreadInfo,
    item: Json,
    voteItemId: string,
  ): boolean {
    if (this.appliedPollVotes.has(voteItemId)) return true;
    const container =
      asRecord(item["poll_vote"]) ?? asRecord(item["vote"]) ?? item;
    const pollRef =
      asId(container["poll_id"]) ??
      asId(container["poll_item_id"]) ??
      asId(item["poll_id"]) ??
      asId(item["replied_to_item_id"]) ??
      asId(container["item_id"]) ??
      asId(container["target_item_id"]);
    if (pollRef === null) return false;
    const found = this.findInstagramPoll(pollRef, pollRef);
    if (found === null) return false;
    const rawOptions: unknown[] = [];
    const addValue = (value: unknown): void => {
      if (value === undefined || value === null) return;
      if (Array.isArray(value)) {
        for (const entry of value) addValue(entry);
        return;
      }
      if (typeof value === "string") {
        const trimmed = value.trim();
        if (trimmed === "") return;
        if (trimmed.startsWith("[")) {
          try {
            const parsed: unknown = JSON.parse(trimmed);
            if (Array.isArray(parsed)) {
              for (const entry of parsed) addValue(entry);
              return;
            }
          } catch {
            // Plain text that happens to start with "[".
          }
        }
        rawOptions.push(trimmed);
        return;
      }
      rawOptions.push(value);
    };
    const arrayFields = [
      "option_ids",
      "option_indexes",
      "options",
      "selected_options",
      "choices",
      "answers",
    ];
    let hadArrayField = false;
    for (const field of arrayFields) {
      const value = container[field] ?? item[field];
      if (value !== undefined && value !== null) {
        hadArrayField = true;
        addValue(value);
      }
    }
    if (!hadArrayField) {
      const scalarFields = [
        "option_id",
        "option_index",
        "option",
        "option_text",
        "selected_option",
        "choice",
        "vote",
      ];
      for (const field of scalarFields) {
        const value = container[field] ?? item[field];
        if (value !== undefined && value !== null) {
          addValue(value);
          break;
        }
      }
    }
    const selected: PollState["options"][number][] = [];
    const seenIds = new Set<string>();
    for (const rawOption of rawOptions) {
      const option = this.resolvePollOption(rawOption, found.poll);
      if (option !== null && !seenIds.has(option.id)) {
        seenIds.add(option.id);
        selected.push(option);
      }
    }
    if (selected.length === 0) return false;
    const voterId =
      asId(item["user_id"]) ??
      asId(container["user_id"]) ??
      asId(container["voter_id"]) ??
      asId(item["sender_id"]) ??
      "unknown";
    const voterName = thread.users.get(voterId)?.name;
    const voters = found.poll.voters ?? [];
    const previous = voters.find((voter) => voter.id === voterId);
    const nextOptionIds = selected.map((option) => option.id);
    this.updatePollTally(
      found.poll,
      previous?.options ?? [],
      nextOptionIds,
    );
    found.poll.voters = [
      ...voters.filter((voter) => voter.id !== voterId),
      {
        id: voterId,
        ...(voterName === undefined ? {} : { name: voterName }),
        options: nextOptionIds,
      },
    ];
    const signature = pollSnapshotSignature(found.poll);
    this.rememberInstagramPoll(
      found.messageId,
      found.threadId,
      found.poll,
      found.nativePollId,
      signature,
    );
    this.appliedPollVotes.add(voteItemId);
    if (this.appliedPollVotes.size > 5_000) {
      for (const id of [...this.appliedPollVotes].slice(0, 1_000)) {
        this.appliedPollVotes.delete(id);
      }
    }
    this.emitPollUpdate(thread.id, found.messageId, found.poll, signature);
    return true;
  }

  private emitPollUpdate(
    threadId: string,
    messageId: string,
    poll: PollState,
    signature: string,
  ): void {
    const trigger = createHash("sha256").update(signature).digest("hex").slice(0, 16);
    this.emit(
      "poll_update",
      {
        chat_remote_id: this.externalIdForThread(threadId),
        message_remote_id: messageId,
        poll,
      },
      makeEventId(this.accountId, "poll_update", `${messageId}:${trigger}`),
    );
  }

  private emitGroupIfChanged(thread: ThreadInfo): void {
    if (thread.kind !== "group") return;
    const participants = [...thread.users.values()]
      .sort((left, right) => left.id.localeCompare(right.id))
      .map((user) => ({
        remote_id: user.id,
        name: user.name || user.username || user.id,
        ...(user.admin === undefined ? {} : { admin: user.admin }),
      }));
    if (participants.length === 0) return;
    const signature = JSON.stringify(participants);
    if (this.groupSignatures.get(thread.id) === signature) return;
    this.groupSignatures.set(thread.id, signature);
    if (this.groupSignatures.size > 1_000) {
      for (const id of [...this.groupSignatures.keys()].slice(0, 200)) {
        this.groupSignatures.delete(id);
      }
    }
    const hash = createHash("sha256").update(signature).digest("hex").slice(0, 16);
    this.emit(
      "group",
      { remote_id: thread.id, participants },
      makeEventId(this.accountId, "group", `${thread.id}:${hash}`),
    );
  }

  private requireReady(): InstagramClient {
    if (!this.running || !this.connected || this.ig === null) {
      throw new BridgeUnavailableError("Instagram account is not connected", 503);
    }
    return this.ig;
  }

  private setStatus(
    state: MetaStatus["state"],
    remoteId: string | null,
    displayName: string | null,
    lastError: string | null,
    lastErrorCode: string | null = null,
    reportConnection = true,
  ): void {
    const updatedAt = nowIso();
    this.statusValue = {
      state,
      connected: state === "connected",
      source: this.source,
      remote_account_id: remoteId,
      display_name: displayName,
      last_error: lastError,
      ...(lastErrorCode === null ? {} : { last_error_code: lastErrorCode }),
      capabilities: { ...this.capabilities },
      updated_at: updatedAt,
    };
    this.context.callbacks.onStatus(this.status());
    if (!reportConnection) return;
    const data: BridgeEventDataMap["connection"] = {
      state,
      capabilities: { ...this.capabilities },
      ...(remoteId === null ? {} : { remote_account_id: remoteId }),
      ...(displayName === null ? {} : { display_name: displayName }),
      ...(lastError === null ? {} : { last_error: lastError }),
      ...(lastErrorCode === null ? {} : { last_error_code: lastErrorCode }),
    };
    this.emit(
      "connection",
      data,
      makeEventId(this.accountId, "connection", `${state}:${updatedAt}`),
      updatedAt,
    );
  }

  private emit<T extends BridgeEventType>(
    type: T,
    data: BridgeEventDataMap[T],
    eventId: string,
    timestamp: string = nowIso(),
  ): void {
    void timestamp;
    const event: BridgeEventPayload = { type, data } as BridgeEventPayload;
    this.context.callbacks.onEvent(event);
  }
}

export class InstagramUserAdapter implements MetaAdapter {
  readonly name = "instagram-user";
  readonly source: MetaSource = "instagram";
  readonly capabilities = INSTAGRAM_USER_CAPABILITIES;
  private readonly clientFactory: InstagramClientFactory | undefined;
  private readonly stateStore: InstagramStateStore | undefined;

  constructor(
    options: {
      clientFactory?: InstagramClientFactory;
      stateStore?: InstagramStateStore;
    } = {},
  ) {
    this.clientFactory = options.clientFactory;
    this.stateStore = options.stateStore;
  }

  createSession(context: AdapterSessionContext): MetaSession {
    return new InstagramUserSession(
      context,
      this.clientFactory,
      this.stateStore,
    );
  }
}

/** A private-API broadcast that returned a failure/ambiguous response. */
class InstagramBroadcastError extends Error {
  constructor(
    readonly operation: string,
    readonly statusCode: number,
    readonly reason: "status fail" | "missing item id" | "invalid response",
  ) {
    super(
      `Instagram broadcast failed (${operation}, HTTP ${statusCode}, ${reason})`,
    );
    this.name = "InstagramBroadcastError";
  }
}

function isBroadcastFailureStatus(value: string | null): boolean {
  if (value === null) return false;
  const normalized = value.trim().toLowerCase();
  return (
    normalized === "fail" ||
    normalized === "failed" ||
    normalized === "error"
  );
}

function parseBroadcastOutcome(
  response: unknown,
  operation: string,
): { itemId: string | null; clientContext: string | null } {
  const root = asRecord(response);
  if (root === null) {
    throw new InstagramBroadcastError(operation, 200, "invalid response");
  }
  const payload = asRecord(root["payload"]);
  if (
    [
      asString(root["status"]),
      asString(root["status_code"]),
      asString(payload?.["status"]),
      asString(payload?.["status_code"]),
    ].some(isBroadcastFailureStatus)
  ) {
    throw new InstagramBroadcastError(operation, 200, "status fail");
  }
  // The metadata array can hold several entries and the interesting one is
  // not always first (e.g. a per-thread entry without an id precedes the
  // per-item entry). Scan for the first entry that actually carries each
  // field instead of trusting index 0: losing the sent id makes the echo of
  // our own message look like a new incoming one.
  const metadata = [
    ...asArray(root["message_metadata"]),
    ...asArray(payload?.["message_metadata"]),
  ]
    .map(asRecord)
    .filter((entry): entry is Json => entry !== null);
  const idEntry = metadata.find((entry) => asId(entry["item_id"]) !== null);
  const contextEntry = metadata.find(
    (entry) => asString(entry["client_context"]) !== null,
  );
  const itemId =
    asId(payload?.["item_id"]) ??
    asId(root["item_id"]) ??
    asId(idEntry?.["item_id"]) ??
    null;
  const clientContext =
    asString(payload?.["client_context"]) ??
    asString(root["client_context"]) ??
    // Pair the context with the entry that carried the id when possible.
    asString(idEntry?.["client_context"]) ??
    asString(contextEntry?.["client_context"]) ??
    null;
  return { itemId, clientContext };
}

function requireBroadcastItemId(
  response: unknown,
  operation: string,
): { itemId: string; clientContext: string | null } {
  const outcome = parseBroadcastOutcome(response, operation);
  if (outcome.itemId === null) {
    throw new InstagramBroadcastError(operation, 200, "missing item id");
  }
  return { itemId: outcome.itemId, clientContext: outcome.clientContext };
}

function broadcastThreadId(response: unknown): string | null {
  const root = asRecord(response);
  const payload = asRecord(root?.["payload"]);
  const metadata = [
    ...asArray(root?.["message_metadata"]),
    ...asArray(payload?.["message_metadata"]),
  ]
    .map(asRecord)
    .filter((entry): entry is Json => entry !== null);
  return (
    asId(payload?.["thread_id"]) ??
    asId(root?.["thread_id"]) ??
    metadata.map((entry) => asId(entry["thread_id"])).find((id) => id !== null) ??
    null
  );
}

interface ParsedInstagramReply {
  itemId: string | null;
  clientContext: string | null;
}

function parseInstagramReply(item: Json): ParsedInstagramReply {
  const nested = asRecord(item["replied_to_message"]);
  const itemId =
    asId(item["replied_to_item_id"]) ??
    asId(item["reply_to_item_id"]) ??
    asId(nested?.["item_id"]) ??
    asId(nested?.["reply_to_item_id"]);
  const clientContext =
    asString(item["replied_to_client_context"]) ??
    asString(item["reply_to_client_context"]) ??
    asString(nested?.["client_context"]);
  return { itemId, clientContext };
}

function itemClientContext(item: Json): string | null {
  return (
    asString(item["client_context"]) ??
    asString(asRecord(item["link"])?.["client_context"])
  );
}

function profileUrlExpired(url: string, now = Date.now()): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return true;
  }
  const oe = parsed.searchParams.get("oe");
  if (oe === null || !/^[0-9a-f]{8,}$/i.test(oe)) return false;
  const expiresAtSeconds = Number.parseInt(oe, 16);
  if (!Number.isFinite(expiresAtSeconds)) return false;
  return expiresAtSeconds * 1_000 <= now;
}

type InstagramFailureKind =
  | "logout"
  | "checkpoint"
  | "rate_limited"
  | "transient";

interface InstagramFailureInfo {
  kind: InstagramFailureKind;
  code:
    | "login_required"
    | "checkpoint_required"
    | "rate_limited"
    | "feedback_required"
    | "temporarily_unavailable";
  errorName: string;
  statusCode: number | null;
  requestPath: string | null;
}

function hashSessionState(session: string | null): string | null {
  if (session === null) return null;
  return createHash("sha256").update(session).digest("hex");
}

function failureLogFields(failure: InstagramFailureInfo): {
  error: string;
  statusCode: number | null;
  requestPath: string | null;
  code: string;
} {
  return {
    error: failure.errorName,
    statusCode: failure.statusCode,
    requestPath: failure.requestPath,
    code: failure.code,
  };
}

/**
 * Classify a private-API failure without trusting its response body for
 * logging. Only a real login/logout signal expires the stored session; 403,
 * checkpoints, rate limits, network errors and 5xx are retryable.
 */
function classifyInstagramFailure(error: unknown): InstagramFailureInfo {
  const errorName = error instanceof Error ? error.name : "unknown";
  const response = asRecord(asRecord(error)?.["response"]);
  const statusCode = asNumber(response?.["statusCode"]);
  const body = asRecord(response?.["body"]);
  // Classification signals can live in any of these fields: an auth signal in
  // `error_type` must not be masked by a generic `message` (and vice versa).
  const rawMessage = ["message", "error_type", "summary", "code"]
    .map((key) => asString(body?.[key]))
    .filter((value): value is string => value !== null)
    .join(" ");
  const bodyMessage = rawMessage.toLowerCase();
  const requestPath = asString(
    asRecord(asRecord(response?.["request"])?.["uri"])?.["path"],
  );
  const base = { errorName, statusCode, requestPath };
  if (
    error instanceof IgCheckpointError ||
    errorName === "IgCheckpointError" ||
    /(checkpoint_required|challenge_required)/.test(bodyMessage)
  ) {
    return { ...base, kind: "checkpoint", code: "checkpoint_required" };
  }
  // Only explicit auth signals expire the session. A generic HTTP 200
  // IgResponseError (for example `feedback_required` or an unknown soft
  // error) must not sign the account out and stop polling.
  const authMessage =
    /(login_required|user_has_logged_out|session[ _-]?(invalid|expired)|invalid[ _-]?session|not[ _-]?logged[ _-]?in|must[ _-]?be[ _-]?logged[ _-]?in|please[ _-]?log[ _-]?in)/.test(
      bodyMessage,
    );
  if (
    error instanceof IgLoginRequiredError ||
    error instanceof IgUserHasLoggedOutError ||
    errorName === "IgLoginRequiredError" ||
    errorName === "IgUserHasLoggedOutError" ||
    bodyMessage === "login_required" ||
    bodyMessage === "user_has_logged_out" ||
    statusCode === 401 ||
    authMessage
  ) {
    return { ...base, kind: "logout", code: "login_required" };
  }
  if (
    error instanceof IgActionSpamError ||
    errorName === "IgActionSpamError" ||
    statusCode === 429 ||
    /(rate[ _-]?limit|too many requests|please wait a few minutes)/.test(
      bodyMessage,
    )
  ) {
    return { ...base, kind: "rate_limited", code: "rate_limited" };
  }
  if (
    /(feedback_required|feedback required)/.test(bodyMessage) ||
    body?.["feedback_required"] === true
  ) {
    return { ...base, kind: "transient", code: "feedback_required" };
  }
  return { ...base, kind: "transient", code: "temporarily_unavailable" };
}

function isAuthFailure(error: unknown): boolean {
  return classifyInstagramFailure(error).kind === "logout";
}

/** Transport failures must not be reported as an expired Instagram session. */
function isNetworkOrTimeout(error: unknown): boolean {
  if (error instanceof IgNetworkError) return true;
  if (!(error instanceof Error)) return false;
  if (error.name === "TimeoutError" || error.name === "AbortError") return true;
  return /timed?\s*out/i.test(error.message);
}

/** Session missing/expired: only the interactive login can mint a new one. */
class InstagramSignInRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InstagramSignInRequiredError";
  }
}

function describeStartFailure(error: unknown): string {
  if (error instanceof InstagramSignInRequiredError) {
    return error.message;
  }
  const name = error instanceof Error ? error.name : "unknown";
  if (name === "IgLoginTwoFactorRequiredError") {
    return "Instagram requires a two-factor code. Sign in again from the connection dialog.";
  }
  const failure = classifyInstagramFailure(error);
  if (failure.kind === "logout") {
    return "Instagram signed this session out. Sign in again to reconnect.";
  }
  if (failure.kind === "checkpoint") {
    return "Instagram wants a security check. Approve the login in the Instagram app, then reconnect.";
  }
  if (isNetworkOrTimeout(error)) {
    return "Instagram could not be reached. The bridge will retry when you reconnect.";
  }
  if (failure.kind === "rate_limited") {
    return "Instagram is rate limiting requests. The bridge will retry when you reconnect.";
  }
  if (failure.kind === "transient") {
    return "Instagram is temporarily unavailable. The bridge will retry when you reconnect.";
  }
  return "Instagram could not be reached. The bridge will retry when you reconnect.";
}

/**
 * True when the account can finish by entering a code the user already has.
 * A missing or expired stored session cannot: only a fresh sign-in mints one,
 * so it is an error instead of an endless `connecting` retry loop.
 */
function requiresInteractiveStep(error: unknown): boolean {
  return (
    error instanceof IgLoginTwoFactorRequiredError ||
    error instanceof IgCheckpointError
  );
}
