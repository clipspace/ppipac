//! Public `/api/v1` routes and the internal bridge protocol.
//!
//! Every public route except `health`, `register`, `login`, and the WebSocket
//! handshake requires a bearer session token. `/internal/*` is authenticated
//! with the shared bridge token and must never be exposed by a reverse proxy.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Instant;

use axum::body::Body;
use axum::extract::multipart::Multipart;
use axum::extract::Extension;
use axum::extract::{DefaultBodyLimit, FromRequestParts, Path, Query, Request, State};
use axum::http::header::{AUTHORIZATION, CACHE_CONTROL, CONTENT_DISPOSITION, CONTENT_TYPE, ETAG};
use axum::http::request::Parts;
use axum::http::{HeaderValue, Method, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, patch, post, put};
use axum::{Json, Router};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine as _;
use chrono::{DateTime, SecondsFormat, Utc};
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::Sha256;
use subtle::ConstantTimeEq;
use tokio::sync::Mutex as AsyncMutex;
use tower_http::compression::CompressionLayer;
use tower_http::cors::{AllowOrigin, CorsLayer};
use tower_http::trace::TraceLayer;
use uuid::Uuid;

use crate::auth::{self, ValidSession};
use crate::bridge::{
    AccountLoginCaptcha, AccountLoginQrStartRequest, AccountLoginStartRequest,
    AccountLoginVerifyRequest, AccountSendRequest, AccountStartRequest, BridgeGroupMetadata,
    BridgeMedia, BridgeStatus, SendMessageRequest,
};
use crate::crypto;
use crate::db::{BridgeAccountUpdate, NewReminder, NewScheduled};
use crate::engine::ActionServices;
use crate::error::AppError;
use crate::mentions::{mention_token, replace_at_token, MentionRef};
use crate::models::{
    now, AccountStatus, BridgeAccount, Capabilities, Chat, ChatKind, ChatMediaFilter,
    ChatMediaPage, ChatParticipant, ChatWithLastMessage, Contact, DeliveryStatus, Direction,
    InstanceSettings, Media, MediaKind, MediaRef, Message, MessageKind, MessageRead, NewChat,
    NewContact, NewMedia, NewMessage, NewPoll, Poll, PollOption, PollTotal, PollVoter, Reminder,
    ScheduledMessage, ScheduledStatus, Source, StorageMode, User, UserRole, Vault,
    WhatsAppConnectionState, WhatsAppStatus,
};
use crate::rules::{self, ActionSet, ConditionSet, Rule, RuleDraft, RulePatch, RuleRun};
use crate::search::{SearchDocument, SearchFilters};
use crate::state::AppState;
use crate::storage::{atomic_write_private, UserPaths, UserStorage};
use crate::ws;

const DEFAULT_BODY_LIMIT: usize = 2 * 1024 * 1024;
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
        .route("/media", post(upload_media).get(list_gallery_media))
        .route("/media/{id}", get(download_media))
        .route("/media/{id}/thumbnail", get(media_thumbnail))
        .layer(DefaultBodyLimit::max(max_upload));

    let public = Router::new()
        .route("/health", get(health))
        .route(
            "/notify/avatar/{user_id}/{chat_id}/{token}",
            get(notify_chat_avatar),
        )
        .route(
            "/notify/sender/{user_id}/{chat_id}/{sender}/{token}",
            get(notify_sender_avatar),
        )
        .route(
            "/notify/media/{user_id}/{media_id}/{token}",
            get(notify_message_picture),
        )
        .route("/ws", get(ws::handler))
        .merge(media_routes)
        .route("/instance", get(get_instance).patch(patch_instance))
        .route("/setup", post(setup_instance))
        .route("/auth/register", post(register))
        .route("/auth/username", post(check_username))
        .route("/auth/login", post(login))
        .route("/auth/unlock", post(unlock))
        .route("/auth/vault", put(replace_vault))
        .route("/auth/lock", post(lock))
        .route("/auth/logout", post(logout))
        .route("/auth/session", get(session))
        .route(
            "/preferences",
            get(get_preferences).patch(patch_preferences),
        )
        .route("/bootstrap", get(bootstrap))
        .route("/sync", get(sync))
        .route("/sources", get(list_sources))
        .route("/link-preview", get(crate::link_preview::link_preview))
        .route(
            "/link-preview/image",
            get(crate::link_preview::link_preview_image),
        )
        .route("/accounts", get(list_accounts).post(create_account))
        .route(
            "/accounts/{id}",
            get(get_account).patch(patch_account).delete(delete_account),
        )
        .route("/accounts/{id}/start", post(start_account))
        .route("/accounts/{id}/stop", post(stop_account))
        .route("/accounts/{id}/login/start", post(account_login_start))
        .route("/accounts/{id}/login/verify", post(account_login_verify))
        .route(
            "/accounts/{id}/login/qr",
            post(account_login_qr_start).get(account_login_qr_status),
        )
        .route("/accounts/{id}/logout", post(logout_account))
        .route("/accounts/{id}/instagram/feed", get(instagram_feed))
        .route("/accounts/{id}/instagram/reels", get(instagram_reels))
        .route("/chats", get(list_chats))
        .route("/chats/direct", post(open_direct_chat))
        .route(
            "/chats/direct/from-message",
            post(open_direct_chat_from_message),
        )
        .route("/chats/read", post(mark_all_chats_read))
        .route("/assistant/chat", post(open_assistant_chat))
        .route("/chats/{id}", get(get_chat).patch(patch_chat))
        .route("/chats/{id}/avatar", get(chat_avatar))
        .route("/chats/{id}/senders/{sender}/avatar", get(sender_avatar))
        .route(
            "/chats/{id}/messages",
            get(list_messages).post(send_message),
        )
        .route("/chats/{id}/media", get(list_chat_media))
        .route("/chats/{id}/read", post(read_chat))
        .route("/chats/{id}/typing", post(chat_typing))
        .route("/chats/{id}/polls", post(create_chat_poll))
        .route("/chats/{id}/participants", get(list_chat_participants))
        .route("/chats/{id}/group", get(get_chat_group))
        .route("/chats/{id}/group/subject", post(update_chat_group_subject))
        .route(
            "/chats/{id}/group/description",
            post(update_chat_group_description),
        )
        .route(
            "/chats/{id}/group/participants",
            post(update_chat_group_participants),
        )
        .route(
            "/chats/{id}/group/settings",
            post(update_chat_group_settings),
        )
        .route("/chats/{id}/group/leave", post(leave_chat_group))
        .route("/chats/{id}/leave", post(leave_chat))
        .route("/chats/{id}/export", get(export_chat))
        .route("/export", get(export_account))
        .route(
            "/chats/{id}/snooze",
            post(snooze_chat).delete(unsnooze_chat),
        )
        .route("/search", get(search_messages))
        .route(
            "/push/tokens",
            post(register_push_token).delete(unregister_push_token),
        )
        .route("/push/tokens/unregister", post(unregister_push_token))
        .route("/rules", get(list_rules).post(create_rule))
        .route("/rules/preview", post(preview_rules))
        .route("/rules/reorder", post(reorder_rules))
        .route(
            "/rules/{id}",
            get(get_rule).patch(patch_rule).delete(delete_rule),
        )
        .route("/rules/{id}/enable", post(enable_rule))
        .route("/rules/{id}/runs", get(list_rule_runs))
        .route(
            "/scheduled",
            get(list_scheduled_messages).post(create_scheduled_message),
        )
        .route(
            "/scheduled/{id}",
            patch(reschedule_scheduled_message).delete(cancel_scheduled_message),
        )
        .route("/scheduled/{id}/retry", post(retry_scheduled_message))
        .route("/reminders", get(list_reminders))
        .route(
            "/reminders/{id}",
            patch(update_reminder).delete(delete_reminder),
        )
        .route("/messages/{id}/remind", post(create_message_reminder))
        .route(
            "/messages/{id}",
            axum::routing::patch(edit_message).delete(delete_message),
        )
        .route("/messages/{id}/reveal", post(reveal_message))
        .route("/messages/{id}/context", get(message_context))
        .route("/messages/{id}/viewed", post(mark_viewed))
        .route("/messages/{id}/star", post(star_message))
        .route("/messages/starred", get(list_saved_messages))
        .route("/messages/{id}/react", post(react_message))
        .route("/messages/{id}/forward", post(forward_message))
        .route("/messages/{id}/transcript", get(message_transcript))
        .route("/messages/{id}/poll", get(get_message_poll))
        .route("/messages/{id}/vote", post(vote_message))
        .route("/messages/{id}/poll/close", post(close_message_poll))
        .route("/whatsapp/session", post(start_whatsapp))
        .route("/whatsapp/status", get(whatsapp_status))
        .route("/whatsapp/stop", post(stop_whatsapp))
        .route("/whatsapp/logout", post(logout_whatsapp))
        .route("/whatsapp/contacts", get(whatsapp_contacts));

    let bridge_internal = Router::new()
        .route("/bridge/events", post(bridge_events))
        .route(
            "/users/{user_id}/whatsapp/creds",
            get(get_creds).put(put_creds).delete(delete_creds),
        )
        .route("/users/{user_id}/media", post(internal_upload_media))
        .route(
            "/users/{user_id}/media/missing",
            get(internal_missing_media),
        )
        .route("/users/{user_id}/media/{media_id}", get(internal_get_media))
        .route(
            "/accounts/{account_id}/media",
            post(internal_account_upload_media),
        )
        .route(
            "/accounts/{account_id}/media/{media_id}",
            get(internal_account_get_media),
        )
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            require_bridge_token,
        ))
        .layer(DefaultBodyLimit::max(
            state.config.internal_max_upload_bytes,
        ));

    // Local agents post questions into Jachym's inbox with their own token, so
    // this route must not sit behind the bridge token.
    let agent_internal = Router::new()
        .route("/agent/notify", post(agent_notify))
        .layer(Extension(Arc::new(AgentNotifyState::default())))
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            require_agent_token,
        ));

    let internal = bridge_internal.merge(agent_internal);

    Router::new()
        .nest("/api/v1", public)
        .nest("/internal", internal)
        .layer(DefaultBodyLimit::max(DEFAULT_BODY_LIMIT))
        .layer(CompressionLayer::new())
        .layer(
            TraceLayer::new_for_http().make_span_with(|request: &Request| {
                // Never log the query string: the WS handshake carries ?token=.
                tracing::info_span!(
                    "http",
                    method = %request.method(),
                    path = %request.uri().path()
                )
            }),
        )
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
    /// True when a poll created here goes to the network as a native poll.
    /// Computed from the same capability resolution as the poll endpoints, so
    /// a client never has to guess from `account_id`.
    native_polls: bool,
}

impl ChatDto {
    fn new(chat: Chat, last_message: Option<&Message>, native_polls: bool) -> Self {
        // Clients only get one boolean to render the mute button with, so it
        // has to be the mute the user experiences: ppipac's flag OR a network
        // mute that has not expired yet. `muted_until` is exposed alongside so
        // a client can tell the two apart.
        let mut chat = chat;
        chat.muted = chat.is_muted();
        // `local` is the wire label for server-local rooms. New local rows carry
        // Source::Local; legacy rows stored as legacy WhatsApp with no account and
        // no remote id still map to `local`.
        let source = if chat.account_id.is_none()
            && chat
                .remote_id
                .as_deref()
                .is_none_or(|remote| remote.starts_with(crate::local::LOCAL_PREFIX))
            && matches!(chat.source, Source::Local | Source::Whatsapp)
        {
            "local"
        } else {
            chat.source.as_str()
        };
        Self {
            chat,
            source,
            last_message_preview: last_message.and_then(message_preview),
            native_polls,
        }
    }
}

fn message_preview(message: &Message) -> Option<String> {
    if message.deleted {
        return Some("Message deleted".to_owned());
    }
    // A view-once preview must never expose its caption or read like an
    // ordinary photo; the inbox entry is only a type label.
    if message.view_once {
        return Some(match message.kind {
            MessageKind::Image => "View-once photo".to_owned(),
            MessageKind::Video => "View-once video".to_owned(),
            MessageKind::Audio | MessageKind::Voice => "View-once audio".to_owned(),
            _ => "View-once media".to_owned(),
        });
    }
    if message.kind == MessageKind::Poll {
        return Some(match message.poll.as_ref() {
            Some(poll) if !poll.question.trim().is_empty() => {
                format!("Poll: {}", poll.question.trim())
            }
            _ => "Poll".to_owned(),
        });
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
        MessageKind::Voice => Some("Voice message".to_owned()),
        MessageKind::Call => Some("Call".to_owned()),
        MessageKind::Poll => Some("Poll".to_owned()),
        MessageKind::Text | MessageKind::System => None,
    }
}

/// Whether a poll created in this chat is sent to the network. Reuses the same
/// capability resolution as the poll endpoints instead of re-deriving it from
/// `account_id`.
async fn chat_native_polls(state: &AppState, user_id: Uuid, chat: &Chat) -> Result<bool, AppError> {
    let (source, account, capabilities) = chat_capabilities(state, user_id, chat).await?;
    if !capabilities.native_polls {
        return Ok(false);
    }
    if account.is_some() {
        return Ok(true);
    }
    // Legacy WhatsApp chats have no account row; their sends go through the
    // user's bridge session, so trust it only while it is connected.
    Ok(source == Source::Whatsapp
        && current_whatsapp_status(state, user_id).await?.state
            == WhatsAppConnectionState::Connected)
}

async fn chat_dto(
    state: &AppState,
    user_id: Uuid,
    storage: &UserStorage,
    chat: Chat,
) -> Result<ChatDto, AppError> {
    let last_message = storage.last_message(chat.id).await?;
    let native_polls = chat_native_polls(state, user_id, &chat).await?;
    Ok(ChatDto::new(chat, last_message.as_ref(), native_polls))
}

async fn load_chat(storage: &UserStorage, id: Uuid) -> Result<Chat, AppError> {
    storage
        .get_chat(id)
        .await?
        .ok_or_else(|| AppError::not_found("chat not found"))
}

/// Members of a chat, including the two sides of a direct chat.
///
/// Group and channel member lists come from the bridge's `chat_participants`
/// table. Direct chats never populate that table: a local 1:1 room carries the
/// two account UUIDs in its `ppipac:dm:` remote id, while a bridged direct chat
/// carries the peer's network id. Both sides are returned in the same
/// [`ChatParticipant`] shape so `@` mentions work in 1:1 chats too. The order
/// is deterministic, and nobody is an admin in a direct chat.
async fn chat_participants_for(
    state: &Arc<AppState>,
    viewer: &User,
    storage: &UserStorage,
    chat: &Chat,
) -> Result<Vec<ChatParticipant>, AppError> {
    if chat.kind != ChatKind::Direct {
        return storage.list_chat_participants(chat.id).await;
    }
    if let Some((first, second)) = chat
        .remote_id
        .as_deref()
        .and_then(crate::local::dm_participants)
    {
        let mut participants = Vec::with_capacity(2);
        for id in [first, second] {
            let user = if id == viewer.id {
                Some(viewer.clone())
            } else {
                state.db.find_user_by_id(id).await?
            };
            let Some(user) = user else {
                continue;
            };
            let (contact_name, phone_number) = storage
                .direct_participant_identity(chat.id, &user.id.to_string(), chat.account_id)
                .await?;
            let name = if user.id == viewer.id {
                Some(user.username.clone())
            } else {
                contact_name.or(Some(user.username))
            };
            participants.push(ChatParticipant {
                id: user.id.to_string(),
                name,
                phone_number,
                admin: None,
            });
        }
        participants.sort_by(|left, right| left.id.cmp(&right.id));
        return Ok(participants);
    }
    let Some(remote_id) = chat.remote_id.as_deref() else {
        // A legacy direct row without a remote id has no counterpart to name.
        return storage.list_chat_participants(chat.id).await;
    };
    let (contact_name, phone_number) = storage
        .direct_participant_identity(chat.id, remote_id, chat.account_id)
        .await?;
    let peer_name = contact_name
        .or_else(|| {
            let title = chat.title.trim();
            (!title.is_empty() && title != remote_id).then(|| title.to_owned())
        })
        .or_else(|| {
            let user = remote_id.split(['@', ':']).next().unwrap_or("").trim();
            (!user.is_empty()).then(|| user.to_owned())
        });
    let mut participants = vec![
        ChatParticipant {
            id: viewer.id.to_string(),
            name: Some(viewer.username.clone()),
            phone_number: None,
            admin: None,
        },
        ChatParticipant {
            id: remote_id.to_owned(),
            name: peer_name,
            phone_number,
            admin: None,
        },
    ];
    participants.sort_by(|left, right| left.id.cmp(&right.id));
    Ok(participants)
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

/// Reusable by the scheduler, which lives outside this module.
pub(crate) fn broadcast_message_event(
    state: &AppState,
    user_id: Uuid,
    event: &str,
    message: &Message,
) {
    broadcast_message(state, user_id, event, message);
}

async fn broadcast_chat(
    state: &AppState,
    storage: &UserStorage,
    user_id: Uuid,
    chat: Chat,
) -> Result<ChatDto, AppError> {
    let dto = chat_dto(state, user_id, storage, chat).await?;
    state.ws.broadcast(
        user_id,
        json!({"type": "chat.updated", "data": {"chat": &dto}}),
    );
    Ok(dto)
}

/// Scheduler-facing wrapper: broadcasts the same `chat.updated` payload as the
/// HTTP handlers without exposing `ChatDto` outside this module.
pub(crate) async fn broadcast_chat_update(
    state: &AppState,
    storage: &UserStorage,
    user_id: Uuid,
    chat: Chat,
) -> Result<(), AppError> {
    broadcast_chat(state, storage, user_id, chat).await?;
    Ok(())
}

fn broadcast_account(state: &AppState, user_id: Uuid, account: &BridgeAccount) {
    state.ws.broadcast(
        user_id,
        json!({"type": "account.updated", "data": {"account": account}}),
    );
}

fn broadcast_poll(state: &AppState, user_id: Uuid, message: &Message, poll: &Poll) {
    state.ws.broadcast(
        user_id,
        json!({
            "type": "poll.updated",
            "data": {
                "message_id": message.id,
                "chat_id": message.chat_id,
                "poll": poll,
            }
        }),
    );
}

/// Resolve the capabilities that apply to a chat. Account-backed chats use the
/// account's stored snapshot; legacy chats fall back to the static source matrix,
/// except when exactly one connected account of the same source exists: that
/// account is unambiguous, so it is used instead of guessing (this is what makes
/// native polls possible in a legacy WhatsApp chat).
pub(crate) async fn chat_capabilities(
    state: &AppState,
    user_id: Uuid,
    chat: &Chat,
) -> Result<(Source, Option<BridgeAccount>, Capabilities), AppError> {
    if crate::local::is_local_chat(chat) {
        // Local rooms store text copies only. Enforce the same matrix clients
        // render so an API call cannot attach media or start a poll that would
        // never reach the other accounts. A 1:1 room additionally fans out read
        // receipts into the two participants' own copies.
        let capabilities = match chat
            .remote_id
            .as_deref()
            .and_then(crate::local::dm_participants)
        {
            Some(_) => Capabilities::local_dm(),
            None => Capabilities::TEXT_ONLY,
        };
        return Ok((Source::Local, None, capabilities));
    }
    if let Some(account_id) = chat.account_id {
        let account = state
            .db
            .get_bridge_account(user_id, account_id)
            .await?
            .ok_or_else(|| AppError::account_not_found("chat account not found"))?;
        Ok((account.source, Some(account.clone()), account.capabilities))
    } else {
        // A pre-account chat has no owner. Only a single connected account of
        // the same source can be adopted safely; zero or several stay on the
        // static matrix so a send is never routed to the wrong identity.
        let accounts = state.db.list_bridge_accounts(user_id).await?;
        let mut candidates = accounts.into_iter().filter(|account| {
            account.source == chat.source && account.status == AccountStatus::Connected
        });
        match (candidates.next(), candidates.next()) {
            (Some(account), None) => {
                let capabilities = account.capabilities;
                Ok((account.source, Some(account), capabilities))
            }
            _ => Ok((chat.source, None, chat.source.capabilities())),
        }
    }
}

fn parse_poll_draft(input: &PollCreateInput) -> Result<NewPoll, AppError> {
    let question = input.question.trim();
    if question.is_empty() || question.chars().count() > 500 {
        return Err(AppError::bad_request(
            "poll question must be 1-500 characters",
        ));
    }
    let mut options = Vec::new();
    for option in &input.options {
        let text = option.trim();
        if text.is_empty() || text.chars().count() > 200 {
            return Err(AppError::bad_request(
                "poll options must be 1-200 characters",
            ));
        }
        if options.iter().any(|existing: &String| existing == text) {
            return Err(AppError::bad_request("poll options must be unique"));
        }
        options.push(text.to_owned());
    }
    if !(2..=10).contains(&options.len()) {
        return Err(AppError::bad_request("a poll needs 2-10 options"));
    }
    let expires_at = match input.expires_at.as_deref() {
        Some(value) if !value.trim().is_empty() => {
            let parsed = DateTime::parse_from_rfc3339(value)
                .map_err(|_| AppError::bad_request("invalid poll expires_at"))?
                .with_timezone(&Utc);
            if parsed <= now() {
                return Err(AppError::bad_request(
                    "poll expires_at must be in the future",
                ));
            }
            Some(parsed)
        }
        _ => None,
    };
    Ok(NewPoll {
        question: question.to_owned(),
        options,
        multiple: input.multiple,
        anonymous: input.anonymous,
        expires_at,
    })
}

fn build_poll(draft: NewPoll, native: bool) -> Poll {
    let mut poll = Poll {
        id: Uuid::new_v4(),
        question: draft.question,
        options: draft
            .options
            .into_iter()
            .map(|text| PollOption {
                id: Uuid::new_v4().to_string(),
                text,
            })
            .collect(),
        multiple: draft.multiple,
        anonymous: draft.anonymous,
        expires_at: draft.expires_at,
        closed: false,
        native,
        // A poll created through this instance starts with a complete tally:
        // WhatsApp emits every later ballot to this connected device.
        counts_partial: false,
        votes: Vec::new(),
        voters: Vec::new(),
        totals: Vec::new(),
    };
    poll.recompute_totals();
    poll
}

/// A bridge may report the account's own name. Only adopt it while the stored
/// name is still the source default, so a user rename (`PATCH /accounts/{id}`)
/// is never reverted by the next reconnect.
fn bridge_reported_display_name(account: &BridgeAccount, reported: Option<&str>) -> Option<String> {
    let reported = reported.map(str::trim).filter(|name| !name.is_empty())?;
    let stored = account.display_name.trim();
    let is_default = stored.is_empty() || stored == account.source.label();
    is_default.then(|| reported.to_owned())
}

/// Bridge `remote_account_id` wins. WhatsApp reports a phone number instead;
/// never let it overwrite an account id when a bridge sends both.
fn bridge_reported_remote_id(
    account: &BridgeAccount,
    status: &BridgeStatus,
) -> Option<Option<String>> {
    status
        .remote_account_id
        .clone()
        .or_else(|| {
            if account.source == Source::Whatsapp {
                status.phone_number.clone()
            } else {
                None
            }
        })
        .map(Some)
        // `None` keeps the stored value because updates treat it as "unchanged".
        .or(Some(account.remote_account_id.clone()))
}

async fn refresh_account_status(
    state: &AppState,
    user_id: Uuid,
    account: &BridgeAccount,
    status: &BridgeStatus,
) -> Result<BridgeAccount, AppError> {
    let account_status = AccountStatus::from_bridge_state(&status.state);
    let updated = state
        .db
        .update_bridge_account(
            user_id,
            account.id,
            BridgeAccountUpdate {
                status: Some(account_status),
                last_error: Some(status.last_error.clone()),
                remote_account_id: bridge_reported_remote_id(account, status),
                display_name: bridge_reported_display_name(account, status.display_name.as_deref()),
                capabilities: status.capabilities,
                ..BridgeAccountUpdate::default()
            },
        )
        .await?;
    broadcast_account(state, user_id, &updated);
    Ok(updated)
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

fn bytes_response(media: &Media, bytes: Vec<u8>) -> Response {
    let mut response = Body::from(bytes).into_response();
    let content_type = HeaderValue::from_str(&media.mime_type)
        .unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream"));
    response.headers_mut().insert(CONTENT_TYPE, content_type);
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response.headers_mut().insert(
        "x-content-type-options",
        HeaderValue::from_static("nosniff"),
    );
    response
        .headers_mut()
        .insert("referrer-policy", HeaderValue::from_static("no-referrer"));
    // Only render media types that are safe inline; everything else is a
    // download so the API origin cannot serve HTML/script content.
    let safe_inline = media.mime_type.starts_with("image/")
        || media.mime_type.starts_with("video/")
        || media.mime_type.starts_with("audio/");
    if !safe_inline {
        response.headers_mut().insert(
            "content-disposition",
            HeaderValue::from_static("attachment"),
        );
    }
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

/// Trust domain of a bridge sidecar. Each group gets its own token so a
/// compromised webhook-facing bridge cannot reach WhatsApp credentials.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum BridgeGroup {
    Whatsapp,
    Chat,
    Meta,
}

impl BridgeGroup {
    #[allow(dead_code)]
    fn source(self) -> Source {
        match self {
            Self::Whatsapp => Source::Whatsapp,
            Self::Chat => Source::Telegram,
            Self::Meta => Source::Instagram,
        }
    }
}

const fn bridge_group_for_source(source: Source) -> Option<BridgeGroup> {
    match source {
        Source::Whatsapp => Some(BridgeGroup::Whatsapp),
        Source::Telegram | Source::Discord | Source::Slack | Source::Matrix => {
            Some(BridgeGroup::Chat)
        }
        Source::Instagram | Source::Facebook => Some(BridgeGroup::Meta),
        Source::Local => None,
    }
}

fn bridge_group_for_token(state: &AppState, provided: &str) -> Option<BridgeGroup> {
    if bridge_token_matches(&state.config.bridge_token, provided) {
        Some(BridgeGroup::Whatsapp)
    } else if bridge_token_matches(&state.config.bridge_token_chat, provided) {
        Some(BridgeGroup::Chat)
    } else if bridge_token_matches(&state.config.bridge_token_meta, provided) {
        Some(BridgeGroup::Meta)
    } else {
        None
    }
}

fn require_group(group: BridgeGroup, expected: BridgeGroup) -> Result<(), AppError> {
    if group == expected {
        Ok(())
    } else {
        Err(AppError::forbidden(
            "bridge token is not valid for this resource",
        ))
    }
}

fn require_source_group(group: BridgeGroup, expected: Option<BridgeGroup>) -> Result<(), AppError> {
    if expected == Some(group) {
        Ok(())
    } else {
        Err(AppError::forbidden(
            "bridge token is not valid for this resource",
        ))
    }
}

async fn require_bridge_token(
    State(state): State<Arc<AppState>>,
    mut request: Request,
    next: Next,
) -> Result<Response, AppError> {
    let provided = request
        .headers()
        .get("x-bridge-token")
        .or_else(|| request.headers().get(AUTHORIZATION))
        .and_then(|value| value.to_str().ok())
        .map(|value| value.strip_prefix("Bearer ").unwrap_or(value))
        .unwrap_or_default();
    let group = bridge_group_for_token(&state, provided)
        .ok_or_else(|| AppError::unauthorized("invalid bridge token"))?;
    request.extensions_mut().insert(group);
    Ok(next.run(request).await)
}

/// True when the listener itself can only be reached over loopback.
fn is_loopback_bind(bind_addr: &str) -> bool {
    bind_addr.eq_ignore_ascii_case("localhost")
        || bind_addr
            .parse::<std::net::IpAddr>()
            .is_ok_and(|addr| addr.is_loopback())
}

/// Auth for the local agent-notify CLI.
///
/// The token is separate from every bridge token, and the route is refused
/// from a non-loopback peer whenever the server listens beyond loopback. With
/// a loopback bind the socket already guarantees the peer, which is also why
/// no `ConnectInfo` plumbing is required for the normal deployment.
async fn require_agent_token(
    State(state): State<Arc<AppState>>,
    request: Request,
    next: Next,
) -> Result<Response, AppError> {
    if !is_loopback_bind(&state.config.bind_addr) {
        let peer = request
            .extensions()
            .get::<axum::extract::ConnectInfo<std::net::SocketAddr>>()
            .map(|info| info.0);
        if !peer.is_some_and(|addr| addr.ip().is_loopback()) {
            return Err(AppError::forbidden(
                "agent notify is only reachable from loopback",
            ));
        }
    }
    let provided = request
        .headers()
        .get("x-agent-token")
        .or_else(|| request.headers().get(AUTHORIZATION))
        .and_then(|value| value.to_str().ok())
        .map_or("", |value| value.strip_prefix("Bearer ").unwrap_or(value));
    if !bridge_token_matches(&state.config.agent_token, provided) {
        return Err(AppError::unauthorized("invalid agent token"));
    }
    Ok(next.run(request).await)
}

/// Spam control for the agent notify route, one bucket per target account.
#[derive(Debug, Default)]
struct AgentNotifyState {
    targets: Mutex<HashMap<Uuid, Arc<AsyncMutex<AgentTargetState>>>>,
}

#[derive(Debug)]
struct AgentTargetState {
    tokens: f64,
    last_refill: Option<Instant>,
    /// `sha256(text)` -> `(when, chat id, message id)` for the 10-minute dedupe.
    recent: HashMap<[u8; 32], (Instant, Uuid, Uuid)>,
}

impl Default for AgentTargetState {
    fn default() -> Self {
        Self {
            tokens: AGENT_BURST,
            last_refill: None,
            recent: HashMap::new(),
        }
    }
}

/// Burst of 5, then one more request every 5 seconds.
const AGENT_BURST: f64 = 5.0;
const AGENT_REFILL_SECS: f64 = 5.0;
/// Identical text inside this window is answered with the first delivery.
const AGENT_DEDUPE: std::time::Duration = std::time::Duration::from_secs(600);
const AGENT_MAX_TEXT_CHARS: usize = 10_000;
const AGENT_MAX_KEY_CHARS: usize = 200;

fn take_agent_token(gate: &mut AgentTargetState, at: Instant) -> bool {
    let last = gate.last_refill.unwrap_or(at);
    let elapsed = at.saturating_duration_since(last).as_secs_f64();
    gate.tokens = (gate.tokens + elapsed / AGENT_REFILL_SECS).min(AGENT_BURST);
    gate.last_refill = Some(at);
    if gate.tokens >= 1.0 {
        gate.tokens -= 1.0;
        true
    } else {
        false
    }
}

/// Pick the account an agent notification goes to.
///
/// clip pal is the sender, never a target, so the reserved seat is filtered
/// out before the "only account" default is decided.
async fn resolve_agent_target(state: &AppState, requested: Option<&str>) -> Result<User, AppError> {
    let humans: Vec<User> = state
        .db
        .list_users()
        .await?
        .into_iter()
        .filter(|user| !crate::assistant::is_reserved(&user.username))
        .collect();
    if let Some(requested) = requested.map(str::trim).filter(|name| !name.is_empty()) {
        if crate::assistant::is_reserved(requested) {
            return Err(AppError::bad_request(
                "clip pal cannot be a notification target",
            ));
        }
        return humans
            .into_iter()
            .find(|user| user.username == requested)
            .ok_or_else(|| AppError::not_found("no such user on this instance"));
    }
    match humans.as_slice() {
        [only] => Ok(only.clone()),
        [] => Err(AppError::not_found("no user to notify")),
        _ => Err(AppError::bad_request(
            "user is required when the instance has more than one account",
        )),
    }
}

#[derive(Debug, Deserialize)]
struct AgentNotifyInput {
    /// Target username; may be omitted when exactly one human account exists.
    #[serde(default)]
    user: Option<String>,
    text: String,
    /// Makes a retry return the first delivery instead of posting again.
    #[serde(default)]
    idempotency_key: Option<String>,
}

#[derive(Debug, Serialize)]
struct AgentNotifyResponse {
    /// False when the target's vault was locked and the copy was queued.
    delivered: bool,
    chat_id: Uuid,
    message_id: Uuid,
}

/// `POST /internal/agent/notify`: an agent's question lands in the target's
/// inbox as a DM from clip pal, with the usual push notification.
async fn agent_notify(
    State(state): State<Arc<AppState>>,
    Extension(limits): Extension<Arc<AgentNotifyState>>,
    Json(input): Json<AgentNotifyInput>,
) -> Result<Json<AgentNotifyResponse>, AppError> {
    let text = input.text.trim();
    if text.is_empty() {
        return Err(AppError::bad_request("text cannot be empty"));
    }
    if text.chars().count() > AGENT_MAX_TEXT_CHARS {
        return Err(AppError::bad_request("text is too long"));
    }
    let idempotency_key = input
        .idempotency_key
        .as_deref()
        .map(str::trim)
        .filter(|key| !key.is_empty());
    if idempotency_key.is_some_and(|key| key.chars().count() > AGENT_MAX_KEY_CHARS) {
        return Err(AppError::bad_request("idempotency_key is too long"));
    }

    let target = resolve_agent_target(&state, input.user.as_deref()).await?;
    let assistant = crate::assistant::ensure_user(&state).await?;

    // One lock per target serialises concurrent retries, so two identical
    // requests cannot both pass the dedupe and double-notify.
    let gate = {
        let mut targets = limits.targets.lock().expect("agent notify lock");
        Arc::clone(targets.entry(target.id).or_default())
    };
    let mut gate = gate.lock().await;

    let text_hash = crypto::sha256(text.as_bytes());
    let at = Instant::now();
    gate.recent
        .retain(|_, (when, _, _)| at.duration_since(*when) < AGENT_DEDUPE);
    if let Some((_, chat_id, message_id)) = gate.recent.get(&text_hash) {
        return Ok(Json(AgentNotifyResponse {
            delivered: true,
            chat_id: *chat_id,
            message_id: *message_id,
        }));
    }
    if !take_agent_token(&mut gate, at) {
        return Err(AppError::too_many_requests(
            "agent notify is rate limited; retry in a few seconds",
        ));
    }

    let chat = crate::local::ensure_dm(&state, &assistant, &target, &target.username).await?;
    let storage = state.storage_for(&assistant).await?;
    let remote_id = idempotency_key.map(|key| format!("ppipac:agent:{key}"));
    if let Some(remote_id) = remote_id.as_deref() {
        if let Some(existing) = storage
            .find_message_by_remote_id(chat.id, remote_id)
            .await?
        {
            gate.recent.insert(text_hash, (at, chat.id, existing.id));
            return Ok(Json(AgentNotifyResponse {
                delivered: true,
                chat_id: chat.id,
                message_id: existing.id,
            }));
        }
    }

    let message = storage
        .insert_message(NewMessage {
            id: None,
            chat_id: chat.id,
            remote_id,
            sender_id: Some(assistant.id.to_string()),
            sender_name: Some(crate::assistant::TITLE.to_owned()),
            sender_avatar: None,
            direction: Direction::Outgoing,
            kind: MessageKind::Text,
            text: Some(text.to_owned()),
            media_id: None,
            timestamp: now(),
            view_once: false,
            reply_to: None,
            status: DeliveryStatus::Sent,
            raw_metadata: None,
            poll: None,
            thread_id: None,
            source: Source::Local,
            account_id: None,
        })
        .await?;

    let delivered = state.storage_for(&target).await.is_ok();
    if let Err(error) = crate::local::deliver_local_message_as(
        &state,
        &assistant,
        crate::assistant::TITLE,
        &chat,
        &message,
    )
    .await
    {
        tracing::debug!(
            code = error.code(),
            "could not fan out an agent notification"
        );
    }
    gate.recent.insert(text_hash, (at, chat.id, message.id));
    Ok(Json(AgentNotifyResponse {
        delivered,
        chat_id: chat.id,
        message_id: message.id,
    }))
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

async fn check_username(
    State(state): State<Arc<AppState>>,
    Json(input): Json<auth::UsernameCheckInput>,
) -> Result<Json<auth::UsernameCheckResponse>, AppError> {
    Ok(Json(state.auth.check_username(input).await?))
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

/// Read one boolean preference for an enforcement point. A failed read falls
/// back to the default instead of failing the request, so a settings-table
/// problem can never block sending or reading.
async fn preference_flag(state: &AppState, user_id: Uuid, key: &str, fallback: bool) -> bool {
    match state.db.user_preferences(user_id).await {
        Ok(stored) => crate::prefs::resolve(&stored)
            .get(key)
            .and_then(Value::as_bool)
            .unwrap_or(fallback),
        Err(error) => {
            tracing::debug!(code = error.code(), "preference read failed");
            fallback
        }
    }
}

#[derive(Debug, Deserialize)]
pub(crate) struct PushTokenRequest {
    token: String,
    #[serde(default)]
    platform: String,
}

/// Register this phone's FCM token for the signed-in account. Tokens live in
/// the global database, so the server can notify even while the vault is locked.
async fn register_push_token(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Json(request): Json<PushTokenRequest>,
) -> Result<Json<Value>, AppError> {
    if state.fcm.is_none() {
        return Err(AppError::bad_request("push is not configured"));
    }
    state
        .db
        .register_push_token(session.user.id, &request.token, &request.platform)
        .await?;
    Ok(Json(json!({"ok": true})))
}

/// Remove a token on sign-out so a shared phone stops receiving notifications.
async fn unregister_push_token(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Json(request): Json<PushTokenRequest>,
) -> Result<Json<Value>, AppError> {
    state
        .db
        .remove_push_token(session.user.id, &request.token)
        .await?;
    Ok(Json(json!({"ok": true})))
}

/// What the shade says for a message that carries no text.
fn media_body(kind: MediaKind) -> &'static str {
    match kind {
        MediaKind::Image => "Photo",
        MediaKind::Sticker => "Sticker",
        MediaKind::Audio => "Voice message",
        MediaKind::Video => "Video",
        MediaKind::Document => "Document",
    }
}

/// The message line on its own, without the `Sender: ` prefix: what a
/// `MessagingStyle` bubble shows under the sender's name.
fn notification_content(kind: MessageKind, text: Option<&str>, media: Option<&MediaRef>) -> String {
    // A poll notification reads like WhatsApp's "sent a poll": never put the
    // question, options or votes into the shade.
    if kind == MessageKind::Poll {
        return "sent a poll".to_owned();
    }
    // A view-once photo must not put its caption or "Photo" into the shade;
    // the banner only says that there is something to open.
    if media.is_some_and(|media| media.view_once) {
        return "Tap to view once".to_owned();
    }
    if let Some(value) = text.filter(|value| !value.trim().is_empty()) {
        // A mention whose name was not known at ingest must never reach the
        // shade as a fifteen-digit wall.
        let readable = crate::mentions::shorten_unresolved(value);
        crate::notify::preview(Some(&readable))
    } else if let Some(media) = media {
        media_body(media.kind).to_owned()
    } else {
        "New message".to_owned()
    }
}

/// Title/body shared by live and locked-vault notifications.
///
/// Beeper-shaped: the conversation name is the title and the sender lives in
/// the body, so a group name is never printed twice and a direct chat (whose
/// title is already the sender) is not prefixed with its own name — except a
/// poll, which always reads like WhatsApp's `Kubík: sent a poll`.
fn notification_text(
    chat_title: &str,
    sender_name: Option<&str>,
    kind: MessageKind,
    text: Option<&str>,
    media: Option<&MediaRef>,
) -> (String, String) {
    let sender = sender_name.map(str::trim).filter(|name| !name.is_empty());
    let conversation = chat_title.trim();
    let title = if conversation.is_empty() {
        sender.unwrap_or("ppipac").to_owned()
    } else {
        conversation.to_owned()
    };
    let content = notification_content(kind, text, media);
    let body = match sender {
        Some(name) if kind == MessageKind::Poll || !name.eq_ignore_ascii_case(&title) => {
            format!("{name}: {content}")
        }
        _ => content,
    };
    (title, body)
}

/// A conversation whose icon belongs to the chat, not to one sender: a group
/// (or a channel) never shows a member's face as the conversation icon.
fn is_group_kind(kind: ChatKind) -> bool {
    matches!(kind, ChatKind::Group | ChatKind::Channel)
}

/// Sources whose bridge can serve a participant photo through the signed
/// notification sender route.
fn supports_sender_avatar_notifications(chat: &Chat) -> bool {
    matches!(chat.source, Source::Whatsapp | Source::Instagram)
}

/// Decide whether this account wants a push for an inbound message, then hand
/// it to the relay without blocking message ingestion.
pub(crate) async fn notify_incoming(
    state: &AppState,
    user: &User,
    chat_id: Uuid,
    message: &Message,
    chat_title: &str,
    sender_name: Option<&str>,
) {
    // Muted chats stay silent, and this happens before either transport is
    // touched so ntfy and FCM are suppressed together. `notifications.mode` is
    // a separate account-wide switch and is still honoured in `deliver_push`.
    // Fail closed: if the mute state cannot be read (locked vault, storage
    // error, missing chat), missing a notification is safer than leaking a
    // muted chat's message.
    let storage = match state.storage_for(user).await {
        Ok(storage) => storage,
        Err(error) => {
            tracing::debug!(
                code = error.code(),
                "could not open storage to check mute; notification suppressed"
            );
            return;
        }
    };
    let chat: Option<Chat> = match storage.get_chat(chat_id).await {
        Ok(Some(found)) if found.is_muted() => {
            tracing::debug!(%chat_id, "muted chat: notification suppressed");
            return;
        }
        Ok(Some(found)) => Some(found),
        Ok(None) => {
            tracing::debug!(%chat_id, "chat missing to check mute; notification suppressed");
            return;
        }
        Err(error) => {
            tracing::debug!(
                code = error.code(),
                %chat_id,
                "could not read chat to check mute; notification suppressed"
            );
            return;
        }
    };
    // The saved address-book name from WhatsApp's contact sync reads better
    // than the push name stored on the message ("Kubík" vs "Jakub Sixta").
    // Fall back to the message's own sender name when no contact matches.
    let saved_sender = match (&chat, message.sender_id.as_str()) {
        (Some(chat), sender) if !sender.trim().is_empty() => storage
            .notification_sender_name(chat.id, sender, chat.account_id)
            .await
            .unwrap_or_else(|error| {
                tracing::debug!(code = error.code(), "could not look up a contact name");
                None
            }),
        _ => None,
    };
    let sender_name = saved_sender.as_deref().or(sender_name);
    let is_poll = message.kind == MessageKind::Poll;
    let text = message.text.as_deref();
    let media = message.media.as_ref();
    let (title, body) = notification_text(chat_title, sender_name, message.kind, text, media);
    let content = notification_content(message.kind, text, media);
    // Polls never mention anyone; don't let a question containing `@name`
    // bypass the mentions-only notification filter or carry its text along.
    let mention_text = if is_poll { None } else { text };
    let avatar = notification_avatar_url(state, user, chat_id);
    let picture = if message.view_once {
        None
    } else {
        media.and_then(|media| notification_picture_url(state, user, media))
    };
    // Only a WhatsApp chat has a bridge that can answer for a participant's
    // photo; a ppipac-to-ppipac sender id is a local UUID with no image route.
    // Instagram user sessions report per-sender photos too.
    let sender_avatar = match (&chat, message.sender_id.as_str()) {
        (Some(chat), sender)
            if supports_sender_avatar_notifications(chat) && !sender.is_empty() =>
        {
            notification_sender_avatar_url(state, user, chat_id, sender)
        }
        _ => None,
    };
    // A group's conversation icon is the group's, never one member's face.
    let is_group = chat.as_ref().map(|chat| is_group_kind(chat.kind));
    let source = chat.as_ref().map(|chat| chat.source.as_str().to_owned());
    let unread = chat
        .as_ref()
        .map(|chat| chat.unread_count)
        .filter(|count| *count > 0);
    deliver_push(
        state,
        user,
        Some(chat_id),
        Some(message.id),
        title,
        body,
        mention_text,
        avatar,
        picture,
        BannerMeta {
            text: Some(content),
            sender_name: sender_name.map(str::to_owned),
            sender_id: Some(message.sender_id.clone()),
            kind: Some(message.kind.as_str().to_owned()),
            timestamp: Some(message.timestamp.timestamp_millis().to_string()),
            sender_avatar,
            is_group,
            source,
            unread,
        },
    )
    .await;
}

/// Wake the phone for a local copy that has to wait for a locked vault.
///
/// Mirrors [`queue_locked_event`]: the text is readable in the envelope, but
/// no chat or message ids are sent because the signed routes resolve through
/// storage that is not open. The queued copy is replayed with notifications
/// off after unlock, so this is the only banner for it.
pub(crate) async fn notify_locked_local(
    state: &AppState,
    user: &User,
    pending: &crate::local::PendingLocal,
) {
    let (title, body) = locked_local_notification(pending);
    let content = notification_content(pending.kind, pending.text.as_deref(), None);
    deliver_push(
        state,
        user,
        None,
        None,
        title,
        body,
        if pending.kind == MessageKind::Poll {
            None
        } else {
            pending.text.as_deref()
        },
        None,
        None,
        BannerMeta {
            text: Some(content),
            sender_name: Some(pending.sender_name.clone()),
            sender_id: Some(pending.sender_id.to_string()),
            kind: Some(pending.kind.as_str().to_owned()),
            timestamp: Some(pending.timestamp.timestamp_millis().to_string()),
            sender_avatar: None,
            is_group: None,
            source: Some(Source::Local.as_str().to_owned()),
            unread: None,
        },
    )
    .await;
}

/// Title/body selection for [`notify_locked_local`], split out so it can be
/// tested without a push transport.
fn locked_local_notification(pending: &crate::local::PendingLocal) -> (String, String) {
    notification_text(
        &pending.chat_title,
        Some(&pending.sender_name),
        pending.kind,
        pending.text.as_deref(),
        None,
    )
}

/// A message that arrived while the vault was locked: park it for replay and
/// wake the phone now, because the text is still readable in the envelope.
async fn queue_locked_event(
    state: &AppState,
    user: &User,
    envelope: BridgeEventEnvelope,
    context: EventContext,
    scope_key: &str,
) -> Result<Json<Value>, AppError> {
    if envelope.kind != "message" {
        // Edits, receipts, typing and presence only make sense against stored
        // data; queueing them would just replay stale state later.
        tracing::debug!(kind = %envelope.kind, "bridge event dropped while the vault is locked");
        return Ok(Json(json!({"ok": true, "dropped": "locked"})));
    }
    let data = envelope.data.clone();
    let event: MessageEvent = parse_event_data::<MessageEvent>(envelope.data, "message")?;
    if event.message.historical {
        return Ok(Json(json!({"ok": true, "dropped": "historical"})));
    }
    let chat_title = event.chat.title.clone();
    let sender_name = event.message.sender_name.clone();
    let text = event.message.text.clone();
    let media = event.message.media.clone();
    let incoming = event.message.direction == Direction::Incoming;
    let source_name = context.source.as_str().to_owned();
    let timestamp_ms = envelope
        .timestamp
        .as_deref()
        .map_or_else(now, parse_timestamp)
        .timestamp_millis();
    let queued = state
        .local
        .push_bridge(
            user.id,
            crate::local::PendingBridgeMessage {
                data,
                source: context.source,
                account_id: context.account_id,
                timestamp_ms,
            },
        )
        .await;
    if !queued {
        // The queue refused this event (it is older than everything already
        // waiting). Nothing holds it, so it must not be recorded as applied:
        // answer retryable and let the bridge deliver it after the unlock.
        tracing::warn!(
            user_id = %user.id,
            event_id = %envelope.event_id,
            %timestamp_ms,
            "locked-vault queue refused a bridge message; not marking it delivered"
        );
        return Err(AppError::retry_later(
            "the locked-vault queue is full and this event is older than the queued ones",
        ));
    }
    if incoming {
        // Honest limitation: while the vault is locked the chat table is
        // inaccessible, so this path cannot check the mute and will still wake
        // the phone for a muted chat. The queued copy is replayed with
        // `notify` off after unlock, so nothing double-notifies.
        let (title, body) = notification_text(
            &chat_title,
            sender_name.as_deref(),
            event.message.kind,
            text.as_deref(),
            media.as_ref(),
        );
        let content = notification_content(event.message.kind, text.as_deref(), media.as_ref());
        // No chat or message ids while the vault is locked, and no picture:
        // the signed media route resolves through storage that is not open.
        deliver_push(
            state,
            user,
            None,
            None,
            title,
            body,
            if event.message.kind == MessageKind::Poll {
                None
            } else {
                text.as_deref()
            },
            None,
            None,
            BannerMeta {
                text: Some(content),
                sender_name,
                sender_id: event.message.sender_remote_id.clone(),
                kind: Some(event.message.kind.as_str().to_owned()),
                timestamp: Some(timestamp_ms.to_string()),
                sender_avatar: None,
                is_group: None,
                source: Some(source_name),
                unread: None,
            },
        )
        .await;
    }
    // Only a queued event is recorded as applied. A refused one returned above,
    // so a bridge retry of a message we did not keep is not answered
    // `duplicate` and can still be stored after the unlock.
    let _ = state
        .db
        .record_bridge_event(scope_key, &envelope.event_id, user.id)
        .await?;
    Ok(Json(json!({"ok": true, "queued": true})))
}

/// Replay messages that arrived while the vault was locked. The phone already
/// saw a notification, so `notify` is off to avoid a second banner.
pub(crate) async fn flush_pending_bridge(state: &AppState, user: &User) {
    let queued = state.local.take_bridge(user.id).await;
    if queued.is_empty() {
        return;
    }
    let Ok(storage) = state.storage_for(user).await else {
        for item in queued {
            if !state.local.push_bridge(user.id, item).await {
                tracing::warn!(user_id = %user.id, "could not re-queue a bridge message");
            }
        }
        return;
    };
    for item in queued {
        let context = EventContext {
            source: item.source,
            account_id: item.account_id,
        };
        let event = match serde_json::from_value::<MessageEvent>(item.data.clone()) {
            Ok(event) => event,
            Err(error) => {
                tracing::warn!(%error, "queued bridge message no longer parses");
                continue;
            }
        };
        if let Err(error) =
            handle_bridge_message(state, &storage, user, event, context, false).await
        {
            tracing::debug!(
                code = error.code(),
                "could not replay a queued bridge message"
            );
            if !state.local.push_bridge(user.id, item).await {
                tracing::warn!(
                    user_id = %user.id,
                    "could not re-queue a bridge message after a failed replay"
                );
            }
            break;
        }
    }
}

/// Message fields the phone needs for a `MessagingStyle` banner, owned so the
/// delivery task can outlive the request that produced them.
#[derive(Debug, Default)]
struct BannerMeta {
    text: Option<String>,
    sender_name: Option<String>,
    sender_id: Option<String>,
    kind: Option<String>,
    timestamp: Option<String>,
    sender_avatar: Option<String>,
    /// Group/channel chats get the chat icon; a 1:1 keeps the sender photo.
    is_group: Option<bool>,
    /// Network source (`whatsapp`, ...), drawn as a badge on the avatar.
    source: Option<String>,
    /// Unread messages in the chat at send time, for the count pill.
    unread: Option<u32>,
}

/// One notification to ntfy and every registered phone, after
/// `notifications.mode` says the account wants it.
#[allow(clippy::too_many_arguments)]
async fn deliver_push(
    state: &AppState,
    user: &User,
    chat_id: Option<Uuid>,
    message_id: Option<Uuid>,
    title: String,
    body: String,
    text: Option<&str>,
    avatar: Option<String>,
    picture: Option<String>,
    meta: BannerMeta,
) {
    let ntfy = state.config.ntfy_topic.is_some();
    let fcm = state.fcm.as_ref();
    if !ntfy && fcm.is_none() {
        return;
    }
    let mode = match state.db.user_preferences(user.id).await {
        Ok(stored) => crate::prefs::resolve(&stored)
            .get("notifications.mode")
            .and_then(Value::as_str)
            .unwrap_or("all")
            .to_owned(),
        Err(_) => "all".to_owned(),
    };
    if mode == "none" {
        return;
    }
    if mode == "mentions" {
        let needle = format!("@{}", user.username.to_lowercase());
        let mentioned = text
            .map(|value| value.to_lowercase().contains(&needle))
            .unwrap_or(false);
        if !mentioned {
            return;
        }
    }

    if ntfy {
        crate::notify::spawn(state.config.clone(), title.clone(), body.clone());
    }
    let Some(fcm) = fcm else {
        return;
    };
    let db = state.db.clone();
    let user_id = user.id;
    let tokens = match db.list_push_tokens(user_id).await {
        Ok(tokens) => tokens,
        Err(error) => {
            tracing::debug!(code = error.code(), "could not read push tokens");
            return;
        }
    };
    if tokens.is_empty() {
        return;
    }
    let fcm = Arc::clone(fcm);
    let chat = chat_id.map(|id| id.to_string());
    let message = message_id.map(|id| id.to_string());
    tokio::spawn(async move {
        let mut dead = Vec::new();
        // Every phone builds the same banner from these fields; the two URLs
        // are the only pictures FCM is not allowed to paint itself.
        let banner = crate::push::Banner {
            title: &title,
            body: &body,
            chat_id: chat.as_deref(),
            message_id: message.as_deref(),
            avatar: avatar.as_deref(),
            picture: picture.as_deref(),
            text: meta.text.as_deref(),
            is_group: meta.is_group,
            source: meta.source.as_deref(),
            unread: meta.unread,
            sender: crate::push::Sender {
                name: meta.sender_name.as_deref(),
                id: meta.sender_id.as_deref(),
                kind: meta.kind.as_deref(),
                timestamp: meta.timestamp.as_deref(),
                avatar: meta.sender_avatar.as_deref(),
            },
        };
        for token in tokens {
            match fcm.send(&token, &banner).await {
                Ok(()) => {}
                Err(crate::push::PushError::InvalidToken) => dead.push(token),
                Err(error) => {
                    tracing::debug!(%error, "FCM notification failed");
                }
            }
        }
        if !dead.is_empty() {
            if let Err(error) = db.prune_push_tokens(user_id, &dead).await {
                tracing::debug!(code = error.code(), "could not prune dead push tokens");
            }
        }
    });
}

async fn get_preferences(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<Map<String, Value>>, AppError> {
    let stored = state.db.user_preferences(session.user.id).await?;
    Ok(Json(crate::prefs::resolve(&stored)))
}

/// A flat patch (`{"privacy.read_receipts": false}`) validated against
/// `crate::prefs::PREFERENCES`; the response is always the full merged set so
/// clients never have to guess a default.
async fn patch_preferences(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Json(patch): Json<Map<String, Value>>,
) -> Result<Json<Map<String, Value>>, AppError> {
    let updates = crate::prefs::validate_patch(&patch)?;
    state
        .db
        .set_user_preferences(session.user.id, &updates)
        .await?;
    let stored = state.db.user_preferences(session.user.id).await?;
    let values = crate::prefs::resolve(&stored);
    if updates
        .iter()
        .any(|(key, _)| key == "system.auto_lock_minutes")
    {
        state
            .unlocks
            .set_idle_timeout(session.user.id, crate::prefs::auto_lock_idle(&values));
    }
    Ok(Json(values))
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
    // Apply the account's idle choice to this live vault immediately; the
    // registry's server default is only a fallback until this point.
    let stored = state.db.user_preferences(session.user.id).await?;
    let values = crate::prefs::resolve(&stored);
    state
        .unlocks
        .set_idle_timeout(session.user.id, crate::prefs::auto_lock_idle(&values));
    Ok(Json(json!({"unlocked": true})))
}

/// Request body for `PUT /auth/vault`: the client's re-wrapped vault.
#[derive(Debug, Deserialize)]
struct ReplaceVaultRequest {
    vault: Vault,
}

async fn replace_vault(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Json(input): Json<ReplaceVaultRequest>,
) -> Result<Json<Value>, AppError> {
    let vault = state.auth.replace_vault(&session.user, input.vault)?;
    Ok(Json(json!({ "vault": vault })))
}

async fn lock(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<Value>, AppError> {
    state.auth.lock(&session.user);
    state.ws.revoke_session(session.user.id, session.token_hash);
    Ok(Json(json!({"locked": true})))
}

async fn logout(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<Value>, AppError> {
    state.auth.logout(&session).await?;
    state.ws.revoke_session(session.user.id, session.token_hash);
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
    if state.db.count_users().await.unwrap_or(0) > 1 {
        if let Err(error) = crate::local::ensure_lobby(&storage).await {
            tracing::debug!(code = error.code(), "could not create the lobby chat");
        }
    }

    // Take the cursor *before* the snapshot queries, not after them. A message
    // written while this handler runs must have `updated_at >= cursor` so the
    // client's first `/sync` returns it; a cursor taken afterwards would be
    // newer than that row, and the row would be in neither the snapshot it
    // missed nor any delta — the inbox would skip it until the app restarts.
    let since = now();
    let mut chats = Vec::new();
    for ChatWithLastMessage { chat, last_message } in storage
        .list_chats_with_last_message()
        .await?
        .into_iter()
        .take(BOOTSTRAP_CHAT_LIMIT)
    {
        let native_polls = chat_native_polls(&state, user_id, &chat).await?;
        chats.push(ChatWithLastMessageDto {
            chat: ChatDto::new(chat, last_message.as_ref(), native_polls),
            last_message,
        });
    }
    let contacts = storage.list_contacts().await?;
    let whatsapp = current_whatsapp_status(&state, user_id).await?;

    let cursor = rfc3339_ms(since);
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
        chats.push(chat_dto(&state, session.user.id, &storage, chat).await?);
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

#[derive(Debug, Deserialize)]
struct ChatsQuery {
    source: Option<String>,
    account_id: Option<Uuid>,
    include_snoozed: Option<String>,
}

async fn list_chats(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Query(query): Query<ChatsQuery>,
) -> Result<Json<ChatsResponse>, AppError> {
    let source = query
        .source
        .as_deref()
        .filter(|value| !value.trim().is_empty())
        .map(|value| {
            Source::parse(value.trim())
                .ok_or_else(|| AppError::bad_request("unknown source filter"))
        })
        .transpose()?;
    let storage = state.storage_for(&session.user).await?;
    if state.db.count_users().await.unwrap_or(0) > 1 {
        if let Err(error) = crate::local::ensure_lobby(&storage).await {
            tracing::debug!(code = error.code(), "could not create the lobby chat");
        }
    }
    let summaries = storage
        .list_chats_with_last_message_filtered(
            source,
            query.account_id,
            parse_optional_flag(query.include_snoozed.as_deref()),
        )
        .await?;
    let mut chats = Vec::with_capacity(summaries.len());
    for ChatWithLastMessage { chat, last_message } in summaries {
        let native_polls = chat_native_polls(&state, session.user.id, &chat).await?;
        chats.push(ChatDto::new(chat, last_message.as_ref(), native_polls));
    }
    Ok(Json(ChatsResponse { chats }))
}

async fn get_chat(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
) -> Result<Json<ChatDto>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let chat = load_chat(&storage, id).await?;
    Ok(Json(
        chat_dto(&state, session.user.id, &storage, chat).await?,
    ))
}

#[derive(Debug, Deserialize)]
struct OpenDirectInput {
    username: String,
}

/// Open or reuse a 1:1 ppipac room with another account on this instance.
///
/// The peer is addressed by username only; there is no directory listing, so a
/// caller cannot enumerate accounts. The peer's copy of the chat appears when
/// the first message is delivered, and only text fans out.
async fn open_direct_chat(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Json(input): Json<OpenDirectInput>,
) -> Result<Json<ChatDto>, AppError> {
    let username = input.username.trim();
    if username.is_empty() || username.chars().count() > 64 {
        return Err(AppError::bad_request("username must be 1-64 characters"));
    }
    let peer = state
        .db
        .find_user_by_username(username)
        .await?
        .ok_or_else(|| AppError::not_found("no account with that username on this instance"))?;
    if peer.id == session.user.id {
        return Err(AppError::bad_request(
            "you cannot start a conversation with yourself",
        ));
    }
    let chat = crate::local::ensure_dm(&state, &session.user, &peer, &peer.username).await?;
    let storage = state.storage_for(&session.user).await?;
    if let Err(error) =
        crate::api::broadcast_chat_update(&state, &storage, session.user.id, chat.clone()).await
    {
        tracing::debug!(code = error.code(), "could not broadcast a new direct chat");
    }
    Ok(Json(
        chat_dto(&state, session.user.id, &storage, chat).await?,
    ))
}

#[derive(Debug, Deserialize)]
struct OpenDirectFromMessageInput {
    message_id: Uuid,
}

/// Normalize a WhatsApp person JID for a direct chat peer.
///
/// Group and channel ids are never a person, a device suffix (`:12`) is
/// dropped, and only the domains WhatsApp actually addresses for one-to-one
/// chats are accepted. Legacy `@c.us` maps to the phone JID domain.
fn normalize_whatsapp_person_jid(value: &str) -> Option<String> {
    let trimmed = value.trim();
    let (user, domain) = trimmed.split_once('@')?;
    let user = user.split(':').next().unwrap_or_default();
    if user.is_empty() || user.len() > 32 || !user.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    let domain = match domain.trim().to_ascii_lowercase().as_str() {
        "s.whatsapp.net" | "c.us" => "s.whatsapp.net",
        "lid" => "lid",
        "hosted.lid" => "hosted.lid",
        "hosted" => "hosted",
        _ => return None,
    };
    Some(format!("{user}@{domain}"))
}

/// Human-readable phone fallback for a phone-form JID (never for a LID).
fn whatsapp_person_phone(jid: &str) -> Option<String> {
    let (user, domain) = jid.split_once('@')?;
    let domain = domain.to_ascii_lowercase();
    if domain != "s.whatsapp.net" && domain != "hosted" {
        return None;
    }
    if user.is_empty() || !user.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    Some(format!("+{user}"))
}

async fn find_existing_direct_chat(
    storage: &UserStorage,
    candidates: &[String],
    source: Source,
    account_id: Option<Uuid>,
) -> Result<Option<Chat>, AppError> {
    for candidate in candidates {
        if let Some(chat) = storage
            .find_direct_chat_by_remote_id_scoped(candidate, source, account_id)
            .await?
        {
            return Ok(Some(chat));
        }
    }
    Ok(None)
}

async fn direct_chat_title_for_peer(
    storage: &UserStorage,
    source_chat_id: Uuid,
    sender: &str,
    remote_id: &str,
    sender_name: Option<&str>,
    account_id: Option<Uuid>,
) -> Result<String, AppError> {
    let (mut name, phone) = storage
        .direct_participant_identity(source_chat_id, sender, account_id)
        .await?;
    if name.is_none() && remote_id != sender {
        name = storage
            .direct_participant_identity(source_chat_id, remote_id, account_id)
            .await?
            .0;
    }
    let identity_name = name
        .as_deref()
        .map(str::trim)
        .filter(|name| !name.is_empty());
    let push_name = sender_name.map(str::trim).filter(|name| !name.is_empty());
    let phone = phone
        .as_deref()
        .map(str::trim)
        .filter(|phone| !phone.is_empty())
        .map(str::to_owned)
        .or_else(|| whatsapp_person_phone(remote_id));
    Ok(identity_name
        .or(push_name)
        .map(str::to_owned)
        .or(phone)
        .unwrap_or_else(|| remote_id.to_owned()))
}

/// Open or reuse a 1:1 direct chat with the sender of a group message.
///
/// Only sources advertising `private_reply` can resolve a peer identity into a
/// working direct chat (currently WhatsApp). The message and chat are loaded
/// from the caller's own vault, the sender JID is normalized and resolved
/// through LID/PN aliases in both directions, and an existing direct chat is
/// returned instead of creating a duplicate. A new row is stored with the same
/// source/account ownership as the group and broadcast as `chat.updated`.
#[allow(clippy::too_many_lines)]
async fn open_direct_chat_from_message(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Json(input): Json<OpenDirectFromMessageInput>,
) -> Result<Json<ChatDto>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let message = load_message(&storage, input.message_id).await?;
    if message.deleted || message.deleted_at.is_some() {
        return Err(AppError::bad_request(
            "cannot open a private chat from a deleted message",
        ));
    }
    let chat = load_chat(&storage, message.chat_id).await?;
    if chat.kind != ChatKind::Group {
        return Err(AppError::bad_request(
            "private replies are only available in group chats",
        ));
    }
    if chat.left_at.is_some() {
        return Err(AppError::bad_request("this group is no longer available"));
    }
    if message.direction != Direction::Incoming {
        return Err(AppError::bad_request(
            "private replies only work on a message from another member",
        ));
    }
    let raw_sender = message.sender_id.trim();
    if raw_sender.is_empty() || raw_sender == session.user.id.to_string() {
        return Err(AppError::bad_request_code(
            "cannot_open_direct",
            "this message has no other member to start a private chat with",
        ));
    }
    let (source, account, capabilities) =
        chat_capabilities(&state, session.user.id, &chat).await?;
    if !capabilities.private_reply || source != Source::Whatsapp {
        return Err(AppError::unsupported_capability(
            "this source cannot open a private chat from a group message",
        ));
    }
    let sender = normalize_whatsapp_person_jid(raw_sender).ok_or_else(|| {
        AppError::bad_request_code(
            "cannot_open_direct",
            "this sender has no WhatsApp id that can start a direct chat",
        )
    })?;
    if account
        .as_ref()
        .and_then(|account| account.remote_account_id.as_deref())
        .and_then(normalize_whatsapp_person_jid)
        .as_deref()
        == Some(sender.as_str())
    {
        return Err(AppError::bad_request_code(
            "cannot_open_direct",
            "you cannot open a private chat with yourself",
        ));
    }

    let account_id = chat.account_id;
    let canonical = storage.canonical_remote_id(&sender, account_id).await?;
    let mut candidates: Vec<String> = Vec::new();
    if let Some(canonical) = canonical.as_deref() {
        candidates.push(canonical.to_owned());
    }
    if !candidates.iter().any(|id| id == &sender) {
        candidates.push(sender.clone());
    }
    let mut alias_bases = vec![sender.clone()];
    if let Some(canonical) = canonical.clone() {
        if canonical != sender {
            alias_bases.push(canonical);
        }
    }
    for base in alias_bases {
        for alias in storage
            .aliased_remote_ids_for_canonical(&base, account_id)
            .await?
        {
            if !candidates.iter().any(|id| id == &alias) {
                candidates.push(alias);
            }
        }
    }

    let direct_chat = if let Some(existing) =
        find_existing_direct_chat(&storage, &candidates, source, account_id).await?
    {
        existing
    } else {
        let remote_id = canonical.clone().unwrap_or_else(|| sender.clone());
        // Keep the LID spelling resolvable when the peer is stored under the
        // phone JID, matching bridge-created direct chats.
        if let Err(error) = storage
            .upsert_chat_alias(&sender, &remote_id, account_id)
            .await
        {
            tracing::debug!(code = error.code(), "could not record a direct chat alias");
        }
        let title = direct_chat_title_for_peer(
            &storage,
            chat.id,
            &sender,
            &remote_id,
            message.sender_name.as_deref(),
            account_id,
        )
        .await?;
        let created = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some(remote_id),
                title,
                kind: ChatKind::Direct,
                avatar_url: None,
                source,
                account_id,
            })
            .await;
        match created {
            Ok(chat) => chat,
            Err(error) if error.code() == "conflict" => {
                // A concurrent request created the same direct chat first.
                find_existing_direct_chat(&storage, &candidates, source, account_id)
                    .await?
                    .ok_or(error)?
            }
            Err(error) => return Err(error),
        }
    };
    if let Err(error) =
        broadcast_chat_update(&state, &storage, session.user.id, direct_chat.clone()).await
    {
        tracing::debug!(code = error.code(), "could not broadcast a private reply chat");
    }
    Ok(Json(
        chat_dto(&state, session.user.id, &storage, direct_chat).await?,
    ))
}

/// Open the caller's conversation with clip pal.
///
/// clip pal is a reserved account on this instance, so this is an ordinary 1:1
/// local room: the inbox lists it like any ppipac contact and the messages are
/// stored in clip pal's own vault. The endpoint only guarantees the seat exists
/// and returns the room; it never invents a reply.
async fn open_assistant_chat(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<ChatDto>, AppError> {
    let assistant = crate::assistant::ensure_user(&state).await?;
    if assistant.id == session.user.id {
        return Err(AppError::bad_request(
            "you cannot start a conversation with yourself",
        ));
    }
    let chat =
        crate::local::ensure_dm(&state, &session.user, &assistant, crate::assistant::TITLE).await?;
    let storage = state.storage_for(&session.user).await?;
    if let Err(error) =
        crate::api::broadcast_chat_update(&state, &storage, session.user.id, chat.clone()).await
    {
        tracing::debug!(
            code = error.code(),
            "could not broadcast the assistant chat"
        );
    }
    Ok(Json(
        chat_dto(&state, session.user.id, &storage, chat).await?,
    ))
}

#[derive(Debug, Deserialize)]
struct ChatPatch {
    title: Option<String>,
    archived: Option<bool>,
    muted: Option<bool>,
    pinned: Option<bool>,
    labels: Option<Vec<String>>,
    draft: Option<Option<String>>,
}

async fn patch_chat(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Json(input): Json<ChatPatch>,
) -> Result<Json<ChatDto>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    if let Some(title) = input.title.as_deref() {
        if title.trim().is_empty() || title.chars().count() > 200 {
            return Err(AppError::bad_request("chat title must be 1-200 characters"));
        }
    }
    if let Some(labels) = &input.labels {
        if labels.len() > 20 || labels.iter().any(|label| label.chars().count() > 40) {
            return Err(AppError::bad_request("too many or too-long labels"));
        }
    }
    let mut chat = storage
        .update_chat_meta(
            id,
            input.title.as_deref().map(str::trim),
            None,
            input.archived,
            input.muted,
            input.pinned,
            input.labels,
            input.draft,
        )
        .await?;
    if input.muted == Some(false) && chat.muted_until.is_some() {
        // "Unmute" must clear the network's mute too, otherwise the effective
        // mute stays true and the button bounces straight back to "Muted".
        chat = storage.set_chat_muted_until(id, None).await?;
    }
    if let Some(muted) = input.muted {
        push_chat_mute(&state, &session.user, &chat, muted).await;
    }
    Ok(Json(
        broadcast_chat(&state, &storage, session.user.id, chat).await?,
    ))
}

/// Tell the network about a mute changed in ppipac. Best effort: the local flag
/// is already stored, so a failed call only means the phone keeps notifying —
/// it must never roll the mute back.
async fn push_chat_mute(state: &AppState, user: &User, chat: &Chat, muted: bool) {
    if chat.source != Source::Whatsapp {
        return;
    }
    let Some(remote_id) = chat.remote_id.as_deref() else {
        return;
    };
    // Same routing as `typing`/`read`: account chats go through the account
    // route, legacy session chats through the user session. WhatsApp accounts
    // are not served by the bridge yet, so an account chat logs a 404 here and
    // keeps its local mute.
    let result = if let Some(account_id) = chat.account_id {
        state
            .bridge_for(Source::Whatsapp)
            .mute_account(account_id, remote_id, muted, None)
            .await
    } else {
        state.bridge.mute(user.id, remote_id, muted, None).await
    };
    if let Err(error) = result {
        let error: AppError = error.into();
        tracing::debug!(code = error.code(), "bridge chat mute failed");
    }
}

#[derive(Debug, Deserialize)]
struct MessagesQuery {
    before: Option<Uuid>,
    limit: Option<u32>,
    include_deleted: Option<String>,
    /// Restrict the page to one network thread. Requires `threads`.
    thread_id: Option<String>,
}

async fn list_messages(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Query(query): Query<MessagesQuery>,
) -> Result<Json<crate::models::MessagePage>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let chat = load_chat(&storage, id).await?;
    let thread_id = query.thread_id.as_deref().map(str::trim);
    if let Some(thread_id) = thread_id {
        if thread_id.is_empty() || thread_id.chars().count() > 256 {
            return Err(AppError::bad_request("invalid thread_id"));
        }
        let (_source, _account, capabilities) =
            chat_capabilities(&state, session.user.id, &chat).await?;
        if !capabilities.threads {
            return Err(AppError::unsupported_capability(
                "this source does not support threads",
            ));
        }
    }
    let page = storage
        .list_messages(
            id,
            query.before,
            query.limit.unwrap_or(50),
            parse_optional_flag(query.include_deleted.as_deref()),
            thread_id,
        )
        .await?;
    Ok(Json(page))
}

#[derive(Debug, Deserialize)]
struct ChatMediaQuery {
    kind: Option<String>,
    before: Option<String>,
    limit: Option<u32>,
}

/// `GET /chats/:id/media` — browse one chat's media attachments and links.
async fn list_chat_media(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Query(query): Query<ChatMediaQuery>,
) -> Result<Json<ChatMediaPage>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let chat = load_chat(&storage, id).await?;
    // A left group is tombstoned and hidden from every listing; its media
    // must stay hidden behind the same rule.
    if chat.left_at.is_some() {
        return Err(AppError::not_found("chat not found"));
    }
    let filter =
        ChatMediaFilter::parse(query.kind.as_deref().unwrap_or("all")).ok_or_else(|| {
            AppError::bad_request("kind must be all, photo, video, sticker, link, file, or audio")
        })?;
    let page = storage
        .list_chat_media(
            chat.id,
            filter,
            query.before.as_deref(),
            query.limit.unwrap_or(60),
        )
        .await?;
    Ok(Json(page))
}

#[derive(Debug, Deserialize)]
struct PollCreateInput {
    question: String,
    options: Vec<String>,
    #[serde(default)]
    multiple: bool,
    #[serde(default)]
    anonymous: bool,
    #[serde(default)]
    expires_at: Option<String>,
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
    #[serde(default)]
    poll: Option<PollCreateInput>,
    #[serde(default)]
    thread_id: Option<String>,
    /// Participant ids (`chat_participants.id`) the text mentions.
    #[serde(default)]
    mentions: Vec<String>,
}

/// Turn the names the composer inserted (`@Anna`) into the network tokens
/// `WhatsApp` understands (`@420123456`), and collect the mentioned JIDs.
fn apply_mentions(
    text: Option<&str>,
    participants: &[ChatParticipant],
    requested: &[String],
) -> (Option<String>, Vec<String>) {
    let Some(text) = text else {
        return (None, Vec::new());
    };
    let mut rewritten = text.to_owned();
    let mut mentioned: Vec<String> = Vec::new();
    for id in requested {
        let Some(participant) = participants.iter().find(|entry| &entry.id == id) else {
            continue;
        };
        let Some(name) = participant
            .name
            .as_deref()
            .map(str::trim)
            .filter(|name| !name.is_empty())
        else {
            continue;
        };
        let Some(next) = replace_at_token(&rewritten, name, mention_token(&participant.id)) else {
            continue;
        };
        rewritten = next;
        if !mentioned.contains(&participant.id) {
            mentioned.push(participant.id.clone());
        }
    }
    (Some(rewritten), mentioned)
}

/// Turn incoming `@420123456` tokens back into `@Jakub Sixta` using every
/// name this chat knows, and report which names were used so the message keeps
/// rendering correctly when the member list is not loaded.
async fn localize_mentions(
    storage: &UserStorage,
    chat_id: Uuid,
    text: Option<String>,
) -> Result<(Option<String>, Vec<MentionRef>), AppError> {
    let Some(text) = text else {
        return Ok((None, Vec::new()));
    };
    if !text.contains('@') {
        return Ok((Some(text), Vec::new()));
    }
    let sources = storage.mention_name_sources(chat_id).await?;
    let names = crate::mentions::name_index(&sources);
    let (text, mentions) = crate::mentions::localize(&text, &names);
    Ok((Some(text), mentions))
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
    let (source, account, capabilities) = chat_capabilities(&state, session.user.id, &chat).await?;

    if input.media_ids.len() > 1 {
        return Err(AppError::bad_request(
            "only one media attachment is supported",
        ));
    }
    if !input.media_ids.is_empty() && !capabilities.media && !capabilities.attachments {
        return Err(AppError::unsupported_capability(
            "this source does not support attachments",
        ));
    }
    if input.reply_to.is_some() && !capabilities.replies {
        return Err(AppError::unsupported_capability(
            "this source does not support replies",
        ));
    }
    if input.view_once && (source != Source::Whatsapp || !capabilities.media) {
        return Err(AppError::unsupported_capability(
            "this source does not support view-once media",
        ));
    }
    if input.thread_id.is_some() && !capabilities.threads {
        return Err(AppError::unsupported_capability(
            "this source does not support threads",
        ));
    }
    if let Some(thread_id) = input.thread_id.as_deref() {
        if thread_id.trim().is_empty() || thread_id.chars().count() > 256 {
            return Err(AppError::bad_request("invalid thread_id"));
        }
    }
    // Normalize thread id so it matches the trimmed `thread_id` filter on read.
    let thread_id = input.thread_id.as_deref().map(str::trim).map(str::to_owned);
    if input.poll.is_some() && !capabilities.supports_polls() {
        return Err(AppError::unsupported_capability(
            "this source does not support polls",
        ));
    }

    let text = input
        .text
        .filter(|text| !text.trim().is_empty())
        .map(|text| text.trim().to_owned());

    if !input.mentions.is_empty() && !capabilities.mentions {
        return Err(AppError::unsupported_capability(
            "this source does not support mentions",
        ));
    }
    // Only members of this chat can be mentioned, and only while the text still
    // carries their name — editing `@Anna` away drops the mention too.
    let participants = if input.mentions.is_empty() {
        Vec::new()
    } else {
        chat_participants_for(&state, &session.user, &storage, &chat).await?
    };
    let (outbound_text, mention_jids) =
        apply_mentions(text.as_deref(), &participants, &input.mentions);

    let media = match input.media_ids.first() {
        Some(media_id) => Some(
            storage
                .get_media(*media_id)
                .await?
                .ok_or_else(|| AppError::not_found("media not found"))?,
        ),
        None => None,
    };

    // Native polls need something that can carry them: a bridge account or a
    // connected legacy WhatsApp session. Sources without a poll API get local
    // polls.
    let native = chat_native_polls(&state, session.user.id, &chat).await?;
    let poll = input
        .poll
        .as_ref()
        .map(parse_poll_draft)
        .transpose()?
        .map(|draft| build_poll(draft, native));

    if poll.is_none() && text.is_none() && media.is_none() {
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

    let kind = if poll.is_some() {
        MessageKind::Poll
    } else {
        media.as_ref().map_or(MessageKind::Text, |media| {
            media_kind_to_message_kind(media.kind)
        })
    };
    let message_text = if poll.is_some() {
        text.or_else(|| poll.as_ref().map(|poll| poll.question.clone()))
    } else {
        text
    };
    let reply_to_remote_id = match input.reply_to {
        Some(reply_to) => {
            let replied = load_message(&storage, reply_to).await?;
            if replied.chat_id != chat.id {
                return Err(AppError::bad_request(
                    "reply_to must belong to the same chat",
                ));
            }
            storage.get_remote_id(reply_to).await?
        }
        None => None,
    };

    let message = storage
        .insert_message(NewMessage {
            id: None,
            chat_id: chat.id,
            remote_id: None,
            sender_id: Some(session.user.id.to_string()),
            sender_name: Some(session.user.username.clone()),
            sender_avatar: None,
            direction: Direction::Outgoing,
            kind,
            text: message_text.clone(),
            media_id: media.as_ref().map(|media| media.id),
            timestamp: now(),
            view_once: input.view_once,
            reply_to: input.reply_to,
            status: DeliveryStatus::Pending,
            raw_metadata: None,
            poll: poll.clone(),
            thread_id: thread_id.clone(),
            source,
            account_id: chat.account_id,
        })
        .await?;

    index_message(&state, session.user.id, &storage, &message).await;

    // A local poll is mirrored as readable text on the network; a native poll
    // is sent as the network poll object.
    let bridge_text = match &poll {
        Some(poll) if poll.native => Some(poll.question.clone()),
        Some(poll) => Some(UserStorage::poll_summary(poll)),
        None => outbound_text.clone(),
    };
    let media_payload = media.as_ref().map(|media| BridgeMedia {
        id: media.id,
        kind: media.kind.as_str().to_owned(),
        mime_type: media.mime_type.clone(),
        file_name: media.file_name.clone(),
        // The message flag is authoritative: a gallery photo can be sent as
        // view-once without ever being uploaded with `view_once`, and a
        // checkbox turned off must not keep it view-once on the wire.
        view_once: input.view_once,
    });

    let poll_payload = poll.as_ref().filter(|poll| poll.native).cloned();
    let delivery = if crate::local::is_local_chat(&chat) {
        Ok(crate::bridge::SendResult {
            remote_message_id: String::new(),
            timestamp: now().to_rfc3339(),
        })
    } else if let (Some(account), Some(remote_id)) = (account.as_ref(), chat.remote_id.as_deref()) {
        let request = AccountSendRequest {
            remote_id: remote_id.to_owned(),
            kind: kind.as_str().to_owned(),
            text: bridge_text,
            media: media_payload,
            poll: poll_payload,
            view_once: message.view_once,
            reply_to: reply_to_remote_id,
            thread_id: thread_id.clone(),
            mentions: mention_jids.clone(),
        };
        state
            .bridge_for(account.source)
            .send_account(account.id, &request)
            .await
    } else if let Some(remote_id) = chat.remote_id.as_deref() {
        let request = SendMessageRequest {
            remote_id: remote_id.to_owned(),
            text: bridge_text,
            reply_to_remote_id,
            view_once: message.view_once,
            media: media_payload,
            poll: poll_payload,
            mentions: mention_jids.clone(),
        };
        state.bridge.send_message(session.user.id, &request).await
    } else {
        Ok(crate::bridge::SendResult {
            remote_message_id: String::new(),
            timestamp: now().to_rfc3339(),
        })
    };

    let message = match delivery {
        Ok(result) => {
            // The bridge echo can already own `remote_id`; storage then drops
            // our pending placeholder and returns the echo row, so every later
            // write must target that id instead of the optimistic one.
            let owner = if result.remote_message_id.is_empty() {
                // Local delivery is synchronous and gets no receipt.
                storage.set_status(message.id, DeliveryStatus::Sent).await?;
                message.id
            } else {
                // A bridge id is not an ack; leave it pending for handle_receipt.
                storage
                    .set_remote_id(message.id, &result.remote_message_id)
                    .await?
            };
            load_message(&storage, owner).await?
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
    };

    broadcast_message(&state, session.user.id, "message.new", &message);
    if let Some(poll) = &message.poll {
        broadcast_poll(&state, session.user.id, &message, poll);
    }
    let services = ActionServices::from_state(&state);
    if preference_flag(&state, session.user.id, "messaging.rules", true).await {
        if let Err(error) = state
            .rules
            .evaluate_message(&storage, &session.user, &message, &services)
            .await
        {
            tracing::warn!(code = error.code(), "rule evaluation failed");
        }
    }
    let chat = load_chat(&storage, chat.id).await?;
    if let Err(error) =
        crate::local::deliver_local_message(&state, &session.user, &chat, &message).await
    {
        tracing::debug!(code = error.code(), "could not fan out a local message");
    }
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
    let (source, account, capabilities) = chat_capabilities(&state, session.user.id, &chat).await?;
    if !capabilities.edits {
        return Err(AppError::unsupported_capability(
            "this source does not support message edits",
        ));
    }
    let local = crate::local::is_local_chat(&chat);
    if !local {
        if let (Some(remote_id), Some(message_remote_id)) =
            (chat.remote_id.as_deref(), storage.get_remote_id(id).await?)
        {
            if let Some(account) = account.as_ref() {
                state
                    .bridge_for(source)
                    .edit_account(account.id, remote_id, &message_remote_id, text)
                    .await?;
            } else {
                state
                    .bridge
                    .edit_message(session.user.id, remote_id, &message_remote_id, text)
                    .await?;
            }
        }
    }

    let updated = storage.update_message_text(id, text, now()).await?;
    index_message(&state, session.user.id, &storage, &updated).await;
    broadcast_message(&state, session.user.id, "message.updated", &updated);
    if local {
        if let Err(error) =
            crate::local::deliver_edit(&state, &session.user, &storage, &chat, &updated).await
        {
            tracing::debug!(code = error.code(), "could not mirror a local edit");
        }
    }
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
    let (source, account, capabilities) = chat_capabilities(&state, session.user.id, &chat).await?;

    if for_everyone && !capabilities.deletes {
        return Err(AppError::unsupported_capability(
            "this source does not support deleting for everyone",
        ));
    }
    if message.deleted {
        if for_everyone {
            // Already a tombstone: re-deleting it for everyone would touch
            // the network copy again for nothing.
            return Err(AppError::conflict("message is already deleted"));
        }
        // "Delete for me" on a tombstone hides it: the row keeps its delete
        // metadata for everyone, and every listing filters the hidden marker.
        let mut hidden = storage.mark_hidden(id).await?;
        state.search.set_deleted(session.user.id, id, true).await;
        let deleted_at = hidden.deleted_at;
        hidden.text = None;
        hidden.media = None;
        state.ws.broadcast(
            session.user.id,
            json!({
                "type": "message.deleted",
                "data": {
                    "message_id": hidden.id,
                    "chat_id": hidden.chat_id,
                    "deleted_at": deleted_at,
                    "deleted_reason": "hidden_locally",
                }
            }),
        );
        broadcast_chat(&state, &storage, session.user.id, chat).await?;
        return Ok(Json(hidden));
    }
    let local = crate::local::is_local_chat(&chat);
    if !local && for_everyone && message.direction == Direction::Outgoing {
        if let (Some(remote_id), Some(message_remote_id)) =
            (chat.remote_id.as_deref(), storage.get_remote_id(id).await?)
        {
            if let Some(account) = account.as_ref() {
                state
                    .bridge_for(source)
                    .delete_account_message(account.id, remote_id, &message_remote_id, true)
                    .await?;
            } else {
                state
                    .bridge
                    .delete_message(session.user.id, remote_id, &message_remote_id, true)
                    .await?;
            }
        }
    }

    let reason = if for_everyone {
        "deleted_for_everyone"
    } else {
        "deleted_locally"
    };
    let mut deleted = storage.mark_deleted(id, Some(reason)).await?;
    state.search.set_deleted(session.user.id, id, true).await;
    if local && for_everyone && deleted.direction == Direction::Outgoing {
        if let Err(error) =
            crate::local::deliver_delete(&state, &session.user, &storage, &chat, &deleted, reason)
                .await
        {
            tracing::debug!(code = error.code(), "could not mirror a local delete");
        }
    }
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
    let message = storage.mark_revealed(id, now()).await?;
    index_message(&state, session.user.id, &storage, &message).await;
    broadcast_message(&state, session.user.id, "message.updated", &message);
    Ok(Json(message))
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
    let (source, account, capabilities) = chat_capabilities(&state, session.user.id, &chat).await?;
    let preferences = crate::prefs::resolve(&state.db.user_preferences(session.user.id).await?);

    // The local read state always advances; only the outbound receipt honours
    // the privacy switches, so turning receipts off never leaves unread badges.
    let receipts_on =
        capabilities.read_receipts && crate::prefs::read_receipts_enabled(&preferences);
    // A WhatsApp receipt is a second, explicit opt-in on top of the general
    // switch: reading in ppipac must not tell the sender it was read. Other
    // networks keep following `privacy.read_receipts` alone.
    let network_receipts_on = receipts_on
        && (source != Source::Whatsapp
            || crate::prefs::whatsapp_read_receipts_enabled(&preferences));
    if receipts_on && crate::local::is_local_chat(&chat) {
        // A 1:1 ppipac room has no bridge to talk to: the receipt is written
        // into the sender's own copy and broadcast there.
        if let Err(error) = crate::local::deliver_read_receipt(&state, &session.user, &chat).await {
            tracing::debug!(code = error.code(), "local read receipt failed");
        }
    } else if let (Some(remote_id), true) = (chat.remote_id.as_deref(), network_receipts_on) {
        let ids = storage
            .remote_ids_for_direction(chat.id, Direction::Incoming, BRIDGE_READ_LIMIT)
            .await?;
        if !ids.is_empty() {
            let result = if let Some(account) = account.as_ref() {
                state
                    .bridge_for(source)
                    .read_account(account.id, remote_id, &ids)
                    .await
            } else {
                state
                    .bridge
                    .read_messages(session.user.id, remote_id, &ids)
                    .await
            };
            if let Err(error) = result {
                let error: AppError = error.into();
                tracing::debug!(code = error.code(), "bridge read receipt failed");
            }
        }
    }

    Ok(Json(
        broadcast_chat(&state, &storage, session.user.id, chat).await?,
    ))
}

/// Optional filter for [`mark_all_chats_read`]. An absent body, `{}` or an
/// empty source all mean "every chat".
#[derive(Debug, Default, Deserialize)]
struct MarkAllReadInput {
    source: Option<String>,
}

/// Mark every chat read, or only the chats of one source.
///
/// This is the "Mark all as read" action: it clears ppipac's own counters and
/// broadcasts each updated chat, but it deliberately sends no read receipt to
/// any network. Clients confirm before calling because the change is global
/// and not undoable per chat.
async fn mark_all_chats_read(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    payload: Option<Json<MarkAllReadInput>>,
) -> Result<Json<ChatsResponse>, AppError> {
    let source = payload
        .and_then(|Json(input)| input.source)
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
        .map(|value| {
            Source::parse(&value).ok_or_else(|| AppError::bad_request("unknown source filter"))
        })
        .transpose()?;

    let storage = state.storage_for(&session.user).await?;
    let chats = storage.mark_all_read(source).await?;
    let mut updated = Vec::with_capacity(chats.len());
    for chat in chats {
        updated.push(broadcast_chat(&state, &storage, session.user.id, chat).await?);
    }
    Ok(Json(ChatsResponse { chats: updated }))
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
    let (source, account, capabilities) = chat_capabilities(&state, session.user.id, &chat).await?;
    if !capabilities.typing {
        return Err(AppError::unsupported_capability(
            "this source does not support typing indicators",
        ));
    }
    let preferences = crate::prefs::resolve(&state.db.user_preferences(session.user.id).await?);
    if !crate::prefs::typing_enabled(&preferences) {
        // Accepted and intentionally dropped: clients still render the local
        // indicator, the network never learns that the user is typing.
        return Ok(Json(json!({"ok": true, "sent": false})));
    }
    if let Some(remote_id) = chat.remote_id.as_deref() {
        let result = if let Some(account) = account.as_ref() {
            state
                .bridge_for(source)
                .typing_account(account.id, remote_id, input.is_typing)
                .await
        } else {
            state
                .bridge
                .typing(session.user.id, remote_id, input.is_typing)
                .await
        };
        if let Err(error) = result {
            let error: AppError = error.into();
            tracing::debug!(code = error.code(), "bridge typing update failed");
        }
    }
    Ok(Json(json!({"ok": true})))
}

/* ------------------------------------------------------------------------- */
/* Sources and bridge accounts                                               */
/* ------------------------------------------------------------------------- */

async fn list_sources(AuthUser(_session): AuthUser) -> Json<Vec<crate::models::SourceMetadata>> {
    Json(Source::ALL.iter().map(|source| source.metadata()).collect())
}

#[derive(Debug, Serialize)]
struct AccountsResponse {
    accounts: Vec<BridgeAccount>,
}

async fn list_accounts(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<AccountsResponse>, AppError> {
    let accounts = state.db.list_bridge_accounts(session.user.id).await?;
    Ok(Json(AccountsResponse { accounts }))
}

async fn get_account(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
) -> Result<Json<BridgeAccount>, AppError> {
    let account = state
        .db
        .get_bridge_account(session.user.id, id)
        .await?
        .ok_or_else(|| AppError::account_not_found("account not found"))?;
    Ok(Json(account))
}

/* Instagram read-only browsing                                           */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Deserialize)]
struct InstagramBrowseQuery {
    cursor: Option<String>,
}

const MAX_INSTAGRAM_CURSOR_LENGTH: usize = 1_024;

fn instagram_browse_cursor(cursor: Option<&str>) -> Result<Option<String>, AppError> {
    let Some(cursor) = cursor else {
        return Ok(None);
    };
    if cursor.trim().is_empty() {
        return Ok(None);
    }
    if cursor.len() > MAX_INSTAGRAM_CURSOR_LENGTH {
        return Err(AppError::bad_request("cursor is too long"));
    }
    Ok(Some(cursor.to_owned()))
}

async fn instagram_browse_account(
    state: &AppState,
    user_id: Uuid,
    account_id: Uuid,
) -> Result<BridgeAccount, AppError> {
    let account = state
        .db
        .get_bridge_account(user_id, account_id)
        .await?
        .ok_or_else(|| AppError::account_not_found("account not found"))?;
    if account.source != Source::Instagram {
        return Err(AppError::unsupported_capability(
            "Instagram browsing requires an Instagram account",
        ));
    }
    Ok(account)
}

/// Keep the bridge's honest browse error while matching the app's 401/502
/// envelopes for a gone session and an unavailable Instagram endpoint.
fn instagram_browse_error(error: crate::bridge::BridgeError) -> AppError {
    use crate::bridge::BridgeError;
    match error {
        BridgeError::Status { status: 401 } => AppError::unauthorized_code(
            "instagram_session_expired",
            "Instagram session expired. Sign in again to browse.",
        ),
        BridgeError::Status { status: 404 } => {
            AppError::bad_gateway("Instagram browsing is unavailable on this bridge.")
        }
        BridgeError::Status { status: 429 } => {
            AppError::too_many_requests("Instagram is rate limiting requests; try again shortly.")
        }
        BridgeError::Status { .. } => {
            tracing::warn!("Instagram bridge request failed");
            AppError::bad_gateway("Instagram is unavailable right now.")
        }
        BridgeError::Rejected {
            status: 401,
            message,
            ..
        } => AppError::unauthorized_code(
            "instagram_session_expired",
            message.unwrap_or_else(|| {
                "Instagram session expired. Sign in again to browse.".to_owned()
            }),
        ),
        BridgeError::Rejected {
            status: 409,
            code,
            message,
        } => {
            if code.as_deref() == Some("unsupported_capability") {
                AppError::unsupported_capability(message.unwrap_or_else(|| {
                    "Instagram browsing requires a personal Instagram session.".to_owned()
                }))
            } else {
                AppError::conflict(message.unwrap_or_else(|| {
                    "Instagram browsing is not available for this account.".to_owned()
                }))
            }
        }
        BridgeError::Rejected {
            status: 400,
            message,
            ..
        } => AppError::bad_request(
            message.unwrap_or_else(|| "invalid Instagram browsing request".to_owned()),
        ),
        BridgeError::Rejected {
            status: 429,
            message,
            ..
        } => AppError::too_many_requests(message.unwrap_or_else(|| {
            "Instagram is rate limiting requests; try again shortly.".to_owned()
        })),
        BridgeError::Rejected {
            status: 404,
            message,
            ..
        } => AppError::bad_gateway(
            message
                .unwrap_or_else(|| "Instagram browsing is unavailable on this bridge.".to_owned()),
        ),
        BridgeError::Rejected { message, .. } => {
            tracing::warn!(kind = "rejected", "Instagram bridge request failed");
            AppError::bad_gateway(
                message.unwrap_or_else(|| "Instagram is unavailable right now.".to_owned()),
            )
        }
        BridgeError::Config(_) | BridgeError::Transport(_) => {
            tracing::warn!("Instagram bridge request failed");
            AppError::bad_gateway("Instagram bridge is unavailable")
        }
    }
}

async fn instagram_feed(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Query(query): Query<InstagramBrowseQuery>,
) -> Result<Json<crate::bridge::InstagramFeedPage>, AppError> {
    instagram_browse_account(&state, session.user.id, id).await?;
    let cursor = instagram_browse_cursor(query.cursor.as_deref())?;
    let page = state
        .bridge_for(Source::Instagram)
        .instagram_feed_account(id, cursor.as_deref())
        .await
        .map_err(instagram_browse_error)?;
    Ok(Json(page))
}

async fn instagram_reels(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Query(query): Query<InstagramBrowseQuery>,
) -> Result<Json<crate::bridge::InstagramReelsPage>, AppError> {
    instagram_browse_account(&state, session.user.id, id).await?;
    let cursor = instagram_browse_cursor(query.cursor.as_deref())?;
    let page = state
        .bridge_for(Source::Instagram)
        .instagram_reels_account(id, cursor.as_deref())
        .await
        .map_err(instagram_browse_error)?;
    Ok(Json(page))
}

/// The sign-in mode requested by an account's credentials. Missing means `bot`
/// so credentials written before user sessions existed keep working.
fn credential_mode(credentials: &Value) -> Result<&'static str, AppError> {
    match credentials.get("mode").and_then(Value::as_str) {
        None | Some("") | Some("bot") => Ok("bot"),
        Some("user") => Ok("user"),
        Some(_) => Err(AppError::bad_request("mode must be `bot` or `user`")),
    }
}

/// Discord's human sign-in flows end in a user session, so a bot token would
/// silently turn into one; those accounts are refused instead.
fn has_bot_token(credentials: &Value) -> bool {
    matches!(
        credentials.get("bot_token").and_then(Value::as_str),
        Some(token) if !token.trim().is_empty()
    )
}

/// The cookie object from a sign-in in the app's browser. The private API
/// authenticates with these three; `mid`, `ig_did` and `rur` are optional
/// device hints that make the session look like the browser that minted it.
fn valid_instagram_web_session(value: &Value) -> bool {
    let Some(cookies) = value.as_object() else {
        return false;
    };
    ["sessionid", "ds_user_id", "csrftoken"].iter().all(|name| {
        cookies
            .get(*name)
            .and_then(Value::as_str)
            .is_some_and(|cookie| !cookie.trim().is_empty())
    })
}

fn validate_credentials(source: Source, credentials: &Value) -> Result<(), AppError> {
    let object = credentials
        .as_object()
        .ok_or_else(|| AppError::bad_request("credentials must be a JSON object"))?;
    // Instagram carries one field set per sign-in mode; only the fields for the
    // chosen mode are required.
    let mode = credential_mode(credentials)?;
    // Instagram's private API no longer accepts password logins, so a saved
    // session is the remaining personal path. A session replaces the password;
    // a browser session also identifies the account, so it replaces the
    // username too (the bridge resolves the handle from the cookies).
    let has_session = object
        .get("session")
        .and_then(Value::as_str)
        .is_some_and(|value| !value.trim().is_empty());
    // The in-app browser solves Instagram's challenge and hands back cookies.
    // They replace the password just like an imported session does.
    let has_web_session = object
        .get("web_session")
        .is_some_and(valid_instagram_web_session);
    if source == Source::Instagram {
        if let Some(web_session) = object.get("web_session") {
            if !valid_instagram_web_session(web_session) {
                return Err(AppError::bad_request(
                    "web_session needs sessionid, ds_user_id and csrftoken",
                ));
            }
        }
    }
    for field in source.credential_fields() {
        if field.when.is_some_and(|when| when != mode) {
            continue;
        }
        let satisfied_by_session = (field.name == "password" && (has_session || has_web_session))
            || (field.name == "username" && has_web_session);
        if field.required
            && !satisfied_by_session
            && object
                .get(field.name)
                .and_then(Value::as_str)
                .is_none_or(|value| value.trim().is_empty())
        {
            return Err(AppError::bad_request(format!(
                "{} is required",
                field.label
            )));
        }
    }
    if credentials.to_string().len() >= CREDS_MAX_BYTES {
        return Err(AppError::payload_too_large("credentials are too large"));
    }
    Ok(())
}

fn account_start_request(
    state: &AppState,
    user: &crate::models::User,
    account: &BridgeAccount,
    credentials: Value,
) -> AccountStartRequest {
    let base = state.config.internal_url.trim_end_matches('/').to_owned();
    AccountStartRequest {
        user_id: user.id,
        source: account.source.as_str().to_owned(),
        event_url: format!("{base}/internal/bridge/events"),
        internal_base_url: base,
        credentials,
    }
}

async fn start_account_bridge(
    state: &AppState,
    user: &crate::models::User,
    account: &BridgeAccount,
) -> Result<BridgeAccount, AppError> {
    let storage = state.storage_for(user).await?;
    let credentials = storage.read_account_credentials(account.id, account.source)?;
    let request = account_start_request(state, user, account, credentials);
    match state
        .bridge_for(account.source)
        .start_account(account.id, &request)
        .await
    {
        Ok(status) => refresh_account_status(state, user.id, account, &status).await,
        Err(error) => {
            let kind = match &error {
                crate::bridge::BridgeError::Config(_) => "config",
                crate::bridge::BridgeError::Transport(_) => "transport",
                crate::bridge::BridgeError::Status { .. } => "status",
                crate::bridge::BridgeError::Rejected { .. } => "rejected",
            };
            tracing::warn!(kind, "bridge start failed");
            let updated = state
                .db
                .update_bridge_account(
                    user.id,
                    account.id,
                    BridgeAccountUpdate {
                        status: Some(AccountStatus::Error),
                        last_error: Some(Some(bridge_start_error_detail(account.source, &error))),
                        ..BridgeAccountUpdate::default()
                    },
                )
                .await?;
            broadcast_account(state, user.id, &updated);
            Ok(updated)
        }
    }
}

/// Longest bridge message kept in `last_error`; the column feeds the account
/// row, so a stack trace or an HTML error page must not land there whole.
const BRIDGE_ERROR_DETAIL_MAX: usize = 300;

/// One-line reason for a failed bridge start, prefixed with the source so a
/// multi-account list stays readable. The bridge writes credential-free
/// messages; anything longer than `BRIDGE_ERROR_DETAIL_MAX` is truncated.
fn bridge_start_error_detail(source: Source, error: &crate::bridge::BridgeError) -> String {
    use crate::bridge::BridgeError;
    let detail = match error {
        BridgeError::Config(_) => "bridge configuration is invalid".to_owned(),
        BridgeError::Transport(_) => "bridge unavailable".to_owned(),
        BridgeError::Status { status } => format!("bridge returned HTTP {status}"),
        BridgeError::Rejected {
            status,
            code,
            message,
        } => message
            .clone()
            .filter(|message| !message.trim().is_empty())
            .or_else(|| code.clone())
            .unwrap_or_else(|| format!("bridge returned HTTP {status}")),
    };
    format!("{}: {}", source.label(), one_line_detail(&detail))
}

/// Collapse a bridge message to one line and cap it at
/// `BRIDGE_ERROR_DETAIL_MAX`, so a stack trace or a wrapped HTML error page
/// cannot bloat the `last_error` column.
fn one_line_detail(detail: &str) -> String {
    let one_line = detail.split_whitespace().collect::<Vec<_>>().join(" ");
    if one_line.chars().count() <= BRIDGE_ERROR_DETAIL_MAX {
        return one_line;
    }
    let mut truncated: String = one_line.chars().take(BRIDGE_ERROR_DETAIL_MAX - 3).collect();
    truncated.push_str("...");
    truncated
}

/// Reconnect a user's bridge accounts when their vault opens. Beeper-style user
/// sessions live only while unlocked, so this restores them after a server
/// restart without waiting for the user to press reconnect. Accounts the user
/// stopped are left disconnected; failures are retried on the next unlock.
pub(crate) async fn resume_accounts(state: &AppState, user: &crate::models::User) {
    let accounts = match state.db.list_bridge_accounts(user.id).await {
        Ok(accounts) => accounts,
        Err(error) => {
            tracing::debug!(error = %error, "could not list accounts to resume");
            return;
        }
    };
    for account in accounts {
        if account.status == AccountStatus::Disconnected {
            continue;
        }
        if let Err(error) = start_account_bridge(state, user, &account).await {
            tracing::debug!(error = %error, "could not resume bridge account");
        }
    }
    resume_whatsapp(state, user).await;
}

/// Bring the WhatsApp session back after the vault opens.
///
/// WhatsApp is not a bridge account: it has its own session, and the lock
/// listener stops it (`stop_session`) so the sidecar holds no credentials while
/// the vault is closed. Nothing else starts it again, which used to leave the
/// account looking connected in the app while every send failed with "bridge
/// unavailable". A linked account comes back here; pairing needs the code on
/// screen and an unlinked account stays off.
async fn resume_whatsapp(state: &AppState, user: &crate::models::User) {
    let stored = match state.db.get_whatsapp_status(user.id).await {
        Ok(status) => status,
        Err(error) => {
            tracing::debug!(error = %error, "could not read WhatsApp status to resume");
            return;
        }
    };
    if stored.is_none_or(|status| status.state != WhatsAppConnectionState::Connected) {
        return;
    }
    // Same gate as `POST /whatsapp/start`: the bridge may only hold plaintext
    // credentials while storage is open.
    if state.storage_for(user).await.is_err() {
        return;
    }
    let base = state.config.internal_url.trim_end_matches('/').to_owned();
    let event_url = format!("{base}/internal/bridge/events");
    match state
        .bridge
        .start_session(user.id, &event_url, &base, None)
        .await
    {
        Ok(bridge_status) => {
            let status = whatsapp_status_from_bridge(&bridge_status);
            if let Err(error) = store_whatsapp_status(state, user.id, &status).await {
                tracing::debug!(error = %error, "could not store resumed WhatsApp status");
            }
        }
        Err(error) => {
            let kind = match error {
                crate::bridge::BridgeError::Config(_) => "config",
                crate::bridge::BridgeError::Transport(_) => "transport",
                crate::bridge::BridgeError::Status { .. } => "status",
                crate::bridge::BridgeError::Rejected { .. } => "rejected",
            };
            tracing::debug!(kind, "could not resume the WhatsApp session");
        }
    }
}

#[derive(Debug, Deserialize)]
struct CreateAccountInput {
    source: Source,
    #[serde(default)]
    display_name: Option<String>,
    #[serde(default)]
    credentials: Value,
}

async fn create_account(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Json(input): Json<CreateAccountInput>,
) -> Result<(StatusCode, Json<BridgeAccount>), AppError> {
    // Opening storage also enforces the unlock requirement for encrypted users
    // before credentials are written to disk.
    let storage = state.storage_for(&session.user).await?;
    // Plain-mode users have no DEK. Bridge credentials are high-value provider
    // tokens; refusing is safer than silently writing them in plaintext.
    if session.user.storage_mode == StorageMode::Plain {
        return Err(AppError::forbidden_code(
            "plain_mode_unsupported",
            "bridge accounts require encrypted storage so credentials can be encrypted at rest",
        ));
    }
    let credentials = if input.credentials.is_null() {
        json!({})
    } else {
        input.credentials
    };
    validate_credentials(input.source, &credentials)?;
    let display_name = input
        .display_name
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map_or_else(|| input.source.label().to_owned(), |value| value.to_owned());
    if display_name.chars().count() > 100 {
        return Err(AppError::bad_request(
            "display_name must be at most 100 characters",
        ));
    }

    let account = state
        .db
        .create_bridge_account(
            session.user.id,
            input.source,
            &display_name,
            None,
            AccountStatus::Connecting,
            input.source.capabilities(),
            None,
        )
        .await?;
    if let Err(error) = storage.write_account_credentials(account.id, account.source, &credentials)
    {
        let _ = state
            .db
            .delete_bridge_account(session.user.id, account.id)
            .await;
        return Err(error);
    }

    let account = start_account_bridge(&state, &session.user, &account).await?;
    broadcast_account(&state, session.user.id, &account);
    Ok((StatusCode::CREATED, Json(account)))
}

async fn start_account(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
) -> Result<Json<BridgeAccount>, AppError> {
    let account = state
        .db
        .get_bridge_account(session.user.id, id)
        .await?
        .ok_or_else(|| AppError::account_not_found("account not found"))?;
    let account = start_account_bridge(&state, &session.user, &account).await?;
    Ok(Json(account))
}

#[derive(Debug, Default, Deserialize)]
struct AccountLoginVerifyInput {
    #[serde(default)]
    code: Option<String>,
    #[serde(default)]
    password: Option<String>,
    /// Token from the captcha widget; relayed to the bridge and never stored.
    #[serde(default)]
    captcha: Option<String>,
}

#[derive(Debug, Serialize)]
struct AccountLoginResponse {
    state: String,
    detail: String,
    /// Challenge to render when `state` is `captcha_required`.
    #[serde(skip_serializing_if = "Option::is_none")]
    captcha: Option<AccountLoginCaptcha>,
    /// How/where the next code is delivered; only set when the bridge knows.
    #[serde(skip_serializing_if = "Option::is_none")]
    method: Option<String>,
    /// Masked delivery target (e.g. `j***@gmail.com`), never a full address.
    #[serde(skip_serializing_if = "Option::is_none")]
    destination: Option<String>,
}

async fn account_login_start(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
) -> Result<Json<AccountLoginResponse>, AppError> {
    run_account_login(&state, &session.user, id, None).await
}

async fn account_login_verify(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Json(input): Json<AccountLoginVerifyInput>,
) -> Result<Json<AccountLoginResponse>, AppError> {
    run_account_login(&state, &session.user, id, Some(&input)).await
}

/// Shared implementation for the two-step code/password login. Only the bridge
/// ever sees a login code or password; the server just relays them and stores
/// the resulting session blob after `connected`.
async fn run_account_login(
    state: &AppState,
    user: &crate::models::User,
    id: Uuid,
    verify: Option<&AccountLoginVerifyInput>,
) -> Result<Json<AccountLoginResponse>, AppError> {
    let account = state
        .db
        .get_bridge_account(user.id, id)
        .await?
        .ok_or_else(|| AppError::account_not_found("account not found"))?;
    if !matches!(
        account.source,
        Source::Telegram | Source::Instagram | Source::Discord
    ) {
        return Err(AppError::conflict_code(
            "login_not_supported",
            "this source has no interactive login",
        ));
    }

    // Opening storage enforces the unlocked-vault requirement before any
    // credential is read or written.
    let storage = state.storage_for(user).await?;
    let credentials = storage.read_account_credentials(account.id, account.source)?;
    if account.source == Source::Discord {
        // A Discord sign-in always ends in a user session, so an account
        // created empty (in either mode) may start one; a bot token may not.
        if has_bot_token(&credentials) {
            return Err(AppError::conflict_code(
                "login_not_supported",
                "a Discord bot account cannot sign in as a person",
            ));
        }
    } else if credential_mode(&credentials)? != "user" {
        // Works for bots and token/password sources; only `user` mode has a
        // code/password conversation.
        return Err(AppError::conflict_code(
            "login_not_supported",
            "interactive login requires user mode",
        ));
    }
    let source = account.source.as_str().to_owned();
    let client = state.bridge_for(account.source);

    let result = match verify {
        None => {
            client
                .login_start_account(
                    account.id,
                    &AccountLoginStartRequest {
                        source,
                        credentials,
                    },
                )
                .await
        }
        Some(input) => {
            client
                .login_verify_account(
                    account.id,
                    &AccountLoginVerifyRequest {
                        source,
                        credentials,
                        code: input.code.clone(),
                        password: input.password.clone(),
                        captcha: input.captcha.clone(),
                    },
                )
                .await
        }
    }
    .map_err(login_bridge_error)?;

    if result.state == "connected" {
        persist_login_credentials(&storage, &account, result.credentials.as_ref())?;
        let updated = start_account_bridge(state, user, &account).await?;
        broadcast_account(state, user.id, &updated);
    } else if result.state == "error" {
        // A refused sign-in is terminal; `captcha_required` and `code_invalid`
        // are not, because the app answers them and calls verify again.
        // Leaving the row `connecting` keeps
        // Reconnect disabled and makes resume restarts and the account list
        // lie about a sign-in that will never finish on its own.
        let detail = result.detail.trim();
        let detail = if detail.is_empty() {
            "the bridge could not sign in"
        } else {
            detail
        };
        let updated = state
            .db
            .update_bridge_account(
                user.id,
                account.id,
                BridgeAccountUpdate {
                    status: Some(AccountStatus::Error),
                    last_error: Some(Some(one_line_detail(detail))),
                    ..BridgeAccountUpdate::default()
                },
            )
            .await?;
        broadcast_account(state, user.id, &updated);
    }

    Ok(Json(AccountLoginResponse {
        state: result.state,
        detail: result.detail,
        captcha: result.captcha,
        method: result
            .method
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty()),
        destination: result
            .destination
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty()),
    }))
}

#[derive(Debug, Serialize)]
struct AccountLoginQrResponse {
    state: String,
    /// Exact string to draw as a QR code; present while `state == "pending"`.
    #[serde(skip_serializing_if = "Option::is_none")]
    qr: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    expires_in: Option<u64>,
    /// Present only when the handshake could not start, so the UI can say why.
    #[serde(skip_serializing_if = "Option::is_none")]
    detail: Option<String>,
}

#[derive(Debug, Serialize)]
struct AccountLoginQrStatusResponse {
    state: String,
    detail: String,
}

/// Only Discord signs in out of band, with a code the phone app scans. A bot
/// token cannot become a user session, so such an account is refused instead of
/// being silently converted.
async fn discord_login_account(
    state: &AppState,
    user: &crate::models::User,
    id: Uuid,
) -> Result<(BridgeAccount, Arc<UserStorage>), AppError> {
    let account = state
        .db
        .get_bridge_account(user.id, id)
        .await?
        .ok_or_else(|| AppError::account_not_found("account not found"))?;
    if account.source != Source::Discord {
        return Err(AppError::conflict_code(
            "login_not_supported",
            "QR sign-in is only available for Discord",
        ));
    }
    // The scan itself is useless if the token cannot be stored afterwards, so
    // the vault must be open before the code is minted.
    let storage = state.storage_for(user).await?;
    let credentials = storage.read_account_credentials(account.id, account.source)?;
    if has_bot_token(&credentials) {
        return Err(AppError::conflict_code(
            "login_not_supported",
            "a Discord bot account cannot sign in as a person",
        ));
    }
    Ok((account, storage))
}

async fn account_login_qr_start(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
) -> Result<Json<AccountLoginQrResponse>, AppError> {
    let (account, _storage) = discord_login_account(&state, &session.user, id).await?;
    let result = state
        .bridge_for(account.source)
        .login_qr_start_account(
            account.id,
            &AccountLoginQrStartRequest {
                source: account.source.as_str().to_owned(),
            },
        )
        .await
        .map_err(login_bridge_error)?;
    let detail = result.detail.trim().to_owned();
    Ok(Json(AccountLoginQrResponse {
        state: result.state,
        qr: result.qr,
        expires_in: result.expires_in,
        detail: (!detail.is_empty()).then_some(detail),
    }))
}

/// Poll the QR handshake. `connected` is the only state that carries a token,
/// and it is persisted exactly like the code/password login before the account
/// is restarted with it.
async fn account_login_qr_status(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
) -> Result<Json<AccountLoginQrStatusResponse>, AppError> {
    let (account, storage) = discord_login_account(&state, &session.user, id).await?;
    let result = state
        .bridge_for(account.source)
        .login_qr_status_account(account.id)
        .await
        .map_err(login_bridge_error)?;
    if result.state == "connected" {
        persist_login_credentials(&storage, &account, result.credentials.as_ref())?;
        let updated = start_account_bridge(&state, &session.user, &account).await?;
        broadcast_account(&state, session.user.id, &updated);
    }
    Ok(Json(AccountLoginQrStatusResponse {
        state: result.state,
        detail: result.detail,
    }))
}

fn login_bridge_error(error: crate::bridge::BridgeError) -> AppError {
    match error {
        crate::bridge::BridgeError::Rejected {
            status: _, code, ..
        } if code.as_deref() == Some("login_not_supported") => AppError::conflict_code(
            "login_not_supported",
            "this source has no interactive login",
        ),
        crate::bridge::BridgeError::Rejected { status: 423, .. }
        | crate::bridge::BridgeError::Status { status: 423 } => {
            AppError::locked("the bridge session is locked")
        }
        other => other.into(),
    }
}

fn persist_login_credentials(
    storage: &UserStorage,
    account: &BridgeAccount,
    credentials: Option<&Value>,
) -> Result<(), AppError> {
    let blob = credentials
        .ok_or_else(|| AppError::bad_gateway("bridge did not return a session credential blob"))?;
    if !blob.is_object() {
        return Err(AppError::bad_gateway(
            "bridge returned an invalid credential blob",
        ));
    }
    if blob.to_string().len() >= CREDS_MAX_BYTES {
        return Err(AppError::payload_too_large("credentials are too large"));
    }
    storage.write_account_credentials(account.id, account.source, blob)
}

async fn stop_account(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
) -> Result<Json<BridgeAccount>, AppError> {
    let account = state
        .db
        .get_bridge_account(session.user.id, id)
        .await?
        .ok_or_else(|| AppError::account_not_found("account not found"))?;
    if let Err(error) = state
        .bridge_for(account.source)
        .stop_account(account.id)
        .await
    {
        tracing::debug!(kind = ?error, "bridge stop failed");
    }
    let account = state
        .db
        .update_bridge_account(
            session.user.id,
            id,
            BridgeAccountUpdate {
                status: Some(AccountStatus::Disconnected),
                last_error: Some(None),
                ..BridgeAccountUpdate::default()
            },
        )
        .await?;
    broadcast_account(&state, session.user.id, &account);
    Ok(Json(account))
}

async fn logout_account(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
) -> Result<Json<BridgeAccount>, AppError> {
    let account = state
        .db
        .get_bridge_account(session.user.id, id)
        .await?
        .ok_or_else(|| AppError::account_not_found("account not found"))?;
    if let Err(error) = state
        .bridge_for(account.source)
        .logout_account(account.id)
        .await
    {
        tracing::debug!(kind = ?error, "bridge logout failed");
    }
    let storage = state.storage_for(&session.user).await?;
    storage.delete_account_credentials(account.id)?;
    let account = state
        .db
        .update_bridge_account(
            session.user.id,
            id,
            BridgeAccountUpdate {
                status: Some(AccountStatus::Disconnected),
                remote_account_id: Some(None),
                last_error: Some(None),
                ..BridgeAccountUpdate::default()
            },
        )
        .await?;
    broadcast_account(&state, session.user.id, &account);
    Ok(Json(account))
}

#[derive(Debug, Deserialize)]
struct AccountPatch {
    display_name: Option<String>,
}

async fn patch_account(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Json(input): Json<AccountPatch>,
) -> Result<Json<BridgeAccount>, AppError> {
    let display_name = input
        .display_name
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
        .ok_or_else(|| AppError::bad_request("display_name cannot be empty"))?;
    if display_name.chars().count() > 100 {
        return Err(AppError::bad_request(
            "display_name must be at most 100 characters",
        ));
    }
    let account = state
        .db
        .update_bridge_account(
            session.user.id,
            id,
            BridgeAccountUpdate {
                display_name: Some(display_name),
                ..BridgeAccountUpdate::default()
            },
        )
        .await?;
    broadcast_account(&state, session.user.id, &account);
    Ok(Json(account))
}

async fn delete_account(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    // Resolve storage before deleting anything: if the vault is locked, the
    // request fails without leaving chats behind.
    let storage = state.storage_for(&session.user).await?;
    let account = state
        .db
        .get_bridge_account(session.user.id, id)
        .await?
        .ok_or_else(|| AppError::account_not_found("account not found"))?;
    if let Err(error) = state
        .bridge_for(account.source)
        .stop_account(account.id)
        .await
    {
        tracing::debug!(kind = ?error, "bridge stop failed during account delete");
    }
    // Delete the local conversations first: if the server-DB delete fails
    // afterwards the account row remains and the request can simply be retried.
    let chat_ids = storage.chat_ids_for_account(account.id).await?;
    storage.delete_account_chats_and_media(account.id).await?;
    storage.delete_account_credentials(account.id)?;
    if let Err(error) = state
        .db
        .delete_queue_for_chats(session.user.id, &chat_ids)
        .await
    {
        tracing::debug!(code = error.code(), "could not purge account queues");
    }
    state.db.delete_bridge_account(session.user.id, id).await?;
    // The per-user index still holds the removed chats; rebuilding on the next
    // search is cheaper than a targeted delete and cannot leave stale hits.
    state.search.drop_user(session.user.id).await;
    for chat_id in chat_ids {
        state.ws.broadcast(
            session.user.id,
            json!({"type": "chat.deleted", "data": {"chat_id": chat_id}}),
        );
    }
    Ok(Json(json!({"ok": true})))
}

/* ------------------------------------------------------------------------- */
/* Snooze, scheduled messages, and reminders                                 */
/* ------------------------------------------------------------------------- */

fn parse_future_time(raw: &str, field: &str) -> Result<DateTime<Utc>, AppError> {
    let at = DateTime::parse_from_rfc3339(raw.trim())
        .map_err(|_| AppError::bad_request(format!("invalid {field} timestamp")))?
        .with_timezone(&Utc);
    let now = now();
    if at <= now {
        return Err(AppError::bad_request(format!(
            "{field} must be in the future"
        )));
    }
    if at > now + chrono::Duration::days(366) {
        return Err(AppError::bad_request(format!(
            "{field} must be within one year"
        )));
    }
    Ok(at)
}

fn content_key(
    state: &AppState,
    user: &crate::models::User,
) -> Result<Option<crate::crypto::UserKey>, AppError> {
    match user.storage_mode {
        StorageMode::Plain => Ok(None),
        StorageMode::Encrypted => state
            .unlocks
            .key(user.id)
            .map(Some)
            .ok_or_else(|| AppError::locked("vault is locked; unlock to continue")),
    }
}

fn broadcast_scheduled_update(state: &AppState, user_id: Uuid, scheduled: &ScheduledMessage) {
    state.ws.broadcast(
        user_id,
        json!({
            "type": "scheduled.updated",
            "data": crate::scheduler::scheduled_event_data(scheduled),
        }),
    );
}

#[derive(Debug, Deserialize)]
struct SnoozeInput {
    until: String,
}

async fn snooze_chat(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Json(input): Json<SnoozeInput>,
) -> Result<Json<ChatDto>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let until = parse_future_time(&input.until, "until")?;
    let chat = storage.set_chat_snooze(id, Some(until)).await?;
    Ok(Json(
        broadcast_chat(&state, &storage, session.user.id, chat).await?,
    ))
}

async fn unsnooze_chat(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
) -> Result<Json<ChatDto>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let chat = storage.set_chat_snooze(id, None).await?;
    Ok(Json(
        broadcast_chat(&state, &storage, session.user.id, chat).await?,
    ))
}

#[derive(Debug, Deserialize)]
struct CreateScheduledInput {
    chat_id: Uuid,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    media_ids: Vec<Uuid>,
    #[serde(default)]
    reply_to: Option<Uuid>,
    #[serde(default)]
    thread_id: Option<String>,
    send_at: String,
    #[serde(default)]
    idempotency_key: Option<String>,
}

#[allow(clippy::too_many_lines)]
async fn create_scheduled_message(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Json(input): Json<CreateScheduledInput>,
) -> Result<(StatusCode, Json<ScheduledMessage>), AppError> {
    let storage = state.storage_for(&session.user).await?;
    let chat = load_chat(&storage, input.chat_id).await?;
    let (_source, _account, capabilities) =
        chat_capabilities(&state, session.user.id, &chat).await?;
    let send_at = parse_future_time(&input.send_at, "send_at")?;
    if !preference_flag(&state, session.user.id, "messaging.scheduler", true).await {
        return Err(AppError::forbidden(
            "scheduled messages are turned off in this account's settings",
        ));
    }

    if input.media_ids.len() > 1 {
        return Err(AppError::bad_request(
            "only one media attachment is supported",
        ));
    }
    if !input.media_ids.is_empty() && !capabilities.media && !capabilities.attachments {
        return Err(AppError::unsupported_capability(
            "this source does not support attachments",
        ));
    }
    if input.reply_to.is_some() && !capabilities.replies {
        return Err(AppError::unsupported_capability(
            "this source does not support replies",
        ));
    }
    if input.thread_id.is_some() && !capabilities.threads {
        return Err(AppError::unsupported_capability(
            "this source does not support threads",
        ));
    }
    if let Some(thread_id) = input.thread_id.as_deref() {
        if thread_id.trim().is_empty() || thread_id.chars().count() > 256 {
            return Err(AppError::bad_request("invalid thread_id"));
        }
    }
    let text = input
        .text
        .filter(|text| !text.trim().is_empty())
        .map(|text| text.trim().to_owned());
    if text
        .as_ref()
        .is_some_and(|text| text.chars().count() > 65_536)
    {
        return Err(AppError::bad_request("message text is too long"));
    }
    if let Some(media_id) = input.media_ids.first() {
        if storage.get_media(*media_id).await?.is_none() {
            return Err(AppError::not_found("media not found"));
        }
    }
    if let Some(reply_to) = input.reply_to {
        let replied = load_message(&storage, reply_to).await?;
        if replied.chat_id != chat.id {
            return Err(AppError::bad_request(
                "reply_to must belong to the same chat",
            ));
        }
    }
    if text.is_none() && input.media_ids.is_empty() {
        return Err(AppError::bad_request("a message needs text or media"));
    }
    let idempotency_key = input
        .idempotency_key
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty());
    if idempotency_key
        .as_ref()
        .is_some_and(|key| key.chars().count() > 128)
    {
        return Err(AppError::bad_request(
            "idempotency_key must be 1-128 characters",
        ));
    }
    let key = content_key(&state, &session.user)?;

    let scheduled = state
        .db
        .create_scheduled(
            &session.user,
            key.as_ref(),
            NewScheduled {
                id: Uuid::new_v4(),
                chat_id: chat.id,
                text,
                media_ids: input.media_ids,
                reply_to: input.reply_to,
                thread_id: input.thread_id.as_deref().map(str::trim).map(str::to_owned),
                send_at,
                idempotency_key,
            },
        )
        .await?;
    broadcast_scheduled_update(&state, session.user.id, &scheduled);
    Ok((StatusCode::CREATED, Json(scheduled)))
}

#[derive(Debug, Deserialize)]
struct ScheduledListQuery {
    status: Option<String>,
}

#[derive(Debug, Serialize)]
struct ScheduledListResponse {
    scheduled: Vec<ScheduledMessage>,
}

async fn list_scheduled_messages(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Query(query): Query<ScheduledListQuery>,
) -> Result<Json<ScheduledListResponse>, AppError> {
    let status = query
        .status
        .as_deref()
        .filter(|value| !value.trim().is_empty())
        .map(|value| {
            ScheduledStatus::parse(value.trim())
                .ok_or_else(|| AppError::bad_request("unknown scheduled status"))
        })
        .transpose()?;
    let _storage = state.storage_for(&session.user).await?;
    let key = content_key(&state, &session.user)?;
    let scheduled = state
        .db
        .list_scheduled(&session.user, key.as_ref(), status)
        .await?;
    Ok(Json(ScheduledListResponse { scheduled }))
}

#[derive(Debug, Deserialize)]
struct RescheduleInput {
    send_at: String,
}

async fn reschedule_scheduled_message(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Json(input): Json<RescheduleInput>,
) -> Result<Json<ScheduledMessage>, AppError> {
    let _storage = state.storage_for(&session.user).await?;
    let send_at = parse_future_time(&input.send_at, "send_at")?;
    let key = content_key(&state, &session.user)?;
    let scheduled = state
        .db
        .reschedule_scheduled(&session.user, key.as_ref(), id, send_at)
        .await?;
    broadcast_scheduled_update(&state, session.user.id, &scheduled);
    Ok(Json(scheduled))
}

async fn cancel_scheduled_message(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
) -> Result<Json<ScheduledMessage>, AppError> {
    let _storage = state.storage_for(&session.user).await?;
    let key = content_key(&state, &session.user)?;
    let scheduled = state
        .db
        .cancel_scheduled(&session.user, key.as_ref(), id)
        .await?;
    broadcast_scheduled_update(&state, session.user.id, &scheduled);
    Ok(Json(scheduled))
}

async fn retry_scheduled_message(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
) -> Result<Json<ScheduledMessage>, AppError> {
    let _storage = state.storage_for(&session.user).await?;
    let key = content_key(&state, &session.user)?;
    let scheduled = state
        .db
        .retry_scheduled(&session.user, key.as_ref(), id, crate::models::now_ms())
        .await?;
    broadcast_scheduled_update(&state, session.user.id, &scheduled);
    Ok(Json(scheduled))
}

#[derive(Debug, Deserialize)]
struct CreateReminderInput {
    at: String,
    #[serde(default)]
    note: Option<String>,
}

async fn create_message_reminder(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Json(input): Json<CreateReminderInput>,
) -> Result<(StatusCode, Json<Reminder>), AppError> {
    let storage = state.storage_for(&session.user).await?;
    let message = load_message(&storage, id).await?;
    let due_at = parse_future_time(&input.at, "at")?;
    let note = input
        .note
        .filter(|note| !note.trim().is_empty())
        .map(|note| note.trim().to_owned());
    if note
        .as_ref()
        .is_some_and(|note| note.chars().count() > 1000)
    {
        return Err(AppError::bad_request("reminder note is too long"));
    }
    let key = content_key(&state, &session.user)?;
    let reminder = state
        .db
        .create_reminder(
            &session.user,
            key.as_ref(),
            NewReminder {
                id: Uuid::new_v4(),
                message_id: message.id,
                chat_id: message.chat_id,
                note,
                due_at,
            },
        )
        .await?;
    Ok((StatusCode::CREATED, Json(reminder)))
}

#[derive(Debug, Deserialize)]
struct ReminderListQuery {
    include_done: Option<String>,
}

#[derive(Debug, Serialize)]
struct ReminderListResponse {
    reminders: Vec<Reminder>,
}

async fn list_reminders(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Query(query): Query<ReminderListQuery>,
) -> Result<Json<ReminderListResponse>, AppError> {
    let _storage = state.storage_for(&session.user).await?;
    let key = content_key(&state, &session.user)?;
    let reminders = state
        .db
        .list_reminders(
            &session.user,
            key.as_ref(),
            parse_optional_flag(query.include_done.as_deref()),
        )
        .await?;
    Ok(Json(ReminderListResponse { reminders }))
}

#[derive(Debug, Deserialize)]
struct UpdateReminderInput {
    #[serde(default)]
    at: Option<String>,
    /// Outer `None` leaves the note alone, `null` clears it.
    #[serde(default)]
    note: Option<Option<String>>,
    #[serde(default)]
    done: Option<bool>,
}

async fn update_reminder(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Json(input): Json<UpdateReminderInput>,
) -> Result<Json<Reminder>, AppError> {
    let _storage = state.storage_for(&session.user).await?;
    let due_at = input
        .at
        .as_deref()
        .map(|raw| parse_future_time(raw, "at"))
        .transpose()?;
    let note = input.note.map(|note| {
        note.map(|note| note.trim().to_owned())
            .filter(|note| !note.is_empty())
    });
    if note
        .as_ref()
        .and_then(Option::as_ref)
        .is_some_and(|note| note.chars().count() > 1000)
    {
        return Err(AppError::bad_request("reminder note is too long"));
    }
    let key = content_key(&state, &session.user)?;
    let reminder = state
        .db
        .update_reminder(&session.user, key.as_ref(), id, due_at, note, input.done)
        .await?;
    Ok(Json(reminder))
}

async fn delete_reminder(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let _storage = state.storage_for(&session.user).await?;
    if !state.db.delete_reminder(session.user.id, id).await? {
        return Err(AppError::not_found("reminder not found"));
    }
    Ok(Json(json!({"ok": true})))
}

/* ------------------------------------------------------------------------- */
/* Polls, search, export, and message actions                                */
/* ------------------------------------------------------------------------- */

#[allow(clippy::too_many_lines)]
async fn list_chat_participants(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let chat = load_chat(&storage, id).await?;
    let participants = chat_participants_for(&state, &session.user, &storage, &chat).await?;
    Ok(Json(json!({ "participants": participants })))
}

/* ------------------------------------------------------------------------- */
/* Group administration                                                      */
/* ------------------------------------------------------------------------- */

/// Digits of a network id, so a JID and a phone number compare equal.
fn network_digits(raw: &str) -> String {
    raw.chars().filter(char::is_ascii_digit).collect()
}

/// Every spelling of the signed-in account in a group: the personal JID and
/// the bare number. LIDs cannot be resolved here, so they stay unmatched.
fn group_self_ids(phone_number: Option<&str>) -> Vec<String> {
    let digits = phone_number.map(network_digits).unwrap_or_default();
    if digits.is_empty() {
        return Vec::new();
    }
    vec![format!("{digits}@s.whatsapp.net"), digits]
}

fn participant_is_self(participant: &ChatParticipant, self_ids: &[String]) -> bool {
    let id_digits = network_digits(
        participant
            .id
            .split('@')
            .next()
            .unwrap_or(participant.id.as_str()),
    );
    let phone_digits = participant.phone_number.as_deref().map(network_digits);
    self_ids.iter().any(|candidate| {
        candidate == &participant.id
            || candidate == &id_digits
            || phone_digits.as_deref() == Some(candidate.as_str())
    })
}

/// The caller's role in the group, exactly as stored from bridge metadata.
fn group_viewer_role(participants: &[ChatParticipant], self_ids: &[String]) -> Option<String> {
    participants
        .iter()
        .find(|participant| participant_is_self(participant, self_ids))
        .and_then(|participant| participant.admin.clone())
}

fn is_group_admin(role: Option<&str>) -> bool {
    matches!(role, Some("admin" | "superadmin"))
}

/// Load a group chat and prove the caller is an admin of it.
///
/// The server never trusts a client flag: the role comes from the participant
/// row the bridge stored. A member whose own network id cannot be matched (a
/// LID-only group, no connected session) fails closed instead of guessing.
async fn require_group_admin(
    state: &AppState,
    user_id: Uuid,
    storage: &UserStorage,
    id: Uuid,
) -> Result<(Chat, String, String), AppError> {
    let chat = load_chat(storage, id).await?;
    if chat.kind != ChatKind::Group {
        return Err(AppError::bad_request("this chat is not a group"));
    }
    // Only the legacy WhatsApp session exposes group admin calls; account
    // bridges (Telegram, Discord) have no group model yet.
    if chat.source != Source::Whatsapp || chat.account_id.is_some() {
        return Err(AppError::unsupported_capability(
            "group administration is not available for this chat",
        ));
    }
    let Some(remote_id) = chat.remote_id.clone() else {
        return Err(AppError::unsupported_capability(
            "this group has no network id",
        ));
    };
    let phone_number = current_whatsapp_status(state, user_id).await?.phone_number;
    let self_ids = group_self_ids(phone_number.as_deref());
    let participants = storage.list_chat_participants(chat.id).await?;
    let role = group_viewer_role(&participants, &self_ids);
    if !is_group_admin(role.as_deref()) {
        return Err(AppError::forbidden(
            "only a group admin can change this group",
        ));
    }
    Ok((chat, remote_id, role.unwrap_or_default()))
}

/// Store what the bridge answered and tell every client about it.
async fn finish_group_action(
    state: &AppState,
    storage: &UserStorage,
    user_id: Uuid,
    chat: Chat,
    metadata: BridgeGroupMetadata,
) -> Result<Json<Value>, AppError> {
    let mut chat = chat;
    if let Some(subject) = metadata
        .subject
        .as_deref()
        .map(str::trim)
        .filter(|subject| !subject.is_empty())
    {
        if chat.title != subject {
            chat = storage
                .update_chat_meta(chat.id, Some(subject), None, None, None, None, None, None)
                .await?;
        }
    }
    // A metadata answer always carries the full member list; a settings answer
    // that omitted it must not wipe the stored rows.
    let stored_participants = if metadata.participants.is_empty() {
        storage.list_chat_participants(chat.id).await?
    } else {
        let participants: Vec<ChatParticipant> = metadata
            .participants
            .iter()
            .filter(|participant| !participant.remote_id.is_empty())
            .map(|participant| ChatParticipant {
                id: participant.remote_id.clone(),
                name: participant
                    .name
                    .as_deref()
                    .map(str::trim)
                    .filter(|name| !name.is_empty())
                    .map(str::to_owned),
                phone_number: participant.phone_number.clone(),
                admin: participant
                    .admin
                    .as_deref()
                    .map(str::trim)
                    .filter(|admin| !admin.is_empty())
                    .map(str::to_owned),
            })
            .collect();
        storage
            .replace_chat_participants(chat.id, &participants)
            .await?;
        storage.list_chat_participants(chat.id).await?
    };
    state.ws.broadcast(
        user_id,
        json!({
            "type": "chat.participants",
            "data": { "chat_id": chat.id, "participants": stored_participants },
        }),
    );
    let dto = broadcast_chat(state, storage, user_id, chat).await?;
    Ok(Json(json!({
        "chat": dto,
        "group": {
            "remote_id": metadata.remote_id,
            "subject": metadata.subject,
            "description": metadata.description,
            "announce": metadata.announce,
            "locked": metadata.restrict,
            "approval_required": metadata.approval_required,
            "participants": stored_participants,
        }
    })))
}

async fn get_chat_group(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let (chat, remote_id, role) =
        require_group_admin(&state, session.user.id, &storage, id).await?;
    let metadata = state
        .bridge
        .group_metadata(session.user.id, &remote_id)
        .await?;
    let participants = storage.list_chat_participants(chat.id).await?;
    Ok(Json(json!({
        "chat_id": chat.id,
        "remote_id": metadata.remote_id,
        "subject": metadata.subject,
        "description": metadata.description,
        "announce": metadata.announce,
        "locked": metadata.restrict,
        "approval_required": metadata.approval_required,
        "viewer_admin": role,
        "participants": participants,
    })))
}

#[derive(Debug, Deserialize)]
struct GroupSubjectInput {
    subject: String,
}

async fn update_chat_group_subject(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Json(input): Json<GroupSubjectInput>,
) -> Result<Json<Value>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let (chat, remote_id, _) = require_group_admin(&state, session.user.id, &storage, id).await?;
    let subject = input.subject.trim();
    if subject.is_empty() || subject.chars().count() > 100 {
        return Err(AppError::bad_request("group name must be 1-100 characters"));
    }
    let metadata = state
        .bridge
        .update_group_subject(session.user.id, &remote_id, subject)
        .await?;
    finish_group_action(&state, &storage, session.user.id, chat, metadata).await
}

#[derive(Debug, Deserialize)]
struct GroupDescriptionInput {
    description: String,
}

async fn update_chat_group_description(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Json(input): Json<GroupDescriptionInput>,
) -> Result<Json<Value>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let (chat, remote_id, _) = require_group_admin(&state, session.user.id, &storage, id).await?;
    if input.description.chars().count() > 2_048 {
        return Err(AppError::bad_request(
            "group description must be at most 2048 characters",
        ));
    }
    let metadata = state
        .bridge
        .update_group_description(session.user.id, &remote_id, input.description.trim())
        .await?;
    finish_group_action(&state, &storage, session.user.id, chat, metadata).await
}

#[derive(Debug, Deserialize)]
struct GroupParticipantsInput {
    action: String,
    participants: Vec<String>,
}

async fn update_chat_group_participants(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Json(input): Json<GroupParticipantsInput>,
) -> Result<Json<Value>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let (chat, remote_id, _) = require_group_admin(&state, session.user.id, &storage, id).await?;
    if !matches!(
        input.action.as_str(),
        "add" | "remove" | "promote" | "demote"
    ) {
        return Err(AppError::bad_request(
            "action must be add, remove, promote or demote",
        ));
    }
    if input.participants.is_empty() || input.participants.len() > 100 {
        return Err(AppError::bad_request(
            "participants must name 1-100 members",
        ));
    }
    if input
        .participants
        .iter()
        .any(|participant| participant.trim().is_empty() || participant.chars().count() > 256)
    {
        return Err(AppError::bad_request("invalid participant id"));
    }
    let metadata = state
        .bridge
        .update_group_participants(
            session.user.id,
            &remote_id,
            &input.participants,
            &input.action,
        )
        .await?;
    finish_group_action(&state, &storage, session.user.id, chat, metadata).await
}

#[derive(Debug, Deserialize)]
struct GroupSettingsInput {
    #[serde(default)]
    announcement: Option<bool>,
    #[serde(default)]
    locked: Option<bool>,
    #[serde(default)]
    approval_required: Option<bool>,
}

async fn update_chat_group_settings(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Json(input): Json<GroupSettingsInput>,
) -> Result<Json<Value>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let (chat, remote_id, _) = require_group_admin(&state, session.user.id, &storage, id).await?;
    if input.announcement.is_none() && input.locked.is_none() && input.approval_required.is_none() {
        return Err(AppError::bad_request(
            "at least one group setting is required",
        ));
    }
    let metadata = state
        .bridge
        .update_group_settings(
            session.user.id,
            &remote_id,
            input.announcement,
            input.locked,
            input.approval_required,
        )
        .await?;
    finish_group_action(&state, &storage, session.user.id, chat, metadata).await
}

async fn leave_chat_group(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let (chat, remote_id, _) = require_group_admin(&state, session.user.id, &storage, id).await?;
    state
        .bridge
        .leave_group(session.user.id, &remote_id)
        .await?;
    Ok(Json(json!({ "ok": true, "chat_id": chat.id })))
}

/// Leave a group from the conversation sheet. Unlike the legacy admin route
/// above, any member may leave. The network call runs first; only after the
/// bridge accepts does the chat get tombstoned locally, broadcast as deleted,
/// and hidden from `/chats`, `/bootstrap` and `/sync`.
async fn leave_chat(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let chat = load_chat(&storage, id).await?;
    // Idempotent: a retried request on an already-left chat stays successful.
    if chat.left_at.is_some() {
        return Ok(Json(json!({ "ok": true, "chat_id": chat.id })));
    }
    if chat.kind != ChatKind::Group {
        return Err(AppError::bad_request("this chat is not a group"));
    }
    let local = crate::local::is_local_chat(&chat);
    if !local {
        let remote_id = chat
            .remote_id
            .as_deref()
            .ok_or_else(|| AppError::unsupported_capability("this group has no network id"))?;
        let (source, account, _capabilities) =
            chat_capabilities(&state, session.user.id, &chat).await?;
        if source == Source::Whatsapp {
            // WhatsApp's legacy session owns the group admin/leave route.
            state.bridge.leave_group(session.user.id, remote_id).await?;
        } else if let Some(account) = account {
            state
                .bridge_for(source)
                .leave_account(account.id, remote_id)
                .await?;
        } else {
            return Err(AppError::unsupported_capability(
                "this group has no connected account to leave on the network",
            ));
        }
    }
    let chat = storage.mark_chat_left(chat.id).await?;
    state.ws.broadcast(
        session.user.id,
        json!({"type": "chat.deleted", "data": {"chat_id": chat.id}}),
    );
    Ok(Json(json!({ "ok": true, "chat_id": chat.id })))
}

async fn create_chat_poll(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Json(input): Json<PollCreateInput>,
) -> Result<(StatusCode, Json<Message>), AppError> {
    let storage = state.storage_for(&session.user).await?;
    let chat = load_chat(&storage, id).await?;
    let (source, account, capabilities) = chat_capabilities(&state, session.user.id, &chat).await?;
    if !capabilities.supports_polls() {
        return Err(AppError::unsupported_capability(
            "this source does not support polls",
        ));
    }
    let draft = parse_poll_draft(&input)?;
    if !preference_flag(&state, session.user.id, "messaging.local_polls", true).await {
        return Err(AppError::forbidden(
            "polls are turned off in this account's settings",
        ));
    }
    let native = chat_native_polls(&state, session.user.id, &chat).await?;
    let poll = build_poll(draft, native);

    let message = storage
        .insert_message(NewMessage {
            id: None,
            chat_id: chat.id,
            remote_id: None,
            sender_id: Some(session.user.id.to_string()),
            sender_name: Some(session.user.username.clone()),
            sender_avatar: None,
            direction: Direction::Outgoing,
            kind: MessageKind::Poll,
            text: Some(poll.question.clone()),
            media_id: None,
            timestamp: now(),
            view_once: false,
            reply_to: None,
            status: DeliveryStatus::Pending,
            raw_metadata: None,
            poll: Some(poll.clone()),
            thread_id: None,
            source,
            account_id: chat.account_id,
        })
        .await?;

    index_message(&state, session.user.id, &storage, &message).await;

    let summary = if poll.native {
        poll.question.clone()
    } else {
        UserStorage::poll_summary(&poll)
    };
    let delivery = if crate::local::is_local_chat(&chat) {
        Ok(crate::bridge::SendResult {
            remote_message_id: String::new(),
            timestamp: now().to_rfc3339(),
        })
    } else if let (Some(account), Some(remote_id)) = (account.as_ref(), chat.remote_id.as_deref()) {
        let request = AccountSendRequest {
            remote_id: remote_id.to_owned(),
            kind: MessageKind::Poll.as_str().to_owned(),
            text: Some(summary),
            media: None,
            poll: if poll.native { Some(poll) } else { None },
            view_once: false,
            reply_to: None,
            thread_id: None,
            mentions: Vec::new(),
        };
        state
            .bridge_for(source)
            .send_account(account.id, &request)
            .await
    } else if let Some(remote_id) = chat.remote_id.as_deref() {
        let request = SendMessageRequest {
            remote_id: remote_id.to_owned(),
            text: Some(summary),
            reply_to_remote_id: None,
            view_once: false,
            media: None,
            poll: poll.native.then(|| poll.clone()),
            mentions: Vec::new(),
        };
        state.bridge.send_message(session.user.id, &request).await
    } else {
        Ok(crate::bridge::SendResult {
            remote_message_id: String::new(),
            timestamp: now().to_rfc3339(),
        })
    };

    let message = match delivery {
        Ok(result) => {
            let owner = if result.remote_message_id.is_empty() {
                // Local delivery is synchronous and gets no receipt.
                storage.set_status(message.id, DeliveryStatus::Sent).await?;
                message.id
            } else {
                // A bridge id is not an ack; leave it pending for handle_receipt.
                storage
                    .set_remote_id(message.id, &result.remote_message_id)
                    .await?
            };
            load_message(&storage, owner).await?
        }
        Err(error) => {
            tracing::debug!(kind = ?error, "bridge poll send failed");
            storage
                .set_status(message.id, DeliveryStatus::Failed)
                .await?;
            load_message(&storage, message.id).await?
        }
    };

    broadcast_message(&state, session.user.id, "message.new", &message);
    if let Some(poll) = &message.poll {
        broadcast_poll(&state, session.user.id, &message, poll);
    }
    broadcast_chat(&state, &storage, session.user.id, chat).await?;
    Ok((StatusCode::CREATED, Json(message)))
}

async fn get_message_poll(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
) -> Result<Json<Poll>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let poll = storage
        .get_poll(id)
        .await?
        .ok_or_else(|| AppError::not_found("message has no poll"))?;
    Ok(Json(poll))
}

#[derive(Debug, Deserialize)]
struct VoteInput {
    option_ids: Vec<String>,
}

async fn vote_message(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Json(input): Json<VoteInput>,
) -> Result<Json<Poll>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let message = load_message(&storage, id).await?;
    let chat = load_chat(&storage, message.chat_id).await?;
    let (source, account, _capabilities) =
        chat_capabilities(&state, session.user.id, &chat).await?;
    // A native poll only gets a network vote when the bridge can cast it as this
    // deployment's own WhatsApp identity: either the paired account that owns
    // the chat (`/accounts/:id/vote`) or the legacy bridge session the chats
    // belong to (`/sessions/:userId/messages/vote`). Both routes also need the
    // chat and the poll to have reached the network; without remote ids there is
    // nothing to attach a ballot to, so such a poll keeps the storage refusal.
    let native_poll = message.poll.as_ref().is_some_and(|poll| poll.native);
    let chat_remote_id = chat.remote_id.as_deref();
    let message_remote_id = storage.get_remote_id(id).await?;
    let native_vote_supported = native_poll
        && source.supports_bot_voting()
        && chat_remote_id.is_some()
        && message_remote_id.is_some();

    // Validate the stored poll before casting: a ballot this server would
    // refuse (closed, expired, unknown option, too many choices on a
    // single-choice poll) must never reach WhatsApp and change the network
    // poll while the caller gets an error.
    storage
        .validate_vote(id, &input.option_ids, native_vote_supported)
        .await?;
    let option_texts: Vec<String> = input
        .option_ids
        .iter()
        .map(|option_id| {
            message
                .poll
                .as_ref()
                .and_then(|poll| poll.options.iter().find(|option| &option.id == option_id))
                .map_or_default(|option| option.text.clone())
        })
        .collect();

    let poll_timestamp_ms = Some(message.timestamp.timestamp_millis());
    // Cast the network ballot before storing the local one: if WhatsApp (or
    // the bridge) rejects it, the caller must get the real error instead of a
    // 200 for a vote that never left this server.
    if let (Some(remote_id), Some(message_remote_id), true) = (
        chat_remote_id,
        message_remote_id.as_deref(),
        native_vote_supported,
    ) {
        match account.as_ref() {
            Some(account) => {
                state
                    .bridge_for(source)
                    .vote_account(
                        account.id,
                        remote_id,
                        message_remote_id,
                        &input.option_ids,
                        &option_texts,
                        poll_timestamp_ms,
                    )
                    .await?
            }
            // Legacy WhatsApp chats have no account row; their ballot goes
            // through the user's bridge session, like mute and reactions.
            None => {
                state
                    .bridge
                    .vote(
                        session.user.id,
                        remote_id,
                        message_remote_id,
                        &input.option_ids,
                        &option_texts,
                        poll_timestamp_ms,
                    )
                    .await?
            }
        }
    }

    let (message, poll) = storage
        .vote_poll(
            id,
            &input.option_ids,
            &session.user.id.to_string(),
            Some(&session.user.username),
            native_vote_supported,
        )
        .await?;

    broadcast_message(&state, session.user.id, "message.updated", &message);
    broadcast_poll(&state, session.user.id, &message, &poll);
    Ok(Json(poll))
}

async fn close_message_poll(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
) -> Result<Json<Poll>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let message = load_message(&storage, id).await?;
    let chat = load_chat(&storage, message.chat_id).await?;
    let (source, account, _capabilities) =
        chat_capabilities(&state, session.user.id, &chat).await?;

    if let Some(poll) = &message.poll {
        if poll.native {
            if let (Some(account), Some(remote_id), Some(message_remote_id)) = (
                account.as_ref(),
                chat.remote_id.as_deref(),
                storage.get_remote_id(id).await?,
            ) {
                if let Err(error) = state
                    .bridge_for(source)
                    .close_poll_account(account.id, remote_id, &message_remote_id)
                    .await
                {
                    tracing::debug!(kind = ?error, "bridge poll close failed");
                }
            }
        }
    }

    let (message, poll) = storage.close_poll(id).await?;
    broadcast_message(&state, session.user.id, "message.updated", &message);
    broadcast_poll(&state, session.user.id, &message, &poll);
    Ok(Json(poll))
}

#[derive(Debug, Deserialize)]
struct SearchQuery {
    q: String,
    source: Option<String>,
    account_id: Option<Uuid>,
    chat_id: Option<Uuid>,
    kind: Option<String>,
    has_media: Option<String>,
    starred: Option<String>,
    is_group: Option<String>,
    since: Option<String>,
    until: Option<String>,
    limit: Option<u32>,
    offset: Option<u32>,
    include_deleted: Option<String>,
}

#[derive(Debug, Serialize)]
struct SearchChatRef {
    id: Uuid,
    title: String,
    kind: ChatKind,
    source: &'static str,
    account_id: Option<Uuid>,
}

#[derive(Debug, Serialize)]
struct SearchResponse {
    /// Kept for older clients that only read `messages`.
    messages: Vec<Message>,
    /// Snippets keyed by message id, with `\u0001`/`\u0002` highlight markers.
    snippets: std::collections::HashMap<String, String>,
    /// Chat metadata keyed by chat id, so results can render without a chat list.
    chats: std::collections::HashMap<String, SearchChatRef>,
    /// `index` for the in-memory FTS5 index, `scan` for the decrypt fallback.
    mode: &'static str,
    indexed_messages: usize,
    has_more: bool,
    next_offset: Option<u32>,
}

fn parse_optional_bool(value: Option<&str>) -> Option<bool> {
    value.map(parse_flag)
}

fn parse_time_filter(value: Option<&str>) -> Result<Option<i64>, AppError> {
    let Some(value) = value.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(None);
    };
    if let Ok(milliseconds) = value.parse::<i64>() {
        return Ok(Some(milliseconds));
    }
    DateTime::parse_from_rfc3339(value)
        .map(|time| Some(time.timestamp_millis()))
        .map_err(|_| AppError::bad_request("time filters must be RFC 3339 or epoch milliseconds"))
}

async fn search_messages(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Query(query): Query<SearchQuery>,
) -> Result<Json<SearchResponse>, AppError> {
    // Storage is already scoped to the authenticated user, so every role can
    // search their own messages. There is no cross-user owner backdoor.
    let source = query
        .source
        .as_deref()
        .filter(|value| !value.trim().is_empty())
        .map(|value| {
            Source::parse(value.trim())
                .ok_or_else(|| AppError::bad_request("unknown source filter"))
        })
        .transpose()?;
    let kind = query
        .kind
        .as_deref()
        .filter(|value| !value.trim().is_empty())
        .map(|value| {
            MessageKind::parse(value.trim())
                .ok_or_else(|| AppError::bad_request("unknown message kind filter"))
        })
        .transpose()?;
    let filters = SearchFilters {
        source,
        account_id: query.account_id,
        chat_id: query.chat_id,
        kind,
        has_media: parse_optional_bool(query.has_media.as_deref()),
        starred: parse_optional_bool(query.starred.as_deref()),
        is_group: parse_optional_bool(query.is_group.as_deref()),
        since_ms: parse_time_filter(query.since.as_deref())?,
        until_ms: parse_time_filter(query.until.as_deref())?,
    };
    let include_deleted = parse_optional_flag(query.include_deleted.as_deref());
    let limit = query.limit.unwrap_or(50).clamp(1, 200);
    let offset = query.offset.unwrap_or(0).min(100_000);
    let needle = query.q.trim().to_owned();
    if needle.is_empty() {
        return Err(AppError::bad_request("search query cannot be empty"));
    }

    let storage = state.storage_for(&session.user).await?;

    // Trigram FTS cannot match fewer than three characters; use the bounded
    // decrypt scan for those queries and whenever the index is unavailable.
    if needle.chars().count() >= crate::search::MIN_INDEXED_QUERY_CHARS {
        match state
            .search
            .ensure(session.user.id, Arc::clone(&storage))
            .await
        {
            Ok(index) => {
                match index
                    .search(
                        &needle,
                        &filters,
                        limit.saturating_add(1),
                        offset,
                        include_deleted,
                    )
                    .await
                {
                    Ok(hits) => {
                        let limit_rows = usize::try_from(limit).unwrap_or(usize::MAX);
                        let indexed_messages = index.document_count();
                        let mut messages = Vec::with_capacity(limit_rows);
                        let mut snippets = std::collections::HashMap::new();
                        let mut chats = std::collections::HashMap::new();
                        for hit in &hits {
                            let Some(message) = storage.get_message(hit.message_id).await? else {
                                continue;
                            };
                            // A stale index entry (deleted message, removed
                            // account, or a message later marked view-once)
                            // must not leak content or make an empty page
                            // claim to have more results.
                            if message.view_once || (message.deleted && !include_deleted) {
                                continue;
                            }
                            messages.push(message);
                            if messages.len() > limit_rows {
                                break;
                            }
                            let message = messages.last().expect("just pushed");
                            snippets.insert(message.id.to_string(), hit.snippet.clone());
                            chats.entry(message.chat_id.to_string()).or_insert_with(|| {
                                SearchChatRef {
                                    id: hit.chat_id,
                                    title: hit.chat_title.clone(),
                                    kind: hit.chat_kind,
                                    source: message.source.as_str(),
                                    account_id: message.account_id,
                                }
                            });
                        }
                        let has_more = messages.len() > limit_rows;
                        messages.truncate(limit_rows);
                        return Ok(Json(SearchResponse {
                            messages,
                            snippets,
                            chats,
                            mode: "index",
                            indexed_messages,
                            has_more,
                            next_offset: has_more.then(|| offset.saturating_add(limit)),
                        }));
                    }
                    Err(error) => {
                        tracing::warn!(error = %error, "search index query failed; scanning");
                    }
                }
            }
            Err(error) if error.code() == "index_building" => return Err(error),
            Err(error) => {
                tracing::warn!(error = %error, "search index unavailable; scanning");
            }
        }
    }

    let mut messages = storage
        .search_messages_filtered(
            &needle,
            &filters,
            limit.saturating_add(1),
            offset,
            include_deleted,
        )
        .await?;
    let has_more = messages.len() > usize::try_from(limit).unwrap_or(usize::MAX);
    messages.truncate(usize::try_from(limit).unwrap_or(usize::MAX));
    let mut snippets = std::collections::HashMap::new();
    let mut chats = std::collections::HashMap::new();
    for message in &messages {
        if let Some(text) = &message.text {
            snippets.insert(
                message.id.to_string(),
                crate::search::make_snippet(text, &needle),
            );
        }
        let chat_key = message.chat_id.to_string();
        if let std::collections::hash_map::Entry::Vacant(entry) = chats.entry(chat_key) {
            if let Some(chat) = storage.get_chat(message.chat_id).await? {
                entry.insert(SearchChatRef {
                    id: chat.id,
                    title: chat.title,
                    kind: chat.kind,
                    source: chat.source.as_str(),
                    account_id: chat.account_id,
                });
            }
        }
    }
    Ok(Json(SearchResponse {
        messages,
        snippets,
        chats,
        mode: "scan",
        indexed_messages: 0,
        has_more,
        next_offset: has_more.then(|| offset.saturating_add(limit)),
    }))
}

#[derive(Debug, Deserialize)]
struct MessageContextQuery {
    before: Option<u32>,
    after: Option<u32>,
}

async fn message_context(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Query(query): Query<MessageContextQuery>,
) -> Result<Json<crate::models::MessageContext>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let context = storage
        .message_context(
            id,
            query.before.unwrap_or(25).min(200),
            query.after.unwrap_or(25).min(200),
        )
        .await?;
    Ok(Json(context))
}

/// Best-effort incremental index update after a message mutation. Index
/// absence or a build in progress is fine: the next build reads storage.
pub(crate) async fn index_message(
    state: &AppState,
    user_id: Uuid,
    storage: &UserStorage,
    message: &Message,
) {
    let Ok(Some(chat)) = storage.get_chat(message.chat_id).await else {
        return;
    };
    if let Some(document) = SearchDocument::from_message(message, &chat.title, chat.kind) {
        state.search.upsert_message(user_id, document).await;
    }
}

/* ------------------------------------------------------------------------- */
/* Rules                                                                     */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Serialize)]
struct RulesResponse {
    rules: Vec<Rule>,
}

#[derive(Debug, Deserialize)]
struct RuleInput {
    name: String,
    #[serde(default = "default_true")]
    enabled: bool,
    #[serde(default)]
    position: Option<i64>,
    conditions: Value,
    actions: Value,
}

const fn default_true() -> bool {
    true
}

#[derive(Debug, Deserialize, Default)]
struct RulePatchInput {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    enabled: Option<bool>,
    #[serde(default)]
    position: Option<i64>,
    #[serde(default)]
    conditions: Option<Value>,
    #[serde(default)]
    actions: Option<Value>,
}

fn validate_rule_name(name: &str) -> Result<(), AppError> {
    if name.trim().is_empty() || name.chars().count() > 120 {
        return Err(AppError::bad_request("rule name must be 1-120 characters"));
    }
    Ok(())
}

async fn list_rules(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<RulesResponse>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    Ok(Json(RulesResponse {
        rules: storage.list_rules().await?,
    }))
}

async fn create_rule(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Json(input): Json<RuleInput>,
) -> Result<(StatusCode, Json<Rule>), AppError> {
    let name = input.name.trim();
    validate_rule_name(name)?;
    rules::validate_rule_document(&input.conditions, &input.actions)?;
    let storage = state.storage_for(&session.user).await?;
    let rule = storage
        .create_rule(RuleDraft {
            name: name.to_owned(),
            enabled: input.enabled,
            position: input.position,
            conditions: input.conditions,
            actions: input.actions,
        })
        .await?;
    state.rules.invalidate(session.user.id).await;
    Ok((StatusCode::CREATED, Json(rule)))
}

async fn get_rule(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
) -> Result<Json<Rule>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    storage
        .get_rule(id)
        .await?
        .map(Json)
        .ok_or_else(|| AppError::not_found("rule not found"))
}

async fn patch_rule(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Json(input): Json<RulePatchInput>,
) -> Result<Json<Rule>, AppError> {
    if let Some(name) = input.name.as_deref() {
        validate_rule_name(name)?;
    }
    if let Some(conditions) = &input.conditions {
        rules::parse_conditions(conditions)?;
    }
    if let Some(actions) = &input.actions {
        rules::parse_actions(actions)?;
    }
    let storage = state.storage_for(&session.user).await?;
    let patch = RulePatch {
        name: input.name.map(|name| name.trim().to_owned()),
        enabled: input.enabled,
        position: input.position,
        conditions: input.conditions,
        actions: input.actions,
    };
    let rule = storage.update_rule(id, patch).await?;
    state.rules.invalidate(session.user.id).await;
    Ok(Json(rule))
}

async fn enable_rule(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Json(input): Json<EnableRuleInput>,
) -> Result<Json<Rule>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let rule = storage
        .update_rule(
            id,
            RulePatch {
                enabled: Some(input.enabled),
                ..RulePatch::default()
            },
        )
        .await?;
    state.rules.invalidate(session.user.id).await;
    Ok(Json(rule))
}

#[derive(Debug, Deserialize)]
struct EnableRuleInput {
    enabled: bool,
}

async fn delete_rule(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    let storage = state.storage_for(&session.user).await?;
    if !storage.delete_rule(id).await? {
        return Err(AppError::not_found("rule not found"));
    }
    state.rules.invalidate(session.user.id).await;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Debug, Deserialize)]
struct ReorderRulesInput {
    ids: Vec<Uuid>,
}

async fn reorder_rules(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Json(input): Json<ReorderRulesInput>,
) -> Result<Json<Value>, AppError> {
    if input.ids.len() > rules::MAX_RULES {
        return Err(AppError::bad_request("too many rule ids"));
    }
    let mut seen = std::collections::HashSet::new();
    if input.ids.iter().any(|id| !seen.insert(*id)) {
        return Err(AppError::bad_request("duplicate rule id"));
    }
    let storage = state.storage_for(&session.user).await?;
    // Validate ownership before writing any position.
    for id in &input.ids {
        if storage.get_rule(*id).await?.is_none() {
            return Err(AppError::not_found("rule not found"));
        }
    }
    storage.reorder_rules(&input.ids).await?;
    state.rules.invalidate(session.user.id).await;
    Ok(Json(json!({"ok": true})))
}

async fn list_rule_runs(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Query(query): Query<RuleRunsQuery>,
) -> Result<Json<RuleRunsResponse>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    if storage.get_rule(id).await?.is_none() {
        return Err(AppError::not_found("rule not found"));
    }
    Ok(Json(RuleRunsResponse {
        runs: storage
            .list_rule_runs(id, query.limit.unwrap_or(50))
            .await?,
    }))
}

#[derive(Debug, Deserialize)]
struct RuleRunsQuery {
    limit: Option<u32>,
}

#[derive(Debug, Serialize)]
struct RuleRunsResponse {
    runs: Vec<RuleRun>,
}

#[derive(Debug, Deserialize)]
struct RulePreviewInput {
    conditions: Value,
    #[serde(default)]
    actions: Option<Value>,
    #[serde(default)]
    limit: Option<u32>,
}

#[derive(Debug, Serialize)]
struct RulePreviewResponse {
    sampled: u32,
    matched: u32,
    samples: Vec<RulePreviewSample>,
}

#[derive(Debug, Serialize)]
struct RulePreviewSample {
    message_id: Uuid,
    chat_id: Uuid,
    chat_title: String,
    sender: String,
    preview: String,
    timestamp: DateTime<Utc>,
    actions: Vec<String>,
}

async fn preview_rules(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Json(input): Json<RulePreviewInput>,
) -> Result<Json<RulePreviewResponse>, AppError> {
    let conditions: ConditionSet = rules::parse_conditions(&input.conditions)?;
    let actions: Option<ActionSet> = input
        .actions
        .as_ref()
        .map(rules::parse_actions)
        .transpose()?;
    let limit = input.limit.unwrap_or(50).clamp(1, 200);
    let storage = state.storage_for(&session.user).await?;
    let recent = storage.recent_messages(limit).await?;
    let mut samples = Vec::new();
    for item in &recent {
        let context = rules::MatchContext {
            message: &item.message,
            chat: &item.chat,
        };
        if !rules::matches(&conditions, &context) {
            continue;
        }
        samples.push(RulePreviewSample {
            message_id: item.message.id,
            chat_id: item.chat.id,
            chat_title: item.chat.title.clone(),
            sender: item.message.sender_id.clone(),
            preview: message_preview(&item.message).unwrap_or_default(),
            timestamp: item.message.timestamp,
            actions: actions
                .as_ref()
                .map(|actions| actions.actions.iter().map(rules::Action::audit).collect())
                .unwrap_or_default(),
        });
    }
    Ok(Json(RulePreviewResponse {
        sampled: u32::try_from(recent.len()).unwrap_or(u32::MAX),
        matched: u32::try_from(samples.len()).unwrap_or(u32::MAX),
        samples,
    }))
}

#[derive(Debug, Deserialize)]
struct ExportQuery {
    format: Option<String>,
    include_deleted: Option<String>,
    include_media: Option<String>,
}

fn escape_html(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

async fn export_chat(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Query(query): Query<ExportQuery>,
) -> Result<Response, AppError> {
    // `storage_for` is scoped to the authenticated user, so every account can
    // export its own chats. There is no cross-user owner backdoor; the owner
    // gate this used to carry was simply wrong.
    let storage = state.storage_for(&session.user).await?;
    let chat = load_chat(&storage, id).await?;
    let messages = storage
        .export_messages(id, parse_optional_flag(query.include_deleted.as_deref()))
        .await?;
    let format = query.format.as_deref().unwrap_or("json");
    match format {
        "json" => Ok(Json(json!({"chat": chat, "messages": messages})).into_response()),
        "html" => {
            let mut body = String::from(
                "<!doctype html><html><head><meta charset=\"utf-8\"><title>ppipac export</title></head><body>",
            );
            body.push_str(&format!("<h1>{}</h1><ol>", escape_html(&chat.title)));
            for message in &messages {
                let text = message.text.as_deref().unwrap_or("[non-text message]");
                body.push_str(&format!(
                    "<li><strong>{}</strong> <time>{}</time><p>{}</p></li>",
                    escape_html(&message.sender_id),
                    escape_html(&message.timestamp.to_rfc3339()),
                    escape_html(text),
                ));
            }
            body.push_str("</ol></body></html>");
            let mut response = body.into_response();
            response.headers_mut().insert(
                CONTENT_TYPE,
                HeaderValue::from_static("text/html; charset=utf-8"),
            );
            response
                .headers_mut()
                .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
            Ok(response)
        }
        _ => Err(AppError::bad_request("format must be json or html")),
    }
}

/// Whole-account backup for the authenticated user.
///
/// Every chat and its messages are read from the caller's own storage, so the
/// response can never contain another account's data. Deleted rows are
/// included by default (`include_deleted=1` is the explicit form; pass `0` to
/// leave retained content out) because a backup that silently drops the
/// archive is not a backup. Media metadata is always present; the bytes are
/// added as base64 only with `include_media=1`, which makes the file much
/// larger.
///
/// This is an export, not a restore: there is no import endpoint yet, and the
/// manual says so.
async fn export_account(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Query(query): Query<ExportQuery>,
) -> Result<Response, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let include_deleted = query.include_deleted.as_deref().map_or(true, parse_flag);
    let include_media = parse_optional_flag(query.include_media.as_deref());

    let chats = storage.list_chats_with_last_message().await?;
    let mut exported = Vec::with_capacity(chats.len());
    let mut media_items = Vec::new();
    let mut seen_media = std::collections::HashSet::new();

    for entry in chats {
        let messages = storage
            .export_messages(entry.chat.id, include_deleted)
            .await?;
        if include_media {
            for message in &messages {
                let Some(media) = message.media.as_ref() else {
                    continue;
                };
                if !seen_media.insert(media.id) {
                    continue;
                }
                match storage.read_media_bytes(media.id).await {
                    Ok((meta, bytes)) => media_items.push(json!({
                        "id": meta.id,
                        "kind": meta.kind,
                        "mime_type": meta.mime_type,
                        "file_name": meta.file_name,
                        "size_bytes": meta.size_bytes,
                        "sha256": meta.sha256,
                        "bytes_base64": BASE64.encode(&bytes),
                    })),
                    Err(error) => tracing::debug!(
                        code = error.code(),
                        media = %media.id,
                        "could not include media in an account export"
                    ),
                }
            }
        }
        exported.push(json!({"chat": entry.chat, "messages": messages}));
    }

    let preferences = crate::prefs::resolve(&state.db.user_preferences(session.user.id).await?);
    let body = json!({
        "format": "ppipac-backup",
        "version": 1,
        "exported_at": Utc::now().to_rfc3339_opts(SecondsFormat::Secs, true),
        "user": {
            "id": session.user.id,
            "username": session.user.username,
            "role": session.user.role,
            "created_at": session.user.created_at,
        },
        "preferences": preferences,
        "include_deleted": include_deleted,
        "include_media": include_media,
        "chats": exported,
        "media": media_items,
    });

    let safe_name: String = session
        .user
        .username
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let filename = format!(
        "ppipac-{safe_name}-{}.json",
        Utc::now().format("%Y%m%d-%H%M%S")
    );
    let mut response = Json(body).into_response();
    if let Ok(value) = HeaderValue::from_str(&format!("attachment; filename=\"{filename}\"")) {
        response.headers_mut().insert(CONTENT_DISPOSITION, value);
    }
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(response)
}

#[derive(Debug, Deserialize, Default)]
struct StarInput {
    #[serde(default)]
    starred: Option<bool>,
}

async fn star_message(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Json(input): Json<StarInput>,
) -> Result<Json<Message>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let message = load_message(&storage, id).await?;
    let starred = input.starred.unwrap_or(!message.starred);
    let message = storage.set_starred(id, starred).await?;
    state.search.set_starred(session.user.id, id, starred).await;
    broadcast_message(&state, session.user.id, "message.updated", &message);
    Ok(Json(message))
}

#[derive(Debug, Deserialize)]
struct SavedQuery {
    limit: Option<u32>,
    offset: Option<u32>,
    include_deleted: Option<String>,
}

#[derive(Debug, Serialize)]
struct SavedMessagesResponse {
    messages: Vec<Message>,
    has_more: bool,
    next_offset: Option<u32>,
}

/// Saved messages are the user's own starred messages, across every chat.
/// Starring is a local product flag; it never touches the source network.
async fn list_saved_messages(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Query(query): Query<SavedQuery>,
) -> Result<Json<SavedMessagesResponse>, AppError> {
    let limit = query.limit.unwrap_or(50).clamp(1, 200);
    let offset = query.offset.unwrap_or(0);
    let storage = state.storage_for(&session.user).await?;
    // Fetch one extra row so `has_more` is exact instead of guessing from a
    // full page.
    let mut messages = storage
        .list_starred_messages(
            limit.saturating_add(1),
            offset,
            parse_optional_flag(query.include_deleted.as_deref()),
        )
        .await?;
    let has_more = messages.len() > usize::try_from(limit).unwrap_or(usize::MAX);
    if has_more {
        messages.truncate(usize::try_from(limit).unwrap_or(usize::MAX));
    }
    let next_offset =
        has_more.then(|| offset.saturating_add(u32::try_from(messages.len()).unwrap_or(u32::MAX)));
    Ok(Json(SavedMessagesResponse {
        messages,
        has_more,
        next_offset,
    }))
}

#[derive(Debug, Deserialize)]
struct ReactInput {
    emoji: String,
    /// `true` removes the reaction, `false` adds it. Omit to toggle.
    #[serde(default)]
    remove: Option<bool>,
}

async fn react_message(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Json(input): Json<ReactInput>,
) -> Result<Json<Message>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let message = load_message(&storage, id).await?;
    if message.deleted {
        return Err(AppError::bad_request(
            "deleted messages cannot be reacted to",
        ));
    }
    let chat = load_chat(&storage, message.chat_id).await?;
    let (source, account, capabilities) = chat_capabilities(&state, session.user.id, &chat).await?;
    if !capabilities.reactions {
        return Err(AppError::unsupported_capability(
            "this source does not support reactions",
        ));
    }

    let emoji = input.emoji.trim();
    if emoji.is_empty() || emoji.chars().count() > 64 {
        return Err(AppError::bad_request("invalid emoji"));
    }
    let user_id = session.user.id.to_string();
    // WhatsApp keeps one reaction per person: picking a new emoji replaces the
    // old one. Keep the latest so a legacy row with several emojis converges.
    let previous = message
        .reactions
        .iter()
        .find(|reaction| reaction.sender_id == user_id)
        .cloned();
    let already_reacted = previous
        .as_ref()
        .is_some_and(|reaction| reaction.emoji == emoji);
    let remove = input.remove.unwrap_or(already_reacted);

    // The network has to accept the reaction before the local row changes: a
    // failed bridge send must roll the UI back, not masquerade as success.
    let local = crate::local::is_local_chat(&chat);
    if !local {
        if let Some(remote_id) = chat.remote_id.as_deref() {
            if let Some(message_remote_id) = storage.get_remote_id(message.id).await? {
                // WhatsApp stores one reaction per sender, so switching emoji
                // means removing the old one first; otherwise the recipient
                // keeps seeing the previous chip next to the new one.
                let previous_emoji = previous
                    .as_ref()
                    .map(|reaction| reaction.emoji.as_str())
                    .filter(|previous| *previous != emoji);
                if !remove {
                    if let Some(previous_emoji) = previous_emoji {
                        let result = if let Some(account) = account.as_ref() {
                            state
                                .bridge_for(source)
                                .react_account(
                                    account.id,
                                    remote_id,
                                    &message_remote_id,
                                    previous_emoji,
                                    true,
                                )
                                .await
                        } else {
                            state
                                .bridge
                                .react(
                                    session.user.id,
                                    remote_id,
                                    &message_remote_id,
                                    previous_emoji,
                                    true,
                                )
                                .await
                        };
                        result.map_err(AppError::from)?;
                    }
                }
                let result = if let Some(account) = account.as_ref() {
                    state
                        .bridge_for(source)
                        .react_account(account.id, remote_id, &message_remote_id, emoji, remove)
                        .await
                } else {
                    state
                        .bridge
                        .react(
                            session.user.id,
                            remote_id,
                            &message_remote_id,
                            emoji,
                            remove,
                        )
                        .await
                };
                result.map_err(AppError::from)?;
            }
        }
    }

    let mut reactions = message.reactions;
    reactions.retain(|reaction| reaction.sender_id != user_id);
    if !remove {
        reactions.push(crate::models::Reaction {
            emoji: emoji.to_owned(),
            sender_id: user_id,
            timestamp: now().to_rfc3339_opts(SecondsFormat::Millis, true),
        });
    }
    let value = serde_json::to_value(&reactions)
        .map_err(|error| AppError::internal(format_args!("invalid reactions: {error}")))?;
    storage.set_reactions(message.id, &value).await?;

    let message = load_message(&storage, message.id).await?;
    broadcast_message(&state, session.user.id, "message.updated", &message);
    if local {
        if let Err(error) = crate::local::deliver_reaction(
            &state,
            &session.user,
            &storage,
            &chat,
            &message,
            emoji,
            remove,
        )
        .await
        {
            tracing::debug!(code = error.code(), "could not mirror a local reaction");
        }
    }
    Ok(Json(message))
}

#[derive(Debug, Deserialize)]
struct ForwardInput {
    chat_id: Uuid,
}

async fn forward_message(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
    Json(input): Json<ForwardInput>,
) -> Result<(StatusCode, Json<Message>), AppError> {
    let storage = state.storage_for(&session.user).await?;
    let source_message = load_message(&storage, id).await?;
    if source_message.deleted {
        return Err(AppError::bad_request(
            "deleted messages cannot be forwarded",
        ));
    }
    if source_message.poll.is_some() {
        return Err(AppError::bad_request(
            "forwarding polls is not supported; create a new poll instead",
        ));
    }
    let target = load_chat(&storage, input.chat_id).await?;
    let (source, account, _capabilities) =
        chat_capabilities(&state, session.user.id, &target).await?;
    let kind = source_message.kind;
    let message = storage
        .insert_message(NewMessage {
            id: None,
            chat_id: target.id,
            remote_id: None,
            sender_id: Some(session.user.id.to_string()),
            sender_name: Some(session.user.username.clone()),
            sender_avatar: None,
            direction: Direction::Outgoing,
            kind,
            text: source_message.text.clone(),
            media_id: source_message.media.as_ref().map(|media| media.id),
            timestamp: now(),
            view_once: false,
            reply_to: None,
            status: DeliveryStatus::Pending,
            raw_metadata: Some(json!({"forwarded_from": source_message.id})),
            poll: None,
            thread_id: None,
            source,
            account_id: target.account_id,
        })
        .await?;

    index_message(&state, session.user.id, &storage, &message).await;

    let media_payload = source_message.media.as_ref().map(|media| BridgeMedia {
        id: media.id,
        kind: media.kind.as_str().to_owned(),
        mime_type: media.mime_type.clone(),
        file_name: media.file_name.clone(),
        view_once: media.view_once,
    });
    let delivery =
        if let (Some(account), Some(remote_id)) = (account.as_ref(), target.remote_id.as_deref()) {
            let request = AccountSendRequest {
                remote_id: remote_id.to_owned(),
                kind: kind.as_str().to_owned(),
                text: message.text.clone(),
                media: media_payload,
                poll: None,
                view_once: message.view_once,
                reply_to: None,
                thread_id: None,
                mentions: Vec::new(),
            };
            state
                .bridge_for(source)
                .send_account(account.id, &request)
                .await
        } else if let Some(remote_id) = target.remote_id.as_deref() {
            let request = SendMessageRequest {
                remote_id: remote_id.to_owned(),
                text: message.text.clone(),
                reply_to_remote_id: None,
                view_once: false,
                media: media_payload,
                poll: None,
                mentions: Vec::new(),
            };
            state.bridge.send_message(session.user.id, &request).await
        } else {
            Ok(crate::bridge::SendResult {
                remote_message_id: String::new(),
                timestamp: now().to_rfc3339(),
            })
        };

    let message = match delivery {
        Ok(result) => {
            let owner = if result.remote_message_id.is_empty() {
                // Local delivery is synchronous and gets no receipt.
                storage.set_status(message.id, DeliveryStatus::Sent).await?;
                message.id
            } else {
                // A bridge id is not an ack; leave it pending for handle_receipt.
                storage
                    .set_remote_id(message.id, &result.remote_message_id)
                    .await?
            };
            load_message(&storage, owner).await?
        }
        Err(error) => {
            tracing::debug!(kind = ?error, "bridge forward failed");
            storage
                .set_status(message.id, DeliveryStatus::Failed)
                .await?;
            load_message(&storage, message.id).await?
        }
    };
    broadcast_message(&state, session.user.id, "message.new", &message);
    let services = ActionServices::from_state(&state);
    if preference_flag(&state, session.user.id, "messaging.rules", true).await {
        if let Err(error) = state
            .rules
            .evaluate_message(&storage, &session.user, &message, &services)
            .await
        {
            tracing::warn!(code = error.code(), "rule evaluation failed");
        }
    }
    let target = load_chat(&storage, target.id).await?;
    broadcast_chat(&state, &storage, session.user.id, target).await?;
    Ok((StatusCode::CREATED, Json(message)))
}

#[derive(Debug, Serialize)]
struct TranscriptResponse {
    message_id: Uuid,
    status: String,
    text: Option<String>,
}

async fn message_transcript(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
) -> Result<Json<TranscriptResponse>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let message = load_message(&storage, id).await?;
    let Some(media) = message.media.as_ref() else {
        return Err(AppError::not_found("message has no media"));
    };
    if message.kind != MessageKind::Voice && media.kind != MediaKind::Audio {
        return Err(AppError::bad_request("message is not a voice note"));
    }
    let status = media
        .transcription_status
        .clone()
        .unwrap_or_else(|| "unavailable".to_owned());
    Ok(Json(TranscriptResponse {
        message_id: id,
        status,
        text: media.transcription.clone(),
    }))
}

/* ------------------------------------------------------------------------- */
/* Chat avatars                                                              */
/* ------------------------------------------------------------------------- */

fn avatar_response(bytes: Vec<u8>) -> Response {
    // Bridged photos are JPEG; the assistant's bundled mark is a PNG.
    let content_type = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else {
        "image/jpeg"
    };
    (
        [
            (CONTENT_TYPE, HeaderValue::from_static(content_type)),
            (
                CACHE_CONTROL,
                HeaderValue::from_static("private, max-age=86400"),
            ),
        ],
        bytes,
    )
        .into_response()
}

/// Download the first usable photo from a list of candidate URLs.
async fn download_avatar(
    client: &reqwest::Client,
    candidates: Vec<String>,
) -> Option<bytes::Bytes> {
    for url in candidates {
        let Ok(response) = client.get(url).send().await else {
            continue;
        };
        if !response.status().is_success() {
            continue;
        }
        let Ok(body) = response.bytes().await else {
            continue;
        };
        if body.is_empty() || body.len() > 2 * 1024 * 1024 {
            continue;
        }
        return Some(body);
    }
    None
}

fn avatar_client() -> Result<reqwest::Client, AppError> {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(8))
        .build()
        .map_err(|error| AppError::internal(format!("avatar client: {error}")))
}

/// A contact or group photo, cached on the server.
///
/// WhatsApp's CDN links expire, so the inbox cannot store them directly. The
/// first request asks the bridge for the current URL and keeps the bytes; later
/// requests are served from the vault without touching WhatsApp.
async fn chat_avatar(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path(id): Path<Uuid>,
) -> Result<Response, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let chat = storage
        .get_chat(id)
        .await?
        .ok_or_else(|| AppError::not_found("chat not found"))?;
    Ok(avatar_response(
        resolve_chat_avatar(&state, &session.user, &storage, &chat).await?,
    ))
}

/// The bytes behind [`chat_avatar`], cached on disk for a week.
async fn resolve_chat_avatar(
    state: &Arc<AppState>,
    user: &User,
    storage: &UserStorage,
    chat: &Chat,
) -> Result<Vec<u8>, AppError> {
    if let Some(bytes) = storage.cached_avatar(chat.id) {
        return Ok(bytes);
    }
    // clip pal has no bridged profile photo; a DM with it shows the bundled
    // mark instead. Cache it like a fetched photo so later requests stay cheap.
    if is_assistant_chat(state, chat).await? {
        let bytes = crate::assistant::AVATAR_PNG;
        if let Err(error) = storage.store_avatar(chat.id, bytes) {
            tracing::debug!(%error, "could not cache the assistant avatar");
        }
        return Ok(bytes.to_vec());
    }
    if storage.avatar_known_missing(chat.id) {
        return Err(AppError::not_found("avatar not available"));
    }
    let Some(remote_id) = chat.remote_id.clone() else {
        return Err(AppError::not_found("avatar not available"));
    };
    let mut candidates: Vec<String> = Vec::new();
    if let Some(url) = chat.avatar_url.clone() {
        candidates.push(url);
    }
    let mut bridge_answered = false;
    match bridge_profile_picture(state, user.id, chat, &remote_id).await {
        Ok(url) => {
            bridge_answered = true;
            if let Some(url) = url {
                if !candidates.contains(&url) {
                    candidates.insert(0, url);
                }
            }
        }
        Err(error) => tracing::debug!(%error, "could not ask the bridge for a chat avatar"),
    }
    let client = avatar_client()?;
    let Some(bytes) = download_avatar(&client, candidates).await else {
        // A bridge error is not "no photo"; retry instead of hiding the photo
        // for half an hour after a restart or reconnect.
        if bridge_answered {
            storage.mark_avatar_missing(chat.id);
        }
        return Err(AppError::not_found("avatar not available"));
    };
    if let Err(error) = storage.store_avatar(chat.id, &bytes) {
        tracing::debug!(%error, "could not cache the chat avatar");
    }
    Ok(bytes.to_vec())
}

/// True when the chat is a 1:1 room that includes the instance assistant.
///
/// The room id carries both participant ids, so this needs no extra table and
/// works for either side's copy of the conversation.
async fn is_assistant_chat(state: &Arc<AppState>, chat: &Chat) -> Result<bool, AppError> {
    let Some((first, second)) = chat
        .remote_id
        .as_deref()
        .and_then(crate::local::dm_participants)
    else {
        return Ok(false);
    };
    let Some(assistant) = state
        .db
        .find_user_by_username(crate::assistant::USERNAME)
        .await?
    else {
        return Ok(false);
    };
    Ok(first == assistant.id || second == assistant.id)
}

/// The chat photo behind a notification banner.
///
/// FCM fetches the `android.notification.image` itself, without a session, so
/// the URL carries an HMAC of the user and chat ids. The token only ever mints
/// a photo this account can already see; guessing it is a 96-bit search.
async fn notify_chat_avatar(
    State(state): State<Arc<AppState>>,
    Path((user_id, chat_id, token)): Path<(Uuid, Uuid, String)>,
) -> Result<Response, AppError> {
    let expected = notification_avatar_token(&state.config.bridge_token, user_id, chat_id);
    if token.len() != expected.len() || !bool::from(token.as_bytes().ct_eq(expected.as_bytes())) {
        return Err(AppError::not_found("avatar not available"));
    }
    let user = state
        .db
        .find_user_by_id(user_id)
        .await?
        .ok_or_else(|| AppError::not_found("avatar not available"))?;
    // A locked vault has no readable chats; the banner simply shows no photo.
    let storage = state.storage_for(&user).await?;
    let chat = storage
        .get_chat(chat_id)
        .await?
        .ok_or_else(|| AppError::not_found("avatar not available"))?;
    Ok(avatar_response(
        resolve_chat_avatar(&state, &user, &storage, &chat).await?,
    ))
}

/// The sender's photo behind a notification banner.
///
/// Same contract as [`notify_chat_avatar`]: no session, an HMAC over the user,
/// the conversation and the sender, and a 404 whenever the vault is locked or
/// the photo is unavailable. The sender id is hex-encoded because a JID is not
/// guaranteed to be a safe path segment.
async fn notify_sender_avatar(
    State(state): State<Arc<AppState>>,
    Path((user_id, chat_id, sender, token)): Path<(Uuid, Uuid, String, String)>,
) -> Result<Response, AppError> {
    let unavailable = || AppError::not_found("avatar not available");
    let sender = hex_decode(&sender).ok_or_else(unavailable)?;
    let expected = notification_sender_token(&state.config.bridge_token, user_id, chat_id, &sender);
    if token.len() != expected.len() || !bool::from(token.as_bytes().ct_eq(expected.as_bytes())) {
        return Err(unavailable());
    }
    let user = state
        .db
        .find_user_by_id(user_id)
        .await?
        .ok_or_else(unavailable)?;
    let storage = state.storage_for(&user).await?;
    let chat = storage.get_chat(chat_id).await?.ok_or_else(unavailable)?;
    Ok(avatar_response(
        resolve_sender_avatar(&state, &user, &storage, &chat, &sender).await?,
    ))
}

/// 24 hex characters (96 bits) of an HMAC over both ids: long enough that a
/// stranger cannot walk the space, short enough to keep the notification small.
fn notification_avatar_token(secret: &str, user_id: Uuid, chat_id: Uuid) -> String {
    notification_token(secret, b"ppipac-notify-avatar-v1", user_id, chat_id)
}

/// The same scheme for one sender, bound to the conversation it was minted
/// for so a token cannot be replayed in another chat.
fn notification_sender_token(secret: &str, user_id: Uuid, chat_id: Uuid, sender: &str) -> String {
    let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(secret.as_bytes())
        .expect("HMAC accepts a key of any length");
    mac.update(b"ppipac-notify-sender-v1");
    mac.update(user_id.as_bytes());
    mac.update(chat_id.as_bytes());
    mac.update(sender.as_bytes());
    let digest = mac.finalize().into_bytes();
    let mut token = String::with_capacity(24);
    for byte in &digest[..12] {
        use std::fmt::Write as _;
        let _ = write!(token, "{byte:02x}");
    }
    token
}

/// Notification banners live for at most an hour (`push.rs` TTL); a leaked
/// thumbnail URL should not outlive the notification it was minted for.
const NOTIFICATION_MEDIA_TOKEN_TTL_MS: i64 = 60 * 60 * 1_000;

/// The same scheme for one message image, domain-separated from the chat
/// photo so a token for one can never be replayed for the other. The token
/// carries a short expiry so leaked banner URLs stop working.
fn notification_media_token(secret: &str, user_id: Uuid, media_id: Uuid) -> String {
    notification_media_token_at(
        secret,
        user_id,
        media_id,
        crate::models::now_ms() + NOTIFICATION_MEDIA_TOKEN_TTL_MS,
    )
}

fn notification_media_token_at(
    secret: &str,
    user_id: Uuid,
    media_id: Uuid,
    expires_at_ms: i64,
) -> String {
    let signature = notification_media_signature(secret, user_id, media_id, expires_at_ms);
    format!("{expires_at_ms:x}.{signature}")
}

fn notification_media_signature(
    secret: &str,
    user_id: Uuid,
    media_id: Uuid,
    expires_at_ms: i64,
) -> String {
    let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(secret.as_bytes())
        .expect("HMAC accepts a key of any length");
    mac.update(b"ppipac-notify-media-v2");
    mac.update(user_id.as_bytes());
    mac.update(media_id.as_bytes());
    mac.update(&expires_at_ms.to_be_bytes());
    let digest = mac.finalize().into_bytes();
    let mut signature = String::with_capacity(24);
    for byte in &digest[..12] {
        use std::fmt::Write as _;
        let _ = write!(signature, "{byte:02x}");
    }
    signature
}

fn notification_token(secret: &str, domain: &[u8], user_id: Uuid, target_id: Uuid) -> String {
    let mut mac = <Hmac<Sha256> as Mac>::new_from_slice(secret.as_bytes())
        .expect("HMAC accepts a key of any length");
    mac.update(domain);
    mac.update(user_id.as_bytes());
    mac.update(target_id.as_bytes());
    let digest = mac.finalize().into_bytes();
    let mut token = String::with_capacity(24);
    for byte in &digest[..12] {
        use std::fmt::Write as _;
        let _ = write!(token, "{byte:02x}");
    }
    token
}

/// The image a push banner can show for this chat, when that is safe to serve
/// without a session. `None` disables the image and keeps the plain banner.
fn notification_avatar_url(state: &AppState, user: &User, chat_id: Uuid) -> Option<String> {
    let base = state.config.public_url.trim_end_matches('/');
    if base.is_empty() {
        return None;
    }
    let token = notification_avatar_token(&state.config.bridge_token, user.id, chat_id);
    Some(format!(
        "{base}/api/v1/notify/avatar/{}/{chat_id}/{token}",
        user.id
    ))
}

/// The sender's photo for a push banner, when a chat and a sender are known.
fn notification_sender_avatar_url(
    state: &AppState,
    user: &User,
    chat_id: Uuid,
    sender: &str,
) -> Option<String> {
    let base = state.config.public_url.trim_end_matches('/');
    if base.is_empty() {
        return None;
    }
    let token = notification_sender_token(&state.config.bridge_token, user.id, chat_id, sender);
    Some(format!(
        "{base}/api/v1/notify/sender/{}/{chat_id}/{}/{token}",
        user.id,
        hex_encode(sender)
    ))
}

/// Hex keeps a network sender id (a JID, a LID, ...) inside one path segment.
fn hex_encode(value: &str) -> String {
    let mut out = String::with_capacity(value.len() * 2);
    for byte in value.as_bytes() {
        use std::fmt::Write as _;
        let _ = write!(out, "{byte:02x}");
    }
    out
}

fn hex_decode(value: &str) -> Option<String> {
    if value.len() % 2 != 0 || !value.is_ascii() {
        return None;
    }
    let bytes = (0..value.len())
        .step_by(2)
        .map(|index| u8::from_str_radix(&value[index..index + 2], 16).ok())
        .collect::<Option<Vec<_>>>()?;
    String::from_utf8(bytes).ok()
}

/// The thumbnail a push banner can show for this message, when that is safe to
/// serve without a session.
///
/// An ordinary image, an Instagram reel/xma preview (archived as an image), or
/// a video with a stored poster frame qualifies. A view-once or disappearing
/// attachment must never end up in the notification shade, and a
/// sticker/voice note/document has no picture worth previewing. A video whose
/// poster could not be extracted (`thumbnail_available == false`) gets no
/// preview at all rather than a fabricated one.
fn notification_picture_url(state: &AppState, user: &User, media: &MediaRef) -> Option<String> {
    if !matches!(media.kind, MediaKind::Image | MediaKind::Video)
        || media.view_once
        || media.ephemeral
        || media.expires_at.is_some()
        || !media.thumbnail_available
    {
        return None;
    }
    let base = state.config.public_url.trim_end_matches('/');
    if base.is_empty() {
        return None;
    }
    let token = notification_media_token(&state.config.bridge_token, user.id, media.id);
    Some(format!(
        "{base}/api/v1/notify/media/{}/{}/{token}",
        user.id, media.id
    ))
}

/// The message image behind a notification banner's right-hand thumbnail.
///
/// Same rules as the chat photo: FCM/the phone fetches it without a session, so
/// the URL carries an HMAC of the user and media ids and resolves through the
/// user's own storage. A locked vault or a missing thumbnail answers 404 and
/// the banner simply keeps the plain layout.
async fn notify_message_picture(
    State(state): State<Arc<AppState>>,
    Path((user_id, media_id, token)): Path<(Uuid, Uuid, String)>,
) -> Result<Response, AppError> {
    let unavailable = || AppError::not_found("image not available");
    let (expires_hex, signature) = token.split_once('.').ok_or_else(unavailable)?;
    let expires_at_ms = i64::from_str_radix(expires_hex, 16).map_err(|_| unavailable())?;
    let expected =
        notification_media_signature(&state.config.bridge_token, user_id, media_id, expires_at_ms);
    if signature.len() != expected.len()
        || !bool::from(signature.as_bytes().ct_eq(expected.as_bytes()))
    {
        return Err(unavailable());
    }
    if expires_at_ms <= crate::models::now_ms() {
        return Err(unavailable());
    }
    let user = state
        .db
        .find_user_by_id(user_id)
        .await?
        .ok_or_else(unavailable)?;
    let storage = state.storage_for(&user).await.map_err(|_| unavailable())?;
    let media = storage.get_media(media_id).await?.ok_or_else(unavailable)?;
    // Defence in depth: even a leaked token must not reveal a deleted, hidden,
    // ephemeral, view-once or tombstoned-chat attachment.
    let message_state = storage.media_message_state(media_id).await?;
    if media.view_once
        || media.ephemeral
        || media.expires_at.is_some()
        || message_state
            .is_some_and(|state| state.view_once || state.deleted_or_hidden || state.chat_left)
    {
        return Err(unavailable());
    }
    let Some((mime_type, bytes)) = storage.read_media_thumbnail(media_id).await? else {
        return Err(unavailable());
    };
    let content_type = HeaderValue::from_str(&mime_type)
        .unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream"));
    Ok((
        [
            (CONTENT_TYPE, content_type),
            (
                CACHE_CONTROL,
                HeaderValue::from_static("private, max-age=86400"),
            ),
        ],
        bytes,
    )
        .into_response())
}

/// A group participant's photo, shown next to their messages.
///
/// The bridge may legitimately answer `null` (privacy settings or no photo);
/// the app then draws coloured initials. A bridge error is not cached as
/// "missing" so a reconnect does not hide everyone's photo.
async fn sender_avatar(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Path((id, sender)): Path<(Uuid, String)>,
) -> Result<Response, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let chat = storage
        .get_chat(id)
        .await?
        .ok_or_else(|| AppError::not_found("chat not found"))?;
    Ok(avatar_response(
        resolve_sender_avatar(&state, &session.user, &storage, &chat, &sender).await?,
    ))
}

/// The bytes behind [`sender_avatar`], cached on disk like the chat photo.
async fn resolve_sender_avatar(
    state: &Arc<AppState>,
    user: &User,
    storage: &UserStorage,
    chat: &Chat,
    sender: &str,
) -> Result<Vec<u8>, AppError> {
    if !matches!(chat.source, Source::Whatsapp | Source::Instagram) {
        return Err(AppError::not_found("avatar not available"));
    }
    if let Some(bytes) = storage.cached_sender_avatar(sender) {
        return Ok(bytes);
    }
    if storage.sender_avatar_known_missing(sender) {
        return Err(AppError::not_found("avatar not available"));
    }
    let mut candidates: Vec<String> = Vec::new();
    // A message stored the sender's CDN URL. It may be stale, but it is a
    // useful fallback when the bridge session is reconnecting.
    if let Ok(Some(url)) = storage.latest_sender_avatar(chat.id, sender).await {
        candidates.push(url);
    }
    let mut bridge_answered = false;
    match bridge_profile_picture(state, user.id, chat, sender).await {
        Ok(url) => {
            bridge_answered = true;
            if let Some(url) = url {
                if !candidates.contains(&url) {
                    candidates.insert(0, url);
                }
            }
        }
        Err(error) => tracing::debug!(%error, "could not ask the bridge for a sender avatar"),
    }
    if candidates.is_empty() {
        if bridge_answered {
            storage.mark_sender_avatar_missing(sender);
        }
        return Err(AppError::not_found("avatar not available"));
    }
    let client = avatar_client()?;
    let Some(bytes) = download_avatar(&client, candidates).await else {
        if bridge_answered {
            storage.mark_sender_avatar_missing(sender);
        }
        return Err(AppError::not_found("avatar not available"));
    };
    if let Err(error) = storage.store_sender_avatar(sender, &bytes) {
        tracing::debug!(%error, "could not cache the sender avatar");
    }
    Ok(bytes.to_vec())
}

/// Ask the chat's bridge for a current profile-photo URL.
///
/// WhatsApp exposes the legacy `/sessions/:userId/...` route; Meta account
/// bridges mount `/accounts/:accountId/...`, including Instagram's private-API
/// sessions whose in-memory thread users carry fresh, unexpired CDN URLs.
async fn bridge_profile_picture(
    state: &Arc<AppState>,
    user_id: Uuid,
    chat: &Chat,
    remote_id: &str,
) -> Result<Option<String>, crate::bridge::BridgeError> {
    match (chat.source, chat.account_id) {
        (Source::Whatsapp, _) => state.bridge.profile_picture(user_id, remote_id).await,
        (Source::Instagram, Some(account_id)) => {
            state
                .bridge_for(chat.source)
                .profile_picture_account(account_id, remote_id)
                .await
        }
        _ => Ok(None),
    }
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
    ephemeral: bool,
    expires_at: Option<DateTime<Utc>>,
    waveform: Option<Vec<u32>>,
    transcription: Option<String>,
    transcription_status: Option<String>,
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
        ephemeral: false,
        expires_at: None,
        waveform: None,
        transcription: None,
        transcription_status: None,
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
            "ephemeral" => {
                parts.ephemeral = parse_flag(
                    &field
                        .text()
                        .await
                        .map_err(|error| multipart_error(&error))?,
                );
            }
            "expires_at" => {
                let value = field
                    .text()
                    .await
                    .map_err(|error| multipart_error(&error))?;
                if !value.trim().is_empty() {
                    parts.expires_at = Some(
                        DateTime::parse_from_rfc3339(value.trim())
                            .map_err(|_| AppError::bad_request("invalid expires_at"))?
                            .with_timezone(&Utc),
                    );
                }
            }
            "waveform" => {
                let value = field
                    .text()
                    .await
                    .map_err(|error| multipart_error(&error))?;
                if !value.trim().is_empty() {
                    parts.waveform = Some(
                        serde_json::from_str::<Vec<u32>>(&value)
                            .map_err(|_| AppError::bad_request("invalid waveform JSON"))?,
                    );
                }
            }
            "transcription" => {
                parts.transcription = Some(
                    field
                        .text()
                        .await
                        .map_err(|error| multipart_error(&error))?,
                );
            }
            "transcription_status" => {
                parts.transcription_status = Some(
                    field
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

/// MIME types that are dangerous to serve back even as a document.
///
/// `bytes_response` serves `image/*` inline, and SVG is the one image format a
/// browser executes script in. Everything else is either a plain download
/// (`content-disposition: attachment`) or a non-scriptable media type.
fn is_unsafe_inline_mime(mime: &str) -> bool {
    mime.starts_with("image/svg")
}

/// Kind resolution for the authenticated public upload route.
///
/// A signed-in person can attach whatever the phone's share sheet or file
/// picker hands over: docx, zip, apk, or a photo sent "as document". The MIME
/// is metadata, not a reason to reject the file. Serving stays safe: documents
/// go out as `attachment` with `nosniff`, and SVG is refused below because a
/// browser executes script in it.
fn resolve_kind(parts: &mut UploadParts) -> Result<MediaKind, AppError> {
    resolve_kind_with(parts, true)
}

/// Kind resolution for the internal bridge route.
///
/// WhatsApp documents carry whatever MIME the sender's file had: docx, zip,
/// apk, or even `image/jpeg` when a photo was sent "as document". The stanza
/// type already says document, so the MIME is metadata, not a reason to reject
/// the archive.
fn resolve_kind_internal(parts: &mut UploadParts) -> Result<MediaKind, AppError> {
    resolve_kind_with(parts, true)
}

fn resolve_kind_with(
    parts: &mut UploadParts,
    allow_any_document: bool,
) -> Result<MediaKind, AppError> {
    let mime = parts.mime_type.trim().to_ascii_lowercase();
    let requested_kind = parts.kind.as_deref().map(str::trim);
    if allow_any_document && requested_kind == Some("document") {
        if is_unsafe_inline_mime(&mime) {
            return Err(AppError::bad_request(
                "svg documents are not accepted; they can run script when served",
            ));
        }
        parts.mime_type = if mime.is_empty() {
            "application/octet-stream".to_owned()
        } else {
            mime
        };
        return Ok(MediaKind::Document);
    }
    let (kind, mime) = match mime.as_str() {
        "image/jpeg" | "image/png" | "image/gif" => {
            let sniffed = crate::storage::sniff_image_mime(&parts.bytes)
                .ok_or_else(|| AppError::bad_request("image bytes do not match the MIME type"))?;
            (MediaKind::Image, sniffed.to_owned())
        }
        // WhatsApp sends stickers as webp. The bridge tags them `sticker` so
        // the client can show them without a photo frame and forward them as
        // stickers; an untagged webp is still an ordinary image.
        "image/webp" => {
            let sniffed = crate::storage::sniff_image_mime(&parts.bytes)
                .ok_or_else(|| AppError::bad_request("image bytes do not match the MIME type"))?;
            let kind = if parts.kind.as_deref().map(str::trim) == Some("sticker") {
                MediaKind::Sticker
            } else {
                MediaKind::Image
            };
            (kind, sniffed.to_owned())
        }
        "video/mp4" | "video/webm" | "video/quicktime" => (MediaKind::Video, mime),
        "audio/mpeg" | "audio/ogg" | "audio/opus" | "audio/wav" | "audio/webm"
        | "audio/mp4" | "audio/x-m4a" | "audio/aac" => (MediaKind::Audio, mime),
        "application/pdf" | "text/plain" => (MediaKind::Document, mime),
        _ if allow_any_document => {
            if is_unsafe_inline_mime(&mime) {
                return Err(AppError::bad_request(
                    "svg documents are not accepted; they can run script when served",
                ));
            }
            /*
             * Unknown to the whitelist: store it as a document and stop. The
             * client's claimed kind is derived from the MIME alone (a phone
             * says `image` for `image/heic`), so checking the mismatch here
             * would reject a file the person just shared. Documents are
             * served as attachments, never inline, so this is the safe bucket.
             */
            parts.mime_type = if mime.is_empty() {
                "application/octet-stream".to_owned()
            } else {
                mime
            };
            return Ok(MediaKind::Document);
        }
        _ => {
            return Err(AppError::bad_request(
                "unsupported media type; allowed: jpeg/png/gif/webp, mp4/webm/mov, mp3/ogg/opus/wav/m4a/aac, pdf, text",
            ))
        }
    };
    if let Some(requested) = parts.kind.as_deref() {
        if requested.trim() != kind.as_str() {
            return Err(AppError::bad_request(
                "media kind does not match the MIME type",
            ));
        }
    }
    parts.mime_type = mime;
    Ok(kind)
}

async fn upload_media(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    multipart: Multipart,
) -> Result<(StatusCode, Json<MediaResponse>), AppError> {
    let storage = state.storage_for(&session.user).await?;
    let mut parts = parse_upload(multipart).await?;
    let kind = resolve_kind(&mut parts)?;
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
                ephemeral: parts.ephemeral,
                expires_at: parts.expires_at,
                waveform: parts.waveform,
                transcription: parts.transcription,
                transcription_status: parts.transcription_status,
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
struct GalleryQuery {
    limit: Option<u32>,
}

#[derive(Debug, Serialize)]
struct GalleryResponse {
    media: Vec<MediaRef>,
}

/// Photos already in the current vault, for the in-app attachment gallery.
async fn list_gallery_media(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Query(query): Query<GalleryQuery>,
) -> Result<Json<GalleryResponse>, AppError> {
    let storage = state.storage_for(&session.user).await?;
    let media = storage
        .gallery_media(query.limit.unwrap_or(60))
        .await?
        .iter()
        .map(Media::to_ref)
        .collect();
    Ok(Json(GalleryResponse { media }))
}

#[derive(Debug, Deserialize)]
struct MediaQuery {
    reveal: Option<String>,
    /// `open=1` marks a request as the deliberate tap that spends the one
    /// view. Without it an unopened view-once message yields no full file.
    open: Option<String>,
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
    let open = parse_optional_flag(query.open.as_deref());
    let keep_view_once =
        preference_flag(&state, session.user.id, "archive.keep_view_once", true).await;

    let view_once = media.view_once || message.as_ref().is_some_and(|message| message.view_once);
    let mut consume_view_once = false;
    if let (true, Some(message)) = (view_once, message.as_ref()) {
        if message.direction == Direction::Incoming {
            let spent = message.viewed_at.is_some() || media.viewed_at.is_some();
            if spent {
                // A second unqualified open is always gone, even when the
                // archived copy is kept; the archive is only reachable through
                // an explicit `reveal=1`.
                if !reveal {
                    return Err(AppError::gone("view-once media was already viewed"));
                }
                if !storage.media_file_exists(id) {
                    return Err(AppError::gone("view-once media was already viewed"));
                }
                // The archived copy exists only while `archive.keep_view_once`
                // is on (or the owner explicitly revealed deleted content).
                if message.revealed_at.is_none() && !keep_view_once {
                    return Err(AppError::gone("view-once media was already viewed"));
                }
            } else if reveal && message.revealed_at.is_some() {
                // Explicit owner reveal of deleted view-once content.
            } else {
                // `reveal=1` must never bypass the one deliberate tap on an
                // unopened view-once message: that would both leak the image
                // and skip recording the view. Without `open=1` the full file
                // stays behind the commit.
                if reveal || !open {
                    return Err(AppError::forbidden(
                        "view-once media requires an explicit open",
                    ));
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
        if !keep_view_once {
            // Bytes are served from the response buffer; nothing remains on
            // disk once the one view is spent.
            storage.delete_media_content(id).await?;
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
    let media = storage
        .get_media(id)
        .await?
        .ok_or_else(|| AppError::not_found("media not found"))?;
    let message = storage.find_message_by_media_id(id).await?;
    let view_once = media.view_once || message.as_ref().is_some_and(|message| message.view_once);
    if let (true, Some(message)) = (
        view_once,
        message
            .as_ref()
            .filter(|message| message.direction == Direction::Incoming),
    ) {
        let spent = message.viewed_at.is_some() || media.viewed_at.is_some();
        if !spent && message.revealed_at.is_none() {
            // Nothing of an unopened view-once message may be fetched ahead of
            // the tap, not even the bounded thumbnail.
            return Err(AppError::forbidden(
                "view-once media requires an explicit open",
            ));
        }
        if spent && message.revealed_at.is_none() {
            let keep =
                preference_flag(&state, session.user.id, "archive.keep_view_once", true).await;
            if !keep || !storage.media_file_exists(id) {
                return Err(AppError::gone("view-once media was already viewed"));
            }
        }
    }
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
    response.headers_mut().insert(
        "x-content-type-options",
        HeaderValue::from_static("nosniff"),
    );
    response
        .headers_mut()
        .insert("referrer-policy", HeaderValue::from_static("no-referrer"));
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
    let mut mapped = WhatsAppStatus::new(
        state,
        status.phone_number.clone(),
        status.last_error.clone(),
        parse_timestamp(&status.updated_at),
    );
    mapped.last_error_code = status.last_error_code.clone();
    mapped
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

/// Optional body for `POST /whatsapp/start`. Older clients send none.
#[derive(Debug, Default, Deserialize)]
struct StartWhatsAppInput {
    /// Full international number; the bridge asks for a pairing code for it.
    #[serde(default)]
    phone_number: Option<String>,
    /// Drop the current pairing socket first, so a new QR or code is issued.
    #[serde(default)]
    restart: bool,
}

/// Digits only, with the country code. WhatsApp codes need 8-15 digits.
fn normalize_phone_number(raw: &str) -> Result<String, AppError> {
    let digits: String = raw.chars().filter(char::is_ascii_digit).collect();
    if !(8..=15).contains(&digits.len()) {
        return Err(AppError::bad_request(
            "phone_number must include the country code",
        ));
    }
    Ok(digits)
}

async fn start_whatsapp(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    body: Option<Json<StartWhatsAppInput>>,
) -> Result<(StatusCode, Json<Value>), AppError> {
    // Opening storage enforces the unlock requirement for encrypted accounts
    // before the bridge is allowed to hold plaintext credentials.
    let _storage = state.storage_for(&session.user).await?;
    // `/internal/*` is blocked at the reverse proxy, so the bridge must reach
    // the server over its direct internal address, not the public domain.
    let base = state.config.internal_url.trim_end_matches('/').to_owned();
    let event_url = format!("{base}/internal/bridge/events");
    let phone_number = body
        .as_ref()
        .and_then(|Json(input)| input.phone_number.as_deref())
        .map(normalize_phone_number)
        .transpose()?;
    let restart = phone_number.is_some() || body.as_ref().is_some_and(|Json(input)| input.restart);

    // A fresh code needs a fresh (unregistered) socket. Asking again while a QR
    // or an older code is on screen restarts into pairing rather than silently
    // returning the same status.
    if restart {
        let current = current_whatsapp_status(&state, session.user.id).await?;
        if current.state != WhatsAppConnectionState::Connected {
            let _ = state.bridge.stop_session(session.user.id).await;
        }
    }

    let bridge_status = state
        .bridge
        .start_session(session.user.id, &event_url, &base, phone_number.as_deref())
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

/// Abandon a pairing attempt: the phone-number flow holds "attempting
/// registration" open until the socket dies, so a screen that goes away (or a
/// person who switches to the QR code) asks the bridge to stop here instead.
///
/// A connected account is never stopped: cancelling a *link* must not unlink a
/// working device. Unlinking has its own route.
async fn stop_whatsapp(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<(StatusCode, Json<Value>), AppError> {
    let current = current_whatsapp_status(&state, session.user.id).await?;
    if current.state == WhatsAppConnectionState::Connected {
        return Ok((StatusCode::OK, Json(json!({ "status": current }))));
    }
    if let Err(error) = state.bridge.stop_session(session.user.id).await {
        let error: AppError = error.into();
        tracing::debug!(code = error.code(), "bridge stop failed");
    }
    let status = WhatsAppStatus::new(WhatsAppConnectionState::Disconnected, None, None, now());
    store_whatsapp_status(&state, session.user.id, &status).await?;
    state.ws.broadcast(
        session.user.id,
        json!({"type": "whatsapp.status", "data": &status}),
    );
    Ok((StatusCode::ACCEPTED, Json(json!({ "status": status }))))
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
    #[serde(default)]
    account_id: Option<Uuid>,
    #[serde(default)]
    source: Option<Source>,
    event_id: String,
    #[serde(default)]
    timestamp: Option<String>,
    data: Value,
}

#[derive(Debug, Clone, Copy)]
struct EventContext {
    source: Source,
    account_id: Option<Uuid>,
}

fn parse_event_data<T: serde::de::DeserializeOwned>(
    data: Value,
    kind: &str,
) -> Result<T, AppError> {
    serde_json::from_value(data).map_err(|error| {
        // The bridge logs the status but never the body; this line names the
        // kind and the reason so a shape drift is diagnosable server-side.
        tracing::warn!(kind, error = %error, "bridge event data rejected");
        AppError::bad_request(format!("invalid {kind} event data: {error}"))
    })
}

#[derive(Debug, Deserialize)]
struct ChatEvent {
    remote_id: String,
    title: String,
    kind: ChatKind,
    /// The LID form of `remote_id` when the bridge rewrote it to a phone JID.
    /// Stored as an alias so late LID traffic lands in the same chat.
    #[serde(default)]
    lid_remote_id: Option<String>,
    #[serde(default)]
    avatar_url: Option<String>,
    /// WhatsApp syncs its pinned chats; mirror that so the inbox can show the
    /// same conversations on top without pinning them again in ppipac.
    #[serde(default)]
    pinned: Option<bool>,
    /// WhatsApp's own mute, as the instant it expires. The bridge states it on
    /// every chat event: `null` means "not muted" (a statement, not silence),
    /// while an absent key means the bridge has no opinion — older bridges
    /// never sent it, and clearing a mute on a guess would be wrong.
    #[serde(default, deserialize_with = "optional_stated")]
    muted_until: Option<Option<String>>,
    /// Baileys' unread counter. `0` means the messages were read elsewhere
    /// (phone, `WhatsApp` Web); `-1` means "marked unread" and a positive value
    /// is the phone's own count. Kept as `i64` so `-1` cannot reject the whole
    /// event, and only ever used to *clear* ppipac's counter.
    #[serde(default)]
    unread_count: Option<i64>,
    /// A snapshot replayed from WhatsApp history, not a live update. It may
    /// describe a moment minutes old, so its `unread_count` must never clear
    /// unread raised since.
    #[serde(default)]
    historical: bool,
}

/// Deserialize a field that is either absent, `null`, or a string.
///
/// Plain `Option<Option<T>>` collapses absent and `null` into `None`; chat mute
/// needs the three-way distinction, because "the phone says not muted" and "no
/// information" lead to different writes.
fn optional_stated<'de, D>(deserializer: D) -> Result<Option<Option<String>>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value = Value::deserialize(deserializer)?;
    match value {
        Value::Null => Ok(Some(None)),
        Value::String(text) => Ok(Some(Some(text))),
        other => Err(serde::de::Error::custom(format_args!(
            "expected an RFC 3339 timestamp or null, got {other}"
        ))),
    }
}

/// Group metadata. The bridge sends it on connect and whenever membership
/// changes, which is the only place ppipac learns who is in a group.
#[derive(Debug, Deserialize)]
struct GroupEvent {
    remote_id: String,
    #[serde(default)]
    participants: Vec<GroupParticipantEvent>,
    /// `None` for full metadata; a membership delta otherwise.
    #[serde(default)]
    action: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GroupParticipantEvent {
    remote_id: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    phone_number: Option<String>,
    #[serde(default)]
    admin: Option<String>,
}

#[derive(Debug, Deserialize)]
struct BridgeMessage {
    remote_id: String,
    #[serde(default)]
    sender_remote_id: Option<String>,
    #[serde(default)]
    sender_name: Option<String>,
    #[serde(default)]
    sender_avatar: Option<String>,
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
    #[serde(default)]
    poll: Option<Poll>,
    #[serde(default)]
    thread_id: Option<String>,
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
struct MessageMediaEvent {
    chat_remote_id: String,
    message_remote_id: String,
    media_id: Uuid,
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
    /// Bridge marks reactions the account itself sent. Stored under the local
    /// user id so they dedupe with locally-added reactions.
    #[serde(default)]
    from_me: bool,
}

#[derive(Debug, Deserialize)]
struct ReceiptEvent {
    chat_remote_id: String,
    message_remote_ids: Vec<String>,
    status: String,
    timestamp: String,
    /// Per-reader identity for group read receipts. Older bridges omit it.
    #[serde(default)]
    readers: Vec<ReceiptReader>,
}

#[derive(Debug, Deserialize)]
struct ReceiptReader {
    message_remote_id: String,
    user_remote_id: String,
    #[serde(default)]
    timestamp: Option<String>,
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
    /// The LID form when `remote_id` was rewritten to a phone JID.
    #[serde(default)]
    lid_remote_id: Option<String>,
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

#[derive(Debug, Deserialize)]
struct PollEvent {
    chat_remote_id: String,
    message_remote_id: String,
    poll: Poll,
}

async fn find_chat_scoped(
    storage: &UserStorage,
    remote_id: &str,
    context: EventContext,
) -> Result<Option<Chat>, AppError> {
    if let Some(chat) = storage
        .get_chat_by_remote_id_scoped(remote_id, context.account_id)
        .await?
    {
        return Ok(Some(chat));
    }
    // A LID that was merged away still names its canonical chat.
    let Some(canonical) = storage
        .canonical_remote_id(remote_id, context.account_id)
        .await?
    else {
        return Ok(None);
    };
    storage
        .get_chat_by_remote_id_scoped(&canonical, context.account_id)
        .await
}

/// Find the message an update event refers to, tolerating a chat-id mismatch.
///
/// WhatsApp can name the same conversation by a LID or by a device-suffixed
/// JID while the row was stored under the phone JID. The message's own remote
/// id is stable, so falling back to it keeps a reaction, edit or receipt
/// attached instead of rejecting the event. Returns `None` when the message
/// truly is not stored yet; update handlers answer `425` so the bridge retries
/// it, while receipts treat it as a no-op (they can refer to history this
/// device never imported).
async fn resolve_message_for_event(
    storage: &UserStorage,
    chat_remote_id: &str,
    message_remote_id: &str,
    context: EventContext,
) -> Result<Option<Message>, AppError> {
    if let Some(chat) = find_chat_scoped(storage, chat_remote_id, context).await? {
        if let Some(message) = storage
            .find_message_by_remote_id(chat.id, message_remote_id)
            .await?
        {
            return Ok(Some(message));
        }
    }
    storage
        .find_message_by_remote_id_any_chat(message_remote_id, context.source, context.account_id)
        .await
}

async fn upsert_chat_event(
    storage: &UserStorage,
    event: &ChatEvent,
    context: EventContext,
) -> Result<Chat, AppError> {
    // A bridge that knows both spellings hands us the LID alias; keep it so a
    // late LID event finds this chat even after the original row is gone.
    if let Some(lid) = event.lid_remote_id.as_deref() {
        storage
            .upsert_chat_alias(lid, &event.remote_id, context.account_id)
            .await?;
    }
    // Route through an existing alias: a LID chat event must update the merged
    // chat, not recreate the row the merge just deleted.
    let remote_id = match storage
        .canonical_remote_id(&event.remote_id, context.account_id)
        .await?
    {
        Some(canonical) => canonical,
        None => event.remote_id.clone(),
    };
    let mut chat = storage
        .upsert_chat(NewChat {
            id: None,
            remote_id: Some(remote_id),
            title: event.title.clone(),
            kind: event.kind,
            avatar_url: event.avatar_url.clone(),
            source: context.source,
            account_id: context.account_id,
        })
        .await?;
    if let Some(pinned) = event.pinned {
        if pinned != chat.pinned {
            chat = storage
                .update_chat_meta(chat.id, None, None, None, None, Some(pinned), None, None)
                .await?;
        }
    }
    // The network's mute lands in `muted_until` only. `muted` is the user's
    // ppipac-side flag and must survive a sync that says "not muted on the
    // phone", otherwise a mute set here would vanish on the next reconnect.
    if let Some(stated) = event.muted_until.as_ref() {
        let until = stated.as_deref().map(parse_timestamp);
        if chat.muted_until != until {
            chat = storage.set_chat_muted_until(chat.id, until).await?;
        }
    }
    Ok(chat)
}

async fn upsert_contacts_event(
    storage: &UserStorage,
    contacts: Vec<ContactEvent>,
    context: EventContext,
) -> Result<(), AppError> {
    // A contact event often carries the address-book name before the chat
    // metadata does; use it to repair a direct chat stuck on a phone number.
    for contact in &contacts {
        if let Some(lid) = contact.lid_remote_id.as_deref() {
            storage
                .upsert_chat_alias(lid, &contact.remote_id, context.account_id)
                .await?;
        }
        if let Some(name) = contact.name.as_deref() {
            storage.rename_direct_chat(&contact.remote_id, name).await?;
        }
    }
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

fn validate_event_id(event_id: &str) -> Result<(), AppError> {
    let valid = (8..=200).contains(&event_id.len())
        && event_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':'));
    if valid {
        Ok(())
    } else {
        Err(AppError::bad_request("invalid event_id"))
    }
}

#[allow(clippy::too_many_lines)]
async fn bridge_events(
    State(state): State<Arc<AppState>>,
    Extension(group): Extension<BridgeGroup>,
    Json(envelope): Json<BridgeEventEnvelope>,
) -> Result<Json<Value>, AppError> {
    validate_event_id(&envelope.event_id)?;
    if let Some(timestamp) = envelope.timestamp.as_deref() {
        let timestamp = DateTime::parse_from_rfc3339(timestamp)
            .map_err(|_| AppError::bad_request("invalid event timestamp"))?
            .with_timezone(&Utc);
        if timestamp > now() + chrono::Duration::minutes(10) {
            return Err(AppError::bad_request(
                "event timestamp is too far in the future",
            ));
        }
    }

    let user = if let Some(account_id) = envelope.account_id {
        // Account events are authorized by the account, not by the claimed
        // user id: the bridge may run before it knows the owner, and older
        // bridges substituted the account id here. Resolve the owner from the
        // authenticated account so events can never cross users.
        let (owner_id, account) = state
            .db
            .find_bridge_account(account_id)
            .await?
            .ok_or_else(|| AppError::account_not_found("unknown account"))?;
        let source = envelope
            .source
            .ok_or_else(|| AppError::bad_request("source is required for account events"))?;
        if source != account.source {
            return Err(AppError::bad_request(
                "event source does not match the account",
            ));
        }
        if bridge_group_for_source(source) != Some(group) {
            return Err(AppError::forbidden(
                "bridge token is not valid for this account",
            ));
        }
        state
            .db
            .find_user_by_id(owner_id)
            .await?
            .ok_or_else(|| AppError::not_found("unknown user"))?
    } else {
        // Legacy user-level WhatsApp events remain supported, but only the
        // WhatsApp bridge token may send them.
        if group != BridgeGroup::Whatsapp {
            return Err(AppError::forbidden(
                "account_id and source are required for this bridge",
            ));
        }
        if envelope
            .source
            .is_some_and(|source| source != Source::Whatsapp)
        {
            return Err(AppError::bad_request("legacy events are WhatsApp-only"));
        }
        state
            .db
            .find_user_by_id(envelope.user_id)
            .await?
            .ok_or_else(|| AppError::not_found("unknown user"))?
    };

    let (context, scope_key) = match envelope.account_id {
        Some(account_id) => (
            EventContext {
                source: envelope.source.ok_or_else(|| {
                    AppError::bad_request("source is required for account events")
                })?,
                account_id: Some(account_id),
            },
            account_id.to_string(),
        ),
        None => (
            EventContext {
                source: Source::Whatsapp,
                account_id: None,
            },
            String::new(),
        ),
    };

    if state
        .db
        .bridge_event_exists(&scope_key, &envelope.event_id)
        .await?
    {
        return Ok(Json(json!({"ok": true, "duplicate": true})));
    }

    let storage = match state.storage_for(&user).await {
        Ok(storage) => storage,
        // A locked vault cannot decrypt or store anything, but an incoming
        // message should still wake the phone. Keep it in memory and replay
        // it once the account unlocks.
        Err(error) if error.code() == "locked" => {
            return queue_locked_event(&state, &user, envelope, context, &scope_key).await;
        }
        Err(error) => return Err(error),
    };
    let user_id = user.id;

    match envelope.kind.as_str() {
        "qr" => {
            let data = parse_event_data::<QrEvent>(envelope.data, "qr")?;
            if let Some(account_id) = context.account_id {
                state.ws.broadcast(
                    user_id,
                    json!({
                        "type": "qr",
                        "data": {
                            "account_id": account_id,
                            "source": context.source,
                            "qr": data.qr,
                            "expires_at": data.expires_at,
                        }
                    }),
                );
            } else {
                let status =
                    WhatsAppStatus::new(WhatsAppConnectionState::Pairing, None, None, now());
                store_whatsapp_status(&state, user_id, &status).await?;
                state.ws.broadcast(
                    user_id,
                    json!({"type": "whatsapp.qr", "data": {"qr": data.qr, "expires_at": data.expires_at}}),
                );
            }
        }
        "pairing_code" => {
            let data = parse_event_data::<PairingCodeEvent>(envelope.data, "pairing_code")?;
            if let Some(account_id) = context.account_id {
                state.ws.broadcast(
                    user_id,
                    json!({
                        "type": "pairing_code",
                        "data": {
                            "account_id": account_id,
                            "source": context.source,
                            "code": data.code,
                            "phone_number": data.phone_number,
                            "expires_at": data.expires_at,
                        }
                    }),
                );
            } else {
                state.ws.broadcast(
                    user_id,
                    json!({
                        "type": "whatsapp.pairing_code",
                        "data": {
                            "code": data.code,
                            "phone_number": data.phone_number,
                            "expires_at": data.expires_at,
                        }
                    }),
                );
            }
        }
        "connection" => {
            let data = parse_event_data::<ConnectionEvent>(envelope.data, "connection")?;
            if let Some(account_id) = context.account_id {
                let status = AccountStatus::from_bridge_state(&data.state);
                let stored = state
                    .db
                    .find_bridge_account(account_id)
                    .await?
                    .ok_or_else(|| AppError::account_not_found("unknown account"))?
                    .1;
                // Account bridges send `remote_account_id`; WhatsApp sends
                // `phone_number`. Keep the stored id when the event omits both
                // instead of clearing it on every status change.
                let remote_account_id = data
                    .remote_account_id
                    .clone()
                    .or_else(|| data.phone_number.clone());
                let updated = state
                    .db
                    .update_bridge_account(
                        user_id,
                        account_id,
                        BridgeAccountUpdate {
                            status: Some(status),
                            last_error: Some(data.last_error.clone()),
                            remote_account_id: remote_account_id.clone().map(Some),
                            display_name: bridge_reported_display_name(
                                &stored,
                                data.display_name.as_deref(),
                            ),
                            capabilities: data.capabilities,
                            ..BridgeAccountUpdate::default()
                        },
                    )
                    .await?;
                state.ws.broadcast(
                    user_id,
                    json!({
                        "type": "connection",
                        "data": {
                            "account_id": account_id,
                            "source": context.source,
                            "status": status,
                            "last_error": data.last_error,
                            "remote_account_id": remote_account_id,
                        }
                    }),
                );
                broadcast_account(&state, user_id, &updated);
            } else {
                let connection_state = WhatsAppConnectionState::parse(&data.state)
                    .ok_or_else(|| AppError::bad_request("unknown WhatsApp connection state"))?;
                let mut status = WhatsAppStatus::new(
                    connection_state,
                    data.phone_number,
                    data.last_error,
                    now(),
                );
                status.last_error_code = data.last_error_code;
                store_whatsapp_status(&state, user_id, &status).await?;
                state
                    .ws
                    .broadcast(user_id, json!({"type": "whatsapp.status", "data": &status}));
            }
        }
        "chat" => {
            let data = parse_event_data::<ChatEvent>(envelope.data, "chat")?;
            let mut chat = upsert_chat_event(&storage, &data, context).await?;
            // Reading elsewhere clears the badge here, but only a zero is
            // trusted: a positive count is the phone's own counter (ppipac
            // tracks its own unread) and `-1` means "marked unread". History
            // snapshots skip this, and the compare-and-swap makes a message
            // that lands between the read and the update win.
            if !data.historical && data.unread_count == Some(0) && chat.unread_count > 0 {
                chat = storage
                    .mark_read_if_unread(chat.id, i64::from(chat.unread_count))
                    .await?;
            }
            // A left group is tombstoned: a reconnect snapshot or stale sync
            // must not re-insert it into any client's inbox.
            if chat.left_at.is_none() {
                broadcast_chat(&state, &storage, user_id, chat).await?;
            }
        }
        "message" => {
            let data = parse_event_data::<MessageEvent>(envelope.data, "message")?;
            handle_bridge_message(&state, &storage, &user, data, context, true).await?;
        }
        "message_update" => {
            let data = parse_event_data::<MessageUpdateEvent>(envelope.data, "message_update")?;
            handle_message_update(&state, &storage, user_id, data, context).await?;
        }
        "message_media" => {
            let data = parse_event_data::<MessageMediaEvent>(envelope.data, "message_media")?;
            handle_message_media(&state, &storage, user_id, data, context).await?;
        }
        "message_delete" => {
            let data = parse_event_data::<MessageDeleteEvent>(envelope.data, "message_delete")?;
            handle_message_delete(&state, &storage, user_id, data, context).await?;
        }
        "reaction" => {
            let data = parse_event_data::<ReactionEvent>(envelope.data, "reaction")?;
            handle_reaction(&state, &storage, user_id, data, context).await?;
        }
        "receipt" => {
            let data = parse_event_data::<ReceiptEvent>(envelope.data, "receipt")?;
            handle_receipt(&state, &storage, user_id, data, context).await?;
        }
        "presence" => {
            let data = parse_event_data::<PresenceEvent>(envelope.data, "presence")?;
            if let Some(chat) = find_chat_scoped(&storage, &data.chat_remote_id, context).await? {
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
            if let Some(chat) = find_chat_scoped(&storage, &data.chat_remote_id, context).await? {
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
        "poll" | "poll_update" => {
            let data = parse_event_data::<PollEvent>(envelope.data, "poll")?;
            handle_poll_event(&state, &storage, user_id, data, context).await?;
        }
        "contacts" => {
            let data = parse_event_data::<ContactsEvent>(envelope.data, "contacts")?;
            upsert_contacts_event(&storage, data.contacts, context).await?;
        }
        "group" => {
            let data = parse_event_data::<GroupEvent>(envelope.data, "group")?;
            if let Some(chat) = find_chat_scoped(&storage, &data.remote_id, context).await? {
                let participants: Vec<ChatParticipant> = data
                    .participants
                    .into_iter()
                    .filter(|participant| !participant.remote_id.is_empty())
                    .map(|participant| ChatParticipant {
                        id: participant.remote_id,
                        name: participant
                            .name
                            .map(|name| name.trim().to_owned())
                            .filter(|name| !name.is_empty()),
                        phone_number: participant.phone_number,
                        admin: participant
                            .admin
                            .map(|admin| admin.trim().to_owned())
                            .filter(|admin| !admin.is_empty()),
                    })
                    .collect();
                // A full metadata event replaces the list; a membership change
                // only carries the people it touched. A join request is not a
                // membership yet and must not add anybody.
                match data.action.as_deref() {
                    Some("join_request") => {}
                    Some("remove") => {
                        let ids: Vec<String> =
                            participants.into_iter().map(|entry| entry.id).collect();
                        storage.remove_chat_participants(chat.id, &ids).await?;
                    }
                    Some(_) => {
                        storage
                            .upsert_chat_participants(chat.id, &participants)
                            .await?;
                    }
                    None => {
                        storage
                            .replace_chat_participants(chat.id, &participants)
                            .await?;
                    }
                }
                // Send the list as it is now, not the delta the bridge named.
                let current = storage.list_chat_participants(chat.id).await?;
                state.ws.broadcast(
                    user_id,
                    json!({
                        "type": "chat.participants",
                        "data": { "chat_id": chat.id, "participants": current }
                    }),
                );
            }
        }
        "history" => {
            let data = parse_event_data::<HistoryEvent>(envelope.data, "history")?;
            for chat_event in &data.chats {
                let chat = upsert_chat_event(&storage, chat_event, context).await?;
                broadcast_chat(&state, &storage, user_id, chat).await?;
            }
            upsert_contacts_event(&storage, data.contacts, context).await?;
        }
        other => {
            // Kinds the bridge can emit that this build does not model yet
            // (WhatsApp stories, call signalling, channels). Acknowledge them so
            // the dispatcher stops retrying, but say so once with the kind — a
            // silent 404/400 here is what sent receipts to the bin.
            if matches!(other, "status" | "call" | "newsletter") {
                tracing::warn!(
                    kind = other,
                    event_id = %envelope.event_id,
                    "bridge event kind is not modelled by this server; ignoring"
                );
                return Ok(Json(json!({"ok": true, "ignored": true})));
            }
            tracing::warn!(
                kind = other,
                event_id = %envelope.event_id,
                "unknown bridge event kind"
            );
            return Err(AppError::bad_request(format!(
                "unknown bridge event type: {other}"
            )));
        }
    }

    tracing::debug!(
        kind = envelope.kind.as_str(),
        event_id = %envelope.event_id,
        "bridge event applied"
    );

    // Record only after the event applied successfully. A failed event can be
    // retried instead of being swallowed as a duplicate.
    let _ = state
        .db
        .record_bridge_event(&scope_key, &envelope.event_id, user_id)
        .await?;
    Ok(Json(json!({"ok": true})))
}

#[derive(Debug, Deserialize)]
struct QrEvent {
    qr: String,
    expires_at: String,
}

#[derive(Debug, Deserialize)]
struct PairingCodeEvent {
    code: String,
    phone_number: String,
    expires_at: String,
}

#[derive(Debug, Deserialize)]
struct ConnectionEvent {
    state: String,
    #[serde(default)]
    phone_number: Option<String>,
    /// Account bridges (Telegram/Discord/Slack/Matrix/Meta) report the bot or
    /// app id here instead of a phone number.
    #[serde(default)]
    remote_account_id: Option<String>,
    #[serde(default)]
    display_name: Option<String>,
    /// Real capabilities reported by the bridge, which can be narrower than the
    /// static source matrix (for example Meta has no mentions).
    #[serde(default)]
    capabilities: Option<Capabilities>,
    #[serde(default)]
    last_error: Option<String>,
    /// Stable reason for `last_error` (`pairing_expired`, `device_removed`, …).
    #[serde(default)]
    last_error_code: Option<String>,
}

async fn handle_bridge_message(
    state: &AppState,
    storage: &Arc<UserStorage>,
    user: &User,
    event: MessageEvent,
    context: EventContext,
    notify: bool,
) -> Result<(), AppError> {
    let user_id = user.id;
    let chat = upsert_chat_event(storage, &event.chat, context).await?;
    // A left group is tombstoned: backlog/replay events must neither store new
    // messages nor wake clients, or a reconnect would resurrect the chat.
    if chat.left_at.is_some() {
        return Ok(());
    }

    if let Some(existing) = storage
        .find_message_by_remote_id(chat.id, &event.message.remote_id)
        .await?
    {
        // A history replay or a retried pending event can carry media for a
        // message that was first stored while the upload failed. Upgrade the
        // existing row instead of dropping the bytes.
        if existing.media.is_none() {
            if let Some(media) = event.message.media.as_ref() {
                if storage.get_media(media.id).await?.is_none() {
                    return Err(AppError::bad_request("message references unknown media"));
                }
                let updated = storage.set_message_media(existing.id, media.id).await?;
                index_message(state, user_id, storage, &updated).await;
                broadcast_message(state, user_id, "message.updated", &updated);
            }
        }
        // History replays and reconnect echoes carry the poll creation message
        // again, with whatever tally the bridge could reconstruct from the
        // ballots it received. The row already exists, so without this the
        // poll would keep a stale count forever.
        {
            let _poll_guard = storage.lock_poll(existing.id).await;
            let latest = storage
                .get_message(existing.id)
                .await?
                .unwrap_or_else(|| existing.clone());
            if let (Some(stored), Some(incoming)) =
                (latest.poll.as_ref(), event.message.poll.as_ref())
            {
                if stored.native
                    && incoming.native
                    && stored.id == incoming.id
                    && (stored.totals != incoming.totals
                        || stored.voters != incoming.voters
                        || stored.counts_partial != incoming.counts_partial)
                {
                    let mut merged = merge_native_poll(Some(stored), incoming.clone());
                    resolve_poll_voter_names(storage, chat.id, &mut merged).await?;
                    let updated = storage.set_poll(latest.id, &merged).await?;
                    if let Some(poll) = updated.poll.clone() {
                        broadcast_message(state, user_id, "message.updated", &updated);
                        broadcast_poll(state, user_id, &updated, &poll);
                    }
                }
            }
        }
        // A replay or a second device can carry a fresher delivery status than
        // the first copy. Promote forward only, so a `pending` echo of our own
        // send never erases a `read` recorded from a receipt.
        if let Some(status) = event.message.status {
            if storage.promote_status(existing.id, status).await? {
                let updated = load_message(storage, existing.id).await?;
                broadcast_message(state, user_id, "message.updated", &updated);
            }
        }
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

    // WhatsApp sends `@125413296730353`; ppipac stores what people read:
    // `@Jakub Sixta`, and keeps the names with the message.
    let (localized_text, mentions) =
        localize_mentions(storage, chat.id, event.message.text.clone()).await?;
    let mut poll = event.message.poll;
    if let Some(poll) = poll.as_mut() {
        resolve_poll_voter_names(storage, chat.id, poll).await?;
    }

    let mut message = storage
        .insert_message(NewMessage {
            id: None,
            chat_id: chat.id,
            remote_id: Some(event.message.remote_id.clone()),
            sender_id: event.message.sender_remote_id.clone(),
            sender_name: event.message.sender_name.clone(),
            sender_avatar: event.message.sender_avatar.clone(),
            direction: event.message.direction,
            kind: event.message.kind,
            text: localized_text,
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
            poll,
            thread_id: event.message.thread_id.and_then(|id| {
                let trimmed = id.trim();
                (!trimmed.is_empty()).then(|| trimmed.to_owned())
            }),
            source: context.source,
            account_id: context.account_id,
        })
        .await?;

    if !mentions.is_empty() {
        message = storage.set_message_mentions(message.id, &mentions).await?;
    }

    index_message(state, user_id, storage, &message).await;

    let historical = event.message.historical;
    if !historical && event.message.direction == Direction::Incoming {
        storage.increment_unread(chat.id).await?;
    }

    // Rules run for every ingested message, including historical imports and
    // outgoing bridge echoes. A failed evaluation is logged by code and never
    // drops the message.
    let services = ActionServices::from_state(state);
    if preference_flag(state, user_id, "messaging.rules", true).await {
        if let Err(error) = state
            .rules
            .evaluate_message(storage, user, &message, &services)
            .await
        {
            tracing::warn!(code = error.code(), "rule evaluation failed");
        }
    }

    if historical {
        // A backlog (the bridge was offline for a while) arrives as one burst
        // of historical messages. Open clients still need to know: move the
        // chat row to its newest message and ask for one delta instead of
        // firing a `message.new` notice per recovered message.
        let chat = load_chat(storage, chat.id).await?;
        broadcast_chat(state, storage, user_id, chat).await?;
        state.ws.broadcast(
            user_id,
            json!({"type": "sync", "data": {"reason": "history"}}),
        );
        return Ok(());
    }

    broadcast_message(state, user_id, "message.new", &message);
    if let Some(poll) = &message.poll {
        broadcast_poll(state, user_id, &message, poll);
    }
    let chat = load_chat(storage, chat.id).await?;
    broadcast_chat(state, storage, user_id, chat.clone()).await?;

    if notify && message.direction == Direction::Incoming {
        let sender_name = message
            .raw_metadata
            .as_ref()
            .and_then(|value| value.get("sender_name"))
            .and_then(Value::as_str);
        notify_incoming(state, user, chat.id, &message, &chat.title, sender_name).await;
    }
    Ok(())
}

async fn handle_message_update(
    state: &AppState,
    storage: &UserStorage,
    user_id: Uuid,
    event: MessageUpdateEvent,
    context: EventContext,
) -> Result<(), AppError> {
    let message = resolve_message_for_event(
        storage,
        &event.chat_remote_id,
        &event.message_remote_id,
        context,
    )
    .await?
    .ok_or_else(|| {
        AppError::retry_later(format!(
            "message not stored yet: {}",
            event.message_remote_id
        ))
    })?;

    if let Some(text) = &event.text {
        // An edit can add or drop a mention, so resolve both text and names.
        let (localized, mentions) =
            localize_mentions(storage, message.chat_id, Some(text.clone())).await?;
        storage
            .update_message_text(
                message.id,
                localized.as_deref().unwrap_or_default(),
                event.edited_at.as_deref().map_or_else(now, parse_timestamp),
            )
            .await?;
        storage.set_message_mentions(message.id, &mentions).await?;
    }
    if let Some(status) = event.status {
        // Forward only: an edit that also reports a status must not undo a
        // delivery/read already recorded from a receipt.
        storage.promote_status(message.id, status).await?;
    }
    if let Some(reactions) = &event.reactions {
        storage.set_reactions(message.id, reactions).await?;
    }

    let message = load_message(storage, message.id).await?;
    index_message(state, user_id, storage, &message).await;
    broadcast_message(state, user_id, "message.updated", &message);
    Ok(())
}

async fn handle_message_media(
    state: &AppState,
    storage: &UserStorage,
    user_id: Uuid,
    event: MessageMediaEvent,
    context: EventContext,
) -> Result<(), AppError> {
    let message = resolve_message_for_event(
        storage,
        &event.chat_remote_id,
        &event.message_remote_id,
        context,
    )
    .await?
    .ok_or_else(|| {
        AppError::retry_later(format!(
            "message not stored yet: {}",
            event.message_remote_id
        ))
    })?;
    if storage.get_media(event.media_id).await?.is_none() {
        return Err(AppError::bad_request("message references unknown media"));
    }

    let message = storage
        .set_message_media(message.id, event.media_id)
        .await?;
    index_message(state, user_id, storage, &message).await;
    broadcast_message(state, user_id, "message.updated", &message);
    Ok(())
}

async fn handle_message_delete(
    state: &AppState,
    storage: &UserStorage,
    user_id: Uuid,
    event: MessageDeleteEvent,
    context: EventContext,
) -> Result<(), AppError> {
    let message = resolve_message_for_event(
        storage,
        &event.chat_remote_id,
        &event.message_remote_id,
        context,
    )
    .await?
    .ok_or_else(|| {
        AppError::retry_later(format!(
            "message not stored yet: {}",
            event.message_remote_id
        ))
    })?;

    let reason = event.reason.as_deref().unwrap_or("deleted_for_everyone");
    let deleted = storage.mark_deleted(message.id, Some(reason)).await?;
    state.search.set_deleted(user_id, deleted.id, true).await;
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
    context: EventContext,
) -> Result<(), AppError> {
    let message = resolve_message_for_event(
        storage,
        &event.chat_remote_id,
        &event.message_remote_id,
        context,
    )
    .await?
    .ok_or_else(|| {
        AppError::retry_later(format!(
            "message not stored yet: {}",
            event.message_remote_id
        ))
    })?;

    // A reaction we sent ourselves must be stored under our local user id, not
    // a network sender id, so it dedupes with locally-added reactions and can
    // be removed again. Bridges flag this with `from_me`; account bridges that
    // echo the bot's own reaction without the flag are caught by matching the
    // account's remote id.
    let sender_id = if event.from_me
        || reaction_from_own_account(state, user_id, context, &event.sender_remote_id).await?
    {
        user_id.to_string()
    } else {
        event.sender_remote_id.clone()
    };

    // An empty emoji only means "remove" (WhatsApp's wire format); adding an
    // empty reaction would create a blank chip, so ignore it.
    if !event.remove && event.emoji.is_empty() {
        return Ok(());
    }

    let mut reactions = message.reactions;
    // WhatsApp keeps one reaction per person. An add from a sender replaces
    // whatever they had before (the wire sends no removal for the old emoji),
    // and an empty emoji is WhatsApp's "remove" form. Either way, drop the
    // sender's rows first so one person can never end up with two chips.
    reactions.retain(|reaction| reaction.sender_id != sender_id);
    if !event.remove {
        reactions.push(crate::models::Reaction {
            emoji: event.emoji,
            sender_id,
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

/// True when this reaction's sender is the bridge account itself, i.e. our own
/// reaction echoed back. Matches the account's `remote_account_id`.
async fn reaction_from_own_account(
    state: &AppState,
    user_id: Uuid,
    context: EventContext,
    sender_remote_id: &str,
) -> Result<bool, AppError> {
    let Some(account_id) = context.account_id else {
        return Ok(false);
    };
    if sender_remote_id.is_empty() {
        return Ok(false);
    }
    let account = state.db.get_bridge_account(user_id, account_id).await?;
    Ok(account
        .as_ref()
        .and_then(|account| account.remote_account_id.as_deref())
        .is_some_and(|remote_account_id| remote_account_id == sender_remote_id))
}

async fn handle_receipt(
    state: &AppState,
    storage: &UserStorage,
    user_id: Uuid,
    event: ReceiptEvent,
    context: EventContext,
) -> Result<(), AppError> {
    let status = DeliveryStatus::parse(&event.status)
        .ok_or_else(|| AppError::bad_request("unknown receipt status"))?;
    if !matches!(
        status,
        DeliveryStatus::Sent
            | DeliveryStatus::Delivered
            | DeliveryStatus::Read
            | DeliveryStatus::Failed
    ) {
        return Err(AppError::bad_request("invalid receipt status"));
    }

    // The chat may be named by a different JID form than the row that stored
    // the message (LID vs phone JID, or a `:device` suffix), so a miss falls
    // back to the message id itself. An id we have never seen is a no-op: the
    // bridge has no retry for it and 404 would make it drop the whole batch.
    let chat = find_chat_scoped(storage, &event.chat_remote_id, context).await?;
    let mut matched: Vec<(String, Uuid, Uuid)> = Vec::new();
    let mut applied: Vec<(Uuid, Uuid)> = Vec::new();
    let mut unknown = 0usize;
    for remote_id in &event.message_remote_ids {
        let mut message = None;
        if let Some(chat) = chat.as_ref() {
            message = storage
                .find_message_by_remote_id(chat.id, remote_id)
                .await?;
        }
        if message.is_none() {
            message = storage
                .find_message_by_remote_id_any_chat(remote_id, context.source, context.account_id)
                .await?;
        }
        let Some(message) = message else {
            unknown += 1;
            continue;
        };
        matched.push((remote_id.clone(), message.chat_id, message.id));
        // A message that was not read before cannot have real reader rows;
        // any it carries came from an older bridge storing a delivery ack.
        // Clear them when a real read arrives so stale names never reappear.
        if status == DeliveryStatus::Read && message.status != DeliveryStatus::Read {
            storage.clear_message_reads(message.id).await?;
        }
        // Forward only, with `failed` as the documented exception: a late
        // `delivered` must not clear a `read`, but a rejection must override
        // the optimistic tick, and a later ack may recover it. See
        // `promote_status`.
        if storage.promote_status(message.id, status).await? {
            applied.push((message.chat_id, message.id));
        }
    }

    // Reader identities belong to a real read receipt only. WhatsApp sends
    // per-participant entries on group receipts, including delivery acks on
    // some clients; delivered/played/sent must never become "Seen by". Names
    // come from the same sources a mention or poll voter uses (members,
    // contacts, people who wrote here), with the phone number as the last
    // resort and never the raw LID.
    let mut readers_by_chat: HashMap<Uuid, Vec<(Uuid, MessageRead)>> = HashMap::new();
    if status == DeliveryStatus::Read {
        for reader in &event.readers {
            let Some((_, chat_id, message_id)) = matched
                .iter()
                .find(|(remote_id, _, _)| remote_id == &reader.message_remote_id)
            else {
                continue;
            };
            let Some(read_at) = reader
                .timestamp
                .as_deref()
                .and_then(|value| DateTime::parse_from_rfc3339(value).ok())
                .map(|value| value.with_timezone(&Utc))
            else {
                continue;
            };
            readers_by_chat.entry(*chat_id).or_default().push((
                *message_id,
                MessageRead {
                    remote_id: reader.user_remote_id.clone(),
                    name: None,
                    read_at,
                },
            ));
        }
    }
    let mut stored_reads: Vec<(Uuid, MessageRead)> = Vec::new();
    for (chat_id, readers) in readers_by_chat {
        let sources = storage.mention_name_sources(chat_id).await?;
        let names = crate::mentions::name_index(&sources);
        let mut by_message: HashMap<Uuid, Vec<MessageRead>> = HashMap::new();
        for (message_id, mut reader) in readers {
            reader.name = voter_display_name(&reader.remote_id, &names, &sources);
            let rows = by_message.entry(message_id).or_default();
            match rows
                .iter_mut()
                .find(|existing| existing.remote_id == reader.remote_id)
            {
                Some(existing) if existing.read_at < reader.read_at => *existing = reader,
                Some(_) => {}
                None => rows.push(reader),
            }
        }
        for (message_id, reads) in by_message {
            storage.record_message_reads(message_id, &reads).await?;
            stored_reads.extend(reads.into_iter().map(|read| (message_id, read)));
        }
    }

    if applied.is_empty() && stored_reads.is_empty() {
        // `unknown` counts ids with no stored message. When it is smaller than
        // the event, the rest were found but their status was already further
        // along, which is not the same as "nothing matched".
        let outcome = if unknown == event.message_remote_ids.len() {
            "receipt matched no stored message; ignoring"
        } else {
            "receipt matched a message that was already further along"
        };
        tracing::info!(
            kind = "receipt",
            chat_remote_id = %event.chat_remote_id,
            receipt_status = status.as_str(),
            unknown,
            total = event.message_remote_ids.len(),
            "{outcome}"
        );
        return Ok(());
    }

    // Broadcast per chat so clients receive the shape they already expect,
    // plus the readers so the bubble can show "Seen by" without a refetch.
    let mut grouped: Vec<(Uuid, Vec<Uuid>, Vec<Value>)> = Vec::new();
    for (chat_id, message_id) in applied {
        match grouped.iter_mut().find(|(id, _, _)| *id == chat_id) {
            Some((_, ids, _)) => ids.push(message_id),
            None => grouped.push((chat_id, vec![message_id], Vec::new())),
        }
    }
    for (message_id, read) in stored_reads {
        let Some(chat_id) = matched
            .iter()
            .find(|(_, _, id)| *id == message_id)
            .map(|(_, chat_id, _)| *chat_id)
        else {
            continue;
        };
        let entry = match grouped.iter_mut().find(|(id, _, _)| *id == chat_id) {
            Some(entry) => entry,
            None => {
                grouped.push((chat_id, Vec::new(), Vec::new()));
                grouped.last_mut().expect("just pushed")
            }
        };
        if !entry.1.contains(&message_id) {
            entry.1.push(message_id);
        }
        entry.2.push(json!({
            "message_id": message_id,
            "remote_id": read.remote_id,
            "name": read.name,
            "read_at": read.read_at,
        }));
    }
    for (chat_id, message_ids, reads) in grouped {
        state.ws.broadcast(
            user_id,
            json!({
                "type": "receipt",
                "data": {
                    "chat_id": chat_id,
                    "message_ids": message_ids,
                    "status": status,
                    "timestamp": event.timestamp,
                    "reads": reads,
                }
            }),
        );
    }
    Ok(())
}

async fn handle_poll_event(
    state: &AppState,
    storage: &UserStorage,
    user_id: Uuid,
    event: PollEvent,
    context: EventContext,
) -> Result<(), AppError> {
    let message = resolve_message_for_event(
        storage,
        &event.chat_remote_id,
        &event.message_remote_id,
        context,
    )
    .await?
    .ok_or_else(|| {
        AppError::retry_later(format!(
            "message not stored yet: {}",
            event.message_remote_id
        ))
    })?;
    // Serialize with local votes, closes and replayed poll echoes; re-read
    // inside the lock so the merge always starts from the latest stored poll.
    let _poll_guard = storage.lock_poll(message.id).await;
    let message = storage
        .get_message(message.id)
        .await?
        .ok_or_else(|| AppError::not_found("message not found"))?;
    // A poll_update must update the poll that is already stored, never replace
    // a native poll with a malformed or unrelated body (which would wipe the
    // local ballot and totals). The bridge may derive a different poll id from
    // the WhatsApp message id than the UUID this server created, so resolve by
    // message_remote_id and keep the stored poll identity.
    let mut poll = match message.poll.as_ref() {
        Some(stored) if stored.native && event.poll.native => {
            let mut merged = merge_native_poll(Some(stored), event.poll);
            merged.id = stored.id;
            merged
        }
        None if event.poll.native => merge_native_poll(None, event.poll),
        Some(_) => {
            tracing::warn!(
                kind = "poll_update",
                message_remote_id = %event.message_remote_id,
                "poll update does not match a native poll; ignoring"
            );
            return Ok(());
        }
        None => return Ok(()),
    };
    resolve_poll_voter_names(storage, message.chat_id, &mut poll).await?;
    let message = storage.set_poll(message.id, &poll).await?;
    let poll = message
        .poll
        .clone()
        .ok_or_else(|| AppError::internal("poll disappeared after update"))?;
    broadcast_message(state, user_id, "message.updated", &message);
    broadcast_poll(state, user_id, &message, &poll);
    Ok(())
}

/// Fold a bridge update into the poll stored here.
///
/// A native tally comes from the bridge's encrypted-ballot count; the bridge
/// can report totals (anonymous) or totals plus per-voter ballots (public).
/// This instance's own vote never arrives as a voter body, so keep the locally
/// recorded ballot (the UI shows the choice, and a re-vote replaces it) while
/// taking whatever the network knows about the counts, the voters and the poll
/// body.
///
/// Merge rule: only a **complete snapshot** — not marked `counts_partial` and
/// carrying a tally row for every option — is authoritative. It may lower a
/// count or drop a voter (a real unvote or vote change). Any other update is
/// merged monotonically: counts never decrease, voters are unioned by identity
/// (the incoming ballot replaces the same person's old one), and the tally is
/// marked partial because it is only a lower bound.
fn merge_native_poll(existing: Option<&Poll>, incoming: Poll) -> Poll {
    let Some(existing) = existing.filter(|existing| existing.native && incoming.native) else {
        return incoming;
    };

    // Keep the stored option ids (the server's UUIDs) and map the bridge's
    // option labels onto them; only genuinely new labels are appended.
    let mut options = existing.options.clone();
    if options.is_empty() {
        options.clone_from(&incoming.options);
    } else {
        for incoming_option in &incoming.options {
            if options.iter().any(|option| {
                option.id == incoming_option.id || option.text == incoming_option.text
            }) {
                continue;
            }
            options.push(incoming_option.clone());
        }
    }

    // Match incoming totals by option id or (when the bridge uses different
    // ids) by the option's label once, so completeness and the per-option
    // merge use the same rows.
    let incoming_rows: Vec<Option<u32>> = options
        .iter()
        .map(|option| {
            incoming
                .totals
                .iter()
                .find(|total| total.option_id == option.id)
                .or_else(|| {
                    incoming
                        .options
                        .iter()
                        .find(|incoming_option| incoming_option.text == option.text)
                        .and_then(|incoming_option| {
                            incoming
                                .totals
                                .iter()
                                .find(|total| total.option_id == incoming_option.id)
                        })
                })
                .map(|total| total.count)
        })
        .collect();
    let complete_snapshot = !incoming.counts_partial
        && !incoming.totals.is_empty()
        && !incoming.options.is_empty()
        && incoming_rows.iter().all(Option::is_some);

    let remapped_voters =
        remap_poll_voter_options(incoming.voters.clone(), &incoming.options, &options);
    let voters = if incoming.anonymous {
        Vec::new()
    } else if complete_snapshot {
        // A complete snapshot may remove a voter that retracted. Keep existing
        // identities when a public snapshot reports positive counts but no
        // voters at all: an older bridge sends totals without the ballot map.
        if remapped_voters.is_empty()
            && incoming_rows.iter().flatten().any(|count| *count > 0)
            && !existing.voters.is_empty()
        {
            existing.voters.clone()
        } else {
            merge_poll_voters_complete(&existing.voters, remapped_voters)
        }
    } else {
        merge_poll_voters_union(&existing.voters, remapped_voters)
    };

    let mut totals = Vec::with_capacity(options.len());
    for (option, incoming_count) in options.iter().zip(incoming_rows) {
        let existing_count = existing
            .totals
            .iter()
            .find(|total| total.option_id == option.id)
            .map_or(0, |total| total.count);
        let count = if complete_snapshot {
            incoming_count.unwrap_or(existing_count)
        } else {
            incoming_count.map_or(existing_count, |count| existing_count.max(count))
        };
        totals.push(PollTotal {
            option_id: option.id.clone(),
            count,
        });
    }

    let mut merged = existing.clone();
    if existing.question.trim().is_empty() && !incoming.question.trim().is_empty() {
        merged.question.clone_from(&incoming.question);
    }
    merged.options = options;
    // Local-only fields the bridge's stateless copy cannot know: closed state,
    // expiry and audience flags must not be reset by an update.
    merged.multiple = existing.multiple;
    merged.anonymous = existing.anonymous;
    merged.expires_at = existing.expires_at.or(incoming.expires_at);
    merged.closed = existing.closed || incoming.closed;
    merged.voters = if merged.anonymous { Vec::new() } else { voters };
    merged.totals = totals;
    merged.counts_partial = !complete_snapshot;
    merged
}

/// Translate voter option ids from the bridge's poll body to the stored
/// option ids using the option label as the stable join key.
fn remap_poll_voter_options(
    voters: Vec<PollVoter>,
    incoming_options: &[PollOption],
    stored_options: &[PollOption],
) -> Vec<PollVoter> {
    voters
        .into_iter()
        .map(|mut voter| {
            let mut options = Vec::with_capacity(voter.options.len());
            for option_id in voter.options {
                let mapped = if stored_options.iter().any(|option| option.id == option_id) {
                    option_id
                } else {
                    incoming_options
                        .iter()
                        .find(|option| option.id == option_id)
                        .and_then(|incoming_option| {
                            stored_options
                                .iter()
                                .find(|option| option.text == incoming_option.text)
                                .map(|option| option.id.clone())
                        })
                        .unwrap_or(option_id)
                };
                if !options.contains(&mapped) {
                    options.push(mapped);
                }
            }
            voter.options = options;
            voter
        })
        .collect()
}

/// Replace voters wholesale from a complete snapshot: an incoming entry
/// replaces the same person's previous ballot, a person missing from the
/// snapshot retracted, and a blank incoming name keeps the one already
/// resolved here.
fn merge_poll_voters_complete(
    existing: &[PollVoter],
    mut incoming: Vec<PollVoter>,
) -> Vec<PollVoter> {
    for voter in &mut incoming {
        if voter
            .name
            .as_deref()
            .is_none_or(|name| name.trim().is_empty())
        {
            voter.name = existing
                .iter()
                .find(|old| old.id == voter.id)
                .and_then(|old| old.name.clone())
                .filter(|name| !name.trim().is_empty());
        }
    }
    incoming
}

/// Union voters from a partial update by identity: a known voter who is absent
/// from the partial list stays known (absence is not a retraction), while the
/// same person appearing again replaces their selection.
fn merge_poll_voters_union(existing: &[PollVoter], incoming: Vec<PollVoter>) -> Vec<PollVoter> {
    let mut merged = existing.to_vec();
    for voter in incoming {
        let incoming_name = voter.name.clone().filter(|name| !name.trim().is_empty());
        if let Some(position) = merged.iter().position(|old| old.id == voter.id) {
            let old_name = merged[position]
                .name
                .clone()
                .filter(|name| !name.trim().is_empty());
            merged[position] = PollVoter {
                name: incoming_name.or(old_name),
                ..voter
            };
        } else {
            merged.push(PollVoter {
                name: incoming_name,
                ..voter
            });
        }
    }
    merged
}

/// Resolve display names for the voters an update carries.
///
/// The same sources mentions use: the chat's member list, contacts and people
/// who already wrote here. A voter with no known name falls back to the phone
/// number when one is known, never to a raw LID.
async fn resolve_poll_voter_names(
    storage: &UserStorage,
    chat_id: Uuid,
    poll: &mut Poll,
) -> Result<(), AppError> {
    if poll.anonymous {
        poll.voters.clear();
        return Ok(());
    }
    if poll.voters.is_empty() {
        return Ok(());
    }
    let sources = storage.mention_name_sources(chat_id).await?;
    let names = crate::mentions::name_index(&sources);
    for voter in &mut poll.voters {
        if voter
            .name
            .as_deref()
            .is_some_and(|name| !name.trim().is_empty())
        {
            continue;
        }
        voter.name = voter_display_name(&voter.id, &names, &sources);
    }
    Ok(())
}

/// A name for one voter id: the mention index first, then the phone number the
/// chat knows for it. Returns `None` rather than showing a LID as a person.
fn voter_display_name(
    id: &str,
    names: &HashMap<String, String>,
    sources: &[crate::mentions::NameSource],
) -> Option<String> {
    let token = mention_token(id);
    if let Some(name) = names.get(token) {
        return Some(name.clone());
    }
    // A phone JID's user part is the number itself.
    if id.ends_with("@s.whatsapp.net") && token.chars().all(|c| c.is_ascii_digit()) {
        return Some(format!("+{token}"));
    }
    // A LID is not a name; use its known phone twin when there is one.
    let phone = sources
        .iter()
        .find(|source| source.id == id)
        .and_then(|source| source.phone.as_deref())
        .map(|phone| {
            phone
                .chars()
                .filter(char::is_ascii_digit)
                .collect::<String>()
        })
        .filter(|digits| digits.len() >= 7)?;
    Some(format!("+{phone}"))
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
    Extension(group): Extension<BridgeGroup>,
    Path(user_id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    require_group(group, BridgeGroup::Whatsapp)?;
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
    Extension(group): Extension<BridgeGroup>,
    Path(user_id): Path<Uuid>,
    Json(input): Json<CredsInput>,
) -> Result<Json<Value>, AppError> {
    require_group(group, BridgeGroup::Whatsapp)?;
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
    Extension(group): Extension<BridgeGroup>,
    Path(user_id): Path<Uuid>,
) -> Result<Json<Value>, AppError> {
    require_group(group, BridgeGroup::Whatsapp)?;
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
    Extension(group): Extension<BridgeGroup>,
    Path((user_id, media_id)): Path<(Uuid, Uuid)>,
) -> Result<Response, AppError> {
    require_group(group, BridgeGroup::Whatsapp)?;
    let user = internal_user(&state, user_id).await?;
    let storage = state.storage_for(&user).await?;
    let (media, bytes) = storage.read_media_bytes(media_id).await?;
    Ok(bytes_response(&media, bytes))
}

async fn internal_upload_media(
    State(state): State<Arc<AppState>>,
    Extension(group): Extension<BridgeGroup>,
    Path(user_id): Path<Uuid>,
    multipart: Multipart,
) -> Result<(StatusCode, Json<MediaResponse>), AppError> {
    require_group(group, BridgeGroup::Whatsapp)?;
    let user = internal_user(&state, user_id).await?;
    let storage = state.storage_for(&user).await?;
    let mut parts = parse_upload(multipart).await?;
    let kind = resolve_kind_internal(&mut parts)?;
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
                ephemeral: false,
                expires_at: None,
                waveform: None,
                transcription: None,
                transcription_status: None,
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
struct MissingMediaQuery {
    #[serde(default)]
    limit: Option<u32>,
    #[serde(default)]
    before_ts: Option<i64>,
    #[serde(default)]
    before_id: Option<String>,
}

/// Messages the bridge should try to re-archive: the app has a bubble for them
/// but no file, because history media was skipped or a media URL expired.
async fn internal_missing_media(
    State(state): State<Arc<AppState>>,
    Extension(group): Extension<BridgeGroup>,
    Path(user_id): Path<Uuid>,
    Query(query): Query<MissingMediaQuery>,
) -> Result<Json<Value>, AppError> {
    require_group(group, BridgeGroup::Whatsapp)?;
    let user = internal_user(&state, user_id).await?;
    let storage = state.storage_for(&user).await?;
    let before = match (query.before_ts, query.before_id.as_deref()) {
        (Some(timestamp), Some(remote_id)) => Some((timestamp, remote_id)),
        _ => None,
    };
    let items = storage
        .messages_missing_media(query.limit.unwrap_or(20), before)
        .await?;
    let items: Vec<Value> = items
        .into_iter()
        .map(|item| {
            json!({
                "chat_remote_id": item.chat_remote_id,
                "message_remote_id": item.message_remote_id,
                "kind": item.kind,
                "timestamp_ms": item.timestamp,
                "from_me": item.from_me,
            })
        })
        .collect();
    Ok(Json(json!({ "items": items })))
}

async fn internal_account_get_media(
    State(state): State<Arc<AppState>>,
    Extension(group): Extension<BridgeGroup>,
    Path((account_id, media_id)): Path<(Uuid, Uuid)>,
) -> Result<Response, AppError> {
    let (user_id, account) = state
        .db
        .find_bridge_account(account_id)
        .await?
        .ok_or_else(|| AppError::account_not_found("account not found"))?;
    require_source_group(group, bridge_group_for_source(account.source))?;
    let user = internal_user(&state, user_id).await?;
    let storage = state.storage_for(&user).await?;
    if !storage
        .media_belongs_to_account(media_id, account_id)
        .await?
    {
        return Err(AppError::not_found("media not found"));
    }
    let (media, bytes) = storage.read_media_bytes(media_id).await?;
    Ok(bytes_response(&media, bytes))
}

async fn internal_account_upload_media(
    State(state): State<Arc<AppState>>,
    Extension(group): Extension<BridgeGroup>,
    Path(account_id): Path<Uuid>,
    multipart: Multipart,
) -> Result<(StatusCode, Json<MediaResponse>), AppError> {
    let (user_id, account) = state
        .db
        .find_bridge_account(account_id)
        .await?
        .ok_or_else(|| AppError::account_not_found("account not found"))?;
    require_source_group(group, bridge_group_for_source(account.source))?;
    let user = internal_user(&state, user_id).await?;
    let storage = state.storage_for(&user).await?;
    let mut parts = parse_upload(multipart).await?;
    let kind = resolve_kind_internal(&mut parts)?;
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
                ephemeral: parts.ephemeral,
                expires_at: parts.expires_at,
                waveform: parts.waveform,
                transcription: parts.transcription,
                transcription_status: parts.transcription_status,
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
    use crate::models::{PollTotal, PollVote, User, UserRole, Vault, VaultKdf};
    use axum::http::header::{ACCEPT_ENCODING, CONTENT_ENCODING};
    use axum::http::HeaderMap;
    use tower::ServiceExt;

    #[test]
    fn credential_validation_requires_the_advertised_fields() {
        // Telegram asks for the person's own account: phone + MTProto app keys.
        let telegram = serde_json::json!({
            "mode": "user",
            "phone": "+420123456789",
            "api_id": "12345",
            "api_hash": "abcdef",
        });
        validate_credentials(Source::Telegram, &telegram).expect("telegram credentials");
        let no_phone = serde_json::json!({
            "mode": "user", "api_id": "12345", "api_hash": "abcdef"
        });
        assert!(validate_credentials(Source::Telegram, &no_phone).is_err());

        // Slack user mode needs both the xoxc token and the d cookie.
        let slack = serde_json::json!({"user_token": "xoxc-1"});
        assert!(validate_credentials(Source::Slack, &slack).is_err());
        let slack = serde_json::json!({"user_token": "xoxc-1", "cookie": "d-value"});
        validate_credentials(Source::Slack, &slack).expect("slack credentials");

        // Instagram's official path: account id + token.
        let instagram = serde_json::json!({"ig_user_id": "17841400000000000"});
        assert!(validate_credentials(Source::Instagram, &instagram).is_err());
        let instagram = serde_json::json!({
            "ig_user_id": "17841400000000000",
            "access_token": "EAAG...",
        });
        validate_credentials(Source::Instagram, &instagram).expect("instagram credentials");

        // The personal path: a password, or an imported session in its
        // place. The username is required either way.
        let personal = serde_json::json!({"mode": "user", "username": "me"});
        assert!(validate_credentials(Source::Instagram, &personal).is_err());
        let personal = serde_json::json!({
            "mode": "user", "username": "me", "password": "secret"
        });
        validate_credentials(Source::Instagram, &personal).expect("password login");
        let personal = serde_json::json!({
            "mode": "user", "username": "me", "session": "{\"cookies\":\"...\"}"
        });
        validate_credentials(Source::Instagram, &personal).expect("imported session");
        // A browser sign-in hands over cookies instead of a password. The
        // browser session identifies the account, so no username is needed.
        let personal = serde_json::json!({
            "mode": "user",
            "web_session": {
                "sessionid": "sid",
                "ds_user_id": "42",
                "csrftoken": "csrf",
            }
        });
        validate_credentials(Source::Instagram, &personal)
            .expect("browser session without a username");
        let personal = serde_json::json!({
            "mode": "user",
            "username": "me",
            "web_session": {
                "sessionid": "sid",
                "ds_user_id": "42",
                "csrftoken": "csrf",
            }
        });
        validate_credentials(Source::Instagram, &personal).expect("browser session");
        let personal = serde_json::json!({
            "mode": "user",
            "username": "me",
            "web_session": { "sessionid": "sid" }
        });
        assert!(validate_credentials(Source::Instagram, &personal).is_err());
        let personal = serde_json::json!({
            "mode": "user", "session": "{\"cookies\":\"...\"}"
        });
        assert!(validate_credentials(Source::Instagram, &personal).is_err());
    }

    fn visible_native_poll(voters: Vec<PollVoter>) -> Poll {
        Poll {
            id: Uuid::new_v4(),
            question: "Lunch?".to_owned(),
            options: vec![
                PollOption {
                    id: "opt-a".to_owned(),
                    text: "Pizza".to_owned(),
                },
                PollOption {
                    id: "opt-b".to_owned(),
                    text: "Sushi".to_owned(),
                },
            ],
            multiple: false,
            anonymous: false,
            expires_at: None,
            closed: false,
            native: true,
            counts_partial: false,
            votes: Vec::new(),
            voters,
            totals: vec![
                PollTotal {
                    option_id: "opt-a".to_owned(),
                    count: 1,
                },
                PollTotal {
                    option_id: "opt-b".to_owned(),
                    count: 1,
                },
            ],
        }
    }

    fn voter(id: &str, options: &[&str]) -> PollVoter {
        PollVoter {
            id: id.to_owned(),
            name: None,
            options: options.iter().map(|option| (*option).to_owned()).collect(),
        }
    }

    #[test]
    fn native_poll_merge_adds_moves_and_removes_voters() {
        let anna = "111@s.whatsapp.net";
        let bob = "222@s.whatsapp.net";

        // Add: a first bridge update introduces both voters.
        let added = merge_native_poll(
            None,
            visible_native_poll(vec![voter(anna, &["opt-a"]), voter(bob, &["opt-b"])]),
        );
        assert_eq!(added.voters.len(), 2);

        // Change: bob moves to the other option; anna keeps her resolved name
        // even though the bridge only knows JIDs.
        let mut stored = added.clone();
        stored.voters[0].name = Some("Anna".to_owned());
        let changed = merge_native_poll(
            Some(&stored),
            visible_native_poll(vec![voter(anna, &["opt-a"]), voter(bob, &["opt-a"])]),
        );
        assert_eq!(changed.voters[0].name.as_deref(), Some("Anna"));
        assert_eq!(
            changed
                .voters
                .iter()
                .find(|entry| entry.id == bob)
                .expect("bob")
                .options,
            vec!["opt-a".to_owned()]
        );

        // Remove: bob takes his vote back, so the next full update omits him.
        let removed = merge_native_poll(
            Some(&changed),
            visible_native_poll(vec![voter(anna, &["opt-a"])]),
        );
        assert_eq!(removed.voters.len(), 1);
        assert_eq!(removed.voters[0].id, anna);

        // An anonymous poll never attributes a ballot, whatever the bridge
        // sends.
        let mut anonymous = visible_native_poll(vec![voter(anna, &["opt-a"])]);
        anonymous.anonymous = true;
        let hidden = merge_native_poll(Some(&removed), anonymous);
        assert!(hidden.voters.is_empty());
    }

    #[test]
    fn default_public_poll_keeps_bridge_voters_through_the_merge() {
        // Omitting `anonymous` on the create input must build a public poll,
        // so the bridge's per-voter ballot list survives the merge.
        let input: PollCreateInput = serde_json::from_value(json!({
            "question": "Lunch?",
            "options": ["Pizza", "Sushi"],
        }))
        .expect("poll create input");
        let draft = parse_poll_draft(&input).expect("draft");
        assert!(!draft.anonymous);
        let created = build_poll(draft, true);

        let anna = "111@s.whatsapp.net";
        let first_option = created.options[0].id.clone();
        let mut update = visible_native_poll(vec![voter(anna, &[first_option.as_str()])]);
        update.options = created.options.clone();
        let merged = merge_native_poll(Some(&created), update);
        assert_eq!(merged.voters.len(), 1);
        assert_eq!(merged.voters[0].id, anna);
        assert_eq!(merged.voters[0].options, vec![first_option]);
    }

    #[test]
    fn native_poll_merge_keeps_the_known_body_against_an_empty_update() {
        let anna = "111@s.whatsapp.net";
        let existing = visible_native_poll(vec![voter(anna, &["opt-a"])]);
        let mut empty = existing.clone();
        empty.options.clear();
        empty.totals.clear();
        empty.voters.clear();

        let merged = merge_native_poll(Some(&existing), empty);
        assert_eq!(merged.question, "Lunch?");
        assert_eq!(merged.options, existing.options);
        assert_eq!(merged.totals, existing.totals);

        // Real bridge aggregates and voter lists survive a storage round trip.
        let updated = merge_native_poll(
            Some(&existing),
            Poll {
                totals: vec![
                    PollTotal {
                        option_id: "opt-a".to_owned(),
                        count: 5,
                    },
                    PollTotal {
                        option_id: "opt-b".to_owned(),
                        count: 6,
                    },
                ],
                ..visible_native_poll(vec![voter(anna, &["opt-a"])])
            },
        );
        assert_eq!(updated.totals[0].count, 5);
        assert_eq!(updated.totals[1].count, 6);
        assert_eq!(updated.voters.len(), 1);
    }

    #[test]
    fn native_poll_merge_never_zeroes_known_counts_or_names() {
        let anna = "111@s.whatsapp.net";
        let mut existing = visible_native_poll(vec![voter(anna, &["opt-a"])]);
        existing.voters[0].name = Some("Anna".to_owned());

        // A partial all-zero replay (bridge reconnected/history saw nothing)
        // must keep the real tally and resolved names instead of wiping them.
        let mut blind = existing.clone();
        blind.counts_partial = true;
        blind.totals = vec![
            PollTotal {
                option_id: "opt-a".to_owned(),
                count: 0,
            },
            PollTotal {
                option_id: "opt-b".to_owned(),
                count: 0,
            },
        ];
        blind.voters.clear();
        let kept = merge_native_poll(Some(&existing), blind);
        assert_eq!(kept.totals, existing.totals);
        assert_eq!(kept.voters, existing.voters);
        assert!(kept.counts_partial);

        // An unnamed incoming voter keeps the name already resolved here.
        let mut unnamed = existing.clone();
        unnamed.voters[0].name = Some("   ".to_owned());
        let named = merge_native_poll(Some(&existing), unnamed);
        assert_eq!(named.voters[0].name.as_deref(), Some("Anna"));

        // An all-zero partial replay must stay partial even when the count was
        // already known; it is still only a lower bound of the network tally.

        // A complete tally with zero votes is a real retraction to zero.
        let mut retracted = existing.clone();
        retracted.counts_partial = false;
        retracted.totals = vec![
            PollTotal {
                option_id: "opt-a".to_owned(),
                count: 0,
            },
            PollTotal {
                option_id: "opt-b".to_owned(),
                count: 0,
            },
        ];
        retracted.voters.clear();
        let cleared = merge_native_poll(Some(&existing), retracted);
        assert!(cleared.totals.iter().all(|total| total.count == 0));
        assert_eq!(cleared.voters, Vec::new());

        // A row omitted from an incoming subset keeps its stored count.
        let mut subset = existing.clone();
        subset.totals = vec![PollTotal {
            option_id: "opt-a".to_owned(),
            count: 4,
        }];
        let merged = merge_native_poll(Some(&existing), subset);
        assert_eq!(merged.totals[0].count, 4);
        assert_eq!(merged.totals[1].count, existing.totals[1].count);
    }

    #[test]
    fn native_poll_partial_nonzero_update_cannot_regress_counts_or_voters() {
        let anna = "111@s.whatsapp.net";
        let bob = "222@s.whatsapp.net";
        let carol = "333@s.whatsapp.net";
        let mut existing =
            visible_native_poll(vec![voter(anna, &["opt-a"]), voter(bob, &["opt-b"])]);
        existing.voters[0].name = Some("Anna".to_owned());
        existing.totals = vec![
            PollTotal {
                option_id: "opt-a".to_owned(),
                count: 5,
            },
            PollTotal {
                option_id: "opt-b".to_owned(),
                count: 4,
            },
        ];

        // A partial update reports lower, nonzero counts and only one known
        // voter. Neither the counts nor the missing voter may regress.
        let mut partial = existing.clone();
        partial.counts_partial = true;
        partial.totals = vec![
            PollTotal {
                option_id: "opt-a".to_owned(),
                count: 2,
            },
            PollTotal {
                option_id: "opt-b".to_owned(),
                count: 1,
            },
        ];
        partial.voters = vec![voter(carol, &["opt-a"]), voter(anna, &["opt-b"])];
        let merged = merge_native_poll(Some(&existing), partial);
        assert_eq!(
            merged
                .totals
                .iter()
                .map(|total| total.count)
                .collect::<Vec<_>>(),
            vec![5, 4]
        );
        assert!(merged.counts_partial);
        assert_eq!(merged.voters.len(), 3, "{:?}", merged.voters);
        assert_eq!(
            merged
                .voters
                .iter()
                .find(|entry| entry.id == anna)
                .expect("anna")
                .options,
            vec!["opt-b".to_owned()]
        );
        assert_eq!(
            merged
                .voters
                .iter()
                .find(|entry| entry.id == anna)
                .expect("anna")
                .name
                .as_deref(),
            Some("Anna")
        );
        assert!(merged.voters.iter().any(|entry| entry.id == bob));
        assert!(merged.voters.iter().any(|entry| entry.id == carol));

        // A higher partial count is a valid monotonic advance.
        let mut higher = existing.clone();
        higher.counts_partial = true;
        higher.totals[0].count = 8;
        higher.totals[1].count = 1;
        higher.voters.clear();
        let advanced = merge_native_poll(Some(&existing), higher);
        assert_eq!(
            advanced
                .totals
                .iter()
                .map(|total| total.count)
                .collect::<Vec<_>>(),
            vec![8, 4]
        );
        assert_eq!(advanced.voters, existing.voters);

        // A complete snapshot may still lower counts and remove voters.
        let mut complete = existing.clone();
        complete.counts_partial = false;
        complete.totals = vec![
            PollTotal {
                option_id: "opt-a".to_owned(),
                count: 1,
            },
            PollTotal {
                option_id: "opt-b".to_owned(),
                count: 0,
            },
        ];
        complete.voters = vec![voter(anna, &["opt-a"])];
        let lowered = merge_native_poll(Some(&existing), complete);
        assert_eq!(
            lowered
                .totals
                .iter()
                .map(|total| total.count)
                .collect::<Vec<_>>(),
            vec![1, 0]
        );
        assert_eq!(lowered.voters.len(), 1);
        assert!(!lowered.counts_partial);
    }

    #[allow(clippy::too_many_lines)]
    #[tokio::test]
    async fn concurrent_poll_updates_are_serialized_without_losing_voters() {
        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "wa-poll-race").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("1203630@g.us".to_owned()),
                title: "Lunch".to_owned(),
                kind: ChatKind::Group,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("chat");
        let poll = Poll {
            id: Uuid::new_v4(),
            question: "Lunch?".to_owned(),
            options: vec![
                PollOption {
                    id: "a".to_owned(),
                    text: "Pizza".to_owned(),
                },
                PollOption {
                    id: "b".to_owned(),
                    text: "Sushi".to_owned(),
                },
            ],
            multiple: false,
            anonymous: false,
            expires_at: None,
            closed: false,
            native: true,
            counts_partial: false,
            votes: Vec::new(),
            voters: Vec::new(),
            totals: vec![
                PollTotal {
                    option_id: "a".to_owned(),
                    count: 0,
                },
                PollTotal {
                    option_id: "b".to_owned(),
                    count: 0,
                },
            ],
        };
        let message = storage
            .insert_message(NewMessage {
                id: None,
                chat_id: chat.id,
                remote_id: Some("wa-poll-race".to_owned()),
                sender_id: Some("15550001111@s.whatsapp.net".to_owned()),
                sender_name: Some("Anna".to_owned()),
                sender_avatar: None,
                direction: Direction::Incoming,
                kind: MessageKind::Poll,
                text: Some("Lunch?".to_owned()),
                media_id: None,
                timestamp: now(),
                view_once: false,
                reply_to: None,
                status: DeliveryStatus::Delivered,
                raw_metadata: None,
                poll: Some(poll.clone()),
                thread_id: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("message");

        let mut handles = Vec::new();
        for index in 0..12_u32 {
            let voter_id = format!("1555000{index:04}@s.whatsapp.net");
            let event = PollEvent {
                chat_remote_id: "1203630@g.us".to_owned(),
                message_remote_id: "wa-poll-race".to_owned(),
                poll: Poll {
                    id: poll.id,
                    counts_partial: true,
                    totals: vec![
                        PollTotal {
                            option_id: "a".to_owned(),
                            count: 1,
                        },
                        PollTotal {
                            option_id: "b".to_owned(),
                            count: 1,
                        },
                    ],
                    voters: vec![PollVoter {
                        id: voter_id,
                        name: None,
                        options: vec!["a".to_owned()],
                    }],
                    ..poll.clone()
                },
            };
            let state = std::sync::Arc::clone(&server.state);
            let storage = std::sync::Arc::clone(&storage);
            handles.push(tokio::spawn(async move {
                handle_poll_event(
                    &state,
                    &storage,
                    user.id,
                    event,
                    EventContext {
                        source: Source::Whatsapp,
                        account_id: None,
                    },
                )
                .await
                .expect("poll update");
            }));
        }
        for handle in handles {
            handle.await.expect("join");
        }

        let stored = storage
            .get_poll(message.id)
            .await
            .expect("poll")
            .expect("row");
        assert_eq!(stored.voters.len(), 12, "{:?}", stored.voters);
        let unique: std::collections::HashSet<_> =
            stored.voters.iter().map(|voter| voter.id.clone()).collect();
        assert_eq!(unique.len(), 12);
        assert_eq!(
            stored
                .totals
                .iter()
                .map(|total| total.count)
                .collect::<Vec<_>>(),
            vec![1, 1]
        );
        assert!(stored.counts_partial);
    }

    #[test]
    fn native_poll_merge_keeps_stored_ids_and_local_flags() {
        let anna = "111@s.whatsapp.net";
        let mut existing = visible_native_poll(vec![voter(anna, &["uuid-a"])]);
        existing.options[0].id = "uuid-a".to_owned();
        existing.options[1].id = "uuid-b".to_owned();
        existing.totals = vec![
            PollTotal {
                option_id: "uuid-a".to_owned(),
                count: 3,
            },
            PollTotal {
                option_id: "uuid-b".to_owned(),
                count: 2,
            },
        ];
        existing.id = Uuid::new_v4();
        existing.closed = true;

        // Bridge update uses its own message-derived id and opt-1/opt-2 ids.
        let mut incoming = visible_native_poll(vec![voter(anna, &["opt-1"])]);
        incoming.id = Uuid::new_v4();
        incoming.options[0].id = "opt-1".to_owned();
        incoming.options[1].id = "opt-2".to_owned();
        incoming.totals = vec![
            PollTotal {
                option_id: "opt-1".to_owned(),
                count: 5,
            },
            PollTotal {
                option_id: "opt-2".to_owned(),
                count: 4,
            },
        ];
        incoming.closed = false;

        let merged = merge_native_poll(Some(&existing), incoming);
        assert_eq!(merged.id, existing.id);
        assert_eq!(
            merged
                .options
                .iter()
                .map(|option| option.id.as_str())
                .collect::<Vec<_>>(),
            vec!["uuid-a", "uuid-b"]
        );
        assert_eq!(merged.totals[0].count, 5);
        assert_eq!(merged.totals[1].count, 4);
        assert_eq!(merged.voters[0].options, vec!["uuid-a".to_owned()]);
        // Bridge updates hardcode closed:false; a locally closed poll stays closed.
        assert!(merged.closed);
    }

    #[test]
    fn poll_voter_names_prefer_a_name_then_a_number_never_a_lid() {
        let names = HashMap::from([("111".to_owned(), "Anna".to_owned())]);
        let sources = vec![crate::mentions::NameSource {
            id: "222@lid".to_owned(),
            name: None,
            phone: Some("+420 777 123 456".to_owned()),
        }];
        assert_eq!(
            voter_display_name("111@s.whatsapp.net", &names, &sources),
            Some("Anna".to_owned())
        );
        assert_eq!(
            voter_display_name("222@lid", &names, &sources),
            Some("+420777123456".to_owned())
        );
        // A LID with no name and no phone stays unnamed instead of showing the
        // network id as if it were a person.
        assert_eq!(voter_display_name("333@lid", &names, &sources), None);
    }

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

    /// A 1x1 lossy webp, the shape WhatsApp stickers arrive in.
    fn tiny_webp() -> Vec<u8> {
        BASE64
            .decode("UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=")
            .expect("webp")
    }

    fn upload_form(
        uri: &str,
        token: &str,
        bytes: &[u8],
        mime: &str,
        kind: Option<&str>,
    ) -> Request<Body> {
        let boundary = "ppipac-sticker-boundary";
        let mut body = Vec::new();
        body.extend_from_slice(
            format!(
                "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"sticker.webp\"\r\nContent-Type: {mime}\r\n\r\n"
            )
            .as_bytes(),
        );
        body.extend_from_slice(bytes);
        body.extend_from_slice(b"\r\n");
        if let Some(kind) = kind {
            body.extend_from_slice(
                format!(
                    "--{boundary}\r\nContent-Disposition: form-data; name=\"kind\"\r\n\r\n{kind}\r\n"
                )
                .as_bytes(),
            );
        }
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

    #[tokio::test]
    async fn bridge_lists_messages_without_media_for_the_backfill() {
        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "backfiller").await;
        let bridge_token = server.state.config.bridge_token.clone();
        let chat_remote = "15550009999@s.whatsapp.net";

        let (status, body) = server
            .json(bridge_event(
                &server,
                "message",
                user.id,
                "evt-missing-media",
                json!({
                    "chat": {"remote_id": chat_remote, "title": "Media", "kind": "direct"},
                    "message": {
                        "remote_id": "wa-image-1",
                        "sender_remote_id": chat_remote,
                        "sender_name": "Alice",
                        "timestamp": "2026-12-14T09:34:34Z",
                        "direction": "incoming",
                        "kind": "image",
                        "view_once": false,
                    }
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        // A text message must never show up in the backfill list.
        let (status, _body) = server
            .json(bridge_event(
                &server,
                "message",
                user.id,
                "evt-missing-media-text",
                json!({
                    "chat": {"remote_id": chat_remote, "title": "Media", "kind": "direct"},
                    "message": {
                        "remote_id": "wa-text-1",
                        "sender_remote_id": chat_remote,
                        "sender_name": "Alice",
                        "timestamp": "2026-12-14T09:35:34Z",
                        "direction": "incoming",
                        "kind": "text",
                        "text": "hi",
                        "view_once": false,
                    }
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);

        let uri = format!("/internal/users/{}/media/missing?limit=10", user.id);
        let (status, body) = server
            .json(
                Request::builder()
                    .method(Method::GET)
                    .uri(&uri)
                    .header(AUTHORIZATION, format!("Bearer {bridge_token}"))
                    .body(Body::empty())
                    .expect("request"),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let items = body["items"].as_array().expect("items");
        assert_eq!(items.len(), 1, "{body}");
        assert_eq!(items[0]["chat_remote_id"], chat_remote);
        assert_eq!(items[0]["message_remote_id"], "wa-image-1");
        assert_eq!(items[0]["kind"], "image");
        assert_eq!(items[0]["from_me"], false);

        // Attaching media to the existing row must remove it from the list:
        // the backfill can never create a second row for the same message.
        let (status, uploaded) = server
            .json(upload_form(
                &format!("/internal/users/{}/media", user.id),
                &bridge_token,
                &tiny_png(),
                "image/png",
                Some("image"),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{uploaded}");
        let media_id = uploaded["media"]["id"]
            .as_str()
            .expect("media id")
            .to_owned();
        let (status, body) = server
            .json(bridge_event(
                &server,
                "message_media",
                user.id,
                "evt-missing-media-attach",
                json!({
                    "chat_remote_id": chat_remote,
                    "message_remote_id": "wa-image-1",
                    "media_id": media_id,
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (status, body) = server
            .json(
                Request::builder()
                    .method(Method::GET)
                    .uri(&uri)
                    .header(AUTHORIZATION, format!("Bearer {bridge_token}"))
                    .body(Body::empty())
                    .expect("request"),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["items"].as_array().expect("items").len(), 0, "{body}");
    }

    #[tokio::test]
    async fn bridge_upload_accepts_a_webp_sticker() {
        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "stickerer").await;
        let bridge_token = &server.state.config.bridge_token;
        let uri = format!("/internal/users/{}/media", user.id);

        let (status, body) = server
            .json(upload_form(
                &uri,
                bridge_token,
                &tiny_webp(),
                "image/webp",
                Some("sticker"),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        assert_eq!(body["media"]["kind"], "sticker");
        assert_eq!(body["media"]["mime_type"], "image/webp");

        // An untagged webp is still an ordinary image.
        let (status, body) = server
            .json(upload_form(
                &uri,
                bridge_token,
                &tiny_webp(),
                "image/webp",
                None,
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        assert_eq!(body["media"]["kind"], "image");

        // A jpeg cannot claim to be a sticker.
        let (status, _body) = server
            .json(upload_form(
                &uri,
                bridge_token,
                &tiny_png(),
                "image/png",
                Some("sticker"),
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn a_notification_avatar_is_served_without_a_session() {
        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "notified").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat(&storage, "Team").await;
        storage.store_avatar(chat.id, &tiny_png()).expect("avatar");

        // FCM downloads the image itself, with no Authorization header, so the
        // URL has to stand on its own.
        let sig = notification_avatar_token(&server.state.config.bridge_token, user.id, chat.id);
        let uri = format!("/api/v1/notify/avatar/{}/{}/{sig}", user.id, chat.id);
        let (status, headers, bytes) = server
            .raw(
                Request::builder()
                    .uri(&uri)
                    .body(Body::empty())
                    .expect("request"),
            )
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            headers.get(CONTENT_TYPE).expect("content type"),
            "image/png"
        );
        assert_eq!(bytes, tiny_png());

        // The token is bound to one chat.
        let other = seed_chat(&storage, "Other").await;
        let wrong = format!("/api/v1/notify/avatar/{}/{}/{sig}", user.id, other.id);
        let (status, _, _) = server
            .raw(
                Request::builder()
                    .uri(&wrong)
                    .body(Body::empty())
                    .expect("request"),
            )
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        // The banner URL the push carries points at that same route.
        let url = notification_avatar_url(&server.state, &user, chat.id).expect("url");
        assert!(url.starts_with(&server.state.config.public_url), "{url}");
        assert!(url.contains(&sig), "{url}");
    }

    #[tokio::test]
    async fn a_sender_notification_avatar_is_bound_to_the_conversation() {
        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "sender-notified").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat(&storage, "Team").await;
        let sender = "15550001111@s.whatsapp.net";
        storage
            .store_sender_avatar(sender, &tiny_png())
            .expect("sender avatar");

        let sig =
            notification_sender_token(&server.state.config.bridge_token, user.id, chat.id, sender);
        let uri = format!(
            "/api/v1/notify/sender/{}/{}/{}/{sig}",
            user.id,
            chat.id,
            hex_encode(sender)
        );
        let (status, headers, bytes) = server
            .raw(
                Request::builder()
                    .uri(&uri)
                    .body(Body::empty())
                    .expect("request"),
            )
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            headers.get(CONTENT_TYPE).expect("content type"),
            "image/png"
        );
        assert_eq!(bytes, tiny_png());

        // The token is bound to this sender and this chat.
        let other_chat = seed_chat(&storage, "Other").await;
        let wrong_chat = format!(
            "/api/v1/notify/sender/{}/{}/{}/{sig}",
            user.id,
            other_chat.id,
            hex_encode(sender)
        );
        let wrong_sender = format!(
            "/api/v1/notify/sender/{}/{}/{}/{sig}",
            user.id,
            chat.id,
            hex_encode("someone-else@s.whatsapp.net")
        );
        for uri in [wrong_chat, wrong_sender] {
            let (status, _, _) = server
                .raw(
                    Request::builder()
                        .uri(&uri)
                        .body(Body::empty())
                        .expect("request"),
                )
                .await;
            assert_eq!(status, StatusCode::NOT_FOUND, "{uri}");
        }

        // The URL the push carries is the same route, with the sender hexed.
        let url =
            notification_sender_avatar_url(&server.state, &user, chat.id, sender).expect("url");
        assert!(url.starts_with(&server.state.config.public_url), "{url}");
        assert!(url.contains(&sig), "{url}");
        assert!(url.contains(&hex_encode(sender)), "{url}");

        // Two senders in the same chat must never share a signed URL: the
        // token is over the sender id, so a reused URL would show one face on
        // every row (Jachym's screenshot).
        let other = "15550002222@s.whatsapp.net";
        let other_url =
            notification_sender_avatar_url(&server.state, &user, chat.id, other).expect("url");
        assert_ne!(url, other_url);
        assert!(!other_url.contains(&sig), "{other_url}");
        assert!(other_url.contains(&hex_encode(other)), "{other_url}");
    }

    #[tokio::test]
    async fn instagram_message_avatars_are_stored_and_proxied_with_refresh() {
        let png = tiny_png();
        let cdn = Router::new().route(
            "/avatar.jpg",
            get(move || {
                let png = png.clone();
                async move { ([(CONTENT_TYPE, "image/png")], png) }
            }),
        );
        let cdn_listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("cdn bind");
        let cdn_addr = cdn_listener.local_addr().expect("cdn addr");
        tokio::spawn(async move {
            let _ = axum::serve(cdn_listener, cdn).await;
        });
        let avatar_url = format!("http://{cdn_addr}/avatar.jpg");

        let requested = Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let requests = Arc::clone(&requested);
        let bridge_url = avatar_url.clone();
        let bridge = Router::new().route(
            "/accounts/{account}/profile-picture",
            get(move |Query(query): Query<HashMap<String, String>>| {
                let bridge_url = bridge_url.clone();
                let requests = Arc::clone(&requests);
                async move {
                    let remote_id = query.get("remote_id").cloned().unwrap_or_default();
                    requests.lock().expect("lock").push(remote_id.clone());
                    Json(json!({"remote_id": remote_id, "url": bridge_url}))
                }
            }),
        );
        let bridge_listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bridge bind");
        let bridge_addr = bridge_listener.local_addr().expect("bridge addr");
        tokio::spawn(async move {
            let _ = axum::serve(bridge_listener, bridge).await;
        });
        let server = TestServer::with_config(|config| {
            config.bridge_meta_url = format!("http://{bridge_addr}");
        })
        .await;
        let (token, user) = register_plain(&server, "igavatar").await;
        let account = make_account(
            &server,
            user.id,
            Source::Instagram,
            Source::Instagram.capabilities(),
        )
        .await;
        let meta_token = server.state.config.bridge_token_meta.clone();

        // The stored chat link is expired; the bridge lookup returns a fresh one.
        let (status, body) = server
            .json(account_event_request(
                "message",
                user.id,
                account.id,
                Source::Instagram,
                "evt-ig-avatar-1",
                json!({
                    "chat": {
                        "remote_id": "ig-thread-1",
                        "title": "Friend",
                        "kind": "direct",
                        "avatar_url": format!("http://{cdn_addr}/expired.jpg"),
                    },
                    "message": {
                        "remote_id": "ig-msg-1",
                        "sender_remote_id": "7",
                        "sender_name": "Friend",
                        "sender_avatar": avatar_url,
                        "timestamp": "2026-12-18T09:00:00Z",
                        "direction": "incoming",
                        "kind": "text",
                        "text": "hello",
                        "view_once": false,
                    }
                }),
                &meta_token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (status, chats) = server.json(get_request("/api/v1/chats", &token)).await;
        assert_eq!(status, StatusCode::OK, "{chats}");
        let chat = &chats["chats"][0];
        assert_eq!(chat["source"], "instagram");
        assert_eq!(chat["avatar_url"], format!("http://{cdn_addr}/expired.jpg"));
        let chat_id = chat["id"].as_str().expect("chat id").to_owned();
        let (status, page) = server
            .json(get_request(
                &format!("/api/v1/chats/{chat_id}/messages"),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{page}");
        assert_eq!(page["messages"][0]["sender_avatar"], avatar_url);

        // Chat avatar: the expired stored URL fails, so the server asks the
        // account-scoped bridge route and downloads the fresh URL.
        let (status, _headers, bytes) = server
            .raw(get_request(
                &format!("/api/v1/chats/{chat_id}/avatar"),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(bytes, tiny_png());

        // Sender avatar uses the same bridge lookup, and the notification URL
        // is minted for Instagram as it is for WhatsApp.
        let (status, _headers, bytes) = server
            .raw(get_request(
                &format!("/api/v1/chats/{chat_id}/senders/7/avatar"),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(bytes, tiny_png());
        let sig = notification_sender_token(
            &server.state.config.bridge_token,
            user.id,
            Uuid::parse_str(&chat_id).expect("uuid"),
            "7",
        );
        let uri = format!(
            "/api/v1/notify/sender/{}/{chat_id}/{}/{sig}",
            user.id,
            hex_encode("7")
        );
        let (status, _, bytes) = server
            .raw(
                Request::builder()
                    .uri(&uri)
                    .body(Body::empty())
                    .expect("request"),
            )
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(bytes, tiny_png());
        let seen = requested.lock().expect("lock");
        assert!(seen.iter().any(|remote| remote == "ig-thread-1"));
        assert!(seen.iter().any(|remote| remote == "7"));
    }

    fn plain_image() -> MediaRef {
        MediaRef {
            id: Uuid::nil(),
            kind: MediaKind::Image,
            mime_type: "image/jpeg".to_owned(),
            file_name: None,
            size_bytes: 3,
            width: None,
            height: None,
            duration_ms: None,
            thumbnail_available: true,
            expires_at: None,
            view_once: false,
            viewed_at: None,
            revealed_at: None,
            ephemeral: false,
            waveform: None,
            transcription: None,
            transcription_status: None,
        }
    }

    #[test]
    fn a_banner_names_the_conversation_once_and_puts_the_sender_in_the_body() {
        // A group: the conversation is the title, the sender prefixes the text.
        let (title, body) = notification_text(
            "Team",
            Some("Anna"),
            MessageKind::Text,
            Some("see you at six"),
            None,
        );
        assert_eq!(title, "Team");
        assert_eq!(body, "Anna: see you at six");

        // A mention nobody could name is shortened, never a fifteen-digit wall.
        let (_, body) = notification_text(
            "Team",
            Some("Damian Losos"),
            MessageKind::Text,
            Some("@125413296730353 ty des taky ight"),
            None,
        );
        assert_eq!(body, "Damian Losos: @1254… ty des taky ight");

        // A direct chat is already named after the sender, so the name is not
        // printed twice.
        let (title, body) =
            notification_text("Anna", Some("Anna"), MessageKind::Text, Some("hi"), None);
        assert_eq!(title, "Anna");
        assert_eq!(body, "hi");

        // A local direct room passes an empty title: the sender becomes it.
        let (title, body) =
            notification_text("", Some("Anna"), MessageKind::Text, Some("hi"), None);
        assert_eq!(title, "Anna");
        assert_eq!(body, "hi");

        let image = plain_image();
        let (title, body) =
            notification_text("Team", Some("Anna"), MessageKind::Image, None, Some(&image));
        assert_eq!(title, "Team");
        assert_eq!(body, "Anna: Photo");

        let mut voice = plain_image();
        voice.kind = MediaKind::Audio;
        let (_, body) =
            notification_text("Anna", Some("Anna"), MessageKind::Audio, None, Some(&voice));
        assert_eq!(body, "Voice message");

        // Polls read like WhatsApp's "sent a poll" in groups and 1:1 chats, and
        // never leak the question or options into the banner.
        let (title, body) =
            notification_text("Team", Some("Kubík"), MessageKind::Poll, Some("Nga"), None);
        assert_eq!(title, "Team");
        assert_eq!(body, "Kubík: sent a poll");
        let (title, body) =
            notification_text("Kubík", Some("Kubík"), MessageKind::Poll, Some("Nga"), None);
        assert_eq!(title, "Kubík");
        assert_eq!(body, "Kubík: sent a poll");
        assert_eq!(
            notification_content(MessageKind::Poll, Some("Nga"), None),
            "sent a poll"
        );

        // The locked-vault envelope carries neither a chat nor a sender.
        let (title, body) = notification_text("", None, MessageKind::Text, None, None);
        assert_eq!(title, "ppipac");
        assert_eq!(body, "New message");
    }

    #[tokio::test]
    async fn a_notification_picture_is_served_without_a_session() {
        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "pictured").await;
        let bridge_token = server.state.config.bridge_token.clone();
        let uri = format!("/internal/users/{}/media", user.id);
        let (status, body) = server
            .json(upload_form(
                &uri,
                &bridge_token,
                &tiny_png(),
                "image/png",
                None,
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let media_id: Uuid = body["media"]["id"]
            .as_str()
            .expect("media id")
            .parse()
            .expect("uuid");

        let storage = server.state.storage_for(&user).await.expect("storage");
        let picture = storage
            .get_media(media_id)
            .await
            .expect("media query")
            .expect("media")
            .to_ref();
        assert!(picture.thumbnail_available, "the upload gets a thumbnail");

        // The phone downloads this itself, with no Authorization header.
        let url = notification_picture_url(&server.state, &user, &picture).expect("url");
        let path = url
            .strip_prefix(&server.state.config.public_url)
            .expect("public url");
        let (status, headers, bytes) = server
            .raw(
                Request::builder()
                    .uri(path)
                    .body(Body::empty())
                    .expect("request"),
            )
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            headers
                .get(CONTENT_TYPE)
                .expect("content type")
                .to_str()
                .expect("ascii"),
            "image/jpeg"
        );
        assert!(!bytes.is_empty());

        // The token is bound to one media row.
        let sig = notification_media_token(&server.state.config.bridge_token, user.id, media_id);
        let wrong = format!("/api/v1/notify/media/{}/{}/{sig}", user.id, Uuid::new_v4());
        let (status, _, _) = server
            .raw(
                Request::builder()
                    .uri(&wrong)
                    .body(Body::empty())
                    .expect("request"),
            )
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        // Expired tokens stop working even for a live attachment.
        let expired = notification_media_token_at(
            &server.state.config.bridge_token,
            user.id,
            media_id,
            crate::models::now_ms() - 1_000,
        );
        let expired_path = format!("/api/v1/notify/media/{}/{}/{expired}", user.id, media_id);
        let (status, _, _) = server
            .raw(
                Request::builder()
                    .uri(&expired_path)
                    .body(Body::empty())
                    .expect("request"),
            )
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        // A thumbnail URL stops working once its message is deleted.
        let chat = seed_chat(&storage, "Picture chat").await;
        let attached = storage
            .insert_message(NewMessage {
                id: None,
                chat_id: chat.id,
                remote_id: Some("wa-picture".to_owned()),
                sender_id: Some("bob".to_owned()),
                sender_name: Some("Bob".to_owned()),
                sender_avatar: None,
                direction: Direction::Incoming,
                kind: MessageKind::Image,
                text: None,
                media_id: Some(media_id),
                timestamp: now(),
                view_once: false,
                reply_to: None,
                status: DeliveryStatus::Delivered,
                raw_metadata: None,
                poll: None,
                thread_id: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("attached message");
        let (status, _, _) = server
            .raw(
                Request::builder()
                    .uri(path)
                    .body(Body::empty())
                    .expect("request"),
            )
            .await;
        assert_eq!(status, StatusCode::OK);
        storage
            .mark_deleted(attached.id, Some("removed"))
            .await
            .expect("delete");
        let (status, _, _) = server
            .raw(
                Request::builder()
                    .uri(path)
                    .body(Body::empty())
                    .expect("request"),
            )
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        // A hidden message is equally refused, even though it was never deleted.
        let (status, body) = server
            .json(upload_form(
                &uri,
                &bridge_token,
                &tiny_png(),
                "image/png",
                None,
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let hidden_id: Uuid = body["media"]["id"]
            .as_str()
            .expect("media id")
            .parse()
            .expect("uuid");
        let hidden_media = storage
            .get_media(hidden_id)
            .await
            .expect("media query")
            .expect("media")
            .to_ref();
        let hidden_chat = seed_chat(&storage, "Hidden chat").await;
        let hidden_message = storage
            .insert_message(NewMessage {
                id: None,
                chat_id: hidden_chat.id,
                remote_id: Some("wa-hidden-picture".to_owned()),
                sender_id: Some("bob".to_owned()),
                sender_name: Some("Bob".to_owned()),
                sender_avatar: None,
                direction: Direction::Incoming,
                kind: MessageKind::Image,
                text: None,
                media_id: Some(hidden_id),
                timestamp: now(),
                view_once: false,
                reply_to: None,
                status: DeliveryStatus::Delivered,
                raw_metadata: None,
                poll: None,
                thread_id: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("hidden message");
        let hidden_url = notification_picture_url(&server.state, &user, &hidden_media)
            .expect("hidden picture url");
        let hidden_path = hidden_url
            .strip_prefix(&server.state.config.public_url)
            .expect("public url");
        let (status, _, _) = server
            .raw(
                Request::builder()
                    .uri(hidden_path)
                    .body(Body::empty())
                    .expect("request"),
            )
            .await;
        assert_eq!(status, StatusCode::OK);
        storage.mark_hidden(hidden_message.id).await.expect("hide");
        let (status, _, _) = server
            .raw(
                Request::builder()
                    .uri(hidden_path)
                    .body(Body::empty())
                    .expect("request"),
            )
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        // A view-once upload never gets a signed preview URL, and even a
        // leaked token for its media id is rejected by the serving route.
        let (status, body) = server
            .json(upload_request_mime(
                &uri,
                &bridge_token,
                &tiny_png(),
                "image/png",
                true,
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let secret_id: Uuid = body["media"]["id"]
            .as_str()
            .expect("media id")
            .parse()
            .expect("uuid");
        let secret = storage
            .get_media(secret_id)
            .await
            .expect("media query")
            .expect("media")
            .to_ref();
        assert!(secret.view_once);
        assert!(notification_picture_url(&server.state, &user, &secret).is_none());
        let secret_sig =
            notification_media_token(&server.state.config.bridge_token, user.id, secret_id);
        let leaked = format!(
            "/api/v1/notify/media/{}/{}/{secret_sig}",
            user.id, secret_id
        );
        let (status, _, _) = server
            .raw(
                Request::builder()
                    .uri(&leaked)
                    .body(Body::empty())
                    .expect("request"),
            )
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        // A view-once, disappearing, or non-image/video attachment never
        // becomes a banner picture, whatever the token says.
        let mut ephemeral = picture.clone();
        ephemeral.view_once = true;
        assert!(notification_picture_url(&server.state, &user, &ephemeral).is_none());
        let mut gone = picture.clone();
        gone.expires_at = Some(Utc::now());
        assert!(notification_picture_url(&server.state, &user, &gone).is_none());
        let mut voice = picture.clone();
        voice.kind = MediaKind::Audio;
        assert!(notification_picture_url(&server.state, &user, &voice).is_none());

        // Video posters and Instagram reel/xma previews (stored as images)
        // both qualify; a video without a stored poster stays plain.
        let mut video = picture.clone();
        video.kind = MediaKind::Video;
        video.mime_type = "video/mp4".to_owned();
        assert!(notification_picture_url(&server.state, &user, &video).is_some());
        let mut posterless = video.clone();
        posterless.thumbnail_available = false;
        assert!(notification_picture_url(&server.state, &user, &posterless).is_none());
        let mut secret_video = video.clone();
        secret_video.view_once = true;
        assert!(notification_picture_url(&server.state, &user, &secret_video).is_none());
        let mut reel = picture.clone();
        reel.kind = MediaKind::Image;
        reel.thumbnail_available = true;
        assert!(notification_picture_url(&server.state, &user, &reel).is_some());
        let mut no_thumb = picture.clone();
        no_thumb.thumbnail_available = false;
        assert!(notification_picture_url(&server.state, &user, &no_thumb).is_none());
        for rejected in [MediaKind::Sticker, MediaKind::Audio, MediaKind::Document] {
            let mut other = picture.clone();
            other.kind = rejected;
            assert!(notification_picture_url(&server.state, &user, &other).is_none());
        }
    }

    /// A real video upload gets a poster from the ingest pipeline, and that
    /// poster is served through the same session-free signed route as photos.
    /// Without ffmpeg the server honestly reports no thumbnail and no preview.
    #[allow(clippy::too_many_lines)]
    #[tokio::test]
    async fn a_video_poster_is_served_without_a_session() {
        let dir = tempfile::tempdir().expect("tempdir");
        let clip = dir.path().join("clip.mp4");
        let status = std::process::Command::new("ffmpeg")
            .args([
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc=size=320x240:rate=10",
                "-t",
                "1",
                "-pix_fmt",
                "yuv420p",
                "-c:v",
                "mpeg4",
                "-y",
            ])
            .arg(&clip)
            .status();
        let bytes = match status {
            Ok(status) if status.success() => std::fs::read(&clip).expect("clip"),
            // ffmpeg is optional on a dev box; the server test suite still runs.
            _ => return,
        };

        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "clipped").await;
        let bridge_token = server.state.config.bridge_token.clone();
        let uri = format!("/internal/users/{}/media", user.id);
        let (status, body) = server
            .json(upload_form(&uri, &bridge_token, &bytes, "video/mp4", None))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let media_id: Uuid = body["media"]["id"]
            .as_str()
            .expect("media id")
            .parse()
            .expect("uuid");
        let storage = server.state.storage_for(&user).await.expect("storage");
        let video = storage
            .get_media(media_id)
            .await
            .expect("media query")
            .expect("media")
            .to_ref();
        assert_eq!(video.kind, MediaKind::Video);
        // The clip above was generated by ffmpeg, so ffmpeg is present and a
        // missing poster here is a real regression, not an optional fallback.
        assert!(video.thumbnail_available, "ffmpeg produced the poster");
        let url = notification_picture_url(&server.state, &user, &video)
            .expect("a video with a stored poster gets a notification picture");
        let path = url
            .strip_prefix(&server.state.config.public_url)
            .expect("public url");
        let (status, headers, poster) = server
            .raw(
                Request::builder()
                    .uri(path)
                    .body(Body::empty())
                    .expect("request"),
            )
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            headers
                .get(CONTENT_TYPE)
                .expect("content type")
                .to_str()
                .expect("ascii"),
            "image/jpeg"
        );
        assert!(poster.starts_with(&[0xff, 0xd8, 0xff]), "jpeg poster");

        // A view-once video may still get a private poster at ingest, but it
        // must never be selectable or fetchable as a notification preview.
        let (status, body) = server
            .json(upload_request_mime(
                &uri,
                &bridge_token,
                &bytes,
                "video/mp4",
                true,
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let secret_id: Uuid = body["media"]["id"]
            .as_str()
            .expect("media id")
            .parse()
            .expect("uuid");
        let secret = storage
            .get_media(secret_id)
            .await
            .expect("media query")
            .expect("media")
            .to_ref();
        assert!(secret.view_once);
        assert!(notification_picture_url(&server.state, &user, &secret).is_none());
        let secret_sig =
            notification_media_token(&server.state.config.bridge_token, user.id, secret_id);
        let leaked = format!(
            "/api/v1/notify/media/{}/{}/{secret_sig}",
            user.id, secret_id
        );
        let (status, _, _) = server
            .raw(
                Request::builder()
                    .uri(&leaked)
                    .body(Body::empty())
                    .expect("request"),
            )
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

    async fn seed_chat(storage: &UserStorage, title: &str) -> Chat {
        storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: None,
                title: title.to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: None,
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
        seed_message_at(storage, chat_id, remote_id, text, now()).await
    }

    #[allow(clippy::too_many_arguments)]
    async fn seed_media_message(
        storage: &UserStorage,
        chat_id: Uuid,
        remote_id: &str,
        kind: MessageKind,
        media_kind: MediaKind,
        mime_type: &str,
        file_name: Option<&str>,
        timestamp: chrono::DateTime<chrono::Utc>,
        view_once: bool,
    ) -> Message {
        let media = storage
            .insert_media(
                NewMedia {
                    id: None,
                    kind: media_kind,
                    mime_type: mime_type.to_owned(),
                    file_name: file_name.map(str::to_owned),
                    width: None,
                    height: None,
                    duration_ms: matches!(media_kind, MediaKind::Audio | MediaKind::Video)
                        .then_some(5_000),
                    view_once,
                    ephemeral: false,
                    expires_at: None,
                    waveform: None,
                    transcription: None,
                    transcription_status: None,
                },
                b"media-bytes",
            )
            .await
            .expect("media");
        storage
            .insert_message(NewMessage {
                id: None,
                chat_id,
                remote_id: Some(remote_id.to_owned()),
                sender_id: Some("bob".to_owned()),
                sender_name: Some("Bob".to_owned()),
                sender_avatar: None,
                direction: Direction::Incoming,
                kind,
                text: None,
                media_id: Some(media.id),
                timestamp,
                view_once,
                reply_to: None,
                status: DeliveryStatus::Delivered,
                raw_metadata: None,
                poll: None,
                thread_id: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("message")
    }

    async fn seed_message_at(
        storage: &UserStorage,
        chat_id: Uuid,
        remote_id: &str,
        text: &str,
        timestamp: chrono::DateTime<chrono::Utc>,
    ) -> Message {
        seed_message_at_with_source(
            storage,
            chat_id,
            remote_id,
            text,
            timestamp,
            Source::Whatsapp,
        )
        .await
    }

    async fn seed_message_at_with_source(
        storage: &UserStorage,
        chat_id: Uuid,
        remote_id: &str,
        text: &str,
        timestamp: chrono::DateTime<chrono::Utc>,
        source: Source,
    ) -> Message {
        storage
            .insert_message(NewMessage {
                id: None,
                chat_id,
                remote_id: Some(remote_id.to_owned()),
                sender_id: Some("bob".to_owned()),
                sender_name: Some("Bob".to_owned()),
                sender_avatar: None,
                direction: Direction::Incoming,
                kind: MessageKind::Text,
                text: Some(text.to_owned()),
                media_id: None,
                timestamp,
                view_once: false,
                reply_to: None,
                status: DeliveryStatus::Delivered,
                raw_metadata: None,
                poll: None,
                thread_id: None,
                source,
                account_id: None,
            })
            .await
            .expect("message")
    }

    async fn seed_group_chat(
        storage: &UserStorage,
        title: &str,
        remote_id: &str,
        source: Source,
        account_id: Option<Uuid>,
    ) -> Chat {
        storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some(remote_id.to_owned()),
                title: title.to_owned(),
                kind: ChatKind::Group,
                avatar_url: None,
                source,
                account_id,
            })
            .await
            .expect("group")
    }

    #[allow(clippy::too_many_arguments)]
    async fn seed_group_message(
        storage: &UserStorage,
        chat_id: Uuid,
        remote_id: &str,
        sender_id: Option<&str>,
        sender_name: Option<&str>,
        direction: Direction,
        source: Source,
        account_id: Option<Uuid>,
    ) -> Message {
        storage
            .insert_message(NewMessage {
                id: None,
                chat_id,
                remote_id: Some(remote_id.to_owned()),
                sender_id: sender_id.map(str::to_owned),
                sender_name: sender_name.map(str::to_owned),
                sender_avatar: None,
                direction,
                kind: MessageKind::Text,
                text: Some("hello group".to_owned()),
                media_id: None,
                timestamp: now(),
                view_once: false,
                reply_to: None,
                status: DeliveryStatus::Delivered,
                raw_metadata: None,
                poll: None,
                thread_id: None,
                source,
                account_id,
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
                kek_source: None,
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
            .route(
                "/sessions/{user}/messages/react",
                post(|| async { StatusCode::OK }),
            )
            .route(
                "/accounts/{account}/react",
                post(|| async { StatusCode::OK }),
            )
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

    /// Bridge stub that records outgoing text sends, so direct-chat mention
    /// tests can assert on the rewritten text and the mention ids sent over.
    async fn mock_bridge_capturing_send() -> (String, Arc<std::sync::Mutex<Vec<Value>>>) {
        let captured: Arc<std::sync::Mutex<Vec<Value>>> = Arc::new(Default::default());
        let sink = Arc::clone(&captured);
        let app = Router::new().route(
            "/sessions/{user}/send",
            post(move |Json(body): Json<Value>| {
                let sink = Arc::clone(&sink);
                async move {
                    sink.lock().expect("capture lock").push(body);
                    Json(json!({
                        "remote_message_id": "",
                        "timestamp": "2026-12-02T18:00:00Z",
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

    /// Bridge stub that records every read-receipt call, so tests can prove
    /// that reading in ppipac does (or does not) acknowledge anything on the
    /// network. Both the legacy session path and the account path are covered.
    async fn mock_bridge_capturing_read() -> (String, Arc<std::sync::Mutex<Vec<Value>>>) {
        let captured: Arc<std::sync::Mutex<Vec<Value>>> = Arc::new(Default::default());
        let mut app = Router::new();
        for path in ["/sessions/{user}/messages/read", "/accounts/{id}/read"] {
            let sink = Arc::clone(&captured);
            app = app.route(
                path,
                post(move |Json(body): Json<Value>| {
                    let sink = Arc::clone(&sink);
                    async move {
                        sink.lock().expect("capture lock").push(body);
                        StatusCode::OK
                    }
                }),
            );
        }
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        (format!("http://{addr}"), captured)
    }

    /// Bridge stub whose account start fails with the structured envelope
    /// bridge-chat sends for provider errors.
    async fn mock_bridge_start_error(status: StatusCode, code: &str, message: &str) -> String {
        let code = code.to_owned();
        let message = message.to_owned();
        let app = Router::new().route(
            "/accounts/{id}/start",
            post(move || {
                let code = code.clone();
                let message = message.clone();
                async move {
                    (
                        status,
                        Json(json!({"error": {"code": code, "message": message}})),
                    )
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
        format!("http://{addr}")
    }

    /// Bridge stub that records mute requests, so the test can assert on the
    /// exact body ppipac sends.
    async fn mock_bridge_capturing_mute() -> (String, Arc<std::sync::Mutex<Vec<Value>>>) {
        let captured: Arc<std::sync::Mutex<Vec<Value>>> = Arc::new(Default::default());
        let sink = Arc::clone(&captured);
        let app = Router::new().route(
            "/sessions/{user}/chats/mute",
            post(move |Json(body): Json<Value>| {
                let sink = Arc::clone(&sink);
                async move {
                    sink.lock().expect("capture lock").push(body);
                    StatusCode::OK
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

    /// Fake WhatsApp bridge for group admin calls. It answers every group route
    /// with metadata that includes the member the caller acts on, and records
    /// the bodies so the test can assert on the exact request.
    async fn mock_bridge_capturing_groups() -> (String, Arc<std::sync::Mutex<Vec<(String, Value)>>>)
    {
        let captured: Arc<std::sync::Mutex<Vec<(String, Value)>>> = Arc::new(Default::default());
        let mut app = Router::new();
        for path in [
            "/sessions/{user}/groups/subject",
            "/sessions/{user}/groups/description",
            "/sessions/{user}/groups/participants",
            "/sessions/{user}/groups/settings",
            "/sessions/{user}/groups/leave",
        ] {
            let sink = Arc::clone(&captured);
            let route = path.to_owned();
            app = app.route(
                path,
                post(move |Json(body): Json<Value>| {
                    let sink = Arc::clone(&sink);
                    let route = route.clone();
                    async move {
                        sink.lock()
                            .expect("capture lock")
                            .push((route.clone(), body.clone()));
                        if route.ends_with("/leave") {
                            return Json(json!({"status": "ok"}));
                        }
                        let subject = body["subject"]
                            .as_str()
                            .map(str::to_owned)
                            .unwrap_or_else(|| "Team".to_owned());
                        Json(json!({
                            "remote_id": body["group_id"],
                            "subject": subject,
                            "description": body["description"].as_str().unwrap_or(""),
                            "announce": false,
                            "restrict": false,
                            "approval_required": false,
                            "participants": [
                                {
                                    "remote_id": "1555000421@s.whatsapp.net",
                                    "name": "Nora",
                                    "admin": "admin"
                                },
                                {
                                    "remote_id": "1555000422@s.whatsapp.net",
                                    "name": "Ben",
                                    "admin": null
                                }
                            ]
                        }))
                    }
                }),
            );
        }
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        (format!("http://{addr}"), captured)
    }

    /// Fake account bridge for leaving a group. Records the request path/body
    /// and can answer with a structured rejection to prove failures keep the
    /// chat in place.
    async fn mock_account_leave_bridge(
        rejection: Option<(StatusCode, String)>,
    ) -> (String, Arc<std::sync::Mutex<Vec<(String, Value)>>>) {
        let captured: Arc<std::sync::Mutex<Vec<(String, Value)>>> = Arc::new(Default::default());
        let sink = Arc::clone(&captured);
        let app = Router::new().route(
            "/accounts/{account}/leave",
            post(
                move |Path(account): Path<String>, Json(body): Json<Value>| {
                    let sink = Arc::clone(&sink);
                    let rejection = rejection.clone();
                    async move {
                        sink.lock()
                            .expect("capture lock")
                            .push((format!("/accounts/{account}/leave"), body));
                        match rejection {
                            Some((status, message)) => (
                                status,
                                Json(json!({"error": {"code": "bad_request", "message": message}})),
                            )
                                .into_response(),
                            None => (StatusCode::OK, Json(json!({"status": "ok"}))).into_response(),
                        }
                    }
                },
            ),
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

    /// Counting stand-in for ntfy: every POST is one notification.
    async fn mock_ntfy(hits: Arc<std::sync::atomic::AtomicUsize>) -> String {
        let app = Router::new().route(
            "/",
            post(move || {
                let hits = Arc::clone(&hits);
                async move {
                    hits.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    StatusCode::OK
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
        format!("http://{addr}/")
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

    #[derive(Debug, Default)]
    struct PollBridgeCapture {
        sends: Vec<Value>,
        /// Session sends, as `(user_id, body)` — legacy chats have no account.
        session_sends: Vec<(String, Value)>,
        votes: Vec<Value>,
        /// Session ballots, as `(user_id, body)` — legacy chats have no account.
        session_votes: Vec<(String, Value)>,
    }

    /// Fake WhatsApp bridge for account-scoped sends and native poll ballots.
    async fn mock_whatsapp_poll_bridge() -> (String, Arc<std::sync::Mutex<PollBridgeCapture>>) {
        let captured = Arc::new(std::sync::Mutex::new(PollBridgeCapture::default()));

        let send_sink = Arc::clone(&captured);
        let send = post(move |Json(body): Json<Value>| {
            let sink = Arc::clone(&send_sink);
            async move {
                sink.lock().expect("capture send").sends.push(body);
                Json(json!({
                    "remote_message_id": "wa-poll-1",
                    "timestamp": "2026-12-02T18:00:00Z",
                }))
            }
        });

        let vote_sink = Arc::clone(&captured);
        let vote = post(move |Json(body): Json<Value>| {
            let sink = Arc::clone(&vote_sink);
            async move {
                sink.lock().expect("capture vote").votes.push(body);
                StatusCode::OK
            }
        });

        let session_vote_sink = Arc::clone(&captured);
        let session_vote = post(
            |Path(user): Path<String>, Json(body): Json<Value>| async move {
                session_vote_sink
                    .lock()
                    .expect("capture session vote")
                    .session_votes
                    .push((user, body));
                StatusCode::OK
            },
        );

        let session_send_sink = Arc::clone(&captured);
        let session_send = post(
            |Path(user): Path<String>, Json(body): Json<Value>| async move {
                session_send_sink
                    .lock()
                    .expect("capture session send")
                    .session_sends
                    .push((user, body));
                Json(json!({
                    "remote_message_id": "wa-session-poll-1",
                    "timestamp": "2026-12-02T18:00:00Z",
                }))
            },
        );

        let app = Router::new()
            .route("/accounts/{account}/send", send)
            .route("/accounts/{account}/vote", vote)
            .route(
                "/accounts/{account}/poll/close",
                post(|| async { StatusCode::OK }),
            )
            .route("/sessions/{user}/send", session_send)
            .route("/sessions/{user}/messages/vote", session_vote);

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        (format!("http://{addr}"), captured)
    }

    #[derive(Debug, Default)]
    struct LoginCapture {
        start: Option<Value>,
        verify: Vec<Value>,
        qr_start: Option<Value>,
        qr_polls: usize,
    }

    /// Fake bridge-chat for the interactive login contract. `start` reports
    /// connected only when the stored credentials already contain a session (or,
    /// for Discord, a user token), matching the real bridge's
    /// `connecting`/login-required state.
    async fn mock_account_bridge() -> (String, Arc<std::sync::Mutex<LoginCapture>>) {
        let captured = Arc::new(std::sync::Mutex::new(LoginCapture::default()));

        let start_sink = Arc::clone(&captured);
        let start_route = post(move |Json(body): Json<Value>| {
            let sink = Arc::clone(&start_sink);
            async move {
                sink.lock().expect("capture start").start = Some(body.clone());
                let credentials = body.get("credentials");
                let non_empty = |key: &str| {
                    credentials
                        .and_then(|values| values.get(key))
                        .and_then(Value::as_str)
                        .is_some_and(|value| !value.is_empty())
                };
                let remote = if non_empty("session") {
                    Some("tg-user")
                } else if non_empty("user_token") {
                    Some("discord-user")
                } else {
                    None
                };
                match remote {
                    Some(remote_account_id) => Json(json!({
                        "state": "connected",
                        "connected": true,
                        "remote_account_id": remote_account_id,
                        "display_name": "Test User",
                        "last_error": null,
                        "updated_at": "2026-12-02T18:00:00Z",
                    })),
                    None => Json(json!({
                        "state": "connecting",
                        "connected": false,
                        "last_error": "login required",
                        "updated_at": "2026-12-02T18:00:00Z",
                    })),
                }
            }
        });

        let verify_sink = Arc::clone(&captured);
        let verify_route = post(move |Json(body): Json<Value>| {
            let sink = Arc::clone(&verify_sink);
            async move {
                sink.lock()
                    .expect("capture verify")
                    .verify
                    .push(body.clone());
                let discord = body.get("source").and_then(Value::as_str) == Some("discord");
                if discord {
                    if body.get("captcha").and_then(Value::as_str) == Some("rejected-captcha") {
                        return Json(json!({
                            "state": "captcha_required",
                            "detail": "Discord rejected that captcha; try again",
                            "captcha": {
                                "sitekey": "site-key-2",
                                "service": "hcaptcha",
                                "rqdata": "rq-data-2",
                            },
                        }));
                    }
                    if body.get("captcha").and_then(Value::as_str) == Some("solved-captcha") {
                        return Json(json!({
                            "state": "connected",
                            "detail": "Signed in to Discord",
                            "credentials": {
                                "mode": "user",
                                "user_token": "discord-captcha-token",
                            },
                        }));
                    }
                    return match body.get("code").and_then(Value::as_str) {
                        Some("123456") => Json(json!({
                            "state": "connected",
                            "detail": "Signed in to Discord",
                            "credentials": {"mode": "user", "user_token": "discord-user-token"},
                        })),
                        _ => Json(json!({
                            "state": "code_invalid",
                            "detail": "Discord rejected that 2FA code",
                        })),
                    };
                }
                if body.get("password").and_then(Value::as_str) == Some("correct horse") {
                    Json(json!({
                        "state": "connected",
                        "detail": "Signed in to Telegram",
                        "credentials": {
                            "mode": "user",
                            "phone": "+420123456789",
                            "api_id": "12345",
                            "api_hash": "abcdef",
                            "session": "session-key",
                        },
                    }))
                } else if body.get("code").and_then(Value::as_str) == Some("00000") {
                    Json(json!({
                        "state": "code_invalid",
                        "detail": "Telegram rejected the login code",
                    }))
                } else {
                    Json(json!({
                        "state": "password_required",
                        "detail": "Two-step verification is on.",
                    }))
                }
            }
        });

        let qr_start_sink = Arc::clone(&captured);
        let qr_start_handler = move |Json(body): Json<Value>| {
            let sink = Arc::clone(&qr_start_sink);
            async move {
                sink.lock().expect("capture qr start").qr_start = Some(body);
                Json(json!({
                    "state": "pending",
                    "qr": "https://discord.com/ra/qr-ticket",
                    "expires_in": 120,
                }))
            }
        };

        let qr_status_sink = Arc::clone(&captured);
        let qr_status_handler = move || {
            let sink = Arc::clone(&qr_status_sink);
            async move {
                let polls = {
                    let mut capture = sink.lock().expect("capture qr poll");
                    capture.qr_polls += 1;
                    capture.qr_polls
                };
                if polls >= 2 {
                    Json(json!({
                        "state": "connected",
                        "detail": "Signed in to Discord",
                        "credentials": {"mode": "user", "user_token": "discord-qr-token"},
                    }))
                } else {
                    Json(json!({
                        "state": "pending",
                        "detail": "open the QR code in the Discord phone app to confirm",
                    }))
                }
            }
        };

        let app = Router::new()
            .route("/accounts/{id}/start", start_route)
            .route("/accounts/{id}/stop", post(|| async { StatusCode::OK }))
            .route("/accounts/{id}/logout", post(|| async { StatusCode::OK }))
            .route(
                "/accounts/{id}/login/start",
                post(|Json(body): Json<Value>| async move {
                    match body.get("source").and_then(Value::as_str) {
                        // The real bridge gives up on Instagram's private API
                        // with a terminal error, not another pending state.
                        Some("instagram") => Json(json!({
                            "state": "error",
                            "detail": "Instagram refused the sign-in (HTTP 404)",
                        })),
                        Some("discord") => {
                            let username = body
                                .pointer("/credentials/username")
                                .and_then(Value::as_str);
                            if username == Some("captcha@example.com") {
                                Json(json!({
                                    "state": "captcha_required",
                                    "detail": "Discord wants a captcha; solve it to finish signing in.",
                                    "captcha": {
                                        "sitekey": "site-key",
                                        "service": "hcaptcha",
                                        "session_id": "session-id",
                                        "rqdata": "rq-data",
                                        "rqtoken": "rq-token",
                                    },
                                }))
                            } else if username == Some("sms2fa@example.com") {
                                Json(json!({
                                    "state": "code_sent",
                                    "detail": "Discord wants your 6-digit 2FA code.",
                                    "method": "sms",
                                    "destination": "+420 *** 789",
                                }))
                            } else {
                                Json(json!({
                                    "state": "code_sent",
                                    "detail": "Discord wants your 6-digit 2FA code.",
                                    "method": "totp",
                                }))
                            }
                        }
                        _ => Json(json!({
                            "state": "code_sent",
                            "detail": "Telegram sent a code to +42…89",
                        })),
                    }
                }),
            )
            .route("/accounts/{id}/login/verify", verify_route)
            .route(
                "/accounts/{id}/login/qr",
                post(qr_start_handler).get(qr_status_handler),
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
        assert_eq!(body["max_users"], 0);
        assert_eq!(body["version"], env!("CARGO_PKG_VERSION"));

        for public_url in [
            "chat.example.com",
            "ftp://chat.example.com",
            "https://chat.example.com/?q=1",
        ] {
            let (status, body) = server
                .json(json_request(
                    Method::POST,
                    "/api/v1/setup",
                    &json!({
                        "public_url": public_url,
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

    #[allow(clippy::too_many_lines)]
    #[tokio::test]
    async fn unlimited_registration_by_default_and_owner_can_set_or_remove_a_cap() {
        let server = TestServer::new().await;
        let (status, body) = server
            .json(get_request("/api/v1/instance", "ignored"))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["max_users"], 0);
        assert_eq!(body["registration_open"], true);

        // Setup without max_users leaves the instance unlimited.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/setup",
                &json!({
                    "public_url": "https://chat.example.com",
                    "username": "owner",
                    "password": "correct horse battery",
                    "storage_mode": "plain"
                }),
                None,
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let owner_token = body["token"].as_str().expect("token").to_owned();

        let (status, body) = server
            .json(get_request("/api/v1/instance", "ignored"))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["max_users"], 0);
        assert_eq!(body["user_count"], 1);
        assert_eq!(body["registration_open"], true);

        // Invalid max_users values are rejected by deserialization and leave
        // the current unlimited setting untouched.
        for invalid in [json!(-1), json!(4_294_967_296_u64), json!("many")] {
            let (status, body) = server
                .json(json_request(
                    Method::PATCH,
                    "/api/v1/instance",
                    &json!({"max_users": invalid}),
                    Some(&owner_token),
                ))
                .await;
            assert!(status.is_client_error(), "{status}: {body}");
            let (_, current) = server
                .json(get_request("/api/v1/instance", "ignored"))
                .await;
            assert_eq!(current["max_users"], 0);
        }

        // Registration keeps working past the old default of one account.
        for index in 0..5 {
            let (_token, user) = register_plain(&server, &format!("member{index}")).await;
            assert_eq!(user.role, UserRole::User);
        }
        let (status, body) = server
            .json(get_request("/api/v1/instance", "ignored"))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["user_count"], 6);
        assert_eq!(body["max_users"], 0);
        assert_eq!(body["registration_open"], true);

        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/username",
                &json!({"username": "later"}),
                None,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["registration_open"], true);

        // The owner may still set an explicit cap beyond the old 1000 ceiling;
        // it is enforced server-side.
        let (status, body) = server
            .json(json_request(
                Method::PATCH,
                "/api/v1/instance",
                &json!({"max_users": 6}),
                Some(&owner_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["max_users"], 6);
        assert_eq!(body["registration_open"], false);

        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/register",
                &json!({
                    "username": "blocked",
                    "password": "correct horse battery",
                    "storage_mode": "plain"
                }),
                None,
            ))
            .await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
        assert_eq!(body["error"]["code"], "registration_closed");

        let (status, body) = server
            .json(json_request(
                Method::PATCH,
                "/api/v1/instance",
                &json!({"max_users": 1001}),
                Some(&owner_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["max_users"], 1001);

        // 0 lifts the cap again.
        let (status, body) = server
            .json(json_request(
                Method::PATCH,
                "/api/v1/instance",
                &json!({"max_users": 0}),
                Some(&owner_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["max_users"], 0);
        assert_eq!(body["registration_open"], true);

        let (_token, user) = register_plain(&server, "blocked").await;
        assert_eq!(user.role, UserRole::User);
    }

    #[tokio::test]
    async fn setup_keeps_env_seeded_limit_when_omitted_and_zero_clears_it() {
        let server = TestServer::with_config(|config| config.max_users = 3).await;
        let (status, body) = server
            .json(get_request("/api/v1/instance", "ignored"))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["max_users"], 3);

        // Omitting max_users in setup keeps the MAX_USERS seed.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/setup",
                &json!({
                    "public_url": "https://chat.example.com",
                    "username": "owner",
                    "password": "correct horse battery",
                    "storage_mode": "plain"
                }),
                None,
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let (status, body) = server
            .json(get_request("/api/v1/instance", "ignored"))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["max_users"], 3);
        assert_eq!(body["registration_open"], true);

        let _ = register_plain(&server, "member0").await;
        let _ = register_plain(&server, "member1").await;
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/register",
                &json!({
                    "username": "member2",
                    "password": "correct horse battery",
                    "storage_mode": "plain"
                }),
                None,
            ))
            .await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
        assert_eq!(body["error"]["code"], "registration_closed");

        // `null` behaves like omitted (keeps the seed); an explicit 0 overrides
        // the env seed to unlimited.
        for (max_users, expected) in [(Value::Null, 3), (json!(0), 0)] {
            let server = TestServer::with_config(|config| config.max_users = 3).await;
            let (status, body) = server
                .json(json_request(
                    Method::POST,
                    "/api/v1/setup",
                    &json!({
                        "public_url": "https://chat.example.com",
                        "max_users": max_users,
                        "username": "owner",
                        "password": "correct horse battery",
                        "storage_mode": "plain"
                    }),
                    None,
                ))
                .await;
            assert_eq!(status, StatusCode::CREATED, "{body}");
            let (_, instance) = server
                .json(get_request("/api/v1/instance", "ignored"))
                .await;
            assert_eq!(instance["max_users"], expected);
            if expected == 0 {
                for index in 0..3 {
                    let (_token, user) = register_plain(&server, &format!("member{index}")).await;
                    assert_eq!(user.role, UserRole::User);
                }
            }
        }
    }

    #[test]
    fn recorded_audio_mime_types_are_accepted_as_voice_notes() {
        // Android and iOS record to m4a/aac, browsers to webm or ogg.
        for mime in ["audio/mp4", "audio/x-m4a", "audio/aac", "audio/webm"] {
            let mut parts = UploadParts {
                bytes: vec![0u8; 4],
                file_name: None,
                mime_type: mime.to_owned(),
                kind: Some("audio".to_owned()),
                width: None,
                height: None,
                duration_ms: None,
                view_once: false,
                ephemeral: false,
                expires_at: None,
                waveform: None,
                transcription: None,
                transcription_status: None,
            };
            assert_eq!(
                resolve_kind(&mut parts).expect("audio is accepted"),
                MediaKind::Audio,
                "{mime}"
            );
        }

        // A phone that claims audio but declares a video kind is refused.
        let mut parts = UploadParts {
            bytes: vec![0u8; 4],
            file_name: None,
            mime_type: "audio/mp4".to_owned(),
            kind: Some("video".to_owned()),
            width: None,
            height: None,
            duration_ms: None,
            view_once: false,
            ephemeral: false,
            expires_at: None,
            waveform: None,
            transcription: None,
            transcription_status: None,
        };
        assert!(resolve_kind(&mut parts).is_err());
    }

    #[test]
    fn uploads_accept_any_document_mime() {
        // WhatsApp documents are whatever the sender attached: docx, zip, apk,
        // or a photo sent "as document" with an image MIME.
        for mime in [
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "application/zip",
            "application/vnd.android.package-archive",
            "application/octet-stream",
            "image/jpeg",
        ] {
            let mut parts = UploadParts {
                bytes: vec![0u8; 4],
                file_name: Some("file.bin".to_owned()),
                mime_type: mime.to_owned(),
                kind: Some("document".to_owned()),
                width: None,
                height: None,
                duration_ms: None,
                view_once: false,
                ephemeral: false,
                expires_at: None,
                waveform: None,
                transcription: None,
                transcription_status: None,
            };
            assert_eq!(
                resolve_kind_internal(&mut parts).expect("document is accepted"),
                MediaKind::Document,
                "{mime}"
            );
            assert_eq!(parts.mime_type, mime);
        }

        // The public route accepts documents too: the share sheet can hand
        // over any file type, not just pdf and text.
        let mut parts = UploadParts {
            bytes: vec![0u8; 4],
            file_name: None,
            mime_type: "application/zip".to_owned(),
            kind: Some("document".to_owned()),
            width: None,
            height: None,
            duration_ms: None,
            view_once: false,
            ephemeral: false,
            expires_at: None,
            waveform: None,
            transcription: None,
            transcription_status: None,
        };
        assert_eq!(
            resolve_kind(&mut parts).expect("document is accepted"),
            MediaKind::Document
        );
        assert_eq!(parts.mime_type, "application/zip");

        // The claimed kind is derived from the MIME on the phone, so an
        // unknown image type is stored as a document rather than rejected
        // for claiming `image`. It is never served inline.
        let mut parts = UploadParts {
            bytes: vec![0u8; 4],
            file_name: Some("photo.heic".to_owned()),
            mime_type: "image/heic".to_owned(),
            kind: Some("image".to_owned()),
            width: None,
            height: None,
            duration_ms: None,
            view_once: false,
            ephemeral: false,
            expires_at: None,
            waveform: None,
            transcription: None,
            transcription_status: None,
        };
        assert_eq!(
            resolve_kind(&mut parts).expect("unknown image type is a document"),
            MediaKind::Document
        );
        assert_eq!(parts.mime_type, "image/heic");

        // SVG can run script when served inline, so both routes refuse it.
        let mut parts = UploadParts {
            bytes: b"<svg/>".to_vec(),
            file_name: Some("x.svg".to_owned()),
            mime_type: "image/svg+xml".to_owned(),
            kind: Some("document".to_owned()),
            width: None,
            height: None,
            duration_ms: None,
            view_once: false,
            ephemeral: false,
            expires_at: None,
            waveform: None,
            transcription: None,
            transcription_status: None,
        };
        assert!(resolve_kind(&mut parts).is_err());

        let mut parts = UploadParts {
            bytes: b"<svg/>".to_vec(),
            file_name: Some("x.svg".to_owned()),
            mime_type: "image/svg+xml".to_owned(),
            kind: Some("document".to_owned()),
            width: None,
            height: None,
            duration_ms: None,
            view_once: false,
            ephemeral: false,
            expires_at: None,
            waveform: None,
            transcription: None,
            transcription_status: None,
        };
        assert!(resolve_kind_internal(&mut parts).is_err());
    }

    #[tokio::test]
    async fn username_check_answers_before_the_client_derives_a_vault() {
        let server = TestServer::with_config(|config| config.max_users = 1).await;
        let (owner_token, _owner) = register_plain(&server, "first").await;

        // A free name on an instance that is already full: available, shut.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/username",
                &json!({"username": "second"}),
                None,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["available"], true);
        assert_eq!(body["registration_open"], false);

        let (status, body) = server
            .json(json_request(
                Method::PATCH,
                "/api/v1/instance",
                &json!({"max_users": 2}),
                Some(&owner_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        // With room, the same name is free and the door is open.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/username",
                &json!({"username": "second"}),
                None,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["available"], true);
        assert_eq!(body["registration_open"], true);

        // A taken name, matching the 409 that register would return.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/username",
                &json!({"username": "first"}),
                None,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["available"], false);

        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/register",
                &json!({
                    "username": "first",
                    "password": "correct horse battery",
                    "storage_mode": "plain"
                }),
                None,
            ))
            .await;
        assert_eq!(status, StatusCode::CONFLICT, "{body}");
        assert_eq!(body["error"]["code"], "conflict");

        // Filling the instance closes the door, and the check says so.
        let (_token, _second) = register_plain(&server, "second").await;
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/username",
                &json!({"username": "third"}),
                None,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["available"], true);
        assert_eq!(body["registration_open"], false);

        // Invalid names are refused the same way register refuses them.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/username",
                &json!({"username": "Not A Name"}),
                None,
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    }

    #[tokio::test]
    async fn registration_is_capped_and_the_owner_can_raise_the_limit() {
        let server = TestServer::with_config(|config| config.max_users = 1).await;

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

    #[tokio::test]
    async fn a_client_can_re_wrap_its_vault_while_unlocked() {
        let server = TestServer::new().await;
        let (token, _user, key) = register_encrypted(&server, "dana").await;
        let verifier = crate::crypto::b64_encode(&crate::crypto::verifier(&key, "dana"));

        let rewrapped = |m_cost: u32, verifier: String| {
            json!({
                "vault": {
                    "version": 1,
                    "mode": "encrypted",
                    "kdf": {
                        "algo": "argon2id",
                        // Same source as the stored vault (which omits it).
                        "salt_b64": crate::crypto::b64_encode(&[8_u8; 16]),
                        "m_cost": m_cost,
                        "t_cost": 2,
                        "p_cost": 1,
                    },
                    "wrapped_dek_b64": crate::crypto::b64_encode(&[10_u8; 72]),
                    "verifier_b64": verifier,
                }
            })
        };

        // Locked: a stolen session token alone must not replace the vault.
        let (status, body) = server
            .json(json_request(
                Method::PUT,
                "/api/v1/auth/vault",
                &rewrapped(19_456, verifier.clone()),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::LOCKED, "{body}");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/unlock",
                &json!({"dek_b64": crate::crypto::b64_encode(key.as_bytes())}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        // A different verifier means a different DEK; reject it.
        let other = UserKey::generate();
        let other_verifier = crate::crypto::b64_encode(&crate::crypto::verifier(&other, "dana"));
        let (status, body) = server
            .json(json_request(
                Method::PUT,
                "/api/v1/auth/vault",
                &rewrapped(19_456, other_verifier),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");

        let (status, body) = server
            .json(json_request(
                Method::PUT,
                "/api/v1/auth/vault",
                &rewrapped(19_456, verifier.clone()),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["vault"]["kdf"]["m_cost"], 19_456);
        assert_eq!(body["vault"]["verifier_b64"], verifier);

        // The verifier did not change, so the same DEK still unlocks the vault.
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
            .json(json_request(
                Method::POST,
                "/api/v1/auth/unlock",
                &json!({"dek_b64": crate::crypto::b64_encode(key.as_bytes())}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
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
        // The bridge gave us an id, not a receipt: the tick waits for WhatsApp.
        assert_eq!(body["status"], "pending");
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

        // The first receipt is what ticks the outgoing message.
        let (status, _body) = server
            .json(bridge_event(
                &server,
                "receipt",
                user.id,
                "evt-receipt-sent",
                json!({
                    "chat_remote_id": chat_remote,
                    "message_remote_ids": ["remote-1"],
                    "status": "sent",
                    "timestamp": "2026-12-02T18:03:30Z",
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
        let outgoing = body["messages"]
            .as_array()
            .expect("messages")
            .iter()
            .find(|message| message["id"] == outgoing_id)
            .expect("outgoing message");
        assert_eq!(outgoing["status"], "sent");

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

    /// A bridge id is not an ack: without a receipt the send stays pending, and
    /// the scheduler's expiry turns it into a visible failure.
    #[tokio::test]
    async fn an_unacked_outgoing_message_needs_a_receipt_or_expires() {
        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "erin").await;
        let storage = server
            .state
            .storage
            .open_plain(&user)
            .await
            .expect("storage");
        let chat = seed_chat(&storage, "Erin").await;

        let pending = |remote_id: &str| NewMessage {
            id: None,
            chat_id: chat.id,
            remote_id: Some(remote_id.to_owned()),
            sender_id: Some(user.id.to_string()),
            sender_name: Some(user.username.clone()),
            sender_avatar: None,
            direction: Direction::Outgoing,
            kind: MessageKind::Text,
            text: Some("waiting".to_owned()),
            media_id: None,
            timestamp: now(),
            view_once: false,
            reply_to: None,
            status: DeliveryStatus::Pending,
            raw_metadata: None,
            poll: None,
            thread_id: None,
            source: Source::Whatsapp,
            account_id: None,
        };

        // A bridge id alone leaves it pending ...
        let acked = storage
            .insert_message(pending("remote-acked"))
            .await
            .expect("message");
        let row = storage
            .get_message(acked.id)
            .await
            .expect("get")
            .expect("row");
        assert_eq!(row.status, DeliveryStatus::Pending);
        // ... and a receipt promotes it.
        assert!(storage
            .promote_status(acked.id, DeliveryStatus::Sent)
            .await
            .expect("promote"));
        let row = storage
            .get_message(acked.id)
            .await
            .expect("get")
            .expect("row");
        assert_eq!(row.status, DeliveryStatus::Sent);

        // A second send gets no receipt, so a cutoff past it fails the row.
        let unacked = storage
            .insert_message(pending("remote-unacked"))
            .await
            .expect("message");
        assert_eq!(
            storage
                .expire_pending_outgoing(i64::MAX)
                .await
                .expect("expire"),
            vec![unacked.id]
        );
        let row = storage
            .get_message(unacked.id)
            .await
            .expect("get")
            .expect("row");
        assert_eq!(row.status, DeliveryStatus::Failed);
    }

    /// Reading elsewhere (phone, `WhatsApp` Web) clears the badge here, but the
    /// sync is one-way: a positive count or "mark unread" never raises it, and
    /// a history snapshot is ignored.
    #[allow(clippy::too_many_lines)]
    #[tokio::test]
    async fn chat_update_unread_count_only_ever_clears() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "unread").await;
        let chat_remote = "120363-unread@s.whatsapp.net";
        let chat_data = json!({
            "remote_id": chat_remote,
            "title": "Unread",
            "kind": "direct",
        });
        let (status, body) = server
            .json(bridge_event(
                &server,
                "chat",
                user.id,
                "evt-chat",
                chat_data.clone(),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        // One incoming message makes the chat unread.
        let (status, body) = server
            .json(bridge_event(
                &server,
                "message",
                user.id,
                "evt-message",
                json!({
                    "chat": chat_data,
                    "message": {
                        "remote_id": "remote-unread-1",
                        "sender_remote_id": "bob@s.whatsapp.net",
                        "timestamp": "2026-12-02T18:01:00Z",
                        "direction": "incoming",
                        "kind": "text",
                        "text": "hello",
                    }
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (status, body) = server.json(get_request("/api/v1/chats", &token)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["chats"][0]["unread_count"], 1);
        let chat_id = body["chats"][0]["id"].as_str().expect("chat id").to_owned();

        // A positive count is the phone's own counter, never mirrored.
        let (status, _body) = server
            .json(bridge_event(
                &server,
                "chat",
                user.id,
                "evt-positive",
                json!({
                    "remote_id": chat_remote,
                    "title": "Unread",
                    "kind": "direct",
                    "unread_count": 7,
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        let (_, body) = server.json(get_request("/api/v1/chats", &token)).await;
        assert_eq!(body["chats"][0]["unread_count"], 1);

        // `-1` means "marked unread": accepted, but it changes nothing.
        let (status, _body) = server
            .json(bridge_event(
                &server,
                "chat",
                user.id,
                "evt-minus-one",
                json!({
                    "remote_id": chat_remote,
                    "title": "Unread",
                    "kind": "direct",
                    "unread_count": -1,
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        let (_, body) = server.json(get_request("/api/v1/chats", &token)).await;
        assert_eq!(body["chats"][0]["unread_count"], 1);

        // A history snapshot saying zero must not clear live unread.
        let (status, _body) = server
            .json(bridge_event(
                &server,
                "history",
                user.id,
                "evt-history",
                json!({
                    "chats": [{
                        "remote_id": chat_remote,
                        "title": "Unread",
                        "kind": "direct",
                        "unread_count": 0,
                    }],
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        let (_, body) = server.json(get_request("/api/v1/chats", &token)).await;
        assert_eq!(body["chats"][0]["unread_count"], 1);

        // The bridge also emits one chat snapshot per conversation from
        // history, not only the batch: it carries `historical` and its zero
        // must not clear live unread either.
        let (status, _body) = server
            .json(bridge_event(
                &server,
                "chat",
                user.id,
                "evt-history-chat",
                json!({
                    "remote_id": chat_remote,
                    "title": "Unread",
                    "kind": "direct",
                    "unread_count": 0,
                    "historical": true,
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        let (_, body) = server.json(get_request("/api/v1/chats", &token)).await;
        assert_eq!(body["chats"][0]["unread_count"], 1);

        // A live zero clears it.
        let (status, _body) = server
            .json(bridge_event(
                &server,
                "chat",
                user.id,
                "evt-zero",
                json!({
                    "remote_id": chat_remote,
                    "title": "Unread",
                    "kind": "direct",
                    "unread_count": 0,
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        let (status, body) = server
            .json(get_request(&format!("/api/v1/chats/{chat_id}"), &token))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["unread_count"], 0);
    }

    /// Marking all read clears every chat (or one source) and never sends a
    /// read receipt to the network.
    #[allow(clippy::too_many_lines)]
    #[tokio::test]
    async fn mark_all_read_clears_chats_without_network_receipts() {
        let (bridge_url, captured) = mock_bridge_capturing_read().await;
        let server = TestServer::with_config(|config| {
            config.bridge_url = bridge_url;
        })
        .await;
        let (token, user) = register_plain(&server, "sweeper").await;

        for (index, remote) in [
            "120363-sweep-a@s.whatsapp.net",
            "120363-sweep-b@s.whatsapp.net",
        ]
        .iter()
        .enumerate()
        {
            let (status, _body) = server
                .json(bridge_event(
                    &server,
                    "chat",
                    user.id,
                    &format!("evt-sweep-chat-{index}"),
                    json!({"remote_id": remote, "title": remote, "kind": "direct"}),
                ))
                .await;
            assert_eq!(status, StatusCode::OK);
            let (status, _body) = server
                .json(bridge_event(
                    &server,
                    "message",
                    user.id,
                    &format!("evt-sweep-msg-{index}"),
                    json!({
                        "chat": {"remote_id": remote, "title": remote, "kind": "direct"},
                        "message": {
                            "remote_id": format!("remote-sweep-{index}"),
                            "sender_remote_id": "bob@s.whatsapp.net",
                            "timestamp": "2026-12-02T18:01:00Z",
                            "direction": "incoming",
                            "kind": "text",
                            "text": "hi",
                        }
                    }),
                ))
                .await;
            assert_eq!(status, StatusCode::OK);
        }

        // A Telegram chat with one unread, written directly: the source
        // filter must leave it alone.
        let storage = server.state.storage_for(&user).await.expect("storage");
        let telegram = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("tg-1".to_owned()),
                title: "Telegram".to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
                source: Source::Telegram,
                account_id: None,
            })
            .await
            .expect("telegram chat");
        storage.increment_unread(telegram.id).await.expect("unread");

        // Filtered: only the two WhatsApp chats are cleared.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/chats/read",
                &json!({"source": "whatsapp"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let chats = body["chats"].as_array().expect("chats");
        assert_eq!(chats.len(), 2);
        assert!(chats.iter().all(|chat| chat["unread_count"] == 0));
        assert_eq!(
            storage
                .get_chat(telegram.id)
                .await
                .expect("chat")
                .expect("some")
                .unread_count,
            1
        );

        // A typo clears nothing.
        let (status, _body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/chats/read",
                &json!({"source": "nope"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);

        // Unfiltered: everything left.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/chats/read",
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["chats"].as_array().expect("chats").len(), 1);
        assert_eq!(
            storage
                .get_chat(telegram.id)
                .await
                .expect("chat")
                .expect("some")
                .unread_count,
            0
        );

        // Neither call sent a read receipt to the bridge.
        assert!(captured.lock().expect("capture").is_empty());
    }

    /// Group admin calls are authorised from the stored participant row: the
    /// client cannot claim a role, and a demoted admin is refused at once.
    #[tokio::test]
    async fn group_admin_routes_authorise_from_the_stored_participant_row() {
        let (bridge_url, captured) = mock_bridge_capturing_groups().await;
        let server = TestServer::with_config(|config| {
            config.bridge_url = bridge_url;
        })
        .await;
        let (token, user) = register_plain(&server, "groupadmin").await;
        server
            .state
            .db
            .upsert_whatsapp_status(
                user.id,
                WhatsAppConnectionState::Connected,
                Some("+1555000421"),
                None,
                0,
            )
            .await
            .expect("whatsapp status");

        let chat_remote = "120363-groupadmin@g.us";
        let (status, body) = server
            .json(bridge_event(
                &server,
                "chat",
                user.id,
                "evt-groupadmin-chat",
                json!({"remote_id": chat_remote, "title": "Team", "kind": "group"}),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (status, body) = server
            .json(bridge_event(
                &server,
                "group",
                user.id,
                "evt-groupadmin-members",
                json!({
                    "remote_id": chat_remote,
                    "subject": "Team",
                    "participants": [
                        {"remote_id": "1555000421@s.whatsapp.net", "name": "Nora",
                         "admin": "admin"},
                        {"remote_id": "1555000422@s.whatsapp.net", "name": "Ben",
                         "admin": null}
                    ]
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .get_chat_by_remote_id_scoped(chat_remote, None)
            .await
            .expect("chat lookup")
            .expect("chat");

        // An admin may rename the group and the answer is stored locally.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{}/group/subject", chat.id),
                &json!({"subject": "Renamed"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["chat"]["title"], "Renamed");
        assert_eq!(
            storage
                .get_chat(chat.id)
                .await
                .expect("chat")
                .expect("some")
                .title,
            "Renamed"
        );
        let sent = captured.lock().expect("capture lock").clone();
        assert_eq!(sent.len(), 1, "one bridge call expected: {sent:?}");
        assert_eq!(sent[0].0, "/sessions/{user}/groups/subject");
        assert_eq!(sent[0].1["group_id"], chat_remote);
        assert_eq!(sent[0].1["subject"], "Renamed");

        // Promote/demote and settings pass the operation through.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{}/group/participants", chat.id),
                &json!({
                    "action": "promote",
                    "participants": ["1555000422@s.whatsapp.net"]
                }),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{}/group/settings", chat.id),
                &json!({"announcement": true, "locked": true}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let sent = captured.lock().expect("capture lock").clone();
        assert_eq!(sent.len(), 3, "{sent:?}");
        assert_eq!(sent[1].1["action"], "promote");
        assert_eq!(sent[1].1["participants"][0], "1555000422@s.whatsapp.net");
        assert_eq!(sent[2].1["announcement"], true);
        assert_eq!(sent[2].1["locked"], true);

        // A malformed body never reaches the bridge.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{}/group/settings", chat.id),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
        assert_eq!(captured.lock().expect("capture lock").len(), 3);

        // Demote the caller on the network side; the next call is a 403.
        let (status, body) = server
            .json(bridge_event(
                &server,
                "group",
                user.id,
                "evt-groupadmin-demoted",
                json!({
                    "remote_id": chat_remote,
                    "subject": "Renamed",
                    "participants": [
                        {"remote_id": "1555000421@s.whatsapp.net", "name": "Nora",
                         "admin": null},
                        {"remote_id": "1555000422@s.whatsapp.net", "name": "Ben",
                         "admin": "admin"}
                    ]
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{}/group/leave", chat.id),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
        assert_eq!(body["error"]["code"], "forbidden");
        assert_eq!(
            captured.lock().expect("capture lock").len(),
            3,
            "a refused call must not reach the bridge"
        );

        // A superadmin keeps the right even when the row spells it that way.
        let (status, body) = server
            .json(bridge_event(
                &server,
                "group",
                user.id,
                "evt-groupadmin-super",
                json!({
                    "remote_id": chat_remote,
                    "subject": "Renamed",
                    "participants": [
                        {"remote_id": "1555000421@s.whatsapp.net", "name": "Nora",
                         "admin": "superadmin"}
                    ]
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{}/group/leave", chat.id),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }

    /// Reading in ppipac only acknowledges `WhatsApp` when the user opted in;
    /// the general receipt switch alone is not enough.
    #[tokio::test]
    async fn whatsapp_read_receipt_needs_the_explicit_opt_in() {
        let (bridge_url, captured) = mock_bridge_capturing_read().await;
        let server = TestServer::with_config(|config| {
            config.bridge_url = bridge_url;
        })
        .await;
        let (token, user) = register_plain(&server, "reader").await;
        let chat_remote = "120363-receipt@s.whatsapp.net";
        let (status, _body) = server
            .json(bridge_event(
                &server,
                "chat",
                user.id,
                "evt-receipt-chat",
                json!({"remote_id": chat_remote, "title": "Receipt", "kind": "direct"}),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        let (status, _body) = server
            .json(bridge_event(
                &server,
                "message",
                user.id,
                "evt-receipt-msg",
                json!({
                    "chat": {"remote_id": chat_remote, "title": "Receipt", "kind": "direct"},
                    "message": {
                        "remote_id": "remote-receipt-1",
                        "sender_remote_id": "bob@s.whatsapp.net",
                        "timestamp": "2026-12-02T18:01:00Z",
                        "direction": "incoming",
                        "kind": "text",
                        "text": "read me",
                    }
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        let (_, chats) = server.json(get_request("/api/v1/chats", &token)).await;
        let chat_id = chats["chats"][0]["id"]
            .as_str()
            .expect("chat id")
            .to_owned();

        // Default: the badge clears locally, the network hears nothing.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{chat_id}/read"),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["unread_count"], 0);
        assert!(captured.lock().expect("capture").is_empty());

        // Opt in explicitly; the general receipt switch is already on.
        let (status, _body) = server
            .json(json_request(
                Method::PATCH,
                "/api/v1/preferences",
                &json!({"privacy.whatsapp_read_receipts": true}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        let (status, _body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{chat_id}/read"),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        let sent = captured.lock().expect("capture");
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0]["remote_id"], chat_remote);
        assert_eq!(sent[0]["message_remote_ids"], json!(["remote-receipt-1"]));
    }

    /// A tombstone can be hidden for me, and that must not re-delete it for
    /// everyone: the row keeps its delete metadata, while the list drops it.
    #[tokio::test]
    async fn hiding_a_tombstone_keeps_it_deleted_for_everyone() {
        let bridge_url = mock_bridge().await;
        let server = TestServer::with_config(|config| {
            config.bridge_url = bridge_url;
        })
        .await;
        let (token, user) = register_plain(&server, "tombhide").await;
        let chat_remote = "120363-tomb@s.whatsapp.net";
        let (status, _body) = server
            .json(bridge_event(
                &server,
                "chat",
                user.id,
                "evt-chat",
                json!({"remote_id": chat_remote, "title": "Tombstones", "kind": "direct"}),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        let (_, body) = server.json(get_request("/api/v1/chats", &token)).await;
        let chat_id = body["chats"][0]["id"].as_str().expect("chat id").to_owned();
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{chat_id}/messages"),
                &json!({"text": "delete me twice"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let message_id = body["id"].as_str().expect("message id").to_owned();

        let delete = |for_everyone: bool| {
            let uri = if for_everyone {
                format!("/api/v1/messages/{message_id}?for_everyone=true")
            } else {
                format!("/api/v1/messages/{message_id}")
            };
            Request::builder()
                .method(Method::DELETE)
                .uri(uri)
                .header(AUTHORIZATION, format!("Bearer {token}"))
                .body(Body::empty())
                .expect("request")
        };

        // First delete leaves the tombstone in the list.
        let (status, body) = server.json(delete(true)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["deleted"], true);
        let (_, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{chat_id}/messages"),
                &token,
            ))
            .await;
        assert_eq!(body["messages"].as_array().expect("messages").len(), 1);

        // Deleting it for everyone again is refused.
        let (status, _body) = server.json(delete(true)).await;
        assert_eq!(status, StatusCode::CONFLICT);

        // Deleting it for me hides it from the list.
        let (status, body) = server.json(delete(false)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["deleted"], true);
        let (_, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{chat_id}/messages"),
                &token,
            ))
            .await;
        assert!(body["messages"].as_array().expect("messages").is_empty());

        // The tombstone itself is untouched: the reveal still reports the
        // original "deleted for everyone" reason.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/messages/{message_id}/reveal"),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["deleted_reason"], "deleted_for_everyone");
    }

    /// The bridge states the mute on every chat event. A future instant is a
    /// mute, a past one is not, and the timestamp is stored either way so the
    /// client can show when it lapses.
    #[tokio::test]
    async fn bridge_chat_mute_is_effective_and_expires() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "mute1").await;
        let chat_remote = "120363-mute@g.us";

        let (status, body) = server
            .json(bridge_event(
                &server,
                "chat",
                user.id,
                "evt-chat-muted",
                json!({
                    "remote_id": chat_remote,
                    "title": "Quiet group",
                    "kind": "group",
                    "muted_until": "2999-01-01T00:00:00Z",
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (status, body) = server.json(get_request("/api/v1/chats", &token)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["chats"][0]["muted"], true);
        assert_eq!(body["chats"][0]["muted_until"], "2999-01-01T00:00:00Z");
        let chat_id = body["chats"][0]["id"].as_str().expect("chat id").to_owned();

        // The phone cleared the mute: an expired instant is not a mute, but the
        // timestamp itself still round-trips.
        let (status, _body) = server
            .json(bridge_event(
                &server,
                "chat",
                user.id,
                "evt-chat-expired",
                json!({
                    "remote_id": chat_remote,
                    "title": "Quiet group",
                    "kind": "group",
                    "muted_until": "2020-01-01T00:00:00Z",
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        let (status, body) = server
            .json(get_request(&format!("/api/v1/chats/{chat_id}"), &token))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["muted"], false);
        assert_eq!(body["muted_until"], "2020-01-01T00:00:00Z");
    }

    /// An explicit `PATCH {muted: false}` must clear the network's deadline as
    /// well as the local flag, or the effective mute would win and the button
    /// would bounce back to "Muted".
    #[tokio::test]
    async fn patch_unmute_clears_the_network_mute() {
        let bridge_url = mock_bridge().await;
        let server = TestServer::with_config(|config| {
            config.bridge_url = bridge_url;
        })
        .await;
        let (token, user) = register_plain(&server, "mute2").await;
        let chat_remote = "120363-mute2@g.us";
        let (status, body) = server
            .json(bridge_event(
                &server,
                "chat",
                user.id,
                "evt-chat-muted2",
                json!({
                    "remote_id": chat_remote,
                    "title": "Quiet again",
                    "kind": "group",
                    "muted_until": "2999-01-01T00:00:00Z",
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (_, body) = server.json(get_request("/api/v1/chats", &token)).await;
        let chat_id = body["chats"][0]["id"].as_str().expect("chat id").to_owned();

        let (status, body) = server
            .json(json_request(
                Method::PATCH,
                &format!("/api/v1/chats/{chat_id}"),
                &json!({"muted": false}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["muted"], false);
        assert!(body["muted_until"].is_null());

        // Stored, not just echoed: a fresh read agrees.
        let (status, body) = server
            .json(get_request(&format!("/api/v1/chats/{chat_id}"), &token))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["muted"], false);
        assert!(body["muted_until"].is_null());
    }

    /// Muting from ppipac reaches the network, and a failing bridge call leaves
    /// the local mute in place.
    #[tokio::test]
    async fn patch_mute_pushes_to_the_bridge_and_survives_a_failure() {
        let (bridge_url, captured) = mock_bridge_capturing_mute().await;
        let server = TestServer::with_config(|config| {
            config.bridge_url = bridge_url;
        })
        .await;
        let (token, user) = register_plain(&server, "mute3").await;
        let chat_remote = "120363-mute3@g.us";
        let (status, body) = server
            .json(bridge_event(
                &server,
                "chat",
                user.id,
                "evt-chat-mute3",
                json!({"remote_id": chat_remote, "title": "Office", "kind": "group"}),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (_, body) = server.json(get_request("/api/v1/chats", &token)).await;
        let chat_id = body["chats"][0]["id"].as_str().expect("chat id").to_owned();

        let (status, body) = server
            .json(json_request(
                Method::PATCH,
                &format!("/api/v1/chats/{chat_id}"),
                &json!({"muted": true}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["muted"], true);
        let sent = captured.lock().expect("capture lock").clone();
        assert_eq!(sent.len(), 1, "one mute should reach the bridge");
        assert_eq!(sent[0]["chat_id"], chat_remote);
        assert_eq!(sent[0]["muted"], true);
        // ppipac mutes indefinitely and leaves the duration to the bridge.
        assert!(sent[0].get("seconds").is_none());

        // Bridge gone: the local flag must still be stored.
        drop(server);
        let broken = TestServer::with_config(|config| {
            config.bridge_url = "http://127.0.0.1:1".to_owned();
        })
        .await;
        let (token, user) = register_plain(&broken, "mute4").await;
        let remote = "120363-mute4@g.us";
        let (status, _body) = broken
            .json(bridge_event(
                &broken,
                "chat",
                user.id,
                "evt-chat-mute4",
                json!({"remote_id": remote, "title": "Offline", "kind": "group"}),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        let (_, body) = broken.json(get_request("/api/v1/chats", &token)).await;
        let chat_id = body["chats"][0]["id"].as_str().expect("chat id").to_owned();
        let (status, body) = broken
            .json(json_request(
                Method::PATCH,
                &format!("/api/v1/chats/{chat_id}"),
                &json!({"muted": true}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["muted"], true);
    }

    /// The push gate: a muted chat must reach neither ntfy nor FCM. The
    /// unmuted control proves the harness would have seen a push.
    #[tokio::test]
    async fn muted_chat_suppresses_push() {
        let hits = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let ntfy_url = mock_ntfy(Arc::clone(&hits)).await;
        let server = TestServer::with_config(|config| {
            config.ntfy_url = Some(ntfy_url);
            config.ntfy_topic = Some("ppipac-test".to_owned());
        })
        .await;
        let (token, user) = register_plain(&server, "mute5").await;
        let chat_remote = "120363-mute5@g.us";

        let (status, body) = server
            .json(bridge_event(
                &server,
                "chat",
                user.id,
                "evt-push-chat",
                json!({
                    "remote_id": chat_remote,
                    "title": "Quiet",
                    "kind": "group",
                    "muted_until": "2999-01-01T00:00:00Z",
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (status, _body) = server
            .json(bridge_event(
                &server,
                "message",
                user.id,
                "evt-push-muted",
                json!({
                    "chat": {"remote_id": chat_remote, "title": "Quiet", "kind": "group"},
                    "message": {
                        "remote_id": "remote-muted-1",
                        "sender_remote_id": "bob@s.whatsapp.net",
                        "sender_name": "Bob",
                        "timestamp": "2026-12-02T18:01:00Z",
                        "direction": "incoming",
                        "kind": "text",
                        "text": "should stay silent",
                    }
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        tokio::time::sleep(std::time::Duration::from_millis(400)).await;
        assert_eq!(
            hits.load(std::sync::atomic::Ordering::SeqCst),
            0,
            "a muted chat must not push"
        );

        // Control: the bridge says unmuted, and the same chat now pushes.
        let (status, _body) = server
            .json(bridge_event(
                &server,
                "chat",
                user.id,
                "evt-push-unmuted",
                json!({
                    "remote_id": chat_remote,
                    "title": "Quiet",
                    "kind": "group",
                    "muted_until": null,
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        let (status, _body) = server
            .json(bridge_event(
                &server,
                "message",
                user.id,
                "evt-push-open",
                json!({
                    "chat": {"remote_id": chat_remote, "title": "Quiet", "kind": "group"},
                    "message": {
                        "remote_id": "remote-open-1",
                        "sender_remote_id": "bob@s.whatsapp.net",
                        "sender_name": "Bob",
                        "timestamp": "2026-12-02T18:02:00Z",
                        "direction": "incoming",
                        "kind": "text",
                        "text": "now allowed",
                    }
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        for _ in 0..80 {
            if hits.load(std::sync::atomic::Ordering::SeqCst) > 0 {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(25)).await;
        }
        assert!(
            hits.load(std::sync::atomic::Ordering::SeqCst) > 0,
            "an unmuted chat still pushes"
        );
        // And the ppipac-side flag is untouched by the mute that came from the
        // phone: the chat is still unmuted locally.
        let (_, body) = server.json(get_request("/api/v1/chats", &token)).await;
        assert_eq!(body["chats"][0]["muted"], false);
        assert!(body["chats"][0]["muted_until"].is_null());
    }

    /// The mute gate fails closed: a locked vault cannot read the chat's mute
    /// flag, and a missing notification is safer than leaking a muted message.
    #[tokio::test]
    async fn unreadable_mute_state_suppresses_push() {
        let hits = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let ntfy_url = mock_ntfy(Arc::clone(&hits)).await;
        let server = TestServer::with_config(|config| {
            config.ntfy_url = Some(ntfy_url);
            config.ntfy_topic = Some("ppipac-test".to_owned());
        })
        .await;
        let (token, user, key) = register_encrypted(&server, "mute6").await;
        let dek = crypto::b64_encode(key.as_bytes());
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/unlock",
                &json!({"dek_b64": dek}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat(&storage, "Quiet").await;
        let message = seed_message(&storage, chat.id, "remote-mute6", "must not leak").await;
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/lock",
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        // The vault is locked, so the mute flag is unreadable.
        notify_incoming(
            &server.state,
            &user,
            chat.id,
            &message,
            "Quiet",
            Some("Bob"),
        )
        .await;
        tokio::time::sleep(std::time::Duration::from_millis(400)).await;
        assert_eq!(
            hits.load(std::sync::atomic::Ordering::SeqCst),
            0,
            "an unreadable mute state must suppress the push"
        );

        // Control: after unlock the same chat is readable and unmuted, so it pushes.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/unlock",
                &json!({"dek_b64": dek}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        notify_incoming(
            &server.state,
            &user,
            chat.id,
            &message,
            "Quiet",
            Some("Bob"),
        )
        .await;
        for _ in 0..80 {
            if hits.load(std::sync::atomic::Ordering::SeqCst) > 0 {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(25)).await;
        }
        assert!(
            hits.load(std::sync::atomic::Ordering::SeqCst) > 0,
            "an unmuted chat with readable storage still pushes"
        );
    }

    fn agent_notify_request(body: &Value, token: Option<&str>) -> Request<Body> {
        let mut request = json_request(Method::POST, "/internal/agent/notify", body, None);
        if let Some(token) = token {
            request.headers_mut().insert(
                "x-agent-token",
                HeaderValue::from_str(token).expect("token header"),
            );
        }
        request
    }

    #[tokio::test]
    async fn agent_notify_requires_its_own_token() {
        let server = TestServer::new().await;
        register_plain(&server, "agent1").await;
        let body = json!({"text": "Question?"});

        let (status, _) = server.json(agent_notify_request(&body, None)).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        let (status, _) = server
            .json(agent_notify_request(&body, Some("wrong")))
            .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);
        // The bridge token is a different trust domain.
        let (status, _) = server
            .json(agent_notify_request(
                &body,
                Some(&server.state.config.bridge_token),
            ))
            .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);

        let (status, response) = server
            .json(agent_notify_request(
                &body,
                Some(&server.state.config.agent_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{response}");
        assert_eq!(response["delivered"], true);
    }

    #[tokio::test]
    async fn agent_notify_lands_as_a_clip_pal_dm() {
        let server = TestServer::new().await;
        let (token, _user) = register_plain(&server, "agent2").await;
        let (status, response) = server
            .json(agent_notify_request(
                &json!({"user": "agent2", "text": "Deploy now?"}),
                Some(&server.state.config.agent_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{response}");

        // The human's inbox: one DM titled after clip pal, with the question.
        let (_, chats) = server.json(get_request("/api/v1/chats", &token)).await;
        let chat = chats["chats"]
            .as_array()
            .expect("chats")
            .iter()
            .find(|chat| chat["title"] == "clip pal" && chat["kind"] == "direct")
            .unwrap_or_else(|| panic!("clip pal dm missing from {chats}"));
        assert_eq!(chat["title"], "clip pal");
        let chat_id = chat["id"].as_str().expect("chat id");
        let (_, page) = server
            .json(get_request(
                &format!("/api/v1/chats/{chat_id}/messages"),
                &token,
            ))
            .await;
        let message = &page["messages"][0];
        assert_eq!(message["text"], "Deploy now?");
        assert_eq!(message["sender_name"], "clip pal");
        assert_eq!(message["direction"], "incoming");

        // clip pal's own copy is outgoing, so the DM is not one-sided.
        let assistant = crate::assistant::ensure_user(&server.state)
            .await
            .expect("assistant");
        let storage = server.state.storage_for(&assistant).await.expect("storage");
        let source = storage
            .get_message(
                Uuid::parse_str(response["message_id"].as_str().expect("message id"))
                    .expect("uuid"),
            )
            .await
            .expect("source lookup")
            .expect("source message");
        assert_eq!(source.direction, Direction::Outgoing);
        assert_eq!(source.sender_name.as_deref(), Some("clip pal"));
    }

    #[tokio::test]
    async fn agent_notify_defaults_to_the_only_human_and_rejects_unknown_users() {
        let server = TestServer::new().await;
        register_plain(&server, "agent3").await;
        let token = &server.state.config.agent_token;

        // No `user`: the instance has exactly one human account.
        let (status, response) = server
            .json(agent_notify_request(
                &json!({"text": "no user"}),
                Some(token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{response}");
        // clip pal now exists, but the default is still unambiguous.
        let (status, response) = server
            .json(agent_notify_request(
                &json!({"text": "explicit", "user": "agent3"}),
                Some(token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{response}");

        let (status, _) = server
            .json(agent_notify_request(
                &json!({"text": "hidden", "user": "nobody"}),
                Some(token),
            ))
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        // clip pal is the sender, never a target.
        let (status, _) = server
            .json(agent_notify_request(
                &json!({"text": "loop", "user": "clippal"}),
                Some(token),
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn agent_notify_dedupes_text_and_honours_idempotency_keys() {
        let server = TestServer::new().await;
        register_plain(&server, "agent4").await;
        let token = &server.state.config.agent_token;

        let (status, first) = server
            .json(agent_notify_request(
                &json!({"text": "same text"}),
                Some(token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{first}");
        let (status, second) = server
            .json(agent_notify_request(
                &json!({"text": "same text"}),
                Some(token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{second}");
        assert_eq!(first["message_id"], second["message_id"]);

        let (status, key1) = server
            .json(agent_notify_request(
                &json!({"text": "first", "idempotency_key": "retry-1"}),
                Some(token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{key1}");
        let (status, key2) = server
            .json(agent_notify_request(
                &json!({"text": "second", "idempotency_key": "retry-1"}),
                Some(token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{key2}");
        assert_eq!(key1["message_id"], key2["message_id"]);

        // Only two messages exist: neither the repeated text nor the retried
        // key posted a second copy.
        let user = server
            .state
            .db
            .find_user_by_username("agent4")
            .await
            .expect("user lookup")
            .expect("user");
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chats = storage
            .list_chats_with_last_message_filtered(None, None, false)
            .await
            .expect("chats");
        let dm = chats
            .into_iter()
            .find(|entry| {
                entry
                    .chat
                    .remote_id
                    .as_deref()
                    .is_some_and(|id| id.starts_with("ppipac:dm:"))
            })
            .expect("dm")
            .chat;
        let page = storage
            .list_messages(dm.id, None, 50, false, None)
            .await
            .expect("messages");
        assert_eq!(page.messages.len(), 2);
    }

    #[tokio::test]
    async fn agent_notify_rate_limits_per_target() {
        let server = TestServer::new().await;
        register_plain(&server, "agent5").await;
        let token = &server.state.config.agent_token;

        for index in 0..5 {
            let (status, response) = server
                .json(agent_notify_request(
                    &json!({"text": format!("burst {index}")}),
                    Some(token),
                ))
                .await;
            assert_eq!(status, StatusCode::OK, "{response}");
        }
        let (status, _) = server
            .json(agent_notify_request(
                &json!({"text": "over the burst"}),
                Some(token),
            ))
            .await;
        assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
        // A retry of an already delivered text is answered from the dedupe
        // cache even though the bucket is empty.
        let (status, _) = server
            .json(agent_notify_request(
                &json!({"text": "burst 0"}),
                Some(token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
    }

    #[tokio::test]
    async fn agent_notify_is_refused_when_bound_beyond_loopback() {
        let server = TestServer::with_config(|config| {
            config.bind_addr = "0.0.0.0".to_owned();
        })
        .await;
        register_plain(&server, "agent6").await;
        let (status, _) = server
            .json(agent_notify_request(
                &json!({"text": "not from loopback"}),
                Some(&server.state.config.agent_token),
            ))
            .await;
        assert_eq!(status, StatusCode::FORBIDDEN);
    }

    #[tokio::test]
    async fn agent_notify_wakes_a_locked_vault_and_queues_the_copy() {
        let hits = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let ntfy_url = mock_ntfy(Arc::clone(&hits)).await;
        let server = TestServer::with_config(|config| {
            config.ntfy_url = Some(ntfy_url);
            config.ntfy_topic = Some("ppipac-test".to_owned());
        })
        .await;
        let (_token, user, _key) = register_encrypted(&server, "agent7").await;

        let (status, response) = server
            .json(agent_notify_request(
                &json!({"text": "locked question"}),
                Some(&server.state.config.agent_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{response}");
        assert_eq!(response["delivered"], false);

        for _ in 0..80 {
            if hits.load(std::sync::atomic::Ordering::SeqCst) > 0 {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(25)).await;
        }
        assert_eq!(
            hits.load(std::sync::atomic::Ordering::SeqCst),
            1,
            "a locked vault still wakes the phone once"
        );

        // The copy waits for unlock; it was not written into a locked vault.
        let queued = server.state.local.take(user.id).await;
        assert_eq!(queued.len(), 1);
        assert_eq!(queued[0].text.as_deref(), Some("locked question"));
        for item in queued {
            server.state.local.push(user.id, item).await;
        }
    }

    #[test]
    fn locked_local_notification_names_the_conversation_once() {
        let pending = crate::local::PendingLocal {
            room: "ppipac:dm:00000000-0000-0000-0000-000000000001:00000000-0000-0000-0000-000000000002".to_owned(),
            chat_title: "clip pal".to_owned(),
            source_message_id: Uuid::new_v4(),
            sender_id: Uuid::new_v4(),
            sender_name: "clip pal".to_owned(),
            text: Some("Deploy now?".to_owned()),
            kind: MessageKind::Text,
            timestamp: now(),
        };
        assert_eq!(
            locked_local_notification(&pending),
            ("clip pal".to_owned(), "Deploy now?".to_owned())
        );

        let group = crate::local::PendingLocal {
            chat_title: "ppipac lobby".to_owned(),
            sender_name: "anna".to_owned(),
            ..pending
        };
        assert_eq!(
            locked_local_notification(&group),
            ("ppipac lobby".to_owned(), "anna: Deploy now?".to_owned())
        );
    }

    #[test]
    fn view_once_notifications_and_previews_never_leak_content() {
        let media = MediaRef {
            id: Uuid::nil(),
            kind: MediaKind::Image,
            mime_type: "image/jpeg".to_owned(),
            file_name: Some("secret.jpg".to_owned()),
            size_bytes: 10,
            width: None,
            height: None,
            duration_ms: None,
            thumbnail_available: true,
            expires_at: None,
            view_once: true,
            viewed_at: None,
            revealed_at: None,
            ephemeral: false,
            waveform: None,
            transcription: None,
            transcription_status: None,
        };
        assert_eq!(
            notification_content(
                MessageKind::Image,
                Some("look at this secret"),
                Some(&media)
            ),
            "Tap to view once"
        );
        assert_eq!(
            notification_content(MessageKind::Image, None, Some(&media)),
            "Tap to view once"
        );
        let (title, body) = notification_text(
            "Bob",
            None,
            MessageKind::Image,
            Some("look at this secret"),
            Some(&media),
        );
        assert_eq!(title, "Bob");
        assert_eq!(body, "Tap to view once");

        let message = Message {
            id: Uuid::nil(),
            chat_id: Uuid::nil(),
            sender_id: "bob".to_owned(),
            sender_name: Some("Bob".to_owned()),
            sender_avatar: None,
            direction: Direction::Incoming,
            kind: MessageKind::Image,
            text: Some("look at this secret".to_owned()),
            mentions: Vec::new(),
            media: Some(media),
            timestamp: now(),
            updated_at: now(),
            edited_at: None,
            deleted: false,
            deleted_at: None,
            deleted_reason: None,
            revealed_at: None,
            starred: false,
            view_once: true,
            viewed_at: None,
            reply_to: None,
            reactions: Vec::new(),
            status: DeliveryStatus::Delivered,
            reads: Vec::new(),
            raw_metadata: None,
            poll: None,
            thread_id: None,
            source: Source::Whatsapp,
            account_id: None,
        };
        assert_eq!(
            message_preview(&message).as_deref(),
            Some("View-once photo")
        );
    }

    #[tokio::test]
    async fn media_upload_and_download_in_plain_and_encrypted_modes() {
        let bytes = tiny_png();

        let plain = TestServer::new().await;
        let (token, _user) = register_plain(&plain, "dave").await;
        let (status, body) = plain
            .json(upload_request("/api/v1/media", &token, &bytes, false))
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
            .json(upload_request("/api/v1/media", &token, &bytes, false))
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
        // Keep a valid PNG signature so the magic-byte check accepts the image.
        let mut bytes = tiny_png();
        bytes.resize(3 * 1024 * 1024, 0x5a);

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
        let content = tiny_png();

        let (status, body) = server
            .json(upload_request("/api/v1/media", &token, &content, true))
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
                source: Source::Whatsapp,
                account_id: None,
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
                sender_avatar: None,
                direction: Direction::Incoming,
                kind: MessageKind::Image,
                text: None,
                media_id: Some(Uuid::parse_str(&media_id).expect("media uuid")),
                timestamp: now(),
                view_once: true,
                reply_to: None,
                status: DeliveryStatus::Delivered,
                raw_metadata: None,
                poll: None,
                thread_id: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("message");

        let uri = format!("/api/v1/media/{media_id}");

        // Before the tap commits, neither the full file nor the archive reveal
        // is served: the chat bubble only has a placeholder, and there is no
        // archived copy to reveal yet.
        let (status, body) = server.json(get_request(&uri, &token)).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
        let (status, body) = server
            .json(get_request(&format!("{uri}?reveal=1"), &token))
            .await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");

        // `open=1` is the single deliberate view.
        let (status, _headers, downloaded) = server
            .raw(get_request(&format!("{uri}?open=1"), &token))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(downloaded, content);

        // The open recorded the view on both the message and its media row.
        let stored = storage
            .get_media(Uuid::parse_str(&media_id).expect("media uuid"))
            .await
            .expect("media")
            .expect("row");
        assert!(stored.viewed_at.is_some());
        let stored_message = storage
            .get_message(message.id)
            .await
            .expect("message query")
            .expect("message");
        assert!(stored_message.viewed_at.is_some());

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
    async fn an_unopened_view_once_message_has_no_preview_until_the_tap() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "gina").await;
        let content = tiny_png();

        let (status, body) = server
            .json(upload_request("/api/v1/media", &token, &content, true))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        assert_eq!(body["media"]["thumbnail_available"], true);
        let media_id = body["media"]["id"].as_str().expect("media id").to_owned();

        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat(&storage, "Preview").await;
        storage
            .insert_message(NewMessage {
                id: None,
                chat_id: chat.id,
                remote_id: Some("incoming-view-once-preview".to_owned()),
                sender_id: Some("bob".to_owned()),
                sender_name: Some("Bob".to_owned()),
                sender_avatar: None,
                direction: Direction::Incoming,
                kind: MessageKind::Image,
                text: None,
                media_id: Some(Uuid::parse_str(&media_id).expect("media uuid")),
                timestamp: now(),
                view_once: true,
                reply_to: None,
                status: DeliveryStatus::Delivered,
                raw_metadata: None,
                poll: None,
                thread_id: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("message");

        let thumbnail_uri = format!("/api/v1/media/{media_id}/thumbnail");
        let full_uri = format!("/api/v1/media/{media_id}");

        // Unopened: not even the bounded thumbnail is served ahead of the tap.
        let (status, body) = server.json(get_request(&thumbnail_uri, &token)).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");

        // Unopened: the full file stays behind the commit.
        let (status, body) = server.json(get_request(&full_uri, &token)).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");

        let storage = server.state.storage_for(&user).await.expect("storage");
        assert!(storage
            .get_media(Uuid::parse_str(&media_id).expect("uuid"))
            .await
            .expect("media")
            .expect("row")
            .viewed_at
            .is_none());

        // After the tap the full file is the archived copy (the default
        // keep_view_once preference is on): the thumbnail is readable again
        // and the bytes need the explicit reveal.
        let (status, _headers, downloaded) = server
            .raw(get_request(&format!("{full_uri}?open=1"), &token))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(downloaded, content);

        let (status, headers, thumbnail) = server.raw(get_request(&thumbnail_uri, &token)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(headers[CONTENT_TYPE], "image/jpeg");
        assert!(thumbnail.starts_with(&[0xff, 0xd8, 0xff]));
        assert_ne!(thumbnail, content);
        let (status, body) = server.json(get_request(&full_uri, &token)).await;
        assert_eq!(status, StatusCode::GONE, "{body}");
        let (status, _headers, revealed) = server
            .raw(get_request(&format!("{full_uri}?reveal=1"), &token))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(revealed, content);
    }

    #[tokio::test]
    async fn view_once_bytes_are_deleted_after_the_view_when_keep_is_off() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "henry").await;
        let content = tiny_png();

        let (status, body) = server
            .json(upload_request("/api/v1/media", &token, &content, true))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let media_id =
            Uuid::parse_str(body["media"]["id"].as_str().expect("media id")).expect("uuid");

        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat(&storage, "No archive").await;
        storage
            .insert_message(NewMessage {
                id: None,
                chat_id: chat.id,
                remote_id: Some("incoming-view-once-delete".to_owned()),
                sender_id: Some("bob".to_owned()),
                sender_name: Some("Bob".to_owned()),
                sender_avatar: None,
                direction: Direction::Incoming,
                kind: MessageKind::Image,
                text: None,
                media_id: Some(media_id),
                timestamp: now(),
                view_once: true,
                reply_to: None,
                status: DeliveryStatus::Delivered,
                raw_metadata: None,
                poll: None,
                thread_id: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("message");

        let (status, body) = server
            .json(json_request(
                Method::PATCH,
                "/api/v1/preferences",
                &json!({"archive.keep_view_once": false}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["archive.keep_view_once"], false);

        let uri = format!("/api/v1/media/{media_id}");
        let (status, _headers, downloaded) = server
            .raw(get_request(&format!("{uri}?open=1"), &token))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(downloaded, content);

        // The bytes and thumbnail are gone from disk, and the archive reveal
        // is refused because the account asked not to keep them.
        assert!(!storage.media_file_exists(media_id));
        let (status, body) = server.json(get_request(&uri, &token)).await;
        assert_eq!(status, StatusCode::GONE, "{body}");
        let (status, body) = server
            .json(get_request(&format!("{uri}?reveal=1"), &token))
            .await;
        assert_eq!(status, StatusCode::GONE, "{body}");
        let (status, _headers, _body) = server
            .raw(get_request(&format!("{uri}/thumbnail"), &token))
            .await;
        assert_eq!(status, StatusCode::GONE);

        let stored = storage
            .get_media(media_id)
            .await
            .expect("media query")
            .expect("row");
        assert!(stored.viewed_at.is_some());
        assert!(!stored.thumbnail_available);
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
    async fn legacy_pairing_code_event_is_broadcast() {
        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "walt").await;
        let mut rx = server.state.ws.subscribe();

        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/internal/bridge/events",
                &json!({
                    "type": "pairing_code",
                    "user_id": user.id,
                    "event_id": "evt-pair-1",
                    "timestamp": "2026-12-02T18:00:00Z",
                    "data": {
                        "code": "ABCD1234",
                        "phone_number": "+420777123456",
                        "expires_at": "2026-12-02T18:04:00Z",
                    },
                }),
                Some(&server.state.config.bridge_token.clone()),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let mut found = false;
        while let Ok(event) = rx.try_recv() {
            let payload: Value = serde_json::from_str(&event.payload).expect("json");
            if payload["type"] == "whatsapp.pairing_code" {
                assert_eq!(payload["data"]["code"], "ABCD1234");
                assert_eq!(payload["data"]["phone_number"], "+420777123456");
                found = true;
            }
        }
        assert!(found, "pairing code was not broadcast");
    }

    #[tokio::test]
    async fn whatsapp_restart_reopens_pairing() {
        let stops = Arc::new(std::sync::Mutex::new(0_usize));
        let counter = Arc::clone(&stops);
        let app = Router::new()
            .route(
                "/sessions/{user}/start",
                post(|| async {
                    Json(json!({
                        "state": "pairing",
                        "connected": false,
                        "phone_number": null,
                        "last_error": null,
                        "updated_at": "2026-12-02T18:00:00Z",
                    }))
                }),
            )
            .route(
                "/sessions/{user}/stop",
                post(move || {
                    let counter = Arc::clone(&counter);
                    async move {
                        *counter.lock().expect("stop counter") += 1;
                        StatusCode::OK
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
        let server = TestServer::with_config(|config| {
            config.bridge_url = format!("http://{addr}");
        })
        .await;
        let (token, _user) = register_plain(&server, "rita").await;

        // Starting once leaves a socket in pairing.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/whatsapp/session",
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::ACCEPTED, "{body}");
        assert_eq!(*stops.lock().expect("stops"), 0);

        // A restart drops it so a fresh QR or code can be issued.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/whatsapp/session",
                &json!({"restart": true}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::ACCEPTED, "{body}");
        assert_eq!(*stops.lock().expect("stops"), 1);

        // A new phone number always restarts.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/whatsapp/session",
                &json!({"phone_number": "420777123456"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::ACCEPTED, "{body}");
        assert_eq!(*stops.lock().expect("stops"), 2);
    }

    #[tokio::test]
    async fn whatsapp_stop_abandons_an_unfinished_pairing() {
        let stops = Arc::new(std::sync::Mutex::new(0_usize));
        let counter = Arc::clone(&stops);
        let app = Router::new()
            .route(
                "/sessions/{user}/start",
                post(|| async {
                    Json(json!({
                        "state": "pairing",
                        "connected": false,
                        "phone_number": null,
                        "last_error": null,
                        "updated_at": "2026-12-02T18:00:00Z",
                    }))
                }),
            )
            .route(
                "/sessions/{user}/stop",
                post(move || {
                    let counter = Arc::clone(&counter);
                    async move {
                        *counter.lock().expect("stop counter") += 1;
                        StatusCode::OK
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
        let server = TestServer::with_config(|config| {
            config.bridge_url = format!("http://{addr}");
        })
        .await;
        let (token, _user) = register_plain(&server, "nora").await;

        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/whatsapp/session",
                &json!({"phone_number": "420777123456"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::ACCEPTED, "{body}");
        // A phone number always restarts first, so a stale socket cannot hold
        // the code; that is the same stop the cancel path uses.
        assert_eq!(*stops.lock().expect("stops"), 1);

        // Abandoning the attempt stops the bridge instead of leaving it in
        // "attempting registration" until the socket dies.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/whatsapp/stop",
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::ACCEPTED, "{body}");
        assert_eq!(body["status"]["state"], "disconnected");
        assert_eq!(body["status"]["connected"], false);
        assert_eq!(*stops.lock().expect("stops"), 2);

        let (status, body) = server
            .json(get_request("/api/v1/whatsapp/status", &token))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["state"], "disconnected");
    }

    #[tokio::test]
    async fn whatsapp_stop_never_unlinks_a_connected_account() {
        let stops = Arc::new(std::sync::Mutex::new(0_usize));
        let counter = Arc::clone(&stops);
        let app = Router::new()
            .route(
                "/sessions/{user}/start",
                post(|| async {
                    Json(json!({
                        "state": "connected",
                        "connected": true,
                        "phone_number": "+420777123456",
                        "last_error": null,
                        "updated_at": "2026-12-02T18:00:00Z",
                    }))
                }),
            )
            .route(
                "/sessions/{user}/stop",
                post(move || {
                    let counter = Arc::clone(&counter);
                    async move {
                        *counter.lock().expect("stop counter") += 1;
                        StatusCode::OK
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
        let server = TestServer::with_config(|config| {
            config.bridge_url = format!("http://{addr}");
        })
        .await;
        let (token, _user) = register_plain(&server, "otto").await;

        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/whatsapp/session",
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::ACCEPTED, "{body}");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/whatsapp/stop",
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["status"]["state"], "connected");
        assert_eq!(*stops.lock().expect("stops"), 0);
    }

    #[tokio::test]
    async fn connection_event_forwards_the_pairing_error_code() {
        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "paula").await;
        let mut rx = server.state.ws.subscribe();

        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/internal/bridge/events",
                &json!({
                    "type": "connection",
                    "user_id": user.id,
                    "event_id": "evt-pair-fail-1",
                    "timestamp": "2026-12-14T10:37:53Z",
                    "data": {
                        "state": "error",
                        "last_error": "WhatsApp dropped this attempt before the code was confirmed.",
                        "last_error_code": "pairing_expired",
                    },
                }),
                Some(&server.state.config.bridge_token.clone()),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let mut found = false;
        while let Ok(event) = rx.try_recv() {
            let payload: Value = serde_json::from_str(&event.payload).expect("json");
            if payload["type"] == "whatsapp.status" {
                assert_eq!(payload["data"]["last_error_code"], "pairing_expired");
                found = true;
            }
        }
        assert!(found, "status event was not broadcast");
    }

    #[tokio::test]
    async fn whatsapp_start_forwards_a_normalized_phone_number() {
        let (bridge_url, captured) = mock_bridge_capturing_start().await;
        let server = TestServer::with_config(|config| {
            config.bridge_url = bridge_url;
        })
        .await;
        let (token, _user) = register_plain(&server, "phil").await;

        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/whatsapp/session",
                &json!({"phone_number": "+420 777 123 456"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::ACCEPTED, "{body}");
        let request = captured
            .lock()
            .expect("capture lock")
            .clone()
            .expect("start request");
        assert_eq!(request["phone_number"], "420777123456");

        // Too short to be an international number: reject before the bridge.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/whatsapp/session",
                &json!({"phone_number": "123"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
        assert_eq!(body["error"]["code"], "bad_request");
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
    async fn lobby_messages_reach_every_account() {
        let server = TestServer::with_config(|config| config.max_users = 3).await;
        let (alice_token, _alice) = register_plain(&server, "alice").await;
        let (_bob_token, bob) = register_plain(&server, "bob").await;

        let (status, body) = server
            .json(get_request("/api/v1/bootstrap", &alice_token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let lobby = body["chats"]
            .as_array()
            .expect("chats")
            .iter()
            .find(|entry| entry["chat"]["title"] == "ppipac lobby")
            .expect("lobby chat");
        assert_eq!(lobby["chat"]["source"], "local");
        let chat_id: Uuid = serde_json::from_value(lobby["chat"]["id"].clone()).expect("chat id");

        let (status, sent) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{chat_id}/messages"),
                &json!({"text": "hello lobby"}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{sent}");

        let bob_storage = server.state.storage_for(&bob).await.expect("bob storage");
        let chats = bob_storage
            .list_chats_with_last_message()
            .await
            .expect("bob chats");
        let lobby = chats
            .iter()
            .find(|entry| entry.chat.title == "ppipac lobby")
            .expect("bob lobby");
        assert_eq!(lobby.chat.source, crate::models::Source::Local);
        let page = bob_storage
            .list_messages(lobby.chat.id, None, 10, false, None)
            .await
            .expect("bob messages");
        let messages = page.messages;
        assert_eq!(messages.len(), 1, "bob gets exactly one copy: {messages:?}");
        assert_eq!(messages[0].text.as_deref(), Some("hello lobby"));
        assert_eq!(messages[0].direction, crate::models::Direction::Incoming);
        assert_eq!(messages[0].sender_id, _alice.id.to_string());
        assert_eq!(messages[0].source, crate::models::Source::Local);

        // The sender must not get a second copy of their own message.
        let alice_storage = server
            .state
            .storage_for(&_alice)
            .await
            .expect("alice storage");
        let page = alice_storage
            .list_messages(chat_id, None, 10, false, None)
            .await
            .expect("alice messages");
        assert_eq!(page.messages.len(), 1);
        assert_eq!(page.messages[0].source, crate::models::Source::Local);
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
    async fn bootstrap_cursor_precedes_the_snapshot_for_messages_written_during_it() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "cursor-order").await;
        let storage = server.state.storage_for(&user).await.expect("storage");

        // The snapshot is an N+1 (one last-message query per chat) and reads
        // chats newest-first. The racing chats are seeded last, so their last
        // message is read early and the concurrent writes land in the middle of
        // the handler — exactly the window a late cursor loses.
        for index in 0..300 {
            let filler = seed_chat(&storage, &format!("Filler {index}")).await;
            seed_message(&storage, filler.id, &format!("filler-{index}"), "old").await;
        }
        let mut racing = Vec::new();
        for index in 0..120 {
            let chat = seed_chat(&storage, &format!("Racing {index}")).await;
            seed_message(&storage, chat.id, &format!("before-{index}"), "before").await;
            racing.push(chat.id);
        }

        let writer = async {
            // Let the handler take its cursor and start the snapshot first.
            tokio::time::sleep(std::time::Duration::from_millis(1)).await;
            let mut ids = Vec::new();
            for (index, chat_id) in racing.iter().enumerate() {
                // One new newest message per chat: it must be either in the
                // snapshot (that chat read after the write) or in the delta.
                let message = seed_message(
                    &storage,
                    *chat_id,
                    &format!("race-{index}"),
                    &format!("written during bootstrap {index}"),
                )
                .await;
                ids.push(message.id);
                tokio::task::yield_now().await;
            }
            ids
        };
        let (response, inserted) = tokio::join!(
            server.json(get_request("/api/v1/bootstrap", &token)),
            writer
        );
        let (status, body) = response;
        assert_eq!(status, StatusCode::OK, "{body}");
        let cursor = body["cursor"].as_str().expect("cursor").to_owned();
        let snapshot: Vec<Uuid> = body["chats"]
            .as_array()
            .expect("chats")
            .iter()
            .filter_map(|entry| entry["last_message"]["id"].as_str())
            .filter_map(|id| Uuid::parse_str(id).ok())
            .collect();

        let (status, body) = server
            .json(get_request(&format!("/api/v1/sync?since={cursor}"), &token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let synced: Vec<Uuid> = body["messages"]
            .as_array()
            .expect("messages")
            .iter()
            .filter_map(|message| message["id"].as_str())
            .filter_map(|id| Uuid::parse_str(id).ok())
            .collect();

        // Every racing message is its chat's newest, so it is either in the
        // snapshot or inside the delta that starts at the cursor. Before the fix
        // the cursor was taken after the snapshot query, so a message written
        // during this window was older than the cursor and in neither — it never
        // came back until the app relaunched.
        for id in &inserted {
            assert!(
                snapshot.contains(id) || synced.contains(id),
                "message {id} fell between the snapshot and the delta"
            );
        }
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
    async fn bridge_media_retry_attaches_to_the_existing_message() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "rosa").await;
        let chat_remote = "120363-attach@g.us";

        let (status, body) = server
            .json(bridge_event(
                &server,
                "chat",
                user.id,
                "evt-attach-chat",
                json!({"remote_id": chat_remote, "title": "Attach", "kind": "group"}),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (status, body) = server
            .json(upload_request("/api/v1/media", &token, &tiny_png(), false))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let media_id = body["media"]["id"].as_str().expect("media id").to_owned();
        let media_value = body["media"].clone();
        let (status, body) = server
            .json(bridge_event(
                &server,
                "message",
                user.id,
                "evt-attach-message",
                json!({
                    "chat": {"remote_id": chat_remote, "title": "Attach", "kind": "group"},
                    "message": {
                        "remote_id": "remote-attach-1",
                        "sender_remote_id": "bob@s.whatsapp.net",
                        "sender_name": "Bob",
                        "timestamp": "2026-12-02T18:01:00Z",
                        "direction": "incoming",
                        "kind": "image",
                    }
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (status, body) = server.json(get_request("/api/v1/chats", &token)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let chat_id = body["chats"][0]["id"].as_str().expect("chat id").to_owned();
        let messages_uri = format!("/api/v1/chats/{chat_id}/messages");

        let (status, body) = server.json(get_request(&messages_uri, &token)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let messages = body["messages"].as_array().expect("messages");
        assert_eq!(messages.len(), 1);
        assert!(messages[0]["media"].is_null());

        let (status, body) = server
            .json(bridge_event(
                &server,
                "message_media",
                user.id,
                "evt-attach-media",
                json!({
                    "chat_remote_id": chat_remote,
                    "message_remote_id": "remote-attach-1",
                    "media_id": media_id,
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (status, body) = server.json(get_request(&messages_uri, &token)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let messages = body["messages"].as_array().expect("messages");
        assert_eq!(messages[0]["media"]["id"], media_id);

        // A later replay that already carries the media upgrades an existing
        // row instead of being dropped as a duplicate.
        let (status, body) = server
            .json(bridge_event(
                &server,
                "message",
                user.id,
                "evt-history-first",
                json!({
                    "chat": {"remote_id": chat_remote, "title": "Attach", "kind": "group"},
                    "message": {
                        "remote_id": "remote-history-1",
                        "sender_remote_id": "bob@s.whatsapp.net",
                        "sender_name": "Bob",
                        "timestamp": "2026-12-02T18:02:00Z",
                        "direction": "incoming",
                        "kind": "image",
                    }
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (status, body) = server
            .json(bridge_event(
                &server,
                "message",
                user.id,
                "evt-history-media",
                json!({
                    "chat": {"remote_id": chat_remote, "title": "Attach", "kind": "group"},
                    "message": {
                        "remote_id": "remote-history-1",
                        "sender_remote_id": "bob@s.whatsapp.net",
                        "sender_name": "Bob",
                        "timestamp": "2026-12-02T18:02:00Z",
                        "direction": "incoming",
                        "kind": "image",
                        "media": media_value,
                    }
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (status, body) = server.json(get_request(&messages_uri, &token)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let messages = body["messages"].as_array().expect("messages");
        assert_eq!(messages.len(), 2);
        assert!(
            messages
                .iter()
                .all(|message| message["media"]["id"] == media_id),
            "{body}"
        );
    }

    #[test]
    fn mention_names_become_network_tokens_only_at_a_word_boundary() {
        let participants = vec![ChatParticipant {
            id: "420@s.whatsapp.net".to_owned(),
            name: Some("Anna".to_owned()),
            phone_number: None,
            admin: None,
        }];
        let (text, mentioned) = apply_mentions(
            Some("hi @Anna and @4201"),
            &participants,
            &["420@s.whatsapp.net".to_owned()],
        );
        assert_eq!(text.as_deref(), Some("hi @420 and @4201"));
        assert_eq!(mentioned, vec!["420@s.whatsapp.net".to_owned()]);

        // A non-member is never turned into a mention, even with a matching @name.
        let (text, mentioned) = apply_mentions(
            Some("hi @Anna"),
            &participants,
            &["999@s.whatsapp.net".to_owned()],
        );
        assert_eq!(text.as_deref(), Some("hi @Anna"));
        assert!(mentioned.is_empty());
    }

    #[tokio::test]
    async fn direct_room_participants_list_both_accounts_and_accept_mentions() {
        let server = TestServer::with_config(|config| config.max_users = 3).await;
        let (alice_token, alice) = register_plain(&server, "alice").await;
        let (bob_token, bob) = register_plain(&server, "bob").await;
        let (_carol_token, _carol) = register_plain(&server, "carol").await;

        let (status, chat) = server
            .json(json_request(
                Method::POST,
                "/api/v1/chats/direct",
                &json!({"username": "bob"}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{chat}");
        let chat_id = chat["id"].as_str().expect("chat id").to_owned();

        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{chat_id}/participants"),
                &alice_token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let participants = body["participants"].as_array().expect("participants");
        assert_eq!(participants.len(), 2, "{body}");
        let mut expected_ids = [alice.id.to_string(), bob.id.to_string()];
        expected_ids.sort();
        let ids: Vec<&str> = participants
            .iter()
            .map(|entry| entry["id"].as_str().expect("id"))
            .collect();
        assert_eq!(
            ids,
            expected_ids.iter().map(String::as_str).collect::<Vec<_>>(),
            "{body}"
        );
        let names: Vec<&str> = participants
            .iter()
            .map(|entry| entry["name"].as_str().expect("name"))
            .collect();
        assert!(names.contains(&"alice") && names.contains(&"bob"), "{body}");
        assert!(participants
            .iter()
            .all(|entry| entry["phone_number"].is_null() && entry["admin"].is_null()));

        // A valid 1:1 mention passes validation and the message is delivered.
        let (status, sent) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{chat_id}/messages"),
                &json!({"text": "@bob hello", "mentions": [bob.id.to_string()]}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{sent}");
        assert_eq!(sent["text"], "@bob hello");

        let (status, bob_chats) = server.json(get_request("/api/v1/chats", &bob_token)).await;
        assert_eq!(status, StatusCode::OK, "{bob_chats}");
        let bob_chat_id = bob_chats["chats"]
            .as_array()
            .expect("chats")
            .iter()
            .find(|entry| entry["kind"] == "direct")
            .and_then(|entry| entry["id"].as_str())
            .expect("bob direct chat")
            .to_owned();
        let (status, page) = server
            .json(get_request(
                &format!("/api/v1/chats/{bob_chat_id}/messages"),
                &bob_token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{page}");
        assert_eq!(page["messages"][0]["text"], "@bob hello", "{page}");
    }

    #[tokio::test]
    async fn direct_chat_participants_use_contact_and_mentions_reach_bridge() {
        let (bridge_url, captured) = mock_bridge_capturing_send().await;
        let server = TestServer::with_config(|config| {
            config.bridge_url = bridge_url;
        })
        .await;
        let (token, user) = register_plain(&server, "mira").await;
        let peer = "420123456@s.whatsapp.net";

        let (status, body) = server
            .json(bridge_event(
                &server,
                "contacts",
                user.id,
                "evt-direct-contact",
                json!({"contacts": [{
                    "remote_id": peer,
                    "name": "Anna",
                    "phone_number": "+420123456"
                }]}),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (status, body) = server
            .json(bridge_event(
                &server,
                "chat",
                user.id,
                "evt-direct-chat",
                json!({"remote_id": peer, "title": "420123456", "kind": "direct"}),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .get_chat_by_remote_id_scoped(peer, None)
            .await
            .expect("chat lookup")
            .expect("chat");
        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{}/participants", chat.id),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let participants = body["participants"].as_array().expect("participants");
        assert_eq!(participants.len(), 2, "{body}");
        let self_entry = participants
            .iter()
            .find(|entry| entry["id"] == user.id.to_string())
            .expect("self participant");
        assert_eq!(self_entry["name"], "mira");
        assert_eq!(self_entry["admin"], Value::Null);
        let peer_entry = participants
            .iter()
            .find(|entry| entry["id"] == peer)
            .expect("peer participant");
        assert_eq!(peer_entry["name"], "Anna");
        assert_eq!(peer_entry["phone_number"], "+420123456");
        assert_eq!(peer_entry["admin"], Value::Null);

        // Mentioning the peer rewrites the text to the network token and sends
        // the peer id to the bridge.
        let (status, sent) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{}/messages", chat.id),
                &json!({"text": "hi @Anna", "mentions": [peer]}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{sent}");
        let sends = captured.lock().expect("capture lock").clone();
        assert_eq!(sends.len(), 1, "{sends:?}");
        assert_eq!(sends[0]["text"], "hi @420123456");
        assert_eq!(sends[0]["mentions"], json!([peer]));

        // A mention of someone outside this direct chat is ignored.
        let (status, _sent) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{}/messages", chat.id),
                &json!({"text": "hi @Anna", "mentions": ["999@s.whatsapp.net"]}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED);
        let sends = captured.lock().expect("capture lock").clone();
        assert_eq!(sends.len(), 2, "{sends:?}");
        assert_eq!(sends[1]["text"], "hi @Anna");
        assert!(sends[1].get("mentions").is_none(), "{sends:?}");
    }

    #[tokio::test]
    async fn private_reply_opens_or_reuses_a_direct_chat_with_a_group_sender() {
        let (bridge_url, captured) = mock_bridge_capturing_send().await;
        let server = TestServer::with_config(|config| {
            config.bridge_url = bridge_url;
        })
        .await;
        let (token, user) = register_plain(&server, "private-replier").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let group = seed_group_chat(
            &storage,
            "Team",
            "120363-private@g.us",
            Source::Whatsapp,
            None,
        )
        .await;
        storage
            .upsert_contacts(vec![NewContact {
                remote_id: Some("420123@s.whatsapp.net".to_owned()),
                name: Some("Anna".to_owned()),
                phone_number: Some("+420123".to_owned()),
                avatar_url: None,
            }])
            .await
            .expect("contact");
        storage
            .upsert_chat_alias("987654@lid", "420123@s.whatsapp.net", None)
            .await
            .expect("alias");
        let message = seed_group_message(
            &storage,
            group.id,
            "wa-group-private-1",
            Some("987654@lid"),
            Some("Anna Push"),
            Direction::Incoming,
            Source::Whatsapp,
            None,
        )
        .await;

        let (status, chat) = server
            .json(json_request(
                Method::POST,
                "/api/v1/chats/direct/from-message",
                &json!({"message_id": message.id}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{chat}");
        assert_eq!(chat["kind"], "direct");
        assert_eq!(chat["source"], "whatsapp");
        assert_eq!(chat["title"], "Anna");
        let chat_id = Uuid::parse_str(chat["id"].as_str().expect("chat id")).expect("uuid");
        let direct = storage
            .get_chat_by_remote_id_scoped("420123@s.whatsapp.net", None)
            .await
            .expect("lookup")
            .expect("direct chat row");
        assert_eq!(direct.id, chat_id);
        assert_eq!(direct.kind, ChatKind::Direct);
        assert_eq!(direct.title, "Anna");

        // Idempotent: a second call returns the same chat and creates no row.
        let (status, again) = server
            .json(json_request(
                Method::POST,
                "/api/v1/chats/direct/from-message",
                &json!({"message_id": message.id}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{again}");
        assert_eq!(again["id"], chat["id"]);

        // The new chat is in the inbox list.
        let (status, list) = server.json(get_request("/api/v1/chats", &token)).await;
        assert_eq!(status, StatusCode::OK, "{list}");
        assert!(
            list["chats"]
                .as_array()
                .expect("chats")
                .iter()
                .any(|entry| entry["id"] == chat["id"] && entry["kind"] == "direct"),
            "{list}"
        );

        // Sending in the resulting DM reaches the peer JID through the bridge.
        let (status, sent) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{chat_id}/messages"),
                &json!({"text": "hi Anna"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{sent}");
        let sends = captured.lock().expect("capture lock").clone();
        assert_eq!(sends.len(), 1, "{sends:?}");
        assert_eq!(sends[0]["remote_id"], "420123@s.whatsapp.net");
        assert_eq!(sends[0]["text"], "hi Anna");
        assert!(sends[0]["reply_to_remote_id"].is_null(), "{sends:?}");

        // Cross-chat quoting is not supported: the group message id is
        // rejected instead of sending a broken quote into the DM.
        let (status, error) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{chat_id}/messages"),
                &json!({"text": "quoted", "reply_to": message.id}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{error}");
        assert_eq!(error["error"]["message"], "reply_to must belong to the same chat");
        assert_eq!(captured.lock().expect("capture lock").len(), 1);
    }

    #[tokio::test]
    async fn private_reply_reuses_an_existing_lid_chat_through_the_reverse_alias() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "reverse-alias").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let group = seed_group_chat(
            &storage,
            "Team",
            "120363-reverse@g.us",
            Source::Whatsapp,
            None,
        )
        .await;
        let lid_chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("555@lid".to_owned()),
                title: "Existing LID chat".to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("lid chat");
        storage
            .upsert_chat_alias("555@lid", "420555@s.whatsapp.net", None)
            .await
            .expect("alias");
        let message = seed_group_message(
            &storage,
            group.id,
            "wa-group-private-2",
            Some("420555@s.whatsapp.net"),
            Some("Bob"),
            Direction::Incoming,
            Source::Whatsapp,
            None,
        )
        .await;

        let (status, chat) = server
            .json(json_request(
                Method::POST,
                "/api/v1/chats/direct/from-message",
                &json!({"message_id": message.id}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{chat}");
        assert_eq!(chat["id"], lid_chat.id.to_string());
        assert!(
            storage
                .get_chat_by_remote_id_scoped("420555@s.whatsapp.net", None)
                .await
                .expect("lookup")
                .is_none(),
            "no phone-JID duplicate is created"
        );
    }

    #[tokio::test]
    async fn private_reply_uses_a_phone_fallback_without_a_name() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "phone-fallback").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let group = seed_group_chat(
            &storage,
            "Team",
            "120363-phone@g.us",
            Source::Whatsapp,
            None,
        )
        .await;
        let message = seed_group_message(
            &storage,
            group.id,
            "wa-group-private-3",
            Some("420777:12@s.whatsapp.net"),
            None,
            Direction::Incoming,
            Source::Whatsapp,
            None,
        )
        .await;

        let (status, chat) = server
            .json(json_request(
                Method::POST,
                "/api/v1/chats/direct/from-message",
                &json!({"message_id": message.id}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{chat}");
        assert_eq!(chat["kind"], "direct");
        assert_eq!(chat["title"], "+420777");
        assert!(
            storage
                .get_chat_by_remote_id_scoped("420777@s.whatsapp.net", None)
                .await
                .expect("lookup")
                .is_some(),
            "device suffix is stripped from the peer JID"
        );
    }

    #[allow(clippy::too_many_lines)]
    #[tokio::test]
    async fn private_reply_rejects_bad_messages_and_unsupported_sources() {
        let server = TestServer::new().await;
        let (alice_token, alice) = register_plain(&server, "alice-private").await;
        let (bob_token, _bob) = register_plain(&server, "bob-private").await;
        let storage = server.state.storage_for(&alice).await.expect("storage");
        let group = seed_group_chat(
            &storage,
            "Team",
            "120363-reject@g.us",
            Source::Whatsapp,
            None,
        )
        .await;
        let incoming = seed_group_message(
            &storage,
            group.id,
            "wa-reject-1",
            Some("420111@s.whatsapp.net"),
            Some("Carol"),
            Direction::Incoming,
            Source::Whatsapp,
            None,
        )
        .await;

        // Another user's vault has no such message: scope leaks nothing.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/chats/direct/from-message",
                &json!({"message_id": incoming.id}),
                Some(&bob_token),
            ))
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{body}");

        // Unknown message id.
        let (status, _body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/chats/direct/from-message",
                &json!({"message_id": Uuid::new_v4()}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        // Outgoing group message: there is no other member to open a DM with.
        let outgoing = seed_group_message(
            &storage,
            group.id,
            "wa-reject-2",
            Some(&alice.id.to_string()),
            Some("alice-private"),
            Direction::Outgoing,
            Source::Whatsapp,
            None,
        )
        .await;
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/chats/direct/from-message",
                &json!({"message_id": outgoing.id}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
        assert_eq!(body["error"]["code"], "bad_request");

        // Deleted message.
        let deleted = seed_group_message(
            &storage,
            group.id,
            "wa-reject-3",
            Some("420111@s.whatsapp.net"),
            Some("Carol"),
            Direction::Incoming,
            Source::Whatsapp,
            None,
        )
        .await;
        storage
            .mark_deleted(deleted.id, Some("removed"))
            .await
            .expect("delete");
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/chats/direct/from-message",
                &json!({"message_id": deleted.id}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
        assert!(body["error"]["message"]
            .as_str()
            .is_some_and(|message| message.contains("deleted")));

        // Message from a direct chat.
        let direct = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("420222@s.whatsapp.net".to_owned()),
                title: "DM".to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("direct");
        let direct_message = seed_group_message(
            &storage,
            direct.id,
            "wa-reject-4",
            Some("420222@s.whatsapp.net"),
            Some("Dan"),
            Direction::Incoming,
            Source::Whatsapp,
            None,
        )
        .await;
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/chats/direct/from-message",
                &json!({"message_id": direct_message.id}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
        assert!(body["error"]["message"]
            .as_str()
            .is_some_and(|message| message.contains("group")));

        // Message from a channel-like chat.
        let channel_chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("120363-channel@g.us".to_owned()),
                title: "Channel".to_owned(),
                kind: ChatKind::Channel,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("channel");
        let channel_message = seed_group_message(
            &storage,
            channel_chat.id,
            "wa-reject-5",
            Some("420333@s.whatsapp.net"),
            Some("Eve"),
            Direction::Incoming,
            Source::Whatsapp,
            None,
        )
        .await;
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/chats/direct/from-message",
                &json!({"message_id": channel_message.id}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");

        // Unresolvable sender (an old bridge stored the group JID as sender).
        let bad_sender = seed_group_message(
            &storage,
            group.id,
            "wa-reject-6",
            Some("120363-reject@g.us"),
            Some("Unknown member"),
            Direction::Incoming,
            Source::Whatsapp,
            None,
        )
        .await;
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/chats/direct/from-message",
                &json!({"message_id": bad_sender.id}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
        assert_eq!(body["error"]["code"], "cannot_open_direct");

        // Unsupported source (Telegram does not advertise private_reply).
        let telegram = seed_group_chat(
            &storage,
            "Telegram team",
            "-100123",
            Source::Telegram,
            None,
        )
        .await;
        let telegram_message = seed_group_message(
            &storage,
            telegram.id,
            "tg-reject-1",
            Some("12345"),
            Some("Tanya"),
            Direction::Incoming,
            Source::Telegram,
            None,
        )
        .await;
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/chats/direct/from-message",
                &json!({"message_id": telegram_message.id}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::CONFLICT, "{body}");
        assert_eq!(body["error"]["code"], "unsupported_capability");

        // A WhatsApp account that explicitly reports private_reply:false.
        let account = make_account(
            &server,
            alice.id,
            Source::Whatsapp,
            Capabilities {
                private_reply: false,
                ..Source::Whatsapp.capabilities()
            },
        )
        .await;
        let disabled_group = seed_group_chat(
            &storage,
            "Disabled private reply",
            "120363-disabled@g.us",
            Source::Whatsapp,
            Some(account.id),
        )
        .await;
        let disabled_message = seed_group_message(
            &storage,
            disabled_group.id,
            "wa-reject-7",
            Some("420444@s.whatsapp.net"),
            Some("Frank"),
            Direction::Incoming,
            Source::Whatsapp,
            Some(account.id),
        )
        .await;
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/chats/direct/from-message",
                &json!({"message_id": disabled_message.id}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::CONFLICT, "{body}");
        assert_eq!(body["error"]["code"], "unsupported_capability");
    }

    #[tokio::test]
    async fn group_metadata_fills_participants_and_localizes_mentions() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "nora").await;
        let chat_remote = "120363-mentions@g.us";

        let (status, body) = server
            .json(bridge_event(
                &server,
                "chat",
                user.id,
                "evt-mentions-chat",
                json!({"remote_id": chat_remote, "title": "Team", "kind": "group"}),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (status, body) = server
            .json(bridge_event(
                &server,
                "group",
                user.id,
                "evt-mentions-group",
                json!({
                    "remote_id": chat_remote,
                    "subject": "Team",
                    "participants": [
                        {"remote_id": "420@s.whatsapp.net", "name": "Anna", "admin": null},
                        {"remote_id": "421@s.whatsapp.net", "name": "Ben",
                         "phone_number": "+1555000421", "admin": "admin"}
                    ]
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .get_chat_by_remote_id_scoped(chat_remote, None)
            .await
            .expect("chat lookup")
            .expect("chat");
        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{}/participants", chat.id),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let participants = body["participants"].as_array().expect("participants");
        assert_eq!(participants.len(), 2, "{body}");
        assert_eq!(participants[0]["name"], "Anna");
        assert_eq!(participants[1]["name"], "Ben");

        let (status, body) = server
            .json(bridge_event(
                &server,
                "message",
                user.id,
                "evt-mentions-message",
                json!({
                    "chat": {"remote_id": chat_remote, "title": "Team", "kind": "group"},
                    "message": {
                        "remote_id": "remote-mention-1",
                        "sender_remote_id": "420@s.whatsapp.net",
                        "sender_name": "Anna",
                        "timestamp": "2026-12-02T18:05:00Z",
                        "direction": "incoming",
                        "kind": "text",
                        "text": "@420 and @421 look at this"
                    }
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{}/messages", chat.id),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let messages = body["messages"].as_array().expect("messages");
        let message = messages.first().expect("message");
        assert_eq!(message["text"], "@Anna and @Ben look at this", "{body}");
        assert_eq!(
            message["mentions"],
            json!([
                {"token": "420", "name": "Anna"},
                {"token": "421", "name": "Ben"}
            ]),
            "{body}"
        );
    }

    /// LID-only group metadata carries no names, but the people who wrote in
    /// the chat do. A mention must resolve from that, and persist the name so
    /// the message renders in a clueless client too.
    #[tokio::test]
    async fn mention_resolves_from_sender_names_and_persists_them() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "nela").await;
        let chat_remote = "120363-lid-mentions@g.us";

        let (status, body) = server
            .json(bridge_event(
                &server,
                "chat",
                user.id,
                "evt-lid-chat",
                json!({"remote_id": chat_remote, "title": "Team", "kind": "group"}),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        // WhatsApp sent group metadata without names.
        let (status, body) = server
            .json(bridge_event(
                &server,
                "group",
                user.id,
                "evt-lid-group",
                json!({
                    "remote_id": chat_remote,
                    "subject": "Team",
                    "participants": [
                        {"remote_id": "125413296730353@lid", "name": null, "admin": null},
                        {"remote_id": "999999999999999@lid", "name": null, "admin": null}
                    ]
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        // Jakub speaks, which is where his name comes from.
        let (status, body) = server
            .json(bridge_event(
                &server,
                "message",
                user.id,
                "evt-lid-hello",
                json!({
                    "chat": {"remote_id": chat_remote, "title": "Team", "kind": "group"},
                    "message": {
                        "remote_id": "remote-lid-0",
                        "sender_remote_id": "125413296730353@lid",
                        "sender_name": "Jakub Sixta",
                        "timestamp": "2026-12-02T18:04:00Z",
                        "direction": "incoming",
                        "kind": "text",
                        "text": "ahoj"
                    }
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        // Damian mentions Jakub; nobody has a name for the second LID.
        let (status, body) = server
            .json(bridge_event(
                &server,
                "message",
                user.id,
                "evt-lid-mention",
                json!({
                    "chat": {"remote_id": chat_remote, "title": "Team", "kind": "group"},
                    "message": {
                        "remote_id": "remote-lid-1",
                        "sender_remote_id": "111111111111111@lid",
                        "sender_name": "Damian Losos",
                        "timestamp": "2026-12-02T18:05:00Z",
                        "direction": "incoming",
                        "kind": "text",
                        "text": "@125413296730353 ty des taky ight @999999999999999"
                    }
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .get_chat_by_remote_id_scoped(chat_remote, None)
            .await
            .expect("chat lookup")
            .expect("chat");
        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{}/messages", chat.id),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let messages = body["messages"].as_array().expect("messages");
        let mention = messages
            .iter()
            .find(|message| {
                message["text"]
                    .as_str()
                    .is_some_and(|text| text.starts_with('@'))
            })
            .expect("mention message");
        assert_eq!(
            mention["text"], "@Jakub Sixta ty des taky ight @999999999999999",
            "{body}"
        );
        assert_eq!(
            mention["mentions"],
            json!([{"token": "125413296730353", "name": "Jakub Sixta"}]),
            "{body}"
        );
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

        let (status, body) = server
            .json(upload_request_mime(
                "/api/v1/media",
                &token,
                b"%PDF-1.4 not an image",
                "application/pdf",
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

        // SVG is active content, so it is not accepted as an image upload.
        let (status, body) = server
            .json(upload_request_mime(
                "/api/v1/media",
                &token,
                b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>",
                "image/svg+xml",
                false,
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    }

    #[tokio::test]
    async fn internal_media_upload_accepts_document_mime_types() {
        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "archivist").await;
        let bridge_token = server.state.config.bridge_token.clone();
        let mime = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

        let (status, body) = server
            .json(upload_form(
                &format!("/internal/users/{}/media", user.id),
                &bridge_token,
                b"PK\x03\x04 not really a docx",
                mime,
                Some("document"),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        assert_eq!(body["media"]["kind"], "document");
        assert_eq!(body["media"]["mime_type"], mime);
    }

    #[tokio::test]
    async fn internal_media_upload_is_not_capped_at_five_mib() {
        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "bigsender").await;
        let bridge_token = server.state.config.bridge_token.clone();
        // The old internal limit was 5 MiB for the whole multipart body, which
        // silently dropped every WhatsApp document above it.
        let bytes = vec![7u8; 5 * 1024 * 1024 + 64 * 1024];

        let (status, body) = server
            .json(upload_form(
                &format!("/internal/users/{}/media", user.id),
                &bridge_token,
                &bytes,
                "application/zip",
                Some("document"),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        assert_eq!(body["media"]["size_bytes"], bytes.len());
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

    /* ----------------------------------------------------------------- */
    /* Beta foundation: sources, accounts, scoped bridge, caps, polls    */
    /* ----------------------------------------------------------------- */

    fn account_event_request(
        kind: &str,
        user_id: Uuid,
        account_id: Uuid,
        source: Source,
        event_id: &str,
        data: Value,
        token: &str,
    ) -> Request<Body> {
        json_request(
            Method::POST,
            "/internal/bridge/events",
            &json!({
                "type": kind,
                "user_id": user_id,
                "account_id": account_id,
                "source": source.as_str(),
                "event_id": event_id,
                "timestamp": "2026-12-02T18:00:00Z",
                "data": data,
            }),
            Some(token),
        )
    }

    async fn make_account(
        server: &TestServer,
        user_id: Uuid,
        source: Source,
        capabilities: Capabilities,
    ) -> crate::models::BridgeAccount {
        server
            .state
            .db
            .create_bridge_account(
                user_id,
                source,
                source.label(),
                None,
                crate::models::AccountStatus::Connected,
                capabilities,
                None,
            )
            .await
            .expect("account")
    }

    #[tokio::test]
    async fn sources_lists_all_seven_with_capabilities_and_requires_auth() {
        let server = TestServer::new().await;

        let unauth = Request::builder()
            .method(Method::GET)
            .uri("/api/v1/sources")
            .body(Body::empty())
            .expect("request");
        let (status, _body) = server.json(unauth).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);

        let (token, _user) = register_plain(&server, "sora").await;
        let (status, body) = server.json(get_request("/api/v1/sources", &token)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let sources = body.as_array().expect("sources array");
        assert_eq!(sources.len(), 7, "{body}");
        for id in [
            "whatsapp",
            "telegram",
            "discord",
            "slack",
            "matrix",
            "instagram",
            "facebook",
        ] {
            let entry = sources
                .iter()
                .find(|s| s["id"] == id)
                .unwrap_or_else(|| panic!("missing source {id}"));
            assert!(entry["label"].is_string());
            assert!(entry["capabilities"].is_object(), "{entry}");
            assert!(entry["credential_fields"].is_array(), "{entry}");
            // Never leak anything secret in source metadata.
            assert!(!entry.to_string().contains("token_value"));
        }
    }

    async fn register_encrypted_unlocked(server: &TestServer, username: &str) -> (String, User) {
        let (token, user, key) = register_encrypted(server, username).await;
        let (status, _body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/unlock",
                &json!({"dek_b64": crypto::b64_encode(key.as_bytes())}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        (token, user)
    }

    #[tokio::test]
    async fn accounts_contract_create_list_get_patch_start_stop_logout_delete() {
        let server = TestServer::new().await;
        let (token, _user) = register_encrypted_unlocked(&server, "ivy").await;

        // Empty list initially.
        let (status, body) = server.json(get_request("/api/v1/accounts", &token)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["accounts"].as_array().expect("accounts").len(), 0);

        // Create a WhatsApp account (no required credential fields). No bridge
        // sidecar is running in tests; creation still succeeds with error status.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/accounts",
                &json!({"source": "whatsapp", "display_name": "My Phone"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let account = body.clone();
        let id = body["id"].as_str().expect("id").to_owned();
        assert_eq!(body["source"], "whatsapp");
        assert_eq!(body["display_name"], "My Phone");
        assert!(body["capabilities"].is_object());
        assert!(body["created_at"].is_string());
        assert!(body["updated_at"].is_string());
        // Never return credentials.
        assert!(!body.to_string().contains("credentials"));
        let _ = account;

        // Listed.
        let (status, body) = server.json(get_request("/api/v1/accounts", &token)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["accounts"].as_array().expect("accounts").len(), 1);

        // Get.
        let (status, body) = server
            .json(get_request(&format!("/api/v1/accounts/{id}"), &token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["id"], id);

        // Patch display name.
        let (status, body) = server
            .json(json_request(
                Method::PATCH,
                &format!("/api/v1/accounts/{id}"),
                &json!({"display_name": "Renamed"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["display_name"], "Renamed");

        // Patch with empty name rejected.
        let (status, _body) = server
            .json(json_request(
                Method::PATCH,
                &format!("/api/v1/accounts/{id}"),
                &json!({"display_name": "   "}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);

        // Start / stop.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/accounts/{id}/start"),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/accounts/{id}/stop"),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["status"], "disconnected");

        // Logout.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/accounts/{id}/logout"),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert!(body["remote_account_id"].is_null());

        // Delete.
        let (status, body) = server
            .json(json_request(
                Method::DELETE,
                &format!("/api/v1/accounts/{id}"),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["ok"], true);

        // Gone afterwards.
        let (status, _body) = server
            .json(get_request(&format!("/api/v1/accounts/{id}"), &token))
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        let (status, body) = server.json(get_request("/api/v1/accounts", &token)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(body["accounts"].as_array().expect("accounts").len(), 0);

        // Unknown account id -> account_not_found (404).
        let missing = Uuid::new_v4();
        let (status, body) = server
            .json(get_request(&format!("/api/v1/accounts/{missing}"), &token))
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
        assert_eq!(body["error"]["code"], "account_not_found");
    }

    #[tokio::test]
    async fn telegram_user_login_start_verify_persists_session_and_reconnects() {
        let (bridge_url, captured) = mock_account_bridge().await;
        let server = TestServer::with_config(|config| {
            config.bridge_chat_url = bridge_url;
        })
        .await;
        let (token, user) = register_encrypted_unlocked(&server, "nora").await;

        let credentials = json!({
            "mode": "user",
            "phone": "+420123456789",
            "api_id": "12345",
            "api_hash": "abcdef",
        });
        let (status, created) = server
            .json(json_request(
                Method::POST,
                "/api/v1/accounts",
                &json!({"source": "telegram", "credentials": credentials}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{created}");
        assert_eq!(created["status"], "connecting", "{created}");
        let account_id = Uuid::parse_str(created["id"].as_str().expect("id")).expect("uuid");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/accounts/{account_id}/login/start"),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["state"], "code_sent", "{body}");
        {
            let captured = captured.lock().expect("capture");
            let start = captured.start.as_ref().expect("bridge start body");
            assert_eq!(start["credentials"]["api_hash"], "abcdef");
            assert!(start["credentials"].get("session").is_none());
        }

        // Wrong code stays interactive and does not persist anything.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/accounts/{account_id}/login/verify"),
                &json!({"code": "00000"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["state"], "code_invalid", "{body}");

        // Correct code asks for the 2FA password.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/accounts/{account_id}/login/verify"),
                &json!({"code": "12345"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["state"], "password_required", "{body}");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/accounts/{account_id}/login/verify"),
                &json!({"password": "correct horse"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["state"], "connected", "{body}");
        assert_eq!(body["detail"], "Signed in to Telegram");
        assert!(
            body.get("credentials").is_none(),
            "never leak session to the client"
        );

        let storage = server.state.storage_for(&user).await.expect("storage");
        let stored = storage
            .read_account_credentials(account_id, Source::Telegram)
            .expect("stored credentials");
        assert_eq!(stored["session"], "session-key");
        assert_eq!(stored["api_hash"], "abcdef");

        // The server restarted the bridge with the new session, so the account
        // is now connected.
        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/accounts/{account_id}"),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["status"], "connected", "{body}");
        assert_eq!(body["remote_account_id"], "tg-user", "{body}");

        let captured = captured.lock().expect("capture");
        assert_eq!(captured.verify.len(), 3);
        assert_eq!(captured.verify[0]["code"], "00000");
        assert_eq!(captured.verify[1]["code"], "12345");
        assert_eq!(captured.verify[2]["password"], "correct horse");
        assert!(captured.verify.iter().all(|body| {
            body["credentials"]["api_hash"] == "abcdef"
                && body["credentials"].get("session").is_none()
        }));
    }

    #[tokio::test]
    async fn discord_password_login_start_verify_persists_token_and_reconnects() {
        let (bridge_url, captured) = mock_account_bridge().await;
        let server = TestServer::with_config(|config| {
            config.bridge_chat_url = bridge_url;
        })
        .await;
        let (token, user) = register_encrypted_unlocked(&server, "dana").await;

        // Discord's user fields are optional, so the account is created empty
        // and finished through the login callbacks.
        let (status, created) = server
            .json(json_request(
                Method::POST,
                "/api/v1/accounts",
                &json!({"source": "discord", "credentials": {"mode": "user"}}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{created}");
        let account_id = Uuid::parse_str(created["id"].as_str().expect("id")).expect("uuid");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/accounts/{account_id}/login/start"),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["state"], "code_sent", "{body}");
        assert_eq!(body["detail"], "Discord wants your 6-digit 2FA code.");
        assert_eq!(body["method"], "totp", "{body}");
        assert!(body.get("destination").is_none(), "{body}");

        // A wrong code keeps the interactive step open and stores nothing.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/accounts/{account_id}/login/verify"),
                &json!({"code": "000000"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["state"], "code_invalid", "{body}");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/accounts/{account_id}/login/verify"),
                &json!({"code": "123456"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["state"], "connected", "{body}");
        assert_eq!(body["detail"], "Signed in to Discord");
        assert!(
            body.get("credentials").is_none(),
            "never leak the user token to the client"
        );

        let storage = server.state.storage_for(&user).await.expect("storage");
        let stored = storage
            .read_account_credentials(account_id, Source::Discord)
            .expect("stored credentials");
        assert_eq!(stored["mode"], "user");
        assert_eq!(stored["user_token"], "discord-user-token");

        // The account was restarted with the token, so it now reports connected.
        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/accounts/{account_id}"),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["status"], "connected", "{body}");
        assert_eq!(body["remote_account_id"], "discord-user", "{body}");

        let captured = captured.lock().expect("capture");
        assert_eq!(captured.verify.len(), 2);
        assert_eq!(captured.verify[0]["source"], "discord");
        // The restart after the login carries the freshly stored token.
        let start = captured.start.as_ref().expect("bridge start body");
        assert_eq!(start["credentials"]["mode"], "user");
        assert_eq!(start["credentials"]["user_token"], "discord-user-token");
    }

    #[tokio::test]
    async fn discord_login_relays_the_mfa_method_and_masked_destination() {
        let (bridge_url, _captured) = mock_account_bridge().await;
        let server = TestServer::with_config(|config| {
            config.bridge_chat_url = bridge_url;
        })
        .await;
        let (token, _user) = register_encrypted_unlocked(&server, "otto").await;

        let (status, created) = server
            .json(json_request(
                Method::POST,
                "/api/v1/accounts",
                &json!({
                    "source": "discord",
                    "credentials": {
                        "mode": "user",
                        "username": "sms2fa@example.com",
                        "password": "hunter2",
                    },
                }),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{created}");
        let account_id = Uuid::parse_str(created["id"].as_str().expect("id")).expect("uuid");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/accounts/{account_id}/login/start"),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["state"], "code_sent", "{body}");
        assert_eq!(body["method"], "sms", "{body}");
        assert_eq!(body["destination"], "+420 *** 789", "{body}");
    }

    #[tokio::test]
    async fn discord_captcha_challenge_is_relayed_and_not_terminal() {
        let (bridge_url, captured) = mock_account_bridge().await;
        let server = TestServer::with_config(|config| {
            config.bridge_chat_url = bridge_url;
        })
        .await;
        let (token, user) = register_encrypted_unlocked(&server, "cleo").await;

        let (status, created) = server
            .json(json_request(
                Method::POST,
                "/api/v1/accounts",
                &json!({
                    "source": "discord",
                    "credentials": {
                        "mode": "user",
                        "username": "captcha@example.com",
                        "password": "hunter2",
                    },
                }),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{created}");
        let account_id = Uuid::parse_str(created["id"].as_str().expect("id")).expect("uuid");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/accounts/{account_id}/login/start"),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["state"], "captcha_required", "{body}");
        assert_eq!(body["captcha"]["sitekey"], "site-key", "{body}");
        assert_eq!(body["captcha"]["service"], "hcaptcha", "{body}");
        assert_eq!(body["captcha"]["session_id"], "session-id", "{body}");
        assert_eq!(body["captcha"]["rqdata"], "rq-data", "{body}");
        assert_eq!(body["captcha"]["rqtoken"], "rq-token", "{body}");

        // A captcha is answerable, so the account stays `connecting` instead of
        // being marked as a terminal sign-in failure.
        let (status, account) = server
            .json(get_request(
                &format!("/api/v1/accounts/{account_id}"),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{account}");
        assert_eq!(account["status"], "connecting", "{account}");

        // A rejected captcha stays answerable and keeps its specific reason,
        // with Discord's fresh challenge, instead of becoming a terminal error.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/accounts/{account_id}/login/verify"),
                &json!({"captcha": "rejected-captcha"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["state"], "captcha_required", "{body}");
        assert_eq!(
            body["detail"], "Discord rejected that captcha; try again",
            "{body}"
        );
        assert_eq!(body["captcha"]["sitekey"], "site-key-2", "{body}");
        let (status, account) = server
            .json(get_request(
                &format!("/api/v1/accounts/{account_id}"),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{account}");
        assert_eq!(account["status"], "connecting", "{account}");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/accounts/{account_id}/login/verify"),
                &json!({"captcha": "solved-captcha"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["state"], "connected", "{body}");
        assert!(body.get("captcha").is_none(), "solved challenge is dropped");

        let storage = server.state.storage_for(&user).await.expect("storage");
        let stored = storage
            .read_account_credentials(account_id, Source::Discord)
            .expect("stored credentials");
        assert_eq!(stored["user_token"], "discord-captcha-token");

        let captured = captured.lock().expect("capture");
        assert_eq!(captured.verify.len(), 2);
        assert_eq!(captured.verify[0]["captcha"], "rejected-captcha");
        assert_eq!(captured.verify[1]["captcha"], "solved-captcha");
    }

    #[tokio::test]
    async fn instagram_login_error_marks_the_account_error() {
        let (bridge_url, _captured) = mock_account_bridge().await;
        let server = TestServer::with_config(|config| {
            // Instagram is served by the Meta sidecar.
            config.bridge_meta_url = bridge_url;
        })
        .await;
        let (token, _user) = register_encrypted_unlocked(&server, "ivy").await;

        let (status, created) = server
            .json(json_request(
                Method::POST,
                "/api/v1/accounts",
                &json!({
                    "source": "instagram",
                    "credentials": {
                        "mode": "user",
                        "username": "ivy",
                        "password": "correct horse",
                    },
                }),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{created}");
        assert_eq!(created["status"], "connecting", "{created}");
        let account_id = Uuid::parse_str(created["id"].as_str().expect("id")).expect("uuid");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/accounts/{account_id}/login/start"),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["state"], "error", "{body}");

        // A terminal sign-in failure must not leave the row `connecting`:
        // Reconnect stays disabled and the list would keep promising progress.
        let (status, account) = server
            .json(get_request(
                &format!("/api/v1/accounts/{account_id}"),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{account}");
        assert_eq!(account["status"], "error", "{account}");
        assert_eq!(
            account["last_error"],
            "Instagram refused the sign-in (HTTP 404)"
        );
    }

    #[tokio::test]
    async fn bridge_start_failure_keeps_the_bridges_message() {
        let bridge_url = mock_bridge_start_error(
            StatusCode::UNAUTHORIZED,
            "discord_auth_failed",
            "Discord API error: HTTP 401 (invalid token)",
        )
        .await;
        let server = TestServer::with_config(|config| {
            config.bridge_chat_url = bridge_url;
        })
        .await;
        let (token, _user) = register_encrypted_unlocked(&server, "bob").await;

        let (status, created) = server
            .json(json_request(
                Method::POST,
                "/api/v1/accounts",
                &json!({"source": "discord", "credentials": {"mode": "user"}}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{created}");
        assert_eq!(created["status"], "error", "{created}");
        let last_error = created["last_error"].as_str().expect("last_error");
        assert!(
            last_error.contains("Discord API error: HTTP 401"),
            "{last_error}"
        );
        assert!(!last_error.contains("bridge unavailable"), "{last_error}");
    }

    #[tokio::test]
    async fn discord_qr_login_polls_until_connected_and_persists_token() {
        let (bridge_url, captured) = mock_account_bridge().await;
        let server = TestServer::with_config(|config| {
            config.bridge_chat_url = bridge_url;
        })
        .await;
        let (token, user) = register_encrypted_unlocked(&server, "nina").await;

        let (status, created) = server
            .json(json_request(
                Method::POST,
                "/api/v1/accounts",
                &json!({"source": "discord", "credentials": {"mode": "user"}}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{created}");
        let account_id = Uuid::parse_str(created["id"].as_str().expect("id")).expect("uuid");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/accounts/{account_id}/login/qr"),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(
            body,
            json!({
                "state": "pending",
                "qr": "https://discord.com/ra/qr-ticket",
                "expires_in": 120,
            })
        );

        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/accounts/{account_id}/login/qr"),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["state"], "pending", "{body}");
        assert!(
            body.get("credentials").is_none(),
            "the token never leaves the server"
        );

        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/accounts/{account_id}/login/qr"),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["state"], "connected", "{body}");
        assert_eq!(body["detail"], "Signed in to Discord");
        assert!(body.get("credentials").is_none(), "{body}");

        let storage = server.state.storage_for(&user).await.expect("storage");
        let stored = storage
            .read_account_credentials(account_id, Source::Discord)
            .expect("stored credentials");
        assert_eq!(stored["mode"], "user");
        assert_eq!(stored["user_token"], "discord-qr-token");

        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/accounts/{account_id}"),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["status"], "connected", "{body}");
        assert_eq!(body["remote_account_id"], "discord-user", "{body}");

        let captured = captured.lock().expect("capture");
        assert_eq!(
            captured.qr_start.as_ref().expect("qr start body")["source"],
            "discord"
        );
    }

    #[tokio::test]
    async fn discord_qr_login_requires_an_unlocked_vault() {
        let (bridge_url, captured) = mock_account_bridge().await;
        let server = TestServer::with_config(|config| {
            config.bridge_chat_url = bridge_url;
        })
        .await;
        let (token, _user) = register_encrypted_unlocked(&server, "norah").await;

        let (status, created) = server
            .json(json_request(
                Method::POST,
                "/api/v1/accounts",
                &json!({"source": "discord", "credentials": {"mode": "user"}}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{created}");
        let account_id = created["id"].as_str().expect("id");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/lock",
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/accounts/{account_id}/login/qr"),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::LOCKED, "{body}");
        assert_eq!(body["error"]["code"], "locked");
        assert!(
            captured.lock().expect("capture").qr_start.is_none(),
            "a locked vault must not mint a QR code"
        );
    }

    #[tokio::test]
    async fn account_login_is_not_supported_for_non_interactive_sources() {
        let (bridge_url, _captured) = mock_account_bridge().await;
        let server = TestServer::with_config(|config| {
            config.bridge_chat_url = bridge_url;
        })
        .await;
        let (token, _user) = register_encrypted_unlocked(&server, "opal").await;

        // A Discord bot token is an application credential, not a person; the
        // interactive flows would silently replace it, so they refuse it.
        let (status, created) = server
            .json(json_request(
                Method::POST,
                "/api/v1/accounts",
                &json!({
                    "source": "discord",
                    "credentials": {"mode": "bot", "bot_token": "discord-bot-token"},
                }),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{created}");
        let account_id = created["id"].as_str().expect("id");

        for path in ["login/start", "login/qr"] {
            let method = if path == "login/qr" {
                Method::GET
            } else {
                Method::POST
            };
            let (status, body) = server
                .json(json_request(
                    method,
                    &format!("/api/v1/accounts/{account_id}/{path}"),
                    &json!({}),
                    Some(&token),
                ))
                .await;
            assert_eq!(status, StatusCode::CONFLICT, "{body}");
            assert_eq!(body["error"]["code"], "login_not_supported");
        }

        // Slack stores a session cookie pair, not a phone number, so there is
        // nothing to verify interactively either.
        let (status, created) = server
            .json(json_request(
                Method::POST,
                "/api/v1/accounts",
                &json!({
                    "source": "slack",
                    "credentials": {"user_token": "xoxc-slack", "cookie": "d=slack"},
                }),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{created}");
        let slack_id = created["id"].as_str().expect("id");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/accounts/{slack_id}/login/start"),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CONFLICT, "{body}");
        assert_eq!(body["error"]["code"], "login_not_supported");
    }

    #[tokio::test]
    async fn instagram_requires_the_official_meta_fields() {
        let server = TestServer::new().await;
        let (token, _user) = register_encrypted_unlocked(&server, "nadia").await;

        // The private username/password API is gone; the only way in is a
        // professional account id plus a Graph access token.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/accounts",
                &json!({
                    "source": "instagram",
                    "credentials": {"ig_user_id": "1789"},
                }),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
        assert_eq!(body["error"]["code"], "bad_request");
        assert!(
            body["error"]["message"]
                .as_str()
                .is_some_and(|m| m.to_lowercase().contains("access token")),
            "{body}"
        );

        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/accounts",
                &json!({
                    "source": "instagram",
                    "credentials": {
                        "ig_user_id": "1789",
                        "access_token": "ig-token",
                    },
                }),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
    }

    #[tokio::test]
    async fn instagram_bot_mode_has_no_interactive_login() {
        let server = TestServer::new().await;
        let (token, _user) = register_encrypted_unlocked(&server, "ozan").await;

        let (status, created) = server
            .json(json_request(
                Method::POST,
                "/api/v1/accounts",
                &json!({
                    "source": "instagram",
                    "credentials": {
                        "access_token": "ig-token",
                        "ig_user_id": "1789",
                        "app_secret": "app-secret",
                    },
                }),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{created}");
        let account_id = created["id"].as_str().expect("id");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/accounts/{account_id}/login/start"),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CONFLICT, "{body}");
        assert_eq!(body["error"]["code"], "login_not_supported");
    }

    #[tokio::test]
    async fn account_login_requires_an_unlocked_vault() {
        let (bridge_url, _captured) = mock_account_bridge().await;
        let server = TestServer::with_config(|config| {
            config.bridge_chat_url = bridge_url;
        })
        .await;
        let (token, _user) = register_encrypted_unlocked(&server, "pia").await;

        let (status, created) = server
            .json(json_request(
                Method::POST,
                "/api/v1/accounts",
                &json!({
                    "source": "telegram",
                    "credentials": {
                        "mode": "user",
                        "phone": "+420123456789",
                        "api_id": "12345",
                        "api_hash": "abcdef",
                    },
                }),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{created}");
        let account_id = created["id"].as_str().expect("id");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/lock",
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/accounts/{account_id}/login/start"),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::LOCKED, "{body}");
        assert_eq!(body["error"]["code"], "locked");
    }

    #[tokio::test]
    async fn create_account_requires_encrypted_storage() {
        let server = TestServer::new().await;
        let (token, _user) = register_plain(&server, "plain-ivy").await;
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/accounts",
                &json!({"source": "whatsapp"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
        assert_eq!(body["error"]["code"], "plain_mode_unsupported");
    }

    #[tokio::test]
    async fn create_account_validates_credentials() {
        let server = TestServer::new().await;
        let (token, _user) = register_encrypted_unlocked(&server, "cara").await;
        // Telegram requires a bot_token.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/accounts",
                &json!({"source": "telegram", "credentials": {}}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
        // Non-object credentials rejected.
        let (status, _body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/accounts",
                &json!({"source": "telegram", "credentials": "nope"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn account_unknown_source_rejected() {
        let server = TestServer::new().await;
        let (token, _user) = register_encrypted_unlocked(&server, "sam2").await;
        // Unknown source rejected.
        let (status, _body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/accounts",
                &json!({"source": "myspace"}),
                Some(&token),
            ))
            .await;
        assert!((400..500).contains(&status.as_u16()), "{status}");
    }

    #[tokio::test]
    async fn account_scoped_bridge_auth_enforces_group_and_account() {
        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "nina").await;
        let account = make_account(
            &server,
            user.id,
            Source::Telegram,
            Source::Telegram.capabilities(),
        )
        .await;
        let chat_data = json!({
            "remote_id": "chat-1",
            "title": "Hello",
            "kind": "direct",
        });

        // Correct chat-group token + matching source -> ok.
        let (status, body) = server
            .json(account_event_request(
                "chat",
                user.id,
                account.id,
                Source::Telegram,
                "evt-auth-ok-1",
                chat_data.clone(),
                &server.state.config.bridge_token_chat.clone(),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        // WhatsApp group token cannot send chat-source account events.
        let (status, body) = server
            .json(account_event_request(
                "chat",
                user.id,
                account.id,
                Source::Telegram,
                "evt-auth-wrong-group",
                chat_data.clone(),
                &server.state.config.bridge_token.clone(),
            ))
            .await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");

        // Meta group token cannot send chat-source account events.
        let (status, _body) = server
            .json(account_event_request(
                "chat",
                user.id,
                account.id,
                Source::Telegram,
                "evt-auth-meta",
                chat_data.clone(),
                &server.state.config.bridge_token_meta.clone(),
            ))
            .await;
        assert_eq!(status, StatusCode::FORBIDDEN);

        // Unknown token rejected.
        let (status, _body) = server
            .json(account_event_request(
                "chat",
                user.id,
                account.id,
                Source::Telegram,
                "evt-auth-bad",
                chat_data.clone(),
                "definitely-not-a-token",
            ))
            .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);

        // Source mismatch vs account rejected.
        let (status, _body) = server
            .json(account_event_request(
                "chat",
                user.id,
                account.id,
                Source::Discord,
                "evt-auth-src",
                chat_data.clone(),
                &server.state.config.bridge_token_chat.clone(),
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);

        // Missing source for account event rejected.
        let (status, _body) = server
            .json(json_request(
                Method::POST,
                "/internal/bridge/events",
                &json!({
                    "type": "chat",
                    "user_id": user.id,
                    "account_id": account.id,
                    "event_id": "evt-auth-nosrc",
                    "timestamp": "2026-12-02T18:00:00Z",
                    "data": chat_data,
                }),
                Some(&server.state.config.bridge_token_chat.clone()),
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);

        // Unknown account rejected.
        let (status, body) = server
            .json(account_event_request(
                "chat",
                user.id,
                Uuid::new_v4(),
                Source::Telegram,
                "evt-auth-noacct",
                chat_data.clone(),
                &server.state.config.bridge_token_chat.clone(),
            ))
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
        assert_eq!(body["error"]["code"], "account_not_found");

        // Chat-group token cannot use legacy (no account_id) WhatsApp path.
        let (status, _body) = server
            .json(json_request(
                Method::POST,
                "/internal/bridge/events",
                &json!({
                    "type": "chat",
                    "user_id": user.id,
                    "event_id": "evt-auth-legacy",
                    "timestamp": "2026-12-02T18:00:00Z",
                    "data": chat_data.clone(),
                }),
                Some(&server.state.config.bridge_token_chat.clone()),
            ))
            .await;
        assert_eq!(status, StatusCode::FORBIDDEN);

        // Chat token cannot send WhatsApp-source events on a WhatsApp account.
        let wa = make_account(
            &server,
            user.id,
            Source::Whatsapp,
            Source::Whatsapp.capabilities(),
        )
        .await;
        let (status, _body) = server
            .json(account_event_request(
                "chat",
                user.id,
                wa.id,
                Source::Whatsapp,
                "evt-auth-wa",
                json!({"remote_id": "wa-chat", "title": "WA", "kind": "direct"}),
                &server.state.config.bridge_token_chat.clone(),
            ))
            .await;
        assert_eq!(status, StatusCode::FORBIDDEN);
    }

    #[tokio::test]
    async fn bridge_event_dedupe_only_after_successful_apply() {
        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "dana").await;
        let account = make_account(
            &server,
            user.id,
            Source::Telegram,
            Source::Telegram.capabilities(),
        )
        .await;
        let token = server.state.config.bridge_token_chat.clone();
        let scope = account.id.to_string();
        let chat_data = json!({"remote_id": "chat-dup", "title": "Dup", "kind": "direct"});

        // Failed event (unknown type) is not recorded...
        let (status, _body) = server
            .json(account_event_request(
                "not-a-real-kind",
                user.id,
                account.id,
                Source::Telegram,
                "evt-dup-1",
                chat_data.clone(),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert!(!server
            .state
            .db
            .bridge_event_exists(&scope, "evt-dup-1")
            .await
            .expect("exists"));

        // ...so a retry with the same event_id and a valid kind applies.
        let (status, body) = server
            .json(account_event_request(
                "chat",
                user.id,
                account.id,
                Source::Telegram,
                "evt-dup-1",
                chat_data.clone(),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_ne!(body["duplicate"], true);
        assert!(server
            .state
            .db
            .bridge_event_exists(&scope, "evt-dup-1")
            .await
            .expect("exists"));

        // A second successful delivery of the same event is a duplicate.
        let (status, body) = server
            .json(account_event_request(
                "chat",
                user.id,
                account.id,
                Source::Telegram,
                "evt-dup-1",
                chat_data.clone(),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["duplicate"], true);

        // Applied once only.
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .get_chat_by_remote_id_scoped("chat-dup", Some(account.id))
            .await
            .expect("scoped")
            .expect("chat");
        assert_eq!(chat.title, "Dup");
    }

    #[tokio::test]
    async fn remote_id_lookups_and_upserts_are_account_scoped() {
        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "kara").await;
        let a = make_account(
            &server,
            user.id,
            Source::Telegram,
            Source::Telegram.capabilities(),
        )
        .await;
        let b = make_account(
            &server,
            user.id,
            Source::Telegram,
            Source::Telegram.capabilities(),
        )
        .await;
        let token = server.state.config.bridge_token_chat.clone();
        let data_a = json!({"remote_id": "shared", "title": "From A", "kind": "direct"});
        let data_b = json!({"remote_id": "shared", "title": "From B", "kind": "direct"});

        // Same remote_id on two different accounts.
        let (status, _b) = server
            .json(account_event_request(
                "chat",
                user.id,
                a.id,
                Source::Telegram,
                "evt-a-shared",
                data_a.clone(),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        let (status, _b) = server
            .json(account_event_request(
                "chat",
                user.id,
                b.id,
                Source::Telegram,
                "evt-b-shared",
                data_b.clone(),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK);

        // Re-send on account A with a different title; only account A's chat changes.
        let (status, _b) = server
            .json(account_event_request(
                "chat",
                user.id,
                a.id,
                Source::Telegram,
                "evt-a-shared-2",
                json!({"remote_id": "shared", "title": "From A v2", "kind": "direct"}),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK);

        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat_a = storage
            .get_chat_by_remote_id_scoped("shared", Some(a.id))
            .await
            .expect("a")
            .expect("chat a");
        let chat_b = storage
            .get_chat_by_remote_id_scoped("shared", Some(b.id))
            .await
            .expect("b")
            .expect("chat b");
        assert_eq!(chat_a.title, "From A v2");
        assert_eq!(chat_b.title, "From B");
        assert_ne!(chat_a.id, chat_b.id);
        // Account A's id is not visible under account B or under no account.
        assert!(storage
            .get_chat_by_remote_id_scoped("shared", Some(b.id))
            .await
            .expect("b")
            .is_some());
        assert!(storage
            .get_chat_by_remote_id_scoped("nope", Some(a.id))
            .await
            .expect("x")
            .is_none());
    }

    async fn seed_chat_source(storage: &UserStorage, title: &str, source: Source) -> Chat {
        storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: None,
                title: title.to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
                source,
                account_id: None,
            })
            .await
            .expect("chat")
    }

    async fn send_text(
        server: &TestServer,
        token: &str,
        chat_id: Uuid,
        extra: Value,
    ) -> (StatusCode, Value) {
        let mut body = json!({"text": "hello"});
        if let Value::Object(map) = extra {
            for (k, v) in map {
                body[k] = v;
            }
        }
        server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{chat_id}/messages"),
                &body,
                Some(token),
            ))
            .await
    }

    #[tokio::test]
    async fn saved_messages_lists_starred_across_chats() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "sam").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat_a = seed_chat_source(&storage, "Alpha", Source::Whatsapp).await;
        let chat_b = seed_chat_source(&storage, "Beta", Source::Whatsapp).await;

        let (status, first) = send_text(&server, &token, chat_a.id, json!({"text": "first"})).await;
        assert_eq!(status, StatusCode::CREATED, "{first}");
        let (status, second) =
            send_text(&server, &token, chat_b.id, json!({"text": "second"})).await;
        assert_eq!(status, StatusCode::CREATED, "{second}");
        let (status, _) = send_text(&server, &token, chat_a.id, json!({"text": "third"})).await;
        assert_eq!(status, StatusCode::CREATED);

        let first_id = first["id"].as_str().expect("first id");
        let second_id = second["id"].as_str().expect("second id");

        for id in [first_id, second_id] {
            let (status, body) = server
                .json(json_request(
                    Method::POST,
                    &format!("/api/v1/messages/{id}/star"),
                    &json!({"starred": true}),
                    Some(&token),
                ))
                .await;
            assert_eq!(status, StatusCode::OK, "{body}");
            assert_eq!(body["starred"], true);
        }

        let (status, body) = server
            .json(get_request("/api/v1/messages/starred", &token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let messages = body["messages"].as_array().expect("messages");
        assert_eq!(messages.len(), 2, "{body}");
        assert!(!messages.iter().any(|message| message["text"] == "third"));
        assert_eq!(body["has_more"], false);

        // Unstarring removes it from the saved list but keeps the message.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/messages/{first_id}/star"),
                &json!({"starred": false}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (_, body) = server
            .json(get_request("/api/v1/messages/starred", &token))
            .await;
        let messages = body["messages"].as_array().expect("messages");
        assert_eq!(messages.len(), 1);
        assert_eq!(messages[0]["id"], second_id);

        // One saved item is exactly one page, so there is no next page.
        let (status, body) = server
            .json(get_request("/api/v1/messages/starred?limit=1", &token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["messages"].as_array().expect("messages").len(), 1);
        assert_eq!(body["has_more"], false);
        assert!(body["next_offset"].is_null(), "{body}");

        // Star both again: limit=1 now has a real next page.
        for id in [first_id, second_id] {
            let (status, _) = server
                .json(json_request(
                    Method::POST,
                    &format!("/api/v1/messages/{id}/star"),
                    &json!({"starred": true}),
                    Some(&token),
                ))
                .await;
            assert_eq!(status, StatusCode::OK);
        }
        let (status, body) = server
            .json(get_request("/api/v1/messages/starred?limit=1", &token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["messages"].as_array().expect("messages").len(), 1);
        assert_eq!(body["has_more"], true);
        assert_eq!(body["next_offset"], 1);
        let (status, body) = server
            .json(get_request(
                "/api/v1/messages/starred?limit=1&offset=1",
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["messages"].as_array().expect("messages").len(), 1);
        assert_eq!(body["has_more"], false);
    }

    #[tokio::test]
    async fn saved_messages_have_more_at_the_maximum_page_size() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "hoarder").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat_source(&storage, "Hoard", Source::Whatsapp).await;
        for index in 0..201 {
            let message = seed_message(
                &storage,
                chat.id,
                &format!("hoard-{index}"),
                &format!("saved {index}"),
            )
            .await;
            storage
                .set_starred(message.id, true)
                .await
                .expect("star message");
        }

        let (status, body) = server
            .json(get_request("/api/v1/messages/starred?limit=200", &token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["messages"].as_array().expect("messages").len(), 200);
        assert_eq!(body["has_more"], true, "{body}");
        assert_eq!(body["next_offset"], 200);

        let (status, body) = server
            .json(get_request(
                "/api/v1/messages/starred?limit=200&offset=200",
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["messages"].as_array().expect("messages").len(), 1);
        assert_eq!(body["has_more"], false);
    }

    #[tokio::test]
    async fn non_owner_search_is_scoped_to_their_own_messages() {
        let server = TestServer::new().await;
        let (_owner_token, owner) =
            setup_plain(&server, "https://chat.example.com/", 2, "admin").await;
        let (token, member) = register_plain(&server, "member").await;

        let member_storage = server.state.storage_for(&member).await.expect("storage");
        let member_chat = seed_chat_source(&member_storage, "Member chat", Source::Whatsapp).await;
        seed_message(&member_storage, member_chat.id, "member-1", "needle member").await;

        let owner_storage = server.state.storage_for(&owner).await.expect("storage");
        let owner_chat = seed_chat_source(&owner_storage, "Owner chat", Source::Whatsapp).await;
        seed_message(&owner_storage, owner_chat.id, "owner-1", "needle owner").await;

        // A regular member can search their own content...
        let (status, body) = server
            .json(get_request("/api/v1/search?q=needle", &token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let messages = body["messages"].as_array().expect("messages");
        assert_eq!(messages.len(), 1, "{body}");
        assert_eq!(messages[0]["text"], "needle member");

        // ...but never another user's, even with the same query.
        let (status, body) = server
            .json(get_request("/api/v1/search?q=needle", &_owner_token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let messages = body["messages"].as_array().expect("messages");
        assert_eq!(messages.len(), 1, "{body}");
        assert_eq!(messages[0]["text"], "needle owner");
    }

    #[tokio::test]
    async fn search_pages_past_the_first_batch_of_messages() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "deep-search").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat_source(&storage, "Deep history", Source::Whatsapp).await;

        // The only match is the oldest of 250 messages, beyond the 200-row
        // decrypt batch. A single-page scan would miss it.
        for index in 0..250 {
            storage
                .insert_message(NewMessage {
                    id: None,
                    chat_id: chat.id,
                    remote_id: Some(format!("deep-{index}")),
                    sender_id: Some("bob".to_owned()),
                    sender_name: Some("Bob".to_owned()),
                    sender_avatar: None,
                    direction: Direction::Incoming,
                    kind: MessageKind::Text,
                    text: Some(if index == 0 {
                        "ancient needle".to_owned()
                    } else {
                        "filler".to_owned()
                    }),
                    media_id: None,
                    timestamp: now() - chrono::Duration::seconds(i64::from(index) * 2),
                    view_once: false,
                    reply_to: None,
                    status: DeliveryStatus::Delivered,
                    raw_metadata: None,
                    poll: None,
                    thread_id: None,
                    source: Source::Whatsapp,
                    account_id: None,
                })
                .await
                .expect("message");
        }

        let (status, body) = server
            .json(get_request("/api/v1/search?q=needle", &token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let messages = body["messages"].as_array().expect("messages");
        assert_eq!(messages.len(), 1, "{body}");
        assert_eq!(messages[0]["text"], "ancient needle");
    }

    #[tokio::test]
    async fn search_index_reports_snippets_chat_metadata_and_filters() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "filter-search").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let direct = seed_chat_source(&storage, "Alice", Source::Whatsapp).await;
        let group = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: None,
                title: "Team".to_owned(),
                kind: ChatKind::Group,
                avatar_url: None,
                source: Source::Telegram,
                account_id: None,
            })
            .await
            .expect("group chat");
        let direct_message =
            seed_message(&storage, direct.id, "wa-1", "quarterly budget review").await;
        let group_message = seed_message_at_with_source(
            &storage,
            group.id,
            "tg-1",
            "budget for the group",
            now(),
            Source::Telegram,
        )
        .await;

        let (status, body) = server
            .json(get_request("/api/v1/search?q=budget", &token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["mode"], "index", "{body}");
        assert_eq!(body["indexed_messages"], 2, "{body}");
        assert_eq!(body["messages"].as_array().expect("messages").len(), 2);
        let snippet = body["snippets"][direct_message.id.to_string()]
            .as_str()
            .expect("snippet");
        assert!(snippet.contains("\u{1}budget\u{2}"), "{snippet}");
        assert_eq!(body["chats"][direct.id.to_string()]["title"], "Alice");
        assert_eq!(body["chats"][group.id.to_string()]["title"], "Team");
        assert_eq!(body["chats"][group.id.to_string()]["kind"], "group");

        let (status, body) = server
            .json(get_request(
                "/api/v1/search?q=budget&source=whatsapp",
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let messages = body["messages"].as_array().expect("messages");
        assert_eq!(messages.len(), 1, "{body}");
        assert_eq!(messages[0]["text"], "quarterly budget review");

        let (status, body) = server
            .json(get_request("/api/v1/search?q=budget&is_group=1", &token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let messages = body["messages"].as_array().expect("messages");
        assert_eq!(messages.len(), 1, "{body}");
        assert_eq!(messages[0]["text"], "budget for the group");

        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/search?q=budget&chat_id={}", group.id),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let messages = body["messages"].as_array().expect("messages");
        assert_eq!(messages.len(), 1, "{body}");
        assert_eq!(messages[0]["id"], group_message.id.to_string());

        // Starring updates the live index, not only the next rebuild.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/messages/{}/star", direct_message.id),
                &json!({"starred": true}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (status, body) = server
            .json(get_request("/api/v1/search?q=budget&starred=1", &token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let messages = body["messages"].as_array().expect("messages");
        assert_eq!(messages.len(), 1, "{body}");
        assert_eq!(messages[0]["id"], direct_message.id.to_string());
    }

    #[tokio::test]
    async fn search_never_indexes_or_snippets_view_once_text() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "once-search").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat_source(&storage, "Once", Source::Whatsapp).await;
        let visible =
            seed_message(&storage, chat.id, "wa-visible", "quarterly budget review").await;
        let once = storage
            .insert_message(NewMessage {
                id: None,
                chat_id: chat.id,
                remote_id: Some("wa-once".to_owned()),
                sender_id: Some("bob".to_owned()),
                sender_name: Some("Bob".to_owned()),
                sender_avatar: None,
                direction: Direction::Incoming,
                kind: MessageKind::Text,
                text: Some("viewonce zz budget secret".to_owned()),
                media_id: None,
                timestamp: now(),
                view_once: true,
                reply_to: None,
                status: DeliveryStatus::Delivered,
                raw_metadata: None,
                poll: None,
                thread_id: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("view once");
        assert!(once.view_once);

        let (status, body) = server
            .json(get_request("/api/v1/search?q=budget", &token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["mode"], "index", "{body}");
        assert_eq!(body["indexed_messages"], 1, "{body}");
        let messages = body["messages"].as_array().expect("messages");
        assert_eq!(messages.len(), 1, "{body}");
        assert_eq!(messages[0]["id"], visible.id.to_string());
        assert!(body["snippets"].get(once.id.to_string()).is_none());
        assert!(!body.to_string().contains("viewonce zz budget secret"));

        // Short queries take the decrypt scan fallback; it must hide the same
        // view-once text and never produce a snippet for it.
        let (status, body) = server
            .json(get_request("/api/v1/search?q=zz", &token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["mode"], "scan", "{body}");
        assert_eq!(body["messages"].as_array().expect("messages").len(), 0);
        assert!(!body.to_string().contains("viewonce"));
    }

    #[tokio::test]
    async fn search_ranks_exact_then_frequent_then_recent() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "rank-search").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat_source(&storage, "Ranking", Source::Whatsapp).await;
        let base = now();
        let frequent = seed_message_at(
            &storage,
            chat.id,
            "rank-1",
            "budget budget budget",
            base - chrono::Duration::minutes(3),
        )
        .await;
        let once = seed_message_at(
            &storage,
            chat.id,
            "rank-2",
            "budget once",
            base - chrono::Duration::minutes(2),
        )
        .await;
        let exact = seed_message_at(
            &storage,
            chat.id,
            "rank-3",
            "budget",
            base - chrono::Duration::minutes(1),
        )
        .await;

        let (status, body) = server
            .json(get_request("/api/v1/search?q=budget", &token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let ids: Vec<String> = body["messages"]
            .as_array()
            .expect("messages")
            .iter()
            .map(|message| message["id"].as_str().expect("id").to_owned())
            .collect();
        assert_eq!(
            ids,
            vec![
                exact.id.to_string(),
                frequent.id.to_string(),
                once.id.to_string()
            ],
            "{body}"
        );
    }

    #[tokio::test]
    async fn edits_deletes_and_stars_update_the_index_incrementally() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "mutating-search").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat_source(&storage, "Mutations", Source::Whatsapp).await;
        let (status, message) =
            send_text(&server, &token, chat.id, json!({"text": "first draft"})).await;
        assert_eq!(status, StatusCode::CREATED, "{message}");
        let id = message["id"].as_str().expect("id").to_owned();

        // Build the index before mutating so the test exercises incremental
        // updates rather than a rebuild from storage.
        let (status, body) = server
            .json(get_request("/api/v1/search?q=draft", &token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["mode"], "index", "{body}");
        assert_eq!(body["messages"].as_array().expect("messages").len(), 1);

        let (status, body) = server
            .json(json_request(
                Method::PATCH,
                &format!("/api/v1/messages/{id}"),
                &json!({"text": "final copy"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (status, body) = server
            .json(get_request("/api/v1/search?q=draft", &token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["messages"].as_array().expect("messages").len(), 0);
        let (status, body) = server
            .json(get_request("/api/v1/search?q=copy", &token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["messages"].as_array().expect("messages").len(), 1);

        let (status, body) = server
            .json(json_request(
                Method::DELETE,
                &format!("/api/v1/messages/{id}"),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (status, body) = server
            .json(get_request("/api/v1/search?q=copy", &token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["messages"].as_array().expect("messages").len(), 0);
        let (status, body) = server
            .json(get_request(
                "/api/v1/search?q=copy&include_deleted=1",
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let messages = body["messages"].as_array().expect("messages");
        assert_eq!(messages.len(), 1, "{body}");
        assert_eq!(messages[0]["deleted"], true);
    }

    #[tokio::test]
    async fn search_index_is_dropped_on_lock_and_rebuilt_on_unlock() {
        let server = TestServer::new().await;
        let (token, user, key) = register_encrypted(&server, "vault-search").await;
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/unlock",
                &json!({"dek_b64": crypto::b64_encode(key.as_bytes())}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat_source(&storage, "Vault chat", Source::Whatsapp).await;
        let message = seed_message(&storage, chat.id, "vault-1", "vault needle").await;
        // Direct storage writes bypass the API's incremental index hooks. Drop
        // the prefetched index so the first search exercises a rebuild.
        server.state.search.drop_user(user.id).await;

        let (status, body) = server
            .json(get_request("/api/v1/search?q=needle", &token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["mode"], "index", "{body}");
        assert_eq!(body["messages"][0]["id"], message.id.to_string());

        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/lock",
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (status, body) = server
            .json(get_request("/api/v1/search?q=needle", &token))
            .await;
        assert_eq!(status, StatusCode::LOCKED, "{body}");
        assert_eq!(body["error"]["code"], "locked");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/unlock",
                &json!({"dek_b64": crypto::b64_encode(key.as_bytes())}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (status, body) = server
            .json(get_request("/api/v1/search?q=needle", &token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["mode"], "index", "{body}");
        assert_eq!(body["messages"][0]["id"], message.id.to_string());

        // Dropping the in-memory index while unlocked must rebuild it from
        // storage on the next query.
        server.state.search.drop_user(user.id).await;
        let (status, body) = server
            .json(get_request("/api/v1/search?q=needle", &token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["mode"], "index", "{body}");
        assert_eq!(body["messages"][0]["id"], message.id.to_string());
    }

    #[allow(clippy::too_many_lines)]
    #[tokio::test]
    async fn chat_media_lists_kinds_filters_paginates_and_extracts_links() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "media-tab").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat_source(&storage, "Media", Source::Whatsapp).await;
        let base = now() - chrono::Duration::seconds(60);
        let at = |seconds: i64| base + chrono::Duration::seconds(seconds);

        let photo = seed_media_message(
            &storage,
            chat.id,
            "m-photo",
            MessageKind::Image,
            MediaKind::Image,
            "image/jpeg",
            Some("cat.jpg"),
            at(1),
            false,
        )
        .await;
        let _video = seed_media_message(
            &storage,
            chat.id,
            "m-video",
            MessageKind::Video,
            MediaKind::Video,
            "video/mp4",
            Some("clip.mp4"),
            at(2),
            false,
        )
        .await;
        let _sticker = seed_media_message(
            &storage,
            chat.id,
            "m-sticker",
            MessageKind::Sticker,
            MediaKind::Sticker,
            "image/webp",
            None,
            at(3),
            false,
        )
        .await;
        let _document = seed_media_message(
            &storage,
            chat.id,
            "m-file",
            MessageKind::Document,
            MediaKind::Document,
            "application/pdf",
            Some("notes.pdf"),
            at(4),
            false,
        )
        .await;
        let _audio = seed_media_message(
            &storage,
            chat.id,
            "m-audio",
            MessageKind::Voice,
            MediaKind::Audio,
            "audio/ogg",
            None,
            at(5),
            false,
        )
        .await;
        let _link_old = seed_message_at(
            &storage,
            chat.id,
            "m-link-old",
            "read https://www.example.com/path and https://example.org/x.",
            at(6),
        )
        .await;
        let _link_new = seed_message_at(
            &storage,
            chat.id,
            "m-link-new",
            "again https://www.example.com/path plus https://example.com/new",
            at(7),
        )
        .await;

        let deleted = seed_media_message(
            &storage,
            chat.id,
            "m-deleted",
            MessageKind::Image,
            MediaKind::Image,
            "image/jpeg",
            Some("deleted.jpg"),
            at(8),
            false,
        )
        .await;
        let deleted_media = deleted.media.as_ref().expect("deleted media").id;
        storage
            .mark_deleted(deleted.id, Some("removed"))
            .await
            .expect("delete");
        let hidden = seed_media_message(
            &storage,
            chat.id,
            "m-hidden",
            MessageKind::Image,
            MediaKind::Image,
            "image/jpeg",
            Some("hidden.jpg"),
            at(9),
            false,
        )
        .await;
        let hidden_media = hidden.media.as_ref().expect("hidden media").id;
        storage
            .mark_deleted(hidden.id, None)
            .await
            .expect("delete hidden");
        storage.mark_hidden(hidden.id).await.expect("hide");
        let once = seed_media_message(
            &storage,
            chat.id,
            "m-once",
            MessageKind::Image,
            MediaKind::Image,
            "image/jpeg",
            Some("once.jpg"),
            at(10),
            true,
        )
        .await;
        let once_media = once.media.as_ref().expect("once media").id;

        let url = format!("/api/v1/chats/{}/media", chat.id);
        let (status, body) = server.json(get_request(&url, &token)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["counts"]["all"], 8);
        assert_eq!(body["counts"]["photo"], 1);
        assert_eq!(body["counts"]["video"], 1);
        assert_eq!(body["counts"]["sticker"], 1);
        assert_eq!(body["counts"]["file"], 1);
        assert_eq!(body["counts"]["audio"], 1);
        assert_eq!(body["counts"]["link"], 3);
        assert_eq!(body["has_more"], false);
        assert!(body["next_cursor"].is_null());

        let items = body["items"].as_array().expect("items");
        assert_eq!(items.len(), 8, "{body}");
        // Newest first: the newest link message carries two deduped URLs.
        assert_eq!(items[0]["kind"], "link");
        assert_eq!(items[0]["label"], "example.com");
        assert_eq!(items[0]["url"], "https://www.example.com/path");
        assert_eq!(
            items[0]["text"],
            "again https://www.example.com/path plus https://example.com/new"
        );
        assert_eq!(items[1]["url"], "https://example.com/new");
        assert_eq!(items[2]["url"], "https://example.org/x");
        assert_eq!(items[2]["label"], "example.org");
        assert_eq!(items[3]["kind"], "audio");
        assert_eq!(items[3]["media_kind"], "audio");
        assert_eq!(items[3]["duration_ms"], 5_000);
        assert_eq!(items[4]["kind"], "file");
        assert_eq!(items[4]["file_name"], "notes.pdf");
        assert_eq!(items[5]["kind"], "sticker");
        assert_eq!(items[6]["kind"], "video");
        assert_eq!(items[6]["media_kind"], "video");
        assert_eq!(items[7]["kind"], "photo");
        assert_eq!(
            items[7]["media_id"],
            photo.media.as_ref().expect("photo").id.to_string()
        );
        assert_eq!(items[7]["mime_type"], "image/jpeg");
        assert_eq!(items[7]["sender_id"], "bob");
        assert_eq!(items[7]["sender_name"], "Bob");
        assert!(items[7]["timestamp"].as_str().is_some());
        for item in items {
            let media_id = item["media_id"].as_str();
            assert_ne!(media_id, Some(deleted_media.to_string().as_str()));
            assert_ne!(media_id, Some(hidden_media.to_string().as_str()));
            assert_ne!(media_id, Some(once_media.to_string().as_str()));
            assert_ne!(item["file_name"], "once.jpg");
        }

        // Filtering keeps whole-chat counts.
        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{}/media?kind=video", chat.id),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["items"].as_array().expect("video items").len(), 1);
        assert_eq!(body["items"][0]["kind"], "video");
        assert_eq!(body["items"][0]["media_kind"], "video");
        assert_eq!(body["counts"]["all"], 8);

        // Link-only pagination walks every unique link exactly once.
        let seen_links: Vec<String> = {
            let mut seen = Vec::new();
            let mut cursor: Option<String> = None;
            for _ in 0..10 {
                let uri = match &cursor {
                    Some(cursor) => format!(
                        "/api/v1/chats/{}/media?kind=link&limit=1&before={cursor}",
                        chat.id
                    ),
                    None => format!("/api/v1/chats/{}/media?kind=link&limit=1", chat.id),
                };
                let (status, body) = server.json(get_request(&uri, &token)).await;
                assert_eq!(status, StatusCode::OK, "{body}");
                let items = body["items"].as_array().expect("link items");
                assert_eq!(items.len(), 1, "{body}");
                assert_eq!(items[0]["kind"], "link");
                seen.push(items[0]["url"].as_str().expect("url").to_owned());
                if body["has_more"] == true {
                    cursor = Some(body["next_cursor"].as_str().expect("cursor").to_owned());
                } else {
                    assert!(body["next_cursor"].is_null());
                    break;
                }
            }
            seen
        };
        assert_eq!(seen_links.len(), 3);
        let unique: std::collections::HashSet<&str> =
            seen_links.iter().map(String::as_str).collect();
        assert_eq!(unique.len(), 3);

        // Full paging with a small limit covers every item exactly once.
        let mut cursor: Option<String> = None;
        let mut paged: Vec<String> = Vec::new();
        for _ in 0..10 {
            let uri = match &cursor {
                Some(cursor) => format!("/api/v1/chats/{}/media?limit=3&before={cursor}", chat.id),
                None => format!("/api/v1/chats/{}/media?limit=3", chat.id),
            };
            let (status, body) = server.json(get_request(&uri, &token)).await;
            assert_eq!(status, StatusCode::OK, "{body}");
            for item in body["items"].as_array().expect("items") {
                let key = item["url"]
                    .as_str()
                    .map(str::to_owned)
                    .or_else(|| item["media_id"].as_str().map(str::to_owned))
                    .expect("item key");
                paged.push(key);
            }
            if body["has_more"] == true {
                cursor = Some(body["next_cursor"].as_str().expect("cursor").to_owned());
            } else {
                break;
            }
        }
        assert_eq!(paged.len(), 8);
        let unique: std::collections::HashSet<&str> = paged.iter().map(String::as_str).collect();
        assert_eq!(unique.len(), 8);

        // `before` accepts a timestamp or a message id as well as our cursor.
        let before_ms = at(5).timestamp_millis();
        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{}/media?before={before_ms}", chat.id),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["items"].as_array().expect("older items").len(), 4);
        // An RFC 3339 timestamp contains colons; it must still win over the
        // composite cursor parser.
        let before_iso = at(5).to_rfc3339_opts(SecondsFormat::Millis, true);
        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{}/media?before={before_iso}", chat.id),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["items"].as_array().expect("older iso items").len(), 4);
        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{}/media?before={}", chat.id, photo.id),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["items"].as_array().expect("before oldest").len(), 0);

        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{}/media?kind=nope", chat.id),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");

        // A left chat is tombstoned and its media stays hidden.
        storage.mark_chat_left(chat.id).await.expect("leave");
        let (status, body) = server.json(get_request(&url, &token)).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
    }

    #[tokio::test]
    async fn message_context_returns_ordered_neighbours() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "context-search").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat_source(&storage, "Context", Source::Whatsapp).await;
        let base = now();
        let mut ids = Vec::new();
        for index in 0..5 {
            let message = seed_message_at(
                &storage,
                chat.id,
                &format!("context-{index}"),
                &format!("message {index}"),
                base + chrono::Duration::seconds(index),
            )
            .await;
            ids.push(message.id);
        }

        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/messages/{}/context?before=1&after=1", ids[2]),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["message"]["id"], ids[2].to_string());
        let before = body["before"].as_array().expect("before");
        let after = body["after"].as_array().expect("after");
        assert_eq!(before.len(), 1);
        assert_eq!(after.len(), 1);
        assert_eq!(before[0]["id"], ids[1].to_string());
        assert_eq!(after[0]["id"], ids[3].to_string());
        assert_eq!(body["has_more_before"], true);
        assert_eq!(body["has_more_after"], true);

        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/messages/{}/context?before=0&after=0", ids[0]),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["before"].as_array().expect("before").len(), 0);
        assert_eq!(body["after"].as_array().expect("after").len(), 0);
        assert_eq!(body["has_more_before"], false);
        assert_eq!(body["has_more_after"], true);
    }

    #[tokio::test]
    async fn account_events_derive_owner_from_account_id() {
        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "owen").await;
        let account = make_account(
            &server,
            user.id,
            Source::Telegram,
            Source::Telegram.capabilities(),
        )
        .await;
        // Older bridges echoed the account id as the envelope user_id. The
        // authenticated account must resolve to its real owner anyway.
        let (status, body) = server
            .json(account_event_request(
                "chat",
                account.id,
                account.id,
                Source::Telegram,
                "evt-owner-derive",
                json!({
                    "remote_id": "chat-owner-derive",
                    "title": "Owner derived",
                    "kind": "direct",
                }),
                &server.state.config.bridge_token_chat.clone(),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let storage = server.state.storage_for(&user).await.expect("storage");
        let chats = storage.list_chats_with_last_message().await.expect("chats");
        assert!(
            chats.iter().any(|chat| chat.chat.title == "Owner derived"
                && chat.chat.account_id == Some(account.id)),
            "{chats:?}"
        );
    }

    #[tokio::test]
    async fn account_scoped_media_uses_the_account_token_group() {
        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "media-owner").await;
        let account = make_account(
            &server,
            user.id,
            Source::Telegram,
            Source::Telegram.capabilities(),
        )
        .await;
        let png = tiny_png();
        let chat_token = server.state.config.bridge_token_chat.clone();

        let (status, body) = server
            .json(upload_request(
                &format!("/internal/accounts/{}/media", account.id),
                &chat_token,
                &png,
                false,
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let media_id = body["media"]["id"].as_str().expect("media id").to_owned();

        // Account-scoped fetch is for media attached to an account message;
        // inbound uploads are returned inline to the bridge instead.
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("media-chat".to_owned()),
                title: "Media".to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
                source: Source::Telegram,
                account_id: Some(account.id),
            })
            .await
            .expect("chat");
        storage
            .insert_message(NewMessage {
                id: None,
                chat_id: chat.id,
                remote_id: Some("media-message".to_owned()),
                sender_id: Some("remote-sender".to_owned()),
                sender_name: None,
                sender_avatar: None,
                direction: Direction::Incoming,
                kind: MessageKind::Image,
                text: None,
                media_id: Some(Uuid::parse_str(&media_id).expect("media uuid")),
                timestamp: now(),
                view_once: false,
                reply_to: None,
                status: DeliveryStatus::Sent,
                raw_metadata: None,
                poll: None,
                thread_id: None,
                source: Source::Telegram,
                account_id: Some(account.id),
            })
            .await
            .expect("message");

        let (status, _headers, bytes) = server
            .raw(get_request(
                &format!("/internal/accounts/{}/media/{}", account.id, media_id),
                &chat_token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(bytes, png);

        // A different bridge token group cannot touch this account's media.
        let (status, _body) = server
            .json(upload_request(
                &format!("/internal/accounts/{}/media", account.id),
                &server.state.config.bridge_token.clone(),
                &png,
                false,
            ))
            .await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        let (status, _body) = server
            .json(get_request(
                &format!("/internal/accounts/{}/media/{}", account.id, media_id),
                &server.state.config.bridge_token_meta.clone(),
            ))
            .await;
        assert_eq!(status, StatusCode::FORBIDDEN);
    }

    #[tokio::test]
    async fn deleting_account_removes_its_chats() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "deleter").await;
        let account = make_account(
            &server,
            user.id,
            Source::Telegram,
            Source::Telegram.capabilities(),
        )
        .await;
        let (status, body) = server
            .json(account_event_request(
                "chat",
                user.id,
                account.id,
                Source::Telegram,
                "evt-del-chat",
                json!({
                    "remote_id": "chat-to-delete",
                    "title": "Gone soon",
                    "kind": "direct",
                }),
                &server.state.config.bridge_token_chat.clone(),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (status, body) = server
            .json(json_request(
                Method::DELETE,
                &format!("/api/v1/accounts/{}", account.id),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let storage = server.state.storage_for(&user).await.expect("storage");
        let chats = storage.list_chats_with_last_message().await.expect("chats");
        assert!(
            chats
                .iter()
                .all(|chat| chat.chat.account_id != Some(account.id)),
            "{chats:?}"
        );
    }

    #[tokio::test]
    async fn connection_event_persists_reported_capabilities_and_identity() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "caps").await;
        let account = make_account(
            &server,
            user.id,
            Source::Telegram,
            Source::Telegram.capabilities(),
        )
        .await;
        let mut capabilities =
            serde_json::to_value(Source::Telegram.capabilities()).expect("capabilities");
        capabilities["mentions"] = json!(false);
        capabilities["threads"] = json!(true);

        let (status, body) = server
            .json(account_event_request(
                "connection",
                user.id,
                account.id,
                Source::Telegram,
                "evt-conn-caps",
                json!({
                    "state": "connected",
                    "remote_account_id": "bot-42",
                    "display_name": "Real Bot",
                    "capabilities": capabilities,
                }),
                &server.state.config.bridge_token_chat.clone(),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/accounts/{}", account.id),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["remote_account_id"], "bot-42");
        assert_eq!(body["display_name"], "Real Bot");
        assert_eq!(body["capabilities"]["mentions"], false);
        assert_eq!(body["capabilities"]["threads"], true);
    }

    #[tokio::test]
    async fn deleting_account_removes_its_media_rows_and_files() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "media-cleaner").await;
        let account = make_account(
            &server,
            user.id,
            Source::Telegram,
            Source::Telegram.capabilities(),
        )
        .await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("media-chat".to_owned()),
                title: "Attachments".to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
                source: Source::Telegram,
                account_id: Some(account.id),
            })
            .await
            .expect("chat");
        let media = storage
            .insert_media(
                NewMedia {
                    id: None,
                    kind: MediaKind::Image,
                    mime_type: "image/png".to_owned(),
                    file_name: Some("photo.png".to_owned()),
                    width: None,
                    height: None,
                    duration_ms: None,
                    view_once: false,
                    ephemeral: false,
                    expires_at: None,
                    waveform: None,
                    transcription: None,
                    transcription_status: None,
                },
                &tiny_png(),
            )
            .await
            .expect("media");
        storage
            .insert_message(NewMessage {
                id: None,
                chat_id: chat.id,
                remote_id: Some("media-message".to_owned()),
                sender_id: Some("remote".to_owned()),
                sender_name: None,
                sender_avatar: None,
                direction: Direction::Incoming,
                kind: MessageKind::Image,
                text: None,
                media_id: Some(media.id),
                timestamp: now(),
                view_once: false,
                reply_to: None,
                status: DeliveryStatus::Sent,
                raw_metadata: None,
                poll: None,
                thread_id: None,
                source: Source::Telegram,
                account_id: Some(account.id),
            })
            .await
            .expect("message");
        let file = storage.paths().media_dir().join(media.id.to_string());
        assert!(file.exists(), "media file should exist after upload");

        let (status, body) = server
            .json(json_request(
                Method::DELETE,
                &format!("/api/v1/accounts/{}", account.id),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert!(
            !file.exists(),
            "media file should be deleted with the account"
        );
        assert!(
            storage
                .get_media(media.id)
                .await
                .expect("media lookup")
                .is_none(),
            "media row should be deleted with the account"
        );
    }

    #[tokio::test]
    async fn deleting_account_requires_an_unlocked_vault() {
        let server = TestServer::new().await;
        let (token, user) = register_encrypted_unlocked(&server, "vault-deleter").await;
        let account = make_account(
            &server,
            user.id,
            Source::Telegram,
            Source::Telegram.capabilities(),
        )
        .await;

        let (status, _) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/lock",
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        let (status, body) = server
            .json(json_request(
                Method::DELETE,
                &format!("/api/v1/accounts/{}", account.id),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::LOCKED, "{body}");
        assert!(
            server
                .state
                .db
                .get_bridge_account(user.id, account.id)
                .await
                .expect("account lookup")
                .is_some(),
            "a locked vault must not delete the account"
        );
    }

    #[tokio::test]
    async fn user_renamed_account_is_not_reverted_by_connection_events() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "renamer").await;
        let account = make_account(
            &server,
            user.id,
            Source::Telegram,
            Source::Telegram.capabilities(),
        )
        .await;
        let (status, body) = server
            .json(json_request(
                Method::PATCH,
                &format!("/api/v1/accounts/{}", account.id),
                &json!({"display_name": "Work bot"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (status, body) = server
            .json(account_event_request(
                "connection",
                user.id,
                account.id,
                Source::Telegram,
                "evt-rename-conn",
                json!({"state": "connected", "display_name": "Telegram Bot"}),
                &server.state.config.bridge_token_chat.clone(),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/accounts/{}", account.id),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["display_name"], "Work bot");
    }

    #[tokio::test]
    async fn account_events_cannot_be_spoofed_with_another_users_id() {
        let server = TestServer::new().await;
        let (owner_two_token, owner) =
            setup_plain(&server, "https://chat.example.com/", 2, "admin").await;
        let (token, member) = register_plain(&server, "member-two").await;
        let member_account = make_account(
            &server,
            member.id,
            Source::Telegram,
            Source::Telegram.capabilities(),
        )
        .await;

        // The member owns the account; sending the other user's id must still
        // resolve to the member, so the owner never sees the chat.
        let (status, body) = server
            .json(account_event_request(
                "chat",
                owner.id,
                member_account.id,
                Source::Telegram,
                "evt-spoof-owner",
                json!({"remote_id": "spoof-chat", "title": "Spoofed", "kind": "direct"}),
                &server.state.config.bridge_token_chat.clone(),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let member_storage = server.state.storage_for(&member).await.expect("storage");
        let member_chats = member_storage
            .list_chats_with_last_message()
            .await
            .expect("chats");
        assert!(
            member_chats.iter().any(|chat| chat.chat.title == "Spoofed"),
            "{member_chats:?}"
        );
        let owner_storage = server.state.storage_for(&owner).await.expect("storage");
        let owner_chats = owner_storage
            .list_chats_with_last_message()
            .await
            .expect("chats");
        assert!(
            owner_chats.iter().all(|chat| chat.chat.title != "Spoofed"),
            "{owner_chats:?}"
        );
        assert!(!owner_two_token.is_empty());
        assert!(!token.is_empty());
    }

    #[tokio::test]
    async fn legacy_whatsapp_events_without_an_account_still_apply() {
        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "legacy-owner").await;
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/internal/bridge/events",
                &json!({
                    "type": "chat",
                    "user_id": user.id,
                    "event_id": "evt-legacy-chat",
                    "timestamp": "2026-12-02T18:00:00Z",
                    "data": {"remote_id": "legacy-chat", "title": "Legacy", "kind": "direct"},
                }),
                Some(&server.state.config.bridge_token.clone()),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let storage = server.state.storage_for(&user).await.expect("storage");
        let chats = storage.list_chats_with_last_message().await.expect("chats");
        assert!(
            chats
                .iter()
                .any(|chat| chat.chat.title == "Legacy" && chat.chat.account_id.is_none()),
            "{chats:?}"
        );
    }

    #[tokio::test]
    async fn whatsapp_chat_events_sync_the_pinned_flag() {
        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "pin-owner").await;

        for (event_id, pinned) in [("evt-pin-on", true), ("evt-pin-off", false)] {
            let (status, body) = server
                .json(json_request(
                    Method::POST,
                    "/internal/bridge/events",
                    &json!({
                        "type": "chat",
                        "user_id": user.id,
                        "event_id": event_id,
                        "timestamp": "2026-12-02T18:00:00Z",
                        "data": {
                            "remote_id": "wa-pinned-chat",
                            "title": "Girlfriend",
                            "kind": "direct",
                            "pinned": pinned,
                        },
                    }),
                    Some(&server.state.config.bridge_token.clone()),
                ))
                .await;
            assert_eq!(status, StatusCode::OK, "{body}");

            let storage = server.state.storage_for(&user).await.expect("storage");
            let chat = storage
                .get_chat_by_remote_id_scoped("wa-pinned-chat", None)
                .await
                .expect("chat")
                .expect("row");
            assert_eq!(chat.pinned, pinned, "event {event_id}");
        }
    }

    #[tokio::test]
    async fn capability_rejection_threads_edits_polls() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "liz").await;
        let storage = server.state.storage_for(&user).await.expect("storage");

        // WhatsApp: threads not supported.
        let chat = seed_chat_source(&storage, "WA", Source::Whatsapp).await;
        let (status, body) = send_text(&server, &token, chat.id, json!({"thread_id": "t-1"})).await;
        assert!((400..500).contains(&status.as_u16()), "{body}");
        assert_eq!(body["error"]["code"], "unsupported_capability");

        // Instagram: edits not supported.
        let chat = seed_chat_source(&storage, "IG", Source::Instagram).await;
        let (status, body) = send_text(&server, &token, chat.id, json!({})).await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let message_id = body["id"].as_str().expect("id").to_owned();
        let (status, body) = server
            .json(json_request(
                Method::PATCH,
                &format!("/api/v1/messages/{message_id}"),
                &json!({"text": "edited"}),
                Some(&token),
            ))
            .await;
        assert!((400..500).contains(&status.as_u16()), "{body}");
        assert_eq!(body["error"]["code"], "unsupported_capability");

        // Threads on a source without threads rejected even if message ok.
        let chat = seed_chat_source(&storage, "IG2", Source::Instagram).await;
        let (status, body) = send_text(&server, &token, chat.id, json!({"thread_id": "t"})).await;
        assert!((400..500).contains(&status.as_u16()), "{body}");
        assert_eq!(body["error"]["code"], "unsupported_capability");
    }

    #[tokio::test]
    async fn capability_rejection_polls_when_source_disables_polls() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "mia").await;
        let caps = Capabilities {
            native_polls: false,
            local_polls: false,
            ..Capabilities::FULL
        };
        let account = make_account(&server, user.id, Source::Telegram, caps).await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: None,
                title: "No polls".to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
                source: Source::Telegram,
                account_id: Some(account.id),
            })
            .await
            .expect("chat");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{}/polls", chat.id),
                &json!({"question": "Lunch?", "options": ["a", "b"]}),
                Some(&token),
            ))
            .await;
        assert!((400..500).contains(&status.as_u16()), "{body}");
        assert_eq!(body["error"]["code"], "unsupported_capability");
    }

    #[tokio::test]
    async fn legacy_chat_adopts_the_single_connected_account_of_its_source() {
        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "poll-legacy").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("legacy-poll-chat".to_owned()),
                title: "Legacy poll".to_owned(),
                kind: ChatKind::Group,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("chat");

        // No account: the static WhatsApp matrix advertises native polls, but
        // there is no account to send them through.
        let (_, account, _) = chat_capabilities(&server.state, user.id, &chat)
            .await
            .expect("caps");
        assert!(account.is_none());

        // Exactly one connected WhatsApp account: it is unambiguous and is used.
        let first = make_account(
            &server,
            user.id,
            Source::Whatsapp,
            Source::Whatsapp.capabilities(),
        )
        .await;
        let (source, account, capabilities) = chat_capabilities(&server.state, user.id, &chat)
            .await
            .expect("caps");
        assert_eq!(source, Source::Whatsapp);
        assert_eq!(account.map(|account| account.id), Some(first.id));
        assert!(capabilities.native_polls);

        // A second account makes the owner ambiguous: never guess.
        make_account(
            &server,
            user.id,
            Source::Whatsapp,
            Source::Whatsapp.capabilities(),
        )
        .await;
        let (_, account, _) = chat_capabilities(&server.state, user.id, &chat)
            .await
            .expect("caps");
        assert!(account.is_none());
    }

    #[tokio::test]
    async fn legacy_whatsapp_chat_with_one_account_creates_a_native_poll() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "poll-native").await;
        make_account(
            &server,
            user.id,
            Source::Whatsapp,
            Source::Whatsapp.capabilities(),
        )
        .await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("legacy-native-poll".to_owned()),
                title: "Legacy native poll".to_owned(),
                kind: ChatKind::Group,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("chat");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{}/polls", chat.id),
                &json!({"question": "Lunch?", "options": ["a", "b"]}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        assert_eq!(body["poll"]["native"], true, "{body}");
        // A poll created without an explicit audience choice is public.
        assert_eq!(body["poll"]["anonymous"], false, "{body}");
    }

    #[tokio::test]
    async fn chat_payload_reports_native_polls_for_a_legacy_whatsapp_chat() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "poll-wire").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("legacy-wire-poll".to_owned()),
                title: "Legacy wire poll".to_owned(),
                kind: ChatKind::Group,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("chat");
        let uri = format!("/api/v1/chats/{}", chat.id);

        // No account: the poll would stay local.
        let (status, body) = server.json(get_request(&uri, &token)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["native_polls"], false, "{body}");

        // One connected WhatsApp account: the same fallback the poll endpoint
        // uses is reported on the wire.
        make_account(
            &server,
            user.id,
            Source::Whatsapp,
            Source::Whatsapp.capabilities(),
        )
        .await;
        let (status, body) = server.json(get_request(&uri, &token)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["native_polls"], true, "{body}");

        // The inbox list carries the flag too.
        let (status, body) = server.json(get_request("/api/v1/chats", &token)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let listed = body["chats"]
            .as_array()
            .expect("chats")
            .iter()
            .find(|entry| entry["id"] == chat.id.to_string())
            .expect("chat in list");
        assert_eq!(listed["native_polls"], true, "{body}");

        // A second account is ambiguous, so the flag goes back to false.
        make_account(
            &server,
            user.id,
            Source::Whatsapp,
            Source::Whatsapp.capabilities(),
        )
        .await;
        let (status, body) = server.json(get_request(&uri, &token)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["native_polls"], false, "{body}");
    }

    #[tokio::test]
    async fn legacy_whatsapp_chat_with_a_connected_session_reports_native_polls() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "poll-session").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("legacy-session-poll".to_owned()),
                title: "Legacy session poll".to_owned(),
                kind: ChatKind::Group,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("chat");
        let uri = format!("/api/v1/chats/{}", chat.id);

        // No stored status: the legacy session counts as disconnected.
        let (status, body) = server.json(get_request(&uri, &token)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["native_polls"], false, "{body}");

        // The same legacy session the vote path trusts makes polls native.
        server
            .state
            .db
            .upsert_whatsapp_status(
                user.id,
                WhatsAppConnectionState::Connected,
                Some("+15551234567"),
                None,
                now().timestamp_millis(),
            )
            .await
            .expect("whatsapp status");
        let (status, body) = server.json(get_request(&uri, &token)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["native_polls"], true, "{body}");

        // A disconnected session goes back to local polls.
        server
            .state
            .db
            .upsert_whatsapp_status(
                user.id,
                WhatsAppConnectionState::Disconnected,
                None,
                None,
                now().timestamp_millis(),
            )
            .await
            .expect("whatsapp status");
        let (status, body) = server.json(get_request(&uri, &token)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["native_polls"], false, "{body}");
    }

    #[tokio::test]
    async fn legacy_whatsapp_poll_send_carries_the_poll_payload() {
        let (bridge_url, captured) = mock_whatsapp_poll_bridge().await;
        let server = TestServer::with_config(|config| {
            config.bridge_url = bridge_url;
        })
        .await;
        let (token, user) = register_plain(&server, "poll-legacy-send").await;
        server
            .state
            .db
            .upsert_whatsapp_status(
                user.id,
                WhatsAppConnectionState::Connected,
                None,
                None,
                now().timestamp_millis(),
            )
            .await
            .expect("whatsapp status");
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("legacy-send-poll".to_owned()),
                title: "Legacy send poll".to_owned(),
                kind: ChatKind::Group,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("chat");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{}/polls", chat.id),
                &json!({"question": "Lunch?", "options": ["a", "b"]}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        assert_eq!(body["poll"]["native"], true, "{body}");

        let sends = captured.lock().expect("capture lock").session_sends.clone();
        assert_eq!(sends.len(), 1, "one poll should reach the legacy session");
        assert_eq!(sends[0].0, user.id.to_string());
        assert_eq!(sends[0].1["poll"]["question"], "Lunch?", "{sends:?}");

        // A plain text message on the same path must not grow a poll field.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{}/messages", chat.id),
                &json!({"text": "hello"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let sends = captured.lock().expect("capture lock").session_sends.clone();
        assert_eq!(sends.len(), 2);
        assert!(sends[1].1.get("poll").is_none(), "{sends:?}");
    }

    #[tokio::test]
    async fn polls_create_validate_vote_close_and_ws() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "oli").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat_source(&storage, "Local", Source::Whatsapp).await;

        let mut rx = server.state.ws.subscribe();

        // Validation failures.
        for bad in [
            json!({"question": "   ", "options": ["a", "b"]}),
            json!({"question": "ok", "options": ["a"]}),
            json!({"question": "ok", "options": ["a", "a"]}),
            json!({"question": "ok", "options": ["a", " "]}),
            json!({"question": "ok", "options": ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k"]}),
            json!({"question": "ok", "options": ["a", "b"], "expires_at": "2000-01-01T00:00:00Z"}),
        ] {
            let (status, body) = server
                .json(json_request(
                    Method::POST,
                    &format!("/api/v1/chats/{}/polls", chat.id),
                    &bad,
                    Some(&token),
                ))
                .await;
            assert_eq!(status, StatusCode::BAD_REQUEST, "{bad} -> {body}");
        }

        // Create a valid local poll (multiple=false).
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{}/polls", chat.id),
                &json!({"question": "Pick one", "options": ["red", "blue"], "multiple": false}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let message_id = body["id"].as_str().expect("id").to_owned();
        let options = body["poll"]["options"].as_array().expect("options").clone();
        let opt0 = options[0]["id"].as_str().expect("opt").to_owned();
        let opt1 = options[1]["id"].as_str().expect("opt").to_owned();
        assert_eq!(body["kind"], "poll");
        assert_eq!(body["poll"]["native"], false);

        // poll.updated broadcast on create.
        let mut saw_poll_updated = false;
        while let Ok(event) = rx.try_recv() {
            let payload: Value = serde_json::from_str(&event.payload).expect("json");
            if payload["type"] == "poll.updated" {
                saw_poll_updated = true;
            }
        }
        assert!(saw_poll_updated);

        // GET poll.
        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/messages/{message_id}/poll"),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["question"], "Pick one");

        // multiple=false rejects >1 option.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/messages/{message_id}/vote"),
                &json!({"option_ids": [opt0, opt1]}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");

        // Vote ok.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/messages/{message_id}/vote"),
                &json!({"option_ids": [opt0]}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["totals"].as_array().expect("totals").len(), 2);

        // A re-vote replaces the ballot; it is not a second vote.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/messages/{message_id}/vote"),
                &json!({"option_ids": [opt1]}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["totals"][0]["count"], 0, "{body}");
        assert_eq!(body["totals"][1]["count"], 1, "{body}");
        assert_eq!(body["votes"].as_array().expect("votes").len(), 1, "{body}");

        // An empty ballot is a retraction: no vote, zero totals, still open.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/messages/{message_id}/vote"),
                &json!({"option_ids": []}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["totals"][0]["count"], 0, "{body}");
        assert_eq!(body["totals"][1]["count"], 0, "{body}");
        assert!(
            body["votes"].as_array().expect("votes").is_empty(),
            "{body}"
        );

        // An unknown option is still invalid, even as a change.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/messages/{message_id}/vote"),
                &json!({"option_ids": ["nope"]}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
        assert_eq!(body["error"]["code"], "bad_request");

        // Close then vote -> poll_closed.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/messages/{message_id}/poll/close"),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["closed"], true);

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/messages/{message_id}/vote"),
                &json!({"option_ids": [opt1]}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CONFLICT, "{body}");
        assert_eq!(body["error"]["code"], "poll_closed");
    }

    #[tokio::test]
    async fn native_poll_vote_rejected() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "nat").await;
        let account = make_account(
            &server,
            user.id,
            Source::Telegram,
            Source::Telegram.capabilities(),
        )
        .await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: None,
                title: "Native".to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
                source: Source::Telegram,
                account_id: Some(account.id),
            })
            .await
            .expect("chat");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{}/polls", chat.id),
                &json!({"question": "Native?", "options": ["yes", "no"]}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        assert_eq!(body["poll"]["native"], true, "{body}");
        let message_id = body["id"].as_str().expect("id").to_owned();
        let opt = body["poll"]["options"][0]["id"]
            .as_str()
            .expect("opt")
            .to_owned();

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/messages/{message_id}/vote"),
                &json!({"option_ids": [opt]}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CONFLICT, "{body}");
        assert_eq!(body["error"]["code"], "unsupported_capability");
    }

    #[tokio::test]
    async fn whatsapp_native_poll_vote_is_cast_by_the_bridge() {
        let (bridge_url, captured) = mock_whatsapp_poll_bridge().await;
        let server = TestServer::with_config(|config| {
            config.bridge_url = bridge_url;
        })
        .await;
        let (token, user) = register_plain(&server, "wa-voter").await;
        let account = make_account(
            &server,
            user.id,
            Source::Whatsapp,
            Source::Whatsapp.capabilities(),
        )
        .await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("1203630@g.us".to_owned()),
                title: "Lunch".to_owned(),
                kind: ChatKind::Group,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: Some(account.id),
            })
            .await
            .expect("chat");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{}/polls", chat.id),
                &json!({"question": "Lunch?", "options": ["Pizza", "Sushi"]}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        assert_eq!(body["poll"]["native"], true, "{body}");
        let message_id: Uuid = body["id"].as_str().expect("id").parse().expect("uuid");
        let option = body["poll"]["options"][1]["id"]
            .as_str()
            .expect("opt")
            .to_owned();
        {
            let sent = captured.lock().expect("capture").sends.clone();
            assert_eq!(sent.len(), 1, "{sent:?}");
            assert_eq!(sent[0]["kind"], "poll");
            assert_eq!(sent[0]["remote_id"], "1203630@g.us");
            assert_eq!(sent[0]["poll"]["native"], true);
        }

        let mut rx = server.state.ws.subscribe();
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/messages/{message_id}/vote"),
                &json!({"option_ids": [option]}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        // The ballot reaches the bridge as the paired account, pointing at the
        // WhatsApp message id and the trusted option ids.
        let votes = captured.lock().expect("capture").votes.clone();
        assert_eq!(votes.len(), 1, "{votes:?}");
        assert_eq!(votes[0]["remote_id"], "1203630@g.us");
        assert_eq!(votes[0]["message_remote_id"], "wa-poll-1");
        assert_eq!(votes[0]["option_ids"], json!([option]));

        // The local ballot is stored so the UI can show the choice and refuse
        // a second vote, without inventing a voter on an anonymous poll.
        let poll = storage
            .get_poll(message_id)
            .await
            .expect("poll")
            .expect("row");
        assert_eq!(poll.votes.len(), 1, "{poll:?}");
        assert_eq!(poll.votes[0].voter_id, user.id.to_string());
        assert_eq!(poll.votes[0].option_id, option);
        // The count itself is the network's: the local vote is not added on
        // top, the bridge reports the tally that already includes it.
        assert_eq!(poll.totals.len(), 2, "{poll:?}");
        assert_eq!(poll.totals[1].count, 0, "{poll:?}");

        // The vote is published without a refetch.
        let poll_update = {
            let mut found = None;
            while let Ok(event) = rx.try_recv() {
                let payload: Value = serde_json::from_str(&event.payload).expect("json");
                if payload["type"] == "poll.updated" {
                    found = Some(payload);
                }
            }
            found
        };
        assert!(poll_update.is_some(), "vote must broadcast poll.updated");
    }

    /// A vote the server refuses must not reach WhatsApp first: after the poll
    /// is closed, the bridge sees no ballot at all.
    #[tokio::test]
    async fn native_poll_vote_is_validated_before_casting() {
        let (bridge_url, captured) = mock_whatsapp_poll_bridge().await;
        let server = TestServer::with_config(|config| {
            config.bridge_url = bridge_url;
        })
        .await;
        let (token, user) = register_plain(&server, "wa-order").await;
        let account = make_account(
            &server,
            user.id,
            Source::Whatsapp,
            Source::Whatsapp.capabilities(),
        )
        .await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("1203630@g.us".to_owned()),
                title: "Lunch".to_owned(),
                kind: ChatKind::Group,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: Some(account.id),
            })
            .await
            .expect("chat");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{}/polls", chat.id),
                &json!({"question": "Lunch?", "options": ["Pizza", "Sushi"]}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let message_id = body["id"].as_str().expect("id").to_owned();
        let option = body["poll"]["options"][1]["id"]
            .as_str()
            .expect("opt")
            .to_owned();

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/messages/{message_id}/poll/close"),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/messages/{message_id}/vote"),
                &json!({"option_ids": [option]}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CONFLICT, "{body}");
        assert_eq!(body["error"]["code"], "poll_closed");
        assert!(
            captured.lock().expect("capture").votes.is_empty(),
            "a refused vote must not reach the bridge"
        );
    }

    /// A WhatsApp deployment without account rows keeps its chats on the bridge
    /// session. A native poll received there must vote through
    /// `/sessions/:userId/messages/vote` — the same path mute and reactions use.
    #[tokio::test]
    async fn session_backed_native_poll_vote_uses_the_whatsapp_session() {
        let (bridge_url, captured) = mock_whatsapp_poll_bridge().await;
        let server = TestServer::with_config(|config| {
            config.bridge_url = bridge_url;
        })
        .await;
        let (token, user) = register_plain(&server, "wa-session-voter").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("1203630@g.us".to_owned()),
                title: "Lunch".to_owned(),
                kind: ChatKind::Group,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("chat");
        let poll = Poll {
            id: Uuid::new_v4(),
            question: "Lunch?".to_owned(),
            options: vec![
                PollOption {
                    id: "a".to_owned(),
                    text: "Pizza".to_owned(),
                },
                PollOption {
                    id: "b".to_owned(),
                    text: "Sushi".to_owned(),
                },
            ],
            multiple: false,
            anonymous: true,
            expires_at: None,
            closed: false,
            native: true,
            counts_partial: false,
            votes: Vec::new(),
            voters: Vec::new(),
            totals: Vec::new(),
        };
        let message = storage
            .insert_message(NewMessage {
                id: None,
                chat_id: chat.id,
                remote_id: Some("wa-poll-1".to_owned()),
                sender_id: Some("15550001111@s.whatsapp.net".to_owned()),
                sender_name: Some("Anna".to_owned()),
                sender_avatar: None,
                direction: Direction::Incoming,
                kind: MessageKind::Poll,
                text: Some("Lunch?".to_owned()),
                media_id: None,
                timestamp: now(),
                view_once: false,
                reply_to: None,
                status: DeliveryStatus::Delivered,
                raw_metadata: None,
                poll: Some(poll),
                thread_id: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("message");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/messages/{}/vote", message.id),
                &json!({"option_ids": ["b"]}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        // The ballot went through the session route, not the account route, and
        // carries the WhatsApp ids the bridge needs to seal the poll update.
        {
            let captured = captured.lock().expect("capture");
            assert!(captured.votes.is_empty(), "{:?}", captured.votes);
            assert_eq!(
                captured.session_votes.len(),
                1,
                "{:?}",
                captured.session_votes
            );
            let (session_user, body) = &captured.session_votes[0];
            assert_eq!(session_user, &user.id.to_string());
            assert_eq!(body["remote_id"], "1203630@g.us");
            assert_eq!(body["message_remote_id"], "wa-poll-1");
            assert_eq!(body["option_ids"], json!(["b"]));
            assert!(
                body["poll_timestamp_ms"].as_i64().is_some(),
                "the poll message timestamp anchors history recovery: {body}"
            );
        }

        // The local ballot is stored so the card settles instead of offering a
        // second tap; the network's tally is still the bridge's to publish.
        let poll = storage
            .get_poll(message.id)
            .await
            .expect("poll")
            .expect("row");
        assert_eq!(poll.votes.len(), 1, "{poll:?}");
        assert_eq!(poll.votes[0].voter_id, user.id.to_string());
        assert_eq!(poll.votes[0].option_id, "b");
    }

    /// A native poll that never reached WhatsApp has no remote target, so it
    /// keeps the storage refusal instead of storing a phantom ballot.
    #[tokio::test]
    async fn native_poll_vote_without_remote_id_is_rejected() {
        let (bridge_url, captured) = mock_whatsapp_poll_bridge().await;
        let server = TestServer::with_config(|config| {
            config.bridge_url = bridge_url;
        })
        .await;
        let (token, user) = register_plain(&server, "wa-undelivered").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("1203630@g.us".to_owned()),
                title: "Lunch".to_owned(),
                kind: ChatKind::Group,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("chat");
        let poll = Poll {
            id: Uuid::new_v4(),
            question: "Lunch?".to_owned(),
            options: vec![
                PollOption {
                    id: "a".to_owned(),
                    text: "Pizza".to_owned(),
                },
                PollOption {
                    id: "b".to_owned(),
                    text: "Sushi".to_owned(),
                },
            ],
            multiple: false,
            anonymous: true,
            expires_at: None,
            closed: false,
            native: true,
            counts_partial: false,
            votes: Vec::new(),
            voters: Vec::new(),
            totals: Vec::new(),
        };
        let message = storage
            .insert_message(NewMessage {
                id: None,
                chat_id: chat.id,
                // The send failed, so the poll never got a WhatsApp message id.
                remote_id: None,
                sender_id: Some(user.id.to_string()),
                sender_name: Some(user.username.clone()),
                sender_avatar: None,
                direction: Direction::Outgoing,
                kind: MessageKind::Poll,
                text: Some("Lunch?".to_owned()),
                media_id: None,
                timestamp: now(),
                view_once: false,
                reply_to: None,
                status: DeliveryStatus::Failed,
                raw_metadata: None,
                poll: Some(poll),
                thread_id: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("message");

        assert_eq!(
            storage.get_remote_id(message.id).await.expect("remote id"),
            None,
            "the fixture must not have a WhatsApp message id"
        );
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/messages/{}/vote", message.id),
                &json!({"option_ids": ["b"]}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CONFLICT, "{body}");
        assert_eq!(body["error"]["code"], "unsupported_capability");
        assert!(
            captured.lock().expect("capture").session_votes.is_empty(),
            "no ballot may be sent without a remote message id"
        );
    }

    #[tokio::test]
    async fn native_poll_tally_from_the_bridge_is_stored_and_broadcast() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "wa-tally").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("1203630@g.us".to_owned()),
                title: "Lunch".to_owned(),
                kind: ChatKind::Group,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("chat");

        let poll = Poll {
            id: Uuid::new_v4(),
            question: "Lunch?".to_owned(),
            options: vec![
                PollOption {
                    id: "a".to_owned(),
                    text: "Pizza".to_owned(),
                },
                PollOption {
                    id: "b".to_owned(),
                    text: "Sushi".to_owned(),
                },
            ],
            multiple: false,
            anonymous: true,
            expires_at: None,
            closed: false,
            native: true,
            counts_partial: false,
            votes: Vec::new(),
            voters: Vec::new(),
            totals: Vec::new(),
        };
        let message = storage
            .insert_message(NewMessage {
                id: None,
                chat_id: chat.id,
                remote_id: Some("wa-poll-1".to_owned()),
                sender_id: Some("15550001111@s.whatsapp.net".to_owned()),
                sender_name: Some("Anna".to_owned()),
                sender_avatar: None,
                direction: Direction::Incoming,
                kind: MessageKind::Poll,
                text: Some("Lunch?".to_owned()),
                media_id: None,
                timestamp: now(),
                view_once: false,
                reply_to: None,
                status: DeliveryStatus::Delivered,
                raw_metadata: None,
                poll: Some(poll.clone()),
                thread_id: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("message");
        assert_eq!(message_preview(&message).as_deref(), Some("Poll: Lunch?"));

        let mut rx = server.state.ws.subscribe();
        let (status, body) = server
            .json(bridge_event(
                &server,
                "poll_update",
                user.id,
                "evt-poll-tally",
                json!({
                    "chat_remote_id": "1203630@g.us",
                    "message_remote_id": "wa-poll-1",
                    "poll": {
                        "id": poll.id,
                        "question": "Lunch?",
                        "options": [
                            {"id": "a", "text": "Pizza"},
                            {"id": "b", "text": "Sushi"},
                        ],
                        "multiple": false,
                        "anonymous": true,
                        "expires_at": null,
                        "closed": false,
                        "native": true,
                        "counts_partial": true,
                        "votes": [],
                        "totals": [
                            {"option_id": "a", "count": 4},
                            {"option_id": "b", "count": 2},
                        ],
                    },
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        // The aggregate must survive storage: `recompute_totals` may not
        // rebuild it from the empty local vote list.
        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/messages/{}/poll", message.id),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["totals"][0]["count"], 4, "{body}");
        assert_eq!(body["totals"][1]["count"], 2, "{body}");
        assert_eq!(body["counts_partial"], true, "{body}");

        let mut broadcast = None;
        while let Ok(event) = rx.try_recv() {
            let payload: Value = serde_json::from_str(&event.payload).expect("json");
            if payload["type"] == "poll.updated" {
                broadcast = Some(payload);
            }
        }
        let broadcast = broadcast.expect("poll.updated broadcast");
        assert_eq!(broadcast["data"]["poll"]["totals"][0]["count"], 4);
        assert_eq!(broadcast["data"]["poll"]["totals"][1]["count"], 2);
    }

    /// A native poll whose tally this bridge could not count must be stored as
    /// *unknown*, and `counts_partial` is the whole representation: zero totals
    /// with the flag mean "we saw nothing", zero totals without it mean "nobody
    /// voted". That is why no nullable count was added — the existing flag
    /// already carries the distinction.
    #[tokio::test]
    async fn native_poll_unknown_tally_is_not_stored_as_a_confident_zero() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "wa-unknown").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("1203630@g.us".to_owned()),
                title: "Lunch".to_owned(),
                kind: ChatKind::Group,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("chat");

        let poll = Poll {
            id: Uuid::new_v4(),
            question: "Lunch?".to_owned(),
            options: vec![
                PollOption {
                    id: "a".to_owned(),
                    text: "Pizza".to_owned(),
                },
                PollOption {
                    id: "b".to_owned(),
                    text: "Sushi".to_owned(),
                },
            ],
            multiple: false,
            anonymous: true,
            expires_at: None,
            closed: false,
            native: true,
            counts_partial: false,
            votes: Vec::new(),
            voters: Vec::new(),
            totals: Vec::new(),
        };
        let message = storage
            .insert_message(NewMessage {
                id: None,
                chat_id: chat.id,
                remote_id: Some("wa-poll-unknown".to_owned()),
                sender_id: Some("15550001111@s.whatsapp.net".to_owned()),
                sender_name: Some("Anna".to_owned()),
                sender_avatar: None,
                direction: Direction::Incoming,
                kind: MessageKind::Poll,
                text: Some("Lunch?".to_owned()),
                media_id: None,
                timestamp: now(),
                view_once: false,
                reply_to: None,
                status: DeliveryStatus::Delivered,
                raw_metadata: None,
                poll: Some(poll.clone()),
                thread_id: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("message");

        // History imported the poll, but WhatsApp never sent this device the
        // ballots: the bridge reports zero totals *and* the partial flag.
        let (status, body) = server
            .json(bridge_event(
                &server,
                "poll_update",
                user.id,
                "evt-poll-unknown",
                json!({
                    "chat_remote_id": "1203630@g.us",
                    "message_remote_id": "wa-poll-unknown",
                    "poll": {
                        "id": poll.id,
                        "question": "Lunch?",
                        "options": [
                            {"id": "a", "text": "Pizza"},
                            {"id": "b", "text": "Sushi"},
                        ],
                        "multiple": false,
                        "anonymous": true,
                        "expires_at": null,
                        "closed": false,
                        "native": true,
                        "counts_partial": true,
                        "votes": [],
                        "totals": [
                            {"option_id": "a", "count": 0},
                            {"option_id": "b", "count": 0},
                        ],
                    },
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/messages/{}/poll", message.id),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(
            body["counts_partial"], true,
            "an uncounted tally must stay marked: {body}"
        );
        assert_eq!(body["totals"][0]["count"], 0, "{body}");
        assert_eq!(body["totals"][1]["count"], 0, "{body}");
    }

    #[tokio::test]
    async fn replayed_poll_message_refreshes_the_tally_without_dropping_own_vote() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "wa-replay").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("1203630@g.us".to_owned()),
                title: "Lunch".to_owned(),
                kind: ChatKind::Group,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("chat");

        let poll = Poll {
            id: Uuid::new_v4(),
            question: "Lunch?".to_owned(),
            options: vec![
                PollOption {
                    id: "a".to_owned(),
                    text: "Pizza".to_owned(),
                },
                PollOption {
                    id: "b".to_owned(),
                    text: "Sushi".to_owned(),
                },
            ],
            multiple: false,
            anonymous: true,
            expires_at: None,
            closed: false,
            native: true,
            counts_partial: false,
            votes: vec![PollVote {
                option_id: "a".to_owned(),
                voter_id: user.id.to_string(),
                voter_name: Some(user.username.clone()),
                at: now(),
            }],
            voters: Vec::new(),
            totals: Vec::new(),
        };
        let message = storage
            .insert_message(NewMessage {
                id: None,
                chat_id: chat.id,
                remote_id: Some("wa-poll-replay".to_owned()),
                sender_id: Some("me".to_owned()),
                sender_name: Some(user.username.clone()),
                sender_avatar: None,
                direction: Direction::Outgoing,
                kind: MessageKind::Poll,
                text: Some("Lunch?".to_owned()),
                media_id: None,
                timestamp: now(),
                view_once: false,
                reply_to: None,
                status: DeliveryStatus::Sent,
                raw_metadata: None,
                poll: Some(poll.clone()),
                thread_id: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("message");

        // A reconnect replays the poll creation message with the ballots the
        // bridge could recover from history.
        let (status, body) = server
            .json(bridge_event(
                &server,
                "message",
                user.id,
                "evt-poll-replay",
                json!({
                    "chat": {
                        "remote_id": "1203630@g.us",
                        "title": "Lunch",
                        "kind": "group",
                    },
                    "message": {
                        "remote_id": "wa-poll-replay",
                        "sender_remote_id": "me",
                        "timestamp": "2026-12-02T18:00:00Z",
                        "direction": "outgoing",
                        "kind": "poll",
                        "view_once": false,
                        "historical": true,
                        "poll": {
                            "id": poll.id,
                            "question": "Lunch?",
                            "options": [
                                {"id": "a", "text": "Pizza"},
                                {"id": "b", "text": "Sushi"},
                            ],
                            "multiple": false,
                            "anonymous": true,
                            "expires_at": null,
                            "closed": false,
                            "native": true,
                            "counts_partial": true,
                            "votes": [],
                            "totals": [
                                {"option_id": "a", "count": 3},
                                {"option_id": "b", "count": 2},
                            ],
                        },
                    },
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let stored = storage
            .get_poll(message.id)
            .await
            .expect("poll")
            .expect("row");
        assert_eq!(stored.totals[0].count, 3, "{stored:?}");
        assert_eq!(stored.totals[1].count, 2, "{stored:?}");
        assert!(stored.counts_partial, "{stored:?}");
        // The recovered tally never erases the ballot cast from ppipac.
        assert_eq!(stored.votes.len(), 1, "{stored:?}");
        assert_eq!(stored.votes[0].option_id, "a");

        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/messages/{}/poll", message.id),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["totals"][0]["count"], 3, "{body}");
    }

    /* ----------------------------------------------------------------- */
    /* Account-scoped bridge media                                       */
    /* ----------------------------------------------------------------- */
    #[tokio::test]
    async fn account_scoped_bridge_media_cross_account_read_denied() {
        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "mel").await;
        let a = make_account(
            &server,
            user.id,
            Source::Telegram,
            Source::Telegram.capabilities(),
        )
        .await;
        let b = make_account(
            &server,
            user.id,
            Source::Telegram,
            Source::Telegram.capabilities(),
        )
        .await;
        let storage = server.state.storage_for(&user).await.expect("storage");

        // Media owned by a chat under account A.
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: None,
                title: "Media".to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
                source: Source::Telegram,
                account_id: Some(a.id),
            })
            .await
            .expect("chat");
        let media = storage
            .insert_media(
                crate::models::NewMedia {
                    id: None,
                    kind: crate::models::MediaKind::Image,
                    mime_type: "image/png".to_owned(),
                    file_name: Some("x.png".to_owned()),
                    width: None,
                    height: None,
                    duration_ms: None,
                    view_once: false,
                    ephemeral: false,
                    expires_at: None,
                    waveform: None,
                    transcription: None,
                    transcription_status: None,
                },
                &tiny_png(),
            )
            .await
            .expect("media");
        storage
            .insert_message(NewMessage {
                id: None,
                chat_id: chat.id,
                remote_id: Some("m-media".to_owned()),
                sender_id: Some("bob".to_owned()),
                sender_name: None,
                sender_avatar: None,
                direction: Direction::Incoming,
                kind: MessageKind::Image,
                text: None,
                media_id: Some(media.id),
                timestamp: now(),
                view_once: false,
                reply_to: None,
                status: DeliveryStatus::Delivered,
                raw_metadata: None,
                poll: None,
                thread_id: None,
                source: Source::Telegram,
                account_id: Some(a.id),
            })
            .await
            .expect("message");

        let chat_token = &server.state.config.bridge_token_chat;
        let a_url = format!("/internal/accounts/{}/media/{}", a.id, media.id);
        let b_url = format!("/internal/accounts/{}/media/{}", b.id, media.id);

        // Owning account (correct group) can read.
        let (status, _h, bytes) = server.raw(get_request(&a_url, chat_token)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(bytes, tiny_png());

        // Cross-account read denied even with correct group token.
        let (status, _h, _body) = server.raw(get_request(&b_url, chat_token)).await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        // Wrong group token denied.
        let (status, _h, _body) = server
            .raw(get_request(
                &a_url,
                &server.state.config.bridge_token_meta.clone(),
            ))
            .await;
        assert_eq!(status, StatusCode::FORBIDDEN);

        // Unknown media id -> not found.
        let (status, _h, _body) = server
            .raw(get_request(
                &format!("/internal/accounts/{}/media/{}", a.id, Uuid::new_v4()),
                chat_token,
            ))
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn account_and_connection_and_qr_ws_events() {
        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "wes").await;
        let account = make_account(
            &server,
            user.id,
            Source::Telegram,
            Source::Telegram.capabilities(),
        )
        .await;
        let token = server.state.config.bridge_token_chat.clone();

        let mut rx = server.state.ws.subscribe();

        // connection event -> account status update + "connection" + "account.updated".
        let (status, _b) = server
            .json(account_event_request(
                "connection",
                user.id,
                account.id,
                Source::Telegram,
                "evt-conn-1",
                json!({"state": "connected", "remote_account_id": "tg-42", "last_error": null}),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK);

        let mut saw_connection = false;
        let mut saw_account_updated = false;
        while let Ok(event) = rx.try_recv() {
            let payload: Value = serde_json::from_str(&event.payload).expect("json");
            match payload["type"].as_str() {
                Some("connection") => saw_connection = true,
                Some("account.updated") => saw_account_updated = true,
                _ => {}
            }
        }
        assert!(saw_connection);
        assert!(saw_account_updated);

        let stored = server
            .state
            .db
            .get_bridge_account(user.id, account.id)
            .await
            .expect("account lookup")
            .expect("account");
        assert_eq!(stored.remote_account_id.as_deref(), Some("tg-42"));

        // A later status-only event must not wipe the stored remote id.
        let (status, _b) = server
            .json(account_event_request(
                "connection",
                user.id,
                account.id,
                Source::Telegram,
                "evt-conn-2",
                json!({"state": "connected", "last_error": null}),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        let stored = server
            .state
            .db
            .get_bridge_account(user.id, account.id)
            .await
            .expect("account lookup")
            .expect("account");
        assert_eq!(stored.remote_account_id.as_deref(), Some("tg-42"));

        // qr event -> "qr" broadcast with account scope.
        let (status, _b) = server
            .json(account_event_request(
                "qr",
                user.id,
                account.id,
                Source::Telegram,
                "evt-qr-1",
                json!({"qr": "otpauth://example", "expires_at": "2026-12-02T18:05:00Z"}),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK);

        let mut saw_qr = false;
        while let Ok(event) = rx.try_recv() {
            let payload: Value = serde_json::from_str(&event.payload).expect("json");
            if payload["type"] == "qr" {
                saw_qr = true;
                assert_eq!(payload["data"]["account_id"], account.id.to_string());
            }
        }
        assert!(saw_qr);
    }
    /* ----------------------------------------------------------------- */
    /* Reaction + thread integration tests                               */
    /* ----------------------------------------------------------------- */

    async fn seed_threaded_message(
        storage: &UserStorage,
        chat_id: Uuid,
        remote_id: &str,
        text: &str,
        thread_id: Option<&str>,
        timestamp: DateTime<Utc>,
        source: Source,
    ) -> Message {
        storage
            .insert_message(NewMessage {
                id: None,
                chat_id,
                remote_id: Some(remote_id.to_owned()),
                sender_id: Some("bob".to_owned()),
                sender_name: Some("Bob".to_owned()),
                sender_avatar: None,
                direction: Direction::Incoming,
                kind: MessageKind::Text,
                text: Some(text.to_owned()),
                media_id: None,
                timestamp,
                view_once: false,
                reply_to: None,
                status: DeliveryStatus::Delivered,
                raw_metadata: None,
                poll: None,
                thread_id: thread_id.map(str::to_owned),
                source,
                account_id: None,
            })
            .await
            .expect("message")
    }

    fn count_message_updated(
        rx: &mut tokio::sync::broadcast::Receiver<crate::ws::ServerEvent>,
        message_id: Uuid,
    ) -> usize {
        let mut count = 0;
        while let Ok(event) = rx.try_recv() {
            let payload: Value = serde_json::from_str(&event.payload).expect("json");
            if payload["type"] == "message.updated"
                && payload["data"]["message"]["id"] == message_id.to_string()
            {
                count += 1;
            }
        }
        count
    }

    #[tokio::test]
    async fn react_add_then_toggle_removes_and_emits_message_updated() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "alice").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat_source(&storage, "Reactions", Source::Discord).await;
        let message = seed_message(&storage, chat.id, "remote-1", "hi").await;

        let mut rx = server.state.ws.subscribe();

        // Add a reaction (toggle when `remove` omitted; nothing present -> add).
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/messages/{}/react", message.id),
                &json!({"emoji": "👍"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let reactions = body["reactions"].as_array().expect("reactions");
        assert_eq!(reactions.len(), 1, "{body}");
        assert_eq!(reactions[0]["emoji"], "👍");
        assert_eq!(reactions[0]["sender_id"], user.id.to_string());
        assert!(
            count_message_updated(&mut rx, message.id) >= 1,
            "message.updated not emitted on add"
        );

        // Toggle (omit `remove`) removes it.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/messages/{}/react", message.id),
                &json!({"emoji": "👍"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert!(
            body["reactions"].as_array().expect("reactions").is_empty(),
            "{body}"
        );
        assert!(
            count_message_updated(&mut rx, message.id) >= 1,
            "message.updated not emitted on toggle-remove"
        );
    }

    #[tokio::test]
    async fn react_explicit_remove_flag_adds_and_removes_without_duplicates() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "cara").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat_source(&storage, "Reactions", Source::Discord).await;
        let message = seed_message(&storage, chat.id, "remote-1", "hi").await;
        let url = format!("/api/v1/messages/{}/react", message.id);

        // remove=false adds.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &url,
                &json!({"emoji": "🎉", "remove": false}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["reactions"].as_array().unwrap().len(), 1);

        // remove=false again does not duplicate.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &url,
                &json!({"emoji": "🎉", "remove": false}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let reactions = body["reactions"].as_array().unwrap();
        assert_eq!(reactions.len(), 1, "duplicate reaction added: {body}");
        assert_eq!(reactions[0]["sender_id"], user.id.to_string());

        // remove=true removes.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &url,
                &json!({"emoji": "🎉", "remove": true}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert!(body["reactions"].as_array().unwrap().is_empty(), "{body}");

        // remove=true when nothing present is a no-op.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &url,
                &json!({"emoji": "🎉", "remove": true}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert!(body["reactions"].as_array().unwrap().is_empty(), "{body}");

        // A different emoji from the same user replaces the first one, as in
        // WhatsApp; one person never has two chips.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &url,
                &json!({"emoji": "🎉", "remove": false}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &url,
                &json!({"emoji": "🔥", "remove": false}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let reactions = body["reactions"].as_array().unwrap();
        assert_eq!(reactions.len(), 1, "{body}");
        assert_eq!(reactions[0]["emoji"], "🔥", "{body}");
    }

    #[tokio::test]
    async fn react_bridge_failure_is_surfaced_and_local_state_unchanged() {
        let server = TestServer::with_config(|config| {
            config.bridge_chat_url = "http://127.0.0.1:1".to_owned();
        })
        .await;
        let (token, user) = register_plain(&server, "frank").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("remote-chat".to_owned()),
                title: "Reactions".to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
                source: Source::Discord,
                account_id: None,
            })
            .await
            .expect("chat");
        let message = seed_message(&storage, chat.id, "remote-1", "hi").await;

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/messages/{}/react", message.id),
                &json!({"emoji": "👍"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_GATEWAY, "{body}");

        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{}/messages", chat.id),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert!(
            body["messages"][0]["reactions"]
                .as_array()
                .unwrap()
                .is_empty(),
            "a failed bridge reaction must not be stored locally: {body}"
        );
    }

    #[tokio::test]
    async fn reacting_to_deleted_message_is_400() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "dan").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat_source(&storage, "Reactions", Source::Discord).await;
        let message = seed_message(&storage, chat.id, "remote-1", "hi").await;
        storage
            .mark_deleted(message.id, None)
            .await
            .expect("delete");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/messages/{}/react", message.id),
                &json!({"emoji": "👍"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    }

    #[tokio::test]
    async fn reacting_with_empty_or_oversized_emoji_is_400() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "erin").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat_source(&storage, "Reactions", Source::Discord).await;
        let message = seed_message(&storage, chat.id, "remote-1", "hi").await;
        let url = format!("/api/v1/messages/{}/react", message.id);

        let oversized = "x".repeat(65);
        for bad in ["", "   ", "\t\n", oversized.as_str()] {
            let (status, body) = server
                .json(json_request(
                    Method::POST,
                    &url,
                    &json!({"emoji": bad}),
                    Some(&token),
                ))
                .await;
            assert_eq!(status, StatusCode::BAD_REQUEST, "emoji={bad:?} -> {body}");
        }

        // No reaction should have been recorded.
        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{}/messages", chat.id),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert!(
            body["messages"][0]["reactions"]
                .as_array()
                .unwrap()
                .is_empty(),
            "{body}"
        );
    }

    #[tokio::test]
    async fn reacting_on_source_without_reaction_capability_is_409() {
        // Reactions can be disabled per account; construct such a chat and
        // verify capability enforcement (409 unsupported_capability).
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "fay").await;
        let caps = Capabilities {
            reactions: false,
            ..Capabilities::FULL
        };
        let account = make_account(&server, user.id, Source::Discord, caps).await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: None,
                title: "No reactions".to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
                source: Source::Discord,
                account_id: Some(account.id),
            })
            .await
            .expect("chat");
        let message = seed_message(&storage, chat.id, "remote-1", "hi").await;

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/messages/{}/react", message.id),
                &json!({"emoji": "👍"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CONFLICT, "{body}");
        assert_eq!(body["error"]["code"], "unsupported_capability", "{body}");
    }

    /// Seeds a chat with interleaved threads. Returns `(chat, t1_ids_newest_first, total)`.
    async fn seed_thread_set(storage: &UserStorage, source: Source) -> (Chat, Vec<Uuid>, usize) {
        let chat = seed_chat_source(storage, "Threads", source).await;
        let base = now();
        let mk = |i: i64, thread: Option<&str>, tag: &str| {
            (
                thread.map(str::to_owned),
                format!("{tag}-{i}"),
                base + chrono::Duration::milliseconds(i),
            )
        };
        let mut plan = Vec::new();
        // t1 has 3 messages, t2 has 2, plus 1 unthreaded.
        for i in 0..3 {
            plan.push(mk(2 * i, Some("t1"), "t1"));
        }
        for i in 0..2 {
            plan.push(mk(2 * i + 1, Some("t2"), "t2"));
        }
        plan.push(mk(100, None, "none"));
        plan.sort_by_key(|(_, _, ts)| *ts);
        let total = plan.len();
        let mut t1_ids = Vec::new();
        for (idx, (thread, tag, ts)) in plan.iter().enumerate() {
            let remote = format!("r-{idx}");
            let msg = seed_threaded_message(
                storage,
                chat.id,
                &remote,
                tag,
                thread.as_deref(),
                *ts,
                source,
            )
            .await;
            if thread.as_deref() == Some("t1") {
                t1_ids.push(msg.id);
            }
        }
        t1_ids.reverse(); // list_messages returns newest-first.
        (chat, t1_ids, total)
    }

    fn message_ids(body: &Value) -> Vec<String> {
        body["messages"]
            .as_array()
            .unwrap()
            .iter()
            .map(|m| m["id"].as_str().unwrap().to_owned())
            .collect()
    }

    #[tokio::test]
    async fn thread_filtering_returns_only_requested_thread() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "gail").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let (chat, t1_ids, total) = seed_thread_set(&storage, Source::Discord).await;
        let expected: Vec<String> = t1_ids.iter().map(Uuid::to_string).collect();

        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{}/messages?thread_id=t1", chat.id),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(message_ids(&body), expected, "{body}");
        assert!(
            body["messages"]
                .as_array()
                .unwrap()
                .iter()
                .all(|m| m["thread_id"] == "t1"),
            "{body}"
        );
        assert_eq!(body["has_more"], false);

        // Without thread filter, everything is returned.
        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{}/messages?limit=200", chat.id),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["messages"].as_array().unwrap().len(), total, "{body}");
    }

    #[tokio::test]
    async fn thread_filtering_paginates_with_before_within_thread() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "gail2").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let (chat, t1_ids, _total) = seed_thread_set(&storage, Source::Discord).await;
        let expected: Vec<String> = t1_ids.iter().map(Uuid::to_string).collect();

        let (status, page1) = server
            .json(get_request(
                &format!("/api/v1/chats/{}/messages?thread_id=t1&limit=2", chat.id),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{page1}");
        let p1 = message_ids(&page1);
        assert_eq!(p1, expected[0..2].to_vec(), "{page1}");
        assert_eq!(page1["has_more"], true, "{page1}");
        let cursor = page1["next_cursor"]
            .as_str()
            .expect("next_cursor")
            .to_owned();
        assert_eq!(cursor, p1[1]);

        let (status, page2) = server
            .json(get_request(
                &format!(
                    "/api/v1/chats/{}/messages?thread_id=t1&limit=2&before={cursor}",
                    chat.id
                ),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{page2}");
        assert_eq!(message_ids(&page2), expected[2..].to_vec(), "{page2}");
        assert!(
            page2["messages"]
                .as_array()
                .unwrap()
                .iter()
                .all(|m| m["thread_id"] == "t1"),
            "{page2}"
        );
        assert_eq!(page2["has_more"], false, "{page2}");
    }

    #[tokio::test]
    async fn sent_thread_id_is_trimmed_and_roundtrips_through_filter() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "kim").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat_source(&storage, "Threads", Source::Discord).await;

        let (status, body) =
            send_text(&server, &token, chat.id, json!({"thread_id": "  t1  "})).await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        assert_eq!(body["thread_id"], "t1", "{body}");

        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{}/messages?thread_id=t1", chat.id),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["messages"].as_array().unwrap().len(), 1, "{body}");
        assert_eq!(body["messages"][0]["thread_id"], "t1", "{body}");
    }

    #[tokio::test]
    async fn thread_id_on_source_without_threads_is_409() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "hank").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        // WhatsApp does not support threads.
        let chat = seed_chat_source(&storage, "WA", Source::Whatsapp).await;
        let _ = seed_message(&storage, chat.id, "remote-1", "hi").await;

        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{}/messages?thread_id=t1", chat.id),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::CONFLICT, "{body}");
        assert_eq!(body["error"]["code"], "unsupported_capability", "{body}");
    }

    #[tokio::test]
    async fn invalid_or_blank_thread_id_is_400() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "ivy").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat_source(&storage, "Threads", Source::Discord).await;
        let _ = seed_message(&storage, chat.id, "remote-1", "hi").await;

        let oversized = "x".repeat(257);
        let blanks = ["", "%20", "%20%20", "%09"];
        for blank in blanks {
            let (status, body) = server
                .json(get_request(
                    &format!("/api/v1/chats/{}/messages?thread_id={blank}", chat.id),
                    &token,
                ))
                .await;
            assert_eq!(status, StatusCode::BAD_REQUEST, "blank={blank:?} -> {body}");
        }
        // Oversized thread id.
        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{}/messages?thread_id={oversized}", chat.id),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
    }

    #[tokio::test]
    async fn cursor_from_a_different_thread_is_rejected() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "jan").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat_source(&storage, "Threads", Source::Discord).await;
        let base = now();

        let t1 = seed_threaded_message(
            &storage,
            chat.id,
            "a",
            "t1",
            Some("t1"),
            base,
            Source::Discord,
        )
        .await;
        let t2 = seed_threaded_message(
            &storage,
            chat.id,
            "b",
            "t2",
            Some("t2"),
            base + chrono::Duration::milliseconds(1),
            Source::Discord,
        )
        .await;
        let _ = t1;

        // Cursor message lives in thread t2; requesting thread t1 must reject.
        let (status, body) = server
            .json(get_request(
                &format!(
                    "/api/v1/chats/{}/messages?thread_id=t1&before={}",
                    chat.id, t2.id
                ),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");

        // Cursor in matching thread t2 with thread filter t2 is fine.
        let (status, body) = server
            .json(get_request(
                &format!(
                    "/api/v1/chats/{}/messages?thread_id=t2&before={}",
                    chat.id, t2.id
                ),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }

    /* ----------------------------------------------------------------- */
    /* Reaction echo dedupe (bridge -> local user)                       */
    /* ----------------------------------------------------------------- */

    #[tokio::test]
    async fn reaction_event_from_me_dedupes_with_local_reaction() {
        let bridge_url = mock_bridge().await;
        let server = TestServer::with_config(|config| {
            config.bridge_url = bridge_url;
        })
        .await;
        let (token, user) = register_plain(&server, "kay").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("chat-remote".to_owned()),
                title: "Echo".to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("chat");
        let message = seed_threaded_message(
            &storage,
            chat.id,
            "msg-remote",
            "hi",
            None,
            now(),
            Source::Whatsapp,
        )
        .await;

        // Local reaction add.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/messages/{}/react", message.id),
                &json!({"emoji": "👍"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["reactions"].as_array().unwrap().len(), 1, "{body}");

        // Bridge echoes our own reaction back with from_me.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/internal/bridge/events",
                &json!({
                    "type": "reaction",
                    "user_id": user.id,
                    "event_id": "evt-reaction-echo-1",
                    "timestamp": "2026-12-02T18:00:00Z",
                    "data": {
                        "chat_remote_id": "chat-remote",
                        "message_remote_id": "msg-remote",
                        "emoji": "👍",
                        "sender_remote_id": "some-network-id@example",
                        "timestamp": "2026-12-02T18:00:01Z",
                        "from_me": true
                    }
                }),
                Some(&server.state.config.bridge_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let message = load_message(&storage, message.id).await.expect("message");
        assert_eq!(
            message.reactions.len(),
            1,
            "duplicate reaction: {:?}",
            message.reactions
        );
        assert_eq!(message.reactions[0].sender_id, user.id.to_string());
        assert_eq!(message.reactions[0].emoji, "👍");
    }

    #[tokio::test]
    async fn reaction_event_from_own_account_dedupes_without_from_me_flag() {
        let bridge_url = mock_bridge().await;
        let server = TestServer::with_config(|config| {
            config.bridge_chat_url = bridge_url;
        })
        .await;
        let (token, user) = register_plain(&server, "liam").await;

        // Account-based bridge (Discord) with a known remote account id.
        let account = server
            .state
            .db
            .create_bridge_account(
                user.id,
                Source::Discord,
                "bot",
                Some("bot-123"),
                AccountStatus::Connected,
                Capabilities::FULL,
                None,
            )
            .await
            .expect("account");

        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("chat-remote".to_owned()),
                title: "Account echo".to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
                source: Source::Discord,
                account_id: Some(account.id),
            })
            .await
            .expect("chat");
        let message = seed_threaded_message(
            &storage,
            chat.id,
            "msg-remote",
            "hi",
            None,
            now(),
            Source::Discord,
        )
        .await;

        // Local reaction add (account chat).
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/messages/{}/react", message.id),
                &json!({"emoji": "🎉"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["reactions"].as_array().unwrap().len(), 1, "{body}");

        // Account bridge echoes our reaction without from_me; sender == account remote id.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/internal/bridge/events",
                &json!({
                    "type": "reaction",
                    "user_id": user.id,
                    "account_id": account.id,
                    "source": "discord",
                    "event_id": "evt-reaction-echo-2",
                    "timestamp": "2026-12-02T18:00:00Z",
                    "data": {
                        "chat_remote_id": "chat-remote",
                        "message_remote_id": "msg-remote",
                        "emoji": "🎉",
                        "sender_remote_id": "bot-123",
                        "timestamp": "2026-12-02T18:00:01Z"
                    }
                }),
                Some(&server.state.config.bridge_token_chat),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let message = load_message(&storage, message.id).await.expect("message");
        assert_eq!(
            message.reactions.len(),
            1,
            "duplicate reaction: {:?}",
            message.reactions
        );
        assert_eq!(message.reactions[0].sender_id, user.id.to_string());
        assert_eq!(message.reactions[0].emoji, "🎉");
    }

    #[tokio::test]
    async fn reaction_event_from_other_sender_keeps_network_sender_id() {
        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "mia2").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("chat-remote".to_owned()),
                title: "Other".to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("chat");
        let message = seed_threaded_message(
            &storage,
            chat.id,
            "msg-remote",
            "hi",
            None,
            now(),
            Source::Whatsapp,
        )
        .await;

        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/internal/bridge/events",
                &json!({
                    "type": "reaction",
                    "user_id": user.id,
                    "event_id": "evt-reaction-other-1",
                    "timestamp": "2026-12-02T18:00:00Z",
                    "data": {
                        "chat_remote_id": "chat-remote",
                        "message_remote_id": "msg-remote",
                        "emoji": "👍",
                        "sender_remote_id": "someone-else@example",
                        "timestamp": "2026-12-02T18:00:01Z"
                    }
                }),
                Some(&server.state.config.bridge_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let message = load_message(&storage, message.id).await.expect("message");
        assert_eq!(message.reactions.len(), 1, "{:?}", message.reactions);
        assert_eq!(message.reactions[0].sender_id, "someone-else@example");
    }

    #[tokio::test]
    async fn empty_emoji_removal_clears_that_senders_reactions_only() {
        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "nora").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("chat-remote".to_owned()),
                title: "Removal".to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("chat");
        let message = seed_threaded_message(
            &storage,
            chat.id,
            "msg-remote",
            "hi",
            None,
            now(),
            Source::Whatsapp,
        )
        .await;

        let send_event = |emoji: &str, sender: &str, remove: bool, event_id: &str| {
            let data = json!({
                "chat_remote_id": "chat-remote",
                "message_remote_id": "msg-remote",
                "emoji": emoji,
                "sender_remote_id": sender,
                "timestamp": "2026-12-02T18:00:01Z",
                "remove": remove,
            });
            json_request(
                Method::POST,
                "/internal/bridge/events",
                &json!({
                    "type": "reaction",
                    "user_id": user.id,
                    "event_id": event_id,
                    "timestamp": "2026-12-02T18:00:00Z",
                    "data": data,
                }),
                Some(&server.state.config.bridge_token),
            )
        };

        for (emoji, sender, event_id) in [
            ("👍", "friend@example", "evt-add-1"),
            ("🔥", "friend@example", "evt-add-2"),
            ("👍", "other@example", "evt-add-3"),
        ] {
            let (status, body) = server
                .json(send_event(emoji, sender, false, event_id))
                .await;
            assert_eq!(status, StatusCode::OK, "{body}");
        }
        let stored = load_message(&storage, message.id).await.expect("message");
        // The friend's second emoji replaced the first: one reaction per person.
        assert_eq!(stored.reactions.len(), 2, "{:?}", stored.reactions);
        assert_eq!(stored.reactions[0].sender_id, "friend@example");
        assert_eq!(stored.reactions[0].emoji, "🔥");

        // WhatsApp un-reacts with an empty emoji: drop all of that sender's
        // reactions, leave everyone else alone.
        let (status, body) = server
            .json(send_event("", "friend@example", true, "evt-remove"))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let stored = load_message(&storage, message.id).await.expect("message");
        assert_eq!(stored.reactions.len(), 1, "{:?}", stored.reactions);
        assert_eq!(stored.reactions[0].sender_id, "other@example");
        assert_eq!(stored.reactions[0].emoji, "👍");

        // An "add" with an empty emoji is not a valid reaction; ignore it
        // instead of storing a blank chip.
        let (status, body) = server
            .json(send_event("", "friend@example", false, "evt-empty-add"))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let stored = load_message(&storage, message.id).await.expect("message");
        assert_eq!(stored.reactions.len(), 1, "{:?}", stored.reactions);
        assert_eq!(stored.reactions[0].sender_id, "other@example");
    }

    /* --------------------------------------------------------------------- */
    /* Rules engine                                                          */
    /* --------------------------------------------------------------------- */

    #[allow(clippy::needless_pass_by_value)]
    fn rule_request(name: &str, conditions: Value, actions: Value) -> Value {
        json!({
            "name": name,
            "enabled": true,
            "conditions": conditions,
            "actions": actions,
        })
    }

    async fn create_rule_api(server: &TestServer, token: &str, body: Value) -> (StatusCode, Value) {
        server
            .json(json_request(
                Method::POST,
                "/api/v1/rules",
                &body,
                Some(token),
            ))
            .await
    }

    fn message_event(user_id: Uuid, chat_remote: &str, message_remote: &str, text: &str) -> Value {
        json!({
            "type": "message",
            "user_id": user_id,
            "event_id": format!("evt-{message_remote}"),
            "timestamp": "2026-12-02T18:00:00Z",
            "data": {
                "chat": {
                    "remote_id": chat_remote,
                    "title": "Billing",
                    "kind": "direct",
                },
                "message": {
                    "remote_id": message_remote,
                    "sender_remote_id": "bob",
                    "sender_name": "Bob",
                    "timestamp": "2026-12-02T18:00:00Z",
                    "direction": "incoming",
                    "kind": "text",
                    "text": text,
                }
            }
        })
    }

    #[tokio::test]
    async fn rules_crud_ownership_and_validation() {
        let server = TestServer::new().await;
        let (token, _user) = setup_plain(&server, "https://chat.example.com/", 2, "alice").await;
        let (bob_token, _bob) = register_plain(&server, "bob").await;

        let (status, created) = create_rule_api(
            &server,
            &token,
            rule_request(
                "Invoice",
                json!({"version": 1, "all": [
                    {"field": "source", "op": "eq", "value": "whatsapp"},
                    {"field": "text", "op": "contains", "value": "invoice"}
                ]}),
                json!({"version": 1, "actions": [{"type": "add_label", "label": "Finance"}]}),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{created}");
        let rule_id = created["id"].as_str().expect("rule id").to_owned();

        let (status, list) = server.json(get_request("/api/v1/rules", &token)).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(list["rules"].as_array().expect("rules").len(), 1);

        let (status, fetched) = server
            .json(get_request(&format!("/api/v1/rules/{rule_id}"), &token))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(fetched["name"], "Invoice");

        let (status, patched) = server
            .json(json_request(
                Method::PATCH,
                &format!("/api/v1/rules/{rule_id}"),
                &json!({"name": "Invoices", "enabled": false}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{patched}");
        assert_eq!(patched["name"], "Invoices");
        assert_eq!(patched["enabled"], false);

        let (status, enabled) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/rules/{rule_id}/enable"),
                &json!({"enabled": true}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(enabled["enabled"], true);

        // A different user's storage cannot see, edit, or delete the row.
        let (status, _) = server
            .json(get_request(&format!("/api/v1/rules/{rule_id}"), &bob_token))
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        let (status, _) = server
            .json(json_request(
                Method::PATCH,
                &format!("/api/v1/rules/{rule_id}"),
                &json!({"name": "Stolen"}),
                Some(&bob_token),
            ))
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        let (status, _) = server
            .json(json_request(
                Method::DELETE,
                &format!("/api/v1/rules/{rule_id}"),
                &json!({}),
                Some(&bob_token),
            ))
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        let (status, body) = create_rule_api(
            &server,
            &token,
            rule_request(
                "Bad",
                json!({"all": [{"field": "text", "op": "regex", "value": "x"}]}),
                json!({"actions": []}),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");

        let (status, _) = server
            .json(json_request(
                Method::DELETE,
                &format!("/api/v1/rules/{rule_id}"),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::NO_CONTENT);
        let (status, _) = server
            .json(get_request(&format!("/api/v1/rules/{rule_id}"), &token))
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }

    #[tokio::test]
    async fn rule_preview_matches_recent_messages_without_mutating() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "alice").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat(&storage, "Preview").await;
        seed_message(&storage, chat.id, "preview-1", "please review the invoice").await;

        let (status, preview) = server
            .json(json_request(
                Method::POST,
                "/api/v1/rules/preview",
                &json!({
                    "conditions": {"all": [
                        {"field": "text", "op": "contains", "value": "invoice"}
                    ]},
                    "actions": {"actions": [{"type": "add_label", "label": "Finance"}]},
                    "limit": 10
                }),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{preview}");
        assert_eq!(preview["matched"], 1);
        assert_eq!(preview["samples"][0]["actions"][0], "add_label:Finance");

        let chat = storage.get_chat(chat.id).await.expect("chat").expect("row");
        assert!(chat.labels.is_empty(), "{:?}", chat.labels);
        assert_eq!(storage.list_rules().await.expect("rules").len(), 0);
    }

    #[tokio::test]
    async fn bridge_ingest_runs_a_rule_once_for_duplicate_events() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "alice").await;

        let (status, rule) = create_rule_api(
            &server,
            &token,
            rule_request(
                "Invoice",
                json!({"all": [
                    {"field": "source", "op": "eq", "value": "whatsapp"},
                    {"field": "text", "op": "contains", "value": "invoice"},
                    {"field": "has_media", "op": "eq", "value": false}
                ]}),
                json!({"actions": [
                    {"type": "add_label", "label": "Finance"},
                    {"type": "pin"},
                    {"type": "mark_read"}
                ]}),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{rule}");
        let rule_id = rule["id"].as_str().expect("rule id").to_owned();

        let first = message_event(user.id, "wa-chat-1", "wa-msg-1", "Invoice 42");
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/internal/bridge/events",
                &first,
                Some(&server.state.config.bridge_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        // Same payload with a fresh event id: the message row is de-duplicated
        // before evaluation, so the rule still runs once.
        let second = message_event(user.id, "wa-chat-1", "wa-msg-1", "Invoice 42");
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/internal/bridge/events",
                &second,
                Some(&server.state.config.bridge_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .get_chat_by_remote_id_scoped("wa-chat-1", None)
            .await
            .expect("chat")
            .expect("row");
        assert_eq!(chat.labels, vec!["Finance".to_owned()]);
        assert!(chat.pinned);
        assert_eq!(chat.unread_count, 0);

        let (status, runs) = server
            .json(get_request(
                &format!("/api/v1/rules/{rule_id}/runs"),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{runs}");
        let runs = runs["runs"].as_array().expect("runs");
        assert_eq!(runs.len(), 1, "{runs:?}");
        assert_eq!(runs[0]["matched"], true);
        assert_eq!(runs[0]["error"], Value::Null);
        assert!(runs[0]["actions"]
            .as_array()
            .expect("actions")
            .iter()
            .any(|action| action == "add_label:Finance"));
    }

    #[tokio::test]
    async fn direct_rooms_fan_out_text_between_the_two_accounts() {
        let server = TestServer::with_config(|config| config.max_users = 3).await;
        let (alice_token, alice) = register_plain(&server, "alice").await;
        let (bob_token, bob) = register_plain(&server, "bob").await;
        assert_ne!(alice.id, bob.id);

        let (status, chat) = server
            .json(json_request(
                Method::POST,
                "/api/v1/chats/direct",
                &json!({"username": "bob"}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{chat}");
        assert_eq!(chat["title"], "bob");
        assert_eq!(chat["kind"], "direct");
        assert_eq!(chat["source"], "local");
        let chat_id = chat["id"].as_str().expect("chat id").to_owned();

        let (status, sent) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{chat_id}/messages"),
                &json!({"text": "hello bob"}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{sent}");

        // Opening the same room twice reuses the chat instead of duplicating it.
        let (status, again) = server
            .json(json_request(
                Method::POST,
                "/api/v1/chats/direct",
                &json!({"username": "bob"}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(again["id"], chat_id);

        // Bob sees a direct room named after Alice with the copied message.
        let (status, bob_chats) = server.json(get_request("/api/v1/chats", &bob_token)).await;
        assert_eq!(status, StatusCode::OK, "{bob_chats}");
        let bob_chat = bob_chats["chats"]
            .as_array()
            .expect("chats")
            .iter()
            .find(|chat| chat["kind"] == "direct")
            .expect("direct chat")
            .clone();
        assert_eq!(bob_chat["title"], "alice");
        let bob_chat_id = bob_chat["id"].as_str().expect("chat id");
        let (status, page) = server
            .json(get_request(
                &format!("/api/v1/chats/{bob_chat_id}/messages"),
                &bob_token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{page}");
        let messages = page["messages"].as_array().expect("messages");
        assert_eq!(messages.len(), 1);
        assert_eq!(messages[0]["text"], "hello bob");
        assert_eq!(messages[0]["direction"], "incoming");

        // Bob replies and Alice receives exactly one copy.
        let (status, reply) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{bob_chat_id}/messages"),
                &json!({"text": "hi alice"}),
                Some(&bob_token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{reply}");

        let (status, page) = server
            .json(get_request(
                &format!("/api/v1/chats/{chat_id}/messages"),
                &alice_token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{page}");
        let texts: Vec<&str> = page["messages"]
            .as_array()
            .expect("messages")
            .iter()
            .rev()
            .map(|message| message["text"].as_str().unwrap_or_default())
            .collect();
        assert_eq!(texts, vec!["hello bob", "hi alice"]);

        // Local rooms are text-only: a reply, attachment or poll must be
        // rejected on the server, not silently stored for one side.
        let first_id = page["messages"].as_array().expect("messages")[0]["id"]
            .as_str()
            .expect("message id")
            .to_owned();
        let (status, error) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{chat_id}/messages"),
                &json!({"text": "quoted", "reply_to": first_id}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::CONFLICT, "{error}");
        assert_eq!(error["error"]["code"], "unsupported_capability");

        let (status, error) = server
            .json(json_request(
                Method::POST,
                "/api/v1/chats/direct",
                &json!({"username": "nobody"}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{error}");

        let (status, error) = server
            .json(json_request(
                Method::POST,
                "/api/v1/chats/direct",
                &json!({"username": "alice"}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{error}");
    }

    #[tokio::test]
    async fn historical_import_and_local_send_run_rules() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "alice").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let local = seed_chat(&storage, "Local").await;

        let (status, rule) = create_rule_api(
            &server,
            &token,
            rule_request(
                "Routing",
                json!({"any": [
                    {"field": "text", "op": "contains", "value": "history"},
                    {"field": "chat_id", "op": "eq", "value": local.id.to_string()}
                ]}),
                json!({"actions": [{"type": "add_label", "label": "Routed"}]}),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{rule}");
        let rule_id = rule["id"].as_str().expect("rule id").to_owned();

        let mut event = message_event(user.id, "wa-history", "wa-history-1", "old history");
        event["data"]["message"]["historical"] = json!(true);
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/internal/bridge/events",
                &event,
                Some(&server.state.config.bridge_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let historical = storage
            .get_chat_by_remote_id_scoped("wa-history", None)
            .await
            .expect("chat")
            .expect("row");
        assert_eq!(historical.labels, vec!["Routed".to_owned()]);

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{}/messages", local.id),
                &json!({"text": "local ping"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let local = storage
            .get_chat(local.id)
            .await
            .expect("chat")
            .expect("row");
        assert_eq!(local.labels, vec!["Routed".to_owned()]);

        let (status, runs) = server
            .json(get_request(
                &format!("/api/v1/rules/{rule_id}/runs"),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(runs["runs"].as_array().expect("runs").len(), 2);
    }

    #[tokio::test]
    async fn forward_marks_origin_and_does_not_retrigger_the_same_rule() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "alice").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let source = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("src-chat".to_owned()),
                title: "Source".to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("source");
        let target = seed_chat(&storage, "Target").await;

        let index = server
            .state
            .search
            .ensure(user.id, Arc::clone(&storage))
            .await
            .expect("index");

        let (status, rule) = create_rule_api(
            &server,
            &token,
            rule_request(
                "Forward",
                json!({"all": [{"field": "chat_id", "op": "eq", "value": source.id.to_string()}]}),
                json!({"actions": [
                    {"type": "add_label", "label": "Routed"},
                    {"type": "forward", "chat_id": target.id}
                ]}),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{rule}");
        let rule_id = Uuid::parse_str(rule["id"].as_str().expect("rule id")).expect("uuid");

        let event = message_event(user.id, "src-chat", "src-msg-1", "route me");
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/internal/bridge/events",
                &event,
                Some(&server.state.config.bridge_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let messages = storage
            .list_messages(target.id, None, 50, true, None)
            .await
            .expect("messages");
        assert_eq!(messages.messages.len(), 1, "{:?}", messages.messages);
        let copy = &messages.messages[0];
        assert_eq!(copy.text.as_deref(), Some("route me"));
        assert_eq!(copy.direction, Direction::Outgoing);
        assert_eq!(
            copy.raw_metadata
                .as_ref()
                .and_then(|value| value.get("rule_origin"))
                .and_then(Value::as_str),
            Some(rule_id.to_string().as_str())
        );
        let hits = index
            .search(
                "route",
                &crate::search::SearchFilters::default(),
                10,
                0,
                false,
            )
            .await
            .expect("search");
        assert_eq!(hits.len(), 2, "the rule forward is indexed");
        assert!(hits.iter().any(|hit| hit.chat_id == target.id));

        // Even if the copy is evaluated directly, the origin marker prevents
        // the same rule from forwarding it again.
        let services = ActionServices::from_state(&server.state);
        server
            .state
            .rules
            .evaluate_message(&storage, &user, copy, &services)
            .await
            .expect("evaluate copy");
        assert_eq!(
            storage
                .list_rule_runs(rule_id, 50)
                .await
                .expect("runs")
                .len(),
            1
        );
    }

    #[tokio::test]
    async fn failed_action_is_recorded_without_rolling_back_earlier_actions() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "alice").await;

        let (status, rule) = create_rule_api(
            &server,
            &token,
            rule_request(
                "Missing target",
                json!({"all": [{"field": "source", "op": "eq", "value": "whatsapp"}]}),
                json!({"actions": [
                    {"type": "add_label", "label": "Kept"},
                    {"type": "forward", "chat_id": Uuid::new_v4()}
                ]}),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{rule}");
        let rule_id = rule["id"].as_str().expect("rule id").to_owned();

        let event = message_event(user.id, "wa-fail", "wa-fail-1", "hello");
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/internal/bridge/events",
                &event,
                Some(&server.state.config.bridge_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .get_chat_by_remote_id_scoped("wa-fail", None)
            .await
            .expect("chat")
            .expect("row");
        assert_eq!(chat.labels, vec!["Kept".to_owned()]);

        let (status, runs) = server
            .json(get_request(
                &format!("/api/v1/rules/{rule_id}/runs"),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        let run = &runs["runs"][0];
        assert_eq!(run["error"], "unsupported");
        assert!(run["actions"]
            .as_array()
            .expect("actions")
            .iter()
            .any(|action| action == "add_label:Kept"));
    }

    #[tokio::test]
    async fn webhook_action_signs_the_body() {
        use axum::http::HeaderMap;
        use hmac::{Hmac, Mac};
        use sha2::Sha256;
        use std::sync::Mutex;

        let captured: Arc<Mutex<Option<(HeaderMap, String)>>> = Arc::new(Mutex::new(None));
        let sink = Arc::clone(&captured);
        let app = Router::new().route(
            "/hook",
            post(move |headers: HeaderMap, body: String| {
                let sink = Arc::clone(&sink);
                async move {
                    *sink.lock().expect("capture") = Some((headers, body));
                    StatusCode::OK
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

        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "alice").await;
        let secret = "0123456789abcdef0123456789abcdef";
        let (status, rule) = create_rule_api(
            &server,
            &token,
            rule_request(
                "Hook",
                json!({"all": [{"field": "text", "op": "contains", "value": "hook"}]}),
                json!({"actions": [{
                    "type": "webhook",
                    "url": format!("http://{addr}/hook"),
                    "secret": secret
                }]}),
            ),
        )
        .await;
        assert_eq!(status, StatusCode::CREATED, "{rule}");
        let rule_id = rule["id"].as_str().expect("rule id").to_owned();

        let event = message_event(user.id, "wa-hook", "wa-hook-1", "hook please");
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/internal/bridge/events",
                &event,
                Some(&server.state.config.bridge_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (headers, request_body) = captured
            .lock()
            .expect("capture")
            .clone()
            .expect("webhook body");
        let timestamp = headers
            .get("x-ppipac-timestamp")
            .and_then(|value| value.to_str().ok())
            .expect("timestamp");
        let signature = headers
            .get("x-ppipac-signature")
            .and_then(|value| value.to_str().ok())
            .expect("signature");
        let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("hmac");
        mac.update(format!("{timestamp}.{request_body}").as_bytes());
        let expected = format!(
            "sha256={}",
            crate::engine::hex_bytes(mac.finalize().into_bytes().as_slice())
        );
        assert_eq!(signature, expected);
        assert!(request_body.contains(&rule_id));
        assert!(!request_body.contains(secret));

        let (status, runs) = server
            .json(get_request(
                &format!("/api/v1/rules/{rule_id}/runs"),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(runs["runs"][0]["error"], Value::Null);
    }

    #[tokio::test]
    async fn locked_vault_blocks_rule_routes_and_bridge_evaluation() {
        let server = TestServer::new().await;
        let (token, user, _key) = register_encrypted(&server, "eve").await;

        let (status, body) = server.json(get_request("/api/v1/rules", &token)).await;
        assert_eq!(status, StatusCode::LOCKED, "{body}");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/rules/preview",
                &json!({"conditions": {"all": [{"field": "text", "op": "eq", "value": "x"}]}}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::LOCKED, "{body}");

        let event = message_event(user.id, "wa-locked", "wa-locked-1", "secret");
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/internal/bridge/events",
                &event,
                Some(&server.state.config.bridge_token),
            ))
            .await;
        // A message is parked in memory for replay rather than rejected: the
        // phone still gets a notification and the bridge has nothing to retry.
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["queued"], true, "{body}");
        // Nothing was written while the vault was locked.
        assert!(server.state.storage_for(&user).await.is_err());
    }

    /* Snooze, scheduled messages, reminders                                 */
    /* --------------------------------------------------------------------- */

    async fn enqueue_scheduled(
        server: &TestServer,
        user: &User,
        key: Option<&UserKey>,
        chat_id: Uuid,
        text: &str,
        send_at: DateTime<Utc>,
    ) -> Uuid {
        let id = Uuid::new_v4();
        server
            .state
            .db
            .create_scheduled(
                user,
                key,
                crate::db::NewScheduled {
                    id,
                    chat_id,
                    text: Some(text.to_owned()),
                    media_ids: Vec::new(),
                    reply_to: None,
                    thread_id: None,
                    send_at,
                    idempotency_key: None,
                },
            )
            .await
            .expect("scheduled");
        id
    }

    async fn message_count(server: &TestServer, user: &User, chat_id: Uuid) -> usize {
        let storage = server.state.storage_for(user).await.expect("storage");
        storage
            .list_messages(chat_id, None, 100, false, None)
            .await
            .expect("messages")
            .messages
            .len()
    }

    #[tokio::test]
    async fn scheduler_fires_a_due_item_once_under_concurrent_ticks() {
        let server = TestServer::with_config(|config| config.scheduler_enabled = false).await;
        let (_token, user) = register_plain(&server, "zoe").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat(&storage, "Later").await;
        let id = enqueue_scheduled(
            &server,
            &user,
            None,
            chat.id,
            "two ticks",
            crate::models::from_ms(crate::models::now_ms() - 1_000),
        )
        .await;

        let (first, second) = tokio::join!(
            crate::scheduler::tick(&server.state),
            crate::scheduler::tick(&server.state)
        );
        first.expect("tick one");
        second.expect("tick two");

        assert_eq!(
            server
                .state
                .db
                .scheduled_status_count(user.id, ScheduledStatus::Sent)
                .await
                .expect("count"),
            1
        );
        let messages = storage
            .list_messages(chat.id, None, 10, false, None)
            .await
            .expect("messages")
            .messages;
        assert_eq!(messages.len(), 1, "the scheduled row sends once");
        assert_eq!(messages[0].id, id, "the local id is the scheduled id");
    }

    #[tokio::test]
    async fn idempotency_key_prevents_a_second_scheduled_row_and_send() {
        let server = TestServer::with_config(|config| config.scheduler_enabled = false).await;
        let (token, user) = register_plain(&server, "yuri").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat(&storage, "Idempotent").await;
        let send_at = (now() + chrono::Duration::hours(1)).to_rfc3339();
        let body = json!({
            "chat_id": chat.id,
            "text": "only once",
            "send_at": send_at,
            "idempotency_key": "compose-1"
        });

        let (status, first) = server
            .json(json_request(
                Method::POST,
                "/api/v1/scheduled",
                &body,
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{first}");
        let (status, second) = server
            .json(json_request(
                Method::POST,
                "/api/v1/scheduled",
                &body,
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{second}");
        assert_eq!(first["id"], second["id"], "the key returns the same row");

        let id: Uuid = serde_json::from_value(first["id"].clone()).expect("id");
        let index = server
            .state
            .search
            .ensure(user.id, Arc::clone(&storage))
            .await
            .expect("index");
        server
            .state
            .db
            .force_scheduled_due(id, crate::models::now_ms() - 1_000)
            .await
            .expect("force due");
        crate::scheduler::tick(&server.state).await.expect("tick");
        let hits = index
            .search(
                "only",
                &crate::search::SearchFilters::default(),
                10,
                0,
                false,
            )
            .await
            .expect("search");
        assert_eq!(hits.len(), 1, "scheduled sends are indexed incrementally");

        assert_eq!(
            server
                .state
                .db
                .scheduled_status_count(user.id, ScheduledStatus::Sent)
                .await
                .expect("count"),
            1
        );
        assert_eq!(message_count(&server, &user, chat.id).await, 1);
    }

    #[tokio::test]
    async fn restart_recovery_requeues_only_stale_sending_rows() {
        let server = TestServer::with_config(|config| config.scheduler_enabled = false).await;
        let (_token, user) = register_plain(&server, "xena").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat(&storage, "Restart").await;
        let stale = enqueue_scheduled(
            &server,
            &user,
            None,
            chat.id,
            "crashed while sending",
            now(),
        )
        .await;
        let fresh = enqueue_scheduled(&server, &user, None, chat.id, "live worker", now()).await;

        let stale_claim = crate::models::now_ms() - 6 * 60 * 1000;
        server
            .state
            .db
            .mark_scheduled_sending(stale, stale_claim)
            .await
            .expect("stale claim");
        server
            .state
            .db
            .mark_scheduled_sending(fresh, crate::models::now_ms())
            .await
            .expect("fresh claim");

        let recovered = crate::scheduler::recover_stale(&server.state, crate::models::now_ms())
            .await
            .expect("recover");
        assert_eq!(recovered, 1);
        assert_eq!(
            server
                .state
                .db
                .scheduled_status_count(user.id, ScheduledStatus::Pending)
                .await
                .expect("pending"),
            1
        );
        assert_eq!(
            server
                .state
                .db
                .scheduled_status_count(user.id, ScheduledStatus::Sending)
                .await
                .expect("sending"),
            1
        );
    }

    #[tokio::test]
    async fn locked_vault_parks_a_scheduled_row_then_sends_after_unlock() {
        let server = TestServer::with_config(|config| config.scheduler_enabled = false).await;
        let (token, user, key) = register_encrypted(&server, "wren").await;
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/unlock",
                &json!({"dek_b64": crypto::b64_encode(key.as_bytes())}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat(&storage, "Locked").await;
        let id = enqueue_scheduled(
            &server,
            &user,
            Some(&key),
            chat.id,
            "wait for the key",
            crate::models::from_ms(crate::models::now_ms() - 1_000),
        )
        .await;

        let (status, _body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/lock",
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);

        crate::scheduler::tick(&server.state).await.expect("tick");
        assert_eq!(
            server
                .state
                .db
                .scheduled_status_count(user.id, ScheduledStatus::BlockedLocked)
                .await
                .expect("parked"),
            1
        );
        assert_eq!(
            server
                .state
                .db
                .scheduled_status_count(user.id, ScheduledStatus::Sent)
                .await
                .expect("not sent"),
            0
        );

        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/unlock",
                &json!({"dek_b64": crypto::b64_encode(key.as_bytes())}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        crate::scheduler::tick(&server.state).await.expect("tick");
        assert_eq!(
            server
                .state
                .db
                .scheduled_status_count(user.id, ScheduledStatus::Sent)
                .await
                .expect("sent"),
            1
        );
        assert_eq!(message_count(&server, &user, chat.id).await, 1);
        let messages = storage
            .list_messages(chat.id, None, 10, false, None)
            .await
            .expect("messages")
            .messages;
        assert_eq!(messages[0].id, id);
        assert_eq!(messages[0].text.as_deref(), Some("wait for the key"));
    }

    #[tokio::test]
    async fn a_locked_vault_queues_and_replays_a_bridge_message() {
        let server = TestServer::new().await;
        let (token, user, key) = register_encrypted(&server, "zoe").await;
        let dek = crypto::b64_encode(key.as_bytes());
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/unlock",
                &json!({"dek_b64": dek}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (status, _body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/lock",
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);

        // The vault cannot open, so the event is parked instead of rejected
        // and the bridge must not retry it forever.
        let event = message_event(user.id, "wa-chat-locked", "wa-msg-locked", "while away");
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/internal/bridge/events",
                &event,
                Some(&server.state.config.bridge_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["queued"], true, "{body}");

        // Unlock replays the queue into the freshly opened storage.
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/unlock",
                &json!({"dek_b64": dek}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let storage = server.state.storage_for(&user).await.expect("storage");
        let mut replay = None;
        for _ in 0..100 {
            if let Ok(Some(chat)) = storage
                .get_chat_by_remote_id_scoped("wa-chat-locked", None)
                .await
            {
                let page = storage
                    .list_messages(chat.id, None, 10, false, None)
                    .await
                    .expect("messages");
                if !page.messages.is_empty() {
                    replay = Some(page.messages);
                    break;
                }
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
        let messages = replay.expect("queued message was replayed after unlock");
        assert_eq!(messages[0].text.as_deref(), Some("while away"));
    }

    #[tokio::test]
    async fn a_refused_locked_vault_push_is_not_recorded_as_applied() {
        let server = TestServer::new().await;
        let (token, user, key) = register_encrypted(&server, "queue-full").await;
        let dek = crypto::b64_encode(key.as_bytes());
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/unlock",
                &json!({"dek_b64": dek}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (status, _body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/lock",
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);

        // Fill the vault-locked queue with events newer than the one we send:
        // a full queue refuses a staler event instead of evicting fresher ones.
        let base = DateTime::parse_from_rfc3339("2026-12-02T18:00:00Z")
            .expect("timestamp")
            .timestamp_millis();
        for offset in 1..=500 {
            assert!(
                server
                    .state
                    .local
                    .push_bridge(
                        user.id,
                        crate::local::PendingBridgeMessage {
                            data: json!({}),
                            source: Source::Whatsapp,
                            account_id: None,
                            timestamp_ms: base + offset,
                        },
                    )
                    .await
            );
        }

        let event = message_event(user.id, "wa-chat-full", "wa-msg-full", "too late");
        let post = || {
            json_request(
                Method::POST,
                "/internal/bridge/events",
                &event,
                Some(&server.state.config.bridge_token),
            )
        };
        let event_id = event["event_id"].as_str().expect("event id").to_owned();

        // Refused: retryable, and above all *not* recorded as applied.
        let (status, body) = server.json(post()).await;
        assert_eq!(status, StatusCode::TOO_EARLY, "{body}");
        assert!(
            !server
                .state
                .db
                .bridge_event_exists("", &event_id)
                .await
                .expect("dedupe lookup"),
            "a refused push must not leave a dedupe row"
        );

        // Draining the queue (as an unlock does) lets the same event through,
        // so the retry the bridge is allowed to make is not answered `duplicate`.
        let _ = server.state.local.take_bridge(user.id).await;
        let (status, body) = server.json(post()).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["queued"], true, "{body}");
        assert!(
            server
                .state
                .db
                .bridge_event_exists("", &event_id)
                .await
                .expect("dedupe lookup"),
            "an accepted push is recorded once"
        );
    }

    #[tokio::test]
    async fn scheduled_messages_can_be_rescheduled_and_canceled() {
        let server = TestServer::with_config(|config| config.scheduler_enabled = false).await;
        let (token, user) = register_plain(&server, "victor").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat(&storage, "Reschedule").await;
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/scheduled",
                &json!({
                    "chat_id": chat.id,
                    "text": "move me",
                    "send_at": (now() + chrono::Duration::hours(1)).to_rfc3339()
                }),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let id: Uuid = serde_json::from_value(body["id"].clone()).expect("id");

        let later = (now() + chrono::Duration::hours(2)).to_rfc3339();
        let (status, body) = server
            .json(json_request(
                Method::PATCH,
                &format!("/api/v1/scheduled/{id}"),
                &json!({"send_at": later}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["status"], "pending");
        let send_at: DateTime<Utc> =
            serde_json::from_value(body["send_at"].clone()).expect("send_at");
        assert_eq!(
            send_at.timestamp_millis(),
            later
                .parse::<DateTime<Utc>>()
                .expect("later")
                .timestamp_millis()
        );

        let (status, body) = server
            .json(json_request(
                Method::DELETE,
                &format!("/api/v1/scheduled/{id}"),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["status"], "canceled");
        assert_eq!(
            server
                .state
                .db
                .scheduled_status_count(user.id, ScheduledStatus::Canceled)
                .await
                .expect("canceled"),
            1
        );

        // A canceled row cannot be rescheduled or canceled twice.
        let (status, _body) = server
            .json(json_request(
                Method::PATCH,
                &format!("/api/v1/scheduled/{id}"),
                &json!({"send_at": (now() + chrono::Duration::hours(3)).to_rfc3339()}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CONFLICT);
    }

    #[tokio::test]
    async fn snooze_hides_a_chat_and_unsnooze_brings_it_back() {
        let server = TestServer::with_config(|config| config.scheduler_enabled = false).await;
        let (token, user) = register_plain(&server, "uma").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat(&storage, "Snoozed").await;
        let until = (now() + chrono::Duration::hours(1)).to_rfc3339();

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{}/snooze", chat.id),
                &json!({"until": until}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let until_parsed = until.parse::<DateTime<Utc>>().expect("until");
        let snoozed: DateTime<Utc> =
            serde_json::from_value(body["snoozed_until"].clone()).expect("snoozed_until");
        assert_eq!(snoozed.timestamp_millis(), until_parsed.timestamp_millis());

        let (status, body) = server.json(get_request("/api/v1/chats", &token)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["chats"].as_array().expect("chats").len(), 0);

        let (status, body) = server
            .json(get_request("/api/v1/chats?include_snoozed=1", &token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["chats"].as_array().expect("chats").len(), 1);
        let snoozed: DateTime<Utc> =
            serde_json::from_value(body["chats"][0]["snoozed_until"].clone())
                .expect("snoozed_until");
        assert_eq!(snoozed.timestamp_millis(), until_parsed.timestamp_millis());

        // Bootstrap keeps snoozed rows so the Snoozed view survives a reload.
        let (status, body) = server.json(get_request("/api/v1/bootstrap", &token)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["chats"].as_array().expect("chats").len(), 1);

        let (status, body) = server
            .json(json_request(
                Method::DELETE,
                &format!("/api/v1/chats/{}/snooze", chat.id),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert!(body["snoozed_until"].is_null());

        let (status, body) = server.json(get_request("/api/v1/chats", &token)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["chats"].as_array().expect("chats").len(), 1);
    }

    /// Leaving an Instagram-style group calls the account bridge, tombstones
    /// the chat locally, and no reconnect event or delta sync can resurrect it.
    #[tokio::test]
    async fn leaving_a_group_hides_it_and_sync_does_not_resurrect_it() {
        let (bridge_url, captured) = mock_account_leave_bridge(None).await;
        let server = TestServer::with_config(|config| {
            config.bridge_meta_url = bridge_url;
        })
        .await;
        let (token, user) = register_plain(&server, "leaver").await;
        let account = make_account(
            &server,
            user.id,
            Source::Instagram,
            Source::Instagram.capabilities(),
        )
        .await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("thread-fgb".to_owned()),
                title: "Federal Goon Bureau(FGB)".to_owned(),
                kind: ChatKind::Group,
                avatar_url: None,
                source: Source::Instagram,
                account_id: Some(account.id),
            })
            .await
            .expect("chat");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{}/leave", chat.id),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["ok"], true);
        assert_eq!(body["chat_id"], chat.id.to_string());
        let sent = captured.lock().expect("capture lock").clone();
        assert_eq!(sent.len(), 1, "{sent:?}");
        assert_eq!(sent[0].0, format!("/accounts/{}/leave", account.id));
        assert_eq!(sent[0].1["remote_id"], "thread-fgb");

        // The tombstone is readable on the chat row but absent everywhere in
        // the inbox, bootstrap and delta sync.
        let (status, body) = server
            .json(get_request(&format!("/api/v1/chats/{}", chat.id), &token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert!(body["left_at"].is_string(), "{body}");
        assert_eq!(body["archived"], true);
        assert_eq!(body["unread_count"], 0);

        let (status, body) = server.json(get_request("/api/v1/chats", &token)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["chats"].as_array().expect("chats").len(), 0);
        let (status, body) = server.json(get_request("/api/v1/bootstrap", &token)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["chats"].as_array().expect("chats").len(), 0);
        let (status, body) = server
            .json(get_request(
                "/api/v1/sync?since=1970-01-01T00:00:00Z",
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["chats"].as_array().expect("chats").len(), 0);

        // Even a reconnect snapshot and a backlog message for the same remote
        // id must not resurrect the row for clients or in the next sync.
        let meta_token = server.state.config.bridge_token_meta.clone();
        let (status, body) = server
            .json(account_event_request(
                "chat",
                user.id,
                account.id,
                Source::Instagram,
                "evt-leave-chat",
                json!({
                    "remote_id": "thread-fgb",
                    "title": "Federal Goon Bureau(FGB)",
                    "kind": "group"
                }),
                &meta_token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (status, body) = server
            .json(account_event_request(
                "message",
                user.id,
                account.id,
                Source::Instagram,
                "evt-leave-message",
                json!({
                    "chat": {
                        "remote_id": "thread-fgb",
                        "title": "Federal Goon Bureau(FGB)",
                        "kind": "group"
                    },
                    "message": {
                        "remote_id": "ig-backlog-1",
                        "sender_remote_id": "99",
                        "sender_name": "Ghost",
                        "timestamp": "2026-12-02T18:00:00Z",
                        "direction": "incoming",
                        "kind": "text",
                        "text": "hello again",
                        "view_once": false
                    }
                }),
                &meta_token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (status, body) = server
            .json(get_request(
                "/api/v1/sync?since=1970-01-01T00:00:00Z",
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["chats"].as_array().expect("chats").len(), 0);
        assert_eq!(body["messages"].as_array().expect("messages").len(), 0);
        let (status, body) = server.json(get_request("/api/v1/chats", &token)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["chats"].as_array().expect("chats").len(), 0);
    }

    /// A bridge refusal (for example leaving an Instagram 1:1 or a Discord
    /// server) reaches the client and leaves the chat untouched.
    #[tokio::test]
    async fn a_refusing_bridge_keeps_the_group_in_place() {
        let (bridge_url, captured) = mock_account_leave_bridge(Some((
            StatusCode::BAD_REQUEST,
            "cannot leave a 1:1 chat".to_owned(),
        )))
        .await;
        let server = TestServer::with_config(|config| {
            config.bridge_meta_url = bridge_url;
        })
        .await;
        let (token, user) = register_plain(&server, "refused").await;
        let account = make_account(
            &server,
            user.id,
            Source::Instagram,
            Source::Instagram.capabilities(),
        )
        .await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("thread-direct".to_owned()),
                title: "Friend".to_owned(),
                kind: ChatKind::Group,
                avatar_url: None,
                source: Source::Instagram,
                account_id: Some(account.id),
            })
            .await
            .expect("chat");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{}/leave", chat.id),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
        assert_eq!(body["error"]["code"], "bad_request");
        assert_eq!(body["error"]["message"], "cannot leave a 1:1 chat");
        assert_eq!(captured.lock().expect("capture lock").len(), 1);
        let (status, body) = server.json(get_request("/api/v1/chats", &token)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["chats"].as_array().expect("chats").len(), 1);
    }

    /// Local rooms have no network, so leaving only hides them locally; a 1:1
    /// or channel is refused before any bridge is touched.
    #[tokio::test]
    async fn leaving_a_local_group_hides_it_and_non_groups_are_refused() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "localleaver").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let local = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("ppipac:lobby".to_owned()),
                title: "Lobby".to_owned(),
                kind: ChatKind::Group,
                avatar_url: None,
                source: Source::Local,
                account_id: None,
            })
            .await
            .expect("local chat");
        let direct = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("ppipac:dm:test".to_owned()),
                title: "clip pal".to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
                source: Source::Local,
                account_id: None,
            })
            .await
            .expect("direct chat");

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{}/leave", local.id),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["ok"], true);
        let (status, body) = server.json(get_request("/api/v1/chats", &token)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let ids: Vec<&str> = body["chats"]
            .as_array()
            .expect("chats")
            .iter()
            .map(|chat| chat["id"].as_str().expect("id"))
            .collect();
        let local_id = local.id.to_string();
        let direct_id = direct.id.to_string();
        assert!(!ids.contains(&local_id.as_str()));
        assert!(ids.contains(&direct_id.as_str()));

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{}/leave", direct.id),
                &json!({}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
        assert_eq!(body["error"]["message"], "this chat is not a group");
    }

    #[tokio::test]
    async fn a_due_reminder_emits_an_event_without_sending_a_message() {
        let server = TestServer::with_config(|config| config.scheduler_enabled = false).await;
        let (token, user) = register_plain(&server, "tina").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat(&storage, "Remind me").await;
        let message = seed_message(&storage, chat.id, "remote-remind", "look here").await;

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/messages/{}/remind", message.id),
                &json!({"at": (now() + chrono::Duration::hours(1)).to_rfc3339(), "note": "check this"}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        assert_eq!(body["note"], "check this");
        let reminder_id: Uuid = serde_json::from_value(body["id"].clone()).expect("id");

        server
            .state
            .db
            .update_reminder(
                &user,
                None,
                reminder_id,
                Some(crate::models::from_ms(crate::models::now_ms() - 1_000)),
                None,
                None,
            )
            .await
            .expect("make due");

        let mut events = server.state.ws.subscribe();
        crate::scheduler::tick(&server.state).await.expect("tick");
        let event: Value =
            serde_json::from_str(&events.try_recv().expect("reminder event").payload)
                .expect("json");
        assert_eq!(event["type"], "reminder.due");
        assert_eq!(event["data"]["message_id"], message.id.to_string());
        assert!(
            !event.to_string().contains("check this"),
            "no note in the event"
        );

        let reminders = server
            .state
            .db
            .list_reminders(&user, None, true)
            .await
            .expect("reminders");
        assert_eq!(reminders.len(), 1);
        assert!(reminders[0].fired_at.is_some());
        assert_eq!(message_count(&server, &user, chat.id).await, 1);
        assert_eq!(
            server
                .state
                .db
                .scheduled_status_count(user.id, ScheduledStatus::Pending)
                .await
                .expect("scheduled"),
            0
        );

        // Moving a fired reminder into the future re-arms it.
        server
            .state
            .db
            .update_reminder(
                &user,
                None,
                reminder_id,
                Some(now() + chrono::Duration::hours(2)),
                None,
                None,
            )
            .await
            .expect("reschedule");
        let reminders = server
            .state
            .db
            .list_reminders(&user, None, true)
            .await
            .expect("reminders");
        assert!(
            reminders[0].fired_at.is_none(),
            "reschedule clears fired_at"
        );
    }

    #[tokio::test]
    async fn scheduled_and_reminder_rows_are_scoped_to_their_owner() {
        let server = TestServer::with_config(|config| {
            config.scheduler_enabled = false;
            config.max_users = 2;
        })
        .await;
        let (alice_token, alice) = register_plain(&server, "alice").await;
        let (bob_token, bob) = register_plain(&server, "bob").await;
        let alice_storage = server.state.storage_for(&alice).await.expect("storage");
        let chat = seed_chat(&alice_storage, "Alice only").await;
        let message = seed_message(&alice_storage, chat.id, "remote-private", "secret").await;
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/scheduled",
                &json!({
                    "chat_id": chat.id,
                    "text": "alice's queue",
                    "send_at": (now() + chrono::Duration::hours(1)).to_rfc3339()
                }),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let scheduled_id: Uuid = serde_json::from_value(body["id"].clone()).expect("id");
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/messages/{}/remind", message.id),
                &json!({"at": (now() + chrono::Duration::hours(1)).to_rfc3339()}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let reminder_id: Uuid = serde_json::from_value(body["id"].clone()).expect("id");

        let (status, body) = server
            .json(get_request("/api/v1/scheduled", &bob_token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["scheduled"].as_array().expect("scheduled").len(), 0);
        let (status, _body) = server
            .json(json_request(
                Method::DELETE,
                &format!("/api/v1/scheduled/{scheduled_id}"),
                &json!({}),
                Some(&bob_token),
            ))
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        let (status, _body) = server
            .json(json_request(
                Method::PATCH,
                &format!("/api/v1/scheduled/{scheduled_id}"),
                &json!({"send_at": (now() + chrono::Duration::hours(2)).to_rfc3339()}),
                Some(&bob_token),
            ))
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        let (status, body) = server
            .json(get_request("/api/v1/reminders", &bob_token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["reminders"].as_array().expect("reminders").len(), 0);
        let (status, _body) = server
            .json(json_request(
                Method::DELETE,
                &format!("/api/v1/reminders/{reminder_id}"),
                &json!({}),
                Some(&bob_token),
            ))
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        let _ = bob;
    }

    #[tokio::test]
    async fn encrypted_scheduled_text_and_reminder_notes_are_not_plaintext_at_rest() {
        let server = TestServer::with_config(|config| config.scheduler_enabled = false).await;
        let (token, user, key) = register_encrypted(&server, "sam").await;
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/unlock",
                &json!({"dek_b64": crypto::b64_encode(key.as_bytes())}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = seed_chat(&storage, "Encrypted queue").await;
        let message = seed_message(&storage, chat.id, "remote-enc", "hi").await;
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/scheduled",
                &json!({
                    "chat_id": chat.id,
                    "text": "secret launch codes",
                    "send_at": (now() + chrono::Duration::hours(1)).to_rfc3339()
                }),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let id: Uuid = serde_json::from_value(body["id"].clone()).expect("id");
        let (ciphertext, encrypted) = server
            .state
            .db
            .scheduled_text_ciphertext(id)
            .await
            .expect("ciphertext")
            .expect("row");
        assert_eq!(encrypted, 1);
        let ciphertext = ciphertext.expect("text");
        assert_ne!(ciphertext, "secret launch codes");
        assert!(!ciphertext.contains("launch"));

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/messages/{}/remind", message.id),
                &json!({
                    "at": (now() + chrono::Duration::hours(1)).to_rfc3339(),
                    "note": "private reminder note"
                }),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        assert_eq!(body["note"], "private reminder note");

        // The owner can still list both, decrypted in memory only.
        let (status, body) = server.json(get_request("/api/v1/scheduled", &token)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["scheduled"][0]["text"], "secret launch codes");
        let (status, body) = server.json(get_request("/api/v1/reminders", &token)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["reminders"][0]["note"], "private reminder note");
    }

    #[tokio::test]
    async fn preferences_start_from_defaults_and_persist_patches() {
        let server = TestServer::new().await;
        let (token, _user) = setup_plain(&server, "https://chat.example.com", 3, "admin").await;

        let (status, body) = server
            .json(get_request("/api/v1/preferences", &token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["privacy.read_receipts"], true);
        assert_eq!(body["privacy.incognito"], false);
        assert_eq!(body["system.auto_lock_minutes"], 15);
        assert_eq!(body["media.auto_download"], "wifi");
        assert_eq!(body["system.update_channel"], "beta");

        let (status, body) = server
            .json(json_request(
                Method::PATCH,
                "/api/v1/preferences",
                &json!({
                    "privacy.incognito": true,
                    "system.auto_lock_minutes": 5,
                    "notifications.mode": "mentions"
                }),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["privacy.incognito"], true);
        assert_eq!(body["system.auto_lock_minutes"], 5);
        assert_eq!(body["notifications.mode"], "mentions");
        // Untouched keys keep their defaults in the same response.
        assert_eq!(body["privacy.read_receipts"], true);

        let (status, body) = server
            .json(get_request("/api/v1/preferences", &token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["privacy.incognito"], true);
        assert_eq!(body["notifications.mode"], "mentions");
    }

    #[tokio::test]
    async fn preferences_reject_unknown_keys_and_invalid_values() {
        let server = TestServer::new().await;
        let (token, _user) = setup_plain(&server, "https://chat.example.com", 3, "admin").await;

        for patch in [
            json!({"nope": true}),
            json!({"privacy.read_receipts": "yes"}),
            json!({"system.auto_lock_minutes": 5000}),
            json!({"system.auto_lock_minutes": 1.5}),
            json!({"media.auto_download": "sometimes"}),
            json!({"notifications.mode": 2}),
        ] {
            let (status, body) = server
                .json(json_request(
                    Method::PATCH,
                    "/api/v1/preferences",
                    &patch,
                    Some(&token),
                ))
                .await;
            assert_eq!(status, StatusCode::BAD_REQUEST, "{patch}: {body}");
        }

        // A rejected patch changed nothing.
        let (status, body) = server
            .json(get_request("/api/v1/preferences", &token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["system.auto_lock_minutes"], 15);
        assert_eq!(body["privacy.read_receipts"], true);
    }

    #[tokio::test]
    async fn preferences_are_isolated_per_user() {
        let server = TestServer::new().await;
        let (owner, _user) = setup_plain(&server, "https://chat.example.com", 2, "admin").await;
        let (guest, _guest_user) = register_plain(&server, "guest").await;

        let (status, _body) = server
            .json(json_request(
                Method::PATCH,
                "/api/v1/preferences",
                &json!({"privacy.read_receipts": false}),
                Some(&owner),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);

        let (status, body) = server
            .json(get_request("/api/v1/preferences", &guest))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["privacy.read_receipts"], true);

        let (status, body) = server
            .json(get_request("/api/v1/preferences", &owner))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["privacy.read_receipts"], false);
    }

    #[tokio::test]
    async fn auto_lock_preference_reaches_the_live_vault() {
        let server = TestServer::with_config(|config| config.max_users = 2).await;
        let (token, user) = register_encrypted_unlocked(&server, "idler").await;

        // Registration seeds the server-wide default, and unlock applies it.
        assert_eq!(
            server.state.unlocks.idle_timeout_for(user.id),
            Some(Some(std::time::Duration::from_mins(15)))
        );

        for (minutes, expected) in [
            (0_i64, None),
            (45, Some(std::time::Duration::from_mins(45))),
        ] {
            let (status, body) = server
                .json(json_request(
                    Method::PATCH,
                    "/api/v1/preferences",
                    &json!({"system.auto_lock_minutes": minutes}),
                    Some(&token),
                ))
                .await;
            assert_eq!(status, StatusCode::OK, "{body}");
            assert_eq!(
                server.state.unlocks.idle_timeout_for(user.id),
                Some(expected)
            );
        }
    }

    #[tokio::test]
    async fn preferences_can_turn_off_local_polls() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "polls").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: None,
                title: "No polls".to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
                source: Source::Telegram,
                account_id: None,
            })
            .await
            .expect("chat");

        let (status, _body) = server
            .json(json_request(
                Method::PATCH,
                "/api/v1/preferences",
                &json!({"messaging.local_polls": false}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);

        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{}/polls", chat.id),
                &json!({"question": "Lunch?", "options": ["a", "b"]}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{body}");
        assert_eq!(body["error"]["code"], "forbidden");

        // Re-enabling restores the action without touching anything else.
        let (status, _body) = server
            .json(json_request(
                Method::PATCH,
                "/api/v1/preferences",
                &json!({"messaging.local_polls": true}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        let (status, body) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{}/polls", chat.id),
                &json!({"question": "Lunch?", "options": ["a", "b"]}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
    }

    #[tokio::test]
    async fn account_export_is_scoped_and_available_to_every_user() {
        let server = TestServer::with_config(|config| config.max_users = 3).await;
        let (alice_token, _alice) = register_plain(&server, "alice").await;
        let (bob_token, _bob) = register_plain(&server, "bob").await;
        let (_carol_token, _carol) = register_plain(&server, "carol").await;

        // Alice opens a direct room and sends one text message into it.
        let (status, chat) = server
            .json(json_request(
                Method::POST,
                "/api/v1/chats/direct",
                &json!({"username": "bob"}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{chat}");
        let alice_chat_id = chat["id"].as_str().expect("chat id").to_owned();
        let (status, sent) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{alice_chat_id}/messages"),
                &json!({"text": "hello bob"}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{sent}");

        // A second direct room with Carol must stay invisible to Bob.
        let (status, carol_chat) = server
            .json(json_request(
                Method::POST,
                "/api/v1/chats/direct",
                &json!({"username": "carol"}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{carol_chat}");
        let carol_chat_id = carol_chat["id"].as_str().expect("chat id").to_owned();
        let (status, sent) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{carol_chat_id}/messages"),
                &json!({"text": "carol only"}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{sent}");

        // The whole-account backup answers for a member, not only the owner,
        // and contains the caller's own copy of the direct room.
        let (status, alice_export) = server
            .json(get_request(
                "/api/v1/export?include_deleted=1",
                &alice_token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{alice_export}");
        assert_eq!(alice_export["format"], "ppipac-backup");
        assert_eq!(alice_export["version"], 1);
        assert_eq!(alice_export["user"]["username"], "alice");
        assert_eq!(alice_export["include_deleted"], true);
        assert!(alice_export["media"].as_array().is_some_and(Vec::is_empty));
        let alice_text = alice_export.to_string();
        assert!(alice_text.contains("hello bob"));
        assert!(alice_text.contains("carol only"));
        assert!(alice_export["chats"]
            .as_array()
            .expect("chats")
            .iter()
            .any(|entry| entry["chat"]["id"] == alice_chat_id.as_str()));

        // Bob's backup never contains Alice's storage, and Alice's chat id is
        // not readable through his account.
        let (status, bob_export) = server.json(get_request("/api/v1/export", &bob_token)).await;
        assert_eq!(status, StatusCode::OK, "{bob_export}");
        assert_eq!(bob_export["user"]["username"], "bob");
        let bob_text = bob_export.to_string();
        assert!(bob_text.contains("hello bob"));
        assert!(!bob_text.contains("carol only"));
        assert!(!bob_text.contains(&carol_chat_id));
        let (status, _body) = server
            .json(get_request(
                &format!("/api/v1/chats/{alice_chat_id}/export"),
                &bob_token,
            ))
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND);

        // Single-chat export is no longer owner-only: Bob can export the copy
        // that fan-out created in his own vault.
        let (status, bob_chats) = server.json(get_request("/api/v1/chats", &bob_token)).await;
        assert_eq!(status, StatusCode::OK, "{bob_chats}");
        let bob_chat_id = bob_chats["chats"]
            .as_array()
            .expect("chats")
            .iter()
            .find(|entry| entry["kind"] == "direct")
            .and_then(|entry| entry["id"].as_str())
            .expect("bob direct chat")
            .to_owned();
        let (status, single) = server
            .json(get_request(
                &format!("/api/v1/chats/{bob_chat_id}/export"),
                &bob_token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{single}");
        assert_eq!(single["messages"].as_array().expect("messages").len(), 1);
    }

    #[tokio::test]
    async fn the_assistant_seat_is_a_real_account_with_a_normal_chat() {
        let server = TestServer::with_config(|config| config.max_users = 3).await;
        let (alice_token, alice) = register_plain(&server, "alice").await;

        // The register form must not promise the seat, and a direct attempt is
        // refused before it can take the name.
        let (status, check) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/username",
                &json!({"username": "clippal"}),
                None,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{check}");
        assert_eq!(check["available"], false);
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/auth/register",
                &json!({
                    "username": "clippal",
                    "password": "correct horse battery",
                    "storage_mode": "plain"
                }),
                None,
            ))
            .await;
        assert_eq!(status, StatusCode::CONFLICT, "{body}");

        let (status, first) = server
            .json(json_request(
                Method::POST,
                "/api/v1/assistant/chat",
                &json!({}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{first}");
        assert_eq!(first["title"], crate::assistant::TITLE);
        assert_eq!(first["kind"], "direct");
        assert_eq!(first["source"], "local");
        let chat_id = first["id"].as_str().expect("chat id").to_owned();

        // It is an account, not a pseudo peer: the row exists and counts.
        let assistant = server
            .state
            .db
            .find_user_by_username(crate::assistant::USERNAME)
            .await
            .expect("lookup")
            .expect("assistant account");
        assert_ne!(assistant.id, alice.id);
        assert_eq!(server.state.db.count_users().await.expect("count"), 2);

        // Opening it twice reuses one room instead of stacking rows.
        let (status, again) = server
            .json(json_request(
                Method::POST,
                "/api/v1/assistant/chat",
                &json!({}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{again}");
        assert_eq!(again["id"], chat_id);

        // The inbox lists it like any ppipac conversation.
        let (status, chats) = server
            .json(get_request("/api/v1/chats", &alice_token))
            .await;
        assert_eq!(status, StatusCode::OK, "{chats}");
        let listed = chats["chats"]
            .as_array()
            .expect("chats")
            .iter()
            .find(|chat| chat["id"] == chat_id)
            .expect("assistant chat listed");
        assert_eq!(listed["title"], crate::assistant::TITLE);

        // A message is stored, not answered: exactly one outgoing row and no
        // invented reply.
        let (status, sent) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{chat_id}/messages"),
                &json!({"text": "hello clip pal"}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{sent}");
        let (status, page) = server
            .json(get_request(
                &format!("/api/v1/chats/{chat_id}/messages"),
                &alice_token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{page}");
        let messages = page["messages"].as_array().expect("messages");
        assert_eq!(messages.len(), 1);
        assert_eq!(messages[0]["direction"], "outgoing");

        // The copy lands in clip pal's own plain mailbox, which is the point of
        // giving the assistant a real account instead of a fake peer.
        let assistant_storage = server
            .state
            .storage_for(&assistant)
            .await
            .expect("assistant storage");
        let assistant_chat = assistant_storage
            .get_chat_by_remote_id(&crate::local::dm_room(alice.id, assistant.id))
            .await
            .expect("remote lookup")
            .expect("assistant copy");
        let copy = assistant_storage
            .last_message(assistant_chat.id)
            .await
            .expect("last message")
            .expect("delivered copy");
        assert_eq!(copy.text.as_deref(), Some("hello clip pal"));
        assert_eq!(copy.direction, Direction::Incoming);
    }

    #[tokio::test]
    async fn the_assistant_chat_shows_its_bundled_avatar() {
        let server = TestServer::with_config(|config| config.max_users = 3).await;
        let (alice_token, _alice) = register_plain(&server, "alice").await;
        let (status, chat) = server
            .json(json_request(
                Method::POST,
                "/api/v1/assistant/chat",
                &json!({}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{chat}");
        let chat_id = chat["id"].as_str().expect("chat id").to_owned();

        let (status, headers, bytes) = server
            .raw(get_request(
                &format!("/api/v1/chats/{chat_id}/avatar"),
                &alice_token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            headers.get(CONTENT_TYPE).expect("content type"),
            "image/png"
        );
        assert_eq!(bytes, crate::assistant::AVATAR_PNG);

        // The second request is served from the cached copy, byte-identical.
        let (status, _, again) = server
            .raw(get_request(
                &format!("/api/v1/chats/{chat_id}/avatar"),
                &alice_token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(again, crate::assistant::AVATAR_PNG);

        // A normal DM still takes the bridged path. There is no bridge photo
        // in tests, so it is a 404, never the assistant's mark.
        let (_bob_token, _bob) = register_plain(&server, "bob").await;
        let (status, direct) = server
            .json(json_request(
                Method::POST,
                "/api/v1/chats/direct",
                &json!({"username": "bob"}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{direct}");
        let direct_id = direct["id"].as_str().expect("direct chat id");
        let (status, _, bytes) = server
            .raw(get_request(
                &format!("/api/v1/chats/{direct_id}/avatar"),
                &alice_token,
            ))
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert_ne!(bytes, crate::assistant::AVATAR_PNG);
    }

    #[tokio::test]
    async fn direct_room_read_receipt_updates_the_sender_copy() {
        let server = TestServer::with_config(|config| config.max_users = 3).await;
        let (alice_token, _alice) = register_plain(&server, "alice").await;
        let (bob_token, _bob) = register_plain(&server, "bob").await;

        let (status, chat) = server
            .json(json_request(
                Method::POST,
                "/api/v1/chats/direct",
                &json!({"username": "bob"}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{chat}");
        let alice_chat_id = chat["id"].as_str().expect("chat id").to_owned();
        let (status, sent) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{alice_chat_id}/messages"),
                &json!({"text": "read me"}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{sent}");
        assert_eq!(sent["status"], "sent");

        let (status, bob_chats) = server.json(get_request("/api/v1/chats", &bob_token)).await;
        assert_eq!(status, StatusCode::OK, "{bob_chats}");
        let bob_chat_id = bob_chats["chats"]
            .as_array()
            .expect("chats")
            .iter()
            .find(|entry| entry["kind"] == "direct")
            .and_then(|entry| entry["id"].as_str())
            .expect("bob direct chat")
            .to_owned();
        let (status, _read) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{bob_chat_id}/read"),
                &json!({}),
                Some(&bob_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);

        let (status, page) = server
            .json(get_request(
                &format!("/api/v1/chats/{alice_chat_id}/messages"),
                &alice_token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{page}");
        let message = page["messages"]
            .as_array()
            .expect("messages")
            .iter()
            .find(|entry| entry["text"] == "read me")
            .expect("sent message");
        assert_eq!(message["status"], "read");

        // The reader owns the receipt switch: turning receipts off must leave
        // the sender's next copy at `sent`.
        let (status, _body) = server
            .json(json_request(
                Method::PATCH,
                "/api/v1/preferences",
                &json!({"privacy.read_receipts": false}),
                Some(&bob_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        let (status, _sent) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{alice_chat_id}/messages"),
                &json!({"text": "quiet please"}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED);
        let (status, _read) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{bob_chat_id}/read"),
                &json!({}),
                Some(&bob_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK);
        let (status, page) = server
            .json(get_request(
                &format!("/api/v1/chats/{alice_chat_id}/messages"),
                &alice_token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{page}");
        let quiet = page["messages"]
            .as_array()
            .expect("messages")
            .iter()
            .find(|entry| entry["text"] == "quiet please")
            .expect("second message");
        assert_eq!(quiet["status"], "sent");
    }

    #[tokio::test]
    async fn direct_room_edit_delete_and_reaction_reach_the_peer() {
        let server = TestServer::with_config(|config| config.max_users = 3).await;
        let (alice_token, _alice) = register_plain(&server, "alice").await;
        let (bob_token, bob) = register_plain(&server, "bob").await;

        let (status, chat) = server
            .json(json_request(
                Method::POST,
                "/api/v1/chats/direct",
                &json!({"username": "bob"}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{chat}");
        let alice_chat_id = chat["id"].as_str().expect("chat id").to_owned();
        let (status, sent) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/chats/{alice_chat_id}/messages"),
                &json!({"text": "first"}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{sent}");
        let alice_message_id = sent["id"].as_str().expect("message id").to_owned();

        let (status, bob_chats) = server.json(get_request("/api/v1/chats", &bob_token)).await;
        assert_eq!(status, StatusCode::OK, "{bob_chats}");
        let bob_chat_id = bob_chats["chats"]
            .as_array()
            .expect("chats")
            .iter()
            .find(|entry| entry["kind"] == "direct")
            .and_then(|entry| entry["id"].as_str())
            .expect("bob direct chat")
            .to_owned();
        let (status, page) = server
            .json(get_request(
                &format!("/api/v1/chats/{bob_chat_id}/messages"),
                &bob_token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{page}");
        let copy = page["messages"]
            .as_array()
            .expect("messages")
            .iter()
            .find(|entry| entry["text"] == "first")
            .expect("bob's copy");
        assert_eq!(copy["direction"], "incoming");
        let bob_copy_id = copy["id"].as_str().expect("copy id").to_owned();

        // An edit by the author lands on the peer's own copy.
        let (status, edited) = server
            .json(json_request(
                Method::PATCH,
                &format!("/api/v1/messages/{alice_message_id}"),
                &json!({"text": "first edited"}),
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{edited}");
        let (status, page) = server
            .json(get_request(
                &format!("/api/v1/chats/{bob_chat_id}/messages"),
                &bob_token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{page}");
        let copy = page["messages"]
            .as_array()
            .expect("messages")
            .iter()
            .find(|entry| entry["id"] == bob_copy_id.as_str())
            .expect("edited copy");
        assert_eq!(copy["text"], "first edited");
        assert!(copy["edited_at"].is_string());

        // A reaction from the peer lands on the author's own copy.
        let (status, reacted) = server
            .json(json_request(
                Method::POST,
                &format!("/api/v1/messages/{bob_copy_id}/react"),
                &json!({"emoji": "👍"}),
                Some(&bob_token),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{reacted}");
        let (status, page) = server
            .json(get_request(
                &format!("/api/v1/chats/{alice_chat_id}/messages"),
                &alice_token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{page}");
        let original = page["messages"]
            .as_array()
            .expect("messages")
            .iter()
            .find(|entry| entry["id"] == alice_message_id.as_str())
            .expect("author's copy");
        let reactions = original["reactions"].as_array().expect("reactions");
        let reaction = reactions
            .iter()
            .find(|entry| entry["emoji"] == "👍")
            .expect("peer reaction");
        assert_eq!(reaction["sender_id"], bob.id.to_string());

        // Delete-for-everyone clears the peer's copy too.
        let (status, deleted) = server
            .json(
                Request::builder()
                    .method(Method::DELETE)
                    .uri(format!(
                        "/api/v1/messages/{alice_message_id}?for_everyone=true"
                    ))
                    .header(AUTHORIZATION, format!("Bearer {alice_token}"))
                    .body(Body::empty())
                    .expect("request"),
            )
            .await;
        assert_eq!(status, StatusCode::OK, "{deleted}");
        assert_eq!(deleted["deleted"], true);
        let (status, page) = server
            .json(get_request(
                &format!("/api/v1/chats/{bob_chat_id}/messages"),
                &bob_token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{page}");
        let copy = page["messages"]
            .as_array()
            .expect("messages")
            .iter()
            .find(|entry| entry["id"] == bob_copy_id.as_str())
            .expect("deleted copy");
        assert_eq!(copy["deleted"], true);
        assert!(copy["text"].is_null());
    }

    /// Every event kind the WhatsApp bridge emits for a normal chat must reach
    /// 200 and change stored state. The live bug was a receipt answered with
    /// 404 (chat not found) while the message row existed under another JID
    /// form, so the tick never advanced.
    #[allow(clippy::too_many_lines)]
    #[tokio::test]
    async fn bridge_event_kinds_from_the_whatsapp_bridge_are_applied() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "kinds").await;
        let chat_remote = "15550002222@s.whatsapp.net";

        let (status, body) = server
            .json(bridge_event(
                &server,
                "chat",
                user.id,
                "evt-kinds-chat",
                json!({"remote_id": chat_remote, "title": "Kinds", "kind": "direct"}),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        // The device echo of a message this account sent: stored as pending by
        // the bridge because WhatsApp reports PENDING for the local copy.
        let (status, body) = server
            .json(bridge_event(
                &server,
                "message",
                user.id,
                "evt-kinds-out",
                json!({
                    "chat": {"remote_id": chat_remote, "title": "Kinds", "kind": "direct"},
                    "message": {
                        "remote_id": "wa-out-1",
                        "sender_remote_id": "15550002222@s.whatsapp.net",
                        "sender_name": "Me",
                        "timestamp": "2026-12-14T09:34:34Z",
                        "direction": "outgoing",
                        "kind": "text",
                        "text": "live check",
                        "view_once": false,
                        "status": "pending",
                    }
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (status, body) = server
            .json(bridge_event(
                &server,
                "message",
                user.id,
                "evt-kinds-in",
                json!({
                    "chat": {"remote_id": chat_remote, "title": "Kinds", "kind": "direct"},
                    "message": {
                        "remote_id": "wa-in-1",
                        "sender_remote_id": "15550003333@s.whatsapp.net",
                        "sender_name": "Bob",
                        "timestamp": "2026-12-14T09:35:00Z",
                        "direction": "incoming",
                        "kind": "text",
                        "text": "hello",
                        "view_once": false,
                    }
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        // Receipt, reaction, edit, presence, typing — the kinds that were
        // silently dropped when the route answered 404.
        let (status, body) = server
            .json(bridge_event(
                &server,
                "receipt",
                user.id,
                "evt-kinds-receipt",
                json!({
                    "chat_remote_id": chat_remote,
                    "message_remote_ids": ["wa-out-1"],
                    "status": "delivered",
                    "timestamp": "2026-12-14T09:34:35Z",
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (status, body) = server
            .json(bridge_event(
                &server,
                "reaction",
                user.id,
                "evt-kinds-reaction",
                json!({
                    "chat_remote_id": chat_remote,
                    "message_remote_id": "wa-in-1",
                    "emoji": "👍",
                    "sender_remote_id": "15550003333@s.whatsapp.net",
                    "timestamp": "2026-12-14T09:35:01Z",
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (status, body) = server
            .json(bridge_event(
                &server,
                "message_update",
                user.id,
                "evt-kinds-edit",
                json!({
                    "chat_remote_id": chat_remote,
                    "message_remote_id": "wa-in-1",
                    "text": "hello, edited",
                    "edited_at": "2026-12-14T09:36:00Z",
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        for (kind, event_id, data) in [
            (
                "presence",
                "evt-kinds-presence",
                json!({
                    "chat_remote_id": chat_remote,
                    "sender_remote_id": "15550003333@s.whatsapp.net",
                    "status": "online",
                    "timestamp": "2026-12-14T09:36:01Z",
                }),
            ),
            (
                "typing",
                "evt-kinds-typing",
                json!({
                    "chat_remote_id": chat_remote,
                    "sender_remote_id": "15550003333@s.whatsapp.net",
                    "is_typing": true,
                    "timestamp": "2026-12-14T09:36:02Z",
                }),
            ),
        ] {
            let (status, body) = server
                .json(bridge_event(&server, kind, user.id, event_id, data))
                .await;
            assert_eq!(status, StatusCode::OK, "{kind}: {body}");
        }

        // poll_update against a stored native poll: the tally must be replaced.
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some(chat_remote.to_owned()),
                title: "Kinds".to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("chat");
        let poll = Poll {
            id: Uuid::new_v4(),
            question: "Lunch?".to_owned(),
            options: vec![
                PollOption {
                    id: "a".to_owned(),
                    text: "Pizza".to_owned(),
                },
                PollOption {
                    id: "b".to_owned(),
                    text: "Sushi".to_owned(),
                },
            ],
            multiple: false,
            anonymous: true,
            expires_at: None,
            closed: false,
            native: true,
            counts_partial: true,
            votes: Vec::new(),
            voters: Vec::new(),
            totals: Vec::new(),
        };
        let poll_message = storage
            .insert_message(NewMessage {
                id: None,
                chat_id: chat.id,
                remote_id: Some("wa-poll-1".to_owned()),
                sender_id: Some("15550003333@s.whatsapp.net".to_owned()),
                sender_name: Some("Bob".to_owned()),
                sender_avatar: None,
                direction: Direction::Incoming,
                kind: MessageKind::Poll,
                text: Some("Lunch?".to_owned()),
                media_id: None,
                timestamp: now(),
                view_once: false,
                reply_to: None,
                status: DeliveryStatus::Delivered,
                raw_metadata: None,
                poll: Some(poll.clone()),
                thread_id: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("poll message");

        let (status, body) = server
            .json(bridge_event(
                &server,
                "poll_update",
                user.id,
                "evt-kinds-poll",
                json!({
                    "chat_remote_id": chat_remote,
                    "message_remote_id": "wa-poll-1",
                    "poll": {
                        "id": poll.id,
                        "question": "Lunch?",
                        "options": [
                            {"id": "a", "text": "Pizza"},
                            {"id": "b", "text": "Sushi"},
                        ],
                        "multiple": false,
                        "anonymous": true,
                        "expires_at": null,
                        "closed": false,
                        "native": true,
                        "counts_partial": true,
                        "votes": [],
                        "totals": [
                            {"option_id": "a", "count": 3},
                            {"option_id": "b", "count": 1},
                        ],
                    },
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/messages/{}/poll", poll_message.id),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["totals"][0]["count"], 3, "{body}");

        // Stored effects: tick advanced, reaction and edit applied.
        let (_, body) = server.json(get_request("/api/v1/chats", &token)).await;
        let chat_id = body["chats"][0]["id"].as_str().expect("chat id").to_owned();
        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{chat_id}/messages"),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let messages = body["messages"].as_array().expect("messages");
        let outgoing = messages
            .iter()
            .find(|message| message["text"] == "live check")
            .expect("outgoing message");
        assert_eq!(outgoing["status"], "delivered", "{outgoing}");
        let incoming = messages
            .iter()
            .find(|message| message["text"] == "hello, edited")
            .expect("edited message");
        assert_eq!(incoming["reactions"][0]["emoji"], "👍", "{incoming}");
    }

    /// A receipt for a message (or chat) we never stored must be a no-op, not
    /// the 404 that made the bridge discard it. WhatsApp receipts can be for
    /// history this device never imported.
    #[tokio::test]
    async fn bridge_receipt_for_unknown_targets_is_a_noop() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "noop-receipt").await;

        let (status, body) = server
            .json(bridge_event(
                &server,
                "receipt",
                user.id,
                "evt-receipt-unknown-msg",
                json!({
                    "chat_remote_id": "15550009999@s.whatsapp.net",
                    "message_remote_ids": ["wa-never-seen"],
                    "status": "read",
                    "timestamp": "2026-12-14T09:40:00Z",
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["ok"], true);

        // And it must not invent a chat row for the unknown remote id.
        let (status, body) = server.json(get_request("/api/v1/chats", &token)).await;
        assert_eq!(status, StatusCode::OK);
        assert!(
            body["chats"].as_array().expect("chats").is_empty(),
            "{body}"
        );
    }

    /// The receipt names the chat by a device-suffixed JID or by the account's
    /// LID; the stored row lives under the bare phone JID. The message id is
    /// the stable key, so the tick must still advance — and never regress.
    #[tokio::test]
    async fn bridge_receipt_resolves_jid_forms_and_never_downgrades() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "ticks").await;
        let chat_remote = "15550002222@s.whatsapp.net";

        let (status, body) = server
            .json(bridge_event(
                &server,
                "message",
                user.id,
                "evt-ticks-message",
                json!({
                    "chat": {"remote_id": chat_remote, "title": "Ticks", "kind": "direct"},
                    "message": {
                        "remote_id": "wa-tick-1",
                        "sender_remote_id": "15550002222@s.whatsapp.net",
                        "sender_name": "Me",
                        "timestamp": "2026-12-14T09:34:34Z",
                        "direction": "outgoing",
                        "kind": "text",
                        "text": "tick me",
                        "view_once": false,
                        "status": "pending",
                    }
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        // Device-suffixed chat id: what Baileys puts in a self-chat receipt.
        let (status, body) = server
            .json(bridge_event(
                &server,
                "receipt",
                user.id,
                "evt-ticks-sent",
                json!({
                    "chat_remote_id": "15550002222:61@s.whatsapp.net",
                    "message_remote_ids": ["wa-tick-1"],
                    "status": "sent",
                    "timestamp": "2026-12-14T09:34:35Z",
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (_, body) = server.json(get_request("/api/v1/chats", &token)).await;
        let chat_id = body["chats"][0]["id"].as_str().expect("chat id").to_owned();
        let (_, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{chat_id}/messages"),
                &token,
            ))
            .await;
        assert_eq!(body["messages"][0]["status"], "sent", "{body}");

        // LID chat id: the account's own LID has no chat row at all.
        let (status, body) = server
            .json(bridge_event(
                &server,
                "receipt",
                user.id,
                "evt-ticks-read",
                json!({
                    "chat_remote_id": "781835067549@lid",
                    "message_remote_ids": ["wa-tick-1"],
                    "status": "read",
                    "timestamp": "2026-12-14T09:34:36Z",
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        // A late `delivered` from another device must not undo the read.
        let (status, body) = server
            .json(bridge_event(
                &server,
                "receipt",
                user.id,
                "evt-ticks-late-delivered",
                json!({
                    "chat_remote_id": chat_remote,
                    "message_remote_ids": ["wa-tick-1"],
                    "status": "delivered",
                    "timestamp": "2026-12-14T09:34:37Z",
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (_, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{chat_id}/messages"),
                &token,
            ))
            .await;
        assert_eq!(body["messages"][0]["status"], "read", "{body}");

        // A duplicate receipt is idempotent: no extra copies, still read.
        let (status, body) = server
            .json(bridge_event(
                &server,
                "receipt",
                user.id,
                "evt-ticks-read-again",
                json!({
                    "chat_remote_id": chat_remote,
                    "message_remote_ids": ["wa-tick-1"],
                    "status": "read",
                    "timestamp": "2026-12-14T09:34:38Z",
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (_, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{chat_id}/messages"),
                &token,
            ))
            .await;
        assert_eq!(body["messages"].as_array().expect("messages").len(), 1);
        assert_eq!(body["messages"][0]["status"], "read");

        // A replayed echo that still says `delivered` must not downgrade it.
        let (status, body) = server
            .json(bridge_event(
                &server,
                "message",
                user.id,
                "evt-ticks-echo-replay",
                json!({
                    "chat": {"remote_id": chat_remote, "title": "Ticks", "kind": "direct"},
                    "message": {
                        "remote_id": "wa-tick-1",
                        "sender_remote_id": "15550002222@s.whatsapp.net",
                        "sender_name": "Me",
                        "timestamp": "2026-12-14T09:34:34Z",
                        "direction": "outgoing",
                        "kind": "text",
                        "text": "tick me",
                        "view_once": false,
                        "status": "delivered",
                    }
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (_, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{chat_id}/messages"),
                &token,
            ))
            .await;
        assert_eq!(body["messages"][0]["status"], "read", "{body}");
    }

    /// Group read receipts name each participant. The server stores them per
    /// message, resolves names from the same sources as mentions (never a raw
    /// LID), and a replay updates instead of duplicating.
    #[tokio::test]
    async fn bridge_group_receipt_stores_named_readers_idempotently() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "group-readers").await;
        let chat_remote = "120363042000000001@g.us";

        let (status, body) = server
            .json(bridge_event(
                &server,
                "contacts",
                user.id,
                "evt-readers-contacts",
                json!({
                    "contacts": [
                        {"remote_id": "111@s.whatsapp.net", "name": "Ina"},
                        {"remote_id": "222@lid", "name": "Adam"},
                    ]
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (status, body) = server
            .json(bridge_event(
                &server,
                "message",
                user.id,
                "evt-readers-message",
                json!({
                    "chat": {"remote_id": chat_remote, "title": "Readers", "kind": "group"},
                    "message": {
                        "remote_id": "wa-seen-1",
                        "sender_remote_id": "15550002222@s.whatsapp.net",
                        "sender_name": "Me",
                        "timestamp": "2026-12-14T09:34:34Z",
                        "direction": "outgoing",
                        "kind": "text",
                        "text": "who read this?",
                        "view_once": false,
                        "status": "sent",
                    }
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let receipt = |event: &str, readers: Value| {
            bridge_event(
                &server,
                "receipt",
                user.id,
                event,
                json!({
                    "chat_remote_id": chat_remote,
                    "message_remote_ids": ["wa-seen-1"],
                    "status": "read",
                    "timestamp": "2026-12-14T09:34:36Z",
                    "readers": readers,
                }),
            )
        };
        let (status, body) = server
            .json(receipt(
                "evt-readers-receipt",
                json!([
                    {
                        "message_remote_id": "wa-seen-1",
                        "user_remote_id": "111@s.whatsapp.net",
                        "timestamp": "2026-12-14T09:34:35Z",
                    },
                    {
                        "message_remote_id": "wa-seen-1",
                        "user_remote_id": "222@lid",
                        "timestamp": "2026-12-14T09:34:36Z",
                    },
                ]),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (_, body) = server.json(get_request("/api/v1/chats", &token)).await;
        let chat_id = body["chats"][0]["id"].as_str().expect("chat id").to_owned();
        let messages_url = format!("/api/v1/chats/{chat_id}/messages");
        let (_, body) = server.json(get_request(&messages_url, &token)).await;
        let reads = body["messages"][0]["reads"]
            .as_array()
            .expect("reads")
            .clone();
        assert_eq!(reads.len(), 2, "{body}");
        assert_eq!(reads[0]["remote_id"], "111@s.whatsapp.net");
        assert_eq!(reads[0]["name"], "Ina");
        assert_eq!(reads[1]["remote_id"], "222@lid");
        assert_eq!(reads[1]["name"], "Adam");
        assert!(
            reads.iter().all(|read| read["name"] != "222@lid"),
            "a LID is never a display name: {body}"
        );

        // Replay: the first reader is older (time and name stay), the second is
        // newer (time moves) but nameless (name stays).
        let (status, body) = server
            .json(receipt(
                "evt-readers-replay",
                json!([
                    {
                        "message_remote_id": "wa-seen-1",
                        "user_remote_id": "111@s.whatsapp.net",
                        "timestamp": "2026-12-14T09:34:30Z",
                    },
                    {
                        "message_remote_id": "wa-seen-1",
                        "user_remote_id": "222@lid",
                        "timestamp": "2026-12-14T09:35:00Z",
                    },
                ]),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (_, body) = server.json(get_request(&messages_url, &token)).await;
        let reads = body["messages"][0]["reads"].as_array().expect("reads");
        assert_eq!(reads.len(), 2, "replays must not duplicate readers: {body}");
        assert_eq!(reads[0]["name"], "Ina");
        assert_eq!(reads[0]["read_at"], "2026-12-14T09:34:35Z");
        assert_eq!(reads[1]["name"], "Adam");
        assert_eq!(reads[1]["read_at"], "2026-12-14T09:35:00Z");
    }

    /// The reader list is a group affordance. A 1:1 message keeps the ticks and
    /// never carries readers, even if the bridge names the recipient.
    #[tokio::test]
    async fn direct_receipt_readers_are_not_exposed() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "direct-readers").await;
        let chat_remote = "15550002222@s.whatsapp.net";

        let (status, body) = server
            .json(bridge_event(
                &server,
                "message",
                user.id,
                "evt-direct-reader-message",
                json!({
                    "chat": {"remote_id": chat_remote, "title": "Direct", "kind": "direct"},
                    "message": {
                        "remote_id": "wa-direct-1",
                        "sender_remote_id": "15550002222@s.whatsapp.net",
                        "sender_name": "Me",
                        "timestamp": "2026-12-14T09:34:34Z",
                        "direction": "outgoing",
                        "kind": "text",
                        "text": "1:1",
                        "view_once": false,
                        "status": "sent",
                    }
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (status, body) = server
            .json(bridge_event(
                &server,
                "receipt",
                user.id,
                "evt-direct-reader-receipt",
                json!({
                    "chat_remote_id": chat_remote,
                    "message_remote_ids": ["wa-direct-1"],
                    "status": "read",
                    "timestamp": "2026-12-14T09:34:36Z",
                    "readers": [{
                        "message_remote_id": "wa-direct-1",
                        "user_remote_id": "15550002222@s.whatsapp.net",
                        "timestamp": "2026-12-14T09:34:36Z",
                    }],
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (_, body) = server.json(get_request("/api/v1/chats", &token)).await;
        let chat_id = body["chats"][0]["id"].as_str().expect("chat id").to_owned();
        let (_, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{chat_id}/messages"),
                &token,
            ))
            .await;
        assert_eq!(body["messages"][0]["status"], "read", "{body}");
        assert!(
            body["messages"][0].get("reads").is_none(),
            "a 1:1 message must not carry readers: {body}"
        );
    }

    /// A delivered group ack may name every recipient, but it is not a read:
    /// those names must never be stored as readers or shown as "Seen by". Only
    /// a later `read` receipt adds the person who actually opened the message.
    #[tokio::test]
    async fn bridge_delivered_receipt_does_not_store_readers() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "delivery-readers").await;
        let chat_remote = "120363042000000002@g.us";

        let (status, body) = server
            .json(bridge_event(
                &server,
                "contacts",
                user.id,
                "evt-delivered-contacts",
                json!({
                    "contacts": [
                        {"remote_id": "111@s.whatsapp.net", "name": "Ina"},
                        {"remote_id": "222@lid", "name": "Adam"},
                    ]
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (status, body) = server
            .json(bridge_event(
                &server,
                "message",
                user.id,
                "evt-delivered-message",
                json!({
                    "chat": {"remote_id": chat_remote, "title": "Delivered", "kind": "group"},
                    "message": {
                        "remote_id": "wa-delivered-1",
                        "sender_remote_id": "15550002222@s.whatsapp.net",
                        "sender_name": "Me",
                        "timestamp": "2026-12-14T09:34:34Z",
                        "direction": "outgoing",
                        "kind": "text",
                        "text": "delivered but unread",
                        "view_once": false,
                        "status": "sent",
                    }
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (status, body) = server
            .json(bridge_event(
                &server,
                "receipt",
                user.id,
                "evt-delivered-receipt",
                json!({
                    "chat_remote_id": chat_remote,
                    "message_remote_ids": ["wa-delivered-1"],
                    "status": "delivered",
                    "timestamp": "2026-12-14T09:34:35Z",
                    "readers": [
                        {
                            "message_remote_id": "wa-delivered-1",
                            "user_remote_id": "111@s.whatsapp.net",
                            "timestamp": "2026-12-14T09:34:35Z",
                        },
                        {
                            "message_remote_id": "wa-delivered-1",
                            "user_remote_id": "222@lid",
                            "timestamp": "2026-12-14T09:34:35Z",
                        },
                    ],
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (_, body) = server.json(get_request("/api/v1/chats", &token)).await;
        let chat_id = body["chats"][0]["id"].as_str().expect("chat id").to_owned();
        let messages_url = format!("/api/v1/chats/{chat_id}/messages");
        let (_, body) = server.json(get_request(&messages_url, &token)).await;
        assert_eq!(body["messages"][0]["status"], "delivered", "{body}");
        assert!(
            body["messages"][0].get("reads").is_none(),
            "delivery must not carry readers: {body}"
        );

        // Simulate a row an older bridge stored from a delivery ack: the
        // first real read must clear it rather than inherit it.
        let storage = server.state.storage_for(&user).await.expect("storage");
        let chat_uuid = Uuid::parse_str(&chat_id).expect("chat uuid");
        let stored = storage
            .find_message_by_remote_id(chat_uuid, "wa-delivered-1")
            .await
            .expect("find message")
            .expect("stored message");
        storage
            .record_message_reads(
                stored.id,
                &[MessageRead {
                    remote_id: "111@s.whatsapp.net".to_owned(),
                    name: Some("Ina".to_owned()),
                    read_at: now(),
                }],
            )
            .await
            .expect("legacy delivery reader");

        let (status, body) = server
            .json(bridge_event(
                &server,
                "receipt",
                user.id,
                "evt-delivered-then-read",
                json!({
                    "chat_remote_id": chat_remote,
                    "message_remote_ids": ["wa-delivered-1"],
                    "status": "read",
                    "timestamp": "2026-12-14T09:35:00Z",
                    "readers": [{
                        "message_remote_id": "wa-delivered-1",
                        "user_remote_id": "222@lid",
                        "timestamp": "2026-12-14T09:35:00Z",
                    }],
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (_, body) = server.json(get_request(&messages_url, &token)).await;
        assert_eq!(body["messages"][0]["status"], "read", "{body}");
        let reads = body["messages"][0]["reads"].as_array().expect("reads");
        assert_eq!(reads.len(), 1, "only the real reader is stored: {body}");
        assert_eq!(reads[0]["name"], "Adam");
        assert_eq!(reads[0]["remote_id"], "222@lid");
    }

    /// The bridge reports a rejected send as `failed`. The receipt must be
    /// accepted (an `invalid receipt status` would drop the whole batch) and it
    /// must override the optimistic `read` the sender saw, then recover when a
    /// resend is acknowledged.
    #[tokio::test]
    async fn bridge_failed_receipt_overrides_optimistic_read_and_recovers() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "failed-tick").await;
        let chat_remote = "15550003333@s.whatsapp.net";

        let (status, body) = server
            .json(bridge_event(
                &server,
                "message",
                user.id,
                "evt-failed-message",
                json!({
                    "chat": {"remote_id": chat_remote, "title": "Failed", "kind": "direct"},
                    "message": {
                        "remote_id": "wa-failed-1",
                        "sender_remote_id": "15550003333@s.whatsapp.net",
                        "sender_name": "Me",
                        "timestamp": "2026-12-14T09:50:00Z",
                        "direction": "outgoing",
                        "kind": "text",
                        "text": "cannot decrypt",
                        "view_once": false,
                        "status": "read",
                    }
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (_, body) = server.json(get_request("/api/v1/chats", &token)).await;
        let chat_id = body["chats"][0]["id"].as_str().expect("chat id").to_owned();

        let (status, body) = server
            .json(bridge_event(
                &server,
                "receipt",
                user.id,
                "evt-failed-receipt",
                json!({
                    "chat_remote_id": chat_remote,
                    "message_remote_ids": ["wa-failed-1"],
                    "status": "failed",
                    "timestamp": "2026-12-14T09:50:01Z",
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (_, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{chat_id}/messages"),
                &token,
            ))
            .await;
        assert_eq!(body["messages"][0]["status"], "failed", "{body}");

        // A retry that WhatsApp accepts recovers the bubble.
        let (status, body) = server
            .json(bridge_event(
                &server,
                "receipt",
                user.id,
                "evt-failed-recovered",
                json!({
                    "chat_remote_id": chat_remote,
                    "message_remote_ids": ["wa-failed-1"],
                    "status": "delivered",
                    "timestamp": "2026-12-14T09:50:02Z",
                }),
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let (_, body) = server
            .json(get_request(
                &format!("/api/v1/chats/{chat_id}/messages"),
                &token,
            ))
            .await;
        assert_eq!(body["messages"][0]["status"], "delivered", "{body}");
    }

    /// Kinds the bridge emits but this server does not model are acknowledged
    /// (so the dispatcher does not retry them) while truly unknown kinds still
    /// fail with a named reason instead of a bare 404.
    #[tokio::test]
    async fn bridge_unmodelled_kinds_are_acknowledged_and_unknown_kinds_are_named() {
        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "kinds-ignored").await;

        for (index, kind) in ["status", "call", "newsletter"].iter().enumerate() {
            let (status, body) = server
                .json(bridge_event(
                    &server,
                    kind,
                    user.id,
                    &format!("evt-ignored-{index}"),
                    json!({}),
                ))
                .await;
            assert_eq!(status, StatusCode::OK, "{kind}: {body}");
            assert_eq!(body["ignored"], true, "{kind}: {body}");
        }

        let (status, body) = server
            .json(bridge_event(
                &server,
                "telepathy",
                user.id,
                "evt-unknown-kind",
                json!({}),
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
        assert_eq!(body["error"]["code"], "bad_request", "{body}");
        assert!(
            body["error"]["message"]
                .as_str()
                .is_some_and(|message| message.contains("telepathy")),
            "{body}"
        );
    }

    /// Unknown targets for reactions/edits/deletes are retryable (`425`), not
    /// final 404s: the bridge retries instead of dropping the event.
    #[tokio::test]
    async fn bridge_updates_for_missing_messages_are_retryable() {
        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "retry-later").await;
        let chat_remote = "15550004444@s.whatsapp.net";

        for (kind, event_id, data) in [
            (
                "reaction",
                "evt-late-reaction",
                json!({
                    "chat_remote_id": chat_remote,
                    "message_remote_id": "wa-not-stored-yet",
                    "emoji": "👍",
                    "sender_remote_id": "15550004444@s.whatsapp.net",
                    "timestamp": "2026-12-14T09:41:00Z",
                }),
            ),
            (
                "message_update",
                "evt-late-edit",
                json!({
                    "chat_remote_id": chat_remote,
                    "message_remote_id": "wa-not-stored-yet",
                    "text": "edited",
                    "edited_at": "2026-12-14T09:41:01Z",
                }),
            ),
            (
                "message_delete",
                "evt-late-delete",
                json!({
                    "chat_remote_id": chat_remote,
                    "message_remote_id": "wa-not-stored-yet",
                    "reason": "revoked",
                }),
            ),
        ] {
            let (status, body) = server
                .json(bridge_event(&server, kind, user.id, event_id, data))
                .await;
            assert_eq!(status, StatusCode::TOO_EARLY, "{kind}: {body}");
            assert_eq!(body["error"]["code"], "retry_later", "{kind}: {body}");
        }
    }

    fn direct_chat(remote_id: &str, title: &str) -> NewChat {
        NewChat {
            id: None,
            remote_id: Some(remote_id.to_owned()),
            title: title.to_owned(),
            kind: ChatKind::Direct,
            avatar_url: None,
            source: Source::Whatsapp,
            account_id: None,
        }
    }

    fn direct_message(chat_id: Uuid, remote_id: &str) -> NewMessage {
        NewMessage {
            id: None,
            chat_id,
            remote_id: Some(remote_id.to_owned()),
            sender_id: Some("420123@s.whatsapp.net".to_owned()),
            sender_name: None,
            sender_avatar: None,
            direction: Direction::Incoming,
            kind: MessageKind::Text,
            text: Some("hello".to_owned()),
            media_id: None,
            timestamp: now(),
            view_once: false,
            reply_to: None,
            status: DeliveryStatus::Delivered,
            raw_metadata: None,
            poll: None,
            thread_id: None,
            source: Source::Whatsapp,
            account_id: None,
        }
    }

    #[tokio::test]
    async fn aliased_lid_chat_event_updates_the_canonical_chat() {
        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "aliaser").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let canonical = storage
            .upsert_chat(direct_chat("420123@s.whatsapp.net", "Peer"))
            .await
            .expect("chat");
        storage
            .upsert_chat_alias("123@lid", "420123@s.whatsapp.net", None)
            .await
            .expect("alias");

        let event = ChatEvent {
            remote_id: "123@lid".to_owned(),
            title: "Peer".to_owned(),
            kind: ChatKind::Direct,
            lid_remote_id: None,
            avatar_url: None,
            pinned: None,
            muted_until: None,
            unread_count: None,
            historical: false,
        };
        let context = EventContext {
            source: Source::Whatsapp,
            account_id: None,
        };
        let chat = upsert_chat_event(&storage, &event, context)
            .await
            .expect("upsert");
        assert_eq!(chat.id, canonical.id, "the alias routes to the merged chat");
        assert_eq!(
            storage
                .list_chats_with_last_message()
                .await
                .expect("chats")
                .len(),
            1,
            "no second chat row is created"
        );
    }

    #[tokio::test]
    async fn late_lid_updates_resolve_to_the_merged_chat_and_message() {
        let server = TestServer::new().await;
        let (_token, user) = register_plain(&server, "latecomer").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let lid = storage
            .upsert_chat(direct_chat("123@lid", "Peer"))
            .await
            .expect("lid chat");
        let pn = storage
            .upsert_chat(direct_chat("420123@s.whatsapp.net", "Peer"))
            .await
            .expect("pn chat");
        let message = storage
            .insert_message(direct_message(pn.id, "wa-1"))
            .await
            .expect("message");
        storage
            .merge_lid_chat("123@lid", "420123@s.whatsapp.net", None)
            .await
            .expect("merge");
        assert!(storage.get_chat(lid.id).await.expect("chat").is_none());

        let context = EventContext {
            source: Source::Whatsapp,
            account_id: None,
        };
        // A receipt or reaction that still names the LID chat finds the PN row
        // through `chat_aliases` …
        let chat = find_chat_scoped(&storage, "123@lid", context)
            .await
            .expect("chat lookup")
            .expect("chat");
        assert_eq!(chat.id, pn.id);
        // … and the message through the any-chat fallback.
        let resolved = resolve_message_for_event(&storage, "123@lid", "wa-1", context)
            .await
            .expect("message lookup")
            .expect("message");
        assert_eq!(resolved.id, message.id);
    }

    #[tokio::test]
    async fn inbox_lists_one_row_after_the_lid_merge() {
        let server = TestServer::new().await;
        let (token, user) = register_plain(&server, "inbox").await;
        let storage = server.state.storage_for(&user).await.expect("storage");
        let lid = storage
            .upsert_chat(direct_chat("123@lid", "Peer"))
            .await
            .expect("lid chat");
        let pn = storage
            .upsert_chat(direct_chat("420123@s.whatsapp.net", "Peer"))
            .await
            .expect("pn chat");
        storage
            .insert_message(direct_message(lid.id, "wa-1"))
            .await
            .expect("message");
        storage
            .merge_lid_chat("123@lid", "420123@s.whatsapp.net", None)
            .await
            .expect("merge");

        let (status, body) = server.json(get_request("/api/v1/chats", &token)).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        let chats = body["chats"].as_array().expect("chats");
        assert_eq!(chats.len(), 1, "{body}");
        assert_eq!(chats[0]["id"].as_str(), Some(pn.id.to_string().as_str()));
    }

    #[allow(clippy::too_many_lines)]
    #[tokio::test]
    async fn instagram_browse_routes_proxy_bridge_and_map_errors() {
        #[allow(clippy::type_complexity)]
        let captured: Arc<std::sync::Mutex<Vec<(String, Option<String>)>>> =
            Arc::new(std::sync::Mutex::new(Vec::new()));
        let feed_sink = Arc::clone(&captured);
        let feed_route = Router::new().route(
            "/accounts/{account}/instagram/feed",
            get(move |Query(query): Query<HashMap<String, String>>| {
                let sink = Arc::clone(&feed_sink);
                async move {
                    let cursor = query.get("cursor").cloned();
                    sink.lock()
                        .expect("capture")
                        .push(("/instagram/feed".to_owned(), cursor.clone()));
                    if cursor.as_deref() == Some("expired") {
                        return (
                            StatusCode::UNAUTHORIZED,
                            Json(json!({
                                "error": {
                                    "code": "unauthorized",
                                    "message": "Instagram signed this session out. Sign in again to reconnect.",
                                }
                            })),
                        )
                            .into_response();
                    }
                    Json(json!({
                        "items": [{
                            "id": "1001_42",
                            "kind": "photo",
                            "caption": "hello",
                            "author": {
                                "pk": "42",
                                "username": "alice",
                                "full_name": "Alice",
                                "avatar_url": null,
                            },
                            "taken_at": 1_700_000_000,
                            "like_count": 12,
                            "comment_count": null,
                            "media": [{
                                "id": "1001_42",
                                "kind": "photo",
                                "url": "https://cdn.example/photo.jpg",
                                "width": 1080,
                                "height": 1080,
                                "video_url": null,
                                "duration_ms": null,
                            }],
                        }],
                        "next_cursor": "feed-next",
                    }))
                    .into_response()
                }
            }),
        );
        let reels_sink = Arc::clone(&captured);
        let reels_route = Router::new().route(
            "/accounts/{account}/instagram/reels",
            get(move |Query(query): Query<HashMap<String, String>>| {
                let sink = Arc::clone(&reels_sink);
                async move {
                    let cursor = query.get("cursor").cloned();
                    sink.lock()
                        .expect("capture")
                        .push(("/instagram/reels".to_owned(), cursor.clone()));
                    if cursor.as_deref() == Some("unavailable") {
                        return (
                            StatusCode::BAD_GATEWAY,
                            Json(json!({
                                "error": {
                                    "code": "bridge_unavailable",
                                    "message": "Instagram reels are unavailable right now.",
                                }
                            })),
                        )
                            .into_response();
                    }
                    Json(json!({
                        "items": [{
                            "id": "5001_42",
                            "caption": null,
                            "author": {
                                "pk": "42",
                                "username": "alice",
                                "full_name": "Alice",
                                "avatar_url": "https://cdn.example/avatar.jpg",
                            },
                            "taken_at": 1_700_001_000,
                            "play_count": 100,
                            "like_count": 7,
                            "video_url": "https://cdn.example/reel.mp4",
                            "thumbnail_url": null,
                            "width": 1080,
                            "height": 1920,
                            "duration_ms": 15_200,
                        }],
                        "next_cursor": null,
                    }))
                    .into_response()
                }
            }),
        );
        let bridge = feed_route.merge(reels_route);
        let bridge_listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bridge bind");
        let bridge_addr = bridge_listener.local_addr().expect("bridge addr");
        tokio::spawn(async move {
            let _ = axum::serve(bridge_listener, bridge).await;
        });
        let server = TestServer::with_config(|config| {
            config.bridge_meta_url = format!("http://{bridge_addr}");
        })
        .await;
        let (token, user) = register_plain(&server, "browser").await;
        let account = make_account(
            &server,
            user.id,
            Source::Instagram,
            Source::Instagram.capabilities(),
        )
        .await;
        let reels_account = account.id;
        let other = make_account(
            &server,
            user.id,
            Source::Whatsapp,
            Source::Whatsapp.capabilities(),
        )
        .await;

        let unauth = Request::builder()
            .method(Method::GET)
            .uri(format!("/api/v1/accounts/{}/instagram/feed", account.id))
            .body(Body::empty())
            .expect("request");
        let (status, _body) = server.json(unauth).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED);

        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/accounts/{}/instagram/feed", account.id),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(body["items"][0]["id"], "1001_42");
        assert_eq!(body["items"][0]["author"]["pk"], "42");
        assert_eq!(body["next_cursor"], "feed-next");

        let (status, body) = server
            .json(get_request(
                &format!(
                    "/api/v1/accounts/{}/instagram/feed?cursor=feed-next",
                    account.id
                ),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");

        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/accounts/{reels_account}/instagram/reels?cursor=reels-next"),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        assert_eq!(
            body["items"][0]["video_url"],
            "https://cdn.example/reel.mp4"
        );
        assert!(body["next_cursor"].is_null());

        assert_eq!(
            captured.lock().expect("capture").as_slice(),
            [
                ("/instagram/feed".to_owned(), None),
                ("/instagram/feed".to_owned(), Some("feed-next".to_owned())),
                ("/instagram/reels".to_owned(), Some("reels-next".to_owned())),
            ]
        );

        let (status, body) = server
            .json(get_request(
                &format!(
                    "/api/v1/accounts/{}/instagram/feed?cursor=expired",
                    account.id
                ),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "{body}");
        assert_eq!(body["error"]["code"], "instagram_session_expired");
        assert_eq!(
            body["error"]["message"],
            "Instagram signed this session out. Sign in again to reconnect."
        );

        let (status, body) = server
            .json(get_request(
                &format!(
                    "/api/v1/accounts/{}/instagram/reels?cursor=unavailable",
                    account.id
                ),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_GATEWAY, "{body}");
        assert_eq!(
            body["error"]["message"],
            "Instagram reels are unavailable right now."
        );

        let (status, body) = server
            .json(get_request(
                &format!("/api/v1/accounts/{}/instagram/feed", other.id),
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::CONFLICT, "{body}");
        assert_eq!(body["error"]["code"], "unsupported_capability");

        let (status, body) = server
            .json(get_request(
                "/api/v1/accounts/00000000-0000-4000-8000-000000000099/instagram/feed",
                &token,
            ))
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{body}");
        assert_eq!(body["error"]["code"], "account_not_found");

        let too_long = format!(
            "/api/v1/accounts/{}/instagram/feed?cursor={}",
            account.id,
            "x".repeat(MAX_INSTAGRAM_CURSOR_LENGTH + 1)
        );
        let (status, body) = server.json(get_request(&too_long, &token)).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");
        assert_eq!(body["error"]["message"], "cursor is too long");
    }
}
