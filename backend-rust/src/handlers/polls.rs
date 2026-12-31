use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use chrono::Utc;

use crate::auth::Actor;
use crate::error::{ApiError, ApiJson};
use crate::models::{
    CreatePollRequest, MessageKind, Poll, PollInput, PollsQuery, PollsResponse, VotePollRequest,
};
use crate::state::AppState;
use crate::store::{new_id, PollOptionRecord, PollRecord};

use super::chats::{ensure_conversation_member, ensure_participant, validate_poll_input};

pub async fn list_polls(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Query(query): Query<PollsQuery>,
) -> Result<Json<PollsResponse>, ApiError> {
    let store = state.store.read().expect("store lock poisoned");
    let now = Utc::now();
    let chat_filter = query
        .chat_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());

    if let Some(chat_id) = chat_filter {
        ensure_participant(&store, chat_id, &actor.id)?;
    }

    let mut polls: Vec<&PollRecord> = store
        .polls
        .values()
        .filter(|poll| match chat_filter {
            Some(chat_id) => poll.chat_id.as_deref() == Some(chat_id),
            None => match poll.chat_id.as_deref() {
                Some(chat_id) => store
                    .chat(chat_id)
                    .is_some_and(|chat| chat.participant_ids.contains(&actor.id)),
                None => true,
            },
        })
        .collect();
    polls.sort_by(|a, b| {
        b.created_at
            .cmp(&a.created_at)
            .then_with(|| a.id.cmp(&b.id))
    });
    let items = polls
        .iter()
        .map(|poll| store.poll_view(poll, &actor.id, now))
        .collect();
    Ok(Json(PollsResponse { items }))
}

pub async fn get_poll(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(id): Path<String>,
) -> Result<Json<Poll>, ApiError> {
    let store = state.store.read().expect("store lock poisoned");
    let poll = store
        .polls
        .get(&id)
        .ok_or_else(|| ApiError::not_found("Poll"))?;
    if let Some(chat_id) = poll.chat_id.as_deref() {
        ensure_participant(&store, chat_id, &actor.id)?;
    }
    Ok(Json(store.poll_view(poll, &actor.id, Utc::now())))
}

/// Extra convenience endpoint (the spec's primary way to create a poll is
/// `POST /chats/{id}/messages` with `kind: "poll"` and a `poll` object).
pub async fn create_poll(
    State(state): State<AppState>,
    Actor(actor): Actor,
    ApiJson(request): ApiJson<CreatePollRequest>,
) -> Result<(StatusCode, Json<Poll>), ApiError> {
    let now = Utc::now();
    let input = PollInput {
        question: request.question,
        options: request.options,
        multiple: request.multiple,
        closes_at: request.closes_at,
    };
    let validated = validate_poll_input(&input, now)?;
    let chat_id = request
        .chat_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string);

    let mut store = state.store.write().expect("store lock poisoned");
    if let Some(chat_id) = chat_id.as_deref() {
        let chat = ensure_participant(&store, chat_id, &actor.id)?;
        if !chat.capabilities.poll {
            return Err(ApiError::forbidden("Polls aren't available in this chat"));
        }
    }
    let poll_id = new_id("poll");
    let message_id = chat_id.as_ref().map(|_| new_id("msg"));
    let poll_record = PollRecord {
        id: poll_id.clone(),
        chat_id: chat_id.clone(),
        message_id: message_id.clone(),
        created_by: actor.id.clone(),
        question: validated.question.clone(),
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
    store.polls.insert(poll_id.clone(), poll_record.clone());

    let mut broadcast_message = None;
    if let (Some(chat_id), Some(message_id)) = (chat_id.as_deref(), message_id.as_deref()) {
        if let Some(record) = store.push_message_legacy(
            chat_id,
            &actor.id,
            new_id("c"),
            MessageKind::Poll,
            validated.question.clone(),
            Vec::new(),
            Some(poll_id.clone()),
            None,
            now,
            Some(message_id.to_string()),
        ) {
            broadcast_message = Some((chat_id.to_string(), store.message_view(&record, "", now)));
        }
    }
    let view = store.poll_view(&poll_record, &actor.id, now);
    drop(store);

    if let Some((chat_id, message)) = broadcast_message {
        state.publish(
            "message.new",
            Some(chat_id),
            serde_json::to_value(&message).map_err(|error| {
                ApiError::internal(format!("Could not serialize event: {error}"))
            })?,
        );
    }
    Ok((StatusCode::CREATED, Json(view)))
}

/// `POST /polls/{id}/votes {optionIds}` — single-choice polls accept exactly
/// one id, multiple-choice polls accept a non-empty unique subset. Voting
/// replaces the caller's previous selection.
pub async fn vote_poll(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(id): Path<String>,
    ApiJson(request): ApiJson<VotePollRequest>,
) -> Result<Json<Poll>, ApiError> {
    let now = Utc::now();
    let mut store = state.store.write().expect("store lock poisoned");
    let mut poll = store
        .polls
        .get(&id)
        .cloned()
        .ok_or_else(|| ApiError::not_found("Poll"))?;
    if let Some(chat_id) = poll.chat_id.as_deref() {
        let caps = ensure_conversation_member(&store, chat_id, &actor.id)?;
        if !caps.poll && store.chat(chat_id).is_some() {
            return Err(ApiError::forbidden("Polls aren't available in this chat"));
        }
    }
    if poll.closed || poll.closes_at.is_some_and(|at| at <= now) {
        return Err(ApiError::conflict("Poll is closed"));
    }

    let mut unique = std::collections::HashSet::new();
    for option_id in &request.option_ids {
        if !unique.insert(option_id.as_str()) {
            return Err(ApiError::validation("optionIds must be unique"));
        }
        if !poll.options.iter().any(|option| &option.id == option_id) {
            return Err(ApiError::validation(format!(
                "Unknown option id for this poll: {option_id}"
            )));
        }
    }
    if request.option_ids.is_empty() {
        return Err(ApiError::validation("optionIds must not be empty"));
    }
    if !poll.multiple && request.option_ids.len() != 1 {
        return Err(ApiError::validation(
            "This poll is single-choice; send exactly one optionId",
        ));
    }

    for voters in poll.votes.values_mut() {
        voters.remove(&actor.id);
    }
    for option_id in &request.option_ids {
        poll.votes
            .entry(option_id.clone())
            .or_default()
            .insert(actor.id.clone());
    }

    let actor_view = store.poll_view(&poll, &actor.id, now);
    let neutral_view = store.poll_view(&poll, "", now);
    let chat_id = poll.chat_id.clone();
    store.polls.insert(id, poll);
    drop(store);

    if let Some(chat_id) = chat_id {
        state.publish(
            "poll.updated",
            Some(chat_id),
            serde_json::to_value(&neutral_view).map_err(|error| {
                ApiError::internal(format!("Could not serialize event: {error}"))
            })?,
        );
    }
    Ok(Json(actor_view))
}

/// `POST /api/v1/polls/{id}/close` — creator-only early close. Idempotent:
/// closing an already closed poll returns the closed view.
pub async fn close_poll(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(id): Path<String>,
) -> Result<Json<Poll>, ApiError> {
    let now = Utc::now();
    let mut store = state.store.write().expect("store lock poisoned");
    let mut poll = store
        .polls
        .get(&id)
        .cloned()
        .ok_or_else(|| ApiError::not_found("Poll"))?;
    if let Some(chat_id) = poll.chat_id.as_deref() {
        ensure_participant(&store, chat_id, &actor.id)?;
    }
    if poll.created_by != actor.id {
        return Err(ApiError::forbidden("Only the poll creator can close it"));
    }
    poll.closed = true;
    let actor_view = store.poll_view(&poll, &actor.id, now);
    let neutral_view = store.poll_view(&poll, "", now);
    let chat_id = poll.chat_id.clone();
    store.polls.insert(id, poll);
    drop(store);
    if let Some(chat_id) = chat_id {
        state.publish(
            "poll.updated",
            Some(chat_id),
            serde_json::to_value(&neutral_view).map_err(|error| {
                ApiError::internal(format!("Could not serialize event: {error}"))
            })?,
        );
    }
    Ok(Json(actor_view))
}
