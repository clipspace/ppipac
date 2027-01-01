/**
 * Trim message `raw_metadata` down to the keys the mobile app actually reads.
 *
 * The server serializes the provider's whole metadata object on nearly every
 * message (and repeats it in `/sync`, `/messages` and WebSocket events). Most
 * of those fields are never used on this client, yet they inflate both the
 * in-memory query cache and the persisted cache written to SQLite. Keeping an
 * explicit whitelist makes the trim pure and easy to verify; any new UI that
 * starts reading a metadata key must add it here.
 */

export const RAW_METADATA_KEYS = [
  // normalizeMessage / ephemeral labels
  "transcript",
  "ephemeral",
  "expires_at",
  "disappearing",
  // split Instagram media + caption rows (lib/media-group.ts)
  "media_group_id",
  "media_group_role",
  "caption_of",
  // failed send detail (lib/send-error.ts)
  "send_error",
  // failed SMS send detail (server sms_error in raw_metadata)
  "sms_error",
  // media placeholder copy (lib/beta.ts mediaUnavailableText)
  "media_unavailable_reason",
  "media_unavailable_size",
  // contract-documented caption/forward metadata, kept for future readers
  "forwarded_from",
  "mention_jids",
  // group-wide mention (lib/notification-level.ts)
  "mention_all",
  // call rows (lib/call-message.ts)
  "call_id",
  "status",
  "is_video",
  "is_group",
  "caller_phone_number",
  // shared Instagram post/reel (lib/instagram-reel-link.ts)
  "instagram_post_url",
  "instagram_shortcode",
  // reply previews (lib/reply-quote.ts): bridge fallback when the quoted
  // target row was never stored or the server predates hydrated previews
  "quoted_snapshot",
  "reply_to_remote_id",
  // native private replies (lib/reply-quote.ts, lib/private-reply.ts): the
  // server stores the cross-chat source snapshot with the outgoing message
  "private_reply",
  "source_chat_id",
  "source_chat_title",
  "source_sender_name",
  "source_sender_id",
  "source_message_id",
  "source_remote_id",
  "source_kind",
  "source_text_snapshot",
  "source_media_kind",
  "source_view_once",
  "source_deleted",
  // system/activity rows (lib/system-message.ts), including bridge-meta's
  // activity_actor_ids / activity_target_ids used to resolve participant names
  "activity_type",
  "activity_id",
  "activity_actor_ids",
  "activity_actor_names",
  "activity_target_ids",
  "activity_target_names",
  "actor_name",
  "target_name",
] as const;

const KEPT = new Set<string>(RAW_METADATA_KEYS);

export function trimRawMetadata(
  raw: unknown,
): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const source = raw as Record<string, unknown>;
  const trimmed: Record<string, unknown> = {};
  let kept = 0;
  for (const key of Object.keys(source)) {
    if (!KEPT.has(key)) continue;
    const value = source[key];
    if (value === undefined) continue;
    trimmed[key] = value;
    kept += 1;
  }
  return kept > 0 ? trimmed : null;
}
