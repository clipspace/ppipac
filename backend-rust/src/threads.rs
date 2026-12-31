//! Channel/chat threads: thread root + cursor-paginated replies and a
//! convenience `POST /messages/{id}/replies` endpoint.

use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use chrono::Utc;
use serde::Deserialize;

use crate::auth::Actor;
use crate::error::{ApiError, ApiJson};
use crate::models::{
    normalize_limit, Message, MessageKind, SendMessageRequest, ThreadResponse, THREAD_PAGE_LIMIT,
};
use crate::state::AppState;
use crate::store::{new_id, NewMessage, Store};

#[derive(Debug, Default, Deserialize)]
pub struct ThreadQuery {
    pub limit: Option<usize>,
    pub cursor: Option<String>,
}

fn non_empty(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|value| !value.is_empty())
}

fn resolve_root<'a>(
    store: &'a Store,
    message_id: &str,
) -> Result<&'a crate::store::MessageRecord, ApiError> {
    let message = store
        .find_message(message_id)
        .ok_or_else(|| ApiError::not_found("Message"))?;
    match message.thread_root_id.as_deref() {
        Some(root_id) => store
            .find_message(root_id)
            .ok_or_else(|| ApiError::not_found("Thread root")),
        None => Ok(message),
    }
}

/// `GET /api/v1/messages/{id}/thread?limit=&cursor=` — returns the root
/// message and its replies in chronological order. Passing either the root
/// or any reply id resolves to the same thread.
pub async fn get_thread(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(message_id): Path<String>,
    Query(query): Query<ThreadQuery>,
) -> Result<Json<ThreadResponse>, ApiError> {
    let limit = normalize_limit(query.limit, THREAD_PAGE_LIMIT)?;
    let now = Utc::now();
    let store = state.store.read().expect("store lock poisoned");
    let root = resolve_root(&store, &message_id)?;
    crate::handlers::chats::ensure_conversation_member(&store, &root.chat_id, &actor.id)?;
    if store.is_hidden_for(&root.id, &actor.id) {
        return Err(ApiError::not_found("Message"));
    }

    let mut replies: Vec<&crate::store::MessageRecord> = store
        .messages
        .get(&root.chat_id)
        .map(|messages| {
            messages
                .iter()
                .filter(|message| {
                    message.thread_root_id.as_deref() == Some(root.id.as_str())
                        && !store.is_hidden_for(&message.id, &actor.id)
                })
                .collect()
        })
        .unwrap_or_default();
    replies.sort_by(|a, b| {
        a.created_at
            .cmp(&b.created_at)
            .then_with(|| a.id.cmp(&b.id))
    });

    let start = match non_empty(query.cursor.as_deref()) {
        Some(cursor) => replies
            .iter()
            .position(|message| message.id == cursor)
            .map(|index| index + 1)
            .ok_or_else(|| ApiError::validation("Invalid cursor"))?,
        None => 0,
    };
    let page: Vec<&crate::store::MessageRecord> =
        replies.iter().skip(start).take(limit).copied().collect();
    let has_more = start + page.len() < replies.len();
    let next_cursor = if has_more {
        page.last().map(|message| message.id.clone())
    } else {
        None
    };

    let root_view = store.message_view(root, &actor.id, now);
    let reply_views: Vec<Message> = page
        .iter()
        .map(|message| store.message_view(message, &actor.id, now))
        .collect();
    Ok(Json(ThreadResponse {
        root: root_view,
        replies: reply_views,
        next_cursor,
    }))
}

/// `POST /api/v1/messages/{id}/replies {body, clientId?}` — appends a reply to
/// the message's thread. Idempotent on `clientId` for the sender.
pub async fn post_reply(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(message_id): Path<String>,
    ApiJson(request): ApiJson<SendMessageRequest>,
) -> Result<(StatusCode, Json<Message>), ApiError> {
    let now = Utc::now();
    let mut store = state.store.write().expect("store lock poisoned");
    let root = resolve_root(&store, &message_id)?.clone();
    let conversation_id = root.chat_id.clone();
    let caps =
        crate::handlers::chats::ensure_conversation_member(&store, &conversation_id, &actor.id)?;
    if !caps.send {
        return Err(ApiError::forbidden(
            "Sending is disabled in this conversation",
        ));
    }
    if root.kind == MessageKind::Deleted {
        return Err(ApiError::validation("Cannot reply in a deleted thread"));
    }

    if request.kind.is_some_and(|kind| kind != MessageKind::Text)
        || request.poll.is_some()
        || request.location.is_some()
        || request.contact.is_some()
        || request.story_id.is_some()
        || request
            .media_ids
            .as_ref()
            .is_some_and(|ids| !ids.is_empty())
    {
        return Err(ApiError::validation(
            "Thread replies accept text body only; use POST /chats/{id}/messages with threadRootId for attachments",
        ));
    }
    let body = request.body.unwrap_or_default();
    let trimmed = body.trim();
    let count = trimmed.chars().count();
    if count == 0 {
        return Err(ApiError::validation("Message body must not be empty"));
    }
    if count > 4000 {
        return Err(ApiError::validation(
            "Message body must be 4000 characters or fewer",
        ));
    }
    let client_id = match non_empty(request.client_id.as_deref()) {
        Some(value) => {
            if value.chars().count() > 120 {
                return Err(ApiError::validation(
                    "clientId must be 120 characters or fewer",
                ));
            }
            value.to_string()
        }
        None => new_id("c"),
    };
    if let Some(existing) = store.find_message_by_client_id(&conversation_id, &actor.id, &client_id)
    {
        let view = store.message_view(existing, &actor.id, now);
        return Ok((StatusCode::CREATED, Json(view)));
    }

    let mentions = store.extract_mentions(trimmed);
    let expires_at = store
        .disappearing_ttl(&conversation_id)
        .map(|secs| now + chrono::Duration::seconds(secs as i64));
    let mut new_message = NewMessage::new(
        &conversation_id,
        &actor.id,
        client_id,
        MessageKind::Text,
        trimmed.to_string(),
        now,
    );
    new_message.thread_root_id = Some(root.id.clone());
    new_message.reply_to_id = Some(root.id.clone());
    new_message.mentions = mentions;
    new_message.expires_at = expires_at;
    let record = store
        .push_message(new_message)
        .ok_or_else(|| ApiError::not_found("Conversation"))?;
    let actor_view = store.message_view(&record, &actor.id, now);
    let neutral_view = store.message_view(&record, "", now);
    drop(store);

    state.publish(
        "message.new",
        Some(conversation_id),
        serde_json::to_value(&neutral_view)
            .map_err(|error| ApiError::internal(format!("Could not serialize event: {error}")))?,
    );
    Ok((StatusCode::CREATED, Json(actor_view)))
}
