//Co-created by ai DeepSeek V4.1 Flash 1017
//! Server-local conversations.
//!
//! A chat whose `remote_id` starts with `ppipac:` never leaves the instance.
//! The shared lobby is one such room: every account gets the same chat and a
//! message is copied into each participant's own (individually encrypted)
//! storage. If a participant's vault is locked the copy is held in memory and
//! delivered on their next unlock; it is never written as plaintext.

use std::collections::HashMap;
use std::sync::Arc;

use tokio::sync::Mutex;
use uuid::Uuid;

use crate::error::AppError;
use crate::models::{
    Chat, ChatKind, Direction, Message, MessageKind, NewChat, NewMessage, Source, User,
};
use crate::state::AppState;
use crate::storage::UserStorage;

/// Display name of the shared room.
pub const LOBBY_TITLE: &str = "ppipac lobby";

/// Prefix that marks a chat as instance-local.
pub const LOCAL_PREFIX: &str = "ppipac:";
/// Stable room id for the shared lobby.
pub const LOBBY_ROOM: &str = "ppipac:lobby";

/// A copy waiting for a locked vault.
#[derive(Debug, Clone)]
pub struct PendingLocal {
    pub room: String,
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

    #[must_use]
    pub async fn len(&self) -> usize {
        self.pending
            .lock()
            .await
            .values()
            .map(Vec::len)
            .sum()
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

/// Copy a just-sent lobby message into every other account.
pub async fn deliver_room_message(
    state: &AppState,
    sender: &User,
    chat: &Chat,
    message: &Message,
) -> Result<(), AppError> {
    if chat.remote_id.as_deref() != Some(LOBBY_ROOM) {
        return Ok(());
    }
    let pending = PendingLocal {
        room: LOBBY_ROOM.to_owned(),
        source_message_id: message.id,
        sender_id: sender.id,
        sender_name: sender.username.clone(),
        text: message
            .text
            .clone()
            .or_else(|| message.media.as_ref().map(|_| "[attachment]".to_owned())),
        kind: MessageKind::Text,
        timestamp: message.timestamp,
    };

    for user in state.db.list_users().await? {
        if user.id == sender.id {
            continue;
        }
        match state.storage_for(&user).await {
            Ok(storage) => {
                if let Err(error) = deliver_to_storage(state, &user, &storage, &pending).await {
                    tracing::debug!(
                        code = error.code(),
                        user = %user.username,
                        "could not deliver a lobby message"
                    );
                }
            }
            Err(_) => {
                // Locked or not yet opened: hold the copy until unlock.
                state.local.push(user.id, pending.clone()).await;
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
    let chat = storage
        .upsert_chat(NewChat {
            id: None,
            remote_id: Some(pending.room.clone()),
            title: LOBBY_TITLE.to_owned(),
            kind: ChatKind::Group,
            avatar_url: None,
            source: Source::Whatsapp,
            account_id: None,
        })
        .await?;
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
        tracing::debug!(code = error.code(), "could not broadcast the lobby chat");
    }
    crate::api::notify_incoming(
        state,
        user,
        LOBBY_TITLE,
        Some(&pending.sender_name),
        pending.text.as_deref(),
        false,
    )
    .await;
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
            tracing::debug!(code = error.code(), "could not replay a lobby message");
            state.local.push(user.id, item).await;
            break;
        }
    }
}
