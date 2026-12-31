//! Message actions that are not part of the core send/edit/delete flow:
//! forwarding, pinning, saving, saved-message listing, channel pins and the
//! mentions inbox.

use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use chrono::{Duration, Utc};
use serde::Deserialize;

use crate::auth::Actor;
use crate::error::{ApiError, ApiJson};
use crate::models::{
    normalize_limit, ForwardMessageRequest, MentionItem, MentionsPage, Message, MessageKind,
    MessagePinResponse, MessageSaveResponse, MessagesPage, DEFAULT_PAGE_LIMIT, MESSAGE_PAGE_LIMIT,
};
use crate::state::AppState;
use crate::store::{
    new_id, LocationRecord, MessageRecord, NewMessage, PollOptionRecord, PollRecord, Store,
};

fn non_empty(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|value| !value.is_empty())
}

fn page_by_id<T: Clone>(
    items: Vec<T>,
    id_of: impl Fn(&T) -> &str,
    limit: usize,
    cursor: Option<&str>,
) -> Result<(Vec<T>, Option<String>), ApiError> {
    let start = match non_empty(cursor) {
        Some(cursor) => items
            .iter()
            .position(|item| id_of(item) == cursor)
            .map(|index| index + 1)
            .ok_or_else(|| ApiError::validation("Invalid cursor"))?,
        None => 0,
    };
    let page: Vec<T> = items.iter().skip(start).take(limit).cloned().collect();
    let has_more = start + page.len() < items.len();
    let next_cursor = if has_more {
        page.last().map(|item| id_of(item).to_string())
    } else {
        None
    };
    Ok((page, next_cursor))
}

// ---------------------------------------------------------------------------
// Forward
// ---------------------------------------------------------------------------

/// `POST /api/v1/messages/{id}/forward {chatId, clientId?}` — copies a message
/// into another conversation, preserving media/poll/location/contact metadata
/// and marking `forwardedFrom`. Idempotent on `clientId` in the target chat.
pub async fn forward_message(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(message_id): Path<String>,
    ApiJson(request): ApiJson<ForwardMessageRequest>,
) -> Result<(StatusCode, Json<Message>), ApiError> {
    let now = Utc::now();
    let mut store = state.store.write().expect("store lock poisoned");
    let source = store
        .find_message(&message_id)
        .cloned()
        .ok_or_else(|| ApiError::not_found("Message"))?;
    crate::handlers::chats::ensure_conversation_member(&store, &source.chat_id, &actor.id)?;
    if source.kind == MessageKind::Deleted {
        return Err(ApiError::validation("Cannot forward a deleted message"));
    }
    if store.is_hidden_for(&message_id, &actor.id) {
        return Err(ApiError::not_found("Message"));
    }
    let target_id = request.chat_id.trim().to_string();
    let caps = crate::handlers::chats::ensure_conversation_member(&store, &target_id, &actor.id)?;
    if !caps.send {
        return Err(ApiError::forbidden("Sending is disabled in this chat"));
    }
    if source.kind == MessageKind::Poll && !caps.poll {
        return Err(ApiError::forbidden("Polls aren't available in this chat"));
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
    if let Some(existing) = store.find_message_by_client_id(&target_id, &actor.id, &client_id) {
        let view = store.message_view(existing, &actor.id, now);
        return Ok((StatusCode::CREATED, Json(view)));
    }

    let message_id = new_id("msg");

    // Clone poll state into a fresh poll owned by the forwarded message.
    let poll_id = if let Some(source_poll_id) = source.poll_id.as_deref() {
        let source_poll = store
            .polls
            .get(source_poll_id)
            .cloned()
            .ok_or_else(|| ApiError::not_found("Poll"))?;
        let new_poll_id = new_id("poll");
        let options: Vec<PollOptionRecord> = source_poll
            .options
            .iter()
            .map(|option| PollOptionRecord {
                id: new_id("opt"),
                label: option.label.clone(),
            })
            .collect();
        let record = PollRecord {
            id: new_poll_id.clone(),
            chat_id: Some(target_id.clone()),
            message_id: Some(message_id.clone()),
            created_by: actor.id.clone(),
            question: source_poll.question,
            options,
            multiple: source_poll.multiple,
            votes: Default::default(),
            created_at: now,
            closes_at: source_poll.closes_at,
            closed: source_poll.closed,
        };
        store.polls.insert(new_poll_id.clone(), record);
        Some(new_poll_id)
    } else {
        None
    };

    let location_id = if let Some(source_loc_id) = source.location_id.as_deref() {
        let source_loc = store
            .locations
            .get(source_loc_id)
            .cloned()
            .ok_or_else(|| ApiError::not_found("Location"))?;
        let mut data = source_loc.data;
        let new_loc_id = new_id("loc");
        if data.live {
            data.sharing_id = Some(new_loc_id.clone());
        }
        store.locations.insert(
            new_loc_id.clone(),
            LocationRecord {
                id: new_loc_id.clone(),
                chat_id: target_id.clone(),
                message_id: message_id.clone(),
                owner_id: actor.id.clone(),
                data,
            },
        );
        Some(new_loc_id)
    } else {
        None
    };

    let mentions = store.extract_mentions(&source.body);
    let expires_at = store
        .disappearing_ttl(&target_id)
        .map(|secs| now + Duration::seconds(secs as i64));

    let mut new_message = NewMessage::new(
        &target_id,
        &actor.id,
        client_id,
        source.kind,
        source.body.clone(),
        now,
    );
    new_message.id = Some(message_id);
    new_message.media_ids = source.media_ids.clone();
    new_message.poll_id = poll_id;
    new_message.mentions = mentions;
    new_message.location_id = location_id;
    new_message.contact = source.contact.clone();
    new_message.story = source.story.clone();
    new_message.forwarded_from = Some(source.sender_id.clone());
    new_message.expires_at = expires_at;

    let record = store
        .push_message(new_message)
        .ok_or_else(|| ApiError::not_found("Conversation"))?;
    let actor_view = store.message_view(&record, &actor.id, now);
    let neutral_view = store.message_view(&record, "", now);
    drop(store);

    state.publish(
        "message.new",
        Some(target_id),
        serde_json::to_value(&neutral_view)
            .map_err(|error| ApiError::internal(format!("Could not serialize event: {error}")))?,
    );
    Ok((StatusCode::CREATED, Json(actor_view)))
}

// ---------------------------------------------------------------------------
// Pin / save
// ---------------------------------------------------------------------------

fn visible_message(
    store: &Store,
    message_id: &str,
    actor_id: &str,
) -> Result<MessageRecord, ApiError> {
    let record = store
        .find_message(message_id)
        .cloned()
        .ok_or_else(|| ApiError::not_found("Message"))?;
    crate::handlers::chats::ensure_conversation_member(store, &record.chat_id, actor_id)?;
    if store.is_hidden_for(message_id, actor_id) {
        return Err(ApiError::not_found("Message"));
    }
    Ok(record)
}

/// `POST /api/v1/messages/{id}/pin` — toggle pinned state for everyone.
pub async fn pin_message(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(message_id): Path<String>,
) -> Result<Json<MessagePinResponse>, ApiError> {
    let now = Utc::now();
    let mut store = state.store.write().expect("store lock poisoned");
    let record = visible_message(&store, &message_id, &actor.id)?;
    if record.kind == MessageKind::Deleted {
        return Err(ApiError::validation("Cannot pin a deleted message"));
    }
    let pinned = if store.message_pins.contains(&message_id) {
        store.message_pins.remove(&message_id);
        false
    } else {
        store.message_pins.insert(message_id.clone());
        true
    };
    let view = store.message_view(&record, "", now);
    let chat_id = record.chat_id;
    drop(store);
    state.publish(
        "message.updated",
        Some(chat_id),
        serde_json::to_value(&view)
            .map_err(|error| ApiError::internal(format!("Could not serialize event: {error}")))?,
    );
    Ok(Json(MessagePinResponse { message_id, pinned }))
}

/// `POST /api/v1/messages/{id}/save` — toggle the caller's saved-message flag.
pub async fn save_message(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(message_id): Path<String>,
) -> Result<Json<MessageSaveResponse>, ApiError> {
    let mut store = state.store.write().expect("store lock poisoned");
    let record = visible_message(&store, &message_id, &actor.id)?;
    if record.kind == MessageKind::Deleted {
        return Err(ApiError::validation("Cannot save a deleted message"));
    }
    let entry = store.message_saves.entry(actor.id.clone()).or_default();
    let saved = if entry.contains(&message_id) {
        entry.remove(&message_id);
        false
    } else {
        entry.insert(message_id.clone());
        true
    };
    Ok(Json(MessageSaveResponse { message_id, saved }))
}

#[derive(Debug, Default, Deserialize)]
pub struct SavedMessagesQuery {
    pub limit: Option<usize>,
    pub cursor: Option<String>,
}

/// `GET /api/v1/saved/messages?limit=&cursor=` — messages the caller saved,
/// newest first across every conversation they belong to.
pub async fn list_saved_messages(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Query(query): Query<SavedMessagesQuery>,
) -> Result<Json<MessagesPage>, ApiError> {
    let limit = normalize_limit(query.limit, MESSAGE_PAGE_LIMIT)?;
    let now = Utc::now();
    let store = state.store.read().expect("store lock poisoned");
    let saved = store.message_saves.get(&actor.id);
    let mut items: Vec<Message> = store
        .messages
        .values()
        .flatten()
        .filter(|message| {
            saved.is_some_and(|set| set.contains(&message.id))
                && store.is_conversation_member(&message.chat_id, &actor.id)
                && !store.is_hidden_for(&message.id, &actor.id)
        })
        .map(|message| store.message_view(message, &actor.id, now))
        .collect();
    items.sort_by(|a, b| b.sent_at.cmp(&a.sent_at).then_with(|| a.id.cmp(&b.id)));
    let (page, next_cursor) = page_by_id(
        items,
        |item| item.id.as_str(),
        limit,
        query.cursor.as_deref(),
    )?;
    Ok(Json(MessagesPage {
        items: page,
        next_cursor,
    }))
}

#[derive(Debug, Default, Deserialize)]
pub struct PinsQuery {
    pub limit: Option<usize>,
    pub cursor: Option<String>,
}

/// `GET /api/v1/channels/{id}/pins?limit=&cursor=` — pinned messages in a
/// channel, newest first.
pub async fn list_channel_pins(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(channel_id): Path<String>,
    Query(query): Query<PinsQuery>,
) -> Result<Json<MessagesPage>, ApiError> {
    let limit = normalize_limit(query.limit, DEFAULT_PAGE_LIMIT)?;
    let now = Utc::now();
    let store = state.store.read().expect("store lock poisoned");
    crate::handlers::chats::ensure_conversation_member(&store, &channel_id, &actor.id)?;
    let Some(messages) = store.messages.get(&channel_id) else {
        return Ok(Json(MessagesPage {
            items: Vec::new(),
            next_cursor: None,
        }));
    };
    let mut items: Vec<Message> = messages
        .iter()
        .filter(|message| {
            store.message_pins.contains(&message.id) && !store.is_hidden_for(&message.id, &actor.id)
        })
        .map(|message| store.message_view(message, &actor.id, now))
        .collect();
    items.sort_by(|a, b| b.sent_at.cmp(&a.sent_at).then_with(|| a.id.cmp(&b.id)));
    let (page, next_cursor) = page_by_id(
        items,
        |item| item.id.as_str(),
        limit,
        query.cursor.as_deref(),
    )?;
    Ok(Json(MessagesPage {
        items: page,
        next_cursor,
    }))
}

// ---------------------------------------------------------------------------
// Mentions
// ---------------------------------------------------------------------------

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MentionsQuery {
    pub limit: Option<usize>,
    pub cursor: Option<String>,
    pub channel_id: Option<String>,
    #[serde(alias = "channel_id")]
    pub channel_id_snake: Option<String>,
    pub unread_only: Option<bool>,
}

/// `GET /api/v1/mentions?limit=&cursor=&channelId=&unreadOnly=` — messages
/// mentioning the caller (`@handle`), newest first.
pub async fn list_mentions(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Query(query): Query<MentionsQuery>,
) -> Result<Json<MentionsPage>, ApiError> {
    let limit = normalize_limit(query.limit, DEFAULT_PAGE_LIMIT)?;
    let now = Utc::now();
    let store = state.store.read().expect("store lock poisoned");
    let channel_filter = non_empty(query.channel_id.as_deref())
        .or_else(|| non_empty(query.channel_id_snake.as_deref()));
    if let Some(conversation_id) = channel_filter {
        crate::handlers::chats::ensure_conversation_member(&store, conversation_id, &actor.id)?;
    }
    let unread_only = query.unread_only.unwrap_or(false);
    let mut items: Vec<MentionItem> = Vec::new();
    for message in store.messages.values().flatten() {
        if !message.mentions.iter().any(|id| id == &actor.id) {
            continue;
        }
        if store.is_hidden_for(&message.id, &actor.id) {
            continue;
        }
        if let Some(filter) = channel_filter {
            if message.chat_id != filter {
                continue;
            }
        }
        if unread_only {
            let read_at = store
                .reads
                .get(&message.chat_id)
                .and_then(|by_user| by_user.get(&actor.id))
                .copied();
            if read_at.is_some_and(|at| message.created_at <= at) {
                continue;
            }
        }
        let (channel_name, channel_id) = if let Some(channel) = store.channel(&message.chat_id) {
            if !channel.member_ids.iter().any(|id| id == &actor.id) {
                continue;
            }
            (format!("#{}", channel.name), channel.id.clone())
        } else if let Some(chat) = store.chat(&message.chat_id) {
            if !chat.participant_ids.iter().any(|id| id == &actor.id) {
                continue;
            }
            let title = if chat.kind == crate::models::ChatKind::Dm {
                chat.participant_ids
                    .iter()
                    .find(|id| *id != &actor.id)
                    .and_then(|id| store.user_record(id))
                    .map(|user| user.name.clone())
                    .unwrap_or_else(|| "Direct message".to_string())
            } else {
                chat.title.clone().unwrap_or_else(|| "Group".to_string())
            };
            (title, chat.id.clone())
        } else {
            continue;
        };
        items.push(MentionItem {
            channel_id,
            channel_name,
            message: store.message_view(message, &actor.id, now),
        });
    }
    items.sort_by(|a, b| {
        b.message
            .sent_at
            .cmp(&a.message.sent_at)
            .then_with(|| a.message.id.cmp(&b.message.id))
    });
    let (page, next_cursor) = page_by_id(
        items,
        |item| item.message.id.as_str(),
        limit,
        query.cursor.as_deref(),
    )?;
    Ok(Json(MentionsPage {
        items: page,
        next_cursor,
    }))
}
