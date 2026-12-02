//! Public `/api/v1` routes and the internal bridge protocol.
//!
//! Every public route except `health`, `register`, `login`, and the WebSocket
//! handshake requires a bearer session token. `/internal/*` is authenticated
//! with the shared bridge token and must never be exposed by a reverse proxy.

use std::sync::Arc;

use axum::body::Body;
use axum::extract::multipart::Multipart;
use axum::extract::{DefaultBodyLimit, FromRequestParts, Path, Query, Request, State};
use axum::http::header::{AUTHORIZATION, CACHE_CONTROL, CONTENT_TYPE, ETAG};
use axum::http::request::Parts;
use axum::http::{HeaderValue, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tower_http::compression::CompressionLayer;
use tower_http::cors::{AllowOrigin, CorsLayer};
use tower_http::trace::TraceLayer;
use uuid::Uuid;

use crate::auth::{self, ValidSession};
use crate::bridge::{BridgeMedia, BridgeStatus, SendMessageRequest};
use crate::crypto;
use crate::error::AppError;
use crate::models::{
    now, Chat, ChatKind, ChatWithLastMessage, Contact, DeliveryStatus, Direction, InstanceSettings,
    Media, MediaKind, MediaRef, Message, MessageKind, NewChat, NewContact, NewMedia, NewMessage,
    UserRole, WhatsAppConnectionState, WhatsAppStatus,
};
use crate::state::AppState;
use crate::storage::{atomic_write_private, UserPaths, UserStorage};
use crate::ws;

const DEFAULT_BODY_LIMIT: usize = 2 * 1024 * 1024;
const INTERNAL_BODY_LIMIT: usize = 5 * 1024 * 1024;
const CREDS_MAX_BYTES: usize = 2 * 1024 * 1024;
const BRIDGE_READ_LIMIT: u32 = 200;
/// Bootstrap is the first chat-list page; clients use `/chats` for more.
const BOOTSTRAP_CHAT_LIMIT: usize = 500;
/// Maximum number of changed messages returned by one `/sync` call.
const SYNC_MESSAGE_LIMIT: u32 = 500;

/// Build the public HTTP router and the internal bridge router.
pub fn router(state: Arc<AppState>) -> Router {
    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::list(state.config.web_origins.iter().cloned()))
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_headers([AUTHORIZATION, CONTENT_TYPE])
        .allow_credentials(true);

    let max_upload = state.config.max_upload_bytes;
    let media_routes = Router::new()
        .route("/media", post(upload_media))
        .route("/media/{id}", get(download_media))
        .route("/media/{id}/thumbnail", get(media_thumbnail))
        .layer(DefaultBodyLimit::max(max_upload));

    let public = Router::new()
        .route("/health", get(health))
        .route("/ws", get(ws::handler))
        .merge(media_routes)
        .route("/instance", get(get_instance).patch(patch_instance))
        .route("/setup", post(setup_instance))
        .route("/auth/register", post(register))
        .route("/auth/login", post(login))
        .route("/auth/unlock", post(unlock))
        .route("/auth/lock", post(lock))
        .route("/auth/logout", post(logout))
        .route("/auth/session", get(session))
        .route("/bootstrap", get(bootstrap))
        .route("/sync", get(sync))
        .route("/chats", get(list_chats))
        .route("/chats/{id}", get(get_chat))
        .route(
            "/chats/{id}/messages",
            get(list_messages).post(send_message),
        )
        .route("/chats/{id}/read", post(read_chat))
        .route("/chats/{id}/typing", post(chat_typing))
        .route(
            "/messages/{id}",
            axum::routing::patch(edit_message).delete(delete_message),
        )
        .route("/messages/{id}/reveal", post(reveal_message))
        .route("/messages/{id}/viewed", post(mark_viewed))
        .route("/whatsapp/session", post(start_whatsapp))
        .route("/whatsapp/status", get(whatsapp_status))
        .route("/whatsapp/logout", post(logout_whatsapp))
        .route("/whatsapp/contacts", get(whatsapp_contacts));

    let internal = Router::new()
        .route("/bridge/events", post(bridge_events))
        .route(
            "/users/{user_id}/whatsapp/creds",
            get(get_creds).put(put_creds).delete(delete_creds),
        )
        .route("/users/{user_id}/media", post(internal_upload_media))
        .route("/users/{user_id}/media/{media_id}", get(internal_get_media))
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            require_bridge_token,
        ))
        .layer(DefaultBodyLimit::max(INTERNAL_BODY_LIMIT));

    Router::new()
        .nest("/api/v1", public)
        .nest("/internal", internal)
        .layer(DefaultBodyLimit::max(DEFAULT_BODY_LIMIT))
        .layer(CompressionLayer::new())
        .layer(TraceLayer::new_for_http())
        .layer(cors)
        .fallback(not_found)
        .with_state(state)
}

/* ------------------------------------------------------------------------- */
/* Extractors and shared helpers                                             */
/* ------------------------------------------------------------------------- */

/// Bearer-token extractor returning a validated session.
pub struct AuthUser(pub ValidSession);

impl FromRequestParts<Arc<AppState>> for AuthUser {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &Arc<AppState>,
    ) -> Result<Self, Self::Rejection> {
        let header = parts
            .headers
            .get(AUTHORIZATION)
            .and_then(|value| value.to_str().ok())
            .ok_or_else(|| AppError::unauthorized("missing bearer token"))?;
        let token = header
            .strip_prefix("Bearer ")
            .or_else(|| header.strip_prefix("bearer "))
            .map(str::trim)
            .filter(|token| !token.is_empty())
            .ok_or_else(|| AppError::unauthorized("invalid authorization header"))?;
        let session = state.auth.validate_token(token).await?;
        Ok(Self(session))
    }
}

#[derive(Debug, Clone, Serialize)]
struct ChatDto {
    #[serde(flatten)]
    chat: Chat,
    source: &'static str,
    last_message_preview: Option<String>,
}

impl ChatDto {
    fn new(chat: Chat, last_message: Option<&Message>) -> Self {
        let source = if chat.remote_id.is_some() {
            "whatsapp"
        } else {
            "local"
        };
        Self {
            chat,
            source,
            last_message_preview: last_message.and_then(message_preview),
        }
    }
}

fn message_preview(message: &Message) -> Option<String> {
    if message.deleted {
        return Some("Message deleted".to_owned());
    }
    if let Some(text) = &message.text {
        return Some(text.clone());
    }
    match message.kind {
        MessageKind::Image => Some("Photo".to_owned()),
        MessageKind::Video => Some("Video".to_owned()),
        MessageKind::Audio => Some("Audio".to_owned()),
        MessageKind::Document => Some("Document".to_owned()),
        MessageKind::Sticker => Some("Sticker".to_owned()),
        MessageKind::Text | MessageKind::System => None,
    }
}

async fn chat_dto(storage: &UserStorage, chat: Chat) -> Result<ChatDto, AppError> {
    let last_message = storage.last_message(chat.id).await?;
    Ok(ChatDto::new(chat, last_message.as_ref()))
}

async fn load_chat(storage: &UserStorage, id: Uuid) -> Result<Chat, AppError> {
    storage
        .get_chat(id)
        .await?
        .ok_or_else(|| AppError::not_found("chat not found"))
}

async fn load_message(storage: &UserStorage, id: Uuid) -> Result<Message, AppError> {
    storage
        .get_message(id)
        .await?
        .ok_or_else(|| AppError::not_found("message not found"))
}

fn broadcast_message(state: &AppState, user_id: Uuid, event: &str, message: &Message) {
    state.ws.broadcast(
        user_id,
        json!({"type": event, "data": {"message": message}}),
    );
}

async fn broadcast_chat(
    state: &AppState,
    storage: &UserStorage,
    user_id: Uuid,
    chat: Chat,
) -> Result<ChatDto, AppError> {
    let dto = chat_dto(storage, chat).await?;
    state.ws.broadcast(
        user_id,
        json!({"type": "chat.updated", "data": {"chat": &dto}}),
    );
    Ok(dto)
}

fn parse_timestamp(value: &str) -> DateTime<Utc> {
    DateTime::parse_from_rfc3339(value).map_or_else(|_| now(), |parsed| parsed.with_timezone(&Utc))
}

fn parse_flag(value: &str) -> bool {
    value == "1" || value.eq_ignore_ascii_case("true")
}

fn parse_optional_flag(value: Option<&str>) -> bool {
    value.is_some_and(parse_flag)
}

fn media_kind_to_message_kind(kind: MediaKind) -> MessageKind {
    match kind {
        MediaKind::Image => MessageKind::Image,
        MediaKind::Video => MessageKind::Video,
        MediaKind::Audio => MessageKind::Audio,
        MediaKind::Document => MessageKind::Document,
        MediaKind::Sticker => MessageKind::Sticker,
    }
}

fn infer_media_kind(mime_type: &str) -> MediaKind {
    match mime_type.split('/').next() {
        Some("image") => MediaKind::Image,
        Some("video") => MediaKind::Video,
        Some("audio") => MediaKind::Audio,
        _ => MediaKind::Document,
    }
}

fn bytes_response(media: &Media, bytes: Vec<u8>) -> Response {
    let mut response = Body::from(bytes).into_response();
    let content_type = HeaderValue::from_str(&media.mime_type)
        .unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream"));
    response.headers_mut().insert(CONTENT_TYPE, content_type);
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

fn bridge_token_matches(expected: &str, provided: &str) -> bool {
    if expected.trim().is_empty() {
        return false;
    }
    // Hashing first makes the comparison independent of the input length.
    let expected = crypto::sha256(expected.as_bytes());
    let provided = crypto::sha256(provided.as_bytes());
    crypto::constant_time_eq(&expected, &provided)
}

async fn require_bridge_token(
    State(state): State<Arc<AppState>>,
    request: Request,
    next: Next,
) -> Result<Response, AppError> {
    let provided = request
        .headers()
        .get(AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .unwrap_or_default();
    if !bridge_token_matches(&state.config.bridge_token, provided) {
        return Err(AppError::unauthorized("invalid bridge token"));
    }
    Ok(next.run(request).await)
}

/* ------------------------------------------------------------------------- */
/* System and auth                                                           */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Serialize)]
struct HealthResponse {
    status: &'static str,
    version: &'static str,
}

async fn health() -> Json<HealthResponse> {
    Json(HealthResponse {
        status: "ok",
        version: env!("CARGO_PKG_VERSION"),
    })
}

async fn not_found() -> AppError {
    AppError::not_found("route not found")
}

async fn register(
    State(state): State<Arc<AppState>>,
    Json(input): Json<auth::RegisterInput>,
) -> Result<(StatusCode, Json<auth::AuthResponse>), AppError> {
    let response = state.auth.register(input).await?;
    Ok((StatusCode::CREATED, Json(response)))
}

#[derive(Debug, Serialize)]
struct InstanceResponse {
    setup_complete: bool,
    public_url: String,
    max_users: u32,
    user_count: u32,
    registration_open: bool,
    version: &'static str,
}

#[derive(Debug, Deserialize)]
struct InstancePatch {
    public_url: Option<String>,
    max_users: Option<u32>,
}

async fn instance_response(
    state: &AppState,
    settings: InstanceSettings,
) -> Result<Json<InstanceResponse>, AppError> {
    let user_count = state.db.count_users().await?;
    let registration_open = settings.registration_open(user_count);
    Ok(Json(InstanceResponse {
        setup_complete: settings.setup_complete,
        public_url: settings.public_url,
        max_users: settings.max_users,
        user_count,
        registration_open,
        version: env!("CARGO_PKG_VERSION"),
    }))
}

async fn get_instance(
    State(state): State<Arc<AppState>>,
) -> Result<Json<InstanceResponse>, AppError> {
    let settings = state.instance.read().await.clone();
    instance_response(&state, settings).await
}

async fn setup_instance(
    State(state): State<Arc<AppState>>,
    Json(input): Json<auth::SetupInput>,
) -> Result<(StatusCode, Json<auth::AuthResponse>), AppError> {
    let response = state.auth.setup(input).await?;
    Ok((StatusCode::CREATED, Json(response)))
}

async fn patch_instance(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Json(input): Json<InstancePatch>,
) -> Result<Json<InstanceResponse>, AppError> {
    if session.user.role != UserRole::Owner {
        return Err(AppError::forbidden(
            "only the instance owner can change these settings",
        ));
    }

    let public_url = input
        .public_url
        .map(|value| auth::validate_public_url(&value))
        .transpose()?;
    if let Some(max_users) = input.max_users {
        auth::validate_max_users(max_users)?;
    }

    let updated = state
        .auth
        .update_instance_settings(public_url, input.max_users)
        .await?;
    instance_response(&state, updated).await
}

async fn login(
    State(state): State<Arc<AppState>>,
    Json(input): Json<auth::LoginInput>,
) -> Result<Json<auth::LoginResponse>, AppError> {
    Ok(Json(state.auth.login(input).await?))
}

#[derive(Debug, Deserialize)]
struct UnlockRequest {
    dek_b64: String,
}

async fn unlock(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Json(input): Json<UnlockRequest>,
) -> Result<Json<Value>, AppError> {
    state.auth.unlock(&session.user, &input.dek_b64)?;
    Ok(Json(json!({"unlocked": true})))
}

async fn lock(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<Value>, AppError> {
    state.auth.lock(&session.user);
    Ok(Json(json!({"locked": true})))
}

async fn logout(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<Value>, AppError> {
    state.auth.logout(&session).await?;
    Ok(Json(json!({"ok": true})))
}

async fn session(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Json<auth::SessionResponse> {
    Json(state.auth.session_response(&session))
}

/* ------------------------------------------------------------------------- */
/* Bootstrap and delta sync                                                  */
/* ------------------------------------------------------------------------- */

/// Chat plus its newest message, used by the bootstrap snapshot. The nested
/// `chat` is the public chat shape (including `source` and
/// `last_message_preview`).
#[derive(Debug, Serialize)]
struct ChatWithLastMessageDto {
    chat: ChatDto,
    last_message: Option<Message>,
}

#[derive(Debug, Serialize)]
struct BootstrapResponse {
    user: crate::models::User,
    chats: Vec<ChatWithLastMessageDto>,
    contacts: Vec<Contact>,
    whatsapp: WhatsAppStatus,
    cursor: String,
    server_time: String,
}

#[derive(Debug, Serialize)]
struct SyncResponse {
    chats: Vec<ChatDto>,
    messages: Vec<Message>,
    contacts: Vec<Contact>,
    whatsapp: WhatsAppStatus,
    cursor: String,
    has_more: bool,
}

fn rfc3339_ms(timestamp: DateTime<Utc>) -> String {
    timestamp.to_rfc3339_opts(SecondsFormat::Millis, true)
}

async fn current_whatsapp_status(
    state: &AppState,
    user_id: Uuid,
) -> Result<WhatsAppStatus, AppError> {
    Ok(state
        .db
        .get_whatsapp_status(user_id)
        .await?
        .unwrap_or_else(|| {
            WhatsAppStatus::new(WhatsAppConnectionState::Disconnected, None, None, now())
        }))
}

/// One request that gives a fresh client everything needed to render the chat
/// list: the user, up to 500 chats with their newest message, contacts, `WhatsApp`
/// status, and a cursor for the first delta sync.
async fn bootstrap(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<BootstrapResponse>, AppError> {
    let user_id = session.user.id;
    let storage = state.storage_for(&session.user).await?;

    let chats = storage
        .list_chats_with_last_message()
        .await?
        .into_iter()
        .take(BOOTSTRAP_CHAT_LIMIT)
        .map(
            |ChatWithLastMessage { chat, last_message }| ChatWithLastMessageDto {
                chat: ChatDto::new(chat, last_message.as_ref()),
                last_message,
            },
        )
        .collect();
    let contacts = storage.list_contacts().await?;
    let whatsapp = current_whatsapp_status(&state, user_id).await?;

    let cursor = rfc3339_ms(now());
    Ok(Json(BootstrapResponse {
        user: session.user,
        chats,
        contacts,
        whatsapp,
        server_time: cursor.clone(),
        cursor,
    }))
}

#[derive(Debug, Deserialize)]
struct SyncQuery {
    since: Option<String>,
}

/// Delta sync for reconnecting clients.
///
/// Uses `updated_at >= since` on purpose: updates that share the cursor
/// millisecond are returned again, and clients merge idempotently by id.
async fn sync(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Query(query): Query<SyncQuery>,
) -> Result<Json<SyncResponse>, AppError> {
    let raw_since = query
        .since
        .as_deref()
        .filter(|value| !value.trim().is_empty())
        .ok_or_else(|| AppError::bad_request("since is required"))?;
    let since = DateTime::parse_from_rfc3339(raw_since)
        .map_err(|_| AppError::bad_request("invalid since timestamp"))?
        .with_timezone(&Utc);
    let since_ms = since.timestamp_millis();

    let storage = state.storage_for(&session.user).await?;

    let mut messages = storage
        .messages_since(since_ms, SYNC_MESSAGE_LIMIT + 1)
        .await?;
    let has_more = messages.len() > usize::try_from(SYNC_MESSAGE_LIMIT).unwrap_or(usize::MAX);
    if has_more {
        messages.truncate(usize::try_from(SYNC_MESSAGE_LIMIT).unwrap_or(usize::MAX));
    }

    let changed_chats = storage.chats_since(since_ms, SYNC_MESSAGE_LIMIT).await?;
    let contacts = storage.contacts_since(since_ms, SYNC_MESSAGE_LIMIT).await?;
    let whatsapp = current_whatsapp_status(&state, session.user.id).await?;

    let mut chats = Vec::with_capacity(changed_chats.len());
    for chat in changed_chats {
        chats.push(chat_dto(&storage, chat).await?);
    }

    // When the message cap is hit, the cursor must stay on the newest message
    // we actually returned so the next page does not skip changes.
    let message_cursor = messages.iter().map(|message| message.updated_at).max();
    let other_cursor = chats
        .iter()
        .map(|chat| chat.chat.updated_at)
        .chain(contacts.iter().map(|contact| contact.updated_at))
        .max();
    let cursor_at = if has_more {
        message_cursor
    } else {
        message_cursor.max(other_cursor)
    }
    .unwrap_or(since);

    Ok(Json(SyncResponse {
        chats,
        messages,
        contacts,
        whatsapp,
        cursor: rfc3339_ms(cursor_at),
        has_more,
    }))
}

/* ------------------------------------------------------------------------- */
/* Chats                                                                     */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Serialize)]
struct ChatsResponse {
    chats: Vec<ChatDto>,
}

async fn list_chats(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<ChatsResponse>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let summaries = storage.list_chats_with_last_message().await?;
    let chats = summaries
        .into_iter()
        .map(|ChatWithLastMessage { chat, last_message }| ChatDto::new(chat, last_message.as_ref()))
        .collect();
    Ok(Json(ChatsResponse { chats }))
}

async fn get_chat(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
) -> Result<Json<ChatDto>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let chat = load_chat(&storage, id).await?;
    Ok(Json(chat_dto(&storage, chat).await?))
}

#[derive(Debug, Deserialize)]
struct MessagesQuery {
    before: Option<Uuid>,
    limit: Option<u32>,
    include_deleted: Option<String>,
}

async fn list_messages(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Query(query): Query<MessagesQuery>,
) -> Result<Json<crate::models::MessagePage>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    load_chat(&storage, id).await?;
    let page = storage
        .list_messages(
            id,
            query.before,
            query.limit.unwrap_or(50),
            parse_optional_flag(query.include_deleted.as_deref()),
        )
        .await?;
    Ok(Json(page))
}

#[derive(Debug, Deserialize)]
struct SendMessageInput {
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    media_ids: Vec<Uuid>,
    #[serde(default)]
    reply_to: Option<Uuid>,
    #[serde(default)]
    view_once: bool,
}

#[allow(clippy::too_many_lines)]
async fn send_message(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Json(input): Json<SendMessageInput>,
) -> Result<(StatusCode, Json<Message>), AppError> {
    let storage = state.storage_for(&session.user).await?;
    let chat = load_chat(&storage, id).await?;

    if input.media_ids.len() > 1 {
        return Err(AppError::bad_request(
            "only one media attachment is supported",
        ));
    }
    let text = input
        .text
        .filter(|text| !text.trim().is_empty())
        .map(|text| text.trim().to_owned());

    let media = match input.media_ids.first() {
        Some(media_id) => Some(
            storage
                .get_media(*media_id)
                .await?
                .ok_or_else(|| AppError::not_found("media not found"))?,
        ),
        None => None,
    };

    if text.is_none() && media.is_none() {
        return Err(AppError::bad_request("a message needs text or media"));
    }
    if input.view_once && media.is_none() {
        return Err(AppError::bad_request("view-once requires media"));
    }
    if input.view_once
        && media.as_ref().is_some_and(|media| {
            !matches!(
                media.kind,
                MediaKind::Image | MediaKind::Video | MediaKind::Audio
            )
        })
    {
        return Err(AppError::bad_request(
            "view-once is only supported for image, video, or audio",
        ));
    }

    let kind = media.as_ref().map_or(MessageKind::Text, |media| {
        media_kind_to_message_kind(media.kind)
    });
    let reply_to_remote_id = match input.reply_to {
        Some(reply_to) => storage.get_remote_id(reply_to).await?,
        None => None,
    };

    let message = storage
        .insert_message(NewMessage {
            id: None,
            chat_id: chat.id,
            remote_id: None,
            sender_id: Some(session.user.id.to_string()),
            sender_name: Some(session.user.username.clone()),
            direction: Direction::Outgoing,
            kind,
            text,
            media_id: media.as_ref().map(|media| media.id),
            timestamp: now(),
            view_once: input.view_once,
            reply_to: input.reply_to,
            status: DeliveryStatus::Pending,
            raw_metadata: None,
        })
        .await?;

    let message = if let Some(remote_id) = chat.remote_id.as_deref() {
        let request = SendMessageRequest {
            remote_id: remote_id.to_owned(),
            text: message.text.clone(),
            reply_to_remote_id,
            view_once: message.view_once,
            media: media.as_ref().map(|media| BridgeMedia {
                id: media.id,
                kind: media.kind.as_str().to_owned(),
                mime_type: media.mime_type.clone(),
                file_name: media.file_name.clone(),
                view_once: media.view_once,
            }),
        };
        match state.bridge.send_message(session.user.id, &request).await {
            Ok(result) => {
                storage
                    .set_remote_id(message.id, &result.remote_message_id)
                    .await?;
                storage.set_status(message.id, DeliveryStatus::Sent).await?;
                load_message(&storage, message.id).await?
            }
            Err(error) => {
                let error: AppError = error.into();
                tracing::debug!(
                    code = error.code(),
                    "bridge send failed; message kept as failed"
                );
                storage
                    .set_status(message.id, DeliveryStatus::Failed)
                    .await?;
                load_message(&storage, message.id).await?
            }
        }
    } else {
        storage.set_status(message.id, DeliveryStatus::Sent).await?;
        load_message(&storage, message.id).await?
    };

    broadcast_message(&state, session.user.id, "message.new", &message);
    broadcast_chat(&state, &storage, session.user.id, chat).await?;
    Ok((StatusCode::CREATED, Json(message)))
}

#[derive(Debug, Deserialize)]
struct EditMessageInput {
    text: String,
}

async fn edit_message(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Json(input): Json<EditMessageInput>,
) -> Result<Json<Message>, AppError> {
    let text = input.text.trim();
    if text.is_empty() {
        return Err(AppError::bad_request("text cannot be empty"));
    }

    let storage = state.storage_for(&session.user).await?;
    let message = load_message(&storage, id).await?;
    if message.deleted {
        return Err(AppError::bad_request("deleted messages cannot be edited"));
    }
    if message.direction != Direction::Outgoing || message.kind != MessageKind::Text {
        return Err(AppError::bad_request("only outgoing text can be edited"));
    }

    let chat = load_chat(&storage, message.chat_id).await?;
    if let (Some(remote_id), Some(message_remote_id)) =
        (chat.remote_id.as_deref(), storage.get_remote_id(id).await?)
    {
        state
            .bridge
            .edit_message(session.user.id, remote_id, &message_remote_id, text)
            .await?;
    }

    let updated = storage.update_message_text(id, text, now()).await?;
    broadcast_message(&state, session.user.id, "message.updated", &updated);
    broadcast_chat(&state, &storage, session.user.id, chat).await?;
    Ok(Json(updated))
}

#[derive(Debug, Deserialize)]
struct DeleteMessageQuery {
    for_everyone: Option<String>,
}

async fn delete_message(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Query(query): Query<DeleteMessageQuery>,
) -> Result<Json<Message>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let message = load_message(&storage, id).await?;
    let chat = load_chat(&storage, message.chat_id).await?;
    let for_everyone = parse_optional_flag(query.for_everyone.as_deref());

    if for_everyone && message.direction == Direction::Outgoing {
        if let (Some(remote_id), Some(message_remote_id)) =
            (chat.remote_id.as_deref(), storage.get_remote_id(id).await?)
        {
            state
                .bridge
                .delete_message(session.user.id, remote_id, &message_remote_id, true)
                .await?;
        }
    }

    let reason = if for_everyone {
        "deleted_for_everyone"
    } else {
        "deleted_locally"
    };
    let mut deleted = storage.mark_deleted(id, Some(reason)).await?;
    let deleted_at = deleted.deleted_at;
    let deleted_reason = deleted.deleted_reason.clone();
    deleted.text = None;
    deleted.media = None;

    state.ws.broadcast(
        session.user.id,
        json!({
            "type": "message.deleted",
            "data": {
                "message_id": deleted.id,
                "chat_id": deleted.chat_id,
                "deleted_at": deleted_at,
                "deleted_reason": deleted_reason,
            }
        }),
    );
    broadcast_chat(&state, &storage, session.user.id, chat).await?;
    Ok(Json(deleted))
}

async fn reveal_message(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
) -> Result<Json<Message>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    Ok(Json(load_message(&storage, id).await?))
}

async fn mark_viewed(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let message = storage.mark_viewed(id, now()).await?;
    broadcast_message(&state, session.user.id, "message.updated", &message);
    Ok(Json(json!({"viewed": true})))
}

async fn read_chat(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
) -> Result<Json<ChatDto>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let chat = storage.mark_read(id).await?;

    if let Some(remote_id) = chat.remote_id.as_deref() {
        let ids = storage
            .remote_ids_for_direction(chat.id, Direction::Incoming, BRIDGE_READ_LIMIT)
            .await?;
        if !ids.is_empty() {
            if let Err(error) = state
                .bridge
                .read_messages(session.user.id, remote_id, &ids)
                .await
            {
                let error: AppError = error.into();
                tracing::debug!(code = error.code(), "bridge read receipt failed");
            }
        }
    }

    Ok(Json(
        broadcast_chat(&state, &storage, session.user.id, chat).await?,
    ))
}

#[derive(Debug, Deserialize)]
struct TypingInput {
    is_typing: bool,
}

async fn chat_typing(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Json(input): Json<TypingInput>,
) -> Result<Json<Value>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let chat = load_chat(&storage, id).await?;
    if let Some(remote_id) = chat.remote_id.as_deref() {
        if let Err(error) = state
            .bridge
            .typing(session.user.id, remote_id, input.is_typing)
            .await
        {
            let error: AppError = error.into();
            tracing::debug!(code = error.code(), "bridge typing update failed");
        }
    }
    Ok(Json(json!({"ok": true})))
}

/* ------------------------------------------------------------------------- */
/* Media                                                                     */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Serialize)]
struct MediaResponse {
    media: MediaRef,
}

struct UploadParts {
    bytes: Vec<u8>,
    file_name: Option<String>,
    mime_type: String,
    kind: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
    duration_ms: Option<u64>,
    view_once: bool,
}

fn multipart_error(error: &axum::extract::multipart::MultipartError) -> AppError {
    if error.status() == StatusCode::PAYLOAD_TOO_LARGE {
        AppError::payload_too_large("upload is too large")
    } else {
        AppError::bad_request("invalid multipart upload")
    }
}

fn parse_number<T: std::str::FromStr>(value: &str) -> Option<T> {
    value.trim().parse::<T>().ok()
}

async fn parse_upload(mut multipart: Multipart) -> Result<UploadParts, AppError> {
    let mut parts = UploadParts {
        bytes: Vec::new(),
        file_name: None,
        mime_type: "application/octet-stream".to_owned(),
        kind: None,
        width: None,
        height: None,
        duration_ms: None,
        view_once: false,
    };
    let mut saw_file = false;

    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|error| multipart_error(&error))?
    {
        let name = field.name().unwrap_or_default().to_owned();
        match name.as_str() {
            "file" => {
                let file_name = field.file_name().map(str::to_owned);
                let content_type = field.content_type().map(str::to_owned);
                let bytes = field
                    .bytes()
                    .await
                    .map_err(|error| multipart_error(&error))?;
                if file_name.is_some() {
                    parts.file_name = file_name;
                }
                if let Some(content_type) = content_type {
                    parts.mime_type = content_type;
                }
                parts.bytes = bytes.to_vec();
                saw_file = true;
            }
            "kind" => {
                parts.kind = Some(
                    field
                        .text()
                        .await
                        .map_err(|error| multipart_error(&error))?,
                );
            }
            "mime_type" => {
                parts.mime_type = field
                    .text()
                    .await
                    .map_err(|error| multipart_error(&error))?;
            }
            "file_name" => {
                parts.file_name = Some(
                    field
                        .text()
                        .await
                        .map_err(|error| multipart_error(&error))?,
                );
            }
            "width" => {
                parts.width = parse_number(
                    &field
                        .text()
                        .await
                        .map_err(|error| multipart_error(&error))?,
                );
            }
            "height" => {
                parts.height = parse_number(
                    &field
                        .text()
                        .await
                        .map_err(|error| multipart_error(&error))?,
                );
            }
            "duration_ms" => {
                parts.duration_ms = parse_number(
                    &field
                        .text()
                        .await
                        .map_err(|error| multipart_error(&error))?,
                );
            }
            "view_once" => {
                parts.view_once = parse_flag(
                    &field
                        .text()
                        .await
                        .map_err(|error| multipart_error(&error))?,
                );
            }
            _ => {}
        }
    }

    if !saw_file {
        return Err(AppError::bad_request("missing file field"));
    }
    Ok(parts)
}

fn resolve_kind(parts: &UploadParts) -> Result<MediaKind, AppError> {
    match parts.kind.as_deref() {
        Some(kind) => {
            MediaKind::parse(kind.trim()).ok_or_else(|| AppError::bad_request("unknown media kind"))
        }
        None => Ok(infer_media_kind(&parts.mime_type)),
    }
}

async fn upload_media(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    multipart: Multipart,
) -> Result<(StatusCode, Json<MediaResponse>), AppError> {
    let storage = state.storage_for(&session.user).await?;
    let parts = parse_upload(multipart).await?;
    let kind = resolve_kind(&parts)?;
    let media = storage
        .insert_media(
            NewMedia {
                id: None,
                kind,
                mime_type: parts.mime_type,
                file_name: parts.file_name,
                width: parts.width,
                height: parts.height,
                duration_ms: parts.duration_ms,
                view_once: parts.view_once,
            },
            &parts.bytes,
        )
        .await?;
    Ok((
        StatusCode::CREATED,
        Json(MediaResponse {
            media: media.to_ref(),
        }),
    ))
}

#[derive(Debug, Deserialize)]
struct MediaQuery {
    reveal: Option<String>,
}

async fn download_media(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Query(query): Query<MediaQuery>,
) -> Result<Response, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let media = storage
        .get_media(id)
        .await?
        .ok_or_else(|| AppError::not_found("media not found"))?;
    let message = storage.find_message_by_media_id(id).await?;
    let reveal = parse_optional_flag(query.reveal.as_deref());

    let mut consume_view_once = false;
    if media.view_once && !reveal {
        if let Some(message) = &message {
            if message.direction == Direction::Incoming {
                if message.viewed_at.is_some() || media.viewed_at.is_some() {
                    return Err(AppError::gone("view-once media was already viewed"));
                }
                consume_view_once = true;
            }
        }
    }

    let (media, bytes) = storage.read_media_bytes(id).await?;

    if consume_view_once {
        let at = now();
        storage.mark_media_viewed(id, at).await?;
        if let Some(message) = message {
            let message = storage.mark_viewed(message.id, at).await?;
            broadcast_message(&state, session.user.id, "message.updated", &message);
        }
    }

    Ok(bytes_response(&media, bytes))
}

async fn media_thumbnail(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
) -> Result<Response, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let Some((mime_type, bytes)) = storage.read_media_thumbnail(id).await? else {
        return Err(AppError::not_found("thumbnail not available"));
    };

    let etag = format!("\"{}\"", crypto::sha256_hex(&bytes));
    let mut response = Body::from(bytes).into_response();
    let content_type = HeaderValue::from_str(&mime_type)
        .unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream"));
    response.headers_mut().insert(CONTENT_TYPE, content_type);
    response.headers_mut().insert(
        CACHE_CONTROL,
        HeaderValue::from_static("private, max-age=86400"),
    );
    if let Ok(value) = HeaderValue::from_str(&etag) {
        response.headers_mut().insert(ETAG, value);
    }
    Ok(response)
}

/* ------------------------------------------------------------------------- */
/* WhatsApp                                                                  */
/* ------------------------------------------------------------------------- */

fn whatsapp_status_from_bridge(status: &BridgeStatus) -> WhatsAppStatus {
    let state =
        WhatsAppConnectionState::parse(&status.state).unwrap_or(WhatsAppConnectionState::Error);
    WhatsAppStatus::new(
        state,
        status.phone_number.clone(),
        status.last_error.clone(),
        parse_timestamp(&status.updated_at),
    )
}

async fn store_whatsapp_status(
    state: &AppState,
    user_id: Uuid,
    status: &WhatsAppStatus,
) -> Result<(), AppError> {
    state
        .db
        .upsert_whatsapp_status(
            user_id,
            status.state,
            status.phone_number.as_deref(),
            status.last_error.as_deref(),
            status.updated_at.timestamp_millis(),
        )
        .await
}

async fn start_whatsapp(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<(StatusCode, Json<Value>), AppError> {
    // Opening storage enforces the unlock requirement for encrypted accounts
    // before the bridge is allowed to hold plaintext credentials.
    let _storage = state.storage_for(&session.user).await?;
    // `/internal/*` is blocked at the reverse proxy, so the bridge must reach
    // the server over its direct internal address, not the public domain.
    let base = state.config.internal_url.trim_end_matches('/').to_owned();
    let event_url = format!("{base}/internal/bridge/events");
    let bridge_status = state
        .bridge
        .start_session(session.user.id, &event_url, &base)
        .await?;
    let status = whatsapp_status_from_bridge(&bridge_status);
    store_whatsapp_status(&state, session.user.id, &status).await?;
    state.ws.broadcast(
        session.user.id,
        json!({"type": "whatsapp.status", "data": &status}),
    );
    Ok((StatusCode::ACCEPTED, Json(json!({"status": status}))))
}

async fn whatsapp_status(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<WhatsAppStatus>, AppError> {
    Ok(Json(
        current_whatsapp_status(&state, session.user.id).await?,
    ))
}

async fn logout_whatsapp(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<Value>, AppError> {
    if let Err(error) = state.bridge.logout(session.user.id).await {
        let error: AppError = error.into();
        tracing::debug!(code = error.code(), "bridge logout failed");
    }
    let status = WhatsAppStatus::new(WhatsAppConnectionState::Disconnected, None, None, now());
    store_whatsapp_status(&state, session.user.id, &status).await?;
    state.ws.broadcast(
        session.user.id,
        json!({"type": "whatsapp.status", "data": &status}),
    );
    Ok(Json(json!({"ok": true})))
}

async fn whatsapp_contacts(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<Value>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let contacts = storage.list_contacts().await?;
    Ok(Json(json!({"contacts": contacts})))
}

/* ------------------------------------------------------------------------- */
/* Internal bridge protocol                                                  */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Deserialize)]
struct BridgeEventEnvelope {
    #[serde(rename = "type")]
    kind: String,
    user_id: Uuid,
    event_id: String,
    data: Value,
}

fn parse_event_data<T: serde::de::DeserializeOwned>(
    data: Value,
    kind: &str,
) -> Result<T, AppError> {
    serde_json::from_value(data)
        .map_err(|error| AppError::bad_request(format!("invalid {kind} event data: {error}")))
}

#[derive(Debug, Deserialize)]
struct ChatEvent {
    remote_id: String,
    title: String,
    kind: ChatKind,
    #[serde(default)]
    avatar_url: Option<String>,
}

#[derive(Debug, Deserialize)]
struct BridgeMessage {
    remote_id: String,
    #[serde(default)]
    sender_remote_id: Option<String>,
    #[serde(default)]
    sender_name: Option<String>,
    timestamp: String,
    direction: Direction,
    kind: MessageKind,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    media: Option<MediaRef>,
    #[serde(default)]
    view_once: bool,
    #[serde(default)]
    reply_to_remote_id: Option<String>,
    #[serde(default)]
    status: Option<DeliveryStatus>,
    #[serde(default)]
    historical: bool,
}

#[derive(Debug, Deserialize)]
struct MessageEvent {
    chat: ChatEvent,
    message: BridgeMessage,
    #[serde(default)]
    raw_metadata: Option<Value>,
}

#[derive(Debug, Deserialize)]
struct MessageUpdateEvent {
    chat_remote_id: String,
    message_remote_id: String,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    edited_at: Option<String>,
    #[serde(default)]
    status: Option<DeliveryStatus>,
    #[serde(default)]
    reactions: Option<Value>,
}

#[derive(Debug, Deserialize)]
struct MessageDeleteEvent {
    chat_remote_id: String,
    message_remote_id: String,
    #[serde(default)]
    reason: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ReactionEvent {
    chat_remote_id: String,
    message_remote_id: String,
    emoji: String,
    sender_remote_id: String,
    timestamp: String,
    #[serde(default)]
    remove: bool,
}

#[derive(Debug, Deserialize)]
struct ReceiptEvent {
    chat_remote_id: String,
    message_remote_ids: Vec<String>,
    status: String,
    timestamp: String,
}

#[derive(Debug, Deserialize)]
struct PresenceEvent {
    chat_remote_id: String,
    sender_remote_id: String,
    status: String,
    timestamp: String,
}

#[derive(Debug, Deserialize)]
struct TypingEvent {
    chat_remote_id: String,
    sender_remote_id: String,
    is_typing: bool,
    timestamp: String,
}

#[derive(Debug, Deserialize)]
struct ContactEvent {
    remote_id: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    phone_number: Option<String>,
    #[serde(default)]
    avatar_url: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ContactsEvent {
    #[serde(default)]
    contacts: Vec<ContactEvent>,
}

#[derive(Debug, Deserialize)]
struct HistoryEvent {
    #[serde(default)]
    chats: Vec<ChatEvent>,
    #[serde(default)]
    contacts: Vec<ContactEvent>,
}

async fn upsert_chat_event(storage: &UserStorage, event: &ChatEvent) -> Result<Chat, AppError> {
    storage
        .upsert_chat(NewChat {
            id: None,
            remote_id: Some(event.remote_id.clone()),
            title: event.title.clone(),
            kind: event.kind,
            avatar_url: event.avatar_url.clone(),
        })
        .await
}

async fn upsert_contacts_event(
    storage: &UserStorage,
    contacts: Vec<ContactEvent>,
) -> Result<(), AppError> {
    let contacts = contacts
        .into_iter()
        .map(|contact| NewContact {
            remote_id: Some(contact.remote_id),
            name: contact.name,
            phone_number: contact.phone_number,
            avatar_url: contact.avatar_url,
        })
        .collect();
    storage.upsert_contacts(contacts).await
}

#[allow(clippy::too_many_lines)]
async fn bridge_events(
    State(state): State<Arc<AppState>>,
    Json(envelope): Json<BridgeEventEnvelope>,
) -> Result<Json<Value>, AppError> {
    let user = state
        .db
        .find_user_by_id(envelope.user_id)
        .await?
        .ok_or_else(|| AppError::not_found("unknown user"))?;

    if !state
        .db
        .record_bridge_event(&envelope.event_id, user.id)
        .await?
    {
        return Ok(Json(json!({"ok": true, "duplicate": true})));
    }

    let storage = state.storage_for(&user).await?;
    let user_id = user.id;

    match envelope.kind.as_str() {
        "qr" => {
            let data = parse_event_data::<QrEvent>(envelope.data, "qr")?;
            let status = WhatsAppStatus::new(WhatsAppConnectionState::Pairing, None, None, now());
            store_whatsapp_status(&state, user_id, &status).await?;
            state.ws.broadcast(
                user_id,
                json!({"type": "whatsapp.qr", "data": {"qr": data.qr, "expires_at": data.expires_at}}),
            );
        }
        "connection" => {
            let data = parse_event_data::<ConnectionEvent>(envelope.data, "connection")?;
            let connection_state = WhatsAppConnectionState::parse(&data.state)
                .ok_or_else(|| AppError::bad_request("unknown WhatsApp connection state"))?;
            let status =
                WhatsAppStatus::new(connection_state, data.phone_number, data.last_error, now());
            store_whatsapp_status(&state, user_id, &status).await?;
            state
                .ws
                .broadcast(user_id, json!({"type": "whatsapp.status", "data": &status}));
        }
        "chat" => {
            let data = parse_event_data::<ChatEvent>(envelope.data, "chat")?;
            let chat = upsert_chat_event(&storage, &data).await?;
            broadcast_chat(&state, &storage, user_id, chat).await?;
        }
        "message" => {
            let data = parse_event_data::<MessageEvent>(envelope.data, "message")?;
            handle_bridge_message(&state, &storage, user_id, data).await?;
        }
        "message_update" => {
            let data = parse_event_data::<MessageUpdateEvent>(envelope.data, "message_update")?;
            handle_message_update(&state, &storage, user_id, data).await?;
        }
        "message_delete" => {
            let data = parse_event_data::<MessageDeleteEvent>(envelope.data, "message_delete")?;
            handle_message_delete(&state, &storage, user_id, data).await?;
        }
        "reaction" => {
            let data = parse_event_data::<ReactionEvent>(envelope.data, "reaction")?;
            handle_reaction(&state, &storage, user_id, data).await?;
        }
        "receipt" => {
            let data = parse_event_data::<ReceiptEvent>(envelope.data, "receipt")?;
            handle_receipt(&state, &storage, user_id, data).await?;
        }
        "presence" => {
            let data = parse_event_data::<PresenceEvent>(envelope.data, "presence")?;
            if let Some(chat) = storage.get_chat_by_remote_id(&data.chat_remote_id).await? {
                state.ws.broadcast(
                    user_id,
                    json!({
                        "type": "presence",
                        "data": {
                            "chat_id": chat.id,
                            "user_id": data.sender_remote_id,
                            "status": data.status,
                            "timestamp": data.timestamp,
                        }
                    }),
                );
            }
        }
        "typing" => {
            let data = parse_event_data::<TypingEvent>(envelope.data, "typing")?;
            if let Some(chat) = storage.get_chat_by_remote_id(&data.chat_remote_id).await? {
                state.ws.broadcast(
                    user_id,
                    json!({
                        "type": "typing",
                        "data": {
                            "chat_id": chat.id,
                            "user_id": data.sender_remote_id,
                            "is_typing": data.is_typing,
                            "timestamp": data.timestamp,
                        }
                    }),
                );
            }
        }
        "contacts" => {
            let data = parse_event_data::<ContactsEvent>(envelope.data, "contacts")?;
            upsert_contacts_event(&storage, data.contacts).await?;
        }
        "history" => {
            let data = parse_event_data::<HistoryEvent>(envelope.data, "history")?;
            for chat_event in &data.chats {
                let chat = upsert_chat_event(&storage, chat_event).await?;
                broadcast_chat(&state, &storage, user_id, chat).await?;
            }
            upsert_contacts_event(&storage, data.contacts).await?;
        }
        other => {
            return Err(AppError::bad_request(format!(
                "unknown bridge event type: {other}"
            )));
        }
    }

    Ok(Json(json!({"ok": true})))
}

#[derive(Debug, Deserialize)]
struct QrEvent {
    qr: String,
    expires_at: String,
}

#[derive(Debug, Deserialize)]
struct ConnectionEvent {
    state: String,
    #[serde(default)]
    phone_number: Option<String>,
    #[serde(default)]
    last_error: Option<String>,
}

async fn handle_bridge_message(
    state: &AppState,
    storage: &UserStorage,
    user_id: Uuid,
    event: MessageEvent,
) -> Result<(), AppError> {
    let chat = upsert_chat_event(storage, &event.chat).await?;

    if storage
        .find_message_by_remote_id(chat.id, &event.message.remote_id)
        .await?
        .is_some()
    {
        return Ok(());
    }

    let reply_to = match event.message.reply_to_remote_id.as_deref() {
        Some(remote_id) => storage
            .find_message_by_remote_id(chat.id, remote_id)
            .await?
            .map(|message| message.id),
        None => None,
    };

    let media_id = match event.message.media.as_ref() {
        Some(media) => {
            if storage.get_media(media.id).await?.is_none() {
                return Err(AppError::bad_request("message references unknown media"));
            }
            Some(media.id)
        }
        None => None,
    };

    // `sender_name` is stored in its own column but is not part of the public
    // Message contract; mirror it into the opaque metadata so clients can show
    // a human name in groups without a schema change.
    let mut raw_metadata = event.raw_metadata;
    if let Some(name) = event.message.sender_name.as_deref() {
        let object = raw_metadata.get_or_insert_with(|| json!({}));
        if let Some(map) = object.as_object_mut() {
            map.insert("sender_name".to_owned(), Value::String(name.to_owned()));
        }
    }

    let message = storage
        .insert_message(NewMessage {
            id: None,
            chat_id: chat.id,
            remote_id: Some(event.message.remote_id.clone()),
            sender_id: event.message.sender_remote_id.clone(),
            sender_name: event.message.sender_name.clone(),
            direction: event.message.direction,
            kind: event.message.kind,
            text: event.message.text.clone(),
            media_id,
            timestamp: parse_timestamp(&event.message.timestamp),
            view_once: event.message.view_once,
            reply_to,
            status: event.message.status.unwrap_or_else(|| {
                if event.message.direction == Direction::Incoming {
                    DeliveryStatus::Delivered
                } else {
                    DeliveryStatus::Sent
                }
            }),
            raw_metadata,
        })
        .await?;

    let historical = event.message.historical;
    if !historical {
        if event.message.direction == Direction::Incoming {
            storage.increment_unread(chat.id).await?;
        }
        broadcast_message(state, user_id, "message.new", &message);
        let chat = load_chat(storage, chat.id).await?;
        broadcast_chat(state, storage, user_id, chat).await?;
    }
    Ok(())
}

async fn handle_message_update(
    state: &AppState,
    storage: &UserStorage,
    user_id: Uuid,
    event: MessageUpdateEvent,
) -> Result<(), AppError> {
    let chat = storage
        .get_chat_by_remote_id(&event.chat_remote_id)
        .await?
        .ok_or_else(|| AppError::not_found("chat not found"))?;
    let message = storage
        .find_message_by_remote_id(chat.id, &event.message_remote_id)
        .await?
        .ok_or_else(|| AppError::not_found("message not found"))?;

    if let Some(text) = &event.text {
        storage
            .update_message_text(
                message.id,
                text,
                event.edited_at.as_deref().map_or_else(now, parse_timestamp),
            )
            .await?;
    }
    if let Some(status) = event.status {
        storage.set_status(message.id, status).await?;
    }
    if let Some(reactions) = &event.reactions {
        storage.set_reactions(message.id, reactions).await?;
    }

    let message = load_message(storage, message.id).await?;
    broadcast_message(state, user_id, "message.updated", &message);
    Ok(())
}

async fn handle_message_delete(
    state: &AppState,
    storage: &UserStorage,
    user_id: Uuid,
    event: MessageDeleteEvent,
) -> Result<(), AppError> {
    let chat = storage
        .get_chat_by_remote_id(&event.chat_remote_id)
        .await?
        .ok_or_else(|| AppError::not_found("chat not found"))?;
    let message = storage
        .find_message_by_remote_id(chat.id, &event.message_remote_id)
        .await?
        .ok_or_else(|| AppError::not_found("message not found"))?;

    let reason = event.reason.as_deref().unwrap_or("deleted_for_everyone");
    let deleted = storage.mark_deleted(message.id, Some(reason)).await?;
    state.ws.broadcast(
        user_id,
        json!({
            "type": "message.deleted",
            "data": {
                "message_id": deleted.id,
                "chat_id": deleted.chat_id,
                "deleted_at": deleted.deleted_at,
                "deleted_reason": deleted.deleted_reason,
            }
        }),
    );
    Ok(())
}

async fn handle_reaction(
    state: &AppState,
    storage: &UserStorage,
    user_id: Uuid,
    event: ReactionEvent,
) -> Result<(), AppError> {
    let chat = storage
        .get_chat_by_remote_id(&event.chat_remote_id)
        .await?
        .ok_or_else(|| AppError::not_found("chat not found"))?;
    let message = storage
        .find_message_by_remote_id(chat.id, &event.message_remote_id)
        .await?
        .ok_or_else(|| AppError::not_found("message not found"))?;

    let mut reactions = message.reactions;
    reactions.retain(|reaction| {
        !(reaction.sender_id == event.sender_remote_id && reaction.emoji == event.emoji)
    });
    if !event.remove {
        reactions.push(crate::models::Reaction {
            emoji: event.emoji,
            sender_id: event.sender_remote_id,
            timestamp: event.timestamp,
        });
    }
    let value = serde_json::to_value(&reactions)
        .map_err(|error| AppError::internal(format_args!("invalid reactions: {error}")))?;
    storage.set_reactions(message.id, &value).await?;

    let message = load_message(storage, message.id).await?;
    broadcast_message(state, user_id, "message.updated", &message);
    Ok(())
}

async fn handle_receipt(
    state: &AppState,
    storage: &UserStorage,
    user_id: Uuid,
    event: ReceiptEvent,
) -> Result<(), AppError> {
    let chat = storage
        .get_chat_by_remote_id(&event.chat_remote_id)
        .await?
        .ok_or_else(|| AppError::not_found("chat not found"))?;
    let status = DeliveryStatus::parse(&event.status)
        .ok_or_else(|| AppError::bad_request("unknown receipt status"))?;
    if !matches!(
        status,
        DeliveryStatus::Sent | DeliveryStatus::Delivered | DeliveryStatus::Read
    ) {
        return Err(AppError::bad_request("invalid receipt status"));
    }

    let mut message_ids = Vec::new();
    for remote_id in &event.message_remote_ids {
        if let Some(message) = storage
            .find_message_by_remote_id(chat.id, remote_id)
            .await?
        {
            storage.set_status(message.id, status).await?;
            message_ids.push(message.id);
        }
    }
    if !message_ids.is_empty() {
        state.ws.broadcast(
            user_id,
            json!({
                "type": "receipt",
                "data": {
                    "chat_id": chat.id,
                    "message_ids": message_ids,
                    "status": status,
                    "timestamp": event.timestamp,
                }
            }),
        );
    }
    Ok(())
}

#[derive(Debug, Deserialize)]
struct CredsInput {
    creds: Value,
}

fn user_paths(state: &AppState, user: &crate::models::User) -> Result<UserPaths, AppError> {
    UserPaths::new(&state.config.data_dir, &user.username)
        .map_err(|error| AppError::internal(format_args!("invalid user path: {error}")))
}

async fn internal_user(state: &AppState, user_id: Uuid) -> Result<crate::models::User, AppError> {
    state
        .db
        .find_user_by_id(user_id)
        .await?
        .ok_or_else(|| AppError::not_found("unknown user"))
}

async fn get_creds(
    State(state): State<Arc<AppState>>,
    Path(user_id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let user = internal_user(&state, user_id).await?;
    let path = user_paths(&state, &user)?.whatsapp_creds();
    let stored = match std::fs::read(&path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Err(AppError::not_found("no WhatsApp credentials stored"));
        }
        Err(error) => return Err(error.into()),
    };

    let plaintext = match user.storage_mode {
        crate::models::StorageMode::Plain => stored,
        crate::models::StorageMode::Encrypted => {
            let key = state.auth.key_for(&user)?;
            let aad = crypto::aad(&user.username, "whatsapp.creds", &user.id.to_string());
            crypto::decrypt_file(&key, &aad, &stored).map_err(|error| {
                AppError::internal(format_args!("could not decrypt whatsapp creds: {error}"))
            })?
        }
    };

    let creds: Value = serde_json::from_slice(&plaintext)
        .map_err(|error| AppError::internal(format_args!("invalid whatsapp creds: {error}")))?;
    let updated_at = std::fs::metadata(&path)
        .and_then(|metadata| metadata.modified())
        .map_or_else(|_| now(), DateTime::<Utc>::from);
    Ok(Json(json!({"creds": creds, "updated_at": updated_at})))
}

async fn put_creds(
    State(state): State<Arc<AppState>>,
    Path(user_id): Path<Uuid>,
    Json(input): Json<CredsInput>,
) -> Result<Json<Value>, AppError> {
    let user = internal_user(&state, user_id).await?;
    let paths = user_paths(&state, &user)?;
    let plaintext = serde_json::to_vec(&input.creds)
        .map_err(|error| AppError::bad_request(format!("invalid creds: {error}")))?;
    if plaintext.len() >= CREDS_MAX_BYTES {
        return Err(AppError::payload_too_large("credentials are too large"));
    }

    let stored = match user.storage_mode {
        crate::models::StorageMode::Plain => plaintext,
        crate::models::StorageMode::Encrypted => {
            let key = state.auth.key_for(&user)?;
            let aad = crypto::aad(&user.username, "whatsapp.creds", &user.id.to_string());
            crypto::encrypt_file(&key, &aad, &plaintext)
        }
    };

    paths.ensure()?;
    atomic_write_private(&paths.whatsapp_creds(), &stored)?;
    Ok(Json(json!({"saved": true})))
}

async fn delete_creds(
    State(state): State<Arc<AppState>>,
    Path(user_id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let user = internal_user(&state, user_id).await?;
    let path = user_paths(&state, &user)?.whatsapp_creds();
    match std::fs::remove_file(&path) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.into()),
    }
    Ok(Json(json!({"ok": true})))
}

async fn internal_get_media(
    State(state): State<Arc<AppState>>,
    Path((user_id, media_id)): Path<(Uuid, Uuid)>,
) -> Result<Response, AppError> {
    let user = internal_user(&state, user_id).await?;
    let storage = state.storage_for(&user).await?;
    let (media, bytes) = storage.read_media_bytes(media_id).await?;
    Ok(bytes_response(&media, bytes))
}

async fn internal_upload_media(
    State(state): State<Arc<AppState>>,
    Path(user_id): Path<Uuid>,
    multipart: Multipart,
) -> Result<(StatusCode, Json<MediaResponse>), AppError> {
    let user = internal_user(&state, user_id).await?;
    let storage = state.storage_for(&user).await?;
    let parts = parse_upload(multipart).await?;
    let kind = resolve_kind(&parts)?;
    let media = storage
        .insert_media(
            NewMedia {
                id: None,
                kind,
                mime_type: parts.mime_type,
                file_name: parts.file_name,
                width: parts.width,
                height: parts.height,
                duration_ms: parts.duration_ms,
                view_once: parts.view_once,
            },
            &parts.bytes,
        )
        .await?;
    Ok((
        StatusCode::CREATED,
        Json(MediaResponse {
            media: media.to_ref(),
        }),
    ))
}

/* ------------------------------------------------------------------------- */
/* Tests                                                                     */
/* ------------------------------------------------------------------------- */

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::Config;
    use crate::crypto::{self, UserKey};
    use crate::models::{User, UserRole, Vault, VaultKdf};
    use axum::http::header::{ACCEPT_ENCODING, CONTENT_ENCODING};
    use axum::http::HeaderMap;
    use tower::ServiceExt;

    struct TestServer {
        _dir: tempfile::TempDir,
        state: Arc<AppState>,
        app: Router,
    }

    impl TestServer {
        async fn new() -> Self {
            Self::with_config(|_| {}).await
        }

        async fn with_config(configure: impl FnOnce(&mut Config)) -> Self {
            let dir = tempfile::tempdir().expect("tempdir");
            let mut config = Config::test(dir.path());
            configure(&mut config);
            let state = Arc::new(AppState::new(config).await.expect("state"));
            let app = router(Arc::clone(&state));
            Self {
                _dir: dir,
                state,
                app,
            }
        }

        async fn raw(&self, request: Request<Body>) -> (StatusCode, HeaderMap, Vec<u8>) {
            let response = self.app.clone().oneshot(request).await.expect("response");
            let status = response.status();
            let headers = response.headers().clone();
            let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
                .await
                .expect("body")
                .to_vec();
            (status, headers, bytes)
        }

        async fn json(&self, request: Request<Body>) -> (StatusCode, Value) {
            let (status, _headers, bytes) = self.raw(request).await;
            let value = serde_json::from_slice(&bytes)
                .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()));
            (status, value)
        }
    }

    fn json_request(method: Method, uri: &str, body: &Value, token: Option<&str>) -> Request<Body> {
        let mut builder = Request::builder()
            .method(method)
            .uri(uri)
            .header(CONTENT_TYPE, "application/json");
        if let Some(token) = token {
            builder = builder.header(AUTHORIZATION, format!("Bearer {token}"));
        }
        builder.body(Body::from(body.to_string())).expect("request")
    }

    fn get_request(uri: &str, token: &str) -> Request<Body> {
        Request::builder()
            .method(Method::GET)
            .uri(uri)
            .header(AUTHORIZATION, format!("Bearer {token}"))
            .body(Body::empty())
            .expect("request")
    }

    fn get_request_accept(uri: &str, token: &str, encoding: &str) -> Request<Body> {
        Request::builder()
            .method(Method::GET)
            .uri(uri)
            .header(AUTHORIZATION, format!("Bearer {token}"))
            .header(ACCEPT_ENCODING, encoding)
            .body(Body::empty())
            .expect("request")
    }

    fn upload_request(uri: &str, token: &str, bytes: &[u8], view_once: bool) -> Request<Body> {
        upload_request_mime(uri, token, bytes, "image/png", view_once)
    }

    fn upload_request_mime(
        uri: &str,
        token: &str,
        bytes: &[u8],
        mime_type: &str,
        view_once: bool,
    ) -> Request<Body> {
        let boundary = "ppipac-test-boundary";
        let mut body = Vec::new();
        body.extend_from_slice(
            format!(
                "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"photo.png\"\r\nContent-Type: {mime_type}\r\n\r\n"
            )
            .as_bytes(),
        );
        body.extend_from_slice(bytes);
        body.extend_from_slice(b"\r\n");
        body.extend_from_slice(
            format!(
                "--{boundary}\r\nContent-Disposition: form-data; name=\"view_once\"\r\n\r\n{}\r\n",
                if view_once { "1" } else { "0" }
            )
            .as_bytes(),
        );
        body.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
        Request::builder()
            .method(Method::POST)
            .uri(uri)
            .header(
                CONTENT_TYPE,
                format!("multipart/form-data; boundary={boundary}"),
            )
            .header(AUTHORIZATION, format!("Bearer {token}"))
            .body(Body::from(body))
            .expect("request")
    }

    fn tiny_png() -> Vec<u8> {
        use image::ImageEncoder as _;
        let mut bytes = Vec::new();
        image::codecs::png::PngEncoder::new(&mut bytes)
            .write_image(&[255, 0, 0, 255], 1, 1, image::ExtendedColorType::Rgba8)
            .expect("png");
        bytes
    }

    async fn seed_chat(storage: &UserStorage, title: &str) -> Chat {
        storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: None,
                title: title.to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
            })
            .await
            .expect("chat")
    }

    async fn seed_message(
        storage: &UserStorage,
        chat_id: Uuid,
        remote_id: &str,
        text: &str,
    ) -> Message {
        storage
            .insert_message(NewMessage {
                id: None,
                chat_id,
                remote_id: Some(remote_id.to_owned()),
                sender_id: Some("bob".to_owned()),
                sender_name: Some("Bob".to_owned()),
                direction: Direction::Incoming,
                kind: MessageKind::Text,
                text: Some(text.to_owned()),
                media_id: None,
                timestamp: now(),
                view_once: false,
                reply_to: None,
                status: DeliveryStatus::Delivered,
                raw_metadata: None,
            })
            .await
            .expect("message")
    }

    async fn register_plain(server: &TestServer, username: &str) -> (String, User) {
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/register",
                &json!({
                    "username": username,
                    "password": "correct horse battery",
                    "storage_mode": "plain"
                }),
                None,
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let token = body["token"].as_str().expect("token").to_owned();
        let user = serde_json::from_value(body["user"].clone()).expect("user");
        (token, user)
    }

    async fn setup_plain(
        server: &TestServer,
        public_url: &str,
        max_users: u32,
        username: &str,
    ) -> (String, User) {
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/setup",
                &json!({
                    "public_url": public_url,
                    "max_users": max_users,
                    "username": username,
                    "password": "correct horse battery",
                    "storage_mode": "plain"
                }),
                None,
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let token = body["token"].as_str().expect("token").to_owned();
        let user = serde_json::from_value(body["user"].clone()).expect("user");
        (token, user)
    }

    async fn register_encrypted(server: &TestServer, username: &str) -> (String, User, UserKey) {
        let key = UserKey::generate();
        let vault = Vault::Encrypted {
            version: 1,
            kdf: VaultKdf {
                algo: "argon2id".to_owned(),
                salt_b64: crypto::b64_encode(&[7_u8; 16]),
                m_cost: 65_536,
                t_cost: 3,
                p_cost: 1,
            },
            wrapped_dek_b64: crypto::b64_encode(&[9_u8; 72]),
            verifier_b64: crypto::b64_encode(&crypto::verifier(&key, username)),
        };
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/register",
                &json!({
                    "username": username,
                    "password": "correct horse battery",
                    "storage_mode": "encrypted",
                    "vault": vault,
                }),
                None,
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let token = body["token"].as_str().expect("token").to_owned();
        let user = serde_json::from_value(body["user"].clone()).expect("user");
        (token, user, key)
    }

    #[allow(clippy::needless_pass_by_value)]
    fn bridge_event(
        server: &TestServer,
        kind: &str,
        user_id: Uuid,
        event_id: &str,
        data: Value,
    ) -> Request<Body> {
        json_request(
            Method::POST,
            "/internal/bridge/events",
            &json!({
                "type": kind,
                "user_id": user_id,
                "event_id": event_id,
                "timestamp": "2026-12-02T18:00:00Z",
                "data": data,
            }),
            Some(&server.state.config.bridge_token),
        )
    }

    async fn mock_bridge() -> String {
        let app = Router::new()
            .route(
                "/sessions/{user}/start",
                post(|| async {
                    Json(json!({
                        "state": "connected",
                        "connected": true,
                        "phone_number": "+15551234567",
                        "last_error": null,
                        "updated_at": "2026-12-02T18:00:00Z",
                    }))
                }),
            )
            .route("/sessions/{user}/stop", post(|| async { StatusCode::OK }))
            .route(
                "/sessions/{user}/status",
                get(|| async {
                    Json(json!({
                        "state": "connected",
                        "connected": true,
                        "phone_number": "+15551234567",
                        "last_error": null,
                        "updated_at": "2026-12-02T18:00:00Z",
                    }))
                }),
            )
            .route(
                "/sessions/{user}/send",
                post(|| async {
                    Json(json!({
                        "remote_message_id": "remote-1",
                        "timestamp": "2026-12-02T18:00:00Z",
                    }))
                }),
            )
            .route(
                "/sessions/{user}/messages/edit",
                post(|| async { StatusCode::OK }),
            )
            .route(
                "/sessions/{user}/messages/delete",
                post(|| async { StatusCode::OK }),
            )
            .route(
                "/sessions/{user}/messages/read",
                post(|| async { StatusCode::OK }),
            )
            .route("/sessions/{user}/typing", post(|| async { StatusCode::OK }))
            .route("/sessions/{user}/logout", post(|| async { StatusCode::OK }));

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        format!("http://{addr}")
    }

    async fn mock_bridge_capturing_start() -> (String, Arc<std::sync::Mutex<Option<Value>>>) {
        let captured: Arc<std::sync::Mutex<Option<Value>>> = Arc::new(std::sync::Mutex::new(None));
        let sink = Arc::clone(&captured);
        let app = Router::new().route(
            "/sessions/{user}/start",
            post(move |Json(body): Json<Value>| {
                let sink = Arc::clone(&sink);
                async move {
                    *sink.lock().expect("capture bridge body") = Some(body);
                    Json(json!({
                        "state": "connected",
                        "connected": true,
                        "phone_number": "+15551234567",
                        "last_error": null,
                        "updated_at": "2026-12-02T18:00:00Z",
                    }))
                }
            }),
        );

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        (format!("http://{addr}"), captured)
    }

    #[tokio::test]
    async fn register_login_session_and_logout_flow() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "alice").await;
        assert_eq!(user.username, "alice");

        let (status, body) = server
            .json(get_request("/api/v1/auth/session", &token))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["locked"], false);
        assert_eq!(body["user"]["username"], "alice");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/login",
                &json!({"username": "alice", "password": "correct horse battery"}),
                None,
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["vault"]["mode"], "plain");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/logout",
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["ok"], true);

        let (status, body) = server
            .json(get_request("/api/v1/auth/session", &token))
            .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "{body}");
    }

    #[tokio::test]
    async fn instance_setup_creates_the_owner_once() {
        let server = TestServer::new().await;

        let (status, body) = server
            .json(get_request("/api/v1/instance", "ignored"))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["setup_complete"], false);
        assert_eq!(body["user_count"], 0);
        assert_eq!(body["registration_open"], true);
        assert_eq!(body["max_users"], 1);
        assert_eq!(body["version"], "0.1.0");

        for (public_url, max_users) in [
            ("chat.example.com", 1),
            ("ftp://chat.example.com", 1),
            ("https://chat.example.com/?q=1", 1),
            ("https://chat.example.com", 0),
            ("https://chat.example.com", 1001),
        ] {
            let (status, body) = server
                .json(json_request(
                    Method::POST,
                    "/api/v1/setup",
                    &json!({
                        "public_url": public_url,
                        "max_users": max_users,
                        "username": "admin",
                        "password": "correct horse battery",
                        "storage_mode": "plain"
                    }),
                    None,
                ))
                .await;
            assert_eq!(status, StatusCode::BAD_REQUEST, "{public_url}: {body}");
        }

        let (_token, user) = setup_plain(&server, "https://chat.example.com/", 3, "admin").await;
        assert_eq!(user.role, UserRole::Owner);

        let (status, body) = server
            .json(get_request("/api/v1/instance", "ignored"))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["setup_complete"], true);
        assert_eq!(body["public_url"], "https://chat.example.com");
        assert_eq!(body["max_users"], 3);
        assert_eq!(body["user_count"], 1);
        assert_eq!(body["registration_open"], true);

        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/setup",
                &json!({
                    "public_url": "https://other.example.com",
                    "max_users": 1,
                    "username": "other",
                    "password": "correct horse battery",
                    "storage_mode": "plain"
                }),
                None,
            ))
            .await;
        assert_eq!(status, StatusCode::CONFLICT, "{body}");
        assert_eq!(body["error"]["code"], "already_setup");
    }

    #[tokio::test]
    async fn registration_is_capped_and_the_owner_can_raise_the_limit() {
        let server = TestServer::new().await;

        let (owner_token, owner) = register_plain(&server, "first").await;
        assert_eq!(owner.role, UserRole::Owner);

        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/register",
                &json!({
                    "username": "second",
                    "password": "correct horse battery",
                    "storage_mode": "plain"
                }),
                None,
            ))
            .await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
        assert_eq!(body["error"]["code"], "registration_closed");
        assert_eq!(server.state.db.count_users().await.expect("count"), 1);
        assert!(!server.state.config.user_dir("second").exists());

        let (status, body) = server
            .json(json_request(
                Method::PATCH,
                "/api/v1/instance",
                &json!({"max_users": 2}),
                Some(&owner_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["max_users"], 2);
        assert_eq!(body["user_count"], 1);
        assert_eq!(body["registration_open"], true);

        let (user_token, second) = register_plain(&server, "second").await;
        assert_eq!(second.role, UserRole::User);

        let (status, body) = server
            .json(json_request(
                Method::PATCH,
                "/api/v1/instance",
                &json!({"max_users": 5}),
                Some(&user_token),
            ))
            .await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
        assert_eq!(body["error"]["code"], "forbidden");

        let (status, body) = server
            .json(get_request("/api/v1/instance", "ignored"))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["user_count"], 2);
        assert_eq!(body["max_users"], 2);
        assert_eq!(body["registration_open"], false);
    }

    #[tokio::test]
    async fn encrypted_account_unlocks_and_locks() {
        let server = TestServer::new().await;
        let (token, _user, key) = register_encrypted(&server, "bob").await;

        let (status, body) = server
            .json(get_request("/api/v1/auth/session", &token))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["locked"], true);
        assert_eq!(body["user"]["storage_mode"], "encrypted");

        // Locked storage rejects data routes.
        let (status, body) = server.json(get_request("/api/v1/chats", &token)).await;
        assert_eq!(status, StatusCode::LOCKED, "{body}");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/unlock",
                &json!({"dek_b64": crypto::b64_encode(key.as_bytes())}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["unlocked"], true);

        let (status, body) = server
            .json(get_request("/api/v1/auth/session", &token))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["locked"], false);

        let (status, _body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/lock",
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        let (status, body) = server
            .json(get_request("/api/v1/auth/session", &token))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["locked"], true);
    }

    #[allow(clippy::too_many_lines)]
    #[tokio::test]
    async fn chat_and_message_flow_with_bridge_events() {
        let bridge_url = mock_bridge().await;
        let server = TestServer::with_config(|config| {
            config.bridge_url = bridge_url;
        })
        .await;
        let (token, user) = register_plain(&server, "carol").await;

        let chat_remote = "120363@s.whatsapp.net";
        let (status, body) = server
            .json(bridge_event(
                &server,
                "chat",
                user.id,
                "evt-chat",
                json!({"remote_id": chat_remote, "title": "Carol's chat", "kind": "direct"}),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (status, body) = server.json(get_request("/api/v1/chats", &token)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["chats"][0]["title"], "Carol's chat");
        assert_eq!(body["chats"][0]["source"], "whatsapp");
        let chat_id = body["chats"][0]["id"].as_str().expect("chat id").to_owned();

        // Outgoing message is forwarded through the mocked bridge.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{chat_id}/messages"),
                &json!({"text": "hello"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        assert_eq!(body["status"], "sent");
        assert_eq!(body["direction"], "outgoing");
        assert_eq!(body["text"], "hello");
        let outgoing_id = body["id"].as_str().expect("message id").to_owned();

        // Incoming message event, then a replay with the same event id.
        let message_data = json!({
            "chat": {"remote_id": chat_remote, "title": "Carol's chat", "kind": "direct"},
            "message": {
                "remote_id": "remote-in-1",
                "sender_remote_id": "bob@s.whatsapp.net",
                "sender_name": "Bob",
                "timestamp": "2099-12-02T18:01:00Z",
                "direction": "incoming",
                "kind": "text",
                "text": "hi there",
                "view_once": false,
            }
        });
        let (status, _body) = server
            .json(bridge_event(
                &server,
                "message",
                user.id,
                "evt-message-1",
                message_data.clone(),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        let (status, body) = server
            .json(bridge_event(
                &server,
                "message",
                user.id,
                "evt-message-1",
                message_data,
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["duplicate"], true);

        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{chat_id}/messages"),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["messages"].as_array().expect("messages").len(), 2);

        // Unread counts snapshots update after the incoming message.
        let (_, body) = server.json(get_request("/api/v1/chats", &token)).await;
        assert_eq!(body["chats"][0]["unread_count"], 1);
        assert_eq!(body["chats"][0]["last_message_preview"], "hi there");

        // Reaction and edit events for the incoming message.
        let (status, _body) = server
            .json(bridge_event(
                &server,
                "reaction",
                user.id,
                "evt-reaction",
                json!({
                    "chat_remote_id": chat_remote,
                    "message_remote_id": "remote-in-1",
                    "emoji": "👍",
                    "sender_remote_id": "bob@s.whatsapp.net",
                    "timestamp": "2026-12-02T18:02:00Z",
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);

        let (status, _body) = server
            .json(bridge_event(
                &server,
                "message_update",
                user.id,
                "evt-update",
                json!({
                    "chat_remote_id": chat_remote,
                    "message_remote_id": "remote-in-1",
                    "text": "edited remotely",
                    "edited_at": "2026-12-02T18:03:00Z",
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);

        // Receipt for the outgoing message.
        let (status, _body) = server
            .json(bridge_event(
                &server,
                "receipt",
                user.id,
                "evt-receipt",
                json!({
                    "chat_remote_id": chat_remote,
                    "message_remote_ids": ["remote-1"],
                    "status": "delivered",
                    "timestamp": "2026-12-02T18:04:00Z",
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);

        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{chat_id}/messages"),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        let messages = body["messages"].as_array().expect("messages");
        let incoming = messages
            .iter()
            .find(|message| message["text"] == "edited remotely")
            .expect("edited message");
        assert_eq!(incoming["reactions"][0]["emoji"], "👍");
        let outgoing = messages
            .iter()
            .find(|message| message["id"] == outgoing_id)
            .expect("outgoing message");
        assert_eq!(outgoing["status"], "delivered");

        // Mark the chat read.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{chat_id}/read"),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["unread_count"], 0);

        // Edit and delete the outgoing message.
        let (status, body) = server
            .json(json_request(
                Method::PATCH,
                &format!("/api/v1/messages/{outgoing_id}"),
                &json!({"text": "hello edited"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["text"], "hello edited");
        assert!(body["edited_at"].is_string());

        let (status, body) = server
            .json(
                Request::builder()
                    .method(Method::DELETE)
                    .uri(format!("/api/v1/messages/{outgoing_id}?for_everyone=true"))
                    .header(AUTHORIZATION, format!("Bearer {token}"))
                    .body(Body::empty())
                    .expect("request"),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["deleted"], true);
        assert!(body["text"].is_null());
        assert!(body["media"].is_null());
    }

    #[tokio::test]
    async fn media_upload_and_download_in_plain_and_encrypted_modes() {
        let bytes = b"not a real png, but stable bytes";

        let plain = TestServer::new().await;
        let (token, _user) = register_plain(&plain, "dave").await;
        let (status, body) = plain
            .json(upload_request("/api/v1/media", &token, bytes, false))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        assert_eq!(body["media"]["kind"], "image");
        let media_id = body["media"]["id"].as_str().expect("media id").to_owned();

        let (status, headers, downloaded) = plain
            .raw(get_request(&format!("/api/v1/media/{media_id}"), &token))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(downloaded, bytes);
        assert_eq!(headers[CONTENT_TYPE], "image/png");
        assert_eq!(headers[CACHE_CONTROL], "no-store");

        let encrypted = TestServer::new().await;
        let (token, _user, key) = register_encrypted(&encrypted, "erin").await;
        encrypted
            .json(json_request(
                Method::POST,
                "/api/v1/auth/unlock",
                &json!({"dek_b64": crypto::b64_encode(key.as_bytes())}),
                Some(&token),
            ))
            .await;
        let (status, body) = encrypted
            .json(upload_request("/api/v1/media", &token, bytes, false))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let media_id = body["media"]["id"].as_str().expect("media id").to_owned();
        let (status, _headers, downloaded) = encrypted
            .raw(get_request(&format!("/api/v1/media/{media_id}"), &token))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(downloaded, bytes);
    }

    #[tokio::test]
    async fn media_upload_allows_the_configured_limit_above_the_global_default() {
        let server = TestServer::new().await;
        let (token, _user) = register_plain(&server, "judy").await;
        // 3 MiB is above the 2 MiB JSON default but below MAX_UPLOAD_BYTES.
        let bytes = vec![0x5a_u8; 3 * 1024 * 1024];

        let (status, body) = server
            .json(upload_request("/api/v1/media", &token, &bytes, false))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let media_id = body["media"]["id"].as_str().expect("media id").to_owned();

        let (status, _headers, downloaded) = server
            .raw(get_request(&format!("/api/v1/media/{media_id}"), &token))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(downloaded.len(), bytes.len());
    }

    #[tokio::test]
    async fn view_once_media_is_gone_after_first_view_but_revealable() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "frank").await;
        let content = b"view once content";

        let (status, body) = server
            .json(upload_request("/api/v1/media", &token, content, true))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let media_id = body["media"]["id"].as_str().expect("media id").to_owned();

        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: None,
                title: "Local".to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
            })
            .await
            .expect("chat");
        let message = storage
            .insert_message(NewMessage {
                id: None,
                chat_id: chat.id,
                remote_id: Some("incoming-view-once".to_owned()),
                sender_id: Some("bob".to_owned()),
                sender_name: Some("Bob".to_owned()),
                direction: Direction::Incoming,
                kind: MessageKind::Image,
                text: None,
                media_id: Some(Uuid::parse_str(&media_id).expect("media uuid")),
                timestamp: now(),
                view_once: true,
                reply_to: None,
                status: DeliveryStatus::Delivered,
                raw_metadata: None,
            })
            .await
            .expect("message");

        let uri = format!("/api/v1/media/{media_id}");
        let (status, _headers, downloaded) = server.raw(get_request(&uri, &token)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(downloaded, content);

        let (status, body) = server.json(get_request(&uri, &token)).await;
        assert_eq!(status, StatusCode::GONE, "{body}");

        let (status, _headers, downloaded) = server
            .raw(get_request(&format!("{uri}?reveal=1"), &token))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(downloaded, content);

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/messages/{}/reveal", message.id),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["view_once"], true);
    }

    #[tokio::test]
    async fn internal_creds_roundtrip_plain_and_encrypted() {
        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "grace").await;
        let bridge_token = server.state.config.bridge_token.clone();

        let creds = json!({"noise_key": "abc", "registration_id": 7});
        let (status, body) = server
            .json(json_request(
                Method::PUT,
                &format!("/internal/users/{}/whatsapp/creds", user.id),
                &json!({"creds": creds}),
                Some(&bridge_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["saved"], true);

        let (status, body) = server
            .json(json_request(
                Method::GET,
                &format!("/internal/users/{}/whatsapp/creds", user.id),
                &json!({}),
                Some(&bridge_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["creds"], creds);

        let (status, _body) = server
            .json(
                Request::builder()
                    .method(Method::DELETE)
                    .uri(format!("/internal/users/{}/whatsapp/creds", user.id))
                    .header(AUTHORIZATION, format!("Bearer {bridge_token}"))
                    .body(Body::empty())
                    .expect("request"),
            )
            .await;
        assert_eq!(status, StatusCode::OK);
        let (status, _body) = server
            .json(json_request(
                Method::GET,
                &format!("/internal/users/{}/whatsapp/creds", user.id),
                &json!({}),
                Some(&bridge_token),
            ))
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        let encrypted = TestServer::new().await;
        let (token, user, key) = register_encrypted(&encrypted, "heidi").await;
        let (status, _body) = encrypted
            .json(json_request(
                Method::POST,
                "/api/v1/auth/unlock",
                &json!({"dek_b64": crypto::b64_encode(key.as_bytes())}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        let (status, body) = encrypted
            .json(json_request(
                Method::PUT,
                &format!("/internal/users/{}/whatsapp/creds", user.id),
                &json!({"creds": creds}),
                Some(&encrypted.state.config.bridge_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let paths = UserPaths::new(&encrypted.state.config.data_dir, "heidi").expect("paths");
        let on_disk = std::fs::read(paths.whatsapp_creds()).expect("creds file");
        assert!(on_disk.starts_with(crypto::MEDIA_MAGIC));
        assert!(!on_disk
            .windows(b"noise_key".len())
            .any(|window| window == b"noise_key"));

        let (status, body) = encrypted
            .json(json_request(
                Method::GET,
                &format!("/internal/users/{}/whatsapp/creds", user.id),
                &json!({}),
                Some(&encrypted.state.config.bridge_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["creds"], creds);
    }

    #[tokio::test]
    async fn internal_routes_require_the_bridge_token() {
        let server = TestServer::new().await;
        let (status, body) = server
            .json(json_request(
                Method::GET,
                &format!("/internal/users/{}/whatsapp/creds", Uuid::new_v4()),
                &json!({}),
                None,
            ))
            .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "{body}");

        let (status, _body) = server
            .json(json_request(
                Method::GET,
                &format!("/internal/users/{}/whatsapp/creds", Uuid::new_v4()),
                &json!({}),
                Some("wrong-token"),
            ))
            .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);

        let (status, _body) = server
            .json(json_request(
                Method::GET,
                &format!("/internal/users/{}/whatsapp/creds", Uuid::new_v4()),
                &json!({}),
                Some(&server.state.config.bridge_token),
            ))
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn whatsapp_session_lifecycle_uses_the_bridge() {
        let bridge_url = mock_bridge().await;
        let server = TestServer::with_config(|config| {
            config.bridge_url = bridge_url;
        })
        .await;
        let (token, _user) = register_plain(&server, "ivan").await;

        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/whatsapp/session",
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::ACCEPTED, "{body}");
        assert_eq!(body["status"]["state"], "connected");

        let (status, body) = server
            .json(get_request("/api/v1/whatsapp/status", &token))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["state"], "connected");
        assert_eq!(body["connected"], true);

        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/whatsapp/logout",
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["ok"], true);

        let (status, body) = server
            .json(get_request("/api/v1/whatsapp/status", &token))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["state"], "disconnected");
    }

    #[tokio::test]
    async fn whatsapp_start_uses_the_internal_url_not_the_public_url() {
        let (bridge_url, captured) = mock_bridge_capturing_start().await;
        let server = TestServer::with_config(|config| {
            config.bridge_url = bridge_url;
            config.public_url = "https://public.example.com".to_owned();
            config.internal_url = "http://server:8080".to_owned();
        })
        .await;
        let (token, _user) = register_plain(&server, "bridgeuser").await;

        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/whatsapp/session",
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::ACCEPTED, "{body}");

        let request = captured
            .lock()
            .expect("capture lock")
            .clone()
            .expect("start request");
        assert_eq!(
            request["event_url"],
            "http://server:8080/internal/bridge/events"
        );
        assert_eq!(request["internal_base_url"], "http://server:8080");
        assert_ne!(request["internal_base_url"], "https://public.example.com");
    }

    #[tokio::test]
    async fn websocket_rejects_missing_and_invalid_tokens() {
        let server = TestServer::new().await;
        let upgrade = |uri: &str| {
            Request::builder()
                .method(Method::GET)
                .uri(uri)
                .header("connection", "Upgrade")
                .header("upgrade", "websocket")
                .header("sec-websocket-version", "13")
                .header("sec-websocket-key", "dGhlIHNhbXBsZSBub25jZQ==")
                .body(Body::empty())
                .expect("request")
        };

        let (status, _body) = server.json(upgrade("/api/v1/ws")).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);

        let (status, _body) = server.json(upgrade("/api/v1/ws?token=not-a-token")).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
    }

    #[tokio::test]
    async fn bootstrap_returns_chat_snapshot_without_internal_fields() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "kate").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat(&storage, "Kate's chat").await;
        seed_message(&storage, chat.id, "remote-1", "hello").await;

        let (status, body) = server.json(get_request("/api/v1/bootstrap", &token)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["user"]["username"], "kate");
        assert_eq!(body["chats"][0]["chat"]["title"], "Kate's chat");
        assert_eq!(body["chats"][0]["chat"]["source"], "local");
        assert_eq!(body["chats"][0]["last_message"]["text"], "hello");
        assert!(body["chats"][0]["last_message"].get("updated_at").is_none());
        assert_eq!(body["contacts"], json!([]));
        assert_eq!(body["whatsapp"]["state"], "disconnected");
        assert_eq!(body["cursor"], body["server_time"]);
        let cursor = body["cursor"].as_str().expect("cursor");
        assert!(DateTime::parse_from_rfc3339(cursor).is_ok());
        assert!(cursor.contains('.'), "cursor must include milliseconds");
    }

    #[tokio::test]
    async fn sync_returns_new_edited_deleted_messages_and_changed_chats() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "luke").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat(&storage, "Luke's chat").await;
        let first = seed_message(&storage, chat.id, "remote-1", "first").await;
        let second = seed_message(&storage, chat.id, "remote-2", "second").await;

        let (status, body) = server
            .json(get_request(
                "/api/v1/sync?since=1970-01-01T00:00:00Z",
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["messages"].as_array().expect("messages").len(), 2);
        let cursor = body["cursor"].as_str().expect("cursor").to_owned();
        assert_eq!(body["has_more"], false);

        storage
            .update_message_text(first.id, "first edited", now())
            .await
            .expect("edit");
        storage
            .mark_deleted(second.id, Some("deleted_for_everyone"))
            .await
            .expect("delete");
        storage.increment_unread(chat.id).await.expect("unread");

        let (status, body) = server
            .json(get_request(&format!("/api/v1/sync?since={cursor}"), &token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let messages = body["messages"].as_array().expect("messages");
        let edited = messages
            .iter()
            .find(|message| message["id"] == first.id.to_string())
            .expect("edited message");
        assert_eq!(edited["text"], "first edited");

        let tombstone = messages
            .iter()
            .find(|message| message["id"] == second.id.to_string())
            .expect("deleted message");
        assert_eq!(tombstone["deleted"], true);
        assert!(tombstone["text"].is_null());
        assert!(tombstone["media"].is_null());

        let chats = body["chats"].as_array().expect("chats");
        assert!(chats
            .iter()
            .any(|changed| changed["id"] == chat.id.to_string()));
        assert_eq!(body["contacts"].as_array().expect("contacts").len(), 0);
    }

    #[tokio::test]
    async fn sync_caps_messages_and_reports_has_more() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "mona").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat(&storage, "Many messages").await;
        let chat_id = chat.id.to_string();

        for index in 0_i64..501 {
            sqlx::query(
                "INSERT INTO messages \
                 (id, chat_id, direction, kind, timestamp, status, created_at, updated_at) \
                 VALUES (?, ?, 'incoming', 'text', ?, 'delivered', ?, ?)",
            )
            .bind(Uuid::new_v4().to_string())
            .bind(&chat_id)
            .bind(index)
            .bind(index)
            .bind(1_000 + index)
            .execute(storage.pool())
            .await
            .expect("insert message");
        }

        let (status, body) = server
            .json(get_request(
                "/api/v1/sync?since=1970-01-01T00:00:00Z",
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["messages"].as_array().expect("messages").len(), 500);
        assert_eq!(body["has_more"], true);
        assert_eq!(body["cursor"], rfc3339_ms(crate::models::from_ms(1_499)));
    }

    #[tokio::test]
    async fn bootstrap_and_sync_require_an_unlocked_vault() {
        let server = TestServer::new().await;
        let (token, _user, _key) = register_encrypted(&server, "nora").await;

        let (status, body) = server.json(get_request("/api/v1/bootstrap", &token)).await;
        assert_eq!(status, StatusCode::LOCKED, "{body}");

        let (status, body) = server
            .json(get_request(
                "/api/v1/sync?since=1970-01-01T00:00:00Z",
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::LOCKED, "{body}");
    }

    #[tokio::test]
    async fn sync_rejects_missing_or_invalid_since() {
        let server = TestServer::new().await;
        let (token, _user) = register_plain(&server, "owen").await;

        for uri in [
            "/api/v1/sync",
            "/api/v1/sync?since=",
            "/api/v1/sync?since=not-a-date",
        ] {
            let (status, body) = server.json(get_request(uri, &token)).await;
            assert_eq!(status, StatusCode::BAD_REQUEST, "{uri}: {body}");
            assert_eq!(body["error"]["code"], "bad_request");
        }
    }

    #[tokio::test]
    async fn image_upload_generates_a_private_thumbnail() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "pia").await;
        let png = tiny_png();
        let (status, body) = server
            .json(upload_request("/api/v1/media", &token, &png, false))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        assert_eq!(body["media"]["thumbnail_available"], true);
        let media_id = body["media"]["id"].as_str().expect("media id").to_owned();

        let (status, headers, thumbnail) = server
            .raw(get_request_accept(
                &format!("/api/v1/media/{media_id}/thumbnail"),
                &token,
                "gzip",
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_ne!(thumbnail, Vec::<u8>::new());
        assert_eq!(headers[CONTENT_TYPE], "image/jpeg");
        assert_eq!(headers[CACHE_CONTROL], "private, max-age=86400");
        assert!(headers.contains_key(ETAG));
        assert!(
            headers.get(CONTENT_ENCODING).is_none(),
            "thumbnails must not be compressed again"
        );
        assert!(thumbnail.starts_with(&[0xff, 0xd8, 0xff]));

        let (status, headers, _media) = server
            .raw(get_request_accept(
                &format!("/api/v1/media/{media_id}"),
                &token,
                "gzip",
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert!(
            headers.get(CONTENT_ENCODING).is_none(),
            "media must not be compressed"
        );

        // The plaintext upload is re-encoded, so its exact bytes are gone, but
        // the generated file must still exist next to the media.
        let paths = UserPaths::new(&server.state.config.data_dir, &user.username).expect("paths");
        assert!(paths
            .media_thumbnail_file(&media_id)
            .expect("thumb path")
            .exists());
    }

    #[tokio::test]
    async fn encrypted_thumbnail_file_is_encrypted_at_rest() {
        let server = TestServer::new().await;
        let (token, _user, key) = register_encrypted(&server, "quinn").await;
        let (status, _body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/unlock",
                &json!({"dek_b64": crypto::b64_encode(key.as_bytes())}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);

        let png = tiny_png();
        let (status, body) = server
            .json(upload_request("/api/v1/media", &token, &png, false))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        assert_eq!(body["media"]["thumbnail_available"], true);
        let media_id = body["media"]["id"].as_str().expect("media id").to_owned();

        let paths = UserPaths::new(&server.state.config.data_dir, "quinn").expect("paths");
        let on_disk = std::fs::read(paths.media_thumbnail_file(&media_id).expect("thumb path"))
            .expect("thumbnail file");
        assert!(on_disk.starts_with(crypto::MEDIA_MAGIC));
        assert!(!on_disk
            .windows(b"\x89PNG".len())
            .any(|window| window == b"\x89PNG"));
        assert!(!on_disk
            .windows(png.len())
            .any(|window| window == png.as_slice()));

        let (status, headers, thumbnail) = server
            .raw(get_request(
                &format!("/api/v1/media/{media_id}/thumbnail"),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(headers[CONTENT_TYPE], "image/jpeg");
        assert!(thumbnail.starts_with(&[0xff, 0xd8, 0xff]));
    }

    #[tokio::test]
    async fn non_image_uploads_have_no_thumbnail() {
        let server = TestServer::new().await;
        let (token, _user) = register_plain(&server, "rita").await;

        for (mime_type, bytes) in [
            ("application/pdf", b"%PDF-1.4 not an image".as_slice()),
            (
                "image/svg+xml",
                b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>".as_slice(),
            ),
        ] {
            let (status, body) = server
                .json(upload_request_mime(
                    "/api/v1/media",
                    &token,
                    bytes,
                    mime_type,
                    false,
                ))
                .await;
            assert_eq!(status, StatusCode::CREATED, "{body}");
            assert_eq!(body["media"]["thumbnail_available"], false);
            let media_id = body["media"]["id"].as_str().expect("media id").to_owned();

            let (status, body) = server
                .json(get_request(
                    &format!("/api/v1/media/{media_id}/thumbnail"),
                    &token,
                ))
                .await;
            assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
        }
    }

    #[tokio::test]
    async fn json_responses_are_compressed_when_requested() {
        let server = TestServer::new().await;
        let (token, _user) = register_plain(&server, "sam").await;

        let (status, headers, _body) = server
            .raw(get_request_accept("/api/v1/bootstrap", &token, "gzip"))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(headers[CONTENT_ENCODING], "gzip");
    }
}
