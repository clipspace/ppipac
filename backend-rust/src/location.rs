//! Static and live location sharing:
//! - `POST /api/v1/chats/{id}/location` creates a location message (static or live)
//! - `GET /api/v1/locations/{id}` returns the live-aware location view
//! - `PATCH /api/v1/locations/{id}` moves an active live share
//! - `POST /api/v1/locations/{id}/stop` ends a live share
//!
//! Live shares expire after `durationMinutes` (default 30, clamped 1..=480)
//! and report `active=false` once `expiresAt` has passed.

use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use chrono::Utc;

use crate::auth::Actor;
use crate::error::{ApiError, ApiJson};
use crate::models::{
    LocationData, LocationInput, LocationShareResponse, LocationUpdateRequest, MessageKind,
    SendMessageRequest,
};
use crate::state::AppState;

/// `POST /api/v1/chats/{id}/location {lat, lng, label?, address?, live?, accuracyMeters?, durationMinutes?}`
pub async fn share_location(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(chat_id): Path<String>,
    ApiJson(input): ApiJson<LocationInput>,
) -> Result<(StatusCode, Json<LocationShareResponse>), ApiError> {
    let request = SendMessageRequest {
        client_id: None,
        body: input.label.clone(),
        kind: Some(MessageKind::Location),
        reply_to: None,
        thread_root_id: None,
        media_ids: None,
        poll: None,
        location: Some(input),
        contact: None,
        story_id: None,
        story_item_id: None,
    };
    let (status, Json(message)) = crate::handlers::chats::send_message(
        State(state.clone()),
        Actor(actor.clone()),
        Path(chat_id.clone()),
        ApiJson(request),
    )
    .await?;
    let location = message
        .location
        .clone()
        .ok_or_else(|| ApiError::internal("Location message is missing its location"))?;
    let sharing_id = {
        let store = state.store.read().expect("store lock poisoned");
        store
            .locations
            .values()
            .find(|record| record.message_id == message.id)
            .map(|record| record.id.clone())
            .ok_or_else(|| ApiError::internal("Location record disappeared"))?
    };
    Ok((
        status,
        Json(LocationShareResponse {
            sharing_id,
            chat_id,
            message_id: message.id,
            location,
        }),
    ))
}

fn load_location(
    state: &AppState,
    id: &str,
    actor_id: &str,
    need_owner: bool,
) -> Result<(LocationData, crate::store::LocationRecord), ApiError> {
    let now = Utc::now();
    let store = state.store.read().expect("store lock poisoned");
    let record = store
        .locations
        .get(id)
        .cloned()
        .ok_or_else(|| ApiError::not_found("Location"))?;
    crate::handlers::chats::ensure_conversation_member(&store, &record.chat_id, actor_id)?;
    if need_owner && record.owner_id != actor_id {
        return Err(ApiError::forbidden(
            "Only the person sharing this location can update it",
        ));
    }
    let data = store
        .location_view(id, now)
        .ok_or_else(|| ApiError::not_found("Location"))?;
    Ok((data, record))
}

/// `GET /api/v1/locations/{id}`
pub async fn get_location(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(id): Path<String>,
) -> Result<Json<LocationData>, ApiError> {
    let (data, _) = load_location(&state, &id, &actor.id, false)?;
    Ok(Json(data))
}

/// `PATCH /api/v1/locations/{id} {lat, lng, accuracyMeters?, label?, address?}`
pub async fn update_location(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(id): Path<String>,
    ApiJson(update): ApiJson<LocationUpdateRequest>,
) -> Result<Json<LocationData>, ApiError> {
    if !(-90.0..=90.0).contains(&update.lat) || !(-180.0..=180.0).contains(&update.lng) {
        return Err(ApiError::validation("lat/lng out of range"));
    }
    let (_, _) = load_location(&state, &id, &actor.id, true)?;
    let now = Utc::now();
    let mut store = state.store.write().expect("store lock poisoned");
    let record = store
        .locations
        .get_mut(&id)
        .ok_or_else(|| ApiError::not_found("Location"))?;
    if !record.data.live {
        return Err(ApiError::validation("Only live locations can be updated"));
    }
    if !record.data.active {
        return Err(ApiError::conflict("This live location has ended"));
    }
    record.data.lat = update.lat;
    record.data.lng = update.lng;
    if let Some(accuracy) = update.accuracy_meters {
        record.data.accuracy_meters = Some(accuracy);
    }
    if let Some(label) = update.label {
        let trimmed = label.trim();
        record.data.label = if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        };
    }
    if let Some(address) = update.address {
        let trimmed = address.trim();
        record.data.address = if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        };
    }
    record.data.updated_at = now;
    let data = record.data.clone();
    drop(store);
    state.publish(
        "location.updated",
        None,
        serde_json::to_value(&data)
            .map_err(|error| ApiError::internal(format!("Could not serialize event: {error}")))?,
    );
    Ok(Json(data))
}

/// `POST /api/v1/locations/{id}/stop` — idempotently ends a live share.
pub async fn stop_location(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(id): Path<String>,
) -> Result<Json<LocationData>, ApiError> {
    let (_, _) = load_location(&state, &id, &actor.id, true)?;
    let now = Utc::now();
    let mut store = state.store.write().expect("store lock poisoned");
    let record = store
        .locations
        .get_mut(&id)
        .ok_or_else(|| ApiError::not_found("Location"))?;
    if !record.data.live {
        return Err(ApiError::validation("Only live locations can be stopped"));
    }
    record.data.active = false;
    record.data.updated_at = now;
    let data = record.data.clone();
    drop(store);
    state.publish(
        "location.updated",
        None,
        serde_json::to_value(&data)
            .map_err(|error| ApiError::internal(format!("Could not serialize event: {error}")))?,
    );
    Ok(Json(data))
}
