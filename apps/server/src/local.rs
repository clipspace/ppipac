//Co-created by ai DeepSeek V4.1 Flash 1017
//! Server-local conversations.
//!
//! A chat whose `remote_id` starts with `ppipac:` never leaves the instance.
//! There are two kinds: the shared lobby every account joins, and 1:1 direct
//! rooms between two accounts. In both cases a message is copied into each
//! participant's own (individually encrypted) storage. If a participant's
//! vault is locked the copy is held in memory and delivered on their next
//! unlock; it is never written as plaintext.
//!
//! Local rooms carry text only. `Capabilities::TEXT_ONLY` is enforced on the
//! server, so media, replies, reactions, edits and deletes do not pretend to
//! fan out. A 1:1 room additionally delivers read receipts: the reader's
//! action updates the sender's own copy, which is not a network claim.

use std::collections::HashMap;
use std::sync::Arc;

use tokio::sync::Mutex;
use uuid::Uuid;

use crate::error::AppError;
use crate::models::{
    Chat, ChatKind, DeliveryStatus, Direction, Message, MessageKind, NewChat, NewMessage, Source,
    User,
};
use crate::state::AppState;
use crate::storage::UserStorage;

/// Display name of the shared room.
pub const LOBBY_TITLE: &str = "ppipac lobby";

/// Prefix that marks a chat as instance-local.
pub const LOCAL_PREFIX: &str = "ppipac:";
/// Stable room id for the shared lobby.
pub const LOBBY_ROOM: &str = "ppipac:lobby";
/// Prefix for 1:1 rooms (`ppipac:dm:<uuid-a>:<uuid-b>`).
const DM_PREFIX: &str = "ppipac:dm:";

/// A copy waiting for a locked vault.
#[derive(Debug, Clone)]
pub struct PendingLocal {
    pub room: String,
    /// Title of the recipient's copy (`ppipac lobby`, or the sender's name).
    pub chat_title: String,
    pub source_message_id: Uuid,
    pub sender_id: Uuid,
    pub sender_name: String,
    pub text: Option<String>,
    pub kind: MessageKind,
    pub timestamp: chrono::DateTime<chrono::Utc>,
}

/// In-memory queue of copies for users whose vault is locked. At-least-once:
/// insertion deduplicates by `remote_id`, so a replay cannot double-post.
#[derive(Debug, Default)]
pub struct LocalQueue {
    pending: Mutex<HashMap<Uuid, Vec<PendingLocal>>>,
}

impl LocalQueue {
    pub async fn push(&self, user_id: Uuid, item: PendingLocal) {
        let mut pending = self.pending.lock().await;
        let entries = pending.entry(user_id).or_default();
        // A very long offline stretch should not grow without bound.
        if entries.len() < 500 {
            entries.push(item);
        }
    }

    pub async fn take(&self, user_id: Uuid) -> Vec<PendingLocal> {
        let mut pending = self.pending.lock().await;
        pending.remove(&user_id).unwrap_or_default()
    }
}

/// Create the shared lobby chat if this account does not have it yet.
pub async fn ensure_lobby(storage: &UserStorage) -> Result<Chat, AppError> {
    storage
        .upsert_chat(NewChat {
            id: None,
            remote_id: Some(LOBBY_ROOM.to_owned()),
            title: LOBBY_TITLE.to_owned(),
            kind: ChatKind::Group,
            avatar_url: None,
            source: Source::Whatsapp,
            account_id: None,
        })
        .await
}

/// True when the chat is an instance-local room rather than a bridged chat.
#[must_use]
pub fn is_local_chat(chat: &Chat) -> bool {
    chat.account_id.is_none()
        && chat
            .remote_id
            .as_deref()
            .is_some_and(|remote| remote.starts_with(LOCAL_PREFIX))
}

/// Stable room id for a 1:1 conversation between two accounts.
///
/// The ids are sorted so both sides derive the same value without a lookup
/// table, and the room id reveals nothing beyond the two participant UUIDs.
#[must_use]
pub fn dm_room(a: Uuid, b: Uuid) -> String {
    let (first, second) = if a <= b { (a, b) } else { (b, a) };
    format!("{DM_PREFIX}{first}:{second}")
}

/// Parse a 1:1 room id into its two participant ids.
#[must_use]
pub fn dm_participants(room: &str) -> Option<(Uuid, Uuid)> {
    let rest = room.strip_prefix(DM_PREFIX)?;
    let (a, b) = rest.split_once(':')?;
    let a = Uuid::parse_str(a).ok()?;
    let b = Uuid::parse_str(b).ok()?;
    if a == b {
        return None;
    }
    Some(if a <= b { (a, b) } else { (b, a) })
}

/// Open (or reuse) the caller's side of a 1:1 room with `peer`.
///
/// The peer's copy is created lazily when the first message is delivered, so
/// merely opening a conversation does not put an empty row in their inbox.
pub async fn ensure_dm(state: &AppState, me: &User, peer: &User) -> Result<Chat, AppError> {
    let storage = state.storage_for(me).await?;
    storage
        .upsert_chat(NewChat {
            id: None,
            remote_id: Some(dm_room(me.id, peer.id)),
            title: peer.username.clone(),
            kind: ChatKind::Direct,
            avatar_url: None,
            source: Source::Whatsapp,
            account_id: None,
        })
        .await
}

/// Copy a just-sent local message to the other participants.
pub async fn deliver_local_message(
    state: &AppState,
    sender: &User,
    chat: &Chat,
    message: &Message,
) -> Result<(), AppError> {
    let Some(room) = chat.remote_id.as_deref() else {
        return Ok(());
    };
    if room != LOBBY_ROOM && dm_participants(room).is_none() {
        return Ok(());
    }

    let text = message
        .text
        .clone()
        .or_else(|| message.media.as_ref().map(|_| "[attachment]".to_owned()));
    let base = PendingLocal {
        room: room.to_owned(),
        chat_title: String::new(),
        source_message_id: message.id,
        sender_id: sender.id,
        sender_name: sender.username.clone(),
        text,
        kind: MessageKind::Text,
        timestamp: message.timestamp,
    };

    let recipients = if room == LOBBY_ROOM {
        state.db.list_users().await?
    } else {
        let (a, b) = dm_participants(room).expect("checked above");
        if sender.id != a && sender.id != b {
            // A hand-written room id must not fan out to bystanders.
            return Ok(());
        }
        let mut recipients = Vec::new();
        for id in [a, b] {
            if id == sender.id {
                continue;
            }
            if let Some(user) = state.db.find_user_by_id(id).await? {
                recipients.push(user);
            }
        }
        recipients
    };

    for user in recipients {
        if user.id == sender.id {
            continue;
        }
        let mut pending = base.clone();
        pending.chat_title = if room == LOBBY_ROOM {
            LOBBY_TITLE.to_owned()
        } else {
            sender.username.clone()
        };
        match state.storage_for(&user).await {
            Ok(storage) => {
                if let Err(error) = deliver_to_storage(state, &user, &storage, &pending).await {
                    tracing::debug!(
                        code = error.code(),
                        user = %user.username,
                        "could not deliver a local message"
                    );
                }
            }
            Err(_) => {
                // Locked or not yet opened: hold the copy until unlock.
                state.local.push(user.id, pending).await;
            }
        }
    }
    Ok(())
}

async fn deliver_to_storage(
    state: &AppState,
    user: &User,
    storage: &Arc<UserStorage>,
    pending: &PendingLocal,
) -> Result<(), AppError> {
    let kind = if dm_participants(&pending.room).is_some() {
        ChatKind::Direct
    } else {
        ChatKind::Group
    };
    let chat = storage
        .upsert_chat(NewChat {
            id: None,
            remote_id: Some(pending.room.clone()),
            title: pending.chat_title.clone(),
            kind,
            avatar_url: None,
            source: Source::Whatsapp,
            account_id: None,
        })
        .await?;
    let is_direct = kind == ChatKind::Direct;
    let copy = storage
        .insert_message(NewMessage {
            id: None,
            chat_id: chat.id,
            remote_id: Some(format!("ppipac:msg:{}", pending.source_message_id)),
            sender_id: Some(pending.sender_id.to_string()),
            sender_name: Some(pending.sender_name.clone()),
            direction: Direction::Incoming,
            kind: pending.kind,
            text: pending.text.clone(),
            media_id: None,
            timestamp: pending.timestamp,
            view_once: false,
            reply_to: None,
            status: crate::models::DeliveryStatus::Sent,
            raw_metadata: None,
            poll: None,
            thread_id: None,
            source: Source::Whatsapp,
            account_id: None,
        })
        .await?;
    crate::api::index_message(state, user.id, storage, &copy).await;
    crate::api::broadcast_message_event(state, user.id, "message.new", &copy);
    if let Err(error) = crate::api::broadcast_chat_update(state, storage, user.id, chat).await {
        tracing::debug!(code = error.code(), "could not broadcast a local chat");
    }
    // A direct room is already named after the sender, so the notification
    // title does not repeat the name.
    let chat_title = if is_direct {
        ""
    } else {
        pending.chat_title.as_str()
    };
    crate::api::notify_incoming(
        state,
        user,
        chat_title,
        Some(&pending.sender_name),
        pending.text.as_deref(),
        false,
    )
    .await;
    Ok(())
}

/// Copy a read receipt from the reader's side of a 1:1 room into the sender's
/// own copy.
///
/// Copies are tagged `ppipac:msg:<source id>`, so the reader's incoming rows
/// map straight back to the sender's message id. The update happens in the
/// sender's vault and the event is broadcast to the sender only; a locked
/// sender vault simply means no receipt yet, and the next read can deliver it.
/// Lobby chats have no single peer and are ignored.
pub async fn deliver_read_receipt(
    state: &AppState,
    reader: &User,
    chat: &Chat,
) -> Result<(), AppError> {
    let Some(room) = chat.remote_id.as_deref() else {
        return Ok(());
    };
    let Some((a, b)) = dm_participants(room) else {
        return Ok(());
    };
    if reader.id != a && reader.id != b {
        return Ok(());
    }
    let peer_id = if reader.id == a { b } else { a };
    let Some(peer) = state.db.find_user_by_id(peer_id).await? else {
        return Ok(());
    };

    let reader_storage = state.storage_for(reader).await?;
    let remote_ids = reader_storage
        .remote_ids_for_direction(chat.id, Direction::Incoming, 200)
        .await?;
    if remote_ids.is_empty() {
        return Ok(());
    }
    let Ok(peer_storage) = state.storage_for(&peer).await else {
        return Ok(());
    };
    let Some(peer_chat) = peer_storage.get_chat_by_remote_id(room).await? else {
        return Ok(());
    };

    let mut updated_ids = Vec::new();
    for remote in remote_ids {
        let Some(source) = remote.strip_prefix("ppipac:msg:") else {
            continue;
        };
        let Ok(source_id) = Uuid::parse_str(source) else {
            continue;
        };
        let Some(message) = peer_storage.get_message(source_id).await? else {
            continue;
        };
        if message.chat_id != peer_chat.id
            || message.status == DeliveryStatus::Read
            || message.sender_id != peer.id.to_string()
        {
            continue;
        }
        peer_storage
            .set_status(message.id, DeliveryStatus::Read)
            .await?;
        updated_ids.push(message.id);
        if let Some(message) = peer_storage.get_message(message.id).await? {
            crate::api::broadcast_message_event(state, peer.id, "message.updated", &message);
        }
    }
    if !updated_ids.is_empty() {
        state.ws.broadcast(
            peer.id,
            serde_json::json!({
                "type": "receipt",
                "data": {
                    "chat_id": peer_chat.id,
                    "message_ids": updated_ids,
                    "status": "read",
                    "timestamp": chrono::Utc::now(),
                }
            }),
        );
    }
    Ok(())
}

/// Deliver copies that waited for this user's vault to unlock.
pub async fn flush_pending(state: &AppState, user: User) {
    let pending = state.local.take(user.id).await;
    if pending.is_empty() {
        return;
    }
    let Ok(storage) = state.storage_for(&user).await else {
        for item in pending {
            state.local.push(user.id, item).await;
        }
        return;
    };
    for item in pending {
        if let Err(error) = deliver_to_storage(state, &user, &storage, &item).await {
            tracing::debug!(code = error.code(), "could not replay a local message");
            state.local.push(user.id, item).await;
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dm_rooms_are_sorted_and_stable() {
        let a = Uuid::parse_str("11111111-1111-1111-1111-111111111111").unwrap();
        let b = Uuid::parse_str("22222222-2222-2222-2222-222222222222").unwrap();
        assert_eq!(dm_room(a, b), dm_room(b, a));
        assert_eq!(
            dm_room(a, b),
            "ppipac:dm:11111111-1111-1111-1111-111111111111:22222222-2222-2222-2222-222222222222"
        );
        assert_eq!(dm_participants(&dm_room(a, b)), Some((a, b)));
    }

    #[test]
    fn malformed_room_ids_are_rejected() {
        assert_eq!(dm_participants("ppipac:lobby"), None);
        assert_eq!(dm_participants("ppipac:dm:not-a-uuid:also-not"), None);
        let a = Uuid::parse_str("11111111-1111-1111-1111-111111111111").unwrap();
        assert_eq!(dm_participants(&dm_room(a, a)), None);
    }
}
