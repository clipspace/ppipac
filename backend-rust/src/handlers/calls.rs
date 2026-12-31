use axum::{
    extract::{Path, State},
    http::StatusCode,
    Json,
};
use chrono::Utc;

use crate::auth::Actor;
use crate::error::{ApiError, ApiJson};
use crate::models::{
    Call, CallDir, CallLogResponse, CallLogState, CallState, CreateCallRequest, IceResponse,
    IceServer,
};
use crate::state::AppState;
use crate::store::{new_id, CallLogRecord, CallRecord};

use super::chats::ensure_participant;

pub async fn list_calls(
    State(state): State<AppState>,
    Actor(actor): Actor,
) -> Json<CallLogResponse> {
    let store = state.store.read().expect("store lock poisoned");
    let mut logs: Vec<_> = store
        .call_logs
        .iter()
        .filter(|log| log.owner_id == actor.id)
        .collect();
    logs.sort_by(|a, b| {
        b.started_at
            .cmp(&a.started_at)
            .then_with(|| a.id.cmp(&b.id))
    });
    let items = logs
        .into_iter()
        .map(|log| store.call_log_view(log))
        .collect();
    Json(CallLogResponse { items })
}

pub async fn create_call(
    State(state): State<AppState>,
    Actor(actor): Actor,
    ApiJson(request): ApiJson<CreateCallRequest>,
) -> Result<(StatusCode, Json<Call>), ApiError> {
    let now = Utc::now();
    let mut store = state.store.write().expect("store lock poisoned");
    let chat = ensure_participant(&store, &request.chat_id, &actor.id)?;
    if !chat.capabilities.call {
        return Err(ApiError::forbidden("Calls aren't available for this chat"));
    }
    let peer_id = chat
        .participant_ids
        .iter()
        .find(|id| *id != &actor.id)
        .cloned()
        .ok_or_else(|| ApiError::validation("No one else is in this chat to call"))?;
    let record = CallRecord {
        id: new_id("call"),
        chat_id: request.chat_id,
        caller_id: actor.id,
        peer_id,
        dir: CallDir::Out,
        state: CallState::Ringing,
        started_at: now,
        dur_sec: 0,
        invitees: Vec::new(),
    };
    store.calls.insert(record.id.clone(), record.clone());
    let call = store.call_view(&record);
    drop(store);

    state.publish(
        "call.incoming",
        Some(call.chat_id.clone()),
        serde_json::to_value(&call)
            .map_err(|error| ApiError::internal(format!("Could not serialize event: {error}")))?,
    );
    Ok((StatusCode::CREATED, Json(call)))
}

pub async fn get_call(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(id): Path<String>,
) -> Result<Json<Call>, ApiError> {
    let store = state.store.read().expect("store lock poisoned");
    let call = store
        .calls
        .get(&id)
        .ok_or_else(|| ApiError::not_found("Call"))?;
    ensure_participant(&store, &call.chat_id, &actor.id)?;
    Ok(Json(store.call_view(call)))
}

pub async fn end_call(
    State(state): State<AppState>,
    Actor(actor): Actor,
    Path(id): Path<String>,
) -> Result<Json<Call>, ApiError> {
    let now = Utc::now();
    let mut store = state.store.write().expect("store lock poisoned");
    let mut call = store
        .calls
        .get(&id)
        .cloned()
        .ok_or_else(|| ApiError::not_found("Call"))?;
    ensure_participant(&store, &call.chat_id, &actor.id)?;

    if call.state != CallState::Ended {
        call.state = CallState::Ended;
        call.dur_sec = (now - call.started_at).num_seconds().max(0) as u32;
        let (dir, peer_id) = if actor.id == call.caller_id {
            (CallDir::Out, call.peer_id.clone())
        } else {
            (CallDir::In, call.caller_id.clone())
        };
        store.calls.insert(id, call.clone());
        store.call_logs.push(CallLogRecord {
            id: new_id("call_log"),
            owner_id: actor.id.clone(),
            chat_id: call.chat_id.clone(),
            user_id: peer_id,
            dir,
            state: CallLogState::Ended,
            started_at: call.started_at,
            dur_sec: call.dur_sec,
        });
    }
    let view = store.call_view(&call);
    drop(store);

    state.publish(
        "call.state",
        Some(view.chat_id.clone()),
        serde_json::to_value(&view)
            .map_err(|error| ApiError::internal(format!("Could not serialize event: {error}")))?,
    );
    Ok(Json(view))
}

/// STUN/TURN placeholder for the showcase; no real media transport is implied.
pub async fn ice_servers() -> Json<IceResponse> {
    Json(IceResponse {
        ice_servers: vec![IceServer {
            urls: vec!["stun:stun.orbit.example:3478".to_string()],
        }],
        ttl_seconds: 300,
    })
}
