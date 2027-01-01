//! Shared media+caption splitting for sources whose network API cannot attach
//! a caption to an attachment (Instagram private API).
//!
//! The main send path, forwards, rules and the scheduler all create outgoing
//! rows through this module so every path produces the same linked pair:
//! the visual media row first, then a linked text row carrying the caption.
//! Metadata fields written on the rows are documented in
//! `packages/contracts/src/index.ts`.

use serde_json::{json, Value};
use uuid::Uuid;

use crate::bridge::{AccountSendRequest, BridgeClient, SendMessageRequest};
use crate::error::AppError;
use crate::models::{
    now, AccountStatus, BridgeAccount, Capabilities, Chat, DeliveryStatus, Direction, Message,
    MessageKind, NewMessage, Source,
};
use crate::storage::UserStorage;

pub(crate) const META_GROUP_ID: &str = "media_group_id";
pub(crate) const META_GROUP_ROLE: &str = "media_group_role";
pub(crate) const META_CAPTION_OF: &str = "caption_of";
pub(crate) const ROLE_MEDIA: &str = "media";
pub(crate) const ROLE_CAPTION: &str = "caption";
/// Namespace reserved for server-derived message client ids. User-supplied
/// client ids may not start with this prefix, so a crafted send can never
/// collide with a linked caption row.
pub(crate) const INTERNAL_CLIENT_ID_PREFIX: &str = "ppipac:";
const LEGACY_CAPTION_CLIENT_ID_PREFIX: &str = "caption:";

/// Whether a media+text send must be split into two linked rows. SMS and local
/// rooms never use bridge media; a poll is never split.
pub(crate) fn should_split_caption(
    source: Source,
    capabilities: Capabilities,
    chat: &Chat,
    has_media: bool,
    has_poll: bool,
    text: Option<&str>,
) -> bool {
    has_media
        && !has_poll
        && !capabilities.media_captions
        && source != Source::Sms
        && !crate::local::is_local_chat(chat)
        && text.is_some_and(|value| !value.trim().is_empty())
}

/// Whether a user-supplied client id tries to use a reserved server namespace.
pub(crate) fn is_reserved_client_id(client_id: &str) -> bool {
    let trimmed = client_id.trim();
    trimmed.starts_with(INTERNAL_CLIENT_ID_PREFIX)
        || trimmed.starts_with(LEGACY_CAPTION_CLIENT_ID_PREFIX)
}

/// Deterministic client id for the linked caption row, scoped by the media
/// row id. Retrying either half finds/resumes the same pair without hashing a
/// caller-controlled key into a shared namespace.
pub(crate) fn split_caption_client_id(media_id: Uuid) -> String {
    format!("{INTERNAL_CLIENT_ID_PREFIX}caption:{media_id}")
}

/// Pre-namespace caption key used by rows written by the original split
/// implementation; still checked so in-flight retries cannot orphan them.
fn legacy_caption_client_id_for_media(media: &Message) -> String {
    use sha2::Digest as _;
    let seed = match media
        .client_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        Some(client_id) => client_id.to_owned(),
        None => format!("media:{}", media.id),
    };
    let digest = sha2::Sha256::digest(seed.as_bytes());
    let mut hex = String::with_capacity(32);
    for byte in &digest[..16] {
        use std::fmt::Write as _;
        let _ = write!(hex, "{byte:02x}");
    }
    format!("{LEGACY_CAPTION_CLIENT_ID_PREFIX}{hex}")
}

pub(crate) fn metadata_str<'a>(message: &'a Message, key: &str) -> Option<&'a str> {
    message
        .raw_metadata
        .as_ref()
        .and_then(|metadata| metadata.get(key))
        .and_then(Value::as_str)
}

pub(crate) fn is_linked_media(message: &Message) -> bool {
    metadata_str(message, META_GROUP_ROLE) == Some(ROLE_MEDIA)
        && metadata_str(message, META_GROUP_ID).is_some()
}

/// Deterministic caption client id for any media row, even when the caller
/// omitted its own idempotency key.
pub(crate) fn caption_client_id_for_media(media: &Message) -> String {
    split_caption_client_id(media.id)
}

fn caption_matches_media(media: &Message, candidate: &Message) -> bool {
    if candidate.id == media.id || metadata_str(candidate, META_GROUP_ROLE) != Some(ROLE_CAPTION) {
        return false;
    }
    if metadata_str(candidate, META_CAPTION_OF) == Some(media.id.to_string().as_str()) {
        return true;
    }
    match (
        metadata_str(media, META_GROUP_ID),
        metadata_str(candidate, META_GROUP_ID),
    ) {
        (Some(group), Some(candidate_group)) => group == candidate_group,
        _ => false,
    }
}

/// Deterministic linked-caption lookup: try the current and legacy
/// deterministic client ids first, then fall back to a metadata scan. Never
/// relies on a timestamp window, so a late retry or a busy chat still finds
/// the caption.
pub(crate) async fn find_linked_caption(
    storage: &UserStorage,
    media: &Message,
) -> Result<Option<Message>, AppError> {
    for key in [
        caption_client_id_for_media(media),
        legacy_caption_client_id_for_media(media),
    ] {
        if let Some(candidate) = storage
            .find_message_by_client_id(media.chat_id, &key)
            .await?
        {
            if caption_matches_media(media, &candidate) {
                return Ok(Some(candidate));
            }
        }
    }
    storage.linked_caption_for(media).await
}

/// Metadata for the visual media half of a split pair.
pub(crate) fn media_split_metadata(group_id: &str, extra: Option<&Value>) -> Value {
    let mut metadata = extra.cloned().unwrap_or_else(|| json!({}));
    if let Some(object) = metadata.as_object_mut() {
        object.insert(META_GROUP_ID.to_owned(), json!(group_id));
        object.insert(META_GROUP_ROLE.to_owned(), json!(ROLE_MEDIA));
    }
    metadata
}

/// Metadata for the linked caption half, merging caller metadata first and
/// then stamping the required link fields so they can never be overwritten.
fn caption_metadata(group_id: &str, media_id: Uuid, extra: Option<&Value>) -> Value {
    let mut metadata = extra.cloned().unwrap_or_else(|| json!({}));
    if let Some(object) = metadata.as_object_mut() {
        object.insert(META_GROUP_ID.to_owned(), json!(group_id));
        object.insert(META_GROUP_ROLE.to_owned(), json!(ROLE_CAPTION));
        object.insert(META_CAPTION_OF.to_owned(), json!(media_id.to_string()));
    }
    metadata
}

fn caption_timestamp(media: &Message) -> chrono::DateTime<chrono::Utc> {
    let after_media = media.timestamp + chrono::Duration::milliseconds(1);
    let current = now();
    if current < after_media {
        after_media
    } else {
        current
    }
}

fn caption_mentions(caption: &Message) -> (Vec<String>, bool) {
    let mentions = caption
        .raw_metadata
        .as_ref()
        .and_then(|metadata| metadata.get("mention_jids"))
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(|item| item.as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default();
    let mention_all = caption
        .raw_metadata
        .as_ref()
        .and_then(|metadata| metadata.get("mention_all"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    (mentions, mention_all)
}

pub(crate) struct CaptionContext<'a> {
    pub bridge: &'a BridgeClient,
    pub storage: &'a UserStorage,
    pub user_id: Uuid,
    pub chat: &'a Chat,
    pub source: Source,
    pub account: Option<&'a BridgeAccount>,
    /// Present when the caller has full app state/user handles, enabling lazy
    /// session self-heal on an inactive account send (rules engine callers
    /// only hold the bridge services and leave this off).
    pub state: Option<&'a crate::state::AppState>,
    pub user: Option<&'a crate::models::User>,
}

/// Send an already-stored caption row through the bridge. Caption rows carry
/// the mentions from their metadata so a retry still notifies mentioned users.
pub(crate) async fn send_caption_message(
    context: &CaptionContext<'_>,
    caption: Message,
) -> Result<Message, AppError> {
    let caption_text = caption.text.clone().unwrap_or_default();
    let (mention_jids, mention_all) = caption_mentions(&caption);
    let local_chat = crate::local::is_local_chat(context.chat);
    let delivery = if local_chat {
        Ok(crate::bridge::SendResult {
            remote_message_id: String::new(),
            timestamp: now().to_rfc3339(),
        })
    } else if let (Some(account), Some(remote_id)) =
        (context.account, context.chat.remote_id.as_deref())
    {
        let request = AccountSendRequest {
            remote_id: remote_id.to_owned(),
            kind: MessageKind::Text.as_str().to_owned(),
            text: Some(caption_text),
            media: None,
            poll: None,
            view_once: false,
            reply_to: None,
            reply_to_chat_remote_id: None,
            reply_to_participant: None,
            reply_to_snapshot: None,
            thread_id: None,
            mentions: mention_jids,
            mention_all,
            client_id: caption.client_id.clone(),
        };
        if let (Some(state), Some(user)) = (context.state, context.user) {
            crate::api::send_account_with_self_heal(state, user, account, &request).await
        } else {
            context.bridge.send_account(account.id, &request).await
        }
    } else if let Some(remote_id) = context.chat.remote_id.as_deref() {
        let request = SendMessageRequest {
            remote_id: remote_id.to_owned(),
            text: Some(caption_text),
            reply_to_remote_id: None,
            reply_to_chat_remote_id: None,
            reply_to_participant: None,
            reply_to_snapshot: None,
            view_once: false,
            media: None,
            poll: None,
            mentions: mention_jids,
            mention_all,
            client_id: caption.client_id.clone(),
        };
        context.bridge.send_message(context.user_id, &request).await
    } else {
        Ok(crate::bridge::SendResult {
            remote_message_id: String::new(),
            timestamp: now().to_rfc3339(),
        })
    };
    match delivery {
        Ok(result) => {
            let remote_id = result.remote_message_id.trim();
            let accept_status =
                crate::api::accepted_send_status(context.source, local_chat, remote_id);
            let owner = if remote_id.is_empty() {
                caption.id
            } else {
                context.storage.set_remote_id(caption.id, remote_id).await?
            };
            if accept_status == DeliveryStatus::Sent {
                let _ = context
                    .storage
                    .promote_status(owner, DeliveryStatus::Sent)
                    .await?;
            }
            if !remote_id.is_empty() {
                if let Some(state) = context.state {
                    if let Err(error) = crate::api::apply_pending_receipt(
                        state,
                        context.user_id,
                        context.storage,
                        caption.account_id,
                        owner,
                        remote_id,
                    )
                    .await
                    {
                        tracing::warn!(code = error.code(), "could not apply pending receipt");
                    }
                }
            }
            crate::api::clear_send_error(context.storage, owner).await?;
            context
                .storage
                .get_message(owner)
                .await?
                .ok_or_else(|| AppError::internal("caption message vanished"))
        }
        Err(error) => {
            let (code, message) = crate::api::safe_send_error_details(&error);
            let error: AppError = error.into();
            tracing::debug!(
                code = error.code(),
                "bridge caption send failed; caption kept as failed"
            );
            context
                .storage
                .set_status(caption.id, DeliveryStatus::Failed)
                .await?;
            crate::api::attach_send_error(context.storage, caption.id, &code, &message).await?;
            context
                .storage
                .get_message(caption.id)
                .await?
                .ok_or_else(|| AppError::internal("caption message vanished"))
        }
    }
}

/// Resume an already-stored caption row: a failed row is claimed atomically
/// and resent; any other status (pending/in-flight or already sent) is
/// returned untouched so only one caller ever talks to the bridge.
async fn resume_existing_caption(
    context: &CaptionContext<'_>,
    existing: Message,
) -> Result<(Message, bool), AppError> {
    if existing.status == DeliveryStatus::Failed {
        if context.storage.claim_failed_retry(existing.id).await? {
            let claimed = context
                .storage
                .get_message(existing.id)
                .await?
                .ok_or_else(|| AppError::internal("caption message vanished"))?;
            let sent = send_caption_message(context, claimed).await?;
            return Ok((sent, false));
        }
        let current = context
            .storage
            .get_message(existing.id)
            .await?
            .unwrap_or(existing);
        return Ok((current, false));
    }
    Ok((existing, false))
}

/// Find or create the linked caption row for a media row, then send it once.
/// Returns `(caption_row, is_new_row)`. An existing non-failed caption is
/// returned untouched; a failed caption is claimed and retried. Concurrent
/// callers race through `claim_message`'s atomic insert so only the winner
/// sends to the bridge.
pub(crate) async fn ensure_linked_caption(
    context: &CaptionContext<'_>,
    media: &Message,
    caption_text: &str,
    extra_metadata: Option<&Value>,
) -> Result<(Message, bool), AppError> {
    let group_id = match metadata_str(media, META_GROUP_ID) {
        Some(group) => group.to_owned(),
        None => {
            // A bridge echo row can replace the optimistic media row without
            // carrying its metadata. Stamp the link fields so both rows still
            // share a group id.
            let group = media.id.to_string();
            let metadata = media_split_metadata(&group, media.raw_metadata.as_ref());
            context
                .storage
                .set_raw_metadata(media.id, &metadata)
                .await?;
            group
        }
    };
    if let Some(existing) = find_linked_caption(context.storage, media).await? {
        return resume_existing_caption(context, existing).await;
    }
    let caption_client_id = caption_client_id_for_media(media);
    let (caption, inserted) = context
        .storage
        .claim_message(NewMessage {
            client_id: Some(caption_client_id),
            id: None,
            chat_id: context.chat.id,
            remote_id: None,
            sender_id: Some(media.sender_id.clone()),
            sender_name: media.sender_name.clone(),
            sender_avatar: None,
            direction: Direction::Outgoing,
            kind: MessageKind::Text,
            text: Some(caption_text.to_owned()),
            media_id: None,
            timestamp: caption_timestamp(media),
            view_once: false,
            // Reply/thread semantics for a split pair: the visual media row
            // carries the reply quote and thread. The caption is the linked
            // text bubble and only carries mentions metadata.
            reply_to: None,
            status: DeliveryStatus::Pending,
            raw_metadata: Some(caption_metadata(&group_id, media.id, extra_metadata)),
            poll: None,
            thread_id: None,
            source: context.source,
            account_id: context.chat.account_id,
        })
        .await?;
    if !inserted {
        // Another caller won the insert race. Observe its row instead of
        // sending the same caption a second time.
        return resume_existing_caption(context, caption).await;
    }
    let sent = send_caption_message(context, caption).await?;
    Ok((sent, true))
}

/// Look up the linked caption text for a media row, for forwarding a media
/// message that was stored as a split pair. Caption rows themselves are
/// forwarded as plain text and never re-split.
pub(crate) async fn linked_caption_text(
    storage: &UserStorage,
    media: &Message,
) -> Result<Option<String>, AppError> {
    let Some(caption) = find_linked_caption(storage, media).await? else {
        return Ok(None);
    };
    if caption.deleted {
        return Ok(None);
    }
    Ok(caption.text.filter(|text| !text.trim().is_empty()))
}

/// Resolve the own-account identifiers an Instagram group composite must never
/// draw as a member photo, including LID-shaped ids.
pub(crate) async fn instagram_self_ids(
    state: &crate::state::AppState,
    user_id: Uuid,
    chat: &Chat,
) -> Result<Vec<String>, AppError> {
    let mut accounts = match chat.account_id {
        Some(account_id) => state
            .db
            .get_bridge_account(user_id, account_id)
            .await?
            .into_iter()
            .collect::<Vec<_>>(),
        None => state
            .db
            .list_bridge_accounts(user_id)
            .await?
            .into_iter()
            .filter(|account| {
                account.source == Source::Instagram && account.status == AccountStatus::Connected
            })
            .collect(),
    };
    accounts.sort_by_key(|account| account.id);
    let mut ids: Vec<String> = Vec::new();
    for account in accounts {
        for value in [account.remote_account_id, Some(account.id.to_string())]
            .into_iter()
            .flatten()
        {
            let normalized = normalize_instagram_pk(&value);
            if let Some(pk) = normalized {
                if !ids.contains(&pk) {
                    ids.push(pk);
                }
            }
        }
    }
    Ok(ids)
}

/// Normalize an Instagram remote/participant id to its numeric pk. LIDs and
/// JID-shaped values (`123@lid`, `123:4@s.whatsapp.net`) normalize to `123`;
/// non-numeric ids (usernames, legacy JIDs without digits) return `None`.
pub(crate) fn normalize_instagram_pk(value: &str) -> Option<String> {
    let head = value.trim();
    let head = head
        .split('@')
        .next()
        .unwrap_or(head)
        .split(':')
        .next()
        .unwrap_or(head)
        .trim();
    if head.is_empty() || !head.chars().all(|character| character.is_ascii_digit()) {
        return None;
    }
    Some(head.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{ChatKind, NotificationLevel};

    fn test_chat() -> Chat {
        Chat {
            id: Uuid::new_v4(),
            title: "Test".to_owned(),
            kind: ChatKind::Direct,
            avatar_url: None,
            last_message_at: None,
            unread_count: 0,
            archived: false,
            notification_level: NotificationLevel::All,
            muted: false,
            muted_until: None,
            remote_id: Some("ig-chat".to_owned()),
            source: Source::Instagram,
            account_id: None,
            pinned: false,
            labels: Vec::new(),
            draft: None,
            snoozed_until: None,
            left_at: None,
            updated_at: now(),
        }
    }

    #[test]
    fn whitespace_caption_is_not_split() {
        let chat = test_chat();
        let caps = Capabilities::instagram_user();
        assert!(!should_split_caption(
            Source::Instagram,
            caps,
            &chat,
            true,
            false,
            Some("   \n\t ")
        ));
        assert!(!should_split_caption(
            Source::Instagram,
            caps,
            &chat,
            true,
            false,
            Some("")
        ));
        assert!(should_split_caption(
            Source::Instagram,
            caps,
            &chat,
            true,
            false,
            Some(" caption ")
        ));
    }

    #[test]
    fn caption_client_id_is_scoped_by_media_id_and_reserved() {
        let chat_id = Uuid::new_v4();
        let make = |media_id: Uuid| Message {
            id: media_id,
            chat_id,
            client_id: Some("same-user-key".to_owned()),
            sender_id: "me".to_owned(),
            sender_name: Some("Me".to_owned()),
            sender_avatar: None,
            direction: Direction::Outgoing,
            kind: MessageKind::Image,
            text: None,
            mentions: Vec::new(),
            media: None,
            timestamp: now(),
            updated_at: now(),
            edited_at: None,
            deleted: false,
            deleted_at: None,
            deleted_reason: None,
            revealed_at: None,
            starred: false,
            pinned_at: None,
            pinned_until: None,
            pinned_by: None,
            view_once: false,
            viewed_at: None,
            reply_to: None,
            reactions: Vec::new(),
            status: DeliveryStatus::Pending,
            dispatch_uncertain: false,
            reads: Vec::new(),
            raw_metadata: None,
            poll: None,
            thread_id: None,
            source: Source::Instagram,
            account_id: None,
            reply: None,
        };
        let first = make(Uuid::new_v4());
        let second = make(Uuid::new_v4());
        let first_key = caption_client_id_for_media(&first);
        let second_key = caption_client_id_for_media(&second);
        assert!(first_key.starts_with(INTERNAL_CLIENT_ID_PREFIX));
        assert_ne!(first_key, second_key);
        assert!(is_reserved_client_id(&first_key));
        assert!(is_reserved_client_id("caption:legacyhash"));
    }
}
