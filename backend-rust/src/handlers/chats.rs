use axum::{
    body::Bytes,
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use chrono::{DateTime, Duration, Utc};

use crate::auth::Actor;
use crate::error::{ApiError, ApiJson};
use crate::models::{
    normalize_limit, Chat, ChatCapabilities, ChatKind, ChatsPage, ChatsQuery, ContactCard,
    ContactInput, CreateChatRequest, DeleteMessageQuery, DeletedMessageResponse,
    EditMessageRequest, LocationData, Message, MessageKind, MessagesPage, MessagesQuery,
    PatchChatRequest, PollInput, ReactRequest, ReadRequest, ReadResponse, SendMessageRequest,
    StoryRef, TypingResponse, DEFAULT_PAGE_LIMIT, MESSAGE_PAGE_LIMIT,
};
use crate::state::AppState;
use crate::store::{
    new_id, ChatRecord, LocationRecord, MessageRecord, NewMessage, PollOptionRecord, PollRecord,
    Store,
};

pub(crate) fn ensure_participant<'a>(
    store: &'a Store,
    chat_id: &str,
    actor_id: &str,
) -> Result<&'a ChatRecord, ApiError> {
    let chat = store
        .chat(chat_id)
        .ok_or_else(|| ApiError::not_found("Chat"))?;
    if !chat.participant_ids.iter().any(|id| id == actor_id) {
        return Err(ApiError::forbidden(
            "You are not a participant in this chat",
        ));
    }
    Ok(chat)
}

fn non_empty(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|value| !value.is_empty())
}

/// Membership + capability check shared by chat and channel message routes.
pub(crate) fn ensure_conversation_member(
    store: &Store,
    conversation_id: &str,
    actor_id: &str,
) -> Result<ChatCapabilities, ApiError> {
    if !store.conversation_exists(conversation_id) {
        return Err(ApiError::not_found("Conversation"));
    }
    if !store.is_conversation_member(conversation_id, actor_id) {
        return Err(ApiError::forbidden(
            "You are not a participant in this conversation",
        ));
    }
    Ok(store
        .conversation_capabilities(conversation_id)
        .unwrap_or_default())
}

pub(crate) fn validate_caption(body: &str) -> Result<String, ApiError> {
    let trimmed = body.trim();
    if trimmed.chars().count() > 2200 {
        return Err(ApiError::validation(
            "body must be 2200 characters or fewer",
        ));
    }
    Ok(trimmed.to_string())
}

// ---------------------------------------------------------------------------
// Chats
// ---------------------------------------------------------------------------

pub async fn list_chats(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Query(query): Query<ChatsQuery>,
) -> Result<Json<ChatsPage>, ApiError> {
    let filter = non_empty(query.filter.as_deref()).unwrap_or("all");
    if !matches!(filter, "all" | "unread" | "groups" | "archived") {
        return Err(ApiError::validation(
            "filter must be all, unread, groups or archived",
        ));
    }
    let limit = normalize_limit(query.limit, DEFAULT_PAGE_LIMIT)?;
    let q = query
        .q
        .as_deref()
        .map(str::trim)
        .unwrap_or("")
        .to_lowercase();
    let store = state.store.read().expect("store lock poisoned");
    let now = Utc::now();

    let mut entries: Vec<(Chat, bool, ChatKind)> = store
        .chats
        .iter()
        .filter(|chat| chat.participant_ids.iter().any(|id| id == &actor.id))
        .map(|chat| {
            let archived = chat.archived_by.contains(&actor.id);
            let summary = store.chat_summary(chat, &actor.id, now);
            (summary, archived, chat.kind)
        })
        .collect();
    entries.sort_by(|(a, _, _), (b, _, _)| {
        b.pinned
            .cmp(&a.pinned)
            .then_with(|| b.last_message_at.cmp(&a.last_message_at))
            .then_with(|| a.id.cmp(&b.id))
    });

    let items: Vec<Chat> = entries
        .into_iter()
        .filter(|(chat, archived, kind)| match filter {
            "archived" => *archived,
            "unread" => !*archived && chat.unread > 0,
            "groups" => !*archived && *kind == ChatKind::Group,
            _ => !*archived,
        })
        .map(|(chat, _, _)| chat)
        .filter(|chat| {
            if q.is_empty() {
                return true;
            }
            chat.title
                .as_deref()
                .is_some_and(|title| title.to_lowercase().contains(&q))
                || chat.preview.to_lowercase().contains(&q)
                || chat.members.iter().any(|member_id| {
                    store.user_record(member_id).is_some_and(|user| {
                        user.name.to_lowercase().contains(&q)
                            || user.handle.to_lowercase().contains(&q)
                    })
                })
        })
        .collect();

    let start = match non_empty(query.cursor.as_deref()) {
        Some(cursor) => items
            .iter()
            .position(|chat| chat.id == cursor)
            .map(|index| index + 1)
            .ok_or_else(|| ApiError::validation("Invalid cursor"))?,
        None => 0,
    };
    let page: Vec<Chat> = items.iter().skip(start).take(limit).cloned().collect();
    let has_more = start + page.len() < items.len();
    let next_cursor = if has_more {
        page.last().map(|chat| chat.id.clone())
    } else {
        None
    };
    Ok(Json(ChatsPage {
        items: page,
        next_cursor,
    }))
}

pub async fn get_chat(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(id): Path<String>,
) -> Result<Json<Chat>, ApiError> {
    let store = state.store.read().expect("store lock poisoned");
    let chat = ensure_participant(&store, &id, &actor.id)?;
    Ok(Json(store.chat_summary(chat, &actor.id, Utc::now())))
}

pub async fn create_chat(
    State(state): State<AppState>,
    Actor(actor): Actor,
    ApiJson(request): ApiJson<CreateChatRequest>,
) -> Result<(StatusCode, Json<Chat>), ApiError> {
    let now = Utc::now();
    let mut store = state.store.write().expect("store lock poisoned");

    let mut member_ids: Vec<String> = vec![actor.id.clone()];
    for raw in &request.member_ids {
        let member_id = if raw == &actor.id {
            actor.id.clone()
        } else {
            store
                .find_user_by_identity(raw)
                .map(|user| user.id.clone())
                .ok_or_else(|| ApiError::validation(format!("Unknown member: {raw}")))?
        };
        if !member_ids.contains(&member_id) {
            member_ids.push(member_id);
        }
    }
    let other_members = member_ids.len().saturating_sub(1);

    match request.kind {
        ChatKind::Dm => {
            if other_members != 1 {
                return Err(ApiError::validation(
                    "DM chats require exactly one other member",
                ));
            }
            // Return the existing DM if this pair already has one.
            if let Some(existing) = store.chats.iter().find(|chat| {
                chat.kind == ChatKind::Dm
                    && chat.participant_ids.len() == 2
                    && member_ids
                        .iter()
                        .all(|id| chat.participant_ids.contains(id))
            }) {
                let summary = store.chat_summary(existing, &actor.id, now);
                return Ok((StatusCode::OK, Json(summary)));
            }
        }
        ChatKind::Group => {
            if other_members < 1 {
                return Err(ApiError::validation(
                    "Group chats require at least one other member",
                ));
            }
        }
        ChatKind::Channel => {
            return Err(ApiError::validation(
                "Use POST /channels to create a channel",
            ));
        }
    }

    let title = request
        .title
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);
    if title
        .as_deref()
        .is_some_and(|value| value.chars().count() > 80)
    {
        return Err(ApiError::validation("title must be 80 characters or fewer"));
    }
    let title = match request.kind {
        ChatKind::Group => Some(title.unwrap_or_else(|| "New group".to_string())),
        ChatKind::Dm | ChatKind::Channel => None,
    };
    let chat = ChatRecord {
        id: new_id("chat"),
        kind: request.kind,
        title,
        participant_ids: member_ids,
        avatar_color_key: ((store.chats.len() % 6) + 1) as u8,
        created_at: now,
        updated_at: now,
        pinned_by: Default::default(),
        muted_by: Default::default(),
        archived_by: Default::default(),
        unread_by: Default::default(),
        capabilities: ChatCapabilities::default(),
        disappearing_ttl_seconds: None,
    };
    store.chats.push(chat.clone());
    let summary = store.chat_summary(&chat, &actor.id, now);
    Ok((StatusCode::CREATED, Json(summary)))
}

pub async fn patch_chat(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(id): Path<String>,
    ApiJson(request): ApiJson<PatchChatRequest>,
) -> Result<Json<Chat>, ApiError> {
    let now = Utc::now();
    let mut store = state.store.write().expect("store lock poisoned");
    ensure_participant(&store, &id, &actor.id)?;
    if let Some(ttl) = request.disappearing_ttl_seconds {
        if ttl > 2_592_000 {
            return Err(ApiError::validation(
                "disappearingTtlSeconds must be between 0 and 2592000",
            ));
        }
    }
    if let Some(ttl) = request.disappearing_ttl_seconds {
        if let Some(chat) = store.chat_mut(&id) {
            chat.disappearing_ttl_seconds = if ttl == 0 { None } else { Some(ttl) };
        }
    }

    if let Some(muted) = request.muted {
        if let Some(chat) = store.chat_mut(&id) {
            if muted {
                chat.muted_by.insert(actor.id.clone());
            } else {
                chat.muted_by.remove(&actor.id);
            }
        }
    }
    if let Some(pinned) = request.pinned {
        if let Some(chat) = store.chat_mut(&id) {
            if pinned {
                chat.pinned_by.insert(actor.id.clone());
            } else {
                chat.pinned_by.remove(&actor.id);
            }
        }
    }
    if let Some(archived) = request.archived {
        if let Some(chat) = store.chat_mut(&id) {
            if archived {
                chat.archived_by.insert(actor.id.clone());
            } else {
                chat.archived_by.remove(&actor.id);
            }
        }
    }
    if let Some(unread) = request.unread {
        if unread {
            if let Some(chat) = store.chat_mut(&id) {
                chat.unread_by.insert(actor.id.clone());
            }
        } else {
            let latest = store
                .messages
                .get(&id)
                .and_then(|messages| messages.last())
                .map(|message| message.created_at)
                .unwrap_or(now);
            if let Some(chat) = store.chat_mut(&id) {
                chat.unread_by.remove(&actor.id);
            }
            store
                .reads
                .entry(id.clone())
                .or_default()
                .insert(actor.id.clone(), latest);
        }
    }
    let chat = store.chat(&id).ok_or_else(|| ApiError::not_found("Chat"))?;
    Ok(Json(store.chat_summary(chat, &actor.id, now)))
}

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

pub async fn list_messages(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(id): Path<String>,
    Query(query): Query<MessagesQuery>,
) -> Result<Json<MessagesPage>, ApiError> {
    let limit = normalize_limit(query.limit, MESSAGE_PAGE_LIMIT)?;
    let store = state.store.read().expect("store lock poisoned");
    ensure_conversation_member(&store, &id, &actor.id)?;
    let now = Utc::now();
    let all: &[MessageRecord] = store.messages.get(&id).map(Vec::as_slice).unwrap_or(&[]);

    let candidates: &[MessageRecord] = match query.effective_cursor() {
        Some(cursor_id) => {
            let index = all
                .iter()
                .position(|message| message.id == cursor_id)
                .ok_or_else(|| ApiError::validation("Invalid cursor"))?;
            &all[..index]
        }
        None => all,
    };
    let visible: Vec<&MessageRecord> = candidates
        .iter()
        .filter(|message| !store.is_hidden_for(&message.id, &actor.id))
        .collect();
    let start = visible.len().saturating_sub(limit);
    let page_records = &visible[start..];
    let items: Vec<Message> = page_records
        .iter()
        .map(|message| store.message_view(message, &actor.id, now))
        .collect();
    let has_more = start > 0;
    let next_cursor = if has_more {
        page_records.first().map(|message| message.id.clone())
    } else {
        None
    };
    Ok(Json(MessagesPage { items, next_cursor }))
}

pub(crate) struct ValidatedPoll {
    pub question: String,
    pub options: Vec<String>,
    pub multiple: bool,
    pub closes_at: Option<DateTime<Utc>>,
}

pub(crate) fn validate_poll_input(
    input: &PollInput,
    now: DateTime<Utc>,
) -> Result<ValidatedPoll, ApiError> {
    let question = input.question.trim();
    let question_len = question.chars().count();
    if question_len == 0 {
        return Err(ApiError::validation("Poll question must not be empty"));
    }
    if question_len > 240 {
        return Err(ApiError::validation(
            "Poll question must be 240 characters or fewer",
        ));
    }
    if !(2..=6).contains(&input.options.len()) {
        return Err(ApiError::validation(
            "Poll must have between 2 and 6 options",
        ));
    }
    let mut unique = std::collections::HashSet::new();
    let mut options = Vec::with_capacity(input.options.len());
    for option in &input.options {
        let label = option
            .as_label()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .ok_or_else(|| ApiError::validation("Poll options must not be empty"))?;
        if label.chars().count() > 80 {
            return Err(ApiError::validation(
                "Each poll option must be 80 characters or fewer",
            ));
        }
        if !unique.insert(label.to_lowercase()) {
            return Err(ApiError::validation("Poll options must be unique"));
        }
        options.push(label.to_string());
    }
    if let Some(closes_at) = input.closes_at {
        if closes_at <= now {
            return Err(ApiError::validation("closesAt must be in the future"));
        }
    }
    Ok(ValidatedPoll {
        question: question.to_string(),
        options,
        multiple: input.multiple,
        closes_at: input.closes_at,
    })
}

pub async fn send_message(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(id): Path<String>,
    ApiJson(request): ApiJson<SendMessageRequest>,
) -> Result<(StatusCode, Json<Message>), ApiError> {
    let now = Utc::now();
    let mut store = state.store.write().expect("store lock poisoned");
    let chat_caps = ensure_conversation_member(&store, &id, &actor.id)?;
    if !chat_caps.send {
        return Err(ApiError::forbidden("Sending is disabled in this chat"));
    }

    let client_id = match request.client_id.as_deref().map(str::trim) {
        Some(value) if !value.is_empty() => {
            if value.chars().count() > 120 {
                return Err(ApiError::validation(
                    "clientId must be 120 characters or fewer",
                ));
            }
            value.to_string()
        }
        Some(_) => return Err(ApiError::validation("clientId must not be empty")),
        None => new_id("c"),
    };

    // Idempotency: a repeated clientId from the same sender in the same chat
    // returns the already stored message without broadcasting it again.
    if let Some(existing) = store.find_message_by_client_id(&id, &actor.id, &client_id) {
        let existing = existing.clone();
        let view = store.message_view(&existing, &actor.id, now);
        return Ok((StatusCode::CREATED, Json(view)));
    }

    let media_ids: Vec<String> = request.media_ids.unwrap_or_default();
    for media_id in &media_ids {
        if !store.media.contains_key(media_id) {
            return Err(ApiError::validation(format!(
                "Unknown media id: {media_id}"
            )));
        }
    }

    let kind = match request.kind {
        Some(kind) => kind,
        None if request.poll.is_some() => MessageKind::Poll,
        None if !media_ids.is_empty() => match media_ids.len() {
            1 => match store.media(&media_ids[0]).map(|media| media.kind) {
                Some(crate::models::MediaKind::Video) => MessageKind::Reel,
                Some(crate::models::MediaKind::Audio) => MessageKind::Voice,
                _ => MessageKind::Image,
            },
            _ => MessageKind::Album,
        },
        None => MessageKind::Text,
    };
    if kind == MessageKind::Deleted {
        return Err(ApiError::validation(
            "Use DELETE /messages/{id} to delete a message",
        ));
    }

    let body = request.body.unwrap_or_default();
    let mut poll_record: Option<PollRecord> = None;
    let mut poll_id: Option<String> = None;
    let mut stored_media_ids: Vec<String> = Vec::new();
    let stored_body;

    match kind {
        MessageKind::Text | MessageKind::StoryReply => {
            if request.poll.is_some() {
                return Err(ApiError::validation("poll is only allowed with kind poll"));
            }
            if !media_ids.is_empty() {
                return Err(ApiError::validation(format!(
                    "kind {kind:?} does not accept mediaIds"
                )));
            }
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
            stored_body = trimmed.to_string();
        }
        MessageKind::Poll => {
            if !chat_caps.poll {
                return Err(ApiError::forbidden("Polls aren't available in this chat"));
            }
            if !media_ids.is_empty() {
                return Err(ApiError::validation(
                    "Poll messages cannot include mediaIds",
                ));
            }
            let input = request
                .poll
                .as_ref()
                .ok_or_else(|| ApiError::validation("kind poll requires a poll object"))?;
            let validated = validate_poll_input(input, now)?;
            stored_body = if body.trim().is_empty() {
                validated.question.clone()
            } else {
                validate_caption(&body)?
            };
            let record = PollRecord {
                id: new_id("poll"),
                chat_id: Some(id.clone()),
                message_id: None,
                created_by: actor.id.clone(),
                question: validated.question,
                options: validated
                    .options
                    .into_iter()
                    .map(|label| PollOptionRecord {
                        id: new_id("opt"),
                        label,
                    })
                    .collect(),
                multiple: validated.multiple,
                votes: Default::default(),
                created_at: now,
                closes_at: validated.closes_at,
                closed: false,
            };
            poll_id = Some(record.id.clone());
            poll_record = Some(record);
        }
        MessageKind::Image => {
            if request.poll.is_some() {
                return Err(ApiError::validation("poll is only allowed with kind poll"));
            }
            if media_ids.len() != 1 {
                return Err(ApiError::validation(
                    "kind image requires exactly one mediaId",
                ));
            }
            let media = store
                .media(&media_ids[0])
                .ok_or_else(|| ApiError::validation("Unknown media id"))?;
            if media.kind != crate::models::MediaKind::Image {
                return Err(ApiError::validation("kind image requires an image mediaId"));
            }
            stored_body = validate_caption(&body)?;
            stored_media_ids = media_ids;
        }
        MessageKind::Album => {
            if request.poll.is_some() {
                return Err(ApiError::validation("poll is only allowed with kind poll"));
            }
            if !(2..=10).contains(&media_ids.len()) {
                return Err(ApiError::validation("kind album requires 2 to 10 mediaIds"));
            }
            for media_id in &media_ids {
                let media = store
                    .media(media_id)
                    .ok_or_else(|| ApiError::validation("Unknown media id"))?;
                if media.kind != crate::models::MediaKind::Image {
                    return Err(ApiError::validation(
                        "kind album accepts image mediaIds only",
                    ));
                }
            }
            stored_body = validate_caption(&body)?;
            stored_media_ids = media_ids;
        }
        MessageKind::Reel => {
            if request.poll.is_some() {
                return Err(ApiError::validation("poll is only allowed with kind poll"));
            }
            if media_ids.len() != 1 {
                return Err(ApiError::validation(
                    "kind reel requires exactly one mediaId",
                ));
            }
            let media = store
                .media(&media_ids[0])
                .ok_or_else(|| ApiError::validation("Unknown media id"))?;
            if media.kind != crate::models::MediaKind::Video {
                return Err(ApiError::validation("kind reel requires a video mediaId"));
            }
            stored_body = validate_caption(&body)?;
            stored_media_ids = media_ids;
        }
        MessageKind::Voice => {
            if request.poll.is_some() {
                return Err(ApiError::validation("poll is only allowed with kind poll"));
            }
            if media_ids.len() != 1 {
                return Err(ApiError::validation(
                    "kind voice requires exactly one mediaId",
                ));
            }
            let media = store
                .media(&media_ids[0])
                .ok_or_else(|| ApiError::validation("Unknown media id"))?;
            if media.kind != crate::models::MediaKind::Audio {
                return Err(ApiError::validation("kind voice requires an audio mediaId"));
            }
            stored_body = validate_caption(&body)?;
            stored_media_ids = media_ids;
        }
        MessageKind::Video => {
            if request.poll.is_some() {
                return Err(ApiError::validation("poll is only allowed with kind poll"));
            }
            if media_ids.len() != 1 {
                return Err(ApiError::validation(
                    "kind video requires exactly one mediaId",
                ));
            }
            let media = store
                .media(&media_ids[0])
                .ok_or_else(|| ApiError::validation("Unknown media id"))?;
            if media.kind != crate::models::MediaKind::Video {
                return Err(ApiError::validation("kind video requires a video mediaId"));
            }
            stored_body = validate_caption(&body)?;
            stored_media_ids = media_ids;
        }
        MessageKind::File => {
            if request.poll.is_some() {
                return Err(ApiError::validation("poll is only allowed with kind poll"));
            }
            if media_ids.len() != 1 {
                return Err(ApiError::validation(
                    "kind file requires exactly one mediaId",
                ));
            }
            if store.media(&media_ids[0]).is_none() {
                return Err(ApiError::validation("Unknown media id"));
            }
            stored_body = validate_caption(&body)?;
            stored_media_ids = media_ids;
        }
        MessageKind::Location => {
            if request.poll.is_some() || !media_ids.is_empty() {
                return Err(ApiError::validation(
                    "Location messages cannot include mediaIds or poll",
                ));
            }
            if request.location.is_none() {
                return Err(ApiError::validation(
                    "kind location requires a location object",
                ));
            }
            stored_body = validate_caption(&body)?;
        }
        MessageKind::Contact => {
            if request.poll.is_some() || !media_ids.is_empty() {
                return Err(ApiError::validation(
                    "Contact messages cannot include mediaIds or poll",
                ));
            }
            if request.contact.is_none() {
                return Err(ApiError::validation(
                    "kind contact requires a contact object",
                ));
            }
            stored_body = validate_caption(&body)?;
        }
        MessageKind::Deleted => unreachable!("deleted kind rejected above"),
    }

    let reply_to_id = match non_empty(request.reply_to.as_deref()) {
        Some(target_id) => {
            let target = store
                .find_message_in_chat(&id, target_id)
                .ok_or_else(|| ApiError::validation("replyTo message not found in this chat"))?;
            if target.kind == MessageKind::Deleted {
                return Err(ApiError::validation("Cannot reply to a deleted message"));
            }
            Some(target_id.to_string())
        }
        None => None,
    };

    let thread_root_id = match non_empty(request.thread_root_id.as_deref()) {
        Some(root_id) => {
            let root = store
                .find_message_in_chat(&id, root_id)
                .ok_or_else(|| ApiError::validation("threadRootId message not found"))?;
            if root.kind == MessageKind::Deleted {
                return Err(ApiError::validation("Cannot reply in a deleted thread"));
            }
            if root.thread_root_id.is_some() {
                return Err(ApiError::validation(
                    "threadRootId must reference a top-level message",
                ));
            }
            Some(root_id.to_string())
        }
        None => None,
    };

    let message_id = new_id("msg");

    // Location/contact attachments are resolved after the id is known.
    let mut location_id: Option<String> = None;
    if kind == MessageKind::Location {
        let input = request
            .location
            .as_ref()
            .ok_or_else(|| ApiError::validation("kind location requires a location object"))?;
        if !(-90.0..=90.0).contains(&input.lat) || !(-180.0..=180.0).contains(&input.lng) {
            return Err(ApiError::validation("lat/lng out of range"));
        }
        let label = non_empty(input.label.as_deref()).map(str::to_string);
        let address = non_empty(input.address.as_deref()).map(str::to_string);
        let sharing_id = if input.live {
            Some(new_id("loc"))
        } else {
            None
        };
        let expires_at = if input.live {
            let minutes = input.duration_minutes.unwrap_or(30).clamp(1, 480);
            Some(now + Duration::minutes(i64::from(minutes)))
        } else {
            None
        };
        let data = LocationData {
            lat: input.lat,
            lng: input.lng,
            label,
            address,
            live: input.live,
            active: input.live,
            sharing_id: sharing_id.clone(),
            accuracy_meters: input.accuracy_meters,
            updated_at: now,
            expires_at,
        };
        let loc_id = sharing_id.clone().unwrap_or_else(|| new_id("loc"));
        store.locations.insert(
            loc_id.clone(),
            LocationRecord {
                id: loc_id.clone(),
                chat_id: id.clone(),
                message_id: message_id.clone(),
                owner_id: actor.id.clone(),
                data,
            },
        );
        location_id = Some(loc_id);
    }

    let contact: Option<ContactCard> = if kind == MessageKind::Contact {
        let input = request
            .contact
            .as_ref()
            .ok_or_else(|| ApiError::validation("kind contact requires a contact object"))?;
        Some(resolve_contact_input(&store, input)?)
    } else {
        None
    };

    let story: Option<StoryRef> = match non_empty(request.story_id.as_deref()) {
        Some(story_id) => Some(StoryRef {
            story_id: story_id.to_string(),
            item_id: non_empty(request.story_item_id.as_deref()).map(str::to_string),
        }),
        None if request.story_item_id.is_some() => {
            return Err(ApiError::validation("storyId is required with storyItemId"));
        }
        None => None,
    };
    if kind == MessageKind::StoryReply && story.is_none() {
        return Err(ApiError::validation("kind story_reply requires storyId"));
    }

    let mentions = store.extract_mentions(&stored_body);
    let expires_at = store
        .disappearing_ttl(&id)
        .map(|secs| now + Duration::seconds(secs as i64));

    if let Some(mut record) = poll_record {
        record.message_id = Some(message_id.clone());
        store.polls.insert(record.id.clone(), record);
    }

    let mut new_message = NewMessage::new(&id, &actor.id, client_id, kind, stored_body, now);
    new_message.id = Some(message_id);
    new_message.media_ids = stored_media_ids;
    new_message.poll_id = poll_id;
    new_message.reply_to_id = reply_to_id;
    new_message.thread_root_id = thread_root_id;
    new_message.mentions = mentions;
    new_message.location_id = location_id;
    new_message.contact = contact;
    new_message.story = story;
    new_message.expires_at = expires_at;
    let record = store
        .push_message(new_message)
        .ok_or_else(|| ApiError::not_found("Conversation"))?;
    let actor_view = store.message_view(&record, &actor.id, now);
    let neutral_view = store.message_view(&record, "", now);
    drop(store);

    state.publish(
        "message.new",
        Some(id.clone()),
        serde_json::to_value(&neutral_view)
            .map_err(|error| ApiError::internal(format!("Could not serialize event: {error}")))?,
    );
    Ok((StatusCode::CREATED, Json(actor_view)))
}

fn resolve_contact_input(store: &Store, input: &ContactInput) -> Result<ContactCard, ApiError> {
    if let Some(user_id) = non_empty(input.user_id.as_deref()) {
        if let Some(record) = store.user_record(user_id) {
            return Ok(record.to_contact());
        }
        return Err(ApiError::validation(format!("Unknown userId: {user_id}")));
    }
    if let Some(handle) = non_empty(input.handle.as_deref()) {
        let key = handle.trim_start_matches('@');
        if let Some(record) = store
            .users
            .iter()
            .find(|user| user.handle.eq_ignore_ascii_case(key) || user.id == key)
        {
            return Ok(record.to_contact());
        }
        return Err(ApiError::validation(format!("Unknown handle: {handle}")));
    }
    let name = non_empty(input.name.as_deref())
        .ok_or_else(|| ApiError::validation("contact requires userId, handle or name"))?
        .to_string();
    if name.chars().count() > 80 {
        return Err(ApiError::validation(
            "contact name must be 80 characters or fewer",
        ));
    }
    let handle = non_empty(input.handle.as_deref()).map(str::to_string);
    let seed = handle.clone().unwrap_or_else(|| name.clone());
    let hash = seed.bytes().fold(0u32, |acc, byte| {
        acc.wrapping_mul(31).wrapping_add(u32::from(byte))
    });
    let color_key = (hash % 6 + 1) as u8;
    Ok(ContactCard {
        user_id: None,
        name: name.clone(),
        handle,
        phone: non_empty(input.phone.as_deref()).map(str::to_string),
        email: non_empty(input.email.as_deref()).map(str::to_string),
        initials: crate::media::initials_for(&name),
        color_key,
        avatar_url: Some(crate::media::avatar_url_for(&seed)),
    })
}

pub async fn edit_message(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(message_id): Path<String>,
    ApiJson(request): ApiJson<EditMessageRequest>,
) -> Result<Json<Message>, ApiError> {
    let now = Utc::now();
    let mut store = state.store.write().expect("store lock poisoned");
    let existing = store
        .find_message(&message_id)
        .cloned()
        .ok_or_else(|| ApiError::not_found("Message"))?;
    ensure_conversation_member(&store, &existing.chat_id, &actor.id)?;
    if existing.sender_id != actor.id {
        return Err(ApiError::forbidden("Only the author can edit this message"));
    }
    if !matches!(existing.kind, MessageKind::Text | MessageKind::StoryReply) {
        return Err(ApiError::validation("Only text messages can be edited"));
    }
    let body = request.body.trim();
    let count = body.chars().count();
    if count == 0 {
        return Err(ApiError::validation("Message body must not be empty"));
    }
    if count > 4000 {
        return Err(ApiError::validation(
            "Message body must be 4000 characters or fewer",
        ));
    }
    let updated = {
        let record = store
            .find_message_mut(&message_id)
            .ok_or_else(|| ApiError::not_found("Message"))?;
        record.body = body.to_string();
        record.edited_at = Some(now);
        record.clone()
    };
    let actor_view = store.message_view(&updated, &actor.id, now);
    let neutral_view = store.message_view(&updated, "", now);
    drop(store);

    state.publish(
        "message.updated",
        Some(existing.chat_id),
        serde_json::to_value(&neutral_view)
            .map_err(|error| ApiError::internal(format!("Could not serialize event: {error}")))?,
    );
    Ok(Json(actor_view))
}

pub async fn react_message(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(message_id): Path<String>,
    ApiJson(request): ApiJson<ReactRequest>,
) -> Result<Json<Message>, ApiError> {
    let emoji = request.emoji.trim();
    let emoji_len = emoji.chars().count();
    if emoji_len == 0
        || emoji_len > 8
        || emoji
            .chars()
            .any(|ch| ch.is_whitespace() || ch.is_control())
    {
        return Err(ApiError::validation(
            "emoji must be 1 to 8 non-whitespace characters",
        ));
    }
    let now = Utc::now();
    let mut store = state.store.write().expect("store lock poisoned");
    let existing = store
        .find_message(&message_id)
        .cloned()
        .ok_or_else(|| ApiError::not_found("Message"))?;
    ensure_conversation_member(&store, &existing.chat_id, &actor.id)?;
    if existing.kind == MessageKind::Deleted {
        return Err(ApiError::validation("Cannot react to a deleted message"));
    }

    let updated = {
        let record = store
            .find_message_mut(&message_id)
            .ok_or_else(|| ApiError::not_found("Message"))?;
        let already = record
            .reactions
            .iter()
            .any(|reaction| reaction.emoji == emoji && reaction.user_ids.contains(&actor.id));
        if already {
            for reaction in &mut record.reactions {
                if reaction.emoji == emoji {
                    reaction.user_ids.remove(&actor.id);
                }
            }
        } else {
            // One reaction per user per message: move the user to the chosen emoji.
            for reaction in &mut record.reactions {
                reaction.user_ids.remove(&actor.id);
            }
            if let Some(reaction) = record
                .reactions
                .iter_mut()
                .find(|reaction| reaction.emoji == emoji)
            {
                reaction.user_ids.insert(actor.id.clone());
            } else {
                record.reactions.push(crate::store::ReactionRecord {
                    emoji: emoji.to_string(),
                    user_ids: std::iter::once(actor.id.clone()).collect(),
                });
            }
        }
        record
            .reactions
            .retain(|reaction| !reaction.user_ids.is_empty());
        record.clone()
    };
    let actor_view = store.message_view(&updated, &actor.id, now);
    let neutral_view = store.message_view(&updated, "", now);
    drop(store);

    state.publish(
        "reaction.updated",
        Some(existing.chat_id),
        serde_json::to_value(&neutral_view)
            .map_err(|error| ApiError::internal(format!("Could not serialize event: {error}")))?,
    );
    Ok(Json(actor_view))
}

pub async fn delete_message(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(message_id): Path<String>,
    Query(query): Query<DeleteMessageQuery>,
) -> Result<Json<DeletedMessageResponse>, ApiError> {
    let scope = non_empty(query.scope.as_deref()).unwrap_or("all");
    if !matches!(scope, "me" | "all") {
        return Err(ApiError::validation("for must be 'me' or 'all'"));
    }
    let now = Utc::now();
    let mut store = state.store.write().expect("store lock poisoned");
    let existing = store
        .find_message(&message_id)
        .cloned()
        .ok_or_else(|| ApiError::not_found("Message"))?;
    ensure_conversation_member(&store, &existing.chat_id, &actor.id)?;

    if scope == "me" {
        if store.is_hidden_for(&message_id, &actor.id) {
            return Ok(Json(DeletedMessageResponse {
                ok: true,
                id: message_id,
                chat_id: existing.chat_id,
                scope: "me".to_string(),
                message: None,
            }));
        }
        store
            .hidden_messages
            .entry(message_id.clone())
            .or_default()
            .insert(actor.id.clone());
        return Ok(Json(DeletedMessageResponse {
            ok: true,
            id: message_id,
            chat_id: existing.chat_id,
            scope: "me".to_string(),
            message: None,
        }));
    }

    if existing.sender_id != actor.id {
        return Err(ApiError::forbidden(
            "Only the author can delete this message for everyone",
        ));
    }
    let updated = {
        let record = store
            .find_message_mut(&message_id)
            .ok_or_else(|| ApiError::not_found("Message"))?;
        record.kind = MessageKind::Deleted;
        record.body = "Message deleted".to_string();
        record.media_ids.clear();
        record.poll_id = None;
        record.reply_to_id = None;
        record.reactions.clear();
        record.edited_at = None;
        record.clone()
    };
    let actor_view = store.message_view(&updated, &actor.id, now);
    let neutral_view = store.message_view(&updated, "", now);
    drop(store);

    state.publish(
        "message.deleted",
        Some(existing.chat_id.clone()),
        serde_json::to_value(&neutral_view)
            .map_err(|error| ApiError::internal(format!("Could not serialize event: {error}")))?,
    );
    Ok(Json(DeletedMessageResponse {
        ok: true,
        id: message_id,
        chat_id: existing.chat_id,
        scope: "all".to_string(),
        message: Some(actor_view),
    }))
}

pub async fn mark_read(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(id): Path<String>,
    body: Bytes,
) -> Result<Json<ReadResponse>, ApiError> {
    let request: ReadRequest = if body.is_empty() {
        ReadRequest::default()
    } else {
        serde_json::from_slice(&body)
            .map_err(|error| ApiError::validation(format!("Invalid request body: {error}")))?
    };
    let now = Utc::now();
    let mut store = state.store.write().expect("store lock poisoned");
    ensure_conversation_member(&store, &id, &actor.id)?;

    let requested = non_empty(request.up_to.as_deref()).map(str::to_string);
    let (up_to_time, up_to_id) = match requested.as_deref() {
        Some(value) => {
            if let Some(message) = store.find_message_in_chat(&id, value) {
                (message.created_at, Some(message.id.clone()))
            } else if let Ok(timestamp) = DateTime::parse_from_rfc3339(value) {
                (timestamp.with_timezone(&Utc), None)
            } else if value.parse::<i64>().is_ok() {
                let timestamp = DateTime::from_timestamp(value.parse::<i64>().unwrap_or(0), 0)
                    .ok_or_else(|| ApiError::validation("upTo timestamp is out of range"))?;
                (timestamp, None)
            } else {
                return Err(ApiError::validation(
                    "upTo must be a message id or an ISO-8601 timestamp",
                ));
            }
        }
        None => {
            let latest = store
                .messages
                .get(&id)
                .and_then(|messages| messages.last())
                .map(|message| (message.created_at, Some(message.id.clone())))
                .unwrap_or((now, None));
            latest
        }
    };

    {
        let reads = store.reads.entry(id.clone()).or_default();
        let entry = reads.entry(actor.id.clone()).or_insert(up_to_time);
        if up_to_time > *entry {
            *entry = up_to_time;
        }
    }
    if let Some(chat) = store.chat_mut(&id) {
        chat.unread_by.remove(&actor.id);
    }
    let unread = store.unread_count(&id, &actor.id);
    drop(store);

    state.publish(
        "receipt.read",
        Some(id.clone()),
        serde_json::json!({
            "chatId": id,
            "userId": actor.id,
            "upTo": up_to_id,
            "readAt": up_to_time,
        }),
    );
    Ok(Json(ReadResponse {
        chat_id: id,
        up_to: up_to_id,
        unread,
    }))
}

pub async fn typing(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(id): Path<String>,
    body: Bytes,
) -> Result<Json<TypingResponse>, ApiError> {
    let is_typing = crate::typing::parse_is_typing(&body)?;
    {
        let store = state.store.read().expect("store lock poisoned");
        ensure_conversation_member(&store, &id, &actor.id)?;
    }
    let (response, _event) = crate::typing::publish_typing(&state, &id, &actor.id, is_typing);
    Ok(Json(response))
}
