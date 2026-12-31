use axum::{
    body::Bytes,
    extract::State,
    http::{HeaderMap, StatusCode},
    Json,
};
use chrono::Utc;

use crate::auth::StrictActor;
use crate::error::{ApiError, ApiJson};
use crate::models::{
    AuthResponse, DemoUsersResponse, LoginRequest, LogoutRequest, OkResponse, RefreshRequest,
    RegisterRequest, Settings, WsTicketResponse,
};
use crate::state::{extract_bearer, AppState};
use crate::store::{
    hash_password, new_id, IssuedTokens, Store, UserRecord, ACCESS_TTL_MINUTES, DEMO_PASSWORD,
    WS_TICKET_TTL_SECONDS,
};

fn build_auth_response(
    store: &Store,
    user_id: &str,
    tokens: IssuedTokens,
) -> Result<AuthResponse, ApiError> {
    let user = store
        .user_record(user_id)
        .map(UserRecord::to_private)
        .ok_or_else(|| ApiError::internal("Authenticated user disappeared"))?;
    Ok(AuthResponse {
        access_token: tokens.access_token.clone(),
        refresh_token: tokens.refresh_token,
        token_type: "Bearer".to_string(),
        expires_in: ACCESS_TTL_MINUTES * 60,
        expires_at: tokens.access_expires_at,
        refresh_expires_at: tokens.refresh_expires_at,
        token: tokens.access_token,
        user,
    })
}

pub async fn login(
    State(state): State<AppState>,
    ApiJson(request): ApiJson<LoginRequest>,
) -> Result<Json<AuthResponse>, ApiError> {
    let identifier = request
        .identifier()
        .ok_or_else(|| ApiError::validation("email, handle or identifier is required"))?;
    if request.password.is_empty() {
        return Err(ApiError::validation("password is required"));
    }

    let now = Utc::now();
    let user_id = {
        let store = state.store.read().expect("store lock poisoned");
        let user = store
            .find_user_by_identity(identifier)
            .ok_or_else(|| ApiError::unauthorized("Email or password is incorrect."))?;
        if user.password_hash != hash_password(&request.password) {
            return Err(ApiError::unauthorized("Email or password is incorrect."));
        }
        user.id.clone()
    };

    let mut store = state.store.write().expect("store lock poisoned");
    let tokens = store.issue_tokens(&user_id, now);
    let response = build_auth_response(&store, &user_id, tokens)?;
    Ok(Json(response))
}

pub(crate) fn validate_handle(raw: &str) -> Result<String, ApiError> {
    let handle = raw.trim().trim_start_matches('@').to_ascii_lowercase();
    let length = handle.chars().count();
    let valid_chars = handle
        .chars()
        .all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '_' || ch == '.');
    if !(2..=24).contains(&length) || !valid_chars {
        return Err(ApiError::validation(
            "handle must be 2–24 characters using lowercase letters, numbers, dots or underscores",
        ));
    }
    Ok(handle)
}

fn validate_email(raw: &str) -> Result<String, ApiError> {
    let email = raw.trim().to_ascii_lowercase();
    let has_space = email.chars().any(char::is_whitespace);
    let parts: Vec<&str> = email.split('@').collect();
    let valid = parts.len() == 2
        && !parts[0].is_empty()
        && parts[1].contains('.')
        && !parts[1].starts_with('.')
        && !parts[1].ends_with('.')
        && email.len() <= 254
        && !has_space;
    if !valid {
        return Err(ApiError::validation("email must be a valid email address"));
    }
    Ok(email)
}

pub async fn register(
    State(state): State<AppState>,
    ApiJson(request): ApiJson<RegisterRequest>,
) -> Result<(StatusCode, Json<AuthResponse>), ApiError> {
    let name = request.name.trim();
    let name_len = name.chars().count();
    if name_len == 0 || name_len > 60 {
        return Err(ApiError::validation(
            "name must be between 1 and 60 characters",
        ));
    }
    let handle = validate_handle(&request.handle)?;
    let email = validate_email(&request.email)?;
    let password_len = request.password.chars().count();
    if !(8..=128).contains(&password_len) {
        return Err(ApiError::validation(
            "password must be between 8 and 128 characters",
        ));
    }

    let now = Utc::now();
    let mut store = state.store.write().expect("store lock poisoned");
    if store
        .users
        .iter()
        .any(|user| user.handle.eq_ignore_ascii_case(&handle))
    {
        return Err(ApiError::conflict("That handle is already taken."));
    }
    if store
        .users
        .iter()
        .any(|user| user.email.eq_ignore_ascii_case(&email))
    {
        return Err(ApiError::conflict("That email is already registered."));
    }

    let user_id = new_id("usr");
    let color_key = ((store.users.len() % 6) + 1) as u8;
    store.users.push(UserRecord {
        id: user_id.clone(),
        name: name.to_string(),
        handle,
        email,
        phone: None,
        color_key,
        bio: String::new(),
        followers: 0,
        following: 0,
        online: true,
        last_seen_at: Some(now),
        password_hash: hash_password(&request.password),
    });
    store.settings.insert(user_id.clone(), Settings::default());
    store.following.insert(user_id.clone(), Default::default());

    let tokens = store.issue_tokens(&user_id, now);
    let response = build_auth_response(&store, &user_id, tokens)?;
    Ok((StatusCode::CREATED, Json(response)))
}

pub async fn refresh(
    State(state): State<AppState>,
    ApiJson(request): ApiJson<RefreshRequest>,
) -> Result<Json<AuthResponse>, ApiError> {
    let now = Utc::now();
    let mut store = state.store.write().expect("store lock poisoned");
    let user_id = store
        .consume_refresh(&request.refresh_token, now)
        .ok_or_else(|| ApiError::unauthorized("Invalid or expired refresh token"))?;
    let tokens = store.issue_tokens(&user_id, now);
    let response = build_auth_response(&store, &user_id, tokens)?;
    Ok(Json(response))
}

pub async fn logout(
    State(state): State<AppState>,
    _actor: StrictActor,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Json<OkResponse>, ApiError> {
    let access_token = extract_bearer(&headers)?
        .ok_or_else(|| ApiError::unauthorized("Authentication required"))?;
    let logout_request: Option<LogoutRequest> = if body.is_empty() {
        None
    } else {
        serde_json::from_slice::<LogoutRequest>(&body)
            .map(Some)
            .map_err(|error| ApiError::validation(format!("Invalid request body: {error}")))?
    };
    let mut store = state.store.write().expect("store lock poisoned");
    store.revoke_token(&access_token);
    if let Some(refresh_token) = logout_request.and_then(|request| request.refresh_token) {
        store.revoke_token(&refresh_token);
    }
    Ok(Json(OkResponse { ok: true }))
}

pub async fn ws_ticket(
    State(state): State<AppState>,
    StrictActor(actor): StrictActor,
) -> Json<WsTicketResponse> {
    let now = Utc::now();
    let mut store = state.store.write().expect("store lock poisoned");
    let (ticket, expires_at) = store.issue_ws_ticket(&actor.id, now);
    Json(WsTicketResponse {
        ticket,
        expires_at,
        expires_in: WS_TICKET_TTL_SECONDS,
    })
}

pub async fn demo_users(State(state): State<AppState>) -> Json<DemoUsersResponse> {
    let store = state.store.read().expect("store lock poisoned");
    Json(DemoUsersResponse {
        items: store.public_users(),
        demo_password: DEMO_PASSWORD.to_string(),
    })
}
