//! Slack-like public channels: list/create/get/patch, join/leave, pins and
//! member-scoped unread/mention counters. Channel messages reuse the shared
//! conversation message endpoints (`/channels/{id}/messages`, `/read`,
//! `/typing`) because chats and channels share one message store.

use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use chrono::Utc;

use crate::auth::Actor;
use crate::error::{ApiError, ApiJson};
use crate::models::{
    normalize_limit, Channel, ChannelsPage, ChannelsQuery, CreateChannelRequest,
    PatchChannelRequest, DEFAULT_PAGE_LIMIT,
};
use crate::state::AppState;
use crate::store::{new_id, ChannelRecord, Store};

fn non_empty(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|value| !value.is_empty())
}

fn validate_channel_name(raw: &str) -> Result<String, ApiError> {
    let name = raw.trim().trim_start_matches('#').to_ascii_lowercase();
    let count = name.chars().count();
    if count == 0 || count > 40 {
        return Err(ApiError::validation(
            "name must be between 1 and 40 characters",
        ));
    }
    if !name
        .chars()
        .all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || matches!(ch, '-' | '_'))
    {
        return Err(ApiError::validation(
            "name may contain lowercase letters, digits, '-' and '_'",
        ));
    }
    Ok(name)
}

fn resolve_member(store: &Store, raw: &str) -> Result<String, ApiError> {
    store
        .find_user_by_identity(raw)
        .map(|user| user.id.clone())
        .ok_or_else(|| ApiError::validation(format!("Unknown member: {raw}")))
}

/// `GET /api/v1/channels?q=&joined=&limit=&cursor=`
pub async fn list_channels(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Query(query): Query<ChannelsQuery>,
) -> Result<Json<ChannelsPage>, ApiError> {
    let limit = normalize_limit(query.limit, DEFAULT_PAGE_LIMIT)?;
    let q = query
        .q
        .as_deref()
        .map(str::trim)
        .unwrap_or("")
        .to_lowercase();
    let store = state.store.read().expect("store lock poisoned");
    let mut items: Vec<Channel> = store
        .channels
        .iter()
        .map(|channel| store.channel_view(channel, &actor.id))
        .filter(|channel| {
            if let Some(joined) = query.joined {
                if channel.joined != joined {
                    return false;
                }
            }
            if q.is_empty() {
                return true;
            }
            channel.name.to_lowercase().contains(&q)
                || channel.topic.to_lowercase().contains(&q)
                || channel.preview.to_lowercase().contains(&q)
        })
        .collect();
    items.sort_by(|a, b| {
        b.pinned
            .cmp(&a.pinned)
            .then_with(|| b.last_message_at.cmp(&a.last_message_at))
            .then_with(|| a.id.cmp(&b.id))
    });
    let start = match non_empty(query.cursor.as_deref()) {
        Some(cursor) => items
            .iter()
            .position(|channel| channel.id == cursor)
            .map(|index| index + 1)
            .ok_or_else(|| ApiError::validation("Invalid cursor"))?,
        None => 0,
    };
    let page: Vec<Channel> = items.iter().skip(start).take(limit).cloned().collect();
    let has_more = start + page.len() < items.len();
    let next_cursor = if has_more {
        page.last().map(|channel| channel.id.clone())
    } else {
        None
    };
    Ok(Json(ChannelsPage {
        items: page,
        next_cursor,
    }))
}

/// `POST /api/v1/channels {name, topic?, memberIds?}` — creates a channel,
/// adds the caller plus any member ids/handles, returns 201 `Channel`.
pub async fn create_channel(
    State(state): State<AppState>,
    Actor(actor): Actor,
    ApiJson(request): ApiJson<CreateChannelRequest>,
) -> Result<(StatusCode, Json<Channel>), ApiError> {
    let now = Utc::now();
    let name = validate_channel_name(&request.name)?;
    let topic = request.topic.unwrap_or_default().trim().to_string();
    if topic.chars().count() > 200 {
        return Err(ApiError::validation(
            "topic must be 200 characters or fewer",
        ));
    }
    let mut store = state.store.write().expect("store lock poisoned");
    if store
        .channels
        .iter()
        .any(|channel| channel.name.eq_ignore_ascii_case(&name))
    {
        return Err(ApiError::conflict("That channel name is already taken."));
    }
    let mut member_ids = vec![actor.id.clone()];
    for raw in request.member_ids.unwrap_or_default() {
        let member_id = resolve_member(&store, &raw)?;
        if !member_ids.contains(&member_id) {
            member_ids.push(member_id);
        }
    }
    let record = ChannelRecord {
        id: new_id("chan"),
        name,
        topic,
        member_ids,
        created_by: actor.id.clone(),
        created_at: now,
        updated_at: now,
        pinned_by: Default::default(),
        saved_by: Default::default(),
        muted_by: Default::default(),
        capabilities: crate::models::ChatCapabilities::default(),
    };
    store.channels.push(record.clone());
    let view = store.channel_view(&record, &actor.id);
    Ok((StatusCode::CREATED, Json(view)))
}

pub async fn get_channel(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(id): Path<String>,
) -> Result<Json<Channel>, ApiError> {
    let store = state.store.read().expect("store lock poisoned");
    let channel = store
        .channel(&id)
        .ok_or_else(|| ApiError::not_found("Channel"))?;
    Ok(Json(store.channel_view(channel, &actor.id)))
}

/// `PATCH /api/v1/channels/{id} {topic?, pinned?, saved?, muted?, memberIds?}`
pub async fn patch_channel(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(id): Path<String>,
    ApiJson(request): ApiJson<PatchChannelRequest>,
) -> Result<Json<Channel>, ApiError> {
    let now = Utc::now();
    let topic = match request.topic.as_deref() {
        Some(raw) => {
            let value = raw.trim();
            if value.chars().count() > 200 {
                return Err(ApiError::validation(
                    "topic must be 200 characters or fewer",
                ));
            }
            Some(value.to_string())
        }
        None => None,
    };
    let mut store = state.store.write().expect("store lock poisoned");
    if !store.is_conversation_member(&id, &actor.id) {
        if store.channel(&id).is_none() {
            return Err(ApiError::not_found("Channel"));
        }
        return Err(ApiError::forbidden(
            "You are not a participant in this channel",
        ));
    }
    let mut extra_members: Vec<String> = Vec::new();
    for raw in request.member_ids.unwrap_or_default() {
        let member_id = resolve_member(&store, &raw)?;
        if !extra_members.contains(&member_id) {
            extra_members.push(member_id);
        }
    }
    let channel = store
        .channel_mut(&id)
        .ok_or_else(|| ApiError::not_found("Channel"))?;
    if let Some(value) = topic {
        channel.topic = value;
        channel.updated_at = now;
    }
    if let Some(pinned) = request.pinned {
        if pinned {
            channel.pinned_by.insert(actor.id.clone());
        } else {
            channel.pinned_by.remove(&actor.id);
        }
    }
    if let Some(saved) = request.saved {
        if saved {
            channel.saved_by.insert(actor.id.clone());
        } else {
            channel.saved_by.remove(&actor.id);
        }
    }
    if let Some(muted) = request.muted {
        if muted {
            channel.muted_by.insert(actor.id.clone());
        } else {
            channel.muted_by.remove(&actor.id);
        }
    }
    for member_id in extra_members {
        if !channel.member_ids.contains(&member_id) {
            channel.member_ids.push(member_id);
        }
    }
    let snapshot = channel.clone();
    let view = store.channel_view(&snapshot, &actor.id);
    Ok(Json(view))
}

/// `POST /api/v1/channels/{id}/join`
pub async fn join_channel(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(id): Path<String>,
) -> Result<Json<Channel>, ApiError> {
    let mut store = state.store.write().expect("store lock poisoned");
    let channel = store
        .channel_mut(&id)
        .ok_or_else(|| ApiError::not_found("Channel"))?;
    if !channel.member_ids.contains(&actor.id) {
        channel.member_ids.push(actor.id.clone());
    }
    let snapshot = channel.clone();
    let view = store.channel_view(&snapshot, &actor.id);
    Ok(Json(view))
}

/// `POST /api/v1/channels/{id}/leave`
pub async fn leave_channel(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(id): Path<String>,
) -> Result<Json<Channel>, ApiError> {
    let mut store = state.store.write().expect("store lock poisoned");
    let channel = store
        .channel_mut(&id)
        .ok_or_else(|| ApiError::not_found("Channel"))?;
    channel.member_ids.retain(|member| member != &actor.id);
    let snapshot = channel.clone();
    let view = store.channel_view(&snapshot, &actor.id);
    Ok(Json(view))
}
