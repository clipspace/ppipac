//! Media retry and canonical-heal policy shared by the desktop client.

use std::time::{Duration, Instant};

use crate::models::{MediaRef, Message};

/// Maximum automatic retries for one media id before waiting for a fresh user
/// action (chat open / app foreground) or a canonical sync row.
pub const MEDIA_RETRY_MAX_ATTEMPTS: u32 = 3;
pub const MEDIA_RETRY_BASE_DELAY: Duration = Duration::from_secs(2);
pub const MEDIA_RETRY_MAX_DELAY: Duration = Duration::from_secs(30);

/// Who asked for a media refresh. User-initiated triggers get one immediate
/// retry and reset an exhausted automatic budget; background refreshes respect
/// per-item exponential backoff and the attempt cap.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MediaRefreshReason {
    Automatic,
    UserInitiated,
}

impl MediaRefreshReason {
    #[must_use]
    pub const fn is_user_initiated(self) -> bool {
        matches!(self, Self::UserInitiated)
    }
}

/// Per-media retry budget. Lives in the app alongside `MediaState` and resets
/// on success or a canonical server row.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct MediaRetryState {
    pub attempts: u32,
    pub next_attempt_at: Option<Instant>,
}

impl MediaRetryState {
    #[must_use]
    pub fn backoff_for(attempts: u32) -> Duration {
        let exponent = attempts.saturating_sub(1).min(4);
        MEDIA_RETRY_BASE_DELAY
            .saturating_mul(1u32 << exponent)
            .min(MEDIA_RETRY_MAX_DELAY)
    }

    /// Record one failed fetch. Returns whether automatic retries remain.
    pub fn record_failure(&mut self, now: Instant) -> bool {
        self.attempts = self.attempts.saturating_add(1);
        if self.attempts >= MEDIA_RETRY_MAX_ATTEMPTS {
            self.next_attempt_at = None;
            false
        } else {
            self.next_attempt_at = Some(now + Self::backoff_for(self.attempts));
            true
        }
    }

    #[must_use]
    pub fn is_exhausted(&self) -> bool {
        self.attempts >= MEDIA_RETRY_MAX_ATTEMPTS
    }

    /// Whether a `Failed` entry may start another fetch now. User-initiated
    /// triggers ignore the remaining backoff and give an exhausted entry one
    /// fresh retry budget instead of staying permanently unavailable.
    pub fn allows_retry(&mut self, now: Instant, reason: MediaRefreshReason) -> bool {
        if reason.is_user_initiated() {
            if self.is_exhausted() {
                *self = Self::default();
            }
            self.next_attempt_at = None;
            return true;
        }
        if self.is_exhausted() {
            return false;
        }
        self.next_attempt_at.is_none_or(|at| now >= at)
    }
}

/// A notification seed or older push placeholder has no real server media id
/// and must never be requested from `/media/<id>`.
#[must_use]
pub fn is_placeholder_media(media: &MediaRef) -> bool {
    let id = media.id.trim();
    id.is_empty() || id.starts_with("notification-media:")
}

fn metadata_flag(message: &Message, key: &str) -> bool {
    message
        .raw_metadata
        .as_ref()
        .and_then(|metadata| metadata.get(key))
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false)
}

#[must_use]
pub fn is_notification_seed(message: &Message) -> bool {
    message.id.starts_with("notification:")
        || metadata_flag(message, "notification_seed")
        || metadata_flag(message, "notification_synthetic_id")
}

#[must_use]
pub fn is_media_bearing_kind(kind: &str) -> bool {
    matches!(
        kind,
        "image" | "sticker" | "video" | "audio" | "voice" | "document"
    )
}

/// True when a row is a paint-first seed/placeholder or carries no media ref
/// for an attachment kind, so a canonical server row may replace it.
#[must_use]
pub fn message_needs_media_heal(message: &Message) -> bool {
    if message.deleted {
        return false;
    }
    if is_notification_seed(message) || metadata_flag(message, "notification_media_placeholder") {
        return true;
    }
    match &message.media {
        Some(media) => is_placeholder_media(media),
        None => message.view_once || is_media_bearing_kind(&message.kind),
    }
}

/// True when the row carries a real, downloadable media ref (not a deleted
/// tombstone, notification seed, placeholder id or missing attachment).
#[must_use]
pub fn is_canonical_media_message(message: &Message) -> bool {
    !message.deleted
        && !message_needs_media_heal(message)
        && message
            .media
            .as_ref()
            .is_some_and(|media| !is_placeholder_media(media))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn message(id: &str, kind: &str, media: Option<MediaRef>) -> Message {
        Message {
            id: id.to_owned(),
            chat_id: "c1".to_owned(),
            client_id: None,
            sender_id: "alice".to_owned(),
            direction: "incoming".to_owned(),
            kind: kind.to_owned(),
            text: None,
            mentions: Vec::new(),
            media,
            timestamp: "2026-12-31T12:00:00Z".to_owned(),
            edited_at: None,
            deleted: false,
            deleted_at: None,
            deleted_reason: None,
            view_once: false,
            viewed_at: None,
            expires_at: None,
            reply_to: None,
            reply: None,
            reactions: Vec::new(),
            poll: None,
            thread_id: None,
            source: "whatsapp".to_owned(),
            account_id: None,
            remote_id: None,
            status: "sent".to_owned(),
            starred: false,
            pinned_at: None,
            pinned_until: None,
            pinned_by: None,
            raw_metadata: None,
        }
    }

    fn media(id: &str) -> MediaRef {
        MediaRef {
            id: id.to_owned(),
            kind: "image".to_owned(),
            mime_type: "image/jpeg".to_owned(),
            file_name: None,
            size_bytes: 1,
            width: None,
            height: None,
            duration_ms: None,
            thumbnail_available: true,
            voice_note: false,
            waveform: None,
            transcription: None,
            transcription_status: None,
        }
    }

    #[test]
    fn placeholder_media_ids_are_never_downloadable() {
        assert!(is_placeholder_media(&media("")));
        assert!(is_placeholder_media(&media("   ")));
        assert!(is_placeholder_media(&media(
            "notification-media:11111111-1111-4111-8111-111111111111"
        )));
        assert!(!is_placeholder_media(&media("media-real")));
    }

    #[test]
    fn canonical_heal_detects_missing_placeholder_and_seed_rows() {
        assert!(message_needs_media_heal(&message("m1", "image", None)));
        assert!(message_needs_media_heal(&message(
            "m1",
            "image",
            Some(media(""))
        )));
        assert!(message_needs_media_heal(&message(
            "m1",
            "image",
            Some(media("notification-media:x"))
        )));
        let mut seeded = message("notification:c1:1", "image", Some(media("real")));
        seeded.raw_metadata = Some(serde_json::json!({ "notification_seed": true }));
        assert!(message_needs_media_heal(&seeded));
        assert!(!is_canonical_media_message(&seeded));

        let mut flagged = message("m1", "image", Some(media("real")));
        flagged.raw_metadata = Some(serde_json::json!({ "notification_media_placeholder": true }));
        assert!(message_needs_media_heal(&flagged));

        let canonical = message("m1", "image", Some(media("real")));
        assert!(!message_needs_media_heal(&canonical));
        assert!(is_canonical_media_message(&canonical));
    }

    #[test]
    fn retry_state_backs_off_is_bounded_and_resets_on_user_refresh() {
        let start = Instant::now();
        let mut state = MediaRetryState::default();
        assert!(state.allows_retry(start, MediaRefreshReason::Automatic));

        assert!(state.record_failure(start));
        assert_eq!(state.attempts, 1);
        assert_eq!(state.next_attempt_at, Some(start + Duration::from_secs(2)));
        assert!(!state.allows_retry(
            start + Duration::from_secs(1),
            MediaRefreshReason::Automatic
        ));
        assert!(state.allows_retry(
            start + Duration::from_secs(2),
            MediaRefreshReason::Automatic
        ));

        let second = start + Duration::from_secs(2);
        assert!(state.record_failure(second));
        assert_eq!(state.next_attempt_at, Some(second + Duration::from_secs(4)));

        let third = second + Duration::from_secs(4);
        assert!(!state.record_failure(third));
        assert!(state.is_exhausted());
        assert!(!state.allows_retry(
            third + Duration::from_secs(300),
            MediaRefreshReason::Automatic
        ));

        // Foreground / chat-open is explicit user intent: one fresh attempt,
        // not an endless background loop.
        assert!(state.allows_retry(third, MediaRefreshReason::UserInitiated));
        assert_eq!(state.attempts, 0);
        assert_eq!(state.next_attempt_at, None);
        assert_eq!(MediaRetryState::backoff_for(9), MEDIA_RETRY_MAX_DELAY);
    }
}
